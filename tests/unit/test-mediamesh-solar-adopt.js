/* Unit tests for public/mediamesh-solar.js (will it last the winter?) and
 * public/mediamesh-adopt.js (adopt a gap). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-solar.js'));
require(path.join(__dirname, '../../public/mediamesh-adopt.js'));
require(path.join(__dirname, '../../public/mediamesh-grow.js'));
const S = globalThis.MediaMeshSolar;
const A = globalThis.MediaMeshAdopt;
const G = globalThis.MediaMeshGrow;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh: solar sizing and adopt a gap ===');

// a year of days with the Seattle months' sun, and a dark week in December
function year(dark) {
  const out = [];
  for (let t = Date.UTC(2025, 11, 1); t < Date.UTC(2026, 11, 1); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10), m = new Date(t).getUTCMonth();
    out.push({ date: d, psh: dark && d >= '2025-12-10' && d < '2025-12-17' ? 0.1 : S.SEATTLE_PSH[m] });
  }
  return out;
}

test('a day\'s use: listening all day, transmitting for its airtime', () => {
  const u = S.dayUse(8, 22, 0);
  assert.ok(Math.abs(u.total - 0.008 * 3.7 * 24) < 1e-9);
  assert.ok(Math.abs(S.txAmps(10) - 0.12) < 1e-12, 'never under 120 mA');
  assert.ok(S.txAmps(30) > 0.7 && S.txAmps(30) < 0.8, '1 W out from about 35%');
  const t = S.dayUse(8, 22, 3600);
  assert.ok(t.talk > 0.4 && t.total > u.total && Math.abs(t.frac - 1 / 24) < 1e-9);
});

test('every board in the picker has a draw, Other asks for one', () => {
  const ids = S.BOARDS.map((b) => b.id);
  ['nrf', 'esp', 'sensecap', 'heltec4', 'stm', 'other'].forEach((id) => assert.ok(ids.includes(id), id));
  S.BOARDS.forEach((b) => assert.ok(b.id === 'other' ? b.ma === null : b.ma > 0, b.id));
  assert.ok(S.sectionHtml().includes('SenseCAP Solar') && S.sectionHtml().includes('Heltec V4'));
});

test('the panel keeps up with the darkest month, the battery rides out the worst run', () => {
  const months = S.monthlyPsh(year(false));
  assert.ok(Math.abs(months[11] - 1.1) < 1e-9 && Math.abs(months[6] - 6.2) < 1e-9);
  assert.strictEqual(S.monthlyPsh(year(false).slice(0, 100)), null, 'too few days for every month');
  const use = 1.0;
  const w = S.sizePanel(use, months);
  assert.strictEqual(w, 2, 'December: 1.1 h × 0.6 × 2 W ≥ 1.25 Wh');
  const calm = S.sizeBattery(use, w, year(false)), dark = S.sizeBattery(use, w, year(true));
  assert.ok(dark > calm, `${dark} > ${calm}`);
  assert.ok(calm * 3.7 * 0.8 >= use * 2, 'at least two days');
  assert.ok(S.sizeBattery(use, w, null) * 3.7 * 0.8 >= use * 5, 'five days with no daily sun');
});

test('what is up there now: kept up, or the days it ran empty', () => {
  const days = year(true), months = S.monthlyPsh(days);
  const ok = S.verdictText(1, 5, 5, months, days);
  assert.ok(ok.ok && /kept up all of the last year/.test(ok.text), ok.text);
  const short = S.verdictText(1, 1, 0.5, months, days);
  assert.ok(short.ok === false && /run empty on \d+ day/.test(short.text), short.text);
  const sim = S.simulate(1, 1, 0.5, days);
  assert.ok(sim.empty > 0 && sim.first >= '2025-12-01');
  const typical = S.verdictText(1, 1, 2, S.SEATTLE_PSH, null);
  assert.ok(typical.ok === false && /Short in December/.test(typical.text), typical.text);
});

test('the month chart marks the short months', () => {
  const svg = S.monthsSvg(S.SEATTLE_PSH, 1, 1);
  assert.ok(svg.includes('mmp-bar--short') && svg.includes('mmp-use') && svg.includes('December is the tight month'));
});

const spot = { lat: 47.5312, lon: -122.0333, place: 'Tiger Mountain' };
const rep = { node: { public_key: 'ABCD1234', name: 'Hill' }, lat: 47.6, lon: -122.3 };

test('gaps: keyed by repeater or by spot, offers matched within 3 km', () => {
  assert.strictEqual(A.gapKey(spot), 'spot:47.53,-122.03');
  assert.strictEqual(A.gapKey(rep), 'rep:abcd1234');
  const offers = [
    { id: 1, gap: 'spot:47.53,-122.03', kind: 'offer', handle: 'hal', lat: 47.535, lon: -122.03, status: 'offered', at: '2026-12-01T00:00:00Z' },
    { id: 2, gap: 'spot:47.54,-122.05', kind: 'offer', handle: 'near', lat: 47.545, lon: -122.05, status: 'talking', at: '2026-12-02T00:00:00Z' },
    { id: 3, gap: 'spot:47.70,-122.00', kind: 'offer', handle: 'far', lat: 47.705, lon: -122.0, status: 'offered', at: '2026-12-02T00:00:00Z' },
    { id: 4, gap: 'rep:abcd1234', kind: 'asked', status: 'asked', at: '2026-12-03T00:00:00Z', updated: '2026-12-03T00:00:00Z' },
  ];
  const l = A.forGap(spot, offers);
  assert.deepStrictEqual(l.map((o) => o.id), [1, 2]);
  assert.strictEqual(A.gapStatus(l), 'talking');
  assert.strictEqual(A.gapStatus(A.forGap(rep, offers)), 'asked');
  assert.strictEqual(A.gapStatus([]), 'open');
  assert.strictEqual(A.statusLabel('offered', [offers[0], offers[2]]), '2 offers to host');
  assert.ok(A.statusLabel('asked', [offers[3]]).startsWith('Owner asked, '));
});

test('a move\'s parts: the badge, the offers, take back only your own, the team\'s menu', () => {
  const offers = [{ id: 7, gap: 'spot:47.53,-122.03', kind: 'offer', handle: '<b>hal</b>', lat: 47.535, lon: -122.03, has: ['roof', 'power'], status: 'offered', at: '2026-12-01T00:00:00Z' }];
  const p = A.moveParts(spot, offers, {});
  assert.ok(p.badge.includes('1 offer to host') && p.html.includes('&lt;b&gt;hal') && p.html.includes('a roof, power there'));
  assert.ok(!p.html.includes('data-mma-withdraw') && !p.html.includes('data-mma-status'));
  assert.ok(p.button.includes('Offer to host'));
  const mine = A.moveParts(spot, offers, { own: { 7: 'x' }, admin: true });
  assert.ok(mine.html.includes('data-mma-withdraw="7"') && mine.html.includes('data-mma-status="7"'));
  const open = A.moveParts(spot, offers, { open: A.gapKey(spot) });
  assert.ok(open.html.includes('<form class="mma-form"') && /Never an address/.test(open.html) && open.button.includes('Close'));
  const r = A.moveParts(rep, [], { admin: true });
  assert.strictEqual(r.button, '', 'a repeater already up: ask its owner, no offer');
  assert.ok(r.html.includes('data-mma-asked="rep:abcd1234"'));
});

test('filters count the moves in each state', () => {
  const h = A.filtersHtml(['open', 'offered', 'talking', 'asked', 'up'], 'open');
  assert.ok(h.includes('Nobody yet <span class="text-muted">1</span>') && h.includes('Offered <span class="text-muted">2</span>') && h.includes('Being built or up <span class="text-muted">1</span>'));
  assert.ok(h.includes('data-mma-filter="open" aria-pressed="true"'));
  assert.ok(A.showFor('talking', 'offered') && !A.showFor('open', 'offered') && A.showFor('open', 'all'));
});

test('an offer on the map is a cell about a kilometre across, never a point', () => {
  const hex = G.hexAround(47.6, -122.3, 0.6);
  assert.strictEqual(hex.length, 6);
  hex.forEach(([la, lo]) => { const d = A.distKm(47.6, -122.3, la, lo); assert.ok(Math.abs(d - 0.6) < 0.01, d); });
});

test('the move shows its status and actions; pages load the scripts', () => {
  const m = { gain: { people: 1, km2: 1, twice: 0, water: 0, closes: [] } };
  const h = G.moveHtml(m, 0, Object.assign({ links: [] }, spot), 'people', { badge: '<span class="mma-status">X</span>', html: '<ul class="mma-offers"></ul>', button: '<button class="mma-offer">Offer</button>', hidden: true });
  assert.ok(h.includes(' hidden>') && h.includes('mma-status') && h.includes('mma-offers') && h.includes('mmg-acts'));
  const idx = pub('index.html');
  assert.ok(idx.indexOf('mediamesh-adopt.js') < idx.indexOf('mediamesh-grow.js') && idx.includes('mediamesh-solar.js'));
  assert.ok(pub('mediamesh-lab.js').includes('id="mmlSolar"'));
});

test('the Flasher, from the overview and Grow the mesh', () => {
  assert.ok(G.FLASHER_URL.startsWith('https://cascadiamesh.org/mediamesh-flasher/#cascade'));
  const an = pub('analytics.js');
  const flash = an.indexOf('Flash your repeater or companion');
  assert.ok(flash > 0 && flash < an.indexOf('Got a repeater?'));
  assert.ok(G.pageHtml().includes('Flash your repeater with Keymind Cascade'));
  const m = { gain: { people: 1, km2: 1, twice: 0, water: 0, closes: [] } };
  assert.ok(G.moveHtml(m, 0, { node: { public_key: 'ab', name: 'R' }, links: [] }, 'people').includes('Radio2 comes with Keymind Cascade'));
  assert.ok(!G.moveHtml(m, 0, Object.assign({ links: [] }, spot), 'people').includes('Radio2 comes with'));
  assert.ok(A.formHtml('spot:1,2', spot).includes('mediamesh-flasher/#cascade'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
