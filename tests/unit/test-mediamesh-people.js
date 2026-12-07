/* Who's out there (public/mediamesh-people.js). */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '../../public/mediamesh-people.js'));
const P = globalThis.MediaMeshPeople;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../../public', f), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); } catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}
console.log('\n=== MediaMesh: who\'s out there ===');

const wk = (i) => new Date(Date.UTC(2026, 9, 5) + i * 7 * 86400000).toISOString().slice(0, 10);
const weeks = Array.from({ length: 12 }, (_, i) => ({ week: wk(i), senders: i < 4 ? 0 : i, newSenders: i < 4 ? 0 : (i === 8 ? 5 : 1), helpers: i, newHelpers: 0 }));
const d = { weeks, sendersFrom: wk(4), helpersFrom: wk(0), everSenders: 21, everHelpers: 9, cameBack: { of: 10, n: 7 } };

test('what changed: the best week for new senders, against four weeks before, who came back', () => {
  const c = P.changes(d).map((x) => x.html).join(' | ');
  assert.ok(c.includes(`week of ${P.fmtWeek(wk(8))} brought <strong>5 new</strong>`), c);
  assert.ok(c.includes('Last week <strong>10</strong> people sent clips, 4 more than four weeks before'), c);
  assert.ok(c.includes('<strong>7 in 10</strong> new senders sent again the week after (7 of 10)'), c);
  assert.deepStrictEqual(P.changes({ weeks: [weeks[0]], cameBack: { of: 1, n: 1 } }), []);
});

test('the card: tiles for this week so far, the chart, counts only', () => {
  const h = P.bodyHtml(d, 12);
  assert.ok(h.includes('<strong>11</strong><span>sent a clip this week so far') && h.includes('<strong>+1</strong>') && h.includes('<strong>21</strong>'));
  assert.ok(h.includes('mmp2-new is-now') && h.includes('this week') && h.includes('mmp2-line'));
  assert.ok(/salted hash/.test(h) && /never kept/.test(h));
  assert.strictEqual((P.bodyHtml(d, 6).match(/<g>/g) || []).length, 6);
  assert.ok(P.bodyHtml({ weeks: [] }, 12).includes('Nobody counted'));
});

test('on the overview, where the Recap was: after the insights, before Milestones', () => {
  const an = pub('analytics.js');
  const card = an.indexOf('MediaMeshPeople.cardHtml()');
  assert.ok(card > an.indexOf('MediaMeshInsights.cardsHtml()') && card < an.indexOf('MediaMeshMilestones.cardHtml()'));
  const lb = an.indexOf('${mediaMeshLeaderboardHtml(mm)}'), recap = an.indexOf('MediaMeshRecap.cardHtml()');
  assert.ok(lb > 0 && recap > lb && recap < an.indexOf('MediaMeshInsights.cardsHtml()'), 'the Recap right after the leaderboard');
  assert.ok(an.includes('MediaMeshPeople.init(el)') && pub('index.html').includes('mediamesh-people.js'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
