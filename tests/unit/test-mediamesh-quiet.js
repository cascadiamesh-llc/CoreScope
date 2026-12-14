/* Unit tests for public/mediamesh-quiet.js (repeaters gone quiet). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-quiet.js'));
const Q = globalThis.MediaMeshQuiet;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh: repeaters gone quiet ===');

const now = Date.parse('2026-12-09T12:00:00Z');
const data = {
  days: 60, counted: 33,
  repeaters: [
    { public_key: 'aa11', name: 'Air <Hill>', near: 'Ballard, Seattle', last_seen: '2026-12-07T06:00:00Z', source: 'relayed', heard_at: '2026-12-09T10:00:00Z' },
    { public_key: 'bb22', name: 'Off', last_seen: '2026-12-01T12:00:00Z', source: 'status', off: true, heard_at: '2026-12-09T11:00:00Z' },
    { public_key: 'cc33', name: 'Down', last_seen: '2026-11-20T12:00:00Z', source: 'heard', heard_at: '2026-11-20T12:00:00Z' },
    { public_key: 'dd44', last_seen: '2026-12-05T12:00:00Z', source: 'relayed' },
  ],
};

test('what became of each', () => {
  assert.deepStrictEqual(data.repeaters.map((r) => Q.stateOf(r, now)), ['air', 'off', 'silent', 'silent']);
  // heard, but not since its last MediaMesh sign: no news either way
  assert.strictEqual(Q.stateOf({ last_seen: '2026-12-09T11:00:00Z', heard_at: '2026-12-09T10:00:00Z' }, now), 'silent');
  assert.strictEqual(Q.stateText(data.repeaters[0], now), 'Still on the air, heard 2h ago');
  assert.strictEqual(Q.stateText(data.repeaters[2], now), 'Silent everywhere since 19d ago');
  assert.strictEqual(Q.stateText(data.repeaters[3], now), 'Silent everywhere');
});

test('when it stopped counting, and the week\'s drop-outs', () => {
  assert.strictEqual(Q.droppedAt(data.repeaters[0]), Date.parse('2026-12-09T06:00:00Z'));
  assert.strictEqual(Q.droppedAt(data.repeaters[1]), Date.parse('2026-12-08T12:00:00Z'));
  // the server's own time wins
  assert.strictEqual(Q.droppedAt({ dropped_at: '2026-12-05T01:00:00Z', last_seen: '2026-12-01T00:00:00Z', source: 'heard' }), Date.parse('2026-12-05T01:00:00Z'));
  const s = Q.summary(data, now);
  assert.strictEqual(s.week, 3); // cc33 stopped counting on Nov 27
  assert.deepStrictEqual([s.air, s.silent, s.off], [1, 2, 1]);
});

test('the card escapes names and links each node', () => {
  const h = Q.bodyHtml(data, now);
  assert.ok(h.includes('Air &lt;Hill&gt;') && !h.includes('<Hill>'));
  assert.ok(h.includes('href="#/nodes/aa11"'));
  assert.ok(h.includes('>Ballard<'));
  assert.ok(h.includes('beside 33 counted now'));
  assert.ok(h.includes('dd44'.slice(0, 8)));
  assert.ok(Q.bodyHtml({ repeaters: [] }, now).includes('in the last week'));
});

test('wired into the overview, last', () => {
  assert.ok(pub('index.html').includes('mediamesh-quiet.js'));
  const a = pub('analytics.js');
  assert.ok(a.indexOf('MediaMeshQuiet.cardHtml') > a.indexOf('ObserverSetup.cardHtml({ mediamesh: true })'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
