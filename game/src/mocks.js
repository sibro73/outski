// ---------- MOCK leaderboard entries ----------
// Made-up riders with game names so the board lives: a new roster every day (endless: every week), the same for
// everyone (seeded). They arrive spread over the day and keep improving for a while after they arrive, so the board
// fills up and gets faster towards the evening. The best final daily time is 8% under a clean run along the day's
// speed limits (no crash, no boost), and the top is packed close together: becoming the fastest takes tricks and boosts.
// Every real result removes the first mock it beats, so real riders overwrite them. The server only stores real runs.
// No DOM and no three.js here: the video pipeline imports this module in Node to rebuild a finished day's board.
import { clamp, rngFor } from './util.js';
import { FIN, baseSpeedAt, makeWorld, setWorld, slopeSpeed, world } from './world.js';
import RULES from '../../rules.json';

// the daily map of a day (YYYY-MM-DD) comes from the date and rules.json dailySeed
const dailySeed = day => RULES.dailySeed.replace('{date}', day);
const MOCK_N = { daily: 100, endless: 50 };
const _mockRoster = {};
function cleanRunTime(day) { // seconds for a day's daily course at the speed limit all the way (start at 12 m/s like a real run)
  const keep = world; setWorld(makeWorld(dailySeed(day), true));
  let v = 12, d = 0, t = 0; const dt = 1 / 30;
  while (d < FIN && t < 300) { const vm = baseSpeedAt(d) * slopeSpeed(d) * world.theme.speed; v = clamp(v + clamp((vm - v) * 0.6, -3, 3.5) * dt, 2, vm); d += v * dt; t += dt; }
  setWorld(keep); return t;
}
// names: wild made-up gamer tags that do not have to make sense: Swiss food and places, household things, creatures,
// weather, sounds and gibberish, dressed up the way players write their tags. mockName returns the tag plus the words
// and the pattern it used, so the roster can keep every word to once a day and every pattern to a few names.
const WILD_A = ['Turbo', 'Mega', 'Ultra', 'Quantum', 'Cosmic', 'Nuclear', 'Hyper', 'Mystic', 'Spicy', 'Cursed', 'Holy', 'Epic', 'Chaotic', 'Glitchy',
  'Sneaky', 'Salty', 'Crispy', 'Soggy', 'Angry', 'Sleepy', 'Galactic', 'Radioactive', 'Wobbly', 'Illegal', 'Forbidden', 'Legendary', 'Funky',
  'Dizzy', 'Supreme', 'Haunted', 'Electric', 'Fluffy', 'Grumpy', 'Royal', 'Ancient', 'Atomic', 'Sus', 'Feral', 'Bionic', 'Wild', 'Frozen',
  'Molten', 'Shiny', 'Rusty', 'Sticky', 'Bouncy', 'Lazy', 'Mighty', 'Tiny', 'Giant', 'Invisible', 'Lucky', 'Stinky', 'Silent', 'Loud', 'Neon',
  'Pixel', 'Retro', 'Polar', 'Toxic', 'Velvet', 'Rogue', 'Savage', 'Crunchy', 'Smooth', 'Wonky', 'Zesty', 'Golden', 'Hairy'];
const WILD_N = ['Toast', 'Raclette', 'Fondue', 'Schnitzel', 'Bratwurst', 'Rösti', 'Kartoffel', 'Spaghetti', 'Nugget', 'Pancake', 'Burrito',
  'Pickle', 'Muffin', 'Waffle', 'Noodle', 'Kebab', 'Gipfeli', 'Pretzel', 'Käse', 'Toblerone', 'Ovomaltine', 'Banana', 'Avocado', 'Donut', 'Lasagne',
  'Llama', 'Yeti', 'Goblin', 'Wizard', 'Pirate', 'Ninja', 'Grandma', 'Opa', 'Toaster', 'Fridge', 'Microwave', 'Kettle', 'Sock', 'Spoon', 'Shovel',
  'Gondola', 'Snowcat', 'Pinguin', 'Murmeli', 'Steinbock', 'Gnome', 'Duck', 'Taxi', 'Unicorn', 'Dragon', 'Kraken', 'Cactus', 'Doge', 'Moon',
  'Vortex', 'Älpler', 'Kuhglocke', 'Jodel', 'Zopf', 'Bircher', 'Cervelat', 'Biber', 'Tractor', 'Potato', 'Matterhorn', 'Zermatt', 'Davos',
  'Grindelwald', 'Eiger', 'Pilatus', 'Säntis', 'Rigi', 'Gotthard', 'Helmet', 'Goggles', 'Skistock', 'Snowboard', 'Sled', 'Tbar', 'Sessellift',
  'Blizzard', 'Föhn', 'Hagel', 'Thunder', 'Nebel', 'Lawine', 'Glacier', 'Iceberg', 'Snowflake', 'Igloo', 'Mammut', 'Walrus', 'Narwhal', 'Hamster',
  'Capybara', 'Axolotl', 'Raccoon', 'Possum', 'Goose', 'Seagull', 'Rubberduck', 'Teapot', 'Lampshade', 'Doorknob', 'Sandwich', 'Croissant',
  'Meringue', 'Tirggel', 'Basler', 'Rivella', 'Aromat', 'Landjäger', 'Bünzli', 'Chuchichäschtli', 'Wurst', 'Brezel', 'Kaktus', 'Robot', 'Cyborg'];
const WILD_SND = ['Bonk', 'Yeet', 'Boing', 'Zoink', 'Kaboom', 'Splat', 'Woosh', 'Pew', 'Bruh', 'Yodel', 'Brrr', 'Skrrt', 'Blep', 'Honk', 'Vroom'];
const WILD_END = ['Lord', 'King', 'Queen', 'God', 'Master', 'Boss', 'XD', 'OP', 'HD', 'GG', '9000', '3000', '2k', '_CH', 'Pro', 'TV', 'Max', 'Prime', 'Deluxe', 'Ultra'];
const WILD_DOOM = ['Doom', 'Chaos', 'Destiny', 'Rage', 'Despair', 'Glory', 'Pain', 'Thunder', 'Shame', 'Wisdom', 'Justice', 'Darkness', 'Vibes'];
const WILD_PRE = ['Captain', 'Lord', 'Sir', 'Dr', 'Mr', 'Big', 'Lil', 'NoScope', 'Agent', 'Professor', 'Baron', 'Mister', 'Count', 'Madame', 'Chef', 'Uncle', 'Saint', 'General'];
const WILD_SYL = ['zor', 'blix', 'qua', 'fle', 'mok', 'tru', 'vex', 'zap', 'gnu', 'plo', 'kra', 'wum', 'dex', 'yo', 'ziz', 'bop', 'lu', 'grø', 'snu', 'ix',
  'fjo', 'büx', 'quo', 'jam', 'rek', 'tsch', 'pf', 'oink', 'mü', 'zz', 'ka', 'vu', 'shn', 'el', 'drö'];
function mockName(r) {
  const pick = a => a[Math.floor(r() * a.length)], cap = w => w[0].toUpperCase() + w.slice(1), low = w => w.toLowerCase();
  const A = pick(WILD_A), N = pick(WILD_N), N2 = pick(WILD_N.filter(w => w !== N)), S = pick(WILD_SND), num = Math.floor(r() * 999) + 1;
  const leet = w => w.replace(/[aeiost]/gi, c => r() < 0.55 ? { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7' }[c.toLowerCase()] : c);
  const spongy = w => [...w].map((c, k) => k % 2 ? c.toUpperCase() : c.toLowerCase()).join('');
  const gib = () => { let w = ''; for (let k = 0, n = 2 + Math.floor(r() * 2); k < n; k++) w += pick(WILD_SYL); return cap(w); };
  const P = [
    () => [A + N, [A, N]], () => [N + N2, [N, N2]], () => [`xX_${N}_Xx`, [N]], () => [`${N}Of${pick(WILD_DOOM)}`, [N]],
    () => [gib() + num, []], () => [gib(), []], () => [`${pick(WILD_PRE)}${N}`, [N]], () => [`${N}zilla`, [N]], () => [`${N}inator`, [N]],
    () => [`${N}_${pick(WILD_END)}`, [N]], () => [leet(A + N), [A, N]], () => [`${low(A)}.${low(N)}.${num % 100}`, [A, N]], () => [spongy(N + N2), [N, N2]],
    () => [`${N}li${num % 100}`, [N]], () => [(A + N).toUpperCase(), [A, N]], () => [`${gib()}${N}`, [N]], () => [`${low(N)}_${low(gib())}`, [N]],
    () => [`not_a_${low(N)}`, [N]], () => [`${N}.exe`, [N]], () => [`iam${N}`, [N]], () => [`the_real_${low(N)}`, [N]], () => [`${N}_on_ice`, [N]],
    () => [`GG_${N}`, [N]], () => [`${N}vs${N2}`, [N, N2]], () => [`${S}${N}`, [S, N]], () => [`${low(S)}${low(S)}${num % 100}`, [S]],
    () => [`${A}${S}`, [A, S]], () => [`${N}${1990 + num % 30}`, [N]], () => [`${low(N)}_was_here`, [N]], () => [`${N}Mit${N2}`, [N, N2]],
  ];
  const pat = Math.floor(r() * P.length), [name, words] = P[pat]();
  return { name, words, pat };
}
// the roster of a day (key YYYY-MM-DD) or ISO week (key YYYY-Www): name, final result, arrival (0..1 of the day / week)
// and how long they keep improving
function mockRoster(m, key) {
  if (_mockRoster[m] && _mockRoster[m].key === key) return _mockRoster[m].list;
  const r = rngFor(`mock:${m}:${key}`), n = MOCK_N[m], used = new Set(), usedWords = new Set(), patCount = [], list = [], ref = m === 'daily' ? cleanRunTime(key) : 0;
  for (let k = 0; k < n; k++) {
    // every word at most once and every pattern at most 3 times per roster, so no two names look alike
    let name, tries = 0;
    for (;;) {
      const g = mockName(r), strict = ++tries < 400;
      if (g.name.length > 16 || g.name.length < 5 || used.has(g.name.toLowerCase())) continue;
      if (strict && (g.words.some(w => usedWords.has(w)) || (patCount[g.pat] || 0) >= 3)) continue;
      name = g.name; g.words.forEach(w => usedWords.add(w)); patCount[g.pat] = (patCount[g.pat] || 0) + 1; break;
    }
    used.add(name.toLowerCase());
    const q = k / (n - 1), jit = r();
    const final = m === 'daily' ? (ref * (0.92 + 0.24 * Math.pow(q, 2.2)) + jit * 0.2) * 1000 : 26000 * Math.pow(1 - q, 1.3) + 3000 + jit * 600;
    const arrive = k % 12 === 5 ? r() * 0.04 : r(); // a few early birds: the board is never empty after midnight
    list.push({ name, final, arrive, grow: 0.15 + r() * 0.3 });
  }
  _mockRoster[m] = { key, list };
  return list;
}
// MOCK DATA: how many people rode the daily of a day (key YYYY-MM-DD) once share f of it has passed. A seeded total for
// the day between 1'000 and 10'000, different every day (more often the lower ones), a bit more on weekends; through
// the day it grows from a tenth of it. The daily board shows that many riders (at most 100).
function dailyRiders(key, f) {
  const u = rngFor('riders2:' + key)(), wd = new Date(key + 'T12:00:00Z').getUTCDay();
  const peak = Math.min(10000, 1000 * Math.pow(10, u) * (wd === 0 || wd === 6 ? 1.2 : 1)), start = peak * 0.1;
  return Math.round(start + (peak - start) * clamp(f, 0, 1));
}
// the mocks on the board when share f (0..1) of the day / week has passed; f = 1: the final board. Daily: as many as
// rode so far (dailyRiders, at most 100), the earliest arrivals first
function mockRows(m, key, f) {
  const rows = [];
  const roster = mockRoster(m, key), daily = m === 'daily';
  const here = daily ? new Set(roster.slice().sort((a, b) => a.arrive - b.arrive).slice(0, Math.min(roster.length, dailyRiders(key, f)))) : null;
  for (const x of roster) {
    if (daily ? !here.has(x) : x.arrive > f) continue; // not here yet
    const left = clamp(1 - (f - x.arrive) / x.grow, 0, 1); // still improving: right after arriving they are 6% / 40% off
    rows.push({ name: x.name, mock: true, me: false, value: Math.round(m === 'daily' ? x.final * (1 + 0.06 * left) : x.final * (1 - 0.4 * left)) });
  }
  return rows.sort(m === 'daily' ? (a, b) => a.value - b.value : (a, b) => b.value - a.value);
}
// real results [{name, value, …}] plus the mocks they did not overwrite, best first, top `limit` (100)
function withMocks(m, real, mocksNow, limit = 100) {
  const beats = m === 'daily' ? (a, b) => a < b : (a, b) => a > b, names = new Set(real.map(r => r.name.toLowerCase()));
  const mocks = mocksNow.filter(x => !names.has(x.name.toLowerCase())); // never twice the same name
  for (const r of real) { const k = mocks.findIndex(x => beats(r.value, x.value)); if (k >= 0) mocks.splice(k, 1); } // overwritten
  return [...real, ...mocks].sort(m === 'daily' ? (a, b) => a.value - b.value : (a, b) => b.value - a.value).slice(0, limit);
}

export { MOCK_N, dailyRiders, cleanRunTime, dailySeed, mockName, mockRoster, mockRows, withMocks };
