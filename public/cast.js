// Playing on a TV: the phone's side of Google Cast. The phone stays in the
// game and becomes its controller. It gives the TV (tv.html, tv.js) a key that
// lets it watch this phone's game (see "TVs" in server.js), and sends it the
// picture and the sound as live video, straight across the Wi-Fi (WebRTC):
// Chromecasts are good at showing video and very slow at drawing. If the video
// can't get through, the TV draws the game itself.
//
// Over Cast:  phone → TV  { type: 'watch', key }, { type: 'offer', sdp }, { type: 'ice', candidate }
//             TV → phone  { type: 'want', shared } (send your picture), { type: 'stop' },
//                         { type: 'answer', sdp }, { type: 'ice', candidate },
//                         { type: 'video', on } (it's showing, or not),
//                         { type: 'doing', fps, w, h, ms, decode, missed, by } (once a second)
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

  // Best first. 60 a second is both smoother and quicker to show; if the
  // phone or the TV can't keep up, it's the next one down.
  const VIDEO = [
    { w: 1024, h: 576, fps: 60, bits: 7e6 },
    { w: 1024, h: 576, fps: 30, bits: 5e6 },
    { w: 768, h: 432, fps: 30, bits: 3e6 },
  ];
  let kind = 0;
  let struggled = 0; // seconds in a row it hasn't kept up
  let link = null; // { pc, ctx, sound, timer } while there's a TV to send to
  let streaming = false; // the TV's showing it
  let shared = false; // with other players looking at the same TV
  let paintedAt = 0;

  function stopVideo() {
    streaming = false;
    if (!link) return;
    clearInterval(link.timer);
    link.pc.close();
    link = null;
  }

  async function startVideo() {
    stopVideo();
    if (!window.RTCPeerConnection || !HTMLCanvasElement.prototype.captureStream) return;
    const picture = document.createElement('canvas');
    picture.width = VIDEO[kind].w;
    picture.height = VIDEO[kind].h;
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
      direction: 'sendonly', streams: [new MediaStream([track])], sendEncodings: [{ maxBitrate: VIDEO[kind].bits, maxFramerate: VIDEO[kind].fps }],
    });
    mine.sender = video.sender;
    // H.264 first: the kind phones and Chromecasts have chips for.
    const can = window.RTCRtpSender.getCapabilities && window.RTCRtpSender.getCapabilities('video');
    if (can && video.setCodecPreferences) {
      const h264 = (c) => c.mimeType.toLowerCase() === 'video/h264';
      video.setCodecPreferences([...can.codecs.filter(h264), ...can.codecs.filter((c) => !h264(c))]);
    }
    const ac = window.BoxerArt && window.BoxerArt.sound.context();
    if (ac) {
      // In a stream of its own, so the picture never waits for it.
      mine.sound = ac.createMediaStreamDestination();
      pc.addTransceiver(mine.sound.stream.getAudioTracks()[0], { direction: 'sendonly', streams: [mine.sound.stream] });
    }
    pc.onicecandidate = (e) => { if (e.candidate && link === mine) tell({ type: 'ice', candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (link === mine && pc.connectionState === 'failed') stopVideo(); };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      if (link === mine) tell({ type: 'offer', sdp: pc.localDescription.sdp });
    } catch { if (link === mine) stopVideo(); }
  }

  /** Full size from the first second, instead of small and blurry while it feels out how good the Wi-Fi is. */
  function quickStart(sdp) {
    const more = 'x-google-start-bitrate=3000;x-google-min-bitrate=1200';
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
    mine.pc.setRemoteDescription({ type: 'answer', sdp: quickStart(sdp) }).then(() => {
      mine.early.forEach((c) => mine.pc.addIceCandidate(c).catch(() => {}));
      mine.early = null;
    }).catch(() => { if (link === mine) stopVideo(); });
  }

  /** The next kind of video down, without starting again. */
  function easier() {
    if (kind >= VIDEO.length - 1) return;
    const { w, h, fps, bits } = VIDEO[++kind];
    const { canvas } = link.ctx;
    if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
    const how = link.sender.getParameters();
    if (!how.encodings || !how.encodings.length) return;
    how.encodings[0].maxBitrate = bits;
    how.encodings[0].maxFramerate = fps;
    link.sender.setParameters(how).catch(() => {});
  }

  /** Once a second the TV says how it's going: add this phone's side, show it, and ease off if it's too much. */
  async function report(tv) {
    const mine = link;
    if (!mine) return;
    let now = null;
    let wifi = 0;
    (await mine.pc.getStats()).forEach((r) => {
      if (r.type === 'outbound-rtp' && (r.kind || r.mediaType) === 'video') now = r;
      if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime) wifi = Math.round(r.currentRoundTripTime * 500);
    });
    if (link !== mine || !now) return;
    const { was } = mine;
    mine.was = now;
    const sent = was ? now.framesEncoded - was.framesEncoded : 0;
    if (sent <= 0) return;
    const encode = Math.round(((now.totalEncodeTime - was.totalEncodeTime) / sent) * 1000);
    const chip = String(tv.by || '').replace(/VideoDecoder|Decoder/g, '');
    pace(`${tv.fps}/${sent} fps · ${tv.w}x${tv.h} · phone ${encode} + wifi ${wifi} + TV ${tv.ms} ms · ${tv.missed} missed${chip ? ` · ${chip}` : ''}`);
    if (performance.now() - paintedAt > 200) return; // between games
    const each = 1000 / VIDEO[kind].fps;
    const late = tv.missed > sent * 0.12 || tv.fps < sent * 0.8 || tv.decode > each * 0.9 || encode > each * 1.5;
    struggled = late ? struggled + 1 : 0;
    if (struggled >= 4) { struggled = 0; easier(); }
  }

  function heard(m) {
    if (m.type === 'want') {
      shared = !!m.shared;
      if (m.again || !link) startVideo();
    } else if (m.type === 'stop') stopVideo();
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
    document.querySelectorAll('[data-tv-pace]').forEach((e) => { e.textContent = `TV: ${text}`; });
  }

  function connected(to) {
    session = to;
    kind = 0;
    struggled = 0;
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
    /** Each picture of the game, once drawn. */
    picture(canvas) {
      if (!link) return;
      const now = performance.now();
      paintedAt = now;
      // Phones can draw 90 or 120 a second: only as many as are wanted.
      const each = 1000 / VIDEO[kind].fps;
      if (now < link.due - 4) return;
      link.due = Math.max(link.due + each, now);
      const { canvas: picture } = link.ctx;
      link.ctx.drawImage(canvas, 0, 0, picture.width, picture.height);
      link.track.requestFrame();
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
