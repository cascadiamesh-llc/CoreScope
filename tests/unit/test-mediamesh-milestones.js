/* Milestones (public/mediamesh-milestones.js). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-milestones.js'));
const M = globalThis.MediaMeshMilestones;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh milestones ===');

const d = {
  milestones: [
    { id: 'hop:41.2', kind: 'hop', value: 41.2, at: '2026-12-06T18:00:00Z', detail: { from: 'Queen Anne <QA>', to: 'Tiger Mtn 🌲', prev: '36.8' } },
    { id: 'place:rainier valley', kind: 'place', value: 1, at: '2026-12-05T18:00:00Z', detail: { place: 'Rainier Valley', kind: 'photo' }, posted: '2026-12-05T19:00:00Z' },
    { id: 'day:2026-11-29', kind: 'day', value: 1904, at: '2026-11-30T07:59:00Z', detail: { day: '2026-11-29', prev: '1500' } },
    { id: 'hops:7', kind: 'hops', value: 7, at: '2026-11-20T18:00:00Z', detail: { kind: 'voice', near: 'Bothell, WA' } },
  ],
  near: [{ kind: 'hop', best: 39.4, record: 41.2, detail: { from: 'A', to: 'B' } }, { kind: 'day', best: 1712, record: 1904 }],
};
const mm = { repeaters: Array.from({ length: 11 }, (_, i) => ({ first_seen: new Date(Date.UTC(2026, 9, 1 + i)).toISOString() })) };

test('repeater counts reached, dated by first-seen', () => {
  const r = M.repeaterMarks(mm);
  assert.deepStrictEqual(r.map((x) => x.value), [5, 10]);
  assert.strictEqual(r[1].at, '2026-10-10T00:00:00.000Z');
});

test('posts fit in one message and say what happened', () => {
  d.milestones.concat(M.repeaterMarks(mm)).forEach((m) => assert.ok(M.postText(m).length <= M.POST_MAX, M.postText(m)));
  assert.strictEqual(M.postText(d.milestones[0]), 'MediaMesh milestone: a new longest hop, 41.2 km from Queen Anne <QA> to Tiger Mtn 🌲 (was 36.8 km). analyzer.cascadiamesh.org');
  assert.ok(M.postText(d.milestones[1]).includes('Rainier Valley is on MediaMesh, with its first photo heard whole.'));
  assert.ok(M.postText(d.milestones[3]).includes('a voice clip heard whole over 7 hops, the most yet.'));
  const long = M.postText({ kind: 'place', value: 1, detail: { place: 'x'.repeat(200) } });
  assert.ok(long.length <= M.POST_MAX && long.endsWith('…'));
});

test('the card: newest four, the picked one\'s post, close to a record, escaped', () => {
  const h = M.bodyHtml(d, mm, null, false);
  assert.strictEqual((h.match(/data-mmm-pick=/g) || []).length, 4);
  assert.ok(h.includes('data-mmm-pick="hop:41.2" aria-pressed="true"'));
  assert.ok(h.includes('Queen Anne &lt;QA&gt;') && !h.includes('<QA>'));
  assert.ok(h.includes('39.4 km of 41.2 km') && h.includes('1,712 of 1,904 clips') && h.includes('Today so far'));
  assert.ok(!h.includes('data-mmm-posted'), 'only the team marks posted');
  assert.ok(h.includes('<h4>Earlier</h4>'), 'repeater counts go below');
  const team = M.bodyHtml(d, mm, 'place:rainier valley', true);
  assert.ok(team.includes('data-mmm-posted="place:rainier valley" data-on="0"') && team.includes('posted'));
  assert.ok(M.bodyHtml({ milestones: [] }, {}, null, false).includes('No milestones yet'));
  assert.ok(M.headline(d.milestones[0]).includes('<strong>41.2 km</strong>'));
});

test('on the overview after Who\'s out there; the banner takes the newest', () => {
  const an = pub('analytics.js');
  const people = an.indexOf('MediaMeshPeople.cardHtml()'), card = an.indexOf('MediaMeshMilestones.cardHtml()');
  assert.ok(card > people && card < an.indexOf('MediaMeshJourney.cards().travel'));
  assert.ok(an.includes('MediaMeshMilestones.init(el, mm,') && an.includes('MediaMeshMilestones.headline(ms)'));
  assert.ok(pub('index.html').includes('mediamesh-milestones.js'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
