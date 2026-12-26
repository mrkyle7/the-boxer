// Shared boxing simulation. Runs authoritatively on the server; the client
// loads it too so it can read the move table when animating poses.
//
// Two fighters box side on, moving left and right ('side' mode). Three or
// four fight free-for-all in a square ring seen from above ('ring' mode):
// they move in two dimensions, each faces the nearest opponent, and an attack
// lands on whoever is in front of it and in range. The moves, frame data,
// aiming and blocking are the same in both.
//
// A fighter called Luna (any capitals) gets a helping hand: she walks a bit
// faster, her punches and kicks reach further, she steps in when an attack
// is just out of reach, and in the ring her walking bends towards the
// opponent she's heading for (aim assist).
//
// The giant fist: with fists on, every five to fifteen seconds of fighting a
// shadow appears under a random fighter (a fighter called Kyle, any capitals,
// is three times as likely to be picked), and a second later a giant fist
// slams down there. Anyone still under it takes 30 damage, guard or no guard.
//
// The cheat code: type "zeffen" in a fight for the Zeffen flip, a front flip
// at your opponent that lands twice, 25 a time, unblockable. It's aimed where they
// were when you jumped, so they can still get out of the way. While you're in
// the air nothing can touch you. Everyone can see the letters as they're
// typed, and getting hit wipes them, so the others can stop it.
//
// Another: type "kalya" for the vault, a flip right over your opponent
// to land behind them and kick them in the back for 30, unblockable.
// "luna" teleports you to just beside the nearest opponent; "louise" dances,
// reeling the nearest opponent in, and hip-bumps them for 30; "tamzin" cartwheels across at them for 30;
// "grandpa" is one of two, 50:50: super fast for ten seconds, or a charge
// (a sprint at whoever's nearest, and a kick when you get there). (Luna's teleport ends in a
// kick.) "fart" turns you round and gasses them: poisoned for the match, 5
// every 10 seconds, unless they jump it. "water" floods the ring for ten
// seconds: first to type "boat" gets the boat, the rest keep typing "swim".
//
// Two more go on you, not on them: "jemini" makes you a giant for ten
// seconds (your hits do 10% more), and "kyle" makes you invisible to the
// others for ten: you walk right through people, and nobody turns to face
// you. But end it standing inside someone and you're thrown out of them, for
// 10 damage.
//
// Three more: "shree" puts you in charge of the giant fist (left and right
// to move it, punch to drop it; a hit on you while you steer cancels it);
// "shaan" shrinks the one you're fighting (their hits do 10% less), or just
// brings a Jemini giant back down to size; and "parimal" puts you in a car
// that drives at the nearest fighter, who has to get out of the way (to the
// side in the ring, or jump over it one on one: space to jump. A jump only
// gets you over the car: punches and the rest still hit you in the air).
//
// "spreadbury" turns the whole fight USA-themed for ten seconds, and two
// hotdogs come floating down at random moments (slower than the giant fist,
// with a shadow where they'll land). Whoever catches one before it hits the
// floor (reaching up for it as it comes down) gets half their health back. "mamtora" is the same, but India,
// and dosas.
//
// "edward" secretly pauses the fight for ten seconds: everything looks
// the same and everyone keeps fighting, but no hit does any damage and the
// clock doesn't move. Stamina still goes down (and back up) as normal.
//
// "tony" turns you into a chess piece for ten seconds, picked at random,
// each with its own trick (see CHESS): a pawn that promotes to a queen
// after three hits, a knight that leaps over guards, a bishop that heals
// with every hit, a rook that can't be budged, the all-powerful queen, and a
// king that nothing can hurt (but who goes one slow step at a time).
//
// "daddy" puts you in a pair of fast shoes for ten seconds: you run at
// nearly twice the speed.
//
// "mummy" surrounds you with love for ten seconds: anyone who comes too
// close is caught in a loving cuddle (held for a second), and you steal 10
// health from them. Only once each, though, and once she's cuddled
// everyone the love is spent.
//
// "ludo" gives you a sword for ten seconds: punches only, slashing for
// 1.5x damage with 1.25x reach.
//
// "jay" makes you a vampire for ten seconds: your hits do half damage, and
// drain it, healing you by as much as they take. "leo" makes you a lion for
// ten: punches only (a swipe of the claws) for 1.5x damage, no kicks, and
// no blocking.
//
// "daniel" makes you spiky for ten seconds: anyone who hits you takes 70%
// of it back, and you take only the other 30%.
//
// "blake" turns you into a dragon for ten seconds. Punches become fire
// breath: further than a punch, no guard stops it, and it sets them on fire
// (1 a second for five seconds). Then two seconds to get your breath back.
// Kicks become a tail whip, exactly the same as a kick.
//
// "lizzie" turns you into a rugby player: kit on, head down, a charge at
// whoever's nearest and a shoulder smash for 20 when you get there. No guard
// stops it; get out of the way (or jump it, one on one). A hit stops her.
//
// "simon" gives you a giant moustache for the rest of the match. Every punch
// you land has a 11% chance of being an instant knockout, but also a 14%
// chance you get sleepy and nod off for five seconds, wide open while you nap.
//
// "bear" throws a pot's worth of honey at whoever's nearest. It only
// carries a quarter of the screen; whoever it splats is stuck in it, moving
// at half speed, for ten seconds. Jump over it, or just be out of range.
//
// "priya" fires a freeze ray at whoever you're fighting: three seconds in a
// block of ice, unless they block it (guarding, facing it).
//
// "briony" turns you into a clown. You juggle three balls for a second, then
// a pie lands on each one and you throw them, one after another, at the head
// of whoever's nearest: 10 a pie, and a face full of blueberry or raspberry.
// Guard your head (facing them) and the pie splats on your gloves instead.
// You stand still while you juggle, and getting hit makes you drop the lot.
//
// "paul" sits down at a piano and plays a lullaby for two seconds. If nobody
// stops you (a hit makes you stop playing), everyone else nods off, and stays
// asleep, wide open, till something hits them.
//
// "supercalifragilisticexpialidocious" makes you invincible for two rounds:
// the rest of this one and all of the next. Nothing touches you: no hits, no
// fist, no poison, no fire, no sinking. Once a match.
//
// And "harrison": a surprise. One of a handful of moves and powers, picked
// at random each time (see SURPRISES).
(function (root) {
  'use strict';

  const TICK_RATE = 60;
  const RING_LEFT = 90;
  const RING_RIGHT = 910;
  const MIN_SEPARATION = 80;
  const WALK_SPEED = 4.2;
  const BLOCK_WALK_SPEED = 1.8;
  const MAX_HP = 100;
  const MAX_STAMINA = 100;
  const STAMINA_REGEN = 0.32;
  const STAMINA_REGEN_BLOCKING = 0.12;
  const ROUND_TICKS = 60 * TICK_RATE;
  // How long a power lasts, unless it says otherwise.
  const POWER_TICKS = 10 * TICK_RATE;
  const COUNTDOWN_TICKS = 90;
  const ROUND_END_TICKS = 180;
  const ROUNDS_TO_WIN = 2;
  const MAX_ROUNDS = 3;
  const INPUT_BUFFER_TICKS = 8;
  const COUNTER_MULTIPLIER = 1.4;
  const GUARD_BREAK_TICKS = 45;
  const KNOCKBACK_FRICTION = 0.82;
  const MAX_FIGHTERS = 4;
  // Luna's helping hand.
  const LUNA_SPEED = 1.2; // walks 20% faster
  const LUNA_REACH = 1.2; // punches and kicks reach 20% further
  // Luna spelling a code is untouchable, while she keeps the letters coming.
  const LUNA_SPELL_GAP = 5 * TICK_RATE;
  const LUNA_LUNGE = 70; // steps in to land an attack up to this far out of reach
  const ASSIST_CONE = 0.5; // cos 60°: ring walking bends towards an opponent roughly ahead
  const ASSIST_PULL = 0.45; // ...by this much

  // The giant fist.
  const FIST_KYLE_ODDS = 3; // Kyle is this many times as likely to be under it
  const FIST_MIN_TICKS = 5 * TICK_RATE; // gap before the next one, at least...
  const FIST_MAX_TICKS = 15 * TICK_RATE; // ...and at most
  const FIST_WARN_TICKS = TICK_RATE; // the shadow shows for a second first
  const FIST_DAMAGE = 30;
  const FIST_RADIUS = 90; // centre to centre: further than this and it misses
  const FIST_KNOCKBACK = 14;
  const FIST_HITSTUN = 30;

  // The ring seen from above: a square, in the same units as the side view.
  const RING_MIN = 90;
  const RING_MAX = 910;
  const RING_CENTRE = (RING_MIN + RING_MAX) / 2;
  // An attack lands on someone within this angle of where the attacker faces.
  const HIT_ARC = 0.8;
  // A guard covers attacks from within this angle of where the defender faces.
  const GUARD_ARC = Math.PI / 2;
  // A fighter only turns to a new nearest opponent once they're this much nearer.
  const RETARGET_MARGIN = 40;
  // Corners to start from, facing the middle.
  const RING_STARTS = {
    3: [[500, 230], [265, 720], [735, 720]],
    4: [[250, 250], [750, 750], [750, 250], [250, 750]],
  };

  // On platforms the ring is a stage seen side on: a long, shallow strip
  // (everyone fights along it, with a little room to step in and out).
  const STAGE_MIN = 400;
  const STAGE_MAX = 600;
  const STAGE_STARTS = {
    3: [[200, 460], [500, 540], [800, 460]],
    4: [[150, 460], [383, 540], [617, 460], [850, 540]],
  };

  // Frame data. Range is measured centre-to-centre between fighters.
  // Every attack goes to the head or the tummy, whichever the attacker is
  // aiming at when it starts. A guard only covers the height it is held at.
  // Head shots hurt more; tummy shots also wind the defender (drain stamina).
  const MOVES = {
    punch: {
      startup: 6, active: 3, recovery: 10, range: 160, stamina: 8,
      blockstun: 10, blockDamage: 0, blockStamina: 6, blockKnockback: 5,
      head: { damage: 6, hitstun: 16, knockback: 10, winded: 0 },
      body: { damage: 5, hitstun: 14, knockback: 6, winded: 10 },
    },
    kick: {
      startup: 14, active: 4, recovery: 22, range: 205, stamina: 18,
      blockstun: 18, blockDamage: 2, blockStamina: 16, blockKnockback: 12,
      head: { damage: 14, hitstun: 30, knockback: 24, winded: 0 },
      body: { damage: 10, hitstun: 26, knockback: 18, winded: 20 },
    },
  };

  // Blake's fire breath, in place of a punch: a longer reach, held a while,
  // and no guard stops it. It does no damage itself: it sets you on fire.
  MOVES.fire = {
    startup: 8, active: 12, recovery: 12, range: 240, stamina: 8,
    unblockable: true, aimed: true, // straight ahead, in the ring too
    blockstun: 0, blockDamage: 0, blockStamina: 0, blockKnockback: 0,
    head: { damage: 0, hitstun: 10, knockback: 3, winded: 0 },
    body: { damage: 0, hitstun: 10, knockback: 3, winded: 0 },
  };

  // The Zeffen flip (the cheat code): a crouch, a front flip through the air
  // towards the opponent, and a landing that can't be blocked. It hits twice:
  // the landing holds them where they are, and the second knocks them away.
  MOVES.flip = {
    startup: 30, active: 14, recovery: 16, range: 160, stamina: 0,
    unblockable: true,
    first: { damage: 25, hitstun: 24, knockback: 2, winded: 0 },
    head: { damage: 25, hitstun: 45, knockback: 30, winded: 0 },
    body: { damage: 25, hitstun: 45, knockback: 30, winded: 0 },
  };
  const FLIP_SECOND_AT = 10; // ticks after landing for the second hit
  const FLIP_CODE = 'zeffen';
  const FLIP_CROUCH = 5; // ticks before leaving the ground
  const FLIP_LAND_AT = 100; // aims to land this far from the opponent, in reach
  const FLIP_MAX_TRAVEL = 330; // furthest it carries you: as far as the vault

  // The vault (Kalya, another cheat code): a flip over the opponent, landing
  // behind them, and a kick in the back. Guards only face forwards, so it
  // can't be blocked.
  MOVES.vault = {
    startup: 34, active: 6, recovery: 18, range: 150, stamina: 0,
    unblockable: true,
    head: { damage: 30, hitstun: 40, knockback: 26, winded: 0 },
    body: { damage: 30, hitstun: 40, knockback: 26, winded: 0 },
  };
  const VAULT_BEYOND = 90; // lands this far past the opponent
  const VAULT_MAX_TRAVEL = 330; // furthest it carries you

  // Louise's dance: a groove on the spot (a shimmy, a spin, a spin back) that
  // finishes with a hip-bump for 30 on whoever is near enough.
  MOVES.dance = {
    startup: 42, active: 6, recovery: 14, range: 190, stamina: 0,
    unblockable: true,
    head: { damage: 30, hitstun: 40, knockback: 28, winded: 0 },
    body: { damage: 30, hitstun: 40, knockback: 28, winded: 0 },
  };
  // Louise's dance pulls the nearest opponent in towards bump range (from too far away
  // they may not get all the way, and the bump misses).
  const DANCE_PULL_TO = 110; // how close they're reeled in
  const DANCE_PULL_SPEED = 12; // fastest they are pulled, per tick (about 500 over the dance)
  // Tamzin's cartwheel: hand over hand across the ring at them, feet first, for 30.
  MOVES.cartwheel = {
    startup: 32, active: 8, recovery: 14, range: 160, stamina: 0,
    unblockable: true,
    head: { damage: 30, hitstun: 40, knockback: 26, winded: 0 },
    body: { damage: 30, hitstun: 40, knockback: 26, winded: 0 },
  };
  // Luna: a teleport, to just beside the nearest opponent.
  const TELEPORT_GAP = 100;
  // Fart: turn round and let one go. The cloud drifts at whoever you're
  // fighting; if it reaches them they're poisoned for the rest of the match,
  // 5 damage every 10 seconds. Jump (or flip) over it to dodge it.
  MOVES.fart = {
    startup: 24, active: 1, recovery: 22, range: 0, stamina: 0,
    head: { damage: 0, hitstun: 0, knockback: 0, winded: 0 },
    body: { damage: 0, hitstun: 0, knockback: 0, winded: 0 },
  };
  const CLOUD_SPEED = 6;
  const CLOUD_RANGE = 800;
  const CLOUD_HIT_RADIUS = 70;
  const POISON_DAMAGE = 5;
  const POISON_EVERY = 10 * TICK_RATE;
  // Water: the ring floods for ten seconds (the clock stops). The first to
  // type "boat" gets a boat; everyone else has to keep typing "swim" to stay
  // afloat, or they sink (knocked out).
  const WATER_TICKS = 10 * TICK_RATE;
  const WATER_START_TICKS = 10 * TICK_RATE; // when the flood comes in: time to type boat or swim
  // (the flood itself then lasts WATER_TICKS from the first boat or swim)
  const SWIM_TICKS = 4 * TICK_RATE; // how much longer each "swim" keeps you up
  // Grandpa: super fast.
  const GRANDPA_TICKS = POWER_TICKS;
  // Grandpa's other one: the charge.
  const CHARGE_SPEED = 20; // nearly five times walking pace
  const CHARGE_MAX_TICKS = 45; // gives up after this
  const CHARGE_KICK_AT = 150; // this close, and in goes the kick
  const GRANDPA_SPEED = 2.6;

  // The power-ups: how long each lasts, and what Jemini adds to your hits.
  const JEMINI_TICKS = POWER_TICKS;
  const JEMINI_DAMAGE = 1.1;
  const KYLE_TICKS = POWER_TICKS;
  const KYLE_STUCK_DAMAGE = 10; // ending it inside someone
  const KYLE_STUCK_KNOCKBACK = 16;

  // Cheat codes, and the move (or power-up) each one does.
  const CODES = {
    [FLIP_CODE]: 'flip', kalya: 'vault', luna: 'luna', louise: 'dance', tamzin: 'cartwheel', grandpa: 'grandpa', fart: 'fart', water: 'water', boat: 'boat', swim: 'swim', jemini: 'jemini', kyle: 'kyle', harrison: 'harrison',
    shree: 'shree', shaan: 'shaan', parimal: 'parimal', priya: 'priya', daniel: 'daniel', edward: 'edward', spreadbury: 'spreadbury', mamtora: 'mamtora', jay: 'jay', leo: 'leo', ludo: 'ludo', tony: 'tony', daddy: 'daddy', mummy: 'mummy', bear: 'bear', simon: 'simon', lizzie: 'lizzie', blake: 'blake', briony: 'briony', paul: 'paul', supercalifragilisticexpialidocious: 'super',
  };
  const POWERS = ['luna', 'grandpa', 'water', 'boat', 'swim', 'jemini', 'kyle', 'harrison', 'shree', 'shaan', 'parimal', 'priya', 'daniel', 'edward', 'spreadbury', 'mamtora', 'jay', 'leo', 'ludo', 'tony', 'daddy', 'mummy', 'bear', 'simon', 'lizzie', 'blake', 'briony', 'paul', 'super'];

  // Paul: a lullaby on the piano, and everyone else asleep till they're hit.
  const PIANO_TICKS = 2 * TICK_RATE;

  // Briony: the clown. Juggles, then pies on the balls and at their head.
  const JUGGLE_TICKS = TICK_RATE; // juggling before the first pie goes
  const PIES = 3;
  const PIE_EVERY = 20; // between throws
  const CLOWN_TICKS = JUGGLE_TICKS + PIES * PIE_EVERY + 20; // the act, start to bow
  const PIE_SPEED = 14;
  const PIE_RANGE = 1100;
  const PIE_HIT_RADIUS = 55;
  const PIE_DAMAGE = 10;
  const PIE_STUN = 20;
  const PIE_KNOCKBACK = 6;
  const PIE_FACE_TICKS = 5 * TICK_RATE; // fruit on your face
  const PIE_FLAVOURS = ['blueberry', 'raspberry'];

  // Supercalifragilisticexpialidocious: invincible for two rounds, once a match.
  const SUPER_ROUNDS = 2;

  // Blake: a dragon. Fire breath instead of punches; it sets you on fire.
  const DRAGON_TICKS = POWER_TICKS;
  const FIRE_COOL = 2 * TICK_RATE; // before the next breath
  const BURN_TICKS = 5 * TICK_RATE;
  const BURN_DAMAGE = 1; // each second

  // Lizzie: the rugby charge and shoulder smash.
  const RUGBY_SMASH_AT = 100; // runs in this close...
  const RUGBY_REACH = 125; // ...and the smash lands on anyone still this close
  const RUGBY_DAMAGE = 20;
  const RUGBY_KNOCKBACK = 24;
  const RUGBY_STUN = 35;
  const RUGBY_KIT_AFTER = 40; // ticks the kit stays on after the smash

  // Simon: the moustache.
  const MOUSTACHE_KO = 0.11; // a landed punch is a knockout
  const MOUSTACHE_NAP = 0.14; // ...or sends you to sleep
  const NAP_TICKS = 5 * TICK_RATE;

  // Bear: a throw of honey, a quarter of the screen at most.
  const HONEY_SPEED = 12;
  const HONEY_RANGE = 250;
  const HONEY_HIT_RADIUS = 55;
  const STICKY_TICKS = POWER_TICKS;
  const STICKY_SPEED = 0.5;

  // Mummy: love all round, and a cuddle for anyone who comes too close.
  const MUMMY_TICKS = POWER_TICKS;
  const MUMMY_RADIUS = 140;
  const CUDDLE_STEAL = 10;
  const CUDDLE_TICKS = TICK_RATE; // held in the cuddle

  // Daddy: fast shoes.
  const DADDY_TICKS = POWER_TICKS;
  const DADDY_SPEED = 1.8;

  // Tony: a chess piece for ten seconds. Each piece's trick: damage (what
  // your hits do), reach, speed, taken (how much of a hit gets through to
  // you), and more.
  const CHESS_TICKS = POWER_TICKS;
  const CHESS = {
    pawn: { damage: 0.75 }, // small, but three hits and it's a queen
    knight: { reach: 1.5, overGuard: true }, // jumps over your guard
    bishop: { heal: 5 }, // blessed: every hit heals you 5
    rook: { damage: 1.25, taken: 0.5, speed: 0.6, planted: true }, // a tower: no knockback
    queen: { damage: 1.5, reach: 1.25, speed: 1.5 },
    king: { damage: 0.5, taken: 0, speed: 0.5 }, // can't be taken
  };
  const PIECES = Object.keys(CHESS);
  const PAWN_PROMOTES = 3;
  const NO_PIECE = {};
  const piece = (f) => (f.chess > 0 ? CHESS[f.piece] : NO_PIECE);

  // Ludo: a sword for ten seconds. Punches become sword slashes: 50% more
  // damage, 25% more reach. No kicks while you hold it.
  const SWORD_TICKS = POWER_TICKS;
  const SWORD_DAMAGE = 1.5;
  const SWORD_REACH = 1.25;

  // Jay: a vampire. Leo: a lion.
  const VAMPIRE_TICKS = POWER_TICKS;
  const VAMPIRE_DAMAGE = 0.5; // hits do half...
  const LION_TICKS = POWER_TICKS;
  const LION_DAMAGE = 1.5;

  // Spreadbury: USA! USA! and two hotdogs from the sky. Mamtora: India, and dosas.
  const THEMES = { spreadbury: { theme: 'usa', treat: 'hotdog' }, mamtora: { theme: 'india', treat: 'dosa' } };
  const USA_TICKS = 10 * TICK_RATE;
  const HOTDOGS = 2;
  const HOTDOG_FIRST = TICK_RATE; // the drops come at random between these
  const HOTDOG_LAST = 7 * TICK_RATE;
  const HOTDOG_FALL_TICKS = Math.round(2.5 * TICK_RATE); // the fist's warning is one second
  const HOTDOG_CATCH_RADIUS = 85;
  const HOTDOG_HEAL = MAX_HP / 2;
  // How far down it has to come before you can reach up and grab it (as a
  // share of the fall): about head height. Jumping reaches it sooner.
  const HOTDOG_REACH_AT = 0.55;
  const HOTDOG_JUMP_REACH_AT = 0.3;

  // Edward: the secret pause button.
  const PAUSE_TICKS = POWER_TICKS;

  // Daniel: spiky. Hits on you split 30:70, you:them.
  const SPIKY_TICKS = POWER_TICKS;
  const SPIKY_KEEP = 0.3;

  // Priya: a freeze ray. An icy bolt that flies at whoever you're fighting
  // and freezes them for three seconds, unless they're guarding (facing it).
  const RAY_SPEED = 18;
  const RAY_RANGE = 1100; // fizzles out after this far
  const RAY_HIT_RADIUS = 50;
  const RAY_FREEZE_TICKS = 3 * TICK_RATE;

  // Shree: steering the giant fist.
  const SHREE_TICKS = POWER_TICKS; // drops by itself if you haven't punched by then
  const SHREE_SPEED = 9; // how fast its shadow moves
  const SHREE_DROP_TICKS = 16; // from the punch to the slam
  // Shaan: shrunk.
  const SHAAN_TICKS = POWER_TICKS;
  const SHAAN_DAMAGE = 0.9;
  // Parimal: the car.
  const CAR_REV_TICKS = 30; // revs on the spot for half a second first: time to get out of the way
  const CAR_SPEED = 10;
  const CAR_TICKS = CAR_REV_TICKS + 60; // the longest it goes for
  const CAR_DAMAGE = 30;
  const CAR_HIT_RADIUS = 75;
  const CAR_KNOCKBACK = 32;

  // Harrison's surprises: one of these, at random.
  //  zap: lightning strikes whoever you're fighting, for 25 (no guard stops it)
  //  banana: they slip on a banana skin, 15, and are down for a second and a bit
  //  freeze: everyone else is frozen in a block of ice for three seconds
  //  zoom: you run nearly twice as fast for ten seconds
  //  snack: a quick snack puts 30 health and all your stamina back
  const SURPRISES = ['zap', 'banana', 'freeze', 'zoom', 'snack'];
  const ZAP_DAMAGE = 25;
  const BANANA_DAMAGE = 15;
  const BANANA_TICKS = 80;
  const FREEZE_TICKS = 3 * TICK_RATE;
  const ZOOM_TICKS = POWER_TICKS;
  const ZOOM_SPEED = 1.8;
  const SNACK_HEAL = 30;
  const CODE_MAX = Math.max(...Object.keys(CODES).map((c) => c.length));
  const AIRBORNE_MOVES = ['flip', 'vault', 'jump'];

  // Getting out of a corner, one on one. You're cornered with the ropes
  // right behind you and your opponent close in front: jump, and you
  // leapfrog right over them and land behind them.
  // And anywhere, any time (the ring too): block three hits in quick
  // succession and you shove whoever's hitting you off you.
  const CORNER_ZONE = 50; // this close to the ropes behind you...
  const CORNER_CLOSE = 160; // ...with them this close in front
  const LEAPFROG_LAND = MIN_SEPARATION + 10; // where you land, past them
  const CLINCH_BLOCKS = 3; // blocks this quick earn a shove...
  const CLINCH_WINDOW = Math.round(1.5 * TICK_RATE); // ...all within this
  const CLINCH_PUSH = 35;
  const ESCAPE_STUN = 20; // knocked back on their heels
  const ESCAPE_COOLDOWN = 2 * TICK_RATE; // between a fighter's escapes

  // Jumping (one on one only): up and down again, over a car (or anything).
  const JUMP_CROUCH = 2; // off the ground quick
  MOVES.jump = {
    startup: 40, active: 0, recovery: 6, range: 0, stamina: 12,
    head: { damage: 0, hitstun: 0, knockback: 0, winded: 0 },
    body: { damage: 0, hitstun: 0, knockback: 0, winded: 0 },
  };

  // Platforms (in an adventure setting only; the ring has none): ledges to jump up
  // onto and stand on. h is the height of the top above the floor. A jump
  // goes up about 180, so the low ledges are a jump from the floor and the
  // high one a jump from a low ledge. You can steer in the air, walk off an
  // edge to drop, and only hit (or be hit by) someone at about your height.
  const PLATFORMS = [
    { x0: 70, x1: 260, h: 156 },
    { x0: 740, x1: 930, h: 156 },
    { x0: 360, x1: 640, h: 251 },
  ];
  const GRAVITY = 1;
  const JUMP_V = 19; // up and down again in the jump's 38 airborne ticks
  const HIT_Z = 80; // further apart in height than this, attacks miss
  // How high a jump goes: each tick it rises by what's left of JUMP_V.
  const JUMP_PEAK = (JUMP_V * (JUMP_V - 1)) / 2;
  /** Near enough the same height to touch (on the same ledge, say). */
  const sameLevel = (a, b) => Math.abs((a.z || 0) - (b.z || 0)) <= HIT_Z;

  /** The height of what you'd land on at x, falling from height z. */
  function supportAt(platforms, x, z) {
    let best = 0;
    for (const p of platforms) if (x >= p.x0 && x <= p.x1 && p.h <= z + 1 && p.h > best) best = p.h;
    return best;
  }

  const AIMS = ['head', 'body'];
  const ACTIONS = ['punch', 'kick', 'jump'];

  const DEFAULT_NAMES = ['Red', 'Blue', 'Green', 'Gold'];

  function createFighter(index, name, count, stage) {
    const ring = count > 2;
    const start = ring ? (stage ? STAGE_STARTS : RING_STARTS)[count][index] : null;
    return {
      z: 0, // height above the floor (platforms)
      vz: 0,
      name: name || DEFAULT_NAMES[index],
      luna: isLuna(name),
      giant: 0, // ticks of Jemini left
      spiky: 0, // ticks of Daniel's spikes left
      sticky: 0, // ticks of being stuck in Bear's honey left
      moustache: false, // Simon's, for the rest of the match
      invincible: 0, // rounds of supercalifragilisticexpialidocious left (this one included)
      superUsed: false, // ...which you only get once a match
      clown: null, // Briony's act: { t, thrown }
      piano: 0, // ticks of Paul's lullaby played so far (0: not playing)
      asleep: false, // sent to sleep by the lullaby, till something hits you
      pieFace: 0, // ticks of pie left on your face
      pieFlavour: null, // ...blueberry or raspberry
      nap: 0, // ticks of a moustache nap left
      vampire: 0, // ticks of Jay's vampire left
      lion: 0, // ticks of Leo's lion left
      sword: 0, // ticks of Ludo's sword left
      chess: 0, // ticks of Tony's chess piece left
      piece: null, // ...and which piece
      pawnHits: 0, // a pawn's hits so far, towards promotion
      tiny: 0, // ticks of being shrunk by Shaan left
      shree: null, // steering the giant fist: { x, y, t, drop }
      car: null, // driving: { dx, dy, t, hit }
      frozen: 0, // ticks left in a block of ice
      fast: 0, // ticks of zooming left
      turbo: 0, // ticks of Grandpa's super speed left
      charge: null, // Grandpa's (or Lizzie's) charge: who at, and for how long
      rugby: 0, // ticks of Lizzie's kit left after the smash
      dragon: 0, // ticks of Blake's dragon left
      fireCool: 0, // ticks before the dragon can breathe fire again
      burn: 0, // ticks of being on fire left
      burnT: 0, // ticks to the next second of burning
      shoes: 0, // ticks of Daddy's fast shoes left
      love: 0, // ticks of Mummy's love left
      hug: 0, // ticks left in one of Mummy's cuddles
      cuddled: [], // who Mummy has cuddled this time (once each)
      leapfrog: false, // this jump goes over them, out of the corner
      blockedAt: [], // when the last few blocks were, for the clinch break
      escapeCool: 0, // ticks before the next escape
      poison: false, // gassed by a fart: poisoned for the rest of the match
      poisonT: 0, // ticks till the poison bites again
      afloat: 0, // in the water: ticks till you sink unless you swim
      slip: 0, // ticks left on the floor after a banana skin
      invisible: 0, // ticks of Kyle left
      typed: '', // the last few letters typed in the fight
      typing: '', // as much of a cheat code as they make, for everyone to see
      typedAgo: Infinity, // ticks since the last letter
      kyle: isKyle(name),
      x: ring ? start[0] : index === 0 ? 350 : 650,
      y: ring ? start[1] : 0,
      vx: 0,
      vy: 0,
      facing: index === 0 ? 1 : -1,
      // Ring mode: the direction faced, in radians, and who at.
      angle: ring ? Math.atan2(RING_CENTRE - start[1], RING_CENTRE - start[0]) : 0,
      target: null,
      left: false,
      hp: MAX_HP,
      stamina: MAX_STAMINA,
      state: 'idle',
      move: null,
      aim: 'head',
      hitHeight: null,
      t: 0,
      hitLanded: false,
      roundsWon: 0,
      stats: { thrown: 0, landed: 0, blocked: 0, damage: 0 },
    };
  }

  function createInput() {
    return { left: false, right: false, up: false, down: false, block: false, aim: 'head', buffered: null, bufferAge: 0 };
  }

  /**
   * A match between two to four fighters, named in order. Options:
   * fists: true for the giant fist; random: a 0..1 function (tests).
   */
  /** Random numbers all decided by the seed, so that two copies of a fight can agree. */
  function seeded(seed) {
    const random = () => {
      random.seed = (random.seed + 0x6D2B79F5) | 0;
      let t = random.seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    random.seed = seed | 0;
    return random;
  }

  /** The gist of a fight, to tell whether two copies of it still agree. */
  function gist(game) {
    return [game.tick, game.random.seed, game.phase, game.round,
      ...game.fighters.map((f) => `${Math.round(f.x)},${Math.round(f.y || 0)},${Math.round(f.hp)},${f.state}`)].join('|');
  }

  function createGame(names, options = {}) {
    const count = Math.max(2, Math.min(MAX_FIGHTERS, (names && names.length) || 2));
    const game = {
      mode: count > 2 ? 'ring' : 'side',
      phase: 'countdown',
      phaseT: 0,
      round: 1,
      timer: ROUND_TICKS,
      fighters: Array.from({ length: count }, (_, i) => createFighter(i, names && names[i], count, !!(options.venue && options.venue !== 'ring'))),
      inputs: Array.from({ length: count }, createInput),
      events: [],
      roundWinner: null,
      winner: null,
      tick: 0,
      fists: !!options.fists,
      // Ledges to stand on, for a one on one in an adventure setting.
      platforms: options.venue && options.venue !== 'ring' ? PLATFORMS : [],
      random: options.random || (options.seed === undefined ? Math.random : seeded(options.seed)),
      // Ticks until the next shadow, and the shadow when there is one.
      fist: { next: 0, warn: null },
      bolts: [], // Priya's freeze rays in flight
      honey: [], // Bear's honey in flight
      pies: [], // Briony's pies in flight
      clouds: [], // fart clouds drifting across
      water: null, // the flood: { t, boat }
      usa: 0, // ticks of the theme (Spreadbury's USA, Mamtora's India) left
      theme: null, // 'usa' or 'india'
      hotdogs: [], // { x, y, at (tick of the USA it drops), t (ticks falling, or -1 waiting) }
      paused: 0, // ticks of Edward's secret pause left
      pausedBy: null,
    };
    return game;
  }

  function resetFightersForRound(game) {
    const count = game.fighters.length;
    game.fighters.forEach((f, i) => {
      const fresh = createFighter(i, f.name, count, game.platforms.length > 0);
      fresh.roundsWon = f.roundsWon;
      fresh.stats = f.stats;
      // Poison lasts the whole match.
      fresh.poison = f.poison;
      fresh.moustache = f.moustache; // and so does the moustache
      // Invincible for two rounds: one fewer to go.
      fresh.invincible = Math.max(0, f.invincible - 1);
      fresh.superUsed = f.superUsed;
      fresh.poisonT = f.poisonT;
      // Someone who left the ring stays out for the rest of the match.
      if (f.left) {
        fresh.left = true;
        fresh.hp = 0;
        fresh.state = 'ko';
      }
      game.fighters[i] = fresh;
    });
    // Keys still held (and where you're aiming) carry over; a move pressed last round doesn't.
    game.inputs = game.inputs.map((input) => ({ ...input, buffered: null, bufferAge: 0 }));
  }

  function setHeld(game, index, held) {
    const input = game.inputs[index];
    input.left = !!held.left;
    input.right = !!held.right;
    input.up = !!held.up;
    input.down = !!held.down;
    input.block = !!held.block;
    if (AIMS.includes(held.aim)) input.aim = held.aim;
  }

  function pressAction(game, index, action) {
    if (!ACTIONS.includes(action)) return;
    if (action === 'jump' && game.mode === 'ring' && !game.platforms.length) return; // one on one, or on platforms
    if (action === 'kick' && game.fighters[index] && game.fighters[index].lion > 0) return; // lions swipe, they don't kick
    if (action === 'kick' && game.fighters[index] && game.fighters[index].sword > 0) return; // sword in hand: slash, don't kick
    const input = game.inputs[index];
    if (game.fighters[index] && spelling(game.fighters[index])) return; // Luna's busy spelling
    // A cheat move that's just gone in isn't replaced by the key that finished it.
    if (['flip', 'vault', 'dance', 'cartwheel', 'fart'].includes(input.buffered)) return;
    input.buffered = action;
    input.bufferAge = 0;
  }

  /** A cheat code: the right word buffers its move, or turns its power-up on. */
  function cheat(game, index, code) {
    const move = CODES[String(code || '').trim().toLowerCase()];
    const input = game.inputs[index];
    if (!move || !input) return;
    if (POWERS.includes(move)) {
      power(game, index, move);
      return;
    }
    input.buffered = move;
    input.bufferAge = 0;
  }

  /** Jemini (a giant), Kyle (invisible) or Harrison (a surprise), straight away. */
  function power(game, index, which) {
    const f = game.fighters[index];
    if (!f || game.phase !== 'fight' || !standing(f)) return;
    if (which === 'harrison') {
      surprise(game, index);
      return;
    }
    if (which === 'shree') {
      if (f.shree || f.car) return;
      f.shree = { x: f.x, y: f.y, t: 0, drop: -1 };
      setState(f, 'idle');
      game.inputs[index].buffered = null;
      game.events.push({ type: 'shree', attacker: index });
      return;
    }
    if (which === 'shaan') {
      const o = foeOf(game, f);
      if (!o) return;
      // A Jemini giant just comes back down to size; anyone else shrinks.
      const unbig = o.giant > 0;
      if (unbig) o.giant = 0;
      else o.tiny = SHAAN_TICKS;
      game.events.push({ type: 'shaan', attacker: index, target: game.fighters.indexOf(o), unbig });
      return;
    }
    if (THEMES[which]) {
      const { theme, treat } = THEMES[which];
      game.usa = USA_TICKS;
      game.theme = theme;
      // Two drops at random moments (at least a second apart), at random spots.
      const first = HOTDOG_FIRST + Math.floor(game.random() * (HOTDOG_LAST - HOTDOG_FIRST - TICK_RATE));
      const second = first + TICK_RATE + Math.floor(game.random() * (HOTDOG_LAST - first - TICK_RATE + 1));
      const ring = game.mode === 'ring';
      const spot = () => ({
        x: (ring ? RING_MIN : RING_LEFT) + 40 + game.random() * ((ring ? RING_MAX - RING_MIN : RING_RIGHT - RING_LEFT) - 80),
        y: ring ? (game.platforms.length ? STAGE_MIN + game.random() * (STAGE_MAX - STAGE_MIN) : RING_MIN + 40 + game.random() * (RING_MAX - RING_MIN - 80)) : 0,
      });
      game.hotdogs = [first, second].slice(0, HOTDOGS).map((at) => ({ ...spot(), at, t: -1, kind: treat }));
      game.usaT = 0;
      game.events.push({ type: 'theme', theme, attacker: index });
      return;
    }
    if (which === 'edward') {
      game.paused = PAUSE_TICKS;
      game.pausedBy = index;
      game.events.push({ type: 'edward', attacker: index });
      return;
    }
    if (which === 'luna') {
      teleport(game, f);
      return;
    }
    if (which === 'water') {
      if (game.water) return;
      // t: the flood's ten seconds, which start with the first boat or swim.
      game.water = { t: null, age: 0, boat: null };
      for (const o of game.fighters) if (standing(o)) o.afloat = WATER_START_TICKS;
      game.events.push({ type: 'water', attacker: index });
      return;
    }
    if (which === 'boat') {
      if (!game.water || game.water.boat !== null) return;
      game.water.boat = index;
      if (game.water.t === null) game.water.t = WATER_TICKS;
      f.afloat = 0;
      game.events.push({ type: 'boat', target: index });
      return;
    }
    if (which === 'swim') {
      if (!game.water || game.water.boat === index) return;
      // Each stroke adds four seconds to what you've got (up to ten).
      f.afloat = Math.min(WATER_START_TICKS, f.afloat + SWIM_TICKS);
      if (game.water.t === null) game.water.t = WATER_TICKS;
      game.events.push({ type: 'swim', target: index });
      return;
    }
    if (which === 'grandpa') {
      const o = nearestFoe(game, f);
      if (o && !f.car && !f.shree && game.random() < 0.5) {
        f.charge = { target: game.fighters.indexOf(o), t: 0 };
        setState(f, 'walk');
        game.inputs[index].buffered = null;
        game.events.push({ type: 'grandpaCharge', attacker: index, target: f.charge.target });
        return;
      }
      f.turbo = GRANDPA_TICKS;
      game.events.push({ type: 'grandpa', target: index });
      return;
    }
    if (which === 'mummy') {
      f.love = MUMMY_TICKS;
      f.cuddled = [];
      game.events.push({ type: 'mummy', target: index });
      return;
    }
    if (which === 'daddy') {
      f.shoes = DADDY_TICKS;
      game.events.push({ type: 'daddy', target: index });
      return;
    }
    if (which === 'jay') {
      f.vampire = VAMPIRE_TICKS;
      game.events.push({ type: 'jay', target: index });
      return;
    }
    if (which === 'ludo') {
      f.sword = SWORD_TICKS;
      const input = game.inputs[index];
      if (input.buffered === 'kick') input.buffered = null;
      game.events.push({ type: 'ludo', target: index });
      return;
    }
    if (which === 'tony') {
      f.chess = CHESS_TICKS;
      f.piece = PIECES[Math.min(PIECES.length - 1, Math.floor(game.random() * PIECES.length))];
      f.pawnHits = 0;
      game.events.push({ type: 'tony', target: index, piece: f.piece });
      return;
    }
    if (which === 'leo') {
      f.lion = LION_TICKS;
      const input = game.inputs[index];
      if (input.buffered === 'kick') input.buffered = null;
      if (f.state === 'block') setState(f, 'idle');
      game.events.push({ type: 'leo', target: index });
      return;
    }
    if (which === 'daniel') {
      f.spiky = SPIKY_TICKS;
      game.events.push({ type: 'daniel', target: index });
      return;
    }
    if (which === 'blake') {
      f.dragon = DRAGON_TICKS;
      game.events.push({ type: 'blake', target: index });
      return;
    }
    if (which === 'lizzie') {
      const o = nearestFoe(game, f);
      if (!o || f.car || f.shree || f.charge) return;
      f.charge = { target: game.fighters.indexOf(o), t: 0, kind: 'rugby' };
      setState(f, 'walk');
      game.inputs[index].buffered = null;
      game.events.push({ type: 'lizzie', attacker: index, target: f.charge.target });
      return;
    }
    if (which === 'simon') {
      if (f.moustache) return;
      f.moustache = true;
      game.events.push({ type: 'simon', target: index });
      return;
    }
    if (which === 'briony') {
      if (f.clown || f.car || f.shree || f.charge) return;
      f.clown = { t: 0, thrown: 0 };
      setState(f, 'idle');
      game.inputs[index].buffered = null;
      game.events.push({ type: 'briony', attacker: index });
      return;
    }
    if (which === 'paul') {
      if (f.piano || f.clown || f.car || f.shree || f.charge) return;
      f.piano = 1;
      setState(f, 'idle');
      game.inputs[index].buffered = null;
      game.events.push({ type: 'paul', attacker: index });
      return;
    }
    if (which === 'super') {
      if (f.superUsed) return;
      f.superUsed = true;
      f.invincible = SUPER_ROUNDS;
      game.events.push({ type: 'super', target: index });
      return;
    }
    if (which === 'bear') {
      const o = nearestFoe(game, f);
      if (!o) return;
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      // Thrown at where they are now: it doesn't follow them.
      game.honey.push({ owner: index, x: f.x, y: f.y, z: f.z, dx: dx / d, dy: dy / d, dist: 0 });
      if (game.mode === 'ring') f.angle = Math.atan2(dy, dx);
      game.events.push({ type: 'bear', attacker: index, target: game.fighters.indexOf(o) });
      return;
    }
    if (which === 'priya') {
      const o = foeOf(game, f);
      if (!o) return;
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      // Fired at where they are now: it flies straight, it doesn't follow them.
      game.bolts.push({ owner: index, x: f.x, y: f.y, z: f.z, dx: dx / d, dy: dy / d, dist: 0 });
      if (game.mode === 'ring') f.angle = Math.atan2(dy, dx);
      game.events.push({ type: 'priya', attacker: index, target: game.fighters.indexOf(o) });
      return;
    }
    if (which === 'parimal') {
      if (f.car || f.shree) return;
      const others = game.fighters.filter((o) => o !== f && standing(o));
      if (!others.length) return;
      const o = others.reduce((a, b) => (distance(f, a) <= distance(f, b) ? a : b));
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      // Aimed where they are now: it doesn't steer after them.
      f.car = { dx: dx / d, dy: dy / d, t: 0, hit: [] };
      if (game.mode === 'ring') f.angle = Math.atan2(dy, dx);
      setState(f, 'idle');
      game.inputs[index].buffered = null;
      game.events.push({ type: 'parimal', attacker: index, target: game.fighters.indexOf(o) });
      return;
    }
    if (which === 'jemini') {
      f.giant = JEMINI_TICKS;
      f.tiny = 0;
    } else {
      f.invisible = KYLE_TICKS;
    }
    game.events.push({ type: which, target: index });
  }

  /** Whoever you're fighting, or the nearest one up if they're not. */
  function foeOf(game, f) {
    const o = opponentOf(game, f);
    if (o && standing(o) && o !== f) return o;
    const others = game.fighters.filter((x) => x !== f && standing(x));
    if (!others.length) return null;
    return others.reduce((a, b) => (distance(f, a) <= distance(f, b) ? a : b));
  }

  /** Steering the giant fist: move its shadow, punch to drop it. */
  function steerFist(game, f, input) {
    const s = f.shree;
    s.t++;
    const ring = game.mode === 'ring';
    if (s.drop < 0) {
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const dirY = ring ? (input.down ? 1 : 0) - (input.up ? 1 : 0) : 0;
      const norm = dir && dirY ? Math.SQRT1_2 : 1;
      s.x = Math.max(ring ? RING_MIN : RING_LEFT, Math.min(ring ? RING_MAX : RING_RIGHT, s.x + dir * norm * SHREE_SPEED));
      if (ring) s.y = Math.max(RING_MIN, Math.min(RING_MAX, s.y + dirY * norm * SHREE_SPEED));
      if (input.buffered === 'punch' || s.t >= SHREE_TICKS) s.drop = 0;
      input.buffered = null;
      return;
    }
    if (++s.drop < SHREE_DROP_TICKS) return;
    // Down it comes, on anyone under it but you.
    const index = game.fighters.indexOf(f);
    const hits = [];
    game.fighters.forEach((o, i) => {
      if (o === f || !standing(o) || shielded(o)) return;
      const d = Math.hypot(o.x - s.x, ring ? o.y - s.y : 0);
      if (d > FIST_RADIUS) return;
      hits.push(i);
    });
    f.shree = null;
    game.events.push({ type: 'shreeSlam', attacker: index, x: s.x, y: s.y, hits, damage: game.paused > 0 ? 0 : FIST_DAMAGE });
    for (const i of hits) {
      const o = game.fighters[i];
      const pseudo = { x: s.x, y: s.y, stats: f.stats };
      hurt(game, pseudo, o, FIST_DAMAGE, FIST_HITSTUN, FIST_KNOCKBACK, index);
    }
  }

  /** Driving: straight on, knocking down whoever's in the way, until it stops. */
  function drive(game, f) {
    const c = f.car;
    c.t++;
    if (c.t <= CAR_REV_TICKS) return; // brrm brrm
    const ring = game.mode === 'ring';
    const x0 = f.x;
    const y0 = f.y;
    f.x = Math.max(ring ? RING_MIN : RING_LEFT, Math.min(ring ? RING_MAX : RING_RIGHT, f.x + c.dx * CAR_SPEED));
    if (ring) f.y = Math.max(RING_MIN, Math.min(RING_MAX, f.y + c.dy * CAR_SPEED));
    const index = game.fighters.indexOf(f);
    game.fighters.forEach((o, i) => {
      if (o === f || c.hit.includes(i) || !standing(o) || shielded(o) || airborne(o)) return; // jumped over it
      if (Math.hypot(o.x - f.x, ring ? o.y - f.y : 0) > CAR_HIT_RADIUS || !sameLevel(o, f)) return;
      c.hit.push(i);
      game.events.push({ type: 'carHit', attacker: index, target: i });
      hurt(game, f, o, CAR_DAMAGE, 40, CAR_KNOCKBACK);
    });
    // Out of road (the ropes), or out of petrol.
    const stuck = Math.abs(f.x - x0) < 1 && Math.abs(f.y - y0) < 1;
    if (c.t >= CAR_TICKS || stuck) {
      f.car = null;
      game.events.push({ type: 'carStop', attacker: index });
    }
  }

  /** Grandpa's charge: flat out at them, and a kick when he gets there. */
  function runCharge(game, f, input) {
    const c = f.charge;
    const o = game.fighters[c.target];
    c.t++;
    const ring = game.mode === 'ring';
    const x0 = f.x;
    const y0 = f.y;
    const rugby = c.kind === 'rugby';
    const there = !o || !standing(o) || distance(f, o) <= (rugby ? RUGBY_SMASH_AT : CHARGE_KICK_AT);
    if (!there) {
      const dx = o.x - f.x;
      const dy = ring ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      f.x = Math.max(ring ? RING_MIN : RING_LEFT, Math.min(ring ? RING_MAX : RING_RIGHT, f.x + (dx / d) * CHARGE_SPEED));
      if (ring) {
        f.y = Math.max(RING_MIN, Math.min(RING_MAX, f.y + (dy / d) * CHARGE_SPEED));
        f.angle = Math.atan2(dy, dx);
      } else f.facing = dx >= 0 ? 1 : -1;
    }
    const stuck = !there && Math.abs(f.x - x0) < 1 && Math.abs(f.y - y0) < 1;
    if (!there && !stuck && c.t < CHARGE_MAX_TICKS) return;
    f.charge = null;
    if (rugby) {
      shoulderSmash(game, f, o);
      return;
    }
    setState(f, 'attack', 'kick');
    f.aim = input.aim;
    f.stats.thrown++;
    game.events.push({ type: 'grandpaKick', attacker: game.fighters.indexOf(f) });
  }

  /** Lizzie gets there: a shoulder into whoever's still in front of her. */
  function shoulderSmash(game, f, o) {
    const index = game.fighters.indexOf(f);
    f.rugby = RUGBY_KIT_AFTER;
    setState(f, 'idle');
    const ring = game.mode === 'ring';
    const close = o && standing(o) && sameLevel(o, f) && Math.hypot(o.x - f.x, ring ? o.y - f.y : 0) <= RUGBY_REACH;
    if (!close || shielded(o) || airborne(o)) {
      game.events.push({ type: 'smashMiss', attacker: index });
      return;
    }
    if (o.x === f.x && (!ring || o.y === f.y)) o.x += ring ? 1 : f.facing;
    game.events.push({ type: 'shoulderSmash', attacker: index, target: game.fighters.indexOf(o) });
    hurt(game, f, o, RUGBY_DAMAGE, RUGBY_STUN, RUGBY_KNOCKBACK);
  }

  /** Knocked about: the cheat code goes out of your head, and you let go of the fist. */
  function knocked(game, f) {
    forgetTyping(f);
    f.charge = null; // a hit stops a charge
    if (f.asleep) {
      f.asleep = false; // ...wakes you up from the lullaby
      game.events.push({ type: 'wake', target: game.fighters.indexOf(f) });
    }
    if (f.piano) {
      f.piano = 0; // ...stops the music
      game.events.push({ type: 'pianoStop', attacker: game.fighters.indexOf(f) });
    }
    if (f.clown) {
      f.clown = null; // ...and makes the clown drop the balls
      game.events.push({ type: 'clownDrop', attacker: game.fighters.indexOf(f) });
    }
    if (f.shree) {
      f.shree = null;
      game.events.push({ type: 'shreeCancel', attacker: game.fighters.indexOf(f) });
    }
  }

  /** Harrison: one of the surprises, at random. */
  function surprise(game, index) {
    const f = game.fighters[index];
    const others = game.fighters.filter((o) => o !== f && standing(o));
    let pick = SURPRISES[Math.floor(game.random() * SURPRISES.length)];
    // The ones that need someone to do it to, when there's nobody up.
    if (!others.length && ['zap', 'banana', 'freeze'].includes(pick)) pick = 'snack';
    const ev = { type: 'harrison', surprise: pick, attacker: index };
    // Whoever you're fighting (or the nearest, in the ring).
    const foe = () => foeOf(game, f);
    if (pick === 'zap') {
      const o = foe();
      ev.target = game.fighters.indexOf(o);
      game.events.push(ev);
      hurt(game, f, o, ZAP_DAMAGE, 30, 6);
    } else if (pick === 'banana') {
      const o = foe();
      ev.target = game.fighters.indexOf(o);
      game.events.push(ev);
      if (!(o.invincible > 0)) o.slip = BANANA_TICKS;
      hurt(game, f, o, BANANA_DAMAGE, BANANA_TICKS, 0);
    } else if (pick === 'freeze') {
      ev.targets = others.map((o) => game.fighters.indexOf(o));
      game.events.push(ev);
      for (const o of others) {
        if (o.invincible > 0) continue;
        o.frozen = FREEZE_TICKS;
        if (o.state !== 'hitstun') setState(o, 'idle');
        o.vx = 0;
        o.vy = 0;
      }
    } else if (pick === 'zoom') {
      f.fast = ZOOM_TICKS;
      game.events.push(ev);
    } else {
      f.hp = Math.min(MAX_HP, f.hp + SNACK_HEAL);
      f.stamina = MAX_STAMINA;
      game.events.push(ev);
    }
  }

  /**
   * Daniel's spikes: a spiky fighter takes 30% of a hit, and whoever hit them
   * gets the other 70% back. Returns what the spiky one takes.
   */
  function spikes(game, def, att, damage) {
    if (game.paused > 0) return 0; // Edward's secret pause: nothing hurts, either way
    if (!(def.spiky > 0) || !att || att === def || !game.fighters.includes(att) || !standing(att) || att.invincible > 0) return damage;
    const keep = Math.round(damage * SPIKY_KEEP);
    const back = damage - keep;
    if (back <= 0) return damage;
    att.hp = Math.max(0, att.hp - back);
    def.stats.damage += back;
    const ai = game.fighters.indexOf(att);
    game.events.push({ type: 'spiked', target: ai, attacker: game.fighters.indexOf(def), damage: back });
    if (att.hp <= 0) {
      setState(att, 'ko');
      game.events.push({ type: 'ko', target: ai });
    }
    return keep;
  }

  /**
   * Luna's teleport: gone, and straight back just beside the nearest
   * opponent (on your side of them if there's room), facing them.
   */
  function teleport(game, f) {
    const others = game.fighters.filter((o) => o !== f && standing(o));
    if (!others.length) return;
    const o = others.reduce((a, b) => (distance(f, a) <= distance(f, b) ? a : b));
    const from = { x: f.x, y: f.y };
    const ring = game.mode === 'ring';
    if (ring) {
      const dx = f.x - o.x;
      const dy = f.y - o.y;
      const d = Math.hypot(dx, dy) || 1;
      let x = o.x + (dx / d) * TELEPORT_GAP;
      let y = o.y + (dy / d) * TELEPORT_GAP;
      // Pinned against the ropes: the other side of them instead.
      if (x < RING_MIN || x > RING_MAX || y < RING_MIN || y > RING_MAX) {
        x = o.x - (dx / d) * TELEPORT_GAP;
        y = o.y - (dy / d) * TELEPORT_GAP;
      }
      f.x = Math.max(RING_MIN, Math.min(RING_MAX, x));
      f.y = Math.max(RING_MIN, Math.min(RING_MAX, y));
      f.angle = Math.atan2(o.y - f.y, o.x - f.x);
    } else {
      const side = f.x <= o.x ? -1 : 1;
      let x = o.x + side * TELEPORT_GAP;
      if (x < RING_LEFT || x > RING_RIGHT) x = o.x - side * TELEPORT_GAP;
      f.x = Math.max(RING_LEFT, Math.min(RING_RIGHT, x));
    }
    f.vx = 0;
    f.vy = 0;
    // Up (or down) to their level: on a ledge beside them, or falling if there's none.
    f.z = o.z;
    f.vz = 0;
    game.events.push({ type: 'teleport', attacker: game.fighters.indexOf(f), target: game.fighters.indexOf(o), from, to: { x: f.x, y: f.y } });
    // ...and straight into a kick.
    if (game.mode !== 'ring') f.facing = o.x >= f.x ? 1 : -1;
    setState(f, 'attack', 'kick');
    f.aim = game.inputs[game.fighters.indexOf(f)].aim;
    f.stats.thrown++;
  }

  /** Jay's vampire: whatever a hit takes off them, it gives back to you. */
  function drain(game, att, damage) {
    if (!att || !(att.vampire > 0) || damage <= 0 || !game.fighters.includes(att) || !standing(att)) return;
    const before = att.hp;
    att.hp = Math.min(MAX_HP, att.hp + damage);
    if (att.hp > before) game.events.push({ type: 'drain', target: game.fighters.indexOf(att), heal: att.hp - before });
  }

  /** Damage that isn't a punch or kick: no guard stops it. */
  function hurt(game, att, def, damage, stun, knockback, attIndex) {
    if (!def || !standing(def) || spelling(def) || def.invincible > 0) return;
    const i = game.fighters.indexOf(def);
    const hitter = attIndex !== undefined ? game.fighters[attIndex] : att;
    if (hitter && hitter.vampire > 0) damage = Math.round(damage * VAMPIRE_DAMAGE);
    damage = Math.round(damage * (piece(def).taken ?? 1)); // a rook takes half, a king none
    damage = spikes(game, def, hitter, damage);
    def.hp = Math.max(0, def.hp - damage);
    drain(game, hitter, damage);
    att.stats.landed++;
    att.stats.damage += damage;
    const dx = def.x - att.x;
    const dy = game.mode === 'ring' ? def.y - att.y : 0;
    const d = Math.hypot(dx, dy) || 1;
    def.vx += (dx / d) * knockback * (piece(def).planted ? 0 : 1);
    def.vy += (dy / d) * knockback * (piece(def).planted ? 0 : 1);
    setState(def, 'hitstun');
    def.stun = stun;
    def.hitHeight = 'head';
    knocked(game, def);
    game.events.push({ type: 'hurt', target: i, attacker: attIndex !== undefined ? attIndex : game.fighters.indexOf(att), damage });
    if (def.hp <= 0) {
      def.slip = 0;
      setState(def, 'ko');
      game.events.push({ type: 'ko', target: i });
    }
  }

  /**
   * A letter typed in the fight. Finishing a cheat code buffers its move;
   * `typing` is as much of a code as the last letters make, to show everyone.
   */
  function typeKey(game, index, key) {
    const f = game.fighters[index];
    if (!f || game.phase !== 'fight' || !standing(f) || f.nap > 0 || f.asleep) return; // no typing in your sleep
    const k = String(key || '').toLowerCase();
    if (!/^[a-z]$/.test(k)) return;
    f.typed = (f.typed + k).slice(-CODE_MAX);
    f.typedAgo = 0;
    const done = Object.keys(CODES).find((c) => f.typed.endsWith(c));
    if (done) {
      f.typed = '';
      f.typing = '';
      cheat(game, index, done);
      return;
    }
    // The longest start of a code that the last letters end with.
    f.typing = '';
    for (const c of Object.keys(CODES)) {
      for (let n = Math.min(c.length - 1, f.typed.length); n > f.typing.length; n--) {
        if (f.typed.endsWith(c.slice(0, n))) { f.typing = c.slice(0, n); break; }
      }
    }
  }

  /** A hit knocks the cheat code out of your head. */
  function forgetTyping(f) {
    f.typed = '';
    f.typing = '';
  }

  /** Off the ground in a flip, vault or jump, where nothing can touch you. */
  function airborne(f) {
    const crouch = f.move === 'jump' ? JUMP_CROUCH : FLIP_CROUCH;
    return f.state === 'attack' && AIRBORNE_MOVES.includes(f.move)
      && f.t >= crouch && f.t < MOVES[f.move].startup;
  }

  /**
   * The player called Luna, spelling out a code: two letters in (that start
   * one), nothing can touch her until she finishes it, gets a letter wrong,
   * or stops typing for a moment. She can't attack while she spells.
   */
  function spelling(f) {
    return !!f.luna && f.typing.length >= 2 && f.typedAgo < LUNA_SPELL_GAP;
  }

  /** Out of reach of any harm: up in the air, in a car, Luna spelling, or invincible. */
  function shielded(f) {
    return untouchable(f) || spelling(f) || f.invincible > 0;
  }

  /**
   * In a flip or vault, or in a car: out of reach. (A plain jump only gets
   * you over a car: anything else can still hit you on the way up.)
   */
  function untouchable(f) {
    return (airborne(f) && (f.move !== 'jump' || f.leapfrog)) || !!f.car;
  }

  /**
   * Aims the vault as you jump: over where your opponent is now, to land just
   * past them. Like the flip, it doesn't follow them.
   */
  function aimVault(game, f) {
    const o = opponentOf(game, f);
    let dir = game.mode === 'ring' ? { x: Math.cos(f.angle), y: Math.sin(f.angle) } : { x: f.facing, y: 0 };
    let travel = VAULT_BEYOND;
    if (o && standing(o)) {
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      dir = { x: dx / d, y: dy / d };
      travel = Math.min(VAULT_MAX_TRAVEL, d + VAULT_BEYOND);
    }
    const flight = MOVES.vault.startup - FLIP_CROUCH;
    f.flipStep = { x: (dir.x * travel) / flight, y: (dir.y * travel) / flight };
  }

  /** Landing from the vault: turn round to face who you went over. */
  function turnAround(game, f) {
    const o = opponentOf(game, f);
    if (!o || game.mode !== 'ring') return;
    f.angle = Math.atan2(o.y - f.y, o.x - f.x);
  }

  /**
   * Aims the flip as you jump: at where your opponent is now, a short way.
   * It doesn't follow them after that, so they can step out of the way.
   */
  function aimFlip(game, f, move = 'flip') {
    const o = opponentOf(game, f);
    let dir = game.mode === 'ring' ? { x: Math.cos(f.angle), y: Math.sin(f.angle) } : { x: f.facing, y: 0 };
    let travel = FLIP_MAX_TRAVEL;
    if (o && standing(o)) {
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      dir = { x: dx / d, y: dy / d };
      travel = Math.max(0, Math.min(FLIP_MAX_TRAVEL, d - FLIP_LAND_AT));
      if (game.mode === 'ring') f.angle = Math.atan2(dy, dx);
    }
    f.flipHits = 0;
    const flight = MOVES[move].startup - FLIP_CROUCH;
    f.flipStep = { x: (dir.x * travel) / flight, y: (dir.y * travel) / flight };
  }

  /** Counts the flip's hits: true for the second. */
  function flipHit(att) {
    if (att.move !== 'flip') return false;
    att.flipHits = (att.flipHits || 0) + 1;
    return att.flipHits === 2;
  }

  /** Through the air, the way it was aimed. */
  function flipTravel(game, f) {
    if (!f.flipStep) return;
    f.x += f.flipStep.x;
    f.y += f.flipStep.y;
  }

  function isActionable(f) {
    return f.state === 'idle' || f.state === 'walk' || f.state === 'block';
  }

  function movePhase(f) {
    if (f.state !== 'attack') return null;
    const m = MOVES[f.move];
    if (f.t < m.startup) return 'startup';
    if (f.t < m.startup + m.active) return 'active';
    return 'recovery';
  }

  function setState(f, state, move) {
    f.state = state;
    f.move = move || null;
    f.t = 0;
    f.hitLanded = false;
  }

  function tryStartAction(game, f, input) {
    let action = input.buffered;
    if (!action) return;
    // A dragon breathes fire instead of punching (once it's got its breath back).
    if (action === 'punch' && f.dragon > 0) {
      if (f.fireCool > 0) {
        input.buffered = null;
        return;
      }
      action = 'fire';
    }
    const m = MOVES[action];
    if (f.stamina < m.stamina) return;
    f.stamina -= m.stamina;
    if (action !== 'jump') f.stats.thrown++;
    setState(f, 'attack', action);
    // The attack's height is locked in when it starts.
    f.aim = input.aim;
    input.buffered = null;
    if (action === 'fire') {
      f.fireCool = FIRE_COOL;
      game.events.push({ type: 'breathe', attacker: game.fighters.indexOf(f) });
    } else if (action === 'flip') {
      aimFlip(game, f);
      game.events.push({ type: 'flip', attacker: game.fighters.indexOf(f) });
    } else if (action === 'vault') {
      aimVault(game, f);
      game.events.push({ type: 'vault', attacker: game.fighters.indexOf(f) });
    } else if (action === 'dance') {
      f.flipStep = null;
      const o = nearestFoe(game, f);
      f.pulling = o ? game.fighters.indexOf(o) : null;
      game.events.push({ type: 'dance', attacker: game.fighters.indexOf(f), target: f.pulling });
    } else if (action === 'fart') {
      f.flipStep = null;
      game.events.push({ type: 'fart', attacker: game.fighters.indexOf(f) });
    } else if (action === 'cartwheel') {
      aimFlip(game, f, 'cartwheel');
      game.events.push({ type: 'cartwheel', attacker: game.fighters.indexOf(f) });
    } else if (action === 'jump') {
      f.flipStep = null; // straight up and down...
      f.leapfrog = false;
      // ...unless you're cornered: then it's over their head and out.
      if (cornered(game, f) && !(f.escapeCool > 0)) {
        const o = opponentOf(game, f);
        const side = Math.sign(o.x - f.x) || 1;
        const land = Math.max(RING_LEFT, Math.min(RING_RIGHT, o.x + side * LEAPFROG_LAND));
        f.flipStep = { x: (land - f.x) / (m.startup - JUMP_CROUCH), y: 0 };
        f.leapfrog = true;
        f.escapeCool = ESCAPE_COOLDOWN;
        game.events.push({ type: 'leapfrog', attacker: game.fighters.indexOf(f), target: game.fighters.indexOf(o) });
      }
    } else if (f.luna) lunge(game, f, m);
  }

  /** How far this fighter's attack reaches. */
  function reach(f, m) {
    const sword = f.sword > 0 && m === MOVES.punch ? SWORD_REACH : 1;
    return (f.luna ? m.range * LUNA_REACH : m.range) * sword * (piece(f).reach || 1);
  }

  /** The opponent this fighter is fighting: the other one, or their target in the ring. */
  function opponentOf(game, f) {
    if (game.mode === 'ring') return f.target !== null ? game.fighters[f.target] : null;
    return game.fighters.find((o) => o !== f) || null;
  }

  /**
   * Luna's assist: an attack that's just out of reach steps in so it lands.
   * A push that friction slows (the same as knockback), so it's a quick
   * slide, not a teleport.
   */
  function lunge(game, f, m) {
    const o = opponentOf(game, f);
    if (!o || !standing(o)) return;
    const d = distance(f, o);
    const short = d - reach(f, m) + 10;
    if (short <= 0 || short > LUNGE_MAX_SHORT) return;
    // Enough push to close the gap by the time the attack is out.
    const speed = short * (1 - KNOCKBACK_FRICTION) / (1 - KNOCKBACK_FRICTION ** m.startup);
    f.vx += ((o.x - f.x) / (d || 1)) * speed;
    if (game.mode === 'ring') f.vy += ((o.y - f.y) / (d || 1)) * speed;
  }
  const LUNGE_MAX_SHORT = LUNA_LUNGE + 10;

  function updateFighterState(game, index) {
    const f = game.fighters[index];
    const input = game.inputs[index];
    const fighting = game.phase === 'fight';

    if (input.buffered) {
      input.bufferAge++;
      if (input.bufferAge > INPUT_BUFFER_TICKS) input.buffered = null;
    }
    f.t++;

    // Timed states resolve back to neutral.
    if (f.state === 'attack') {
      const m = MOVES[f.move];
      if (f.t >= m.startup + m.active + m.recovery) setState(f, 'idle');
    } else if (f.state === 'hitstun' && f.t >= f.stun) {
      setState(f, 'idle');
    } else if (f.state === 'blockstun' && f.t >= f.stun) {
      setState(f, input.block ? 'block' : 'idle');
    } else if (f.state === 'guardbreak' && f.t >= GUARD_BREAK_TICKS) {
      setState(f, 'idle');
    }

    if (fighting) {
      if (f.giant > 0) f.giant--;
      if (f.invisible > 0 && --f.invisible === 0) reappear(game, f);
      if (f.fast > 0) f.fast--;
      if (f.turbo > 0) f.turbo--;
      if (f.shoes > 0) f.shoes--;
      if (f.love > 0) f.love--;
      if (f.escapeCool > 0) f.escapeCool--;
      if (f.hug > 0) f.hug--;
      f.typedAgo++;
      if (f.poison && standing(f) && !spelling(f) && !(f.invincible > 0) && --f.poisonT <= 0) {
        f.poisonT = POISON_EVERY;
        // Nothing during Edward's secret pause, half for a rook, none for a king (as with burning).
        const damage = game.paused > 0 ? 0 : Math.round(POISON_DAMAGE * (piece(f).taken ?? 1));
        f.hp = Math.max(0, f.hp - damage);
        if (damage) game.events.push({ type: 'poison', target: index, damage });
        if (f.hp <= 0) {
          setState(f, 'ko');
          game.events.push({ type: 'ko', target: index });
        }
      }
      if (f.burn > 0 && standing(f)) {
        f.burn--;
        if (--f.burnT <= 0) {
          f.burnT = TICK_RATE;
          const damage = game.paused > 0 || spelling(f) || f.invincible > 0 ? 0 : Math.round(BURN_DAMAGE * (piece(f).taken ?? 1));
          f.hp = Math.max(0, f.hp - damage);
          if (damage) game.events.push({ type: 'burn', target: index, damage });
          if (f.hp <= 0) {
            setState(f, 'ko');
            game.events.push({ type: 'ko', target: index });
          }
        }
      }
      if (f.dragon > 0) f.dragon--;
      if (f.fireCool > 0) f.fireCool--;
      if (f.slip > 0) f.slip--;
      if (f.frozen > 0) f.frozen--;
      if (f.tiny > 0) f.tiny--;
      if (f.spiky > 0) f.spiky--;
      if (f.sticky > 0) f.sticky--;
      if (f.pieFace > 0 && --f.pieFace === 0) f.pieFlavour = null;
      if (f.rugby > 0) f.rugby--;
      if (f.nap > 0 && --f.nap === 0) game.events.push({ type: 'wake', target: index });
      if (f.vampire > 0) f.vampire--;
      if (f.lion > 0) f.lion--;
      if (f.sword > 0) f.sword--;
      if (f.chess > 0 && --f.chess === 0) f.piece = null;
    }
    if (!fighting || f.state === 'ko') return;
    // Frozen solid: no moving, no attacking (but you can still be hit).
    if (f.frozen > 0) {
      input.buffered = null;
      return;
    }
    // Napping: out for the count, and wide open.
    if (f.nap > 0 || f.asleep) {
      input.buffered = null;
      return;
    }
    // Steering the giant fist, or driving: your fighter stands (or sits) still.
    if (f.shree) {
      steerFist(game, f, input);
      return;
    }
    if (f.car) {
      input.buffered = null;
      drive(game, f);
      return;
    }
    if (f.charge) {
      input.buffered = null;
      runCharge(game, f, input);
      return;
    }
    // Paul at the piano: sitting still, playing the lullaby.
    if (f.piano) {
      input.buffered = null;
      playPiano(game, f);
      return;
    }
    // Briony's clown act: standing still, juggling, then the pies.
    if (f.clown) {
      input.buffered = null;
      juggle(game, f);
      return;
    }
    if (airborne(f)) flipTravel(game, f);
    // The fart goes off: a cloud drifting at whoever you're fighting.
    if (f.state === 'attack' && f.move === 'fart' && f.t === MOVES.fart.startup) launchCloud(game, f);
    // Louise's dance reels the nearest opponent in, ready for the bump.
    if (f.state === 'attack' && f.move === 'dance' && f.t < MOVES.dance.startup) pullIn(game, f);
    // Cartwheeling across (on your hands, not in the air: you can be hit).
    if (f.state === 'attack' && f.move === 'cartwheel' && f.t >= FLIP_CROUCH && f.t < MOVES.cartwheel.startup) flipTravel(game, f);
    if (f.state === 'attack' && f.move === 'vault' && f.t === MOVES.vault.startup) turnAround(game, f);
    // The flip's second hit, if the first landed.
    if (f.state === 'attack' && f.move === 'flip' && f.t === MOVES.flip.startup + FLIP_SECOND_AT && f.flipHits === 1) {
      f.hitLanded = false;
    }

    if (isActionable(f)) {
      f.aim = input.aim;
      tryStartAction(game, f, input);
    }

    if (isActionable(f)) {
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      // Up and down only mean anything in the ring.
      const dirY = game.mode === 'ring' ? (input.down ? 1 : 0) - (input.up ? 1 : 0) : 0;
      const wantBlock = input.block && !(f.lion > 0); // lions don't block
      const next = wantBlock ? 'block' : dir !== 0 || dirY !== 0 ? 'walk' : 'idle';
      if (next !== f.state) {
        f.state = next;
        f.t = 0;
      }
      const speed = (wantBlock ? BLOCK_WALK_SPEED : WALK_SPEED) * (f.luna ? LUNA_SPEED : 1) * (f.fast > 0 ? ZOOM_SPEED : 1) * (f.turbo > 0 ? GRANDPA_SPEED : 1) * (f.shoes > 0 ? DADDY_SPEED : 1) * (f.sticky > 0 ? STICKY_SPEED : 1) * (piece(f).speed || 1);
      // Diagonals are no faster than straight lines.
      const norm = dir !== 0 && dirY !== 0 ? Math.SQRT1_2 : 1;
      let mx = dir * norm;
      let my = dirY * norm;
      if (f.luna && game.mode === 'ring' && (mx || my)) [mx, my] = assistWalk(game, f, mx, my);
      f.x += mx * speed;
      f.y += my * speed;
    }

    const regen = f.state === 'block' ? STAMINA_REGEN_BLOCKING
      : f.state === 'attack' ? 0 : STAMINA_REGEN;
    f.stamina = Math.min(MAX_STAMINA, f.stamina + regen);
  }

  /**
   * Luna's aim assist in the ring: walking roughly towards an opponent (within
   * 60°) bends her path towards them. It only bends where she's going.
   */
  function assistWalk(game, f, mx, my) {
    let best = null;
    let bestScore = Infinity;
    for (const o of game.fighters) {
      if (o === f || !standing(o)) continue;
      const vx = o.x - f.x;
      const vy = o.y - f.y;
      const d = Math.hypot(vx, vy);
      if (d < 1) continue;
      const cos = (vx * mx + vy * my) / d;
      if (cos < ASSIST_CONE) continue;
      const score = d * (2 - cos);
      if (score < bestScore) { bestScore = score; best = { x: vx / d, y: vy / d }; }
    }
    if (!best) return [mx, my];
    const x = mx * (1 - ASSIST_PULL) + best.x * ASSIST_PULL;
    const y = my * (1 - ASSIST_PULL) + best.y * ASSIST_PULL;
    const n = Math.hypot(x, y) || 1;
    return [x / n, y / n];
  }

  // ---- Ring mode: facing, pushing apart, hits ---------------------------------

  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
  function angleDiff(a, b) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }
  const standing = (f) => f.hp > 0 && !f.left && f.state !== 'ko';

  /** Everyone faces their nearest opponent, turning to a new one only once they're clearly nearer. */
  function faceTargets(game) {
    game.fighters.forEach((f, i) => {
      if (!standing(f)) return;
      let best = null;
      let bestD = Infinity;
      game.fighters.forEach((o, j) => {
        if (j === i || !standing(o) || o.invisible > 0) return; // nobody turns to Kyle
        const d = distance(f, o);
        if (d < bestD) { best = j; bestD = d; }
      });
      if (best === null) { f.target = null; return; }
      const current = f.target !== null && game.fighters[f.target] && standing(game.fighters[f.target])
        && !(game.fighters[f.target].invisible > 0)
        ? f.target : null;
      if (current === null || distance(f, game.fighters[current]) - bestD > RETARGET_MARGIN) f.target = best;
      // An attack goes where it was aimed when it started.
      if (f.state !== 'attack') f.angle = angleTo(f, game.fighters[f.target]);
    });
  }

  function applyRingPhysics(game) {
    if (game.platforms.length) applyHeights(game);
    for (const f of game.fighters) {
      f.x += f.vx;
      f.y += f.vy;
      f.vx *= KNOCKBACK_FRICTION;
      f.vy *= KNOCKBACK_FRICTION;
      if (Math.abs(f.vx) < 0.05) f.vx = 0;
      if (Math.abs(f.vy) < 0.05) f.vy = 0;
    }
    // Push overlapping fighters apart (a couple of passes settles a crowd),
    // keeping everyone inside the ropes. Fighters who are down or have left
    // don't get in the way.
    const inRing = game.fighters.filter((f) => !f.left);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < inRing.length; i++) {
        for (let j = i + 1; j < inRing.length; j++) {
          const a = inRing[i];
          const b = inRing[j];
          if (!standing(a) || !standing(b) || untouchable(a) || untouchable(b) || Math.abs(a.z - b.z) > HIT_Z) continue;
          if (a.invisible > 0 || b.invisible > 0) continue; // Kyle walks straight through
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          if (d >= MIN_SEPARATION) continue;
          if (d < 0.01) { dx = 1; dy = 0; d = 1; }
          const push = (MIN_SEPARATION - d) / 2;
          a.x -= (dx / d) * push;
          a.y -= (dy / d) * push;
          b.x += (dx / d) * push;
          b.y += (dy / d) * push;
        }
      }
      const lo = game.platforms.length ? STAGE_MIN : RING_MIN;
      const hi = game.platforms.length ? STAGE_MAX : RING_MAX;
      for (const f of inRing) {
        f.x = Math.max(RING_MIN, Math.min(RING_MAX, f.x));
        f.y = Math.max(lo, Math.min(hi, f.y));
      }
    }
  }

  function resolveRingHits(game) {
    const pending = [];
    game.fighters.forEach((att, i) => {
      if (movePhase(att) !== 'active' || att.hitLanded) return;
      const m = MOVES[att.move];
      // Whoever is nearest in front of the attacker, within reach.
      let def = null;
      let bestD = Infinity;
      game.fighters.forEach((o, j) => {
        if (j === i || !standing(o) || shielded(o)) return;
        if (Math.abs(o.z - att.z) > HIT_Z) return; // on another level
        const d = distance(att, o);
        if (d > reach(att, m) || d >= bestD) return;
        // The flip lands on whoever is nearest, whichever way they are.
        if ((!m.unblockable || m.aimed) && angleDiff(att.angle, angleTo(att, o)) > HIT_ARC) return;
        def = j;
        bestD = d;
      });
      if (def === null) return;
      const d = game.fighters[def];
      att.hitLanded = true;
      pending.push({
        attacker: i, defender: def, move: att.move, height: att.aim, second: flipHit(att),
        defPhase: movePhase(d), defState: d.state, defAim: d.aim,
        // A guard only covers what's in front of it.
        faced: angleDiff(d.angle, angleTo(d, att)) <= GUARD_ARC,
      });
    });
    applyHits(game, pending, (att, def) => {
      const d = distance(att, def) || 1;
      return { x: (def.x - att.x) / d, y: (def.y - att.y) / d };
    });
  }

  /**
   * Run and jump: steer a jump in the air (a leapfrog already has somewhere
   * to go). Held left and right carry on through the jump at walking speed.
   */
  function steerJump(game, f, i) {
    if (f.state !== 'attack' || f.move !== 'jump' || f.t <= JUMP_CROUCH || f.flipStep) return;
    const input = game.inputs[i];
    f.x += ((input.right ? 1 : 0) - (input.left ? 1 : 0)) * WALK_SPEED;
    if (game.mode === 'ring') f.y += ((input.down ? 1 : 0) - (input.up ? 1 : 0)) * WALK_SPEED;
  }

  /** Jumping up onto ledges and falling off them. */
  function applyHeights(game) {
    const platforms = game.platforms;
    game.fighters.forEach((f, i) => {
      const jumping = f.state === 'attack' && f.move === 'jump';
      if (jumping && f.t === JUMP_CROUCH && f.vz === 0 && f.z <= supportAt(platforms, f.x, f.z) + 0.5) f.vz = JUMP_V;
      const inAir = f.vz !== 0 || f.z > supportAt(platforms, f.x, f.z);
      if (jumping && inAir) steerJump(game, f, i);
      const before = f.z;
      if (f.vz > 0 || f.z > supportAt(platforms, f.x, f.z)) {
        f.vz -= GRAVITY;
        f.z += f.vz;
      }
      if (f.vz <= 0) {
        const s = supportAt(platforms, f.x, before);
        if (f.z <= s) {
          f.z = s;
          f.vz = 0;
          // Landed: the jump's over, so you can move (or jump again) straight away.
          if (inAir && jumping && f.t > JUMP_CROUCH) setState(f, 'idle');
        }
      }
    });
  }

  function applyPhysics(game) {
    if (game.platforms.length) applyHeights(game);
    else game.fighters.forEach((f, i) => steerJump(game, f, i)); // no ledges (one on one in the ring): still run and jump
    const [a, b] = game.fighters;
    for (const f of game.fighters) {
      f.x += f.vx;
      f.vx *= KNOCKBACK_FRICTION;
      if (Math.abs(f.vx) < 0.05) f.vx = 0;
    }
    // Keep fighters apart, then inside the ropes. If one is pinned against
    // the ropes, the other gets pushed back instead.
    const left = a.x <= b.x ? a : b;
    const right = left === a ? b : a;
    const gap = right.x - left.x;
    // Someone in the air goes over the other, not into them.
    const over = untouchable(a) || untouchable(b) || a.invisible > 0 || b.invisible > 0 || Math.abs(a.z - b.z) > HIT_Z;
    if (gap < MIN_SEPARATION && !over) {
      const push = (MIN_SEPARATION - gap) / 2;
      left.x -= push;
      right.x += push;
    }
    for (const f of game.fighters) f.x = Math.max(RING_LEFT, Math.min(RING_RIGHT, f.x));
    if (right.x - left.x < MIN_SEPARATION && !over) {
      if (left.x <= RING_LEFT) right.x = left.x + MIN_SEPARATION;
      else left.x = right.x - MIN_SEPARATION;
    }
    // Kyle turns to face them; they don't turn to face Kyle.
    if (!(right.invisible > 0)) left.facing = 1;
    if (!(left.invisible > 0)) right.facing = -1;
  }

  /** Kyle coming back: ending up inside someone throws you out of them. */
  function reappear(game, f) {
    if (!standing(f)) return;
    const ring = game.mode === 'ring';
    const o = game.fighters.find((p) => p !== f && standing(p)
      && (ring ? distance(f, p) : Math.abs(f.x - p.x)) < MIN_SEPARATION);
    if (!o) return;
    if (f.x === o.x && (!ring || f.y === o.y)) f.x += f.x > (ring ? (RING_MIN + RING_MAX) / 2 : (RING_LEFT + RING_RIGHT) / 2) ? -1 : 1;
    game.events.push({ type: 'stuck', target: game.fighters.indexOf(f), attacker: game.fighters.indexOf(o) });
    hurt(game, o, f, KYLE_STUCK_DAMAGE, FIST_HITSTUN, KYLE_STUCK_KNOCKBACK);
  }

  function resolveHits(game) {
    const pending = [];
    game.fighters.forEach((att, i) => {
      if (movePhase(att) !== 'active' || att.hitLanded) return;
      const def = game.fighters[1 - i];
      const m = MOVES[att.move];
      if (Math.abs(def.x - att.x) > reach(att, m)) return;
      if (Math.abs(def.z - att.z) > HIT_Z) return; // on another level
      // Nobody turns to face Kyle: once he's walked through you, you swing the wrong way.
      if (def.invisible > 0 && def.x !== att.x && Math.sign(def.x - att.x) !== att.facing) return;
      if (def.state === 'ko' || shielded(def)) return;
      att.hitLanded = true;
      pending.push({
        attacker: i, defender: 1 - i, move: att.move, height: att.aim, second: flipHit(att),
        defPhase: movePhase(def), defState: def.state, defAim: def.aim, faced: true,
      });
    });
    applyHits(game, pending, (att, def) => ({ x: def.x >= att.x ? 1 : -1, y: 0 }));
  }

  /**
   * Resolves hits simultaneously so trades are symmetric. `direction` gives
   * the unit vector the defender is knocked along.
   */
  function applyHits(game, pending, direction) {
    for (const hit of pending) {
      const att = game.fighters[hit.attacker];
      const def = game.fighters[hit.defender];
      const m = MOVES[hit.move];
      const push = direction(att, def);
      const guarding = hit.defState === 'block' || hit.defState === 'blockstun';
      const blocking = guarding && hit.defAim === hit.height && hit.faced && !m.unblockable && !piece(att).overGuard;
      const taken = piece(def).taken ?? 1;
      const planted = piece(def).planted ? 0 : 1;
      const ev = { target: hit.defender, attacker: hit.attacker, move: hit.move, height: hit.height };

      if (blocking) {
        def.hp = Math.max(0, def.hp - (game.paused > 0 ? 0 : Math.round(m.blockDamage * taken)));
        def.stamina -= m.blockStamina;
        att.stats.blocked++;
        att.stats.damage += m.blockDamage;
        def.vx += push.x * m.blockKnockback * planted;
        def.vy += push.y * m.blockKnockback * planted;
        if (def.stamina <= 0) {
          def.stamina = 0;
          setState(def, 'guardbreak');
          game.events.push({ type: 'guardbreak', ...ev });
        } else {
          setState(def, 'blockstun');
          def.stun = m.blockstun;
          game.events.push({ type: 'block', ...ev });
          clinch(game, def, att);
        }
      } else {
        const h = hit.move === 'flip' && !hit.second ? m.first : m[hit.height];
        const counter = !m.unblockable && (hit.defPhase === 'startup' || hit.defPhase === 'recovery'
          || hit.defState === 'guardbreak');
        const full = Math.round(h.damage * (counter ? COUNTER_MULTIPLIER : 1) * (att.giant > 0 ? JEMINI_DAMAGE : 1) * (att.tiny > 0 ? SHAAN_DAMAGE : 1)
          * (att.lion > 0 ? LION_DAMAGE : 1) * (att.vampire > 0 ? VAMPIRE_DAMAGE : 1)
          * (att.sword > 0 && hit.move === 'punch' ? SWORD_DAMAGE : 1) * (piece(att).damage || 1) * taken);
        // Simon's moustache: once in a while a punch puts them straight out.
        const moustached = att.moustache && hit.move === 'punch' && !(game.paused > 0);
        const knockout = moustached && taken > 0 && game.random() < MOUSTACHE_KO;
        const damage = knockout ? def.hp : spikes(game, def, att, full);
        def.hp = Math.max(0, def.hp - damage);
        if (knockout) game.events.push({ type: 'moustacheKO', attacker: hit.attacker, target: hit.defender });
        else if (moustached && game.random() < MOUSTACHE_NAP) {
          // ...and once in a while it's too much effort, and he nods off.
          att.nap = NAP_TICKS;
          game.inputs[hit.attacker].buffered = null;
          game.events.push({ type: 'nap', target: hit.attacker });
        }
        drain(game, att, damage);
        def.stamina = Math.max(0, def.stamina - h.winded);
        att.stats.landed++;
        att.stats.damage += damage;
        def.vx += push.x * h.knockback * planted;
        def.vy += push.y * h.knockback * planted;
        setState(def, 'hitstun');
        def.stun = h.hitstun;
        def.hitHeight = hit.height;
        knocked(game, def);
        // Guarding the wrong height (or the wrong way) is worth telling the defender about.
        game.events.push({ type: 'hit', ...ev, damage, counter, wrongGuard: guarding, ...(hit.second ? { second: true } : {}) });
        chessHit(game, att, hit.attacker);
        if (hit.move === 'fire' && def.hp > 0) {
          def.burn = BURN_TICKS;
          def.burnT = TICK_RATE;
          game.events.push({ type: 'onFire', attacker: hit.attacker, target: hit.defender });
        }
      }
      if (def.hp <= 0) {
        setState(def, 'ko');
        game.events.push({ type: 'ko', target: hit.defender });
      }
    }
  }

  /** A chess piece's trick when it lands a hit: the bishop's blessing, the pawn's promotion. */
  function chessHit(game, att, index) {
    if (att.chess <= 0 || att.hp <= 0) return;
    const heal = Math.min(piece(att).heal || 0, MAX_HP - att.hp);
    if (heal > 0) {
      att.hp += heal;
      game.events.push({ type: 'bless', target: index, heal });
    }
    if (att.piece === 'pawn' && ++att.pawnHits >= PAWN_PROMOTES) {
      att.piece = 'queen';
      game.events.push({ type: 'promote', target: index });
    }
  }

  function endRound(game, winner) {
    game.phase = 'roundEnd';
    // The flood drains, and anything still drifting goes.
    game.water = null;
    game.clouds = [];
    for (const f of game.fighters) f.afloat = 0;
    game.phaseT = 0;
    game.roundWinner = winner;
    if (winner !== null) game.fighters[winner].roundsWon++;
    game.events.push({ type: 'roundEnd', winner, round: game.round });
  }

  /** Who's ahead: the one index with the most of `score`, or null if it's shared. */
  function leader(fighters, score, among) {
    let best = null;
    let bestScore = -Infinity;
    let shared = false;
    fighters.forEach((f, i) => {
      if (among && !among(f)) return;
      const v = score(f);
      if (v > bestScore) { best = i; bestScore = v; shared = false; } else if (v === bestScore) shared = true;
    });
    return shared ? null : best;
  }

  function checkRingRoundOver(game) {
    const up = game.fighters.filter(standing);
    // The last one standing takes the round (nobody, if the last ones went down together).
    if (up.length <= 1) {
      endRound(game, up.length ? game.fighters.indexOf(up[0]) : null);
      return;
    }
    if (game.timer <= 0) endRound(game, leader(game.fighters, (f) => f.hp, standing));
  }

  function checkRoundOver(game) {
    if (game.mode === 'ring') return checkRingRoundOver(game);
    const [a, b] = game.fighters;
    const aDown = a.hp <= 0;
    const bDown = b.hp <= 0;
    if (aDown || bDown) {
      endRound(game, aDown && bDown ? null : aDown ? 1 : 0);
      return;
    }
    if (game.timer <= 0) {
      endRound(game, a.hp === b.hp ? null : a.hp > b.hp ? 0 : 1);
    }
  }

  function step(game) {
    game.tick++;
    game.phaseT++;

    if (game.phase === 'matchEnd') return game;

    if (game.phase === 'countdown' && game.phaseT >= COUNTDOWN_TICKS) {
      game.phase = 'fight';
      game.phaseT = 0;
      game.events.push({ type: 'fight', round: game.round });
      game.fist = { next: nextFist(game), warn: null };
      game.bolts = [];
      game.honey = [];
      game.pies = [];
      game.clouds = [];
      game.water = null;
      game.paused = 0;
      game.usa = 0;
      game.theme = null;
      game.hotdogs = [];
    }


    if (game.phase === 'roundEnd' && game.phaseT >= ROUND_END_TICKS) {
      const stillIn = game.fighters.filter((f) => !f.left).length;
      if (game.fighters.some((f) => f.roundsWon >= ROUNDS_TO_WIN) || game.round >= MAX_ROUNDS || stillIn < 2) {
        game.phase = 'matchEnd';
        game.phaseT = 0;
        game.winner = leader(game.fighters, (f) => f.roundsWon);
        game.events.push({ type: 'matchEnd', winner: game.winner });
        return game;
      }
      game.round++;
      game.timer = ROUND_TICKS;
      game.phase = 'countdown';
      game.phaseT = 0;
      game.roundWinner = null;
      resetFightersForRound(game);
      return game;
    }

    game.fighters.forEach((_, i) => updateFighterState(game, i));
    if (game.mode === 'ring') {
      faceTargets(game);
      applyRingPhysics(game);
    } else {
      applyPhysics(game);
    }

    if (game.phase === 'fight') {
      if (game.mode === 'ring') resolveRingHits(game);
      else resolveHits(game);
      if (game.fists) updateFist(game);
      updateBolts(game);
      updateHoney(game);
      updatePies(game);
      updateLove(game);
      updateClouds(game);
      updateWater(game);
      updateUsa(game);
      // Edward's secret pause: the clock stands still till it's over.
      if (game.paused > 0) {
        game.paused--;
        if (game.paused === 0) game.events.push({ type: 'unpause', attacker: game.pausedBy });
      } else if (!game.water) {
        game.timer--; // (and the flood stops it too)
      }
      checkRoundOver(game);
    }
    return game;
  }

  // ---- The giant fist --------------------------------------------------------

  function nextFist(game) {
    return FIST_MIN_TICKS + Math.floor(game.random() * (FIST_MAX_TICKS - FIST_MIN_TICKS + 1));
  }

  /**
   * Priya's freeze rays: each flies straight on until it meets someone (not
   * whoever fired it, and not anyone in the air or in a car) or fizzles out.
   * A guard facing it stops it; otherwise they're frozen solid.
   */
  /** The nearest opponent still up. */
  function nearestFoe(game, f) {
    const others = game.fighters.filter((o) => o !== f && standing(o));
    if (!others.length) return null;
    return others.reduce((a, b) => (distance(f, a) <= distance(f, b) ? a : b));
  }

  /** Backed onto the ropes with the opponent close in front (one on one). */
  function cornered(game, f) {
    if (game.mode === 'ring' || !standing(f)) return false;
    const o = opponentOf(game, f);
    if (!o || !standing(o) || !sameLevel(o, f)) return false;
    const gap = Math.abs(o.x - f.x);
    if (gap > CORNER_CLOSE) return false;
    return o.x >= f.x ? f.x - RING_LEFT <= CORNER_ZONE : RING_RIGHT - f.x <= CORNER_ZONE;
  }

  /** Blocking hits in quick succession: three, and you shove them off you. */
  function clinch(game, def, att) {
    def.blockedAt = def.blockedAt.filter((t) => game.tick - t < CLINCH_WINDOW);
    def.blockedAt.push(game.tick);
    if (def.blockedAt.length < CLINCH_BLOCKS || def.escapeCool > 0) return;
    escape(game, def, att, CLINCH_PUSH, 'clinchBreak');
  }

  /** Breaking free: they're knocked back away from you, no damage. */
  function escape(game, f, o, push, type) {
    f.blockedAt = [];
    f.escapeCool = ESCAPE_COOLDOWN;
    if (!shielded(o) && !piece(o).planted) {
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy);
      o.vx += (d ? dx / d : 1) * push;
      o.vy += (d ? dy / d : 0) * push;
    }
    if (!shielded(o)) {
      setState(o, 'hitstun');
      o.stun = ESCAPE_STUN;
    }
    game.events.push({ type, attacker: game.fighters.indexOf(f), target: game.fighters.indexOf(o) });
  }

  /** Mummy's love: anyone too close is cuddled, and she takes 10 health from them. */
  function updateLove(game) {
    const ring = game.mode === 'ring';
    game.fighters.forEach((f, index) => {
      if (!(f.love > 0) || !standing(f)) return;
      game.fighters.forEach((o, i) => {
        if (o === f || !standing(o) || shielded(o) || f.cuddled.includes(i) || o.invisible > 0) return;
        const dx = o.x - f.x;
        const dy = ring ? o.y - f.y : 0;
        const d = Math.hypot(dx, dy);
        if (d > MUMMY_RADIUS) return;
        // Pulled in close for the cuddle.
        const k = d > 0 ? MIN_SEPARATION / d : 0;
        if (k) {
          o.x = f.x + dx * k;
          if (ring) o.y = f.y + dy * k;
        }
        o.vx = 0;
        o.vy = 0;
        const before = o.hp;
        game.events.push({ type: 'cuddle', attacker: index, target: i });
        hurt(game, f, o, CUDDLE_STEAL, CUDDLE_TICKS, 0, index);
        const taken = before - o.hp;
        o.hug = CUDDLE_TICKS;
        f.cuddled.push(i);
        if (taken > 0 && standing(f)) {
          const heal = Math.min(taken, MAX_HP - f.hp);
          f.hp += heal;
          if (heal > 0) game.events.push({ type: 'cuddleHeal', target: index, heal });
        }
      });
      // Everyone still up has had their cuddle: the love is spent.
      if (f.cuddled.length && game.fighters.every((o, i) => o === f || !standing(o) || f.cuddled.includes(i))) {
        f.love = 0;
        game.events.push({ type: 'loveSpent', target: index });
      }
    });
  }

  /** Louise dancing: whoever she's pulling slides in towards her. */
  function pullIn(game, f) {
    const o = f.pulling !== null && f.pulling !== undefined ? game.fighters[f.pulling] : null;
    if (!o || !standing(o) || shielded(o)) return;
    const dx = f.x - o.x;
    const dy = game.mode === 'ring' ? f.y - o.y : 0;
    const d = Math.hypot(dx, dy) || 1;
    const step = Math.min(DANCE_PULL_SPEED, d - DANCE_PULL_TO);
    if (step <= 0) return;
    o.x += (dx / d) * step;
    o.y += (dy / d) * step;
  }

  /** The fart: a cloud from behind you, drifting at whoever you're fighting. */
  function launchCloud(game, f) {
    const o = foeOf(game, f);
    let dir = game.mode === 'ring' ? { x: Math.cos(f.angle), y: Math.sin(f.angle) } : { x: f.facing, y: 0 };
    if (o) {
      const dx = o.x - f.x;
      const dy = game.mode === 'ring' ? o.y - f.y : 0;
      const d = Math.hypot(dx, dy) || 1;
      dir = { x: dx / d, y: dy / d };
    }
    game.clouds.push({ owner: game.fighters.indexOf(f), x: f.x, y: f.y, z: f.z, dx: dir.x, dy: dir.y, dist: 0 });
  }

  /** Fart clouds drift on; the first fighter they reach (not in the air) is poisoned. */
  function updateClouds(game) {
    const ring = game.mode === 'ring';
    game.clouds = game.clouds.filter((c) => {
      c.x += c.dx * CLOUD_SPEED;
      c.y += c.dy * CLOUD_SPEED;
      c.dist += CLOUD_SPEED;
      const i = game.fighters.findIndex((o, j) => j !== c.owner && standing(o) && !shielded(o) && !airborne(o)
        && Math.hypot(o.x - c.x, ring ? o.y - c.y : 0) <= CLOUD_HIT_RADIUS && sameLevel(o, c));
      if (i < 0) {
        if (c.dist < CLOUD_RANGE) return true;
        game.events.push({ type: 'cloudGone', x: c.x, y: c.y });
        return false;
      }
      const o = game.fighters[i];
      const already = o.poison;
      if (!already) {
        o.poison = true;
        o.poisonT = POISON_EVERY;
      }
      game.events.push({ type: 'gassed', attacker: c.owner, target: i, already });
      return false;
    });
  }

  /** The flood: everyone without the boat has to keep swimming, till the water goes. */
  function updateWater(game) {
    const w = game.water;
    if (!w) return;
    w.age++;
    game.fighters.forEach((f, i) => {
      if (i === w.boat || !standing(f)) return;
      if (f.invincible > 0) return; // can't sink
      if (--f.afloat > 0) return;
      f.hp = 0;
      setState(f, 'ko');
      game.events.push({ type: 'sank', target: i });
      game.events.push({ type: 'ko', target: i });
    });
    if (w.t !== null && --w.t <= 0) {
      game.water = null;
      for (const f of game.fighters) f.afloat = 0;
      game.events.push({ type: 'waterEnd' });
    }
  }

  /** Paul's lullaby: two seconds of it, and everyone else is asleep. */
  function playPiano(game, f) {
    if (++f.piano < PIANO_TICKS) return;
    f.piano = 0;
    const index = game.fighters.indexOf(f);
    const targets = [];
    game.fighters.forEach((o, i) => {
      if (o === f || !standing(o) || shielded(o)) return;
      o.asleep = true;
      if (o.state !== 'hitstun') setState(o, 'idle');
      o.vx = 0;
      o.vy = 0;
      forgetTyping(o);
      o.charge = null;
      if (o.shree) o.shree = null;
      if (o.clown) o.clown = null;
      if (o.piano) o.piano = 0;
      targets.push(i);
    });
    game.events.push({ type: 'lullaby', attacker: index, targets });
  }

  /** Briony's act: juggle, then a pie on each ball, and at their head they go. */
  function juggle(game, f) {
    const c = f.clown;
    c.t++;
    const index = game.fighters.indexOf(f);
    if (c.thrown < PIES && c.t >= JUGGLE_TICKS + c.thrown * PIE_EVERY) {
      c.thrown++;
      const o = nearestFoe(game, f);
      if (o) {
        const dx = o.x - f.x;
        const dy = game.mode === 'ring' ? o.y - f.y : 0;
        const d = Math.hypot(dx, dy) || 1;
        const flavour = PIE_FLAVOURS[Math.min(PIE_FLAVOURS.length - 1, Math.floor(game.random() * PIE_FLAVOURS.length))];
        // Thrown at where they are now: it flies straight.
        game.pies.push({ owner: index, x: f.x, y: f.y, z: f.z, dx: dx / d, dy: dy / d, dist: 0, flavour });
        if (game.mode === 'ring') f.angle = Math.atan2(dy, dx);
        else f.facing = dx >= 0 ? 1 : -1;
        game.events.push({ type: 'pieThrow', attacker: index, target: game.fighters.indexOf(o), flavour });
      }
    }
    if (c.t >= CLOWN_TICKS) {
      f.clown = null;
      game.events.push({ type: 'clownBow', attacker: index });
    }
  }

  /** Briony's pies: straight at the head, unless a guard up there gets in the way. */
  function updatePies(game) {
    const ring = game.mode === 'ring';
    game.pies = game.pies.filter((p) => {
      p.x += p.dx * PIE_SPEED;
      p.y += p.dy * PIE_SPEED;
      p.dist += PIE_SPEED;
      const i = game.fighters.findIndex((o, j) => j !== p.owner && standing(o) && !shielded(o)
        && Math.hypot(o.x - p.x, ring ? o.y - p.y : 0) <= PIE_HIT_RADIUS && sameLevel(o, p));
      if (i < 0) {
        const out = ring ? p.x < RING_MIN - 60 || p.x > RING_MAX + 60 || p.y < RING_MIN - 60 || p.y > RING_MAX + 60
          : p.x < RING_LEFT - 60 || p.x > RING_RIGHT + 60;
        if (p.dist < PIE_RANGE && !out) return true;
        game.events.push({ type: 'pieMiss', x: p.x, y: p.y, flavour: p.flavour });
        return false;
      }
      const o = game.fighters[i];
      const guarding = (o.state === 'block' || o.state === 'blockstun') && o.aim === 'head';
      const faced = ring ? angleDiff(o.angle, Math.atan2(-p.dy, -p.dx)) <= GUARD_ARC : o.facing === -Math.sign(p.dx || 1);
      if (guarding && faced) {
        game.events.push({ type: 'pieBlocked', attacker: p.owner, target: i, flavour: p.flavour });
        return false;
      }
      o.pieFace = PIE_FACE_TICKS;
      o.pieFlavour = p.flavour;
      game.events.push({ type: 'pieHit', attacker: p.owner, target: i, flavour: p.flavour });
      const owner = game.fighters[p.owner];
      const pseudo = { x: p.x - p.dx * 40, y: p.y - p.dy * 40, stats: owner ? owner.stats : { landed: 0, damage: 0 } };
      hurt(game, pseudo, o, PIE_DAMAGE, PIE_STUN, PIE_KNOCKBACK, p.owner);
      return false;
    });
  }

  /** Bear's honey: flies until it splats on someone, or runs out of throw. */
  function updateHoney(game) {
    const ring = game.mode === 'ring';
    game.honey = game.honey.filter((h) => {
      h.x += h.dx * HONEY_SPEED;
      h.y += h.dy * HONEY_SPEED;
      h.dist += HONEY_SPEED;
      // Anyone up in the air (a jump, a flip) goes over it.
      const i = game.fighters.findIndex((o, j) => j !== h.owner && standing(o) && !shielded(o) && !airborne(o)
        && Math.hypot(o.x - h.x, ring ? o.y - h.y : 0) <= HONEY_HIT_RADIUS && sameLevel(o, h));
      if (i < 0) {
        if (h.dist < HONEY_RANGE) return true;
        game.events.push({ type: 'honeyMiss', x: h.x, y: h.y });
        return false;
      }
      game.fighters[i].sticky = STICKY_TICKS;
      game.events.push({ type: 'honeyHit', attacker: h.owner, target: i });
      return false;
    });
  }

  function updateBolts(game) {
    const ring = game.mode === 'ring';
    game.bolts = game.bolts.filter((b) => {
      b.x += b.dx * RAY_SPEED;
      b.y += b.dy * RAY_SPEED;
      b.dist += RAY_SPEED;
      const i = game.fighters.findIndex((o, j) => j !== b.owner && standing(o) && !shielded(o)
        && Math.hypot(o.x - b.x, ring ? o.y - b.y : 0) <= RAY_HIT_RADIUS && sameLevel(o, b));
      if (i < 0) {
        const out = ring ? b.x < RING_MIN - 60 || b.x > RING_MAX + 60 || b.y < RING_MIN - 60 || b.y > RING_MAX + 60
          : b.x < RING_LEFT - 60 || b.x > RING_RIGHT + 60;
        if (b.dist < RAY_RANGE && !out) return true;
        game.events.push({ type: 'rayFizzle', x: b.x, y: b.y });
        return false;
      }
      const o = game.fighters[i];
      const guarding = o.state === 'block' || o.state === 'blockstun';
      // Facing it: one on one they always face the other way; in the ring the guard covers the front.
      const faced = ring ? angleDiff(o.angle, Math.atan2(-b.dy, -b.dx)) <= GUARD_ARC : o.facing === -Math.sign(b.dx || 1);
      if (guarding && faced) {
        game.events.push({ type: 'rayBlocked', attacker: b.owner, target: i });
        return false;
      }
      o.frozen = RAY_FREEZE_TICKS;
      if (o.state !== 'hitstun') setState(o, 'idle');
      o.vx = 0;
      o.vy = 0;
      knocked(game, o);
      game.events.push({ type: 'rayFreeze', attacker: b.owner, target: i });
      return false;
    });
  }

  /**
   * Spreadbury: the USA theme counts down, and the hotdogs drop on cue. One
   * that reaches the floor with a fighter close enough is caught (by the
   * nearest), for half their health back; otherwise it splats.
   */
  function updateUsa(game) {
    if (game.usa > 0 && --game.usa === 0) game.theme = null;
    if (!game.hotdogs.length) return;
    game.usaT++;
    const ring = game.mode === 'ring';
    game.hotdogs = game.hotdogs.filter((h) => {
      if (h.t < 0) {
        if (game.usaT >= h.at) {
          h.t = 0;
          game.events.push({ type: 'hotdogDrop', x: h.x, y: h.y, kind: h.kind });
        }
        return true;
      }
      const k = ++h.t / HOTDOG_FALL_TICKS;
      // Caught on the way down: whoever is under it and can reach it (the
      // nearest, if there's more than one).
      let best = null;
      let bestD = HOTDOG_CATCH_RADIUS;
      game.fighters.forEach((f, i) => {
        if (!standing(f)) return;
        if (k < (airborne(f) ? HOTDOG_JUMP_REACH_AT : HOTDOG_REACH_AT)) return;
        const d = Math.hypot(f.x - h.x, ring ? f.y - h.y : 0);
        if (d <= bestD) { best = i; bestD = d; }
      });
      if (best === null) {
        if (k < 1) return true;
        game.events.push({ type: 'hotdogSplat', x: h.x, y: h.y, kind: h.kind });
        return false;
      }
      const f = game.fighters[best];
      const before = f.hp;
      f.hp = Math.min(MAX_HP, f.hp + HOTDOG_HEAL);
      game.events.push({ type: 'hotdogCaught', target: best, heal: f.hp - before, x: h.x, y: h.y, kind: h.kind });
      return false;
    });
  }

  /** Counts down to the next shadow, then the slam a second after it. */
  function updateFist(game) {
    const fist = game.fist;
    if (!fist.warn) {
      if (fist.next-- > 0) return;
      const up = game.fighters.filter(standing);
      if (!up.length) return;
      // Anyone can be picked, but Kyle is more likely to be.
      const weight = (f) => (f.kyle ? FIST_KYLE_ODDS : 1);
      let pick = game.random() * up.reduce((sum, f) => sum + weight(f), 0);
      let target = up[up.length - 1];
      for (const f of up) {
        pick -= weight(f);
        if (pick < 0) { target = f; break; }
      }
      // It comes down where they were when the shadow appeared: move and it misses.
      fist.warn = { x: target.x, y: target.y, t: 0, target: game.fighters.indexOf(target) };
      game.events.push({ type: 'fistWarn', x: fist.warn.x, y: fist.warn.y, target: fist.warn.target });
      return;
    }
    if (++fist.warn.t < FIST_WARN_TICKS) return;
    const { x, y } = fist.warn;
    const ring = game.mode === 'ring';
    const hit = [];
    game.fighters.forEach((f, i) => {
      if (!standing(f) || shielded(f)) return; // flipped clean over it (or drove out from under it)
      const dx = f.x - x;
      const dy = ring ? f.y - y : 0;
      const d = Math.hypot(dx, dy);
      if (d > FIST_RADIUS) return;
      hit.push(i);
      f.hp = Math.max(0, f.hp - (game.paused > 0 ? 0 : Math.round(FIST_DAMAGE * (piece(f).taken ?? 1))));
      // Knocked out from under it (any way at all if it landed right on them).
      const ax = d > 1 ? dx / d : i % 2 ? 1 : -1;
      const ay = d > 1 ? dy / d : 0;
      f.vx += ax * FIST_KNOCKBACK;
      if (ring) f.vy += ay * FIST_KNOCKBACK;
      setState(f, 'hitstun');
      f.stun = FIST_HITSTUN;
      knocked(game, f);
      f.hitHeight = 'head';
    });
    game.events.push({ type: 'fist', x, y, hits: hit, damage: game.paused > 0 ? 0 : FIST_DAMAGE });
    for (const i of hit) {
      if (game.fighters[i].hp <= 0) {
        setState(game.fighters[i], 'ko');
        game.events.push({ type: 'ko', target: i });
      }
    }
    game.fist = { next: nextFist(game), warn: null };
  }

  /**
   * A fighter whose player left: down for the rest of the match. In the ring
   * the others fight on; one on one, the match is over.
   */
  function removeFighter(game, index) {
    const f = game.fighters[index];
    if (!f || f.left) return;
    f.left = true;
    f.hp = 0;
    setState(f, 'ko');
    game.events.push({ type: 'left', target: index });
  }

  /** Luna (any capitals) gets the helping hand. */
  function isKyle(name) {
    return String(name || '').trim().toLowerCase() === 'kyle';
  }

  function isLuna(name) {
    return String(name || '').trim().toLowerCase() === 'luna';
  }

  // Compact view sent over the wire each broadcast.
  function snapshot(game) {
    const ring = game.mode === 'ring';
    return {
      mode: game.mode,
      phase: game.phase,
      phaseT: game.phaseT,
      round: game.round,
      timer: game.timer,
      roundWinner: game.roundWinner,
      winner: game.winner,
      tick: game.tick,
      ...(game.fist.warn ? { fist: { x: game.fist.warn.x, y: Math.round(game.fist.warn.y), t: game.fist.warn.t } } : {}),
      ...(game.usa > 0 ? { usa: game.usa, theme: game.theme } : {}),
      ...(game.hotdogs.some((h) => h.t >= 0) ? { hotdogs: game.hotdogs.filter((h) => h.t >= 0).map((h) => ({ x: Math.round(h.x), y: Math.round(h.y), t: h.t, kind: h.kind })) } : {}),
      ...(game.water ? { water: { t: game.water.t, age: game.water.age, boat: game.water.boat } } : {}),
      ...(game.clouds.length ? { clouds: game.clouds.map((c) => ({ x: Math.round(c.x), y: Math.round(c.y), dx: c.dx, dy: c.dy, owner: c.owner })) } : {}),
      ...(game.pies.length ? { pies: game.pies.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), dx: p.dx, dy: p.dy, owner: p.owner, flavour: p.flavour })) } : {}),
      ...(game.honey.length ? { honey: game.honey.map((h) => ({ x: Math.round(h.x), y: Math.round(h.y), dx: h.dx, dy: h.dy, owner: h.owner })) } : {}),
      ...(game.bolts.length ? { bolts: game.bolts.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), dx: b.dx, dy: b.dy, owner: b.owner })) } : {}),
      fighters: game.fighters.map((f) => ({
        name: f.name,
        ...(f.luna ? { luna: true } : {}),
        ...(spelling(f) ? { spelling: true } : {}),
        ...(cornered(game, f) ? { cornered: true } : {}),
        ...(f.typing ? { typing: f.typing } : {}),
        ...(f.giant > 0 ? { giant: f.giant } : {}),
        ...(f.invisible > 0 ? { invisible: f.invisible } : {}),
        ...(f.frozen > 0 ? { frozen: f.frozen } : {}),
        ...(f.fast > 0 ? { fast: f.fast } : {}),
        ...(f.turbo > 0 ? { turbo: f.turbo } : {}),
        ...(f.charge && f.charge.kind !== 'rugby' ? { charge: true } : {}),
        ...((f.charge && f.charge.kind === 'rugby') || f.rugby > 0 ? { rugby: true } : {}),
        ...(f.shoes > 0 ? { shoes: f.shoes } : {}),
        ...(f.love > 0 ? { love: f.love } : {}),
        ...(f.hug > 0 ? { hug: f.hug } : {}),
        ...(f.state === 'attack' && f.move === 'dance' && f.pulling !== null && f.pulling !== undefined ? { pulling: f.pulling } : {}),
        ...(f.poison ? { poison: true } : {}),
        ...(f.afloat > 0 ? { afloat: f.afloat } : {}),
        ...(f.slip > 0 ? { slip: f.slip } : {}),
        ...(f.tiny > 0 ? { tiny: f.tiny } : {}),
        ...(f.spiky > 0 ? { spiky: f.spiky } : {}),
        ...(f.sticky > 0 ? { sticky: f.sticky } : {}),
        ...(f.moustache ? { moustache: true } : {}),
        ...(f.invincible > 0 ? { invincible: f.invincible } : {}),
        ...(f.piano ? { piano: f.piano } : {}),
        ...(f.asleep ? { asleep: true } : {}),
        ...(f.clown ? { clown: { t: f.clown.t, thrown: f.clown.thrown } } : {}),
        ...(f.pieFace > 0 ? { pieFace: f.pieFace, pieFlavour: f.pieFlavour } : {}),
        ...(f.dragon > 0 ? { dragon: f.dragon } : {}),
        ...(f.burn > 0 ? { burn: f.burn } : {}),
        ...(f.nap > 0 ? { nap: f.nap } : {}),
        ...(f.vampire > 0 ? { vampire: f.vampire } : {}),
        ...(f.lion > 0 ? { lion: f.lion } : {}),
        ...(f.sword > 0 ? { sword: f.sword } : {}),
        ...(f.chess > 0 ? { chess: f.chess, piece: f.piece } : {}),
        ...(f.shree ? { shree: { x: Math.round(f.shree.x), y: Math.round(f.shree.y), drop: f.shree.drop } } : {}),
        ...(f.car ? { car: { dx: Math.round(f.car.dx * 1000) / 1000, dy: Math.round(f.car.dy * 1000) / 1000, rev: f.car.t <= CAR_REV_TICKS } } : {}),
        x: Math.round(f.x * 10) / 10,
        ...(game.platforms.length ? { z: Math.round(f.z) } : {}),
        ...(ring ? { y: Math.round(f.y * 10) / 10, angle: Math.round(f.angle * 1000) / 1000, left: f.left } : {}),
        facing: f.facing,
        hp: f.hp,
        stamina: Math.round(f.stamina),
        state: f.state,
        move: f.move,
        aim: f.aim,
        hitHeight: f.hitHeight,
        t: f.t,
        roundsWon: f.roundsWon,
        stats: f.stats,
      })),
    };
  }

  const api = {
    TICK_RATE, POWER_TICKS, RING_LEFT, RING_RIGHT, MIN_SEPARATION, MAX_HP, MAX_STAMINA,
    ROUND_TICKS, COUNTDOWN_TICKS, ROUND_END_TICKS, ROUNDS_TO_WIN, MAX_ROUNDS,
    MOVES, AIMS, ACTIONS, GUARD_BREAK_TICKS,
    MAX_FIGHTERS, RING_MIN, RING_MAX, HIT_ARC, GUARD_ARC, LUNA_SPEED, LUNA_REACH,
    FIST_MIN_TICKS, FIST_MAX_TICKS, FIST_WARN_TICKS, FIST_DAMAGE, FIST_RADIUS,
    PLATFORMS, STAGE_MIN, STAGE_MAX, GRAVITY, JUMP_V, JUMP_PEAK, HIT_Z, supportAt,
    createGame, step, setHeld, pressAction, snapshot, gist, movePhase, removeFighter, isLuna,
    cheat, typeKey, airborne, untouchable, FLIP_CODE, CODES,
    DANCE_PULL_TO, CLOUD_SPEED, CLOUD_HIT_RADIUS, POISON_DAMAGE, POISON_EVERY, WATER_TICKS, WATER_START_TICKS, SWIM_TICKS, TELEPORT_GAP, GRANDPA_TICKS, GRANDPA_SPEED, CHARGE_SPEED, CHARGE_MAX_TICKS, CHARGE_KICK_AT, DADDY_TICKS, DADDY_SPEED, RUGBY_SMASH_AT, RUGBY_REACH, RUGBY_DAMAGE, DRAGON_TICKS, FIRE_COOL, BURN_TICKS, BURN_DAMAGE, MOUSTACHE_KO, MOUSTACHE_NAP, NAP_TICKS, JUGGLE_TICKS, PIES, PIE_EVERY, CLOWN_TICKS, PIE_SPEED, PIE_DAMAGE, PIE_FACE_TICKS, PIE_FLAVOURS, SUPER_ROUNDS, PIANO_TICKS, HONEY_SPEED, HONEY_RANGE, STICKY_TICKS, STICKY_SPEED, MUMMY_TICKS, MUMMY_RADIUS, CUDDLE_STEAL, CUDDLE_TICKS, CORNER_ZONE, CORNER_CLOSE, CLINCH_BLOCKS, CLINCH_WINDOW, ESCAPE_COOLDOWN, LEAPFROG_LAND, SWORD_TICKS, SWORD_DAMAGE, SWORD_REACH, CHESS_TICKS, CHESS, PIECES, PAWN_PROMOTES, VAMPIRE_TICKS, VAMPIRE_DAMAGE, LION_TICKS, LION_DAMAGE, USA_TICKS, HOTDOG_FIRST, HOTDOG_LAST, HOTDOG_FALL_TICKS, HOTDOG_CATCH_RADIUS, HOTDOG_HEAL, HOTDOG_REACH_AT, HOTDOG_JUMP_REACH_AT, PAUSE_TICKS, SPIKY_TICKS, SPIKY_KEEP, RAY_SPEED, RAY_FREEZE_TICKS, SHREE_TICKS, SHREE_DROP_TICKS, SHAAN_TICKS, SHAAN_DAMAGE, CAR_DAMAGE, CAR_SPEED, CAR_REV_TICKS, JUMP_CROUCH, FIST_HITSTUN, SURPRISES, BANANA_TICKS, ZAP_DAMAGE, BANANA_DAMAGE, FREEZE_TICKS, ZOOM_TICKS, SNACK_HEAL, JEMINI_TICKS, JEMINI_DAMAGE, KYLE_TICKS, KYLE_STUCK_DAMAGE, LUNA_SPELL_GAP, FLIP_CROUCH, FLIP_MAX_TRAVEL, FIST_KYLE_ODDS,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxerGame = api;
})(typeof self !== 'undefined' ? self : this);
