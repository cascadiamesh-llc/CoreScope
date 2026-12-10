/* === CoreScope — mediamesh-newest.js ===
 * Newest repeaters (docs/mediamesh-newest.md), near the bottom of the
 * MediaMesh overview, just above Repeaters gone quiet: the repeaters counted
 * now, newest to MediaMesh first, from the overview's own data
 * (/api/analytics/mediamesh, each repeater's first_seen).
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const DAY = 86400000;
  const MIN_ROWS = 10; // at least this many, even when few are recent
  const RECENT_DAYS = 30; // and every repeater new in this many days

  function ago(ms, now) {
    const s = Math.max(0, Math.floor((now - ms) / 1000));
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  function day(ms) {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /** The repeaters with a first_seen, newest first: every one new in the last
   * RECENT_DAYS, and at least MIN_ROWS. Also how many are new this week and
   * this month. */
  function newest(mm, now) {
    const reps = ((mm && mm.repeaters) || [])
      .map((r) => ({ r, at: Date.parse(r.first_seen || '') }))
      .filter((x) => Number.isFinite(x.at))
      .sort((a, b) => b.at - a.at || String(a.r.public_key).localeCompare(String(b.r.public_key)));
    const recent = reps.filter((x) => now - x.at < RECENT_DAYS * DAY).length;
    return {
      rows: reps.slice(0, Math.max(MIN_ROWS, recent)),
      week: reps.filter((x) => now - x.at < 7 * DAY).length,
      month: recent,
      counted: ((mm && mm.repeaters) || []).length,
    };
  }

  function relayedText(r) {
    const p = Number(r.media_relayed_7d || 0);
    if (!p) return 'none yet';
    const c = Number(r.media_clips_7d || 0);
    return p.toLocaleString() + ' packet' + (p === 1 ? '' : 's') +
      (c ? ` · ${Number(r.media_clips_estimated_7d || 0) > 0 ? 'about ' : ''}${c.toLocaleString()} clip${c === 1 ? '' : 's'}` : '');
  }

  function bodyHtml(mm, now) {
    const n = newest(mm, now);
    if (!n.rows.length) return '<p class="text-muted">No repeater has a first MediaMesh sighting yet.</p>';
    const rows = n.rows.map(({ r, at }) => {
      const name = r.name || String(r.public_key || '').slice(0, 8);
      return `<tr>
        <td data-value="${esc(name.toLowerCase())}"><a href="#/nodes/${encodeURIComponent(r.public_key || '')}">${esc(name)}</a></td>
        <td>${esc(r.near ? String(r.near).split(',')[0].trim() : '—')}</td>
        <td data-value="${at}">${esc(day(at))} <span class="text-muted">· ${esc(ago(at, now))}</span></td>
        <td data-value="${Number(r.media_relayed_7d || 0)}">${esc(relayedText(r))}</td>
      </tr>`;
    }).join('');
    return `<div class="mmu-tiles">
        <div class="mmu-tile"><strong>${n.week}</strong><span>new this week</span></div>
        <div class="mmu-tile"><strong>${n.month}</strong><span>new in the last ${RECENT_DAYS} days</span></div>
        <div class="mmu-tile"><strong>${n.counted}</strong><span>counted now</span></div>
      </div>
      <div class="mm-ins-scroll mmq-scroll" tabindex="0" role="region" aria-label="Newest repeaters"><table class="analytics-table mmq-table">
        <thead><tr><th scope="col">Node</th><th scope="col">Near</th><th scope="col">First on MediaMesh</th><th scope="col">Relayed this week</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="text-muted mmu-note">First on MediaMesh is when the analyzer first saw the node relay or hear a MediaMesh photo or voice packet, or first learned it runs MediaMesh. Only repeaters counted now; ones that have since gone quiet are in the next card.</p>`;
  }

  function cardHtml(mm, now) {
    if (!((mm && mm.repeaters) || []).length) return '';
    return `<div class="analytics-row"><div class="analytics-card flex-1 mm-ins-card" id="mmNewestCard"><h3>Newest repeaters</h3>
      <p class="text-muted mm-ins-sub">MediaMesh repeaters counted now, newest to MediaMesh first.</p>
      ${bodyHtml(mm, now == null ? Date.now() : now)}</div></div>`;
  }

  root.MediaMeshNewest = { ago, newest, relayedText, bodyHtml, cardHtml };
})(typeof window !== 'undefined' ? window : globalThis);
