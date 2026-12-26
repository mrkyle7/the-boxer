// Playing on a TV: the phone's side of Google Cast. The phone stays in the
// game and becomes its controller. It gives the TV (tv.html, tv.js) a key that
// lets it watch this phone's game (see "TVs" in server.js), and sends it the
// picture and the sound straight across the Wi-Fi (WebRTC): as live video, or
// for a Chromecast that's slow at that, as ready-made pieces and where they go
// (pieces.js), like an old games console. If it can't get through, the TV
// draws the game itself.
//
// Over Cast:  phone → TV  { type: 'watch', key }, { type: 'offer', sdp }, { type: 'ice', candidate }
//             TV → phone  { type: 'want', shared } (send your picture), { type: 'stop' },
//                         { type: 'answer', sdp }, { type: 'ice', candidate },
//                         { type: 'video', on } (it's showing, or not),
//                         { type: 'cannot' } (it has no graphics chip for the pieces),
//                         { type: 'doing', fps, w, h, behind, ms, decode, missed, by } (once a second)
//
// Works in Chrome on Android and computers. iPhone browsers can't cast.
(function () {
  'use strict';

  // The game's receiver, registered at https://cast.google.com/publish with
  // the address https://boxer.cheetahmoongames.com/tv.html (see "Casting to a
  // TV" in CLAUDE.md). It isn't a secret. Empty: no Cast button, and nothing
  // of Google's is loaded.
  const APP_ID = 'AD7CF32B';
  const CHANNEL = 'urn:x-cast:com.cheetahmoongames.boxer';

  const button = document.getElementById('castButton');
  let session = null;
  let showing = false;
  let started = () => {};
  let lock = null;

  // A phone that locks itself is no use as a controller.
  async function stayAwake() {
    if (!session || document.hidden || !navigator.wakeLock) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch { /* low battery */ }
    if (!session) letSleep();
  }
  function letSleep() {
    if (lock) lock.release().catch(() => {});
    lock = null;
  }
  document.addEventListener('visibilitychange', stayAwake);

  /** The server says whether this phone's game is the one on the TV. */
  function playing(on) {
    showing = Boolean(on && session);
    document.body.classList.toggle('casting', showing);
  }

  // You're looking at the TV, not at your thumbs: a buzz says a button went down.
  document.addEventListener('pointerdown', (e) => {
    if (showing && navigator.vibrate && e.target.closest('.touch button, .kb button')) navigator.vibrate(12);
  });

  function tell(message) {
    if (session) Promise.resolve(session.sendMessage(CHANNEL, message)).catch(() => {});
  }

  // ---- The picture, as video --------------------------------------------------

  // How the picture gets there, best first. An older Chromecast decodes this
  // video with its processor, not a chip, and one that can't keep up doesn't
  // miss pictures: it shows them later and later (three seconds, on Kyle's). And
  // even when it does keep up, Kyle found it a second behind. So a TV
  // with no chip for it gets ready-made pieces as soon as it says so: its
  // graphics chip keeps the pictures, and it's only sent what goes where
  // (pieces.js). If it can't do that, stills: each picture sent whole, as a
  // JPEG, and put up the moment it comes. Last of all, the TV's sent the game itself, tick by tick, and
  // draws it, which took Kyle's 180 ms a picture, however small.
  // Otherwise it starts small, goes down when it's late, starting afresh to be
  // rid of what's piled up, and goes up only with time to spare. What a TV's best at
  // is remembered, and tapping the small print on the phone tries the next.
  const KINDS = [
    { w: 1024, h: 576, fps: 60, bits: 6000 },
    { w: 640, h: 360, fps: 60, bits: 2500 },
    { w: 640, h: 360, fps: 30, bits: 1500 },
    { w: 480, h: 270, fps: 30, bits: 900 },
    { pieces: true },
    { stills: true },
    { draw: true },
  ];
  const PIECES = 4;
  const FIRST = 2;
  const LATE = 300; // ms from the phone to the screen that's too long
  let kind = FIRST;
  let best = 0; // the best worth trying on this TV
  let chosen = false; // picked by hand: leave it be
  let late = 0; // seconds in a row it hasn't kept up
  let easy = 0; // and that it has, with time to spare
  let reports = 0; // since this kind started

  const memory = () => `boxer-tv5-${session ? session.getCastDevice().friendlyName : ''}`;
  function remember() {
    if (chosen) return; // only for this go: one picked to try it must not stick
    try { localStorage.setItem(memory(), JSON.stringify({ kind, best })); } catch { /* never mind */ }
  }
  function recall() {
    kind = FIRST;
    best = 0;
    chosen = false;
    try {
      const was = JSON.parse(localStorage.getItem(memory()));
      if (was && KINDS[was.kind]) { kind = was.kind; best = Math.min(was.best || 0, kind); }
    } catch { /* never been here */ }
  }
  function change(to) {
    kind = to;
    remember();
    if (link) startVideo();
  }

  let link = null; // { pc, ctx, sound, timer } while there's a TV to send to
  let streaming = false; // the TV's showing it
  let shared = false; // with other players looking at the same TV
  let paintedAt = 0;
  let drawing = false; // a scene of pieces has been started
  let begun = 0;

  function stopVideo() {
    streaming = false;
    if (!link) return;
    clearInterval(link.timer);
    link.pc.close();
    if (link.stills) link.stills.worker.terminate();
    link = null;
    late = 0;
    easy = 0;
    reports = 0;
  }

  async function startVideo() {
    stopVideo();
    if (!window.RTCPeerConnection || !HTMLCanvasElement.prototype.captureStream) return;
    if (KINDS[kind].draw || (!KINDS[kind].w && !window.BoxerPieces.can())) { startNews(); return; }
    if (!KINDS[kind].w) { startStills(!!KINDS[kind].pieces); return; }
    const picture = document.createElement('canvas');
    picture.width = KINDS[kind].w;
    picture.height = KINDS[kind].h;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const mine = link = { pc, ctx: picture.getContext('2d', { alpha: false }), sound: null, timer: 0, early: [], track: null, sender: null, due: 0, was: null };
    // Something to show between games, as nothing's sent while nothing changes.
    let blink = 0;
    const blank = () => {
      if (performance.now() - paintedAt < 400) return;
      mine.ctx.fillStyle = blink++ % 2 ? '#0c1017' : '#0c1018';
      mine.ctx.fillRect(0, 0, picture.width, picture.height);
      if (mine.track) mine.track.requestFrame();
    };
    mine.timer = setInterval(blank, 250);
    // Sent when it's told to, straight after each picture's drawn: left to
    // itself it takes them at moments of its own, late and unevenly.
    const [track] = picture.captureStream(0).getVideoTracks();
    track.contentHint = 'motion';
    mine.track = track;
    blank();
    const video = pc.addTransceiver(track, {
      direction: 'sendonly', streams: [new MediaStream([track])], sendEncodings: [{ maxBitrate: KINDS[kind].bits * 1000, maxFramerate: KINDS[kind].fps }],
    });
    mine.sender = video.sender;
    // H.264 first: the kind phones and Chromecasts have chips for.
    const can = window.RTCRtpSender.getCapabilities && window.RTCRtpSender.getCapabilities('video');
    if (can && video.setCodecPreferences) {
      const h264 = (c) => c.mimeType.toLowerCase() === 'video/h264';
      video.setCodecPreferences([...can.codecs.filter(h264), ...can.codecs.filter((c) => !h264(c))]);
    }
    addSound(mine);
    offer(mine);
  }

  function addSound(mine) {
    const ac = window.BoxerArt && window.BoxerArt.sound.context();
    if (!ac) return;
    // In a stream of its own, so the picture never waits for it.
    mine.sound = ac.createMediaStreamDestination();
    mine.pc.addTransceiver(mine.sound.stream.getAudioTracks()[0], { direction: 'sendonly', streams: [mine.sound.stream] });
  }

  async function offer(mine) {
    const { pc } = mine;
    pc.onicecandidate = (e) => { if (e.candidate && link === mine) tell({ type: 'ice', candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (link === mine && pc.connectionState === 'failed') stopVideo(); };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      if (link === mine) tell({ type: 'offer', sdp: pc.localDescription.sdp, draw: !!mine.news, stills: !!mine.stills, pieces: !!mine.pieces });
    } catch { if (link === mine) stopVideo(); }
  }

  /** No video: the game itself, if this phone's running it (peer.js), for the TV to draw. */
  function startNews() {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const mine = link = { pc, ctx: null, sound: null, timer: 0, early: [], news: pc.createDataChannel('news', { ordered: false, maxRetransmits: 0 }), events: [], sent: 0, drawn: 0, at: new Map(), last: 0, lags: [], since: 0 };
    mine.news.onmessage = (e) => { // how many it's drawn
      const [n, size, cost] = String(e.data).split(' ').map(Number);
      const now = performance.now();
      if (!(n > mine.drawn)) return;
      mine.drawn = n;
      mine.events = mine.events.filter(([k]) => k > n);
      if (cost) mine.cost = cost;
      if (mine.at.has(n)) mine.lags.push(now - mine.at.get(n));
      mine.at.forEach((_, k) => { if (k <= n) mine.at.delete(k); });
      if (now - mine.since < 1000) return;
      const lags = mine.lags.splice(0).sort((a, b) => a - b);
      if (now - mine.since < 2000 && lags.length) {
        pace(`drawn by the TV, ${lags.length} fps · ${size}% size · ${Math.round(lags[lags.length >> 1])} ms late, at worst ${Math.round(lags[lags.length - 1])} (drawing ${mine.cost || '?'})`);
      }
      mine.since = now;
    };
    offer(mine);
  }

  // Stills, smallest first. Only 15 a second: a TV says it's put one up before
  // its graphics chip has really shown it, and at 30 a second they queued there
  // unseen on Kyle's, which shows about 8 a second in a real game. It also waits
  // a little before saying so (SETTLE in tv.js), which is counted as late here.
  // So its word isn't enough to go any higher on.
  const STEPS = [
    { w: 480, h: 270, fps: 15 },
    { w: 640, h: 360, fps: 15 },
  ];
  const QUALITY = 0.7;
  let step = 1;
  let highest = STEPS.length - 1; // it couldn't keep up with bigger than this

  // The size a scene of ready-made pieces is made at, of 1000 x 560. More of it
  // costs the TV little: it's covering its own screen that does.
  const SCALE = 0.96;

  /**
   * Each picture sent whole, over a channel that never waits for one that's
   * lost. As a JPEG, or as a scene of ready-made pieces, whose tiles go over
   * another channel that never loses one.
   */
  function startStills(inPieces) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const channel = pc.createDataChannel('stills', { ordered: false, maxRetransmits: 0 });
    const canvas = new OffscreenCanvas(STEPS[step].w, STEPS[step].h);
    const worker = new Worker('stills.js');
    const stills = { worker, channel, sent: 0, drawn: 0, at: new Map(), last: 0, due: 0, lags: [], bytes: 0, encode: 0, since: performance.now(), poor: 0, good: 0 };
    const mine = link = { pc, ctx: canvas.getContext('2d', { alpha: false }), sound: null, timer: 0, early: [], stills, pieces: null };
    if (inPieces) {
      const tiles = pc.createDataChannel('tiles');
      const early = [];
      tiles.onopen = () => early.splice(0).forEach((d) => tiles.send(d));
      stills.tiles = (d) => { if (tiles.readyState === 'open') tiles.send(d); else early.push(d); };
      mine.pieces = window.BoxerPieces.create((tile, picture) => {
        const p = picture.transferToImageBitmap();
        worker.postMessage({ tile: { page: tile.page, x: tile.x, y: tile.y }, picture: p }, [p]);
      });
    }
    worker.onmessage = (e) => {
      if (e.data.tile) {
        if (link === mine && pc.connectionState !== 'closed') stills.tiles(e.data.tile);
        return;
      }
      const { n, data } = e.data;
      if (link !== mine || channel.readyState !== 'open') return;
      stills.encode = performance.now() - (stills.at.get(n) || performance.now());
      stills.bytes = data.byteLength;
      try { channel.send(data); } catch { /* no room: the next will do */ }
    };
    channel.onmessage = (e) => { if (link === mine) putUp(stills, String(e.data).split(' ').map(Number)); };
    // Something to show between games, as for the video.
    mine.timer = setInterval(() => {
      if (performance.now() - paintedAt < 400) return;
      if (mine.pieces) {
        if (!roomForStill(stills)) return;
        mine.pieces.start(16, 9);
        sendScene(mine);
        return;
      }
      mine.ctx.fillStyle = '#0c1017';
      mine.ctx.fillRect(0, 0, mine.ctx.canvas.width, mine.ctx.canvas.height);
      still(mine);
    }, 250);
    addSound(mine);
    offer(mine);
  }
  /** Is there any point in another picture yet? Never more than one waits behind the one going up. */
  function roomForStill({ channel, sent, drawn, last }) {
    return channel.readyState === 'open' && (sent - drawn < (link.pieces ? 1 : 2) || performance.now() - last > 150);
  }
  function sendScene({ stills, pieces }) {
    const data = pieces.finish(++stills.sent);
    stills.last = performance.now();
    stills.at.set(stills.sent, stills.last);
    window.BoxerPieces.pack(data).then((small) => {
      stills.bytes = small.byteLength;
      stills.channel.send(small);
    }).catch(() => { /* no room, or it's gone: the next will do */ });
  }
  function still(mine) {
    const { stills, ctx } = mine;
    if (!roomForStill(stills)) return;
    const { w, h } = STEPS[step];
    const picture = ctx.canvas.transferToImageBitmap();
    stills.last = performance.now();
    stills.at.set(++stills.sent, stills.last);
    stills.worker.postMessage({ n: stills.sent, picture, quality: QUALITY }, [picture]);
    if (ctx.canvas.width !== w) { ctx.canvas.width = w; ctx.canvas.height = h; }
  }
  /** The TV's put one up. Once a second: say how it's going, and go up or down a size. */
  function putUp(stills, [n, decode]) {
    const now = performance.now();
    if (!(n > stills.drawn)) return;
    stills.drawn = n;
    if (stills.at.has(n)) stills.lags.push(now - stills.at.get(n));
    stills.at.forEach((_, k) => { if (k <= n) stills.at.delete(k); });
    if (now - stills.since < 1000) return;
    const lags = stills.lags.splice(0).sort((a, b) => a - b);
    const long = now - stills.since;
    stills.since = now;
    const { w, h } = STEPS[step];
    if (long > 2000 || !lags.length || now - paintedAt > 200) return; // between games
    const middle = Math.round(lags[lags.length >> 1]);
    pace(`${link.pieces ? 'pieces' : 'stills'}, ${lags.length} fps · ${link.pieces ? `${Math.round(1000 * SCALE)}x${Math.round(560 * SCALE)}` : `${w}x${h}`} · ${middle} ms late, at worst ${Math.round(lags[lags.length - 1])} (phone ${Math.round(stills.encode)}, TV ${decode}, ${Math.round(stills.bytes / 1024)} KB)`);
    if (link.pieces) return;
    const enough = lags.length > STEPS[step].fps * 0.8;
    stills.poor = !enough || middle > 170 ? stills.poor + 1 : 0;
    stills.good = enough && middle < 130 ? stills.good + 1 : 0;
    if (stills.poor >= 3 && step > 0) {
      highest = --step;
      stills.poor = 0;
      stills.good = 0;
    } else if (stills.good >= 4 && step < highest) {
      step++;
      stills.good = 0;
    }
  }

  /** Full size from the first second, instead of small and blurry while it feels out how good the Wi-Fi is. */
  function quickStart(sdp) {
    const { bits } = KINDS[kind];
    const more = `x-google-start-bitrate=${Math.round(bits * 0.8)};x-google-min-bitrate=${Math.round(bits * 0.4)}`;
    return sdp.split(/(?=^m=)/m).map((part) => {
      if (!part.startsWith('m=video')) return part;
      const kinds = part.split('\r\n')[0].split(' ').slice(3);
      return kinds.reduce((text, k) => {
        const line = new RegExp(`^a=fmtp:${k} .*$`, 'm');
        if (line.test(text)) return /apt=/.test(line.exec(text)[0]) ? text : text.replace(line, (l) => `${l.trimEnd()};${more}\r`);
        return text.replace(new RegExp(`^(a=rtpmap:${k} .*)$`, 'm'), (l) => (/rtx|red|ulpfec/.test(l) ? l : `${l.trimEnd()}\r\na=fmtp:${k} ${more}\r`));
      }, part);
    }).join('');
  }

  function answered(mine, sdp) {
    mine.pc.setRemoteDescription({ type: 'answer', sdp: mine.track ? quickStart(sdp) : sdp }).then(() => {
      mine.early.forEach((c) => mine.pc.addIceCandidate(c).catch(() => {}));
      mine.early = null;
    }).catch(() => { if (link === mine) stopVideo(); });
  }

  /** Once a second the TV says how its video's going: add this phone's side, show it, and go up or down. */
  async function report(tv) {
    const mine = link;
    if (!mine || !mine.track) return;
    let now = null;
    (await mine.pc.getStats()).forEach((r) => {
      if (r.type === 'outbound-rtp' && (r.kind || r.mediaType) === 'video') now = r;
    });
    if (link !== mine || !now) return;
    const { was } = mine;
    mine.was = now;
    const sent = was ? now.framesEncoded - was.framesEncoded : 0;
    if (sent <= 0) return;
    const encode = Math.round(((now.totalEncodeTime - was.totalEncodeTime) / sent) * 1000);
    const lag = tv.behind + encode;
    const slow = !tv.by || /ffmpeg|vpx|dav1d|libgav1|openh264/i.test(tv.by); // no chip for it, as far as is known
    pace(`${tv.fps}/${sent} fps · ${tv.w}x${tv.h} · ${lag} ms late (phone ${encode}, decoding ${tv.decode}, TV ${tv.ms}) · ${tv.missed} missed · ${tv.by || '?'}${tv.chrome ? ` ${tv.chrome}` : ''}`);
    if (performance.now() - paintedAt > 200 || ++reports < 4) return; // between games, or only just started
    if (!chosen && tv.by && slow && window.BoxerPieces.can()) {
      best = PIECES;
      change(best);
      return;
    }
    const { fps } = KINDS[kind];
    const bad = lag > LATE || tv.missed > sent * 0.12 || tv.fps < sent * 0.8;
    late = bad ? late + 1 : 0;
    easy = !bad && lag < LATE / 2 && tv.missed <= 1 && sent > fps * 0.8 ? easy + 1 : 0;
    // Picked by hand it stays, unless the pictures are piling up.
    if (chosen && late >= 5 && lag > 1000) chosen = false;
    if (chosen) return;
    if (late >= 3) {
      best = kind + 1;
      change(best);
    } else if (easy === 8) {
      // With no chip, only if there's time to decode twice as much.
      const up = slow ? kind - 1 : 0;
      if (kind > best && up >= best && (!slow || tv.decode * fps < 400)) change(up);
      else remember();
    }
  }

  function heard(m) {
    if (m.type === 'want') {
      shared = !!m.shared;
      if (m.again || !link) startVideo();
    } else if (m.type === 'stop') stopVideo();
    else if (m.type === 'cannot') { if (link && kind < KINDS.length - 1) change(kind + 1); }
    else if (!link) return;
    else if (m.type === 'doing') report(m).catch(() => {});
    else if (m.type === 'answer') answered(link, m.sdp);
    else if (m.type === 'ice') {
      if (link.early) link.early.push(m.candidate);
      else link.pc.addIceCandidate(m.candidate).catch(() => {});
    }
    else if (m.type === 'video') streaming = !!m.on;
  }

  /** How the TV's doing, in small print: worth knowing when it looks slow. */
  function pace(text) {
    document.querySelectorAll('[data-tv-pace]').forEach((e) => { e.textContent = `TV: ${text}${tested} · picture ${kind + 1} of ${KINDS.length}, tap to change`; });
  }

  document.querySelectorAll('[data-tv-pace]').forEach((e) => e.addEventListener('click', () => {
    if (!link) return;
    chosen = true;
    tested = '';
    change((kind + 1) % KINDS.length);
    pace('changing…');
  }));

  // How long it really takes, TV and all, which nothing here can see: the TV
  // shows a white spot in a steady beat, and the player taps along with it.
  const BEAT = 1400;
  const BEATS = 9;
  const test = document.getElementById('tvTest');
  let tested = '';
  let flashUntil = 0;
  let beats = null; // when each spot was sent
  let taps = [];
  let beating = null;
  function blot(x) {
    const { width, height } = x.canvas;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(width / 2, height / 2, height * 0.3, 0, Math.PI * 2);
    x.fill();
  }
  function say(text) { document.getElementById('tvTestSay').textContent = text; }
  function endTest() {
    clearInterval(beating);
    beating = null;
    beats = null;
  }
  function startTest() {
    if (!link) return;
    endTest();
    beats = [];
    taps = [];
    say('Watch the TV. Tap here in time with the white spot.');
    test.showModal();
    beating = setInterval(() => {
      const now = performance.now();
      if (beats.length < BEATS) { beats.push(now); flashUntil = now + 150; return; }
      const middle = taps.sort((a, b) => a - b)[taps.length >> 1];
      endTest();
      if (taps.length < 3) { say('Not enough taps to tell. Close this and try again.'); return; }
      tested = ` · you saw it ${(middle / 1000).toFixed(2)} s late`;
      say(`About ${(middle / 1000).toFixed(2)} seconds from your phone to your eyes.`);
    }, BEAT);
  }
  if (test) {
    document.getElementById('tvTestPad').addEventListener('pointerdown', () => {
      // The first few are for finding the beat.
      if (!beats || beats.length < 4) return;
      const after = performance.now() - beats[beats.length - 1];
      taps.push(after > BEAT - 200 ? after - BEAT : after); // a hair early is early, not very late
    });
    document.getElementById('tvTestClose').addEventListener('click', () => test.close());
    test.addEventListener('close', endTest);
  }
  document.querySelectorAll('[data-tv-test]').forEach((e) => e.addEventListener('click', startTest));

  function connected(to) {
    session = to;
    recall();
    session.addMessageListener(CHANNEL, (channel, text) => {
      if (session !== to) return;
      let m;
      try { m = JSON.parse(text); } catch { return; }
      heard(m);
    });
    const name = session.getCastDevice().friendlyName;
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', `Playing on ${name}. Change or stop`);
    document.querySelectorAll('[data-tv-name]').forEach((e) => { e.textContent = name; });
    stayAwake();
    started();
  }

  function disconnected() {
    if (!session) return;
    session = null;
    stopVideo();
    letSleep();
    playing(false);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', 'Play on a TV');
  }

  window.BoxerCast = {
    connected: () => Boolean(session),
    showing: () => showing,
    playing,
    pace: ({ fps, size, lag }) => pace(`${fps} fps · ${size}% size · ${lag} ms behind`),
    /** Whether the TV's showing this phone's own drawing of the game (so it must be drawn, though not here). */
    streaming: () => showing && streaming,
    shared: () => showing && streaming && shared,
    /** What the game's to be drawn with, if it's for ready-made pieces. */
    pen: () => (showing && streaming && link && link.pieces ? link.pieces.pen : null),
    scale: SCALE,
    /** Whether the TV wants another picture yet. */
    ready() {
      if (!showing || !streaming || !link || !link.pieces) return true;
      const now = performance.now();
      if (now < link.stills.due - 4 || !roomForStill(link.stills)) { paintedAt = now; return false; }
      link.stills.due = Math.max(link.stills.due + 1000 / 15, now);
      return true;
    },
    /** Starts a picture (w x h), and gives what to draw it with; null for the canvas as usual. */
    begin(w, h) {
      if (!window.BoxerCast.pen()) return null;
      drawing = true;
      begun = performance.now();
      link.pieces.start(Math.round(w * SCALE), Math.round(h * SCALE));
      return link.pieces.pen;
    },
    /** Each picture of the game, once drawn. */
    picture(canvas) {
      if (!link || !link.ctx) return;
      const now = performance.now();
      paintedAt = now;
      if (link.stills) {
        const { stills, ctx, pieces } = link;
        if (pieces) {
          if (!drawing) return;
          drawing = false;
          if (now < flashUntil) blot(pieces.pen);
          stills.encode = now - begun;
          sendScene(link);
          return;
        }
        if (now < stills.due - 4 || !roomForStill(stills)) return;
        stills.due = Math.max(stills.due + 1000 / STEPS[step].fps, now);
        ctx.drawImage(canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
        if (now < flashUntil) blot(ctx);
        still(link);
        return;
      }
      // Phones can draw 90 or 120 a second: only as many as are wanted.
      const each = 1000 / KINDS[kind].fps;
      if (now < link.due - 4) return;
      link.due = Math.max(link.due + each, now);
      const { canvas: picture } = link.ctx;
      link.ctx.drawImage(canvas, 0, 0, picture.width, picture.height);
      if (now < flashUntil) blot(link.ctx);
      link.track.requestFrame();
    },
    /** Each tick of a game this phone has first: for a TV that's drawing it. */
    state(s, events) {
      const now = performance.now();
      if (!link || !link.news) return;
      const { news } = link;
      for (const e of events) link.events.push([link.sent + 1, e]); // sent until it's had them
      if (link.events.length > 200) link.events.splice(0, link.events.length - 200);
      // 30 a second, and never more than one waiting behind the one it's
      // drawing (unless that one's been lost).
      if (news.readyState !== 'open' || now - link.last < 28 || (link.sent - link.drawn >= 2 && now - link.last < 150)) return;
      link.last = now;
      link.at.set(++link.sent, now);
      news.send(JSON.stringify({ n: link.sent, s, e: link.events, ...(now < flashUntil ? { flash: 1 } : {}) }));
    },
    /** Where the sound goes: the TV, or this phone's speaker. */
    speaker: (ac) => (showing && streaming && link && link.sound && link.sound.context === ac ? link.sound : ac.destination),
    /** Hands the TV the key to watch with. */
    watch(key) { tell({ type: 'watch', key }); },
    /** What to do when a TV connects. */
    listen(fn) { started = fn; if (session) fn(); },
  };

  if (!APP_ID || window.BoxerTv) return; // (the TV runs the game's scripts too)

  // eslint-disable-next-line no-underscore-dangle
  window.__onGCastApiAvailable = (available) => {
    if (!available) return;
    const { CastContext, CastContextEventType, CastState, SessionState } = cast.framework;
    const context = CastContext.getInstance();
    const noTv = document.getElementById('noTv');
    // One may turn up while they're reading why there wasn't.
    context.addEventListener(CastContextEventType.CAST_STATE_CHANGED, () => {
      if (context.getCastState() !== CastState.NO_DEVICES_AVAILABLE && noTv.open) noTv.close();
    });
    context.addEventListener(CastContextEventType.SESSION_STATE_CHANGED, (e) => {
      if (e.sessionState === SessionState.SESSION_STARTED || e.sessionState === SessionState.SESSION_RESUMED) {
        connected(context.getCurrentSession());
      } else if (e.sessionState === SessionState.SESSION_ENDED) {
        disconnected();
      }
    });
    context.setOptions({
      receiverApplicationId: APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });
    // Google's own list of TVs, or "Stop casting" when there's one already.
    // With no TV found the button stays, and says so.
    button.addEventListener('click', () => {
      if (context.getCastState() === CastState.NO_DEVICES_AVAILABLE) noTv.showModal();
      else context.requestSession().catch(() => {});
    });
    document.getElementById('noTvClose').addEventListener('click', () => noTv.close());
    noTv.addEventListener('click', (e) => { if (e.target === noTv) noTv.close(); });
    button.hidden = false;
  };
  const sdk = document.createElement('script');
  sdk.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  document.head.append(sdk);
}());
