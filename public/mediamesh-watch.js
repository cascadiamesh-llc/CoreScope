/* === CoreScope — mediamesh-watch.js ===
 * Unwatched mesh (docs/mediamesh-watch.md), at the bottom of the MediaMesh
 * overview: where MediaMesh relays what no observer hears first-hand, so
 * what happens there is a guess, and where one new observer would see the
 * most of it. From /api/analytics/mediamesh/watch.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pct = (f) => (f > 0 && f < 0.01 ? 'under 1%' : Math.round(f * 100) + '%');

  /** How well watched: blind (no one first-hand), thin (under 1 in 5),
   * some (under 3 in 5) or well. */
  function watchClass(r) {
    if (!r.relayed) return 'well';
    const f = r.watched / r.relayed;
    return !r.watched ? 'blind' : f < 0.2 ? 'thin' : f < 0.6 ? 'some' : 'well';
  }

  function summary(d) {
    const reps = (d && d.repeaters) || [];
    const relayed = (d && d.relayed) || 0, watched = (d && d.watched) || 0;
    const blind = reps.filter((r) => r.relayed >= 5 && !r.watched);
    return { reps, relayed, watched, share: relayed ? watched / relayed : 0, blind };
  }

  /** "Near Ballard" from the overview's repeater list, when it has one. */
  function nearOf(pk, mm) {
    const r = ((mm && mm.repeaters) || []).find((x) => String(x.public_key || '').toLowerCase() === String(pk || '').toLowerCase());
    return r && r.near ? String(r.near).split(',')[0].trim() : '';
  }

  function listHtml(reps) {
    const shown = reps.filter((r) => r.relayed > 0).slice(0, 8);
    if (!shown.length) return '';
    return `<ul class="mmu-list">${shown.map((r) => {
      const f = r.relayed ? r.watched / r.relayed : 0;
      return `<li><div class="mmu-row"><strong>${esc(r.name || r.public_key.slice(0, 8))}</strong><span class="text-muted">${r.watched} of ${r.relayed} heard first-hand · ${r.observers === 1 ? '1 observer' : `${r.observers} observers`}</span></div>
        <div class="mmu-bar" role="img" aria-label="${esc(`${pct(f)} heard first-hand`)}"><span class="mmu-bar-in mmu--${watchClass(r)}" style="width:${(f * 100).toFixed(1)}%"></span></div></li>`;
    }).join('')}</ul>`;
  }

  function spotHtml(spot, mm, earKm) {
    if (!spot) return '<p class="text-muted">Every repeater that relayed this week was heard first-hand by an observer.</p>';
    const near = nearOf(spot.public_key, mm);
    const covers = (spot.covers || []).slice(0, 4);
    return `<div class="mmu-spot"><h4>Where an observer would help most</h4>
      <p>Up high within about ${Math.round(earKm || 8)} km of <strong>${esc(spot.name)}</strong>${near ? ` (${esc(near)})` : ''}: it would hear about <strong>${spot.unseen.toLocaleString()}</strong> relays a week that no observer hears first-hand now${covers.length ? `, from ${covers.map(esc).join(', ')}${spot.covers.length > covers.length ? ` and ${spot.covers.length - covers.length} more` : ''}` : ''}.</p>
      <p><a href="#mmObserverSetup" data-mm-obs-setup-go><strong>Add your observer</strong></a> <span class="text-muted">A repeater there that already reports to the analyzer counts too.</span></p></div>`;
  }

  function bodyHtml(d, mm) {
    const s = summary(d);
    if (!s.reps.length) return '<p class="text-muted">No relays on radio2 this week yet.</p>';
    return `<div class="mmu-tiles">
        <div class="mmu-tile"><strong>${pct(s.share)}</strong><span>of this week's relays heard first-hand by an observer</span></div>
        <div class="mmu-tile"><strong>${s.blind.length}</strong><span>${s.blind.length === 1 ? 'repeater' : 'repeaters'} no observer heard directly, of ${s.reps.length}</span></div>
      </div>
      <div class="mmu-split">
        <div class="mmu-mapwrap"><div class="mmu-map" id="mmuMap" role="img" aria-label="MediaMesh repeaters by how well the observers hear them"></div>
          <p class="text-muted mmu-key"><span class="mmu-sw mmu--blind"></span>nobody first-hand <span class="mmu-sw mmu--thin"></span>under 1 in 5 <span class="mmu-sw mmu--some"></span>under 3 in 5 <span class="mmu-sw mmu--well"></span>well watched · bigger: relays more</p></div>
        <div class="mmu-side">${spotHtml(d.spot, mm, d.earKm)}<h4>Least watched</h4>${listHtml(s.reps)}</div>
      </div>
      <p class="text-muted mmu-note">The last 7 days of radio2. A repeater adds its hash as it passes a packet on, so the last hop an observer heard is the repeater it heard directly; the hops before were seen only second-hand. Around a repeater nobody hears directly, coverage, timing and lost pieces are guesses.${d.ambiguous ? ` ${d.ambiguous.toLocaleString()} relays by hashes several repeaters share are left out.` : ''}</p>`;
  }

  function cardHtml() {
    return `<div class="analytics-row"><div class="analytics-card flex-1 mm-ins-card" id="mmWatchCard"><h3>Where MediaMesh is unwatched</h3>
      <p class="text-muted mm-ins-sub">Where repeaters pass traffic on that no observer hears first-hand, and where one more observer would see the most.</p>
      <div id="mmWatchBody"><p class="text-muted">Loading…</p></div></div></div>`;
  }

  let map = null;

  function drawMap(el, d) {
    const box = el.querySelector('#mmuMap');
    if (!box || typeof root.L === 'undefined') { if (box) box.hidden = true; return; }
    const L = root.L;
    const reps = (d.repeaters || []).filter((r) => r.lat || r.lon);
    if (!reps.length) { box.hidden = true; return; }
    if (map) { try { map.remove(); } catch (_) { /* gone */ } }
    map = L.map(box, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    const dark = typeof root.MC_isDarkTheme === 'function' ? root.MC_isDarkTheme() : false;
    const t = typeof root.MC_resolveTile === 'function' ? root.MC_resolveTile(dark) : null;
    if (t && typeof root.MC_buildTileLayer === 'function') root.MC_buildTileLayer(t, { raster: true }).addTo(map);
    else if (t && t.url) L.tileLayer(t.url, { maxZoom: t.maxZoom || 18 }).addTo(map);
    try { const pane = t && t.invertFilter && map.getPane('tilePane'); if (pane) pane.style.filter = t.invertFilter; } catch (_) { /* no filter */ }
    const max = Math.max(1, ...reps.map((r) => r.relayed));
    reps.forEach((r) => {
      L.circleMarker([r.lat, r.lon], { radius: 5 + 11 * Math.sqrt(r.relayed / max), className: 'mmu-dot mmu--' + watchClass(r), weight: 1.5 })
        .bindTooltip(`${esc(r.name || r.public_key.slice(0, 8))}: ${r.watched} of ${r.relayed} heard first-hand`).addTo(map);
    });
    if (d.spot) L.circle([d.spot.lat, d.spot.lon], { radius: (d.earKm || 8) * 1000, className: 'mmu-ear', weight: 2, interactive: false }).addTo(map);
    map.fitBounds(L.latLngBounds(reps.map((r) => [r.lat, r.lon])).pad(0.15), { maxZoom: 12 });
  }

  async function init(el, mm) {
    const body = el.querySelector('#mmWatchBody');
    if (!body) return;
    let d;
    try {
      const r = await root.CSApi.fetch('/api/analytics/mediamesh/watch');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      d = await r.json();
    } catch (_) {
      body.innerHTML = '<p class="text-muted">Couldn\'t load who hears what just now.</p>';
      return;
    }
    if (!el.isConnected) return;
    body.innerHTML = bodyHtml(d, mm);
    drawMap(el, d);
  }

  function destroy() {
    if (map) { try { map.remove(); } catch (_) { /* gone */ } }
    map = null;
  }

  root.MediaMeshWatch = { watchClass, summary, nearOf, listHtml, spotHtml, bodyHtml, cardHtml, init, destroy };
})(typeof window !== 'undefined' ? window : globalThis);
