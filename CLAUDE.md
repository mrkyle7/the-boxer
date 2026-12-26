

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
- **The picture is video from the phone when it can be** (WebRTC, `startVideo` in `cast.js`, `answer` in `tv.js`, set up over the Cast channel). Kyle's Chromecast is a 3rd generation, far too slow to draw the game smoothly, but it has a chip for video. So while `TV.streaming()` the phone keeps drawing and making sound, though its own screen shows only buttons; anything that stops drawing or sound while casting must check `streaming()` as well as `showing()`. Only the picture of the game is video: results, the room and the home screen are the TV page's own, over it.
- Pictures go out the moment they're drawn (`requestFrame`), 60 a second; `VIDEO` in `cast.js` lists what it steps down to when the phone or TV can't keep up. The small print on the phone gives the milliseconds each step takes: ask Kyle for it before guessing at a delay.
- **A solo adventure started while casting runs on the phone** ("Running ahead" in `server.js` and `adventure-client.js`), as the trip to the server and back was too much on top of the video. The phone sends what was pressed at which tick; the server plays the same game along behind and its score is the one that counts. So `adventure.js` and `coop.js` must stay entirely decided by the seed and the presses: no `Math.random`, no clock. If the two copies disagree (`gist`), the phone goes back to the server's. Adventures with friends and fights with bots or more than two people still run on the server only.
- **A fight between two phones on the same Wi-Fi runs on the host's phone**, casting or not ("Two phones" in `server.js`, `public/peer.js`; Kyle asked for it). In a private room of two the phones connect straight to each other; only addresses on the same network are tried or shared. The server follows along the same way as above, and takes the fight over if the phones lose each other. So `game.js` must only use `game.random`, never `Math.random` or a clock.
- If no video comes, or it stops, the TV draws the game itself: at most 30 or so pictures a second, at a size `judge` in `tv.js` picks, scenery on its own canvas (`backdrop`). The server sends it no more than `TV_BEHIND` pictures it hasn't had, so it skips instead of running late. Effects that move per picture use `FX.steps`.
- A new kind of message to players that changes what they see needs adding to `TV_SEES` (or `SCREENS`) in `server.js`, or the TV won't get it.
- Anything new to press goes on the phone (`.casting` in `style.css`); `tv.css` hides buttons on the TV.
- Chromecasts can have old browsers: use nothing newer than what's there without a fallback (`tv.js` adds `roundRect`).
- `APP_ID` in `public/cast.js` is the receiver's ID from the owner's [Cast developer console](https://cast.google.com/publish) (a Custom Receiver at `https://boxer.cheetahmoongames.com/tv.html`). It's public. While it's empty there's no Cast button. Until the receiver is published there, only Chromecasts registered there by serial number are found.
- `tv.html` has no break reminder: nobody could answer it there, and the phone still shows it.
