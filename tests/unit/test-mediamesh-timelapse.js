/* Unit tests for public/mediamesh-timelapse.js: the growth video. */
'use strict';
const assert = require('assert');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-coverage.js'));
require(path.join(__dirname, '../../public/mediamesh-timelapse.js'));
const T = globalThis.MediaMeshTimelapse;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

console.log('\n=== Mesh growth time-lapse ===');

const DAY = 86400000;
const t0 = Date.parse('2026-10-20T00:00:00Z');
// a 10 × 10 grid over a degree; two repeaters' rasters overlapping in a corner
const cov = {
  width: 10, height: 10, bounds: { north: 48, south: 47, west: -123, east: -122 },
  water: Uint8Array.from({ length: 100 }, (_, i) => (i % 10 === 9 ? 1 : 0)),
  rasters: [
    { row0: 0, col0: 0, w: 4, h: 4, data: Int16Array.from({ length: 16 }, () => 30) },
    { row0: 2, col0: 2, w: 4, h: 4, data: Int16Array.from({ length: 16 }, (_, k) => (k === 15 ? -50 : 20)) },
  ],
  reps: [{ lat: 47.8, lon: -122.85, first_seen: '2026-10-20T10:00:00Z' }, { lat: 47.6, lon: -122.65, first_seen: '2026-11-01T10:00:00Z' }],
};
const times = cov.reps.map((r) => Date.parse(r.first_seen));

test('each cell lit when its first repeater joined', () => {
  const f = T.firstCovered(cov, times, t0);
  assert.strictEqual(f[0], times[0]);
  assert.strictEqual(f[2 * 10 + 2], times[0], 'the overlap: the earlier one');
  assert.strictEqual(f[5 * 10 + 5], Infinity, 'below the margin: not covered');
  assert.strictEqual(f[4 * 10 + 4], times[1]);
  assert.strictEqual(f[9 * 10 + 9], Infinity);
  const unknown = T.firstCovered(cov, [NaN, times[1]], t0);
  assert.strictEqual(unknown[0], t0, 'no first-seen: from the start');
});

test('area counts up, land only', () => {
  const f = T.firstCovered(cov, times, t0);
  const a = T.areaTimes(cov, f);
  assert.strictEqual(a.length, 16 + 16 - 4 - 1);
  assert.strictEqual(T.countUpTo(a, times[0] - 1), 0);
  assert.strictEqual(T.countUpTo(a, times[0]), 16);
  assert.strictEqual(T.countUpTo(a, times[1] + DAY), 27);
});

test('the box takes in the coverage and fits the frame', () => {
  const f = T.firstCovered(cov, times, t0);
  const b = T.fitBox(cov, f, cov.reps, 1080 / 1000);
  const k = Math.cos(((b.north + b.south) / 2) * Math.PI / 180);
  assert.ok(Math.abs((b.east - b.west) * k / (b.north - b.south) - 1.08) < 1e-9, 'its shape');
  assert.ok(b.north >= 47.95 && b.south <= 47.45 && b.west <= -123 && b.east >= -122.4);
  assert.strictEqual(T.fitBox(cov, new Float64Array(100).fill(Infinity), [], 1), null);
});

test('layouts for each size', () => {
  Object.values(T.FORMATS).forEach((fm) => {
    const l = T.layout(fm.w, fm.h);
    assert.ok(l.map.w > 0 && l.map.h > 0 && l.map.x + l.map.w <= fm.w && l.map.y + l.map.h <= fm.h, fm.label);
    if (!l.wide) assert.ok(l.foot.y > l.map.y + l.map.h, 'figures under the map');
  });
  assert.strictEqual(T.layout(1920, 1080).wide, true);
});

test('the timeline: holds, then eases through the days', () => {
  const tl = T.timeline(times, times[1] + 10 * DAY, 12);
  assert.strictEqual(tl.start, t0);
  assert.strictEqual(tl.total, 1.5 + 12 + 3.5);
  assert.strictEqual(tl.at(0), tl.start);
  assert.strictEqual(tl.at(1.5), tl.start);
  assert.strictEqual(tl.at(13.5), tl.end);
  assert.strictEqual(tl.at(17), tl.end);
  assert.ok(Math.abs(tl.at(7.5) - (tl.start + tl.end) / 2) < 1000, 'half way at the middle');
  assert.strictEqual(T.timeline([NaN], Date.now(), 10), null);
  assert.strictEqual(T.growSeconds(5), 10);
  assert.strictEqual(T.growSeconds(45), 15);
  assert.strictEqual(T.growSeconds(400), 24);
});

test('MP4 when the browser records it, WebM otherwise', () => {
  assert.strictEqual(T.pickMime((m) => m === 'video/mp4' || m.startsWith('video/webm')), 'video/mp4');
  assert.strictEqual(T.pickMime((m) => m === 'video/webm;codecs=vp9'), 'video/webm;codecs=vp9');
  assert.strictEqual(T.pickMime(() => false), '');
});

test('the terrain shaded and each pixel knows when it lit', () => {
  const f = T.firstCovered(cov, times, t0);
  cov._first = f;
  const box = { north: 48, south: 47, west: -123, east: -122 };
  const p = T.prepare(cov, (lat, lon) => (lon > -122.15 ? 0 : 100 + (48 - lat) * 300), box, { w: 20, h: 20 }, T.THEMES.cascadia);
  assert.strictEqual(p.px.length, 400);
  assert.strictEqual(p.px[0], times[0]);
  assert.strictEqual(p.px[19], Infinity);
  assert.deepStrictEqual(Array.from(p.base.slice(19 * 4, 19 * 4 + 4)), [16, 30, 58, 255], 'water');
});

test('the panel offers each size and both colour schemes', () => {
  const h = T.panelHtml({ format: 'story', theme: 'cascadia' });
  assert.strictEqual((h.match(/name="mmtFormat"/g) || []).length, 3);
  assert.ok(/value="story" checked/.test(h));
  assert.ok(/1080 × 1920/.test(h) && /YouTube/.test(h) && /CascadiaMesh/.test(h) && /MediaMesh pink/.test(h));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
