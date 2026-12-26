

## Break reminders

**It's a live game** ("Turn-based or live" in mrkyle7/cheetahmoongames' ADDING_A_GAME.md). Every page a player plays on loads `<script src="https://cheetahmoongames.com/break.js" defer></script>`, which asks players to take a break after a stretch of play across all the games (30 minutes unless they or their parent chose otherwise). `test/break-reminders.test.js` checks every page has it; keep that test, and add the tag to any new page.

Because it's live, the game must also:
- **pause when a reminder comes up:** it listens for `cheetahmoon:pause` on `window` and pauses (and stays paused until the player resumes; `cheetahmoon:resume` says the pop-up has gone);
- **never get a reminder mid-level:** it calls `CheetahMoon.breaks.busy(true)` when a level, round, race or battle starts and `busy(false)` when it ends, so reminders come between them. Guard the calls (`window.CheetahMoon && CheetahMoon.breaks && ...`): the game can load before break.js.
Keep both as the game changes.

## The Cheetah Moon

- **The Cheetah Moon in its logo.** `public/icon.svg`, the PNGs made from it and the home page card always show the Cheetah Moon: a gold moon with a cheetah's dark spots, in a `<g class="cheetah-moon">`. `test/server.test.js` checks the icon; never loosen or delete that test. See "The Cheetah Moon" in ADDING_A_GAME.md.

## Version number

- **A version number in the footer.** The game's version is `version` in `package.json`, shown small beside the "Buy me a coffee" badge (`/api/me` sends it). Bump it with every change that goes to `main`: the minor number for something new (1.1.0), the last for a fix (1.0.1). `test/version.test.js` checks the page shows it; keep that test. See "Version number" in ADDING_A_GAME.md.

## Leaderboard notifications

Kyle asked for these (`push.js`, `public/alerts.js`, the end of `public/sw.js`): players who turned on "Tell me if I'm beaten" on the leaderboard, and aren't looking at the game, get a notification when somebody passes them out of one of the top three places on a score board (not Total points). `add` in `scores.js` says who that is; it counts players ahead, not lines, since a player can be on a board more than once. Entries keep the player's account id for this: `shown()` takes it off, and it must never reach a page. Scores saved before this have no account, so nobody is told about those.

## Casting to a TV

The phone stays the player and becomes the controller; the Chromecast opens `public/tv.html`, which watches the phone's game over its own connection to the server. The phone gives the TV a key over Google Cast and nothing else ("TVs" in `server.js`, `public/cast.js`, `public/tv.js`).

- The TV runs the game's own scripts and screens, taken from `index.html`, so changes to the game show up there too. `window.BoxerTv` is set on it, and it never sends anything a player would.
- **The picture is video from the phone when the TV's up to it** (WebRTC, `startVideo` in `cast.js`, `answer` in `tv.js`, set up over the Cast channel). While `TV.streaming()` the phone keeps drawing and making sound, though its own screen shows only buttons; anything that stops drawing or sound while casting must check `streaming()` as well as `showing()`. Only the picture of the game is video: results, the room and the home screen are the TV page's own, over it.
- **Kyle's Chromecast (3rd generation) decodes this video in software** (its stats say FFmpeg), and video it can't keep up with piles up: 3 seconds late at 768x432. Even at 480x270, keeping up, Kyle found it a second behind and unplayable, and said worse graphics are fine if it's quick. Drawing the game there took it 180 ms a picture, no quicker at 30% size. Its graphics chip is the limit: whole JPEG pictures (`stills`: `startStills` in `cast.js`, `public/stills.js`, `arrived` in `tv.js`) showed at 7 or 8 a second, 160 to 210 ms after reaching it, as pictures queue there after the page thinks they're up. Ready-made pieces moved about by that chip took 86 ms at 10 a second in a test (not the real game). So a TV that says it has no chip for video gets `pieces`, like an old games console: `BoxerPieces` (`public/pieces.js`) gives the game a `pen` that works like a canvas's context but makes triangles and tiles; each tile (scenery, words, shading) is sent once, and each picture is then only where things go (`public/tv-pieces.js` draws them with WebGL). One picture is on its way at a time, and the TV waits a little (`settle` in `tv.js`) before asking for the next. The last of the `KINDS` in `cast.js` sends the game's ticks for the TV to draw (`state` in `cast.js`, `near` in `tv.js`). Others start small, go down and start afresh when it's late, and go up only with time to spare; what suits a TV is remembered on the phone. "Test the delay" on the phone (`startTest`) measures the lot, the TV's own delay too, by having the player tap along with a spot on the TV. The small print says which is on, how late it is and why; tapping it tries the next. Ask Kyle for it before guessing at a delay.
- **Some games run on a phone, not the server** ("Running ahead" and "Phones together" in `server.js`; `public/ahead.js`, `public/peer.js`; Kyle asked for same-Wi-Fi play in all modes): playing alone while casting, and any private room where everyone's phone can connect straight to the host's, which runs the game. Only addresses on the same network are tried or shared, and quick matches never do it, as those are strangers. The phone tells the server what was pressed at which tick; the server plays the same game along behind, its score is the one that counts, and it takes the game over if the phones lose each other, the host leaves, the host's device is too slow, or the two copies disagree (`gist`). So `game.js`, `bot.js`, `adventure.js` and `coop.js` must be entirely decided by the seed and the presses: no `Math.random`, no clock.
- **Drawing for `pen`:** it knows the canvas calls the game uses, not all of them (no `filter`, no shadows, only convex clips, plain-colour words). Drawing code gets it as `ctx` from `BoxerCast.begin`, so never keep hold of a canvas's own context. A picture that's painted over must say so (`stamp` in `fx.js`), and big detailed drawings should go through `FX.picture`, `FX.strip` or `FX.sprite`, so they're sent once. After changing how something looks, look at it on a pretend TV on this kind too.
- If no video comes, or it stops, the TV draws the game itself: at most 30 or so pictures a second, at a size `judge` in `tv.js` picks, scenery kept as a picture of its own (`backdrop`). The server sends it no more than `TV_BEHIND` pictures it hasn't had, so it skips instead of running late. Effects that move per picture use `FX.steps`.
- A new kind of message to players that changes what they see needs adding to `TV_SEES` (or `SCREENS`) in `server.js`, or the TV won't get it.
- Anything new to press goes on the phone (`.casting` in `style.css`); `tv.css` hides buttons on the TV.
- Chromecasts can have old browsers: use nothing newer than what's there without a fallback (`tv.js` adds `roundRect`).
- `APP_ID` in `public/cast.js` is the receiver's ID from the owner's [Cast developer console](https://cast.google.com/publish) (a Custom Receiver at `https://boxer.cheetahmoongames.com/tv.html`). It's public. While it's empty there's no Cast button. Until the receiver is published there, only Chromecasts registered there by serial number are found.
- `tv.html` has no break reminder: nobody could answer it there, and the phone still shows it.
