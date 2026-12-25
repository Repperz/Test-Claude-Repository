/* Carpathian standoff: rules engine. No DOM here, so it runs in the browser and in Node. Counter data is in data.js. */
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

if (typeof require !== 'undefined' && typeof module !== 'undefined') Object.assign(globalThis, require('./data.js'));
const TYPES = fromCSV(PRESETS.post[1]);
const OPTS = { seed: 1944, entry: 15, breakUS: 60, breakSS: 35, learn: 3, days: 20, usDoc: 'standoff', ssDoc: 'assault' };
const STEPS = ['Reconnaissance', 'Artillery', 'Air', 'Manoeuvre', 'Consolidation'];
const isArty = t => t.atk.some(a => a.kind === 'indirect');
/* US starting hexes by role; extras go to the nearest free hex. */
const START = { arty: [[2, 7], [4, 6], [3, 5]], air: [[1, 6], [1, 8], [0, 7]], scan: [[8, 7], [7, 5], [9, 3], [8, 10]],
  line: [[9, 7], [9, 5], [9, 9], [10, 6], [8, 3], [8, 11], [10, 7], [8, 6], [7, 7]] };
const role = t => isArty(t) ? 'arty' : t.go === 'air' ? 'air' : t.scan ? 'scan' : 'line';

const rnd = g => { g.s = (g.s + 0x6D2B79F5) | 0; let t = Math.imul(g.s ^ g.s >>> 15, 1 | g.s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const foe = s => s === 'US' ? 'SS' : 'US';
const isNight = g => (g.turn - 1) % 4 === 3;
const day = g => 1 + ((g.turn - 1) >> 2);

function newGame(T = TYPES, opts = {}) {
  const o = { ...OPTS, ...opts };
  const g = { o, T, s: o.seed | 0, turn: 1, side: 'US', units: [], pool: {}, id: 1, log: [], over: null,
    total: { US: 0, SS: 0 }, lost: { US: 0, SS: 0 }, men: { US: 0, SS: 0 }, by: {}, fired: {}, ph: 0 };
  for (const k in T) {
    const t = T[k];
    g.total[t.side] += t.n * t.steps;
    if (t.side === 'SS') g.pool[k] = t.n;
    else for (let i = 0; i < t.n; i++) {
      const q = START[role(t)], p = q[i % q.length]; let h = p[0] + p[1] * W;
      if (!roomFor(g, h, 'US', t)) h = [...Array(N).keys()].filter(x => x % W < 9 && roomFor(g, x, 'US', t)).sort((a, b) => dist(a, h) - dist(b, h))[0];
      if (h !== undefined) add(g, k, h);
    }
  }
  return g;
}
function add(g, k, h) { const t = g.T[k]; g.units.push({ id: g.id++, k, side: t.side, h, st: t.steps, mp: t.mv, shots: t.rate, react: 2, scans: t.scan, dug: t.side === 'US', limber: false, shown: 0, spot: 0 }); }
const at = (g, h) => g.units.filter(u => u.h === h);
function roomFor(g, h, side, t) {
  if (COST[t.go][TERRAIN[h]] > 50) return false;
  let n = 0;
  for (const u of g.units) if (u.h === h) { if (u.side !== side) return false; n++; }
  return n < 2;
}
/* Seen if a unit is close enough, or if the target gave itself away by firing. */
function seen(g, t) {
  if (t.shown > 0 || t.spot > 0) return true;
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
/* Hit rating after cover and conditions, then scaled by how many of the shots land on target.
   Poor accuracy means more shots for the same effect. */
function chance(g, u, a, t, d) {
  const T = g.T[u.k], base = a.v[g.T[t.k].cls];
  if (!base) return 0;
  let x = base - COVER[TERRAIN[t.h]] * (a.kind === 'indirect' || a.kind === 'counter' ? .5 : 1);
  if (t.dug) x -= 1;
  if (u.side === 'SS' && isNight(g)) x -= 1;
  if (u.side === 'US' && d >= 2 && g.o.learn > 0) x -= Math.min(2, Math.floor((day(g) - 1) / g.o.learn));
  const landing = a.rds * a.acc / 100 * (.5 + .5 * u.st / T.steps);
  return Math.min(.97, 1 - (1 - Math.max(.05, Math.min(.95, x / 10))) ** (landing / a.need));
}
function tally(g, u, a, hit) { const f = g.fired[u.side + '|' + a.name] ||= { n: 0, hit: 0 }; f.n += a.rds; if (hit) f.hit++; }
/* Aircraft fire from the hex inside their stand-off range with the least known flak. */
function firingHex(g, u, a, t) {
  const flak = aaOf(g, foe(u.side)).filter(f => seen(g, f.u)), rad = g.T[u.k].radius;
  let best = -1, score = 1e9;
  if (dist(u.h, t.h) > rad + a.r) return best;
  for (let h = 0; h < N; h++) {
    const d = dist(h, t.h);
    if (d > a.r || d < 1 || dist(u.h, h) > rad) continue;
    let s = -d * .01; for (const f of flak) if (dist(f.u.h, h) <= f.a.r) s += f.a.v.h;
    if (s < score) { score = s; best = h; }
  }
  return best;
}
const aaOf = (g, side) => { const o = []; for (const u of g.units) if (u.side === side) for (const a of g.T[u.k].atk) if (a.kind === 'aa') o.push({ u, a }); return o; };
/* Returns {p} if the attack is legal, otherwise {why}. */
function check(g, u, i, t) {
  const a = g.T[u.k].atk[i];
  if (!a || a.kind === 'aa') return { why: 'Fires automatically at aircraft' };
  const ph = a.kind === 'indirect' || a.kind === 'counter' ? 1 : a.kind === 'air' ? 2 : 3;
  if (g.ph !== ph) return { why: `Used in the ${STEPS[ph].toLowerCase()} phase` };
  if (u.shots < 1) return { why: 'No attacks left this turn' };
  if (!a.v[g.T[t.k].cls]) return { why: 'Wrong weapon for that target' };
  if (a.kind === 'counter' && !(t.shown > 0 && g.T[t.k].cls === 'g')) return { why: 'Counter-battery needs guns that have fired' };
  const air = a.kind === 'air', far = dist(u.h, t.h);
  if (far > a.r + (air ? g.T[u.k].radius : 0)) return { why: air ? 'Beyond sortie radius' : 'Out of range' };
  if (!seen(g, t)) return { why: 'Not spotted' };
  return { p: chance(g, u, a, t, air ? a.r : far), from: u.h };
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
    c.from = firingHex(g, u, a, t);
    for (const f of aaOf(g, foe(u.side))) if (f.u.react > 0 && dist(f.u.h, c.from) <= f.a.r) {
      f.u.react--; f.u.shown = 2;
      if (rnd(g) < f.a.v.h / 10 * f.u.st / g.T[f.u.k].steps) { hit(g, u, f.a.name); say(g, `${T.name} hit by ${f.a.name.toLowerCase()}`); }
      if (u.st <= 0 || g.over) return { ...c, hit: false, lost: true };
    }
  }
  if (a.kind === 'indirect' || a.kind === 'counter') u.shown = 2;    // firing gives the guns away
  const h = rnd(g) < c.p;
  tally(g, u, a, h);
  if (h) hit(g, t, a.name);
  return { ...c, hit: h };
}
function reach(g, u) {
  const t = g.T[u.k], cost = COST[t.go], out = new Map([[u.h, 0]]), q = [u.h], foes = new Set(), full = new Map();
  if (g.over || !(g.ph === 3 || g.ph === 0 && t.scan)) return out;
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
  if (isArty(g.T[u.k])) u.limber = true;                         // guns that move fire half as much next turn
  u.dug = false; reaction(g, u);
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
    const ok = rnd(g) < chance(g, f, a, u, d); tally(g, f, a, ok); if (ok) hit(g, u, a.name);
  }
}
const canLift = (g, l, u) => g.ph === 3 && g.T[l.k].go === 'air' && !g.T[l.k].atk.length && l.shots > 0 && u.side === l.side && u !== l && g.T[u.k].go !== 'air' && dist(l.h, u.h) <= g.T[l.k].radius;
const canDrop = (g, l, u, h) => h !== u.h && dist(l.h, h) <= g.T[l.k].radius && roomFor(g, h, u.side, g.T[u.k]) && !NEAR[h].some(n => g.units.some(x => x.side !== u.side && x.h === n));
function lift(g, l, u, h) {
  if (g.over || !canLift(g, l, u) || !canDrop(g, l, u, h)) return false;
  l.shots--; u.h = h; u.mp = 0; u.dug = false; if (isArty(g.T[u.k])) u.limber = true;
  say(g, `${g.T[u.k].name} airlifted`); return true;
}
/* Reconnaissance: look at a hex up to two beyond normal sight. Everything in or next to it stays spotted this turn. */
const canScan = (g, u, h) => !g.over && g.ph === 0 && u.scans > 0 && dist(u.h, h) <= g.T[u.k].see + 2 - (u.side === 'SS' && isNight(g) ? 2 : 0);
function scan(g, u, h) {
  if (!canScan(g, u, h)) return -1;
  u.scans--; let n = 0;
  for (const t of g.units) if (t.side !== u.side && dist(t.h, h) <= 1 && !(g.T[t.k].stealth && t.h !== h)) { if (!seen(g, t)) n++; t.spot = 1; }
  return n;
}
/* Consolidation: a counter with an unused attack (or no weapons) and no enemy beside it digs in. */
const canDig = (g, u) => !g.over && g.ph === 4 && !u.dug && g.T[u.k].go !== 'air' && (u.shots > 0 || !g.T[u.k].rate) && !NEAR[u.h].some(n => g.units.some(x => x.side !== u.side && x.h === n));
function dig(g, u) { if (!canDig(g, u)) return false; u.shots = 0; u.dug = true; return true; }
/* SS arrivals keep the overall force mix; massing first brings guns and flak forward. */
function reinforce(g) {
  let left = g.o.entry;
  const room = t => { const o = []; for (let h = 0; h < N; h++) if (h % W >= W - 2 && roomFor(g, h, 'SS', t)) o.push(h); return o; };
  const no = new Set();
  while (left > 0) {
    let sum = 0; const w = [];
    for (const k in g.pool) if (g.pool[k] > 0 && !no.has(k)) { const x = g.pool[k] * (g.o.ssDoc === 'methodical' && g.T[k].cls === 'g' ? 3 : 1); w.push([k, x]); sum += x; }
    if (!sum) break;
    let r = rnd(g) * sum, k = w[w.length - 1][0]; for (const [q, x] of w) if ((r -= x) < 0) { k = q; break; }
    const h = room(g.T[k]); if (!h.length) { no.add(k); continue; }
    add(g, k, h[Math.floor(rnd(g) * h.length)]); g.pool[k]--; left--;
  }
}
/* Phases with nothing to do (such as Air for the SS) are skipped. */
function idle(g) {
  const T = g.units.filter(u => u.side === g.side).map(u => g.T[u.k]);
  return g.ph === 0 ? !T.some(t => t.scan) : g.ph === 1 ? !T.some(isArty) : g.ph === 2 ? !T.some(t => t.atk.some(a => a.kind === 'air')) : false;
}
function nextPhase(g) { if (g.over) return; do { if (++g.ph > 4) return endTurn(g); } while (idle(g)); }
function endTurn(g) {
  if (g.over) return;
  for (const u of g.units) if (u.side === g.side && u.shown > 0) u.shown--;
  for (const u of g.units) u.spot = 0;
  g.ph = 0; g.side = foe(g.side);
  if (g.side === 'US' && ++g.turn > g.o.days * 4) { g.turn--; g.over = 'Draw'; return; }
  for (const u of g.units) if (u.side === g.side) { u.mp = g.T[u.k].mv; u.shots = u.limber ? Math.floor(g.T[u.k].rate / 2) : g.T[u.k].rate; u.limber = false; u.react = 2; u.scans = g.T[u.k].scan; }
  if (g.side === 'SS') reinforce(g);
  if (idle(g)) nextPhase(g);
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
/* Scan where the most unseen enemies are likely: the computer uses true positions, so its scouts are good guessers. */
function scout(g) {
  for (const u of g.units.filter(u => u.side === g.side && u.scans > 0)) while (u.scans > 0) {
    const n = new Map();
    for (const t of g.units) if (t.side !== u.side && !seen(g, t)) for (const h of [t.h, ...NEAR[t.h]]) if (canScan(g, u, h)) n.set(h, (n.get(h) || 0) + 1);
    if (!n.size) break;
    scan(g, u, [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
  }
}
const mineOf = g => g.units.filter(u => u.side === g.side);
function phaseSS(g) {
  if (g.ph === 0) return scout(g);
  if (g.ph === 4) return mineOf(g).filter(u => isArty(g.T[u.k])).forEach(u => dig(g, u));
  if (g.ph !== 3) return mineOf(g).forEach(u => shootAll(g, u));
  const goals = [...new Set(g.units.filter(u => u.side === 'US').map(u => u.h))];
  // Guns, tanks and trucks cannot reach a mountain hex, so aim them at the hexes beside it.
  const f = { foot: field(g, goals, 'foot'), wheel: field(g, [...new Set(goals.flatMap(h => [h, ...NEAR[h]]))], 'wheel') }; f.air = f.foot;
  const near = new Map(), mine = mineOf(g);
  for (const u of mine) { let d = 99; for (const h of goals) d = Math.min(d, dist(h, u.h)); near.set(u, d); }
  const massed = mine.filter(u => !isArty(g.T[u.k]) && near.get(u) <= 5).length >= 14;
  const go = g.o.ssDoc === 'assault' || (g.o.ssDoc === 'methodical' ? massed : (g.turn - 1) % 4 >= 2);
  for (const u of mine.sort((a, b) => near.get(a) - near.get(b))) {
    if (u.st <= 0 || g.over) continue;
    const d = near.get(u), t = g.T[u.k];
    if (isArty(t)) { if (d <= Math.max(...t.atk.map(a => a.r)) - 1) continue; }
    else if (d <= 1 || !go && d <= 4) { shootAll(g, u); continue; }
    const m = reach(g, u); let h = u.h, b = f[t.go][u.h];
    for (const x of m.keys()) if (f[t.go][x] < b) { b = f[t.go][x]; h = x; }
    move(g, u, h, m); if (u.st > 0) shootAll(g, u);
  }
}
function phaseUS(g) {
  if (g.ph === 0) return scout(g);
  if (g.ph === 4) return mineOf(g).forEach(u => dig(g, u));
  mineOf(g).forEach(u => { if (g.T[u.k].atk.length) shootAll(g, u); });
  if (g.ph !== 3 || g.o.usDoc === 'hold') return;
  const threat = g.units.filter(u => u.side === 'SS' && seen(g, u)).map(x => x.h), gap = h => { let d = 99; for (const x of threat) d = Math.min(d, dist(x, h)); return d; };
  const KEEP = { arty: 6, air: 6, scan: 4, line: 3 }, helos = mineOf(g).filter(u => g.T[u.k].go === 'air' && !g.T[u.k].atk.length);
  for (const u of mineOf(g).sort((a, b) => gap(a.h) - gap(b.h))) {
    if (g.over || u.st <= 0) continue;
    const keep = KEEP[role(g.T[u.k])], d = gap(u.h); if (d >= keep) continue;
    const helo = d <= 2 && helos.find(x => x.st > 0 && canLift(g, x, u));
    if (helo) {
      let b = d + 2, h = -1;
      for (let x = 0; x < N; x++) { const e = Math.min(gap(x), keep + 1); if (e > b && canDrop(g, helo, u, x)) { b = e; h = x; } }
      if (h >= 0) { lift(g, helo, u, h); continue; }
    }
    const m = reach(g, u); let h = u.h, b = Math.min(d, keep) + COVER[TERRAIN[u.h]] * .2;
    for (const x of m.keys()) { const s = Math.min(gap(x), keep) + COVER[TERRAIN[x]] * .2; if (s > b) { b = s; h = x; } }
    move(g, u, h, m);
  }
}
const autoPhase = g => { (g.side === 'US' ? phaseUS : phaseSS)(g); nextPhase(g); };
const auto = g => { const s = g.side, t = g.turn; while (!g.over && g.side === s && g.turn === t) autoPhase(g); };
function playOut(T, opts) { const g = newGame(T, opts); while (!g.over) auto(g); return g; }

if (typeof module !== 'undefined') module.exports = { TYPES, OPTS, STEPS, newGame, playOut, auto, autoPhase, nextPhase, endTurn, move, reach, fire, check, chance, lift, scan, dig, seen, dist, N, W, TERRAIN };
