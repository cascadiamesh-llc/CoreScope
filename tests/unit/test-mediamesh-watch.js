/* Unit tests for public/mediamesh-watch.js (where MediaMesh is unwatched). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-watch.js'));
const W = globalThis.MediaMeshWatch;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh: where it is unwatched ===');

const data = {
  days: 7, earKm: 8, relayed: 300, watched: 120, ambiguous: 12,
  repeaters: [
    { public_key: 'aa11', name: 'Blind <Hill>', lat: 47.6, lon: -122.3, relayed: 100, watched: 0, unseen: 100, observers: 0 },
    { public_key: 'bb22', name: 'Thin', lat: 47.61, lon: -122.31, relayed: 100, watched: 10, unseen: 90, observers: 1 },
    { public_key: 'cc33', name: 'Well', lat: 47.7, lon: -122.2, relayed: 100, watched: 110, unseen: 0, observers: 3 },
    { public_key: 'dd44', name: 'Quiet', relayed: 2, watched: 0, unseen: 2, observers: 0 },
  ],
  spot: { public_key: 'aa11', name: 'Blind <Hill>', lat: 47.6, lon: -122.3, unseen: 190, covers: ['Blind <Hill>', 'Thin'] },
};
const mm = { repeaters: [{ public_key: 'AA11', near: 'Ballard, Seattle' }] };

test('how well a repeater is watched', () => {
  assert.deepStrictEqual(data.repeaters.map(W.watchClass), ['blind', 'thin', 'well', 'blind']);
  assert.strictEqual(W.watchClass({ relayed: 10, watched: 4 }), 'some');
  assert.strictEqual(W.watchClass({ relayed: 0, watched: 0 }), 'well');
});

test('the summary: share heard first-hand, and repeaters nobody hears (5 relays or more)', () => {
  const s = W.summary(data);
  assert.strictEqual(s.share, 0.4);
  assert.deepStrictEqual(s.blind.map((r) => r.public_key), ['aa11']);
  assert.strictEqual(W.nearOf('aa11', mm), 'Ballard');
});

test('the card: tiles, the spot with its place and the observer link, escaped names', () => {
  const h = W.bodyHtml(data, mm);
  assert.ok(h.includes('<strong>40%</strong>') && h.includes('repeater no observer heard directly, of 4'));
  assert.ok(h.includes('Blind &lt;Hill&gt;') && !h.includes('<Hill>'));
  assert.ok(h.includes('(Ballard)') && h.includes('<strong>190</strong>') && h.includes('data-mm-obs-setup-go'));
  assert.ok(h.includes('12 relays by hashes several repeaters share'));
  assert.ok(h.includes('0 of 100 heard first-hand · 0 observers') && h.includes('mmu--blind'));
  assert.ok(W.bodyHtml({ repeaters: [] }).includes('No relays'));
  assert.ok(W.spotHtml(null).includes('Every repeater'));
});

test('at the bottom of the overview, just above Help observe MediaMesh', () => {
  const an = pub('analytics.js');
  const card = an.indexOf('MediaMeshWatch.cardHtml()');
  assert.ok(card > an.indexOf('<h3>MediaMesh observers</h3>') && card < an.indexOf('id="mmObserverSetup"'));
  assert.ok(an.includes('MediaMeshWatch.init(el, mm)'));
  assert.ok(pub('index.html').includes('mediamesh-watch.js'));
  assert.ok(W.cardHtml().includes('id="mmWatchCard"'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
