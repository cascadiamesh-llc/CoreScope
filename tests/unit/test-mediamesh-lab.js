/* Unit tests for public/mediamesh-lab.js: MediaMeshLab. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-coverage.js'));
require(path.join(__dirname, '../../public/mediamesh-lab.js'));
const L = globalThis.MediaMeshLab;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

console.log('\n=== MediaMeshLab ===');

// a ring 0-1-2-3-0 with a tail 3-4
const adj = L.adjacency(5, [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [1, 1]]);
const all = [true, true, true, true, true];

test('hops and routes between repeaters', () => {
  assert.deepStrictEqual(L.hopsFrom(adj, all, 0), [0, 1, 2, 1, 2]);
  assert.deepStrictEqual(L.hopsFrom(adj, [true, true, true, false, true], 0), [0, 1, 2, -1, -1]);
  const r = L.routes(adj, all, all);
  assert.deepStrictEqual(r, { pairs: 10, ok: 10, medianHops: 2 });
  const cut = L.routes(adj, [true, true, true, false, true], [true, true, true, false, true]);
  assert.strictEqual(cut.pairs, 6);
  assert.strictEqual(cut.ok, 3, 'the tail is cut off');
});

test('path hashes: a repeater only when exactly one starts so', () => {
  const placed = [{ public_key: '1ea5e195aa' }, { public_key: '1ffbd69abb' }, { public_key: 'fc1ce02acc' }];
  assert.strictEqual(L.hopIndex(placed, '1EA5'), 0);
  assert.strictEqual(L.hopIndex(placed, '1F'), 1);
  assert.strictEqual(L.hopIndex(placed, '1'), -1, 'more than one');
  assert.strictEqual(L.hopIndex(placed, 'abcd'), -1);
});

test('a clip replayed: as it went, the other way round, or lost and why', () => {
  const placed = ['aa', 'bb', 'cc', 'dd', 'ee'].map((k) => ({ public_key: k + '000000', name: k.toUpperCase() }));
  const clip = { path: ['AA', 'BB', 'CC'], hops: 3 };
  assert.deepStrictEqual(L.replayClip(clip, placed, adj, all), { ok: true, hops: 3, way: [0, 1, 2], reason: '' });
  const round = L.replayClip(clip, placed, adj, [true, false, true, true, true]);
  assert.deepStrictEqual(round, { ok: true, hops: 3, way: [0, 3, 2], reason: 'rerouted' });
  assert.ok(L.reasonText(round, placed, clip).includes('AA → DD → CC'));
  assert.strictEqual(L.replayClip(clip, placed, adj, [false, true, true, true, true]).reason, 'first-down');
  assert.strictEqual(L.replayClip(clip, placed, adj, [true, true, false, true, true]).reason, 'last-down');
  assert.strictEqual(L.replayClip({ path: ['AA', 'DD', 'EE'] }, placed, adj, [true, true, true, false, true]).reason, 'no-way');
  const unk = L.replayClip({ path: ['AA', 'ZZ'], hops: 2 }, placed, adj, all);
  assert.strictEqual(unk.ok, null);
  assert.ok(L.reasonText(unk, placed, { path: ['AA', 'ZZ'] }).includes("can't tell"));
});

test('repeaters that could join: not on MediaMesh, repeaters only, by name, those without a position marked', () => {
  const nodes = [
    { public_key: 'BB22aa', name: 'Zed Hill', role: 'repeater', lat: 47.6, lon: -122.3 },
    { public_key: 'aa11ff', name: 'On MediaMesh', role: 'repeater', lat: 47.5, lon: -122.2 },
    { public_key: 'cc33', name: 'Alpha <Ridge>', role: 'repeater', lat: null, lon: null },
    { public_key: 'dd44', name: 'Somebody', role: 'companion', lat: 47.6, lon: -122.3 },
    { public_key: 'ee55', name: 'Null Island', role: 'repeater', lat: 0, lon: 0 },
  ];
  const c = L.candidates(nodes, ['AA11FF']);
  assert.deepStrictEqual(c.map((r) => [r.name, r.placed]), [['Alpha <Ridge>', false], ['Null Island', false], ['Zed Hill', true]]);
  const h = L.candidatesHtml(c, 'a');
  assert.strictEqual((h.match(/data-mml-add=/g) || []).length, 1, 'only one with a position can be picked');
  assert.ok(h.includes('data-mml-add="BB22aa"') && h.includes('Alpha &lt;Ridge&gt;') && !h.includes('<Ridge>') && h.includes('no position'));
  assert.ok(L.candidatesHtml([], '<x>').includes('&lt;x&gt;'), 'the query is escaped');
  assert.deepStrictEqual(L.candidates(null, []), []);
});

test('the page adds several: from the map or found by name, each at its own height, each with an X', () => {
  const src = pub('mediamesh-lab.js');
  assert.ok(src.includes("'/api/nodes?role=repeater&limit=25&search='"));
  assert.ok(src.includes('Or add one or several of the repeaters already up, not on MediaMesh yet.'));
  assert.ok(src.indexOf('<h2>Add a repeater</h2>') < src.indexOf('>On MediaMesh</h2>'), 'Add a repeater comes first');
  assert.ok(src.includes('addPlan(r.lat, r.lon, { name: r.name, public_key: r.public_key })') && src.includes('addPlan(e.latlng.lat, e.latlng.lng, null)'));
  assert.ok(src.includes('plans.push(p)') && src.includes('M.plansGainKm2('), 'a list of them, their area counted together');
});

test('added repeaters: a line each with its links, its own antenna height and an X', () => {
  const plans = [
    { id: 1, name: 'Planned repeater 1', as: null, heightM: 15, state: '', links: [{ rep: { name: 'A' } }, { rep: { name: 'B' } }, { rep: { name: 'C' } }, { rep: { name: 'D' } }] },
    { id: 2, name: 'Tree <house>', as: { name: 'Tree <house>', public_key: '7e0ce8e9aa' }, heightM: 10, state: 'working', links: [] },
  ];
  const h = L.addedHtml(plans);
  assert.ok(h.includes('Added · 2'));
  assert.strictEqual((h.match(/data-mml-remove="/g) || []).length, 2);
  assert.ok(h.includes('data-mml-height="1"') && h.includes('value="15"') && h.includes('value="10"'), 'each its own height');
  assert.ok(h.includes('aria-label="Remove Tree &lt;house&gt;"') && !h.includes('<house>'), 'escaped');
  assert.strictEqual(L.planNote(plans[0]), 'Placed on the map · links to A, B, C and 1 more');
  assert.strictEqual(L.planNote(plans[1]), 'Already up · 7e0ce8e9 · working out its links…');
  assert.ok(L.planNote({ links: [], state: '' }).includes('stand on its own'));
  assert.ok(L.planNote({ state: 'no-terrain' }).includes("can't be worked out"));
  assert.ok(L.addedHtml([]).includes('None yet.'));
});

test('search results: one already added says so instead of offering Add', () => {
  const c = L.candidates([{ public_key: 'AA11', name: 'One', lat: 47.6, lon: -122.3 }, { public_key: 'bb22', name: 'Two', lat: 47.6, lon: -122.3 }], []);
  const h = L.candidatesHtml(c, 'o', new Set(['aa11']));
  assert.ok(!h.includes('data-mml-add="AA11"') && h.includes('data-mml-add="bb22"') && h.includes('>Added<'));
});

test('take down: an X by each MediaMesh repeater; those taken down above, crossed out, with Bring back', () => {
  const placed = [{ name: 'Rainier View', near: 'Seattle, WA' }, { name: 'First <Hill>' }, { name: 'Kremwerk' }];
  const h = L.repListHtml(placed, [false, false, true], '');
  assert.ok(h.includes('Taken down · 1') && h.includes('data-mml-up="2"') && h.includes('Bring back'));
  assert.ok(h.includes('On MediaMesh · 2') && h.includes('data-mml-down="0"') && h.includes('data-mml-down="1"') && !h.includes('data-mml-down="2"'));
  assert.ok(h.includes('aria-label="Take down First &lt;Hill&gt;"'));
  assert.ok(h.indexOf('Taken down') < h.indexOf('On MediaMesh'));
  const f = L.repListHtml(placed, [false, false, true], 'seattle');
  assert.ok(f.includes('data-mml-down="0"') && !f.includes('data-mml-down="1"') && f.includes('data-mml-up="2"'), 'the search filters those up; taken down stay');
  assert.ok(L.repListHtml(placed, [false, false, false], 'zzz').includes('None by that name.'));
});

test('wiring: the page, the script, the link from the MediaMesh tab, colours from variables', () => {
  assert.ok(pub('index.html').includes('<script src="mediamesh-lab.js?v=__BUST__"></script>'));
  assert.ok(pub('app.js').includes("'mediamesh-lab': 'MediaMeshLab'"));
  assert.ok(pub('analytics.js').includes('href="#/mediamesh-lab"'));
  const css = pub('style.css').match(/\.mml-[^{]*\{[^}]*\}/g) || [];
  assert.ok(css.length > 15);
  for (const r of css) assert.ok(!/(^|[;{\s])(color|background):\s*#/i.test(r), 'a fixed colour: ' + r.slice(0, 60));
});

test('antenna and power: closed by default, opened under the repeater by its button, one at a time', () => {
  const M = globalThis.MediaMeshCoverage;
  const plans = [{ id: 1, name: 'Plan <A>', lat: 47.6, lon: -122.3, heightM: 25, tune: { antenna: 'yagi', gainDbi: 11, bearingDeg: 40 }, links: [] }, { id: 2, name: 'Plan B', lat: 47.6, lon: -122.3, heightM: 10, tune: null, links: [] }];
  const closed = L.addedHtml(plans, null, M);
  assert.ok(!closed.includes('data-mml-panel') && closed.includes('data-mml-tune="p1" aria-expanded="false"') && closed.includes('data-mml-height="1"'), 'closed, the height in the row');
  assert.ok(closed.includes('Yagi 11 dBi toward 40° · 22 dBm') && !closed.includes('Omni 2 dBi'), 'the summary only once changed');
  const open = L.addedHtml(plans, 'p1', M);
  assert.strictEqual((open.match(/data-mml-panel=/g) || []).length, 1, 'one open');
  assert.ok(open.includes('data-mml-panel="p1"') && open.includes('aria-expanded="true"') && open.includes('Pointing toward (50° beam)'));
  assert.ok(open.includes('data-mml-ant="yagi" aria-pressed="true"') && open.includes('32.0 dBm') && !open.includes('data-mml-reset'), 'EIRP; no reset for an added one');
  assert.ok(!open.includes('36 dBm'), 'no legal warning');
  const omni = L.tunePanelHtml(M, 'r0', { lat: 47.6, lon: -122.3 }, null, true);
  assert.ok(omni.includes('model\'s guess') && omni.includes('data-mml-reset="r0"') && !omni.includes('Pointing toward'), 'an existing one starts as the model\'s guess');
  assert.ok(omni.includes('value="22" data-mml-field="txDbm"') && omni.includes('22 dBm (158 mW)'));
  assert.ok(omni.includes('max="37"') && omni.includes('37 dBm (5 W)'), 'up to 5 W');
  assert.ok(!omni.includes('data-mml-ant="measured"'), 'Measured only with an X-ray pattern');
  const pat = [0, null, null, -6, null, null, 4, null, null, 2, null, null];
  const withX = L.tunePanelHtml(M, 'r0', { lat: 47.6, lon: -122.3 }, null, true, pat);
  assert.ok(withX.includes('data-mml-ant="measured" aria-pressed="false"'), 'offered once measured');
  const usedX = L.tunePanelHtml(M, 'r0', { lat: 47.6, lon: -122.3 }, { antenna: 'measured', pattern: pat }, true);
  assert.ok(usedX.includes('data-mml-ant="measured" aria-pressed="true"') && usedX.includes('Antenna X-ray'), 'in use');
  assert.strictEqual(L.tuneSummary(M, { lat: 47.6, lon: -122.3 }, { antenna: 'measured', pattern: pat }), 'Measured pattern 2 dBi · 22 dBm');
  const lab = pub('mediamesh-lab.js');
  assert.ok(lab.includes('<h2>Antenna X-ray</h2>') && lab.indexOf('id="mmlWind"') < lab.indexOf('id="mmlXray"'), 'under the wind tunnel');
});

test('MediaMesh repeaters: their height in the row (the owner\'s where known), antenna and power to open', () => {
  const M = globalThis.MediaMeshCoverage;
  const known = M.KNOWN_HEIGHTS[0];
  const placed = [{ name: 'Known', public_key: known.key + '00', lat: 47.6, lon: -122.3 }, { name: 'Plain', public_key: 'ffff00', lat: 47.6, lon: -122.3 }];
  const h = L.repListHtml(placed, [false, false], '', { M, tunes: [null, { txDbm: 30 }], openKey: 'r1' });
  assert.ok(h.includes(`value="${M.knownHeightM(placed[0])}" data-mml-rheight="0"`), 'a known height');
  assert.ok(h.includes('value="10" data-mml-rheight="1"'));
  assert.ok(h.includes('data-mml-panel="r1"') && !h.includes('data-mml-panel="r0"') && h.includes('mml-changed'));
  const src = pub('mediamesh-lab.js');
  assert.ok(src.includes('M.knownHeightM(as)'), 'an added repeater starts at its owner\'s height');
  assert.ok(src.includes("m.on('click', () => { openTune('r' + i, true)"), 'a click on the map opens it');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
