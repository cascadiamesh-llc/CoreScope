/* === CoreScope — mediamesh-adopt.js ===
 * Adopt a gap (docs/mediamesh-grow.md): on Grow the mesh, people offer to
 * host a repeater in one of the five gaps, and everyone can see who has and
 * how it's going. /api/mediamesh/offers keeps them: a name to show and a
 * cell about a kilometre across, never an address. The team marks progress
 * (talking, being built, up) and notes when a repeater's owner has been
 * asked to turn radio2 on.
 *
 * mediamesh-grow.js draws the moves; this adds each one's status, offers
 * and the offer form, and the offers on its map.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const NEAR_KM = 3; // an offer counts for a spot this close (spots move a little as the mesh grows)
  const HAS = [['roof', 'A roof'], ['window', 'A balcony or high window'], ['tree', 'A tall tree'], ['power', 'Power there'], ['radio', 'A radio already']];
  const STATUS = {
    open: 'Nobody yet', offered: 'Offered', asked: 'Owner asked', talking: 'Talking', building: 'Being built', up: 'Up',
  };
  const OWN_KEY = 'mm-host-offers';

  function distKm(a, b, c, d) {
    const k = Math.PI / 180, x = (d - b) * k * Math.cos(((a + c) / 2) * k), y = (c - a) * k;
    return Math.sqrt(x * x + y * y) * 6371;
  }

  /** A gap's key: the repeater's, or the spot's place to 0.01°. */
  function gapKey(cand) {
    return cand.node ? 'rep:' + String(cand.node.public_key).toLowerCase() : `spot:${cand.lat.toFixed(2)},${cand.lon.toFixed(2)}`;
  }

  /** The offers and notes for a gap: by its key, or for a spot, any offer
   * on a spot within NEAR_KM. */
  function forGap(cand, offers) {
    const key = gapKey(cand);
    return (offers || []).filter((o) => {
      if (o.gap === key) return true;
      if (cand.node || o.kind !== 'offer' || !String(o.gap).startsWith('spot:')) return false;
      return Number.isFinite(o.lat) && distKm(cand.lat, cand.lon, o.lat, o.lon) <= NEAR_KM;
    });
  }

  /** Where a gap stands: up, building, talking, offered, asked or open. */
  function gapStatus(list) {
    const offers = list.filter((o) => o.kind === 'offer');
    for (const s of ['up', 'building', 'talking']) if (offers.some((o) => o.status === s)) return s;
    if (offers.length) return 'offered';
    if (list.some((o) => o.kind === 'asked')) return 'asked';
    return 'open';
  }

  function statusLabel(status, list) {
    const n = list.filter((o) => o.kind === 'offer').length;
    if (status === 'offered') return n === 1 ? '1 offer to host' : `${n} offers to host`;
    if (status === 'asked') {
      const a = list.find((o) => o.kind === 'asked');
      const d = a && Date.parse(a.updated || a.at);
      return 'Owner asked' + (Number.isFinite(d) ? ', ' + new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
    }
    return STATUS[status] || STATUS.open;
  }

  function hasText(has) {
    const m = Object.fromEntries(HAS);
    return (has || []).map((h) => (m[h] || h).toLowerCase()).join(', ');
  }

  /** Offers this browser made, with the tokens that take them back. */
  function ownOffers() {
    try { return JSON.parse(root.localStorage.getItem(OWN_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function keepOwn(id, token) {
    try { const o = ownOffers(); o[id] = token; root.localStorage.setItem(OWN_KEY, JSON.stringify(o)); } catch (_) { /* not kept: can't take it back from here */ }
  }
  function dropOwn(id) {
    try { const o = ownOffers(); delete o[id]; root.localStorage.setItem(OWN_KEY, JSON.stringify(o)); } catch (_) { /* gone anyway */ }
  }

  /**
   * What goes in a move under its figures: the status badge (beside the
   * title), the offers, the form when open, the team's controls.
   * o: { own (ids → tokens), admin, open (key of the open form) }.
   */
  function moveParts(cand, offers, o) {
    const opts = o || {};
    const list = forGap(cand, offers), status = gapStatus(list), key = gapKey(cand);
    const badge = `<span class="mma-status mma-status--${status}">${esc(statusLabel(status, list))}</span>`;
    const own = opts.own || {};
    const offerList = list.filter((x) => x.kind === 'offer');
    const items = offerList.map((x) => {
      const when = Date.parse(x.at);
      const mine = own[x.id] ? ` <button type="button" class="mma-link" data-mma-withdraw="${x.id}">Take back my offer</button>` : '';
      const team = opts.admin ? ` <label class="mma-team"><span class="sr-only">Progress of ${esc(x.handle)}'s offer</span><select data-mma-status="${x.id}">${['offered', 'talking', 'building', 'up', 'hidden'].map((s) => `<option value="${s}"${s === x.status ? ' selected' : ''}>${s === 'hidden' ? 'Hide' : STATUS[s]}</option>`).join('')}</select></label>` : '';
      return `<li><strong>${esc(x.handle)}</strong>${x.has && x.has.length ? ` <span class="text-muted">(${esc(hasText(x.has))})</span>` : ''}${Number.isFinite(when) ? ` <span class="text-muted">· ${new Date(when).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>` : ''}${x.status !== 'offered' ? ` · ${esc(STATUS[x.status])}` : ''}${mine}${team}</li>`;
    }).join('');
    const offersHtml = items ? `<ul class="mma-offers">${items}</ul>` : '';
    const teamGap = opts.admin && cand.node
      ? `<button type="button" class="mma-link" data-mma-asked="${esc(key)}" data-mma-on="${status === 'asked' ? 'open' : 'asked'}">${status === 'asked' ? 'Team: not asked after all' : 'Team: mark the owner asked'}</button>` : '';
    const offerBtn = cand.node ? '' : `<button type="button" class="mma-offer" data-mma-open="${esc(key)}" aria-expanded="${opts.open === key}">${opts.open === key ? 'Close' : 'Offer to host'}</button>`;
    const form = opts.open === key && !cand.node ? formHtml(key, cand) : '';
    return { status, badge, html: offersHtml + (teamGap ? `<div>${teamGap}</div>` : '') + form, button: offerBtn };
  }

  function formHtml(key, cand) {
    const id = 'mma-' + key.replace(/[^a-z0-9]+/gi, '-');
    return `<form class="mma-form" data-mma-form="${esc(key)}" data-lat="${cand.lat}" data-lon="${cand.lon}">
      <p class="text-muted">Hosting means a small radio and antenna, up high, with power or a panel. CascadiaMesh can help with the rest. Got a radio already? <a href="https://cascadiamesh.org/mediamesh-flasher/#cascade" target="_blank" rel="noopener">Flash it as a repeater with Keymind Cascade ↗</a></p>
      <label for="${id}-h">Your mesh or Discord name, to show here</label>
      <input id="${id}-h" name="handle" type="text" maxlength="40" required autocomplete="nickname">
      <fieldset><legend>What you've got</legend>${HAS.map(([k, l]) => `<label class="mma-has"><input type="checkbox" name="has" value="${k}"> ${l}</label>`).join('')}</fieldset>
      <div class="mma-go"><button type="submit" class="mma-offer">Offer to host here</button>
      <span class="text-muted">Shown: your name and the square kilometre the offer is in. Never an address. We'll reach you on the #mediamesh channel or Discord; take it back here any time.</span></div>
      <p class="mma-msg" role="status" aria-live="polite"></p>
    </form>`;
  }

  /** The filter row, with how many of the moves are in each state. */
  function filtersHtml(statuses, current) {
    const n = (k) => (k === 'all' ? statuses.length : statuses.filter((s) => (k === 'offered' ? ['offered', 'talking'].includes(s) : k === 'building' ? ['building', 'up'].includes(s) : s === k)).length);
    return [['all', 'All'], ['open', 'Nobody yet'], ['offered', 'Offered'], ['asked', 'Owner asked'], ['building', 'Being built or up']]
      .map(([k, l]) => `<button type="button" class="mma-filter" data-mma-filter="${k}" aria-pressed="${k === current}">${l} <span class="text-muted">${n(k)}</span></button>`).join('');
  }

  function showFor(status, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'offered') return status === 'offered' || status === 'talking';
    if (filter === 'building') return status === 'building' || status === 'up';
    return status === filter;
  }

  async function load(fetchJson) {
    try { const r = await fetchJson('/api/mediamesh/offers'); return (r && r.offers) || []; } catch (_) { return null; }
  }

  root.MediaMeshAdopt = { HAS, STATUS, NEAR_KM, gapKey, forGap, gapStatus, statusLabel, hasText, moveParts, formHtml, filtersHtml, showFor, load, ownOffers, keepOwn, dropOwn, distKm };
})(typeof window !== 'undefined' ? window : globalThis);
