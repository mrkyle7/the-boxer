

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
