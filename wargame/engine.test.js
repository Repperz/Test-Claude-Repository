// node wargame/engine.test.js [games]
const E = require('./engine.js'), assert = require('assert');
const n = +process.argv[2] || 20;
const a = E.playOut(E.TYPES, { seed: 5 }), b = E.playOut(E.TYPES, { seed: 5 });
assert.deepStrictEqual([a.over, a.turn, a.lost], [b.over, b.turn, b.lost], 'same seed, same battle');
let g = E.newGame();
while (!g.over) {                                    // invariants on every turn of one game
  E.auto(g);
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
g = E.newGame(); const gun = g.units.find(u => u.k === 'm155'); E.endTurn(g);
const tgt = g.units.find(u => u.side === 'SS');
assert(E.check(g, gun, 0, tgt).why, 'far or unseen targets are refused');
for (const ssDoc of ['assault', 'methodical', 'infiltrate']) for (const usDoc of ['hold', 'standoff']) {
  const r = Array.from({ length: n }, (_, i) => E.playOut(E.TYPES, { seed: 100 + i, usDoc, ssDoc }));
  const m = f => (r.reduce((x, g) => x + f(g), 0) / n).toFixed(0), w = s => r.filter(g => g.over === s).length;
  const by = {}; r.forEach(g => { for (const k in g.by) if (k[0] === 'S') by[k.slice(3)] = (by[k.slice(3)] || 0) + g.by[k] / n | 0; });
  console.log(ssDoc.padEnd(11), usDoc.padEnd(9), `US ${w('US')} SS ${w('SS')} draw ${w('Draw')} | days ${m(g => g.turn / 4)} | US men ${m(g => g.men.US)} SS men ${m(g => g.men.SS)}`, JSON.stringify(by));
}
console.log('ok');
