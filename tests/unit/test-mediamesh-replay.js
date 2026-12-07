/* The clip replay's piece grid and "What happened" (public/mediamesh-replay.js). */
'use strict';
const assert = require('assert');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-replay.js'));
const R = globalThis.MediaMeshReplay;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh replay: who heard which piece ===');

const t0 = Date.parse('2026-12-07T10:00:00Z');
const at = (s) => new Date(t0 + s * 1000).toISOString();
// 6 data pieces along aa11 → bb22 → cc33; the far end (obs F) hears through cc33.
// Pieces 3 and 5 (index 2, 4) are last passed on by bb22; bb22 holds each 3 s, cc33 1 s.
const pieces = [];
for (let i = 0; i < 6; i++) {
  const s = i * 2;
  const heard = [
    { observer: 'N', name: 'Near', at: at(s + 1), path: ['aa11'] },
    { observer: 'M', name: 'Mid', at: at(s + 4), path: ['aa11', 'bb22'] },
  ];
  if (i !== 2 && i !== 4) heard.push({ observer: 'F', name: 'Far', at: at(s + 5), path: ['aa11', 'bb22', 'cc33'] });
  pieces.push({ index: i, bytes: 150, heard });
}
pieces.push({ parity: true, index: 0, bytes: 150, heard: [{ observer: 'F', name: 'Far', at: at(14), path: ['aa11', 'bb22', 'cc33'] }] });
const log = {
  clip: { total: 6, outcome: 'parity', missing: [2, 4], rebuilt: [2], observer: 'F', observerName: 'Far <obs>', lastAt: at(15) },
  announcement: { at: at(0) },
  pieces,
  hops: { aa11: { name: 'Alpha' }, bb22: { name: 'Bravo' }, cc33: { name: 'Charlie' } },
};
const names = { aa11: 'Alpha', bb22: 'Bravo', cc33: 'Charlie' };
const name = (h) => names[h] || h;
const ev = R.replayEvents(log);

test('rows in path order, then the far end; a column per data piece', () => {
  const g = R.pieceGrid(log, ev.events);
  assert.deepStrictEqual(g.rows.map((r) => r.key), ['aa11', 'bb22', 'cc33', '@far']);
  assert.deepStrictEqual(g.cols, [0, 1, 2, 3, 4, 5]);
  assert.strictEqual(g.heard.aa11[0], 1);
  assert.strictEqual(g.heard['@far'][1], 7);
  assert.strictEqual(g.heard.cc33[2], undefined);
});

test('a lost piece is last heard where it was furthest along', () => {
  const g = R.pieceGrid(log, ev.events);
  assert.deepStrictEqual(R.lostAfter(g, [2, 4]), { 2: 1, 4: 1 });
});

test('how long each repeater held a piece', () => {
  const h = R.holdTimes(ev.events);
  assert.deepStrictEqual(h.map((x) => [x.hop, x.s]), [['bb22', 3], ['cc33', 1]]);
});

test('what happened: the loss, where it was last heard, the slowest hop, the far end', () => {
  const g = R.pieceGrid(log, ev.events);
  const w = R.whatHappened(log, ev.events, g, name, ev.t0);
  const text = w.map((x) => x.html).join(' | ');
  assert.ok(/Pieces 3 and 5<\/strong> last heard passed on by <strong>Bravo/.test(text), text);
  assert.ok(/Parity rebuilt 1 of them/.test(text), text);
  assert.ok(/<strong>Bravo<\/strong> held each piece about 3\.0 s/.test(text), text);
  assert.ok(/4 of 6 heard at Far &lt;obs&gt;, parity rebuilt the rest: whole/.test(text), text);
  assert.strictEqual(w[0].t, 1);
  assert.deepStrictEqual(R.whatHappened(Object.assign({}, log, { private: true }), ev.events, g, name, ev.t0), []);
});

test('the grid at a time: heard so far, crosses for the lost once it has ended', () => {
  const g = R.pieceGrid(log, ev.events);
  const lost = R.lostAfter(g, [2, 4]);
  const early = R.gridHtml(g, 1, false, lost, name);
  assert.strictEqual((early.match(/is-heard/g) || []).length, 1);
  assert.ok(!early.includes('is-lost'));
  const end = R.gridHtml(g, 99, true, lost, name);
  assert.strictEqual((end.match(/is-lost/g) || []).length, 4, 'pieces 3 and 5 at Charlie and the far end');
  assert.ok(end.includes('>Far end<') && end.includes('>Alpha<'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
