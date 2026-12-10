/* Unit tests for public/mediamesh-newest.js (newest repeaters). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-newest.js'));
const N = globalThis.MediaMeshNewest;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh: newest repeaters ===');

const now = Date.parse('2026-12-10T16:00:00Z');
const iso = (days) => new Date(now - days * 86400000).toISOString();
const mm = { repeaters: [
  { public_key: 'old1', name: 'Old', first_seen: iso(90) },
  { public_key: 'new1', name: 'Fresh <One>', near: 'Ballard, Seattle', first_seen: iso(2), media_relayed_7d: 40, media_clips_7d: 3, media_clips_estimated_7d: 1 },
  { public_key: 'mid1', name: 'Mid', first_seen: iso(12), media_relayed_7d: 1 },
  { public_key: 'none', name: 'Unknown start' },
] };
for (let i = 0; i < 12; i++) mm.repeaters.push({ public_key: 'x' + i, first_seen: iso(40 + i) });

test('newest first; all of the last 30 days and at least 10', () => {
  const n = N.newest(mm, now);
  assert.deepStrictEqual(n.rows.slice(0, 3).map((x) => x.r.public_key), ['new1', 'mid1', 'x0']);
  assert.strictEqual(n.rows.length, 10);
  assert.strictEqual(n.week, 1);
  assert.strictEqual(n.month, 2);
  assert.strictEqual(n.counted, 16);
  const many = { repeaters: Array.from({ length: 14 }, (_, i) => ({ public_key: 'r' + i, first_seen: iso(i) })) };
  assert.strictEqual(N.newest(many, now).rows.length, 14);
});

test('relayed this week', () => {
  assert.strictEqual(N.relayedText(mm.repeaters[1]), '40 packets · about 3 clips');
  assert.strictEqual(N.relayedText(mm.repeaters[2]), '1 packet');
  assert.strictEqual(N.relayedText({}), 'none yet');
});

test('the card escapes names and links each node', () => {
  const h = N.cardHtml(mm, now);
  assert.ok(h.includes('id="mmNewestCard"'));
  assert.ok(h.includes('Fresh &lt;One&gt;') && !h.includes('<One>'));
  assert.ok(h.includes('href="#/nodes/new1"') && h.includes('>Ballard<'));
  assert.ok(h.includes('2d ago'));
  assert.strictEqual(N.cardHtml({ repeaters: [] }, now), '');
});

test('wired into the overview, just above gone quiet', () => {
  assert.ok(pub('index.html').includes('mediamesh-newest.js'));
  const a = pub('analytics.js');
  const i = a.indexOf('MediaMeshNewest.cardHtml(mm)');
  assert.ok(i > 0 && i < a.indexOf('MediaMeshQuiet.cardHtml()'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
