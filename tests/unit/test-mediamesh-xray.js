/* Unit tests for public/mediamesh-xray.js: Antenna X-ray and Horizon view. */
'use strict';
const assert = require('assert');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-coverage.js'));
require(path.join(__dirname, '../../public/mediamesh-xray.js'));
const M = globalThis.MediaMeshCoverage;
const X = globalThis.MediaMeshXray;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

console.log('\n=== Antenna X-ray ===');

const rep = { public_key: 'aa11', name: 'Middle', lat: 47.5, lon: -122.26 };
const flat = () => 50;
// a 400 m ridge 3 km east of the repeater, running north-south
const ridge = (lat, lon) => (Math.abs((lon - rep.lon) * 75200 - 3000) < 300 ? 450 : 50);
const at = (brg, km) => {
  const a = brg * Math.PI / 180, d = km * 1000;
  return { lat: rep.lat + d * Math.cos(a) / 111320, lon: rep.lon + d * Math.sin(a) / (111320 * Math.cos(rep.lat * Math.PI / 180)) };
};
// links all the way round, three bearings a sector clear of its edges
function ring(bias) {
  const out = [];
  for (let b = 2; b < 360; b += 10) {
    [4, 9, 16].forEach((km, j) => {
      const p = at(b, km), name = `n${b}-${j}`;
      const loss = M.pathProfile(rep, p.lat, p.lon, flat, 'repeater', null, { rxHeightM: M.antennaHeight({ public_key: name }), noField: true });
      const lossDb = loss.pathLossDb + (loss.clutterDb || 0);
      out.push({ public_key: name + 'ff', name, lat: p.lat, lon: p.lon, km, snr: 130 - lossDb + bias(b) + (j - 1) * 0.5, packets: 10 + j, heard_by: 'it' });
    });
  }
  return out;
}

test('sectors are centred on north, every 30°', () => {
  assert.strictEqual(X.sectorOf(0), 0);
  assert.strictEqual(X.sectorOf(14.9), 0);
  assert.strictEqual(X.sectorOf(15), 1);
  assert.strictEqual(X.sectorOf(350), 0);
  assert.strictEqual(X.sectorOf(270), 9);
  assert.strictEqual(X.sectorOf(-90), 9);
});

test('the pattern: distance and terrain taken out, one direction weak', () => {
  const x = X.analyse(rep, ring((b) => (b > 255 && b < 285 ? -6 : 0)), flat, M);
  assert.strictEqual(x.points.length, 108);
  x.sectors.forEach((s) => {
    assert.strictEqual(s.n, 9, 'nine links a sector');
    const want = s.k === 9 ? -6 : 0;
    assert.ok(Math.abs(s.med - want) < 0.6, `sector ${s.k}: ${s.med}`);
  });
  const vs = X.verdicts(x);
  const weak = vs.find((v) => v.cls === 'weak');
  assert.ok(weak && weak.label.startsWith('West'), JSON.stringify(vs.map((v) => [v.label, v.cls])));
  assert.ok(vs.filter((v) => v.cls === 'ok').length >= 1);
  assert.ok(/isn't the even omni/.test(X.againstModel(x, rep, M)), X.againstModel(x, rep, M));
});

test('even all the way round says so', () => {
  const x = X.analyse(rep, ring(() => 0), flat, M);
  const vs = X.verdicts(x);
  assert.strictEqual(vs.length, 1);
  assert.strictEqual(vs[0].label, 'All the way round');
  assert.strictEqual(vs[0].cls, 'ok');
  assert.ok(/within 1 dB of the omni, 2 dBi/.test(X.againstModel(x, rep, M)), X.againstModel(x, rep, M));
});

test('few links: hints and nobody to hear, not findings', () => {
  const links = ring(() => 0).filter((l) => l.name.startsWith('n2-') || l.name.startsWith('n12-') || l.name.startsWith('n22-') || l.name === 'n182-0');
  const x = X.analyse(rep, links, flat, M);
  assert.strictEqual(x.sectors[0].n, 6);
  assert.ok(x.sectors[0].med != null);
  assert.strictEqual(x.sectors[6].n, 1);
  assert.strictEqual(x.sectors[6].med, null);
  assert.ok(x.sectors[6].hint != null);
  assert.strictEqual(X.sectorClass(x.sectors[6]), 'few');
  assert.strictEqual(X.sectorClass(x.sectors[3]), 'few');
  const few = X.verdicts(x).filter((v) => v.cls === 'few');
  assert.strictEqual(few.length, 1, 'the thin directions run together');
  assert.ok(/1 neighbour that way \(n182-0\)/.test(X.verdictText(few[0], 50)), X.verdictText(few[0], 50));
  const html = X.polarSvg(x, { name: 'Middle' });
  assert.ok((html.match(/class="mmx-none"/g) || []).length === 9, 'nine empty sectors hatched');
  assert.ok(/class="mmx-hint"/.test(html));
  assert.ok(/role="img" aria-label="How Middle hears/.test(html));
});

test('links with no terrain under them are left out', () => {
  const x = X.analyse(rep, ring(() => 0).slice(0, 3), () => NaN, M);
  assert.strictEqual(x, null);
});

test('the skyline: flat ground falls away, a ridge stands up', () => {
  const h0 = X.horizon(rep, flat, M, { stepDeg: 10, maxKm: 20 });
  assert.strictEqual(h0.angle.length, 36);
  assert.ok(Array.from(h0.angle).every((a) => a < 0), 'flat: below level all round');
  assert.strictEqual(Math.round(h0.h0), 60);
  const h = X.horizon(rep, ridge, M, { stepDeg: 10, maxKm: 20 });
  assert.ok(h.angle[9] > 7.5 && h.angle[9] < 8.6, `east: ${h.angle[9]}`);
  assert.ok(Math.abs(h.distM[9] - 2700) < 150, `the ridge's near side, ${h.distM[9]}`);
  assert.ok(h.angle[27] < 0, 'west: open');
});

test('neighbours behind the ridge, and in sight', () => {
  const e = at(90, 8), w = at(270, 8);
  const behind = X.sight(rep, { public_key: 'e1', lat: e.lat, lon: e.lon, km: 8, brg: 90 }, ridge, M);
  const clear = X.sight(rep, { public_key: 'w1', lat: w.lat, lon: w.lon, km: 8, brg: 270 }, ridge, M);
  assert.strictEqual(behind.clear, false);
  assert.ok(Math.abs(behind.ridgeKm - 2.7) < 0.2, String(behind.ridgeKm));
  assert.strictEqual(clear.clear, true);
  assert.strictEqual(clear.ridgeKm, null);
  const x = X.analyse(rep, ring(() => 0), ridge, M);
  const svg = X.horizonSvg(X.horizon(rep, ridge, M, { stepDeg: 2, maxKm: 20 }), [Object.assign(behind, { key: 'e1', name: 'East', km: 8, packets: 5 }), Object.assign(clear, { key: 'w1', name: 'West', km: 8, packets: 9 })], x, { name: 'Middle' });
  assert.ok(/1 in sight, 1 behind the terrain/.test(svg), svg.slice(0, 300));
  assert.ok(/mmx-mark is-behind/.test(svg) && /mmx-mark is-clear/.test(svg));
  assert.strictEqual((svg.match(/class="mmx-band /g) || []).length, 13, 'twelve sectors, north split over both ends');
});

test('the card: verdicts, the table and the horizon text', () => {
  const x = X.analyse(rep, ring((b) => (b > 255 && b < 285 ? -6 : 0)), ridge, M);
  const html = X.patternHtml({ x, rep: Object.assign({ near: 'Rainier View' }, rep), M, dots: true, repGround: 50 });
  assert.ok(/Weaker than expected/.test(html));
  assert.ok(/Furthest from expected/.test(html));
  assert.strictEqual((html.match(/<tr><td>/g) || []).length, 8);
  assert.ok(/Rainier View · 108 neighbours/.test(html));
  const hz = X.horizonHtml({ x, rep, M, elevAt: ridge, h: X.horizon(rep, ridge, M, { stepDeg: 5, maxKm: 20 }) });
  assert.ok(/neighbours in sight of the antenna/.test(hz));
  assert.ok(/Heard though behind the terrain/.test(hz));
  assert.ok(/60 m<\/div><div class="mm-ins-label">antenna above sea level \(50 m ground \+ 10 m up\)/.test(hz), hz.slice(0, 2000));
});

test('the pattern to use, and the button to use it in the Lab', () => {
  const x = X.analyse(rep, ring((b) => (b > 255 && b < 285 ? -6 : 0)), flat, M);
  const p = X.patternOf(x);
  assert.strictEqual(p.length, 12);
  assert.ok(Math.abs(p[9] + 6) < 0.6 && Math.abs(p[0]) < 0.6);
  const few = X.patternOf(X.analyse(rep, ring(() => 0).filter((l) => l.name.startsWith('n2-')), flat, M));
  assert.strictEqual(few[0], 0, 'three links: judged');
  assert.strictEqual(few[6], null, 'none: left to the model');
  const st = { x, rep, M, dots: true, repGround: 50 };
  assert.ok(!/data-mmx-use/.test(X.patternHtml(st)) && /Open MediaMeshLab/.test(X.patternHtml(st)), 'on its own: a link to the Lab');
  st.onUse = () => true;
  assert.ok(/data-mmx-use>Use this pattern in the Lab</.test(X.patternHtml(st)));
  st.used = rep.public_key;
  assert.ok(/Using its pattern above/.test(X.patternHtml(st)));
  assert.ok(/class="mmx-card mmx-card--bare"/.test(X.cardHtml(true)) && !/analytics-card/.test(X.cardHtml(true)));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
