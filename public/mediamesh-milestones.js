/* === CoreScope — mediamesh-milestones.js ===
 * Milestones (docs/mediamesh-milestones.md), on the MediaMesh overview after
 * Who's out there: records MediaMesh sets (the longest hop, the most hops, the
 * busiest day, the first clip heard whole in a neighbourhood) from
 * /api/analytics/mediamesh/milestones, with the repeater counts reached.
 * Pick one to see a short post for #mediamesh; the team marks it posted.
 * The newest also goes in the banner at the top (analytics.js).
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const POST_MAX = 130; // about what fits in one channel message
  const SITE = 'analyzer.cascadiamesh.org';
  const REPEATER_MARKS = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000];
  const KIND_WORD = { photo: 'photo', voice: 'voice clip', video: 'video' };

  const num = (v) => Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const fmtDay = (d, opts) => {
    const t = Date.parse(String(d).length === 10 ? d + 'T12:00:00Z' : d);
    return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, Object.assign({ month: 'short', day: 'numeric' }, String(d).length === 10 ? { timeZone: 'UTC' } : {}, opts || {})) : '';
  };

  /** The repeater counts reached, dated by each repeater's first-seen. */
  function repeaterMarks(mm) {
    const firsts = ((mm && mm.repeaters) || []).map((r) => Date.parse(r.first_seen)).filter(Number.isFinite).sort((a, b) => a - b);
    return REPEATER_MARKS.filter((m) => firsts.length >= m).map((m) => ({ id: 'repeaters:' + m, kind: 'repeaters', value: m, at: new Date(firsts[m - 1]).toISOString(), local: true }));
  }

  /** A milestone in a few words: { label, big, what }. */
  function describe(m) {
    const d = m.detail || {};
    const kw = KIND_WORD[d.kind] || 'clip';
    switch (m.kind) {
      case 'hop': return { label: 'Longest hop', big: `${num(m.value)} km`, what: `${d.from || '?'} to ${d.to || '?'} on radio2${d.prev ? `, past ${num(d.prev)} km` : ''}.` };
      case 'hops': return { label: 'Most hops', big: `${num(m.value)} hops`, what: `A ${kw} heard whole over ${num(m.value)} hops${d.near ? `, at ${d.near.split(',')[0]}` : ''}.` };
      case 'day': return { label: 'Busiest day', big: `${num(m.value)} clips`, what: `Photos and voice clips on ${fmtDay(d.day, { weekday: 'long' })}${d.prev ? `, past ${num(d.prev)}` : ''}.` };
      case 'place': return { label: 'New place', big: d.place || '?', what: `The first ${kw} heard whole there.` };
      case 'repeaters': return { label: 'Repeaters', big: `${num(m.value)} repeaters`, what: `MediaMesh repeaters, ${num(m.value)} of them.` };
      default: return { label: 'Milestone', big: num(m.value), what: '' };
    }
  }

  /** The post for #mediamesh, kept to one message. */
  function postText(m) {
    const d = m.detail || {};
    const kw = KIND_WORD[d.kind] || 'clip';
    const lead = 'MediaMesh milestone: ';
    let body;
    switch (m.kind) {
      case 'hop': body = `a new longest hop, ${num(m.value)} km from ${d.from || '?'} to ${d.to || '?'}${d.prev ? ` (was ${num(d.prev)} km)` : ''}.`; break;
      case 'hops': body = `a ${kw} heard whole over ${num(m.value)} hops, the most yet.`; break;
      case 'day': body = `${num(m.value)} photos and voice clips in a day, our busiest yet.`; break;
      case 'place': body = `${d.place || 'a new place'} is on MediaMesh, with its first ${kw} heard whole.`; break;
      case 'repeaters': body = `${num(m.value)} MediaMesh repeaters. Got a roof? Adopt a gap.`; break;
      default: body = `${num(m.value)}.`;
    }
    const full = `${lead}${body} ${SITE}`;
    if (full.length <= POST_MAX) return full;
    const short = `${lead}${body}`;
    return short.length <= POST_MAX ? short : short.slice(0, POST_MAX - 1) + '…';
  }

  /** The banner line (HTML) for the newest milestone. */
  function headline(m) {
    const x = describe(m);
    return `${esc(x.label)}: <strong>${esc(x.big)}</strong>`;
  }

  /** Everything, newest first: the server's and the repeater counts. */
  function merged(d, mm) {
    return ((d && d.milestones) || []).concat(repeaterMarks(mm)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  function nearHtml(d) {
    const near = (d && d.near) || [];
    if (!near.length) return '<p class="text-muted">No record within reach this week yet.</p>';
    return `<ul class="mmm-near">${near.map((n) => {
      const f = Math.max(0, Math.min(1, n.record ? n.best / n.record : 0));
      const what = n.kind === 'hop' ? `<strong>Longest hop</strong> <span class="text-muted">· ${num(n.best)} km of ${num(n.record)} km</span>` : `<strong>Busiest day</strong> <span class="text-muted">· ${num(n.best)} of ${num(n.record)} clips</span>`;
      const sub = n.kind === 'hop' ? `${esc((n.detail || {}).from || '?')} to ${esc((n.detail || {}).to || '?')}, this week` : 'Today so far';
      return `<li>${what}<span class="mmm-bar" role="img" aria-label="${Math.round(f * 100)}% of the record"><span style="width:${(f * 100).toFixed(1)}%"></span></span><span class="text-muted mmm-sub">${sub}</span></li>`;
    }).join('')}</ul>`;
  }

  function bodyHtml(d, mm, pick, admin) {
    const all = merged(d, mm);
    if (!all.length) return '<p class="text-muted">No milestones yet: they show here as MediaMesh sets them.</p>';
    const top = all.slice(0, 4), cur = all.find((m) => m.id === pick) || top[0];
    const cards = top.map((m) => {
      const x = describe(m);
      return `<button type="button" class="mmm-card" data-mmm-pick="${esc(m.id)}" aria-pressed="${m.id === cur.id}"><span class="mmm-kind">${esc(x.label)}</span><strong>${esc(x.big)}</strong><span class="mmm-what">${esc(x.what)}</span><span class="text-muted mmm-when">${esc(fmtDay(m.at))}${m.posted ? ' · posted' : ''}</span></button>`;
    }).join('');
    const post = postText(cur);
    const earlier = all.slice(4, 10);
    const team = admin && !cur.local ? `<button type="button" class="mmm-btn" data-mmm-posted="${esc(cur.id)}" data-on="${cur.posted ? '0' : '1'}">${cur.posted ? 'Team: not posted after all' : 'Team: mark as posted'}</button>` : '';
    return `<div class="mmm-cards">${cards}</div>
      <div class="mmm-split">
        <div class="mmm-post-box"><h4>The post for #mediamesh</h4>
          <div class="mmm-post"><p data-mmm-text>${esc(post)}</p><span class="text-muted">${post.length} characters${cur.posted ? ` · posted ${esc(fmtDay(cur.posted))}` : ''}</span></div>
          <div class="mmm-acts"><button type="button" class="mmm-btn mmm-btn--main" data-mmm-copy>Copy the post</button>${team}<span class="mmm-msg" role="status" aria-live="polite"></span></div>
          <p class="text-muted mmm-note">Short enough for one channel message. Paste it on #mediamesh or Discord.</p></div>
        <div class="mmm-side"><h4>Close to a record</h4>${nearHtml(d)}
          ${earlier.length ? `<h4>Earlier</h4><ol class="mmm-earlier">${earlier.map((m) => { const x = describe(m); return `<li><span class="text-muted">${esc(fmtDay(m.at))}</span> ${esc(x.label)}: ${esc(x.big)}</li>`; }).join('')}</ol>` : ''}</div>
      </div>
      <p class="text-muted mmm-foot">Found every 5 minutes in what the observers heard, so a record no observer hears doesn't count. Longest hop: between two MediaMesh repeaters that sent their own positions. Days are Pacific time. The records there already when this started were taken as the starting point.</p>`;
  }

  function cardHtml() {
    return `<div class="analytics-row"><div class="analytics-card flex-1 mm-ins-card" id="mmMilestonesCard"><h3>Milestones</h3>
      <p class="text-muted mm-ins-sub">Records as MediaMesh sets them. Pick one to see its post for #mediamesh.</p>
      <div id="mmMilestonesBody"><p class="text-muted">Loading…</p></div></div></div>`;
  }

  async function copyText(t) {
    try { await root.navigator.clipboard.writeText(t); return true; } catch (_) { /* fall back */ }
    try {
      const ta = root.document.createElement('textarea');
      ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      root.document.body.appendChild(ta); ta.select();
      const ok = root.document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  /** o: { onNewest(milestone) } for the banner. */
  async function init(el, mm, o) {
    const card = el.querySelector('#mmMilestonesCard');
    if (!card) return;
    const body = card.querySelector('#mmMilestonesBody');
    const admin = () => !!(root.CSAuth && typeof root.CSAuth.isAdmin === 'function' && root.CSAuth.isAdmin());
    let d = null, pick = null;
    const load = async () => {
      try {
        const r = await root.CSApi.fetch('/api/analytics/mediamesh/milestones', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        d = await r.json();
      } catch (_) { /* keep what was there */ }
    };
    await load();
    if (!d) { body.innerHTML = '<p class="text-muted">Couldn\'t load the milestones just now.</p>'; return; }
    const draw = () => { body.innerHTML = bodyHtml(d, mm, pick, admin()); };
    draw();
    const newest = (d.milestones || [])[0];
    if (newest && o && typeof o.onNewest === 'function') o.onNewest(newest);
    card.addEventListener('click', async (e) => {
      const p = e.target.closest('[data-mmm-pick]');
      if (p) { pick = p.dataset.mmmPick; draw(); return; }
      const msg = card.querySelector('.mmm-msg');
      if (e.target.closest('[data-mmm-copy]')) {
        const t = card.querySelector('[data-mmm-text]');
        const ok = t && await copyText(t.textContent);
        if (msg) msg.textContent = ok ? 'Copied.' : 'Couldn\'t copy: select the text and copy it.';
        return;
      }
      const b = e.target.closest('[data-mmm-posted]');
      if (b && root.CSAuth) {
        b.disabled = true;
        try {
          const r = await root.CSAuth.request('PATCH', '/api/analytics/mediamesh/milestones', { id: b.dataset.mmmPosted, posted: b.dataset.on === '1' });
          if (r && r.ok === false) throw new Error();
          await load();
          if (d) draw();
        } catch (_) {
          b.disabled = false;
          if (msg) msg.textContent = 'Not saved: are you still signed in?';
        }
      }
    });
  }

  root.MediaMeshMilestones = { repeaterMarks, describe, postText, headline, merged, nearHtml, bodyHtml, cardHtml, init, POST_MAX };
})(typeof window !== 'undefined' ? window : globalThis);
