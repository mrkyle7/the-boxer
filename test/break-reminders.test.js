'use strict';

// Every page a player plays on loads the site's break reminders
// (https://cheetahmoongames.com/break.js; "Break reminders" in
// mrkyle7/cheetahmoongames' ADDING_A_GAME.md). offline.html is shown with no
// connection, so it can't. Nor can tv.html, which a Chromecast shows: nobody plays
// on it or could answer a pop-up there, and the phone still gets the reminder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function pages(dir) {
  const found = [];
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) found.push(...pages(p));
    else if (f.name.endsWith('.html') && !['offline.html', 'tv.html'].includes(f.name)) found.push(p);
  }
  return found;
}

test('every page loads the break reminders', () => {
  const all = pages(path.join(__dirname, '..', 'public'));
  assert.ok(all.length > 0);
  for (const page of all) {
    const text = fs.readFileSync(page, 'utf8');
    assert.match(text, /<script src="https:\/\/cheetahmoongames\.com\/break\.js" defer><\/script>/, `${path.basename(page)} doesn't load break.js`);
  }
});

// It's a live game, so players who turn it on see a small countdown to their
// next break in the top right corner (drawn by break.js).
test('the game page says it is live', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(text, /<meta name="cheetahmoon-game" content="live">/);
});
