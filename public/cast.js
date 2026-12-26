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
//                         { type: 'video', on } (it's showing, or not), { type: 'pace', text }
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

  const VIDEO = { w: 1024, h: 576, fps: 30, bits: 5e6 };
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
    picture.width = VIDEO.w;
    picture.height = VIDEO.h;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const mine = link = { pc, ctx: picture.getContext('2d', { alpha: false }), sound: null, timer: 0, early: [] };
    // Something to show between games, as nothing's sent while nothing changes.
    let blink = 0;
    const blank = () => {
      if (performance.now() - paintedAt < 400) return;
      mine.ctx.fillStyle = blink++ % 2 ? '#0c1017' : '#0c1018';
      mine.ctx.fillRect(0, 0, VIDEO.w, VIDEO.h);
    };
    mine.timer = setInterval(blank, 250);
    blank();
    const [track] = picture.captureStream(VIDEO.fps).getVideoTracks();
    track.contentHint = 'motion';
    const video = pc.addTransceiver(track, {
      direction: 'sendonly', streams: [new MediaStream([track])], sendEncodings: [{ maxBitrate: VIDEO.bits, maxFramerate: VIDEO.fps }],
    });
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

  function heard(m) {
    if (m.type === 'want') {
      shared = !!m.shared;
      if (m.again || !link) startVideo();
    } else if (m.type === 'stop') stopVideo();
    else if (m.type === 'pace') pace(m.text);
    else if (!link) return;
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
      paintedAt = performance.now();
      link.ctx.drawImage(canvas, 0, 0, VIDEO.w, VIDEO.h);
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
