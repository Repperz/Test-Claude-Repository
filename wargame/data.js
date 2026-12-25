/* Counter data. One third of the battle: one US infantry brigade slice against a third of the SS.
   Counts and men follow the sources in SOURCES below. Ranges (hexes), hit ratings (out of 10), accuracy,
   shots and rates are invented game values. Edit here, or in the page with the CSV box.
   One row per weapon. Rows that repeat an id add another weapon to that counter; blank cells mean "same" or "none".
   cls: s troops, a armour, g guns and parked aircraft. go: foot, wheel, air.
   type: direct, at (anti-armour), indirect (artillery), counter (counter-battery), air (sortie), aa (automatic flak).
   Shots landing = shots x accuracy. When shots landing equals full_effect, the hit rating applies as written. */
const COLS = 'id,side,name,icon,cls,go,count,steps,men,move,sight,scans,rate,radius,stealth,attack,type,range,shots,accuracy,full_effect,vs_troops,vs_armour,vs_guns,vs_aircraft'.split(',');
const CSV_POST = `${COLS.join(',')}
inf,US,Rifle company,inf,s,foot,9,4,33,2,2,0,2,,,Small arms,direct,1,10,50,5,5,,5,
inf,,,,,,,,,,,,,,,Javelin,at,2,2,90,2,,6,,
tow,US,Weapons platoon,truck,s,wheel,12,2,12,4,3,0,2,,,TOW missile,at,3,2,90,2,,7,3,
tow,,,,,,,,,,,,,,,Heavy MG,direct,1,10,50,5,4,,4,
cav,US,Cavalry troop,truck,s,wheel,3,3,30,4,3,1,2,,,Small arms,direct,1,10,50,5,4,,4,
cav,,,,,,,,,,,,,,,Javelin,at,2,2,90,2,,6,,
m155,US,155mm battery (6 guns),gun,g,wheel,1,4,25,3,1,0,4,,,Fire mission,indirect,12,12,90,10,4,2,4,
m155,,,,,,,,,,,,,,,Counter-battery,counter,14,12,90,10,,,6,
m105,US,105mm battery (6 guns),gun,g,wheel,2,4,20,4,1,0,5,,,Fire mission,indirect,8,12,90,10,3,1,3,
m105,,,,,,,,,,,,,,,Counter-battery,counter,8,12,90,10,,,4,
apache,US,Apache pair,heli,g,air,4,2,2,8,3,0,2,10,,Hellfire,air,4,4,90,4,3,8,6,
apache,,,,,,,,,,,,,,,Rockets and gun,air,2,20,50,10,6,,6,
lift,US,Black Hawk and Chinook lift,heli,g,air,2,3,8,8,2,0,2,10,,,,,,,,,,,
drone,US,Drone section,drone,s,foot,3,3,5,3,7,2,0,,,,,,,,,,,,
seal,US,SEAL troop,inf,s,foot,3,2,16,4,4,1,1,,1,Raid,direct,1,10,70,7,4,,7,
gren,SS,Infantry battalion,inf,s,foot,86,6,100,2,2,0,2,,,Small arms and mortars,direct,1,10,50,5,3,,4,
gren,,,,,,,,,,,,,,,Machine guns,aa,1,,,,,,,1
recce,SS,Reconnaissance battalion,truck,s,wheel,3,4,100,4,3,1,2,,,Small arms,direct,1,10,50,5,3,,3,
pz,SS,Panzer group (6 tanks),tank,a,wheel,33,3,10,4,2,0,2,,,Tank guns,direct,1,10,50,5,5,,5,
tiger,SS,Tiger group (6 tanks),tank,a,wheel,8,3,10,3,2,0,2,,,Heavy tank guns,direct,2,10,50,5,5,,5,
how,SS,Howitzer battalion (12 guns),gun,g,wheel,52,4,90,2,1,0,4,,,Barrage,indirect,7,24,15,10,3,,4,
heavy,SS,Heavy gun battery (4 guns),gun,g,wheel,3,2,60,1,1,0,2,,,Long-range barrage,indirect,11,16,15,10,4,,5,
f88,SS,88mm battery (4 guns),gun,g,wheel,8,3,40,2,2,0,2,,,Direct fire,direct,2,10,50,5,4,,4,
f88,,,,,,,,,,,,,,,Heavy flak,aa,3,,,,,,,2
flak,SS,Light flak battery,gun,g,wheel,8,3,30,3,2,0,2,,,Cannon,direct,1,10,50,5,4,,3,
flak,,,,,,,,,,,,,,,Light flak,aa,2,,,,,,,3`;
/* Same US force against only the SS field troops. */
const FIELD = { gren: 49, how: 32 };
const CSV_FIELD = CSV_POST.replace(/^(gren|how),SS,([^,]*),(\w+),(\w),(\w+),\d+/gm, (m, k, n, i, c, g) => `${k},SS,${n},${i},${c},${g},${FIELD[k]}`);
const PRESETS = { post: ['As posted: 594,000 SS', CSV_POST], field: ['Field troops only: about 369,000 SS', CSV_FIELD] };

function toCSV(T) {
  const out = [COLS.join(',')];
  for (const [id, t] of Object.entries(T)) (t.atk.length ? t.atk : [null]).forEach((a, i) => {
    const head = i ? [id, ...Array(14).fill('')] : [id, t.side, t.name.replace(/,/g, ' '), t.icon, t.cls, t.go, t.n, t.steps, t.men, t.mv, t.see, t.scan, t.rate, t.radius || '', t.stealth ? 1 : ''];
    out.push([...head, ...(a ? [a.name.replace(/,/g, ' '), a.kind, a.r, a.rds ?? '', a.acc ?? '', a.need ?? '', a.v.s ?? '', a.v.a ?? '', a.v.g ?? '', a.v.h ?? ''] : Array(10).fill(''))].join(','));
  });
  return out.join('\n');
}
/* Accepts commas or tabs, so rows can be pasted straight from a spreadsheet. Throws a readable error. */
function fromCSV(text) {
  const rows = text.trim().split(/\r?\n/).filter(l => l.trim()).map(l => l.split(l.includes('\t') ? '\t' : ',').map(x => x.trim().replace(/^"(.*)"$/, '$1')));
  const head = rows.shift().map(x => x.toLowerCase()), miss = COLS.filter(c => !head.includes(c));
  if (miss.length) throw Error('Missing columns: ' + miss.join(', '));
  if (!rows.length) throw Error('No counters found below the header row');
  const T = {};
  rows.forEach((r, i) => {
    const f = c => r[head.indexOf(c)] || '', at = `Row ${i + 2}`;
    const num = (c, lo, hi, dflt) => { const s = f(c); if (s === '' && dflt !== undefined) return dflt; const v = +s;
      if (s === '' || !Number.isFinite(v) || v < lo || v > hi) throw Error(`${at}: ${c} must be a number from ${lo} to ${hi}`); return v; };
    const int = (...a) => Math.round(num(...a));
    const one = (c, ok) => { if (!ok.includes(f(c))) throw Error(`${at}: ${c} must be one of ${ok.join(', ')}`); return f(c); };
    const id = f('id'); if (!/^[a-z]\w{0,15}$/i.test(id) || id in {}) throw Error(`${at}: id must be a short word with no spaces`);
    if (!Object.hasOwn(T, id)) T[id] = { side: one('side', ['US', 'SS']), name: f('name').slice(0, 40) || id, icon: one('icon', ['inf', 'truck', 'gun', 'tank', 'heli', 'drone']), cls: one('cls', ['s', 'a', 'g']),
      go: one('go', ['foot', 'wheel', 'air']), n: int('count', 0, 200), steps: int('steps', 1, 10), men: num('men', 0, 2000), mv: num('move', 0, 20), see: int('sight', 0, 20), scan: int('scans', 0, 10, 0),
      rate: int('rate', 0, 40), radius: int('radius', 0, 30, 0), stealth: f('stealth') === '1', atk: [] };
    if (!f('attack')) return;
    const kind = one('type', ['direct', 'at', 'indirect', 'counter', 'air', 'aa']), v = {};
    for (const [c, k] of [['vs_troops', 's'], ['vs_armour', 'a'], ['vs_guns', 'g'], ['vs_aircraft', 'h']]) if (f(c) !== '') v[k] = num(c, 0, 10);
    const a = { name: f('attack').slice(0, 40), kind, r: int('range', 1, 30), v };
    if (kind !== 'aa') Object.assign(a, { rds: int('shots', 1, 1000), acc: num('accuracy', 1, 100), need: num('full_effect', .5, 1000) });
    if (kind === 'air' && !T[id].radius) throw Error(`${at}: an air attack needs a radius`);
    T[id].atk.push(a);
  });
  for (const s of ['US', 'SS']) if (!Object.values(T).some(t => t.side === s && t.n > 0)) throw Error(`The ${s} side has no counters`);
  if (Object.values(T).reduce((x, t) => x + (t.side === 'US' ? t.n : 0), 0) > 100) throw Error('The map holds at most 100 US counters');
  return T;
}
if (typeof module !== 'undefined') module.exports = { COLS, PRESETS, toCSV, fromCSV };
