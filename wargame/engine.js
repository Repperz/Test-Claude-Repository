/* Carpathian standoff: rules engine. No DOM here, so it runs in the browser and in Node.
   All ratings are invented game values: ranges in hexes, hit ratings out of 10. */
const W = 22, H = 14, N = W * H;
const ROAD = [7, 7, 6, 5, 5, 6, 6, 7, 7, 7, 6, 6, 6, 7, 8, 8, 7, 7, 6, 6, 7, 7];
const VILLAGES = [[3, 6], [6, 5], [13, 6], [17, 8]];
const PHASES = ['Dawn', 'Day', 'Dusk', 'Night'];

const TERRAIN = (() => {
  const t = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const d = Math.abs(r - ROAD[c]), h = ((c * 73 + r * 151 + c * r * 17) % 100) / 100, pass = c >= 8 && c <= 11;
    t.push(d === 0 ? 'road'
      : VILLAGES.some(v => v[0] === c && v[1] === r) ? 'village'
      : d === 1 ? (h < .3 ? 'forest' : 'open')
      : pass ? (h < .3 ? 'forest' : 'mountain')
      : d <= 3 ? (h < .55 ? 'forest' : 'open')
      : (h < .45 ? 'forest' : 'mountain'));
  }
  return t;
})();
const COVER = { road: 0, open: 0, forest: 1, village: 2, mountain: 2 };
const COST = {
  foot: { road: 1, open: 1, forest: 1, village: 1, mountain: 2 },
  wheel: { road: .5, open: 1, forest: 2, village: 1, mountain: 99 },
  air: { road: 1, open: 1, forest: 1, village: 1, mountain: 1 },
};
const cube = i => { const c = i % W, r = (i / W) | 0, z = r - ((c - (c & 1)) >> 1); return [c, z]; };
const DIST = new Uint8Array(N * N);
for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
  const [x, z] = cube(a), [p, q] = cube(b);
  DIST[a * N + b] = Math.max(Math.abs(x - p), Math.abs(z - q), Math.abs(x + z - p - q));
}
const dist = (a, b) => DIST[a * N + b];
const NEAR = Array.from({ length: N }, (_, a) => [...Array(N).keys()].filter(b => dist(a, b) === 1));

/* cls: s soft, a armour, g guns or parked aircraft, h aircraft in flight.
   rate = attacks per turn (fire missions, sorties or lifts), shared by all of a token's weapons.
   kind: direct, at (anti-armour), indirect, counter (counter-battery), air (sortie), aa (automatic). */
const TYPES = {
  inf:    { side: 'US', name: 'Rifle company', short: 'Rifles', icon: 'inf', cls: 's', steps: 4, men: 33, mv: 2, go: 'foot', see: 2, rate: 2, n: 6, atk: [
            { name: 'Small arms', kind: 'direct', r: 1, v: { s: 5, g: 5 } }, { name: 'Javelin', kind: 'at', r: 2, v: { a: 6 } }] },
  tow:    { side: 'US', name: 'TOW platoon', short: 'TOW', icon: 'truck', cls: 's', steps: 3, men: 10, mv: 4, go: 'wheel', see: 3, rate: 2, n: 2, atk: [
            { name: 'TOW missile', kind: 'at', r: 3, v: { a: 7, g: 3 } }, { name: 'Heavy MG', kind: 'direct', r: 1, v: { s: 4, g: 4 } }] },
  m155:   { side: 'US', name: '155mm battery', short: '155mm', icon: 'gun', cls: 'g', steps: 4, men: 25, mv: 3, go: 'wheel', see: 1, rate: 4, n: 1, atk: [
            { name: 'Fire mission', kind: 'indirect', r: 12, v: { s: 4, a: 2, g: 4 } }, { name: 'Counter-battery', kind: 'counter', r: 14, v: { g: 6 } }] },
  m105:   { side: 'US', name: '105mm battery', short: '105mm', icon: 'gun', cls: 'g', steps: 4, men: 20, mv: 4, go: 'wheel', see: 1, rate: 5, n: 1, atk: [
            { name: 'Fire mission', kind: 'indirect', r: 8, v: { s: 3, a: 1, g: 3 } }, { name: 'Counter-battery', kind: 'counter', r: 8, v: { g: 4 } }] },
  apache: { side: 'US', name: 'Apache flight (3)', short: 'Apache', icon: 'heli', cls: 'g', steps: 3, men: 2, mv: 8, go: 'air', see: 3, rate: 3, radius: 10, n: 1, atk: [
            { name: 'Hellfire', kind: 'air', r: 4, v: { a: 8, g: 6, s: 3 } }, { name: 'Rockets and gun', kind: 'air', r: 2, v: { s: 6, g: 6 } }] },
  lift:   { side: 'US', name: 'Black Hawk and Chinook lift', short: 'Airlift', icon: 'heli', cls: 'g', steps: 3, men: 5, mv: 8, go: 'air', see: 2, rate: 2, radius: 10, n: 1, atk: [] },
  drone:  { side: 'US', name: 'Drone section', short: 'Drones', icon: 'drone', cls: 's', steps: 3, men: 5, mv: 3, go: 'foot', see: 7, rate: 0, n: 2, atk: [] },
  seal:   { side: 'US', name: 'SEAL troop', short: 'SEALs', icon: 'inf', cls: 's', steps: 2, men: 16, mv: 4, go: 'foot', see: 4, rate: 1, stealth: true, n: 1, atk: [
            { name: 'Raid', kind: 'direct', r: 1, v: { s: 4, g: 7 } }] },
  gren:   { side: 'SS', name: 'Grenadier battalion', short: 'Infantry', icon: 'inf', cls: 's', steps: 6, men: 100, mv: 2, go: 'foot', see: 2, rate: 2, n: 72, atk: [
            { name: 'Small arms and mortars', kind: 'direct', r: 1, v: { s: 3, g: 4 } }, { name: 'Machine guns (AA)', kind: 'aa', r: 1, v: { h: 1 } }] },
  pz:     { side: 'SS', name: 'Panzer group (6 tanks)', short: 'Panzers', icon: 'tank', cls: 'a', steps: 3, men: 10, mv: 4, go: 'wheel', see: 2, rate: 2, n: 11, atk: [
            { name: 'Tank guns', kind: 'direct', r: 1, v: { s: 5, g: 5 } }] },
  tiger:  { side: 'SS', name: 'Tiger group (6 tanks)', short: 'Tigers', icon: 'tank', cls: 'a', steps: 3, men: 10, mv: 3, go: 'wheel', see: 2, rate: 2, n: 4, atk: [
            { name: 'Heavy tank guns', kind: 'direct', r: 2, v: { s: 5, g: 5 } }] },
  how:    { side: 'SS', name: 'Howitzer battalion', short: 'Howitzers', icon: 'gun', cls: 'g', steps: 4, men: 100, mv: 2, go: 'wheel', see: 1, rate: 4, n: 11, atk: [
            { name: 'Barrage', kind: 'indirect', r: 7, v: { s: 2, g: 3 } }] },
  heavy:  { side: 'SS', name: 'Heavy gun battery', short: 'Heavy guns', icon: 'gun', cls: 'g', steps: 2, men: 60, mv: 1, go: 'wheel', see: 1, rate: 2, n: 3, atk: [
            { name: 'Long-range barrage', kind: 'indirect', r: 11, v: { s: 3, g: 4 } }] },
  f88:    { side: 'SS', name: '88mm battery', short: '88s', icon: 'gun', cls: 'g', steps: 3, men: 40, mv: 2, go: 'wheel', see: 2, rate: 2, n: 5, atk: [
            { name: 'Direct fire', kind: 'direct', r: 2, v: { s: 4, g: 4 } }, { name: 'Heavy flak', kind: 'aa', r: 3, v: { h: 2 } }] },
  flak:   { side: 'SS', name: 'Light flak battery', short: 'Flak', icon: 'gun', cls: 'g', steps: 3, men: 30, mv: 3, go: 'wheel', see: 2, rate: 2, n: 5, atk: [
            { name: 'Cannon', kind: 'direct', r: 1, v: { s: 4, g: 3 } }, { name: 'Light flak', kind: 'aa', r: 2, v: { h: 3 } }] },
};
const OPTS = { seed: 1944, entry: 10, breakUS: 60, breakSS: 35, learn: 3, days: 20, usDoc: 'standoff', ssDoc: 'assault' };
const START = { inf: [[9, 7], [9, 5], [9, 9], [10, 6], [8, 3], [8, 11]], tow: [[10, 7], [8, 6]], m155: [[2, 7]], m105: [[4, 6]],
  apache: [[1, 6]], lift: [[1, 8]], drone: [[8, 7], [7, 5]], seal: [[13, 3]] };

const rnd = g => { g.s = (g.s + 0x6D2B79F5) | 0; let t = Math.imul(g.s ^ g.s >>> 15, 1 | g.s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const foe = s => s === 'US' ? 'SS' : 'US';
const isNight = g => (g.turn - 1) % 4 === 3;
const day = g => 1 + ((g.turn - 1) >> 2);

function newGame(T = TYPES, opts = {}) {
  const o = { ...OPTS, ...opts };
  const g = { o, T, s: o.seed | 0, turn: 1, side: 'US', units: [], pool: {}, id: 1, log: [], over: null,
    total: { US: 0, SS: 0 }, lost: { US: 0, SS: 0 }, men: { US: 0, SS: 0 }, by: {} };
  for (const k in T) {
    const t = T[k];
    g.total[t.side] += t.n * t.steps;
    if (t.side === 'SS') g.pool[k] = t.n;
    else for (let i = 0; i < t.n; i++) {
      const p = START[k][i % START[k].length]; let h = p[0] + p[1] * W;
      if (!roomFor(g, h, 'US', t)) h = [...Array(N).keys()].filter(x => x % W < 9 && roomFor(g, x, 'US', t)).sort((a, b) => dist(a, h) - dist(b, h))[0];
      if (h !== undefined) add(g, k, h);
    }
  }
  return g;
}
function add(g, k, h) { const t = g.T[k]; g.units.push({ id: g.id++, k, side: t.side, h, st: t.steps, mp: t.mv, shots: t.rate, react: 2, moved: false, shown: 0 }); }
const at = (g, h) => g.units.filter(u => u.h === h);
function roomFor(g, h, side, t) {
  if (COST[t.go][TERRAIN[h]] > 50) return false;
  let n = 0;
  for (const u of g.units) if (u.h === h) { if (u.side !== side) return false; n++; }
  return n < 2;
}
/* Seen if a unit is close enough, or if the target gave itself away by firing. */
function seen(g, t) {
  if (t.shown > 0) return true;
  const T = g.T[t.k], hide = COVER[TERRAIN[t.h]] ? 1 : 0;
  for (const u of g.units) if (u.side !== t.side) {
    const d = dist(u.h, t.h);
    if (d <= 1) return true;
    if (T.stealth) continue;
    const s = u.side === 'SS' && isNight(g) ? 1 : g.T[u.k].see - hide;
    if (d <= s) return true;
  }
  return false;
}
function chance(g, u, a, t, d) {
  const T = g.T[u.k], base = a.v[g.T[t.k].cls];
  if (!base) return 0;
  let x = base - COVER[TERRAIN[t.h]] * (a.kind === 'indirect' || a.kind === 'counter' ? .5 : 1);
  if (t.side === 'US' && !t.moved) x -= 1;                       // two weeks of digging
  if (u.side === 'SS' && isNight(g)) x -= 1;
  if (u.side === 'US' && d >= 2 && g.o.learn > 0) x -= Math.min(2, Math.floor((day(g) - 1) / g.o.learn));
  return Math.max(.05, Math.min(.95, x / 10)) * (.5 + .5 * u.st / T.steps);
}
/* Aircraft fire from the hex inside their stand-off range with the least known flak. */
function firingHex(g, u, a, t) {
  const flak = aaOf(g, foe(u.side)).filter(f => seen(g, f.u)), rad = g.T[u.k].radius;
  let best = -1, score = 1e9;
  for (let h = 0; h < N; h++) {
    const d = dist(h, t.h);
    if (d > a.r || d < 1 || dist(u.h, h) > rad) continue;
    let s = -d * .01; for (const f of flak) if (dist(f.u.h, h) <= f.a.r) s += f.a.v.h;
    if (s < score) { score = s; best = h; }
  }
  return best;
}
const aaOf = (g, side) => { const o = []; for (const u of g.units) if (u.side === side) for (const a of g.T[u.k].atk) if (a.kind === 'aa') o.push({ u, a }); return o; };
/* Returns {p, from} if the attack is legal, otherwise {why}. */
function check(g, u, i, t) {
  const a = g.T[u.k].atk[i];
  if (!a || a.kind === 'aa') return { why: 'Fires automatically at aircraft' };
  if (u.shots < 1) return { why: 'No attacks left this turn' };
  if (!a.v[g.T[t.k].cls]) return { why: 'Wrong weapon for that target' };
  if (a.kind === 'counter' && !(t.shown > 0 && g.T[t.k].cls === 'g')) return { why: 'Counter-battery needs guns that have fired' };
  let from = u.h;
  if (a.kind === 'air') { from = firingHex(g, u, a, t); if (from < 0) return { why: 'Beyond sortie radius' }; }
  else if (dist(u.h, t.h) > a.r) return { why: 'Out of range' };
  if (!seen(g, t)) return { why: 'Not spotted' };
  return { p: chance(g, u, a, t, dist(from, t.h)), from };
}
function say(g, m) { g.log.push({ t: g.turn, m }); if (g.log.length > 120) g.log.shift(); }
function hit(g, t, why) {
  const T = g.T[t.k];
  t.st--; g.lost[t.side]++; g.men[t.side] += T.men;
  const key = t.side + '|' + why; g.by[key] = (g.by[key] || 0) + T.men;
  if (t.st <= 0) { g.units.splice(g.units.indexOf(t), 1); say(g, `${T.name} destroyed by ${why}`); }
  if (g.over) return;
  if (g.lost.US >= g.total.US * g.o.breakUS / 100) g.over = 'SS';
  else if (g.lost.SS >= g.total.SS * g.o.breakSS / 100) g.over = 'US';
}
function fire(g, u, i, t) {
  const c = check(g, u, i, t); if (c.why || g.over) return c;
  const a = g.T[u.k].atk[i], T = g.T[u.k]; u.shots--;
  if (a.kind === 'air') {
    for (const f of aaOf(g, foe(u.side))) if (f.u.react > 0 && dist(f.u.h, c.from) <= f.a.r) {
      f.u.react--; f.u.shown = 2;
      if (rnd(g) < f.a.v.h / 10 * f.u.st / g.T[f.u.k].steps) { hit(g, u, f.a.name); say(g, `${T.name} hit by ${f.a.name.toLowerCase()}`); }
      if (u.st <= 0 || g.over) return { ...c, hit: false, lost: true };
    }
  }
  if (a.kind === 'indirect' || a.kind === 'counter') u.shown = 2;    // firing gives the guns away
  const h = rnd(g) < c.p;
  if (h) hit(g, t, a.name);
  return { ...c, hit: h };
}
function reach(g, u) {
  const t = g.T[u.k], cost = COST[t.go], out = new Map([[u.h, 0]]), q = [u.h], foes = new Set(), full = new Map();
  if (g.over) return out;
  for (const x of g.units) if (x.side !== u.side) foes.add(x.h); else if (x !== u) full.set(x.h, (full.get(x.h) || 0) + 1);
  const zone = h => t.go !== 'air' && NEAR[h].some(n => foes.has(n));
  while (q.length) {
    const h = q.shift(), c = out.get(h);
    if (h !== u.h && zone(h)) continue;                           // stop on contact
    for (const n of NEAR[h]) {
      const k = c + cost[TERRAIN[n]];
      if (k > u.mp || foes.has(n) || k >= (out.get(n) ?? 99)) continue;
      out.set(n, k); q.push(n);
    }
  }
  for (const h of [...out.keys()]) if (h !== u.h && (full.get(h) || 0) >= 2) out.delete(h);
  return out;
}
function move(g, u, h, m = reach(g, u)) {
  if (h === u.h || !m.has(h)) return false;
  u.mp -= m.get(h); u.h = h;
  if (!u.moved && g.T[u.k].cls === 'g' && g.T[u.k].go === 'wheel') u.shots = Math.floor(u.shots / 2); // limber up, set up again
  u.moved = true; reaction(g, u);
  return true;
}
/* A token that moves into range draws defensive fire. */
function reaction(g, u) {
  for (const f of [...g.units]) {
    if (f.side === u.side || f.react < 1 || u.st <= 0 || g.over) continue;
    const d = dist(f.h, u.h); if (d > 3) continue;
    const a = g.T[f.k].atk.find(a => (a.kind === 'direct' || a.kind === 'at') && a.r >= d && a.v[g.T[u.k].cls]);
    if (!a || !seen(g, u)) continue;
    f.react--;
    if (rnd(g) < chance(g, f, a, u, d)) hit(g, u, a.name);
  }
}
const canLift = (g, l, u) => l.shots > 0 && u.side === l.side && u !== l && g.T[u.k].go !== 'air' && dist(l.h, u.h) <= g.T[l.k].radius;
const canDrop = (g, l, u, h) => h !== u.h && dist(l.h, h) <= g.T[l.k].radius && roomFor(g, h, u.side, g.T[u.k]) && !NEAR[h].some(n => g.units.some(x => x.side !== u.side && x.h === n));
function lift(g, l, u, h) {
  if (g.over || !canLift(g, l, u) || !canDrop(g, l, u, h)) return false;
  l.shots--; u.h = h; u.mp = 0; u.moved = true; if (g.T[u.k].cls === 'g') u.shots = Math.floor(u.shots / 2);
  say(g, `${g.T[u.k].name} airlifted`); return true;
}
function reinforce(g) {
  const want = g.o.ssDoc === 'methodical' ? ['how', 'heavy', 'flak', 'f88', 'gren', 'pz', 'tiger'] : ['gren', 'pz', 'flak', 'gren', 'how', 'gren', 'tiger', 'f88', 'heavy', 'gren'];
  let left = g.o.entry, i = 0, idle = 0;
  while (left > 0 && idle < want.length) {
    const k = want[i++ % want.length];
    const h = g.pool[k] > 0 ? [...Array(N).keys()].filter(h => h % W >= W - 2 && roomFor(g, h, 'SS', g.T[k])) : [];
    if (h.length) { add(g, k, h[Math.floor(rnd(g) * h.length)]); g.pool[k]--; left--; idle = 0; } else idle++;
  }
}
function endTurn(g) {
  if (g.over) return;
  for (const u of g.units) if (u.side === g.side && u.shown > 0) u.shown--;
  g.side = foe(g.side);
  if (g.side === 'US' && ++g.turn > g.o.days * 4) { g.turn--; g.over = 'Draw'; return; }
  for (const u of g.units) if (u.side === g.side) { u.mp = g.T[u.k].mv; u.shots = g.T[u.k].rate; u.react = 2; u.moved = false; }
  if (g.side === 'SS') reinforce(g);
}

/* ---------- Computer players ---------- */
function best(g, u) {
  let b = null;
  const near = g.units.filter(x => x.side === u.side);
  for (const t of g.units) if (t.side !== u.side) g.T[u.k].atk.forEach((a, i) => {
    const c = check(g, u, i, t); if (c.why) return;
    let danger = 99; for (const n of near) danger = Math.min(danger, dist(n.h, t.h));
    const cls = g.T[t.k].cls;
    const s = c.p * (cls === 'a' ? 3 : cls === 'g' ? 2.5 : 1.5) * (1 + 1 / danger) * (1 + .2 / t.st);
    if (!b || s > b.s) b = { s, i, t };
  });
  return b;
}
function shootAll(g, u) { let b; while (u.shots > 0 && u.st > 0 && !g.over && (b = best(g, u))) fire(g, u, b.i, b.t); }
function field(g, goals, go) {
  const f = new Float32Array(N).fill(999), q = [...goals]; goals.forEach(h => f[h] = 0);
  while (q.length) { const h = q.shift(); for (const n of NEAR[h]) { const k = f[h] + COST[go][TERRAIN[n]]; if (k < f[n]) { f[n] = k; q.push(n); } } }
  return f;
}
function playSS(g) {
  const goals = [...new Set(g.units.filter(u => u.side === 'US').map(u => u.h))];
  // Guns, tanks and trucks cannot reach a mountain hex, so aim them at the hexes beside it.
  const f = { foot: field(g, goals, 'foot'), wheel: field(g, [...new Set(goals.flatMap(h => [h, ...NEAR[h]]))], 'wheel') };
  const mine = g.units.filter(u => u.side === 'SS'), near = u => Math.min(...goals.map(h => dist(h, u.h)));
  const gun = u => ['how', 'heavy'].includes(u.k);
  mine.filter(gun).forEach(u => shootAll(g, u));
  const fighters = mine.filter(u => !gun(u)), massed = fighters.filter(u => near(u) <= 5).length >= 14;
  const go = g.o.ssDoc === 'assault' || (g.o.ssDoc === 'methodical' ? massed : (g.turn - 1) % 4 >= 2);
  for (const u of mine.sort((a, b) => near(a) - near(b))) {
    if (u.st <= 0 || g.over) continue;
    const d = near(u), t = g.T[u.k];
    if (gun(u)) { if (u.shots < t.rate || d <= t.atk[0].r - 1) continue; }
    else if (d <= 1) { shootAll(g, u); continue; }
    else if (!go && d <= 4) { shootAll(g, u); continue; }
    const m = reach(g, u); let h = u.h, b = f[t.go][u.h];
    for (const x of m.keys()) if (f[t.go][x] < b) { b = f[t.go][x]; h = x; }
    move(g, u, h, m); if (u.st > 0) shootAll(g, u);
  }
}
function playUS(g) {
  const mine = () => g.units.filter(u => u.side === 'US'), foes = () => g.units.filter(u => u.side === 'SS' && seen(g, u));
  const near = h => { let d = 99; for (const x of foes()) d = Math.min(d, dist(x.h, h)); return d; };
  const order = ['m155', 'm105', 'apache', 'tow', 'inf', 'seal'];
  for (const k of order) for (const u of mine().filter(u => u.k === k)) shootAll(g, u);
  if (g.o.usDoc === 'hold') return;
  const keep = { inf: 3, tow: 4, m155: 7, m105: 6, apache: 6, lift: 6, drone: 4, seal: 2 };
  const threat = foes().map(x => x.h), gap = h => { let d = 99; for (const x of threat) d = Math.min(d, dist(x, h)); return d; };
  const helo = mine().find(u => u.k === 'lift');
  for (const u of mine().sort((a, b) => gap(a.h) - gap(b.h))) {
    if (g.over || u.st <= 0) continue;
    const d = gap(u.h); if (d >= keep[u.k]) continue;
    if (helo && helo.st > 0 && u !== helo && d <= 2 && canLift(g, helo, u)) {
      let b = d + 2, h = -1;
      for (let x = 0; x < N; x++) { const e = Math.min(gap(x), keep[u.k] + 1); if (e > b && canDrop(g, helo, u, x)) { b = e; h = x; } }
      if (h >= 0) { lift(g, helo, u, h); continue; }
    }
    const m = reach(g, u); let h = u.h, b = Math.min(d, keep[u.k]) + COVER[TERRAIN[u.h]] * .2;
    for (const x of m.keys()) { const s = Math.min(gap(x), keep[u.k]) + COVER[TERRAIN[x]] * .2; if (s > b) { b = s; h = x; } }
    move(g, u, h, m);
  }
}
const auto = g => { (g.side === 'US' ? playUS : playSS)(g); endTurn(g); };
function playOut(T, opts) { const g = newGame(T, opts); while (!g.over) auto(g); return g; }

if (typeof module !== 'undefined') module.exports = { TYPES, OPTS, newGame, playOut, auto, endTurn, move, reach, fire, check, lift, seen, dist, N, W, TERRAIN };
