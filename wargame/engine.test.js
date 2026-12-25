// node wargame/engine.test.js [games per matchup]
const E = require('./engine.js'), D = require('./data.js'), assert = require('assert');
const n = +process.argv[2] || 8;
for (const [, csv] of Object.values(D.PRESETS)) { const T = D.fromCSV(csv); assert.deepStrictEqual(D.fromCSV(D.toCSV(T)), T, 'CSV round trip'); }
assert.deepStrictEqual(D.fromCSV(D.PRESETS.post[1].replace(/,/g, '\t')), E.TYPES, 'tabs work too');
assert.strictEqual(D.fromCSV(D.PRESETS.field[1]).gren.n, 49);
assert.throws(() => D.fromCSV(D.PRESETS.post[1].replace('12,12,90,10,4', '12,12,900,10,4')), /accuracy/);
const a = E.playOut(E.TYPES, { seed: 5 }), b = E.playOut(E.TYPES, { seed: 5 });
assert.deepStrictEqual([a.over, a.turn, a.lost], [b.over, b.turn, b.lost], 'same seed, same battle');
let g = E.newGame();
assert.strictEqual(g.units.length, Object.values(E.TYPES).reduce((x, t) => x + (t.side === 'US' ? t.n : 0), 0), 'every US counter is placed');
while (!g.over) {
  E.autoPhase(g);
  const c = {};
  for (const u of g.units) {
    assert(u.st > 0 && u.shots >= 0 && u.mp >= 0);
    const k = c[u.h] ||= { US: 0, SS: 0 }; k[u.side]++;
    assert(k.US <= 2 && k.SS <= 2 && !(k.US && k.SS), 'stacking');
  }
  for (const s of ['US', 'SS']) {
    let left = g.units.filter(u => u.side === s).reduce((x, u) => x + u.st, 0);
    if (s === 'SS') for (const k in g.pool) left += g.pool[k] * g.T[k].steps;
    assert.strictEqual(left + g.lost[s], g.total[s], 'steps are conserved');
  }
}
g = E.newGame(); const gun = g.units.find(u => u.k === 'm155'), inf = g.units.find(u => u.k === 'inf');
assert.strictEqual(E.reach(g, inf).size, 1, 'infantry cannot move in reconnaissance');
const tgt = { side: 'SS', k: 'how', h: 10 + 7 * E.W, st: 4, shown: 0, spot: 0, dug: false };
const p = gun => { const at = E.TYPES[gun.k].atk[0]; return x => E.chance(g, gun, { ...at, acc: x }, tgt, 8); };
assert(p(gun)(90) > 2 * p(gun)(15), 'accuracy matters');
for (const ssDoc of ['assault', 'methodical', 'infiltrate']) for (const usDoc of ['hold', 'standoff']) {
  const r = Array.from({ length: n }, (_, i) => E.playOut(E.TYPES, { seed: 100 + i, usDoc, ssDoc }));
  const m = f => (r.reduce((x, g) => x + f(g), 0) / n).toFixed(0), w = s => r.filter(g => g.over === s).length;
  console.log(ssDoc.padEnd(11), usDoc.padEnd(9), `US ${w('US')} SS ${w('SS')} draw ${w('Draw')} | days ${m(g => g.turn / 4)} | US men ${m(g => g.men.US)} SS men ${m(g => g.men.SS)}`);
}
console.log('ok');
