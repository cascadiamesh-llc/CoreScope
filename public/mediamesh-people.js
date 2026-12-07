/* === CoreScope — mediamesh-people.js ===
 * Who's out there (docs/mediamesh-people.md), on the MediaMesh overview where
 * the Recap was, before Milestones: people using MediaMesh each week, from
 * /api/analytics/mediamesh/people. Senders (who announced a clip) by week,
 * new or back again, and helpers (radios sharing receipts or coverage
 * points). Counts only.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const SPANS = [[12, '12 weeks'], [26, '6 months']];

  const fmtWeek = (w) => {
    const t = Date.parse(w + 'T12:00:00Z');
    return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : w;
  };

  /** Plain sentences on what changed: the best week for new senders, this
   * week against four weeks before, how many came back. */
  function changes(d) {
    const weeks = (d && d.weeks) || [];
    const out = [];
    const counted = weeks.filter((w) => !d.sendersFrom || w.week >= d.sendersFrom);
    const best = counted.slice(0, -1).reduce((b, w) => (w.newSenders > (b ? b.newSenders : 0) ? w : b), null);
    if (best && best.newSenders >= 2) out.push({ tone: 'new', html: `The week of ${esc(fmtWeek(best.week))} brought <strong>${best.newSenders} new</strong> senders, the most in a week so far.` });
    const last = weeks[weeks.length - 2], before = weeks[weeks.length - 6];
    if (last && before && before.week >= (d.sendersFrom || '') && (last.senders || before.senders)) {
      const diff = last.senders - before.senders;
      out.push({ tone: 'sent', html: diff === 0 ? `Last week ${last.senders} people sent clips, the same as four weeks before.`
        : `Last week <strong>${last.senders}</strong> people sent clips, ${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than four weeks before.` });
    }
    const cb = d && d.cameBack;
    if (cb && cb.of >= 3) out.push({ tone: 'back', html: `<strong>${Math.round((cb.n / cb.of) * 10)} in 10</strong> new senders sent again the week after (${cb.n} of ${cb.of}).` });
    return out;
  }

  function chartSvg(weeks) {
    const n = weeks.length;
    const max = Math.max(4, ...weeks.map((w) => Math.max(w.senders, w.helpers))) * 1.15;
    const W = 760, H = 240, top = 10, x0 = 44, plotW = W - x0 - 8;
    const step = plotW / n, bw = Math.max(6, step * 0.62);
    const y = (v) => top + H - (v / max) * H;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f / 1.15)).filter((v, i, a) => a.indexOf(v) === i);
    const every = n > 12 ? 4 : 2;
    const grid = ticks.map((v) => `<line class="mmp2-grid" x1="${x0}" x2="${W - 4}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"></line><text class="mmj-tick" x="${x0 - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`).join('');
    const bars = weeks.map((w, k) => {
      const x = x0 + k * step + (step - bw) / 2, back = w.senders - w.newSenders;
      const label = k % every === (n - 1) % every ? `<text class="mmj-tick" x="${(x + bw / 2).toFixed(1)}" y="${top + H + 16}" text-anchor="middle">${esc(k === n - 1 ? 'this week' : fmtWeek(w.week))}</text>` : '';
      return `<g><title>${esc(`${fmtWeek(w.week)}${k === n - 1 ? ' (so far)' : ''}: ${w.senders} sent clips, ${w.newSenders} new; ${w.helpers} helping`)}</title>
        <rect class="mmp2-back${k === n - 1 ? ' is-now' : ''}" x="${x.toFixed(1)}" y="${y(back).toFixed(1)}" width="${bw.toFixed(1)}" height="${(top + H - y(back)).toFixed(1)}" rx="2"></rect>
        <rect class="mmp2-new${k === n - 1 ? ' is-now' : ''}" x="${x.toFixed(1)}" y="${y(w.senders).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(back) - y(w.senders)).toFixed(1)}" rx="2"></rect></g>${label}`;
    }).join('');
    const pts = weeks.map((w, k) => [x0 + k * step + step / 2, y(w.helpers)]);
    const line = `<polyline class="mmp2-line" points="${pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"></polyline>${pts.map((p) => `<circle class="mmp2-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.5"></circle>`).join('')}`;
    const lw = weeks[n - 1];
    return `<svg class="mmp2-chart" viewBox="0 0 ${W} ${top + H + 24}" role="img" aria-label="${esc(`People using MediaMesh each week, the last ${n} weeks: this week so far ${lw.senders} sent clips (${lw.newSenders} new) and ${lw.helpers} radios helped`)}">
      <line class="mmj-axis" x1="${x0}" x2="${W - 4}" y1="${top + H}" y2="${top + H}"></line>${grid}${bars}${line}</svg>`;
  }

  function bodyHtml(d, span) {
    const weeks = ((d && d.weeks) || []).slice(-span);
    if (!weeks.length) return '<p class="text-muted">Nobody counted yet.</p>';
    const now = weeks[weeks.length - 1];
    const ch = changes(d);
    return `<div class="mmp2-tiles">
        <div class="mmp2-tile"><strong>${now.senders}</strong><span>sent a clip this week so far</span></div>
        <div class="mmp2-tile"><strong>+${now.newSenders}</strong><span>new this week, never seen sending before</span></div>
        <div class="mmp2-tile"><strong>${now.helpers}</strong><span>radios helping: sharing receipts or mapping coverage</span></div>
        <div class="mmp2-tile"><strong>${(d.everSenders || 0).toLocaleString()}</strong><span>have sent a clip since ${esc(d.sendersFrom ? fmtWeek(d.sendersFrom) : 'counting began')}</span></div>
      </div>
      <div class="mmp2-split">
        <figure class="mmp2-fig">${chartSvg(weeks)}
          <figcaption class="text-muted mmp2-key"><span><span class="mmp2-sw mmp2-back"></span>sent clips, back again</span><span><span class="mmp2-sw mmp2-new"></span>sent clips, new that week</span><span><span class="mmp2-sw mmp2-sw--line"></span>radios helping</span></figcaption></figure>
        <div class="mmp2-side"><h4>What changed</h4>${ch.length ? `<ul class="mmp2-list">${ch.map((c) => `<li class="mmp2-list--${c.tone}">${c.html}</li>`).join('')}</ul>` : '<p class="text-muted">Too early to say: a few weeks more.</p>'}
          <p class="text-muted mmp2-more">Want to be counted? <a href="#mmObserverSetup" data-mm-obs-setup-go>Add your observer</a>, share delivery receipts in MeshCore Open TAK, or <a href="https://cascadiamesh.org/mediamesh-flasher/#cascade" target="_blank" rel="noopener">flash a companion ↗</a></p></div>
      </div>
      <p class="text-muted mmp2-note">A sender is whoever announced a photo, video or voice clip on a channel the analyzer reads, by the name on the message; senders are counted from ${esc(d.sendersFrom ? fmtWeek(d.sendersFrom) : 'now')}. A helper is a radio that sent delivery receipts or coverage points. Each counts once a week, however much it sends. Names and keys are never kept: only a salted hash beside the weeks each was seen, so the counts and who's new can be worked out and nothing else. Weeks start on Monday.</p>`;
  }

  function cardHtml() {
    return `<div class="analytics-row"><div class="analytics-card flex-1 mm-ins-card" id="mmPeopleWeeksCard"><div class="mmp2-head"><div><h3>Who's out there</h3>
      <p class="text-muted mm-ins-sub">People using MediaMesh each week: who sent a photo or voice clip, new or back again, and the radios helping out. Counts only, never names or keys.</p></div>
      <div class="mmj-toggles" role="group" aria-label="Show">${SPANS.map(([n, l], i) => `<button type="button" class="mmj-toggle" data-mmp2-span="${n}" aria-pressed="${i === 0}">${l}</button>`).join('')}</div></div>
      <div id="mmPeopleWeeksBody"><p class="text-muted">Loading…</p></div></div></div>`;
  }

  async function init(el) {
    const card = el.querySelector('#mmPeopleWeeksCard');
    if (!card) return;
    const body = card.querySelector('#mmPeopleWeeksBody');
    let d;
    try {
      const r = await root.CSApi.fetch('/api/analytics/mediamesh/people');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      d = await r.json();
    } catch (_) {
      body.innerHTML = '<p class="text-muted">Couldn\'t load who\'s out there just now.</p>';
      return;
    }
    let span = SPANS[0][0];
    const draw = () => { body.innerHTML = bodyHtml(d, span); };
    card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mmp2-span]');
      if (!b) return;
      span = Number(b.dataset.mmp2Span);
      card.querySelectorAll('[data-mmp2-span]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      draw();
    });
    draw();
  }

  root.MediaMeshPeople = { changes, chartSvg, bodyHtml, cardHtml, init, fmtWeek };
})(typeof window !== 'undefined' ? window : globalThis);
