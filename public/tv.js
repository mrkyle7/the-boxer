// The TV's side of casting: a Chromecast opens tv.html, and each phone casting
// to it (cast.js) sends it a key over Google Cast:
//
//   phone → TV   { type: 'watch', key }
//
// It then watches that phone's game straight from the game's server ("TVs" in
// server.js). This borrows the game's screens from index.html and runs its
// scripts, which check window.BoxerTv and never send anything, so a change to
// the game is on the TV as well. The picture of the game comes from the phone
// as video when this TV's up to it ("The phone's picture", below); until it does,
// or if it isn't, the TV draws it with those same scripts.
//
// Chromecasts can be years behind: keep to plain, older JavaScript here.
(function () {
  'use strict';

  const CHANNEL = 'urn:x-cast:com.cheetahmoongames.boxer';
  const $ = (id) => document.getElementById(id);

  // ---- Which phones --------------------------------------------------------

  let got = 0; // pictures of the game received
  const keys = new Map(); // a phone (its Cast sender) → its key
  let send = null; // to the server, while connected
  let again = null;

  function watch() {
    clearTimeout(again);
    if (send) send({ t: 'watch', keys: Array.from(keys.values()) });
    if (from && pc) say(from, { type: 'want', shared: keys.size > 1 });
  }

  function home() {
    $('tv-paused').hidden = true;
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'tv-home'));
  }

  // ---- Keeping up ------------------------------------------------------------
  //
  // A Chromecast is far slower than a phone. So the TV starts on a smaller
  // canvas (scaled up to the screen) at a steady 30 pictures a second, and goes
  // down a size if it can't keep that up, unless that turns out not to help.
  // Only one with plenty of time to spare tries a bigger size, and then 60.

  const SIZES = [0.8, 0.65, 0.5, 0.4]; // of 1000 x 560
  const LOOK = 15; // pictures drawn before a decision
  const STEADY = 8000; // ms with time to spare before trying for more
  let size = 1;
  let full = false; // 60 a second
  let most = 0; // the biggest and smallest sizes worth having
  let least = SIZES.length - 1;
  let mayFull = true;
  let tried = null; // the last change: 'more', or how slow it was before going down a size
  let lateBefore = false;
  let easySince = 0;
  let fresh = false; // a picture's being drawn this time round
  let pictures = 0; // since the last decision, how long they took up the TV, and how far apart they came
  let busy = 0;
  let apart = 0;
  let drawn = 0;
  let showing = false; // the phone's video, so there's nothing to draw here

  // The game asks to draw at every refresh of the screen. Here it's called at
  // the pace the TV can manage, and nothing at all happens in between: even an
  // empty refresh costs something.
  const refresh = window.requestAnimationFrame.bind(window);
  const waiting = [];
  let last = 0;
  window.requestAnimationFrame = (fn) => waiting.push(fn);
  const after = new MessageChannel(); // hears once the picture's been painted
  let began = 0;
  after.port1.onmessage = () => {
    const took = performance.now() - began;
    if (fresh) {
      busy += took;
      if (++pictures >= LOOK) judge();
    }
    const gap = (full ? 16 : 33) - took;
    // A few ms early, to be ready for the refresh it's meant for.
    if (gap > 14) setTimeout(() => refresh(turn), gap - 12);
    else refresh(turn);
  };
  function turn(now) {
    if (fresh && now - last < 1500) apart += now - last;
    last = now;
    began = performance.now();
    fresh = false;
    if (showing || isNear()) { setTimeout(() => refresh(turn), 100); return; } // the phone's drawing, or saying when to
    if (told) { told = false; if (send) send({ t: 'video', on: false }); } // the phone's stopped: back to the server's news
    draw(now);
    after.port2.postMessage(0);
  }
  let lastDrawn = 0;
  function draw(now) {
    lastDrawn = Math.max(now, lastDrawn + 1); // the two ways of drawing tell the time a little differently
    for (const fn of waiting.splice(0)) {
      try { fn(lastDrawn); } catch (err) { setTimeout(() => { throw err; }); }
    }
    if (now < flashUntil && painting) blot(painting);
  }
  refresh(turn);

  function judge() {
    const now = performance.now();
    const each = apart / pictures;
    const cost = busy / pictures;
    pictures = 0;
    busy = 0;
    apart = 0;
    if (typeof tried === 'number') { // a size smaller: is it any quicker?
      if (cost >= tried) { size--; least = size; }
      tried = null;
    }
    if (cost > 9 || each > (full ? 20 : 38)) easySince = now;
    if (each <= (full ? 20 : 39)) lateBefore = false;
    else if (!lateBefore) lateBefore = true; // once can happen to anyone
    else {
      lateBefore = false;
      if (full) { full = false; mayFull = false; }
      else if (tried === 'more') { size++; most = size; }
      else if (size < least) { size++; tried = cost; return; }
      tried = null;
    }
    if (now - easySince < STEADY) return;
    easySince = now;
    tried = 'more';
    if (size > most) size--;
    else if (mayFull && !full) full = true;
    else tried = null;
  }

  // Stands in for perf.js, which is for phones and computers.
  const pace = {
    frame() {},
    ratio: () => SIZES[size],
    level: () => size,
    behind: () => true, // scenery's painted ahead a little at a time
    fine: () => false,
  };

  // The game's canvases are never seen through, which is less work to show.
  const context2d = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(kind, options) {
    const solid = this.id === 'canvas' || this.id === 'adv-canvas';
    return context2d.call(this, kind, solid ? Object.assign({ alpha: false }, options) : options);
  };

  // The scenery's kept as a picture of its own, drawn every third time.
  const backs = new Map();
  let painting = null; // what the game was last drawn on
  function backdrop(front, dpr, W, H, what, draw) {
    const canvas = front.canvas;
    fresh = true;
    drawn++;
    painting = front;
    let b = backs.get(canvas);
    if (!b) {
      const c = document.createElement('canvas');
      b = { c, x: c.getContext('2d', { alpha: false }), age: 0, what: '' };
      backs.set(canvas, b);
    }
    const resized = b.c.width !== canvas.width || b.c.height !== canvas.height;
    if (resized) { b.c.width = canvas.width; b.c.height = canvas.height; }
    if (resized || b.what !== what || ++b.age >= 3) {
      b.age = 0;
      b.what = what;
      b.x.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(b.x);
    }
    front.save();
    front.setTransform(1, 0, 0, 1, 0, 0);
    front.drawImage(b.c, 0, 0);
    front.restore();
  }

  // ---- The phone's picture ---------------------------------------------------
  //
  // The phone whose game this is draws it anyway, so it's asked for that as
  // live video, which is no trouble for a Chromecast.

  let say = () => {}; // to a phone: (sender, message)
  let from = null; // the phone being asked
  let pc = null;
  let tries = 0;
  let statsTimer = null;

  const video = document.createElement('video');
  video.id = 'tv-video';
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true; // the sound comes separately, so the picture never waits for it
  // Or whole pictures, one at a time (see `arrived`).
  const board = document.createElement('canvas');
  board.id = 'tv-still';
  const chalk = board.getContext('bitmaprenderer');
  const table = document.createElement('canvas'); // for ready-made pieces (tv-pieces.js)
  table.id = 'tv-pieces';
  let tiles = null;
  const speaker = new Audio();
  speaker.autoplay = true;

  function show(on) {
    if (showing === on) return;
    showing = on;
    document.body.classList.toggle('video', on);
    document.body.classList.toggle('stills', on && !!pc && !!pc.stills);
    document.body.classList.toggle('pieces', on && !!pc && !!pc.pieces);
    if (send) send({ t: 'video', on });
    if (from) say(from, { type: 'video', on });
  }
  function hangUp() {
    clearInterval(statsTimer);
    if (pc) { pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null; pc.close(); }
    pc = null;
    show(false);
    video.srcObject = null;
    speaker.srcObject = null;
  }
  /** Asks the phone that's got the game on the TV for its picture. */
  function ask(key) {
    const sender = Array.from(keys.keys()).find((k) => keys.get(k) === key) || null;
    if (sender !== from) {
      if (from) say(from, { type: 'stop' });
      hangUp();
      from = sender;
      tries = 0;
    }
    if (from && window.RTCPeerConnection) say(from, { type: 'want', shared: keys.size > 1, again: !pc });
  }
  function failed() {
    hangUp();
    if (++tries > 2 || !from) return; // it's drawn here instead
    setTimeout(() => { if (from && !pc) say(from, { type: 'want', shared: keys.size > 1, again: true }); }, 3000);
  }

  function answer(sdp, draw, stills, pieces) {
    hangUp();
    const to = from;
    const mine = pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    heard = 0; // it counts from one again
    mine.early = []; // ways to reach the phone that came before its offer was dealt with
    mine.ontrack = (e) => {
      // As soon as each picture arrives: this is for playing, not watching.
      if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0;
      if ('playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = 0;
      const el = e.track.kind === 'video' ? video : speaker;
      el.srcObject = new MediaStream([e.track]);
      const playing = el.play();
      if (playing) playing.catch(() => {});
    };
    mine.onicecandidate = (e) => { if (e.candidate) say(to, { type: 'ice', candidate: e.candidate.toJSON() }); };
    mine.onconnectionstatechange = () => { if (mine.connectionState === 'failed') failed(); };
    mine.setRemoteDescription({ type: 'offer', sdp })
      .then(() => {
        mine.early.splice(0).forEach((c) => mine.addIceCandidate(c).catch(() => {}));
        mine.early = null;
        return mine.createAnswer();
      })
      .then((a) => mine.setLocalDescription(a))
      .then(() => { if (pc === mine) say(to, { type: 'answer', sdp: mine.localDescription.sdp }); })
      .catch(() => { if (pc === mine) failed(); });
    if (stills) {
      mine.stills = { heard: 0, up: 0, next: null, busy: false, at: performance.now() };
      if (pieces) {
        tiles = tiles || window.BoxerTvPieces.create(table, window.BoxerPieces.PAGE, window.BoxerPieces.PAGES);
        if (!tiles || !window.DecompressionStream) { say(to, { type: 'cannot' }); hangUp(); return; }
        // Its graphics chip can give up: the phone moves on to a way that doesn't need it.
        table.addEventListener('webglcontextlost', () => { if (pc === mine) { say(to, { type: 'cannot' }); hangUp(); } }, { once: true });
        mine.pieces = true;
      }
      mine.ondatachannel = (e) => {
        e.channel.binaryType = 'arraybuffer';
        if (e.channel.label === 'tiles') { e.channel.onmessage = (m) => { if (pc === mine) tiles.tile(m.data); }; return; }
        if (pieces) { e.channel.onmessage = (m) => { if (pc === mine) sceneArrived(mine, e.channel, m.data); }; return; }
        e.channel.onmessage = (m) => { if (pc === mine) arrived(mine, e.channel, m.data); };
      };
      // There are a few a second even between games.
      statsTimer = setInterval(() => { if (performance.now() - mine.stills.at > (showing ? 4000 : 12000)) failed(); }, 1000);
      return;
    }
    if (draw) {
      mine.ondatachannel = (e) => { e.channel.onmessage = (m) => { if (pc === mine) near(e.channel, m.data); }; };
      return;
    }
    // It's on once there's really something to see. If it never comes, or
    // stops coming (even between games there are a few a second), it's off.
    let before = -1;
    let last = {};
    let wait = 0;
    let behind = 0; // from being drawn on the phone to being on the screen, in ms
    let soonest = Infinity;
    let least = 0; // and how long that one waited here, which the others' waits are on top of
    let still = 0;
    let waits = 0;
    const seen = (now, about) => {
      if (pc !== mine) return;
      if (about.receiveTime) wait = Math.round(about.expectedDisplayTime - about.receiveTime);
      const whole = about.expectedDisplayTime - about.captureTime;
      if (whole >= 0 && whole < 60000) behind = Math.round(whole);
      else if (about.rtpTimestamp !== undefined) {
        // Not told when it was drawn: how much later than the promptest one, then.
        const late = about.expectedDisplayTime - about.rtpTimestamp / 90;
        if (late < soonest) { soonest = late; least = wait; }
        behind = Math.round(least + late - soonest);
      }
      video.requestVideoFrameCallback(seen);
    };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(seen);
    statsTimer = setInterval(() => mine.getStats().then((all) => {
      if (pc !== mine) return;
      all.forEach((r) => {
        if (r.type !== 'inbound-rtp' || (r.kind || r.mediaType) !== 'video') return;
        const had = r.framesDecoded || 0;
        const fps = before < 0 ? 0 : had - before;
        if (had > 0 && fps > 0) { still = 0; show(true); } else still++;
        // Since last time, in ms a picture.
        const per = (total, count) => {
          const n = (r[count] || 0) - (last[count] || 0);
          return n > 0 ? Math.round((((r[total] || 0) - (last[total] || 0)) / n) * 1000) : 0;
        };
        const decode = per('totalDecodeTime', 'framesDecoded');
        const ms = wait || per('jitterBufferDelay', 'jitterBufferEmittedCount') + decode;
        if (showing) {
          say(to, {
            type: 'doing', fps, w: video.videoWidth, h: video.videoHeight, decode,
            behind: behind || ms,
            ms, // from arriving to being on the screen
            chrome: (/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1],
            missed: (r.framesDropped || 0) - (last.framesDropped || 0), by: r.decoderImplementation,
          });
        }
        last = r;
        before = had;
      });
      if (showing ? still >= 4 : ++waits >= 12) failed();
    }), 1000);
  }

  // Each picture whole, as a JPEG with its number in front. It's unpacked off to
  // one side and handed straight to the screen, so there's next to nothing for
  // this page to do. One that's overtaken is never shown.
  const SETTLE = 60; // ms
  function arrived(mine, channel, data) {
    const s = mine.stills;
    const n = new DataView(data).getUint32(0);
    s.at = performance.now();
    if (n <= s.heard) return;
    s.heard = n;
    s.next = [n, data];
    if (!s.busy) unpack(mine, channel);
  }
  /** A scene of ready-made pieces: straight to the graphics chip. */
  function sceneArrived(mine, channel, data) {
    const s = mine.stills;
    const n = new DataView(data).getUint32(0, true);
    const began = performance.now();
    s.at = began;
    if (n <= s.heard) return;
    s.heard = n;
    window.BoxerPieces.unpack(data).then((scene) => {
      if (pc !== mine || n !== s.heard) return;
      tiles.scene(scene);
      const took = Math.round(performance.now() - began);
      show(true);
      refresh(() => setTimeout(() => { if (channel.readyState === 'open') channel.send(`${n} ${took}`); }, window.BoxerTv.settle));
    }).catch(() => {}); // spoiled on the way: the next will do
  }
  function unpack(mine, channel) {
    const s = mine.stills;
    const [n, data] = s.next;
    s.next = null;
    s.busy = true;
    const began = performance.now();
    const done = () => {
      s.busy = false;
      if (s.next && pc === mine) unpack(mine, channel);
    };
    createImageBitmap(new Blob([new Uint8Array(data, 4)], { type: 'image/jpeg' })).then((picture) => {
      if (pc !== mine) { picture.close(); return; }
      const took = Math.round(performance.now() - began);
      if (board.width !== picture.width || board.height !== picture.height) {
        board.width = picture.width;
        board.height = picture.height;
      }
      chalk.transferFromImageBitmap(picture);
      show(true);
      // It's only really up once the graphics chip has done with it, which this
      // page can't see. Asked for the next too soon, they queue in there: on
      // Kyle's, saying so a little later took 50 ms off, and lost no pictures.
      refresh(() => setTimeout(() => { if (channel.readyState === 'open') channel.send(`${n} ${took}`); }, SETTLE));
      done();
    }).catch(done);
  }

  // Sent the game itself by the phone that's running it: drawn from that, not
  // the server's news of it, which comes the long way round. Each picture's
  // drawn the moment its news arrives, not at the next turn, and the phone's
  // told once it's on its way to the screen, so that none ever queue up.
  let hear = null; // the game's own messages
  let nearAt = -1e9;
  let told = false; // the server knows it needn't send much
  let shown = 0; // the last news drawn, and the last that was heard
  let heard = 0;
  let going = false; // one's on its way to the screen
  let more = false; // and there's newer news already
  let flashUntil = 0; // the delay test (cast.js)
  const isNear = () => performance.now() - nearAt < 300;

  function near(channel, data) {
    const m = JSON.parse(data);
    if (m.n <= heard) return; // overtaken on the way
    const first = heard;
    heard = m.n;
    if (!isNear()) { size = Math.max(size, 2); sizeUp.length = 0; }
    nearAt = performance.now();
    if (m.flash) flashUntil = nearAt + 150;
    if (!told && send) { told = true; send({ t: 'video', on: true }); }
    // What happened is sent again until it's known to have got here.
    if (hear && m.s) hear({ t: 'state', s: m.s, e: m.e.filter(([n]) => n > first).map(([, e]) => e), near: true });
    if (going) more = true;
    else putUp(channel);
  }
  function putUp(channel) {
    going = true;
    more = false;
    const at = performance.now();
    const n = heard;
    draw(at);
    const cost = ++shown % 10 === 0 ? sizeFor(at) : 0;
    refresh(() => {
      if (channel.readyState === 'open') channel.send(`${n} ${Math.round(SIZES[size] * 100)} ${Math.round(cost)}`);
      going = false;
      if (more && channel.readyState === 'open') putUp(channel);
    });
  }

  // Drawing only asks for a picture: a slow TV may not have made it for a while
  // yet. Reading a pixel back waits until it has, so that's how long it takes.
  const sizeUp = [];
  let probe = null;
  let roomSince = 0;
  function sizeFor(at) {
    if (!painting) return 0;
    if (!probe) {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      probe = c.getContext('2d');
    }
    probe.drawImage(painting.canvas, 0, 0, 1, 1, 0, 0, 1, 1);
    probe.getImageData(0, 0, 1, 1);
    const now = performance.now();
    sizeUp.push(now - at);
    if (sizeUp.length < 3) return now - at;
    const typical = sizeUp.splice(0).sort((a, b) => a - b)[1];
    if (typical > 10) roomSince = now;
    if (typical > 24 && size < 2) size++; // smaller than half is no quicker, only blurrier
    else if (now - roomSince > STEADY && size > 1) { size--; roomSince = now; }
    return typical;
  }
  /** A big white spot, for the delay test. */
  function blot(x) {
    const { width, height } = x.canvas;
    x.save();
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.fillStyle = '#fff';
    x.beginPath();
    x.arc(width / 2, height / 2, height * 0.3, 0, Math.PI * 2);
    x.fill();
    x.restore();
  }

  // The server's told how far along this is, so it can hold back when the TV
  // or its Wi-Fi can't keep up (the picture would run later and later), and
  // the phone can say how the TV's doing.
  let toldAt = 0;
  function received() {
    got++;
    if (got % 2 || !send) return;
    const now = performance.now();
    const m = { t: 'got', n: got };
    if (!showing && now - toldAt > 2000) {
      m.fps = Math.round((drawn * 1000) / (now - toldAt));
      m.size = Math.round(SIZES[size] * 100);
      drawn = 0;
      toldAt = now;
    }
    send(m);
  }

  window.BoxerTv = {
    settle: 20, // ms between a scene of pieces being put up and asking for the next
    pace,
    backdrop,
    /** Drawing straight from the phone's news: show things where they are, without easing them there. */
    near: isNear,
    /** More than one player looking at this TV. */
    shared: () => keys.size > 1,
    open(fn, onMessage) { send = fn; hear = onMessage; got = 0; watch(); told = false; if (showing) send({ t: 'video', on: true }); },
    close() { send = null; clearTimeout(again); home(); },
    /** Messages only a TV gets. True if there's nothing more to do with this one. */
    message(m) {
      if (m.t === 'home') { home(); return true; }
      if (m.t === 'lead') { ask(m.key); return true; }
      if (m.t === 'paused') { $('tv-paused').hidden = !m.on; return true; }
      // A phone that has lost its connection may be back in a moment, and a
      // new one's key can get here first.
      if (m.t === 'watching') { if (m.missing.length) again = setTimeout(watch, 3000); return true; }
      if (m.t === 'state' && !m.near) {
        received();
        if (!m.last && isNear()) return true;
      }
      if (m.t !== 'state') $('tv-paused').hidden = true;
      if (m.t === 'room') { m.host = false; m.you = -1; } // whose room it is, not "yours"
      return false;
    },
  };

  // ---- The game --------------------------------------------------------------

  // The drawing uses this, and older Chromecasts don't have it.
  const pen = CanvasRenderingContext2D.prototype;
  if (!pen.roundRect) {
    pen.roundRect = function roundRect(x, y, w, h, radius) {
      const r = Math.max(0, Math.min(Number(radius) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
    };
  }

  fetch('/').then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((text) => {
    const page = new DOMParser().parseFromString(text, 'text/html');
    const app = document.importNode(page.getElementById('app'), true);
    app.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    app.prepend($('tv-home'));
    app.prepend(video);
    app.prepend(board);
    app.prepend(table);
    document.body.prepend(app);
    // Its own scripts, in order (not the site's, like break.js).
    page.querySelectorAll('body script[src]').forEach((s) => {
      const el = document.createElement('script');
      el.src = `/${s.getAttribute('src')}`;
      el.async = false;
      document.body.append(el);
    });
  }).catch(() => setTimeout(() => location.reload(), 5000));

  // ---- The phones ----------------------------------------------------------------

  if (!window.cast || !cast.framework) return; // opened in an ordinary browser
  const context = cast.framework.CastReceiverContext.getInstance();
  say = (sender, message) => { try { context.sendCustomMessage(CHANNEL, sender, message); } catch (err) { /* gone */ } };
  context.addCustomMessageListener(CHANNEL, (event) => {
    const m = event.data;
    if (!m) return;
    if (m.type === 'watch' && typeof m.key === 'string') {
      // The same phone with a new key has been away: start its picture again.
      if (event.senderId === from) { hangUp(); from = null; }
      keys.set(event.senderId, m.key);
      watch();
    } else if (event.senderId !== from) return;
    else if (m.type === 'offer') answer(m.sdp, m.draw, m.stills, m.pieces);
    else if (m.type === 'ice' && pc) {
      if (pc.early) pc.early.push(m.candidate);
      else pc.addIceCandidate(m.candidate).catch(() => {});
    }
  });
  context.addEventListener(cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => {
    if (event.senderId === from) { hangUp(); from = null; }
    if (keys.delete(event.senderId)) watch();
  });
  const options = new cast.framework.CastReceiverOptions();
  options.disableIdleTimeout = true; // it plays no video, so it always looks idle
  options.skipPlayersLoad = true;
  options.customNamespaces = { [CHANNEL]: cast.framework.system.MessageType.JSON };
  context.start(options);
}());
