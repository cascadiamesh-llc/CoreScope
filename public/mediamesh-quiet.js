/* === CoreScope — mediamesh-quiet.js ===
 * Gone quiet (docs/mediamesh-quiet.md), at the bottom of the MediaMesh
 * overview: repeaters the overview once counted but no longer does, when
 * each was last known to run MediaMesh, and whether the node is still on the
 * air at all. From /api/analytics/mediamesh/quiet.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const DAY = 86400000;
  const HOW = { status: 'reported by the node', neighbor: 'reported by a neighbour', heard: 'heard sending on radio2', relayed: 'seen relaying MediaMesh packets' };

  function ago(iso, now) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '—';
    const s = Math.max(0, Math.floor((now - ms) / 1000));
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  /** What became of it: off (reported radio2 off), air (the node is still
   * heard, within 2 days and since its last MediaMesh sign), or silent. */
  function stateOf(r, now) {
    if (r.off) return 'off';
    const heard = Date.parse(r.heard_at || '');
    const mm = Date.parse(r.last_seen || '');
    if (Number.isFinite(heard) && now - heard < 2 * DAY && (!Number.isFinite(mm) || heard > mm)) return 'air';
    return 'silent';
  }

  function stateText(r, now) {
    const s = stateOf(r, now);
    if (s === 'off') return 'Turned radio2 off';
    if (s === 'air') return `Still on the air, heard ${ago(r.heard_at, now)}`;
    return r.heard_at ? `Silent everywhere since ${ago(r.heard_at, now)}` : 'Silent everywhere';
  }

  /** When it stopped counting: its last sign plus the week (two days for a
   * sign only from relaying) it counts for. */
  function droppedAt(r) {
    const d = Date.parse(r.dropped_at || '');
    if (Number.isFinite(d)) return d;
    return Date.parse(r.last_seen) + (r.source === 'relayed' ? 2 : 7) * DAY;
  }

  function summary(d, now) {
    const reps = (d && d.repeaters) || [];
    const week = reps.filter((r) => now - droppedAt(r) < 7 * DAY);
    const by = { off: 0, air: 0, silent: 0 };
    reps.forEach((r) => { by[stateOf(r, now)]++; });
    return { reps, week: week.length, ...by };
  }

  function rowsHtml(reps, now) {
    return reps.map((r) => {
      const name = r.name || String(r.public_key || '').slice(0, 8);
      const st = stateOf(r, now);
      return `<tr>
        <td data-value="${esc(name.toLowerCase())}"><a href="#/nodes/${encodeURIComponent(r.public_key || '')}">${esc(name)}</a></td>
        <td>${esc(r.near ? String(r.near).split(',')[0].trim() : '—')}</td>
        <td data-value="${esc(r.last_seen || '')}">${esc(ago(r.last_seen, now))}</td>
        <td>${esc(HOW[r.source] || r.source || '—')}</td>
        <td data-value="${st}"><span class="mmq-dot mmq--${st}" aria-hidden="true"></span>${esc(stateText(r, now))}</td>
      </tr>`;
    }).join('');
  }

  function bodyHtml(d, now) {
    const s = summary(d, now);
    if (!s.reps.length) return '<p class="text-muted">No MediaMesh repeater stopped counting in the last week.</p>';
    return `<div class="mmu-tiles">
        <div class="mmu-tile"><strong>${s.week}</strong><span>dropped out in the last week${d && d.counted ? `, beside ${d.counted} counted now` : ''}</span></div>
        <div class="mmu-tile"><strong>${s.air}</strong><span>still on the air, but no sign of MediaMesh</span></div>
        <div class="mmu-tile"><strong>${s.silent}</strong><span>silent everywhere: down, out of range, or out of power</span></div>
        ${s.off ? `<div class="mmu-tile"><strong>${s.off}</strong><span>turned radio2 off</span></div>` : ''}
      </div>
      <div class="mm-ins-scroll mmq-scroll" tabindex="0" role="region" aria-label="Repeaters gone quiet"><table class="analytics-table mmq-table">
        <thead><tr><th scope="col">Node</th><th scope="col">Near</th><th scope="col">Last on MediaMesh</th><th scope="col">Known from</th><th scope="col">Now</th></tr></thead>
        <tbody>${rowsHtml(s.reps, now)}</tbody></table></div>
      <p class="text-muted mmu-note">A repeater counts while its MediaMesh sign is under a week old, or two days when it was only seen relaying MediaMesh packets. Still on the air means the analyzer heard the node on some radio since then. Only repeaters that stopped counting in the last ${(d && d.days) || 7} days.</p>`;
  }

  function cardHtml() {
    return `<div class="analytics-row"><div class="analytics-card flex-1 mm-ins-card" id="mmQuietCard"><h3>Repeaters gone quiet</h3>
      <p class="text-muted mm-ins-sub">MediaMesh repeaters counted here before that stopped counting in the last week, most recent first.</p>
      <div id="mmQuietBody"><p class="text-muted">Loading…</p></div></div></div>`;
  }

  async function init(el) {
    const body = el.querySelector('#mmQuietBody');
    if (!body) return;
    let d;
    try {
      const r = await root.CSApi.fetch('/api/analytics/mediamesh/quiet');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      d = await r.json();
    } catch (_) {
      body.innerHTML = '<p class="text-muted">Couldn\'t load the repeaters gone quiet just now.</p>';
      return;
    }
    if (!el.isConnected) return;
    body.innerHTML = bodyHtml(d, Date.now());
  }

  root.MediaMeshQuiet = { ago, droppedAt, stateOf, stateText, summary, rowsHtml, bodyHtml, cardHtml, init };
})(typeof window !== 'undefined' ? window : globalThis);
