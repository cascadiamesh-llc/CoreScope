/* === CoreScope — mediamesh-solar.js ===
 * Power: will it last the winter? (docs/mediamesh-lab.md), in MediaMeshLab
 * under the Antenna X-ray. What a repeater really uses (its board's
 * listening draw all day, plus its transmit draw at the Lab's power for the
 * time the observers heard it relay on both radios), and the panel and
 * battery that keep it up through the darkest month, from a year of the
 * sun where it is (/api/mediamesh/sun), or Seattle's typical months when
 * that can't be had.
 *
 * Pure functions do the sums; init() draws the section and returns
 * { off, refresh }: refresh() when a repeater's power changes in the Lab.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const V = 3.7, DOD = 0.8, DERATE = 0.6, MARGIN = 1.25;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // Seattle, a panel facing south at about 45°: typical peak sun hours a day
  const SEATTLE_PSH = [1.4, 2.2, 3.3, 4.4, 5.2, 5.5, 6.2, 5.6, 4.6, 2.9, 1.6, 1.1];
  const PANELS = [1, 2, 3, 5, 6, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200];
  const BOARDS = [
    { id: 'nrf', label: 'RAK4631 (nRF52)', ma: 8 },
    { id: 'esp', label: 'Heltec V3 (ESP32)', ma: 95 },
    { id: 'sensecap', label: 'SenseCAP Solar (nRF52)', ma: 7 },
    { id: 'heltec4', label: 'Heltec V4 (ESP32-S3)', ma: 100 },
    { id: 'stm', label: 'DX-LR30 (STM32)', ma: 14 },
    { id: 'other', label: 'Other', ma: null },
  ];

  const r1 = (v) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
  const fmtWh = (v) => (v < 10 ? r1(v) : Math.round(v).toLocaleString()) + ' Wh';

  /** Transmit current at dBm out: about 35% efficient from the battery, and
   * never under 120 mA for the radio and the board together. */
  function txAmps(dbm) {
    return Math.max(0.12, Math.pow(10, dbm / 10) / 1000 / 0.35 / V);
  }

  /** A day's use, Wh. airS: seconds a day it transmits. */
  function dayUse(ma, dbm, airS) {
    const frac = Math.min(1, Math.max(0, airS / 86400));
    const listen = (ma / 1000) * V * 24 * (1 - frac);
    const talk = txAmps(dbm) * V * (airS / 3600);
    return { listen, talk, total: listen + talk, frac };
  }

  /** Mean peak sun hours by month (0..11), from the archive's days. */
  function monthlyPsh(days) {
    const sum = new Array(12).fill(0), n = new Array(12).fill(0);
    (days || []).forEach((d) => {
      const m = Number(String(d.date).slice(5, 7)) - 1;
      if (m >= 0 && m < 12 && Number.isFinite(d.psh)) { sum[m] += d.psh; n[m]++; }
    });
    if (n.some((x) => x < 10)) return null;
    return sum.map((s, i) => s / n[i]);
  }

  /** The smallest usual panel that keeps up with the darkest month's
   * average day, with some to spare. */
  function sizePanel(use, months) {
    const low = Math.min(...months);
    const need = (use * MARGIN) / (Math.max(0.05, low) * DERATE);
    return PANELS.find((w) => w >= need) || Math.ceil(need / 50) * 50;
  }

  /** The most the battery falls behind, Wh, running the year (twice round,
   * so a dark run at the turn of the year counts) with this panel. */
  function worstDeficit(use, panelW, days) {
    let d = 0, worst = 0;
    for (let k = 0; k < 2; k++) {
      (days || []).forEach((x) => {
        d = Math.max(0, d + use - panelW * x.psh * DERATE);
        if (d > worst) worst = d;
      });
    }
    return worst;
  }

  /** The battery to buy, Ah at 3.7 V used to 80%: the worst run of the year
   * with a fifth to spare, and never under two days (five with no daily sun). */
  function sizeBattery(use, panelW, days) {
    const daily = days && days.length >= 300;
    const wh = Math.max(daily ? worstDeficit(use, panelW, days) * 1.2 : 0, use * (daily ? 2 : 5));
    const ah = wh / V / DOD;
    const step = ah < 5 ? 0.5 : ah < 20 ? 1 : 5;
    return Math.ceil(ah / step) * step;
  }

  /** The setup up there now, through the last year, starting full: the days
   * it ran empty, the first of them, and its lowest point. */
  function simulate(use, panelW, ah, days) {
    const cap = ah * V * DOD;
    let store = cap, empty = 0, first = null, low = cap, lowDate = null;
    (days || []).forEach((x) => {
      store = Math.min(cap, store + panelW * x.psh * DERATE) - use;
      if (store < low) { low = store; lowDate = x.date; }
      if (store <= 0) { empty++; if (!first) first = x.date; store = 0; }
    });
    return { cap, empty, first, low: Math.max(0, low), lowDate };
  }

  function fmtDate(d) {
    const t = Date.parse(d + 'T12:00:00Z');
    return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : d;
  }

  /** What the panel and battery up there now come to. */
  function verdictText(use, panelW, ah, months, days) {
    if (!(use > 0)) return '';
    if (!(panelW >= 0) || !(ah > 0)) return 'Give the panel and battery up there now.';
    const cap = ah * V * DOD, lasts = cap / use;
    const darkest = months.indexOf(Math.min(...months));
    const inDark = panelW * months[darkest] * DERATE;
    const store = `its ${fmtWh(cap)} lasts about ${lasts < 1 ? 'less than a day' : `${Math.floor(lasts)} day${Math.floor(lasts) === 1 ? '' : 's'}`} with nothing coming in`;
    if (days && days.length >= 300) {
      const s = simulate(use, panelW, ah, days);
      if (!s.empty) {
        return { ok: true, text: `Would have kept up all of the last year: its lowest was ${Math.round(s.low / s.cap * 100)}% left, around ${fmtDate(s.lowDate)}. ${MONTH_NAMES[darkest]}'s average day brings ${fmtWh(inDark)} in against ${fmtWh(use)} used, and ${store}.` };
      }
      return { ok: false, text: `Short: over the last year it would have run empty on ${s.empty} day${s.empty === 1 ? '' : 's'}, the first around ${fmtDate(s.first)}. ${MONTH_NAMES[darkest]}'s average day brings ${fmtWh(inDark)} in against ${fmtWh(use)} used, and ${store}.` };
    }
    const ok = inDark >= use;
    return { ok, text: `${ok ? 'Keeps up' : 'Short'} in ${MONTH_NAMES[darkest]}: about ${fmtWh(inDark)} in on an average day against ${fmtWh(use)} used, and ${store}.${ok ? '' : ' A dark run drains it.'}` };
  }

  function monthsSvg(months, panelW, use) {
    const wh = months.map((p) => panelW * p * DERATE);
    const max = Math.max(use * 1.2, ...wh) || 1;
    const H = 150, top = 18, bw = 34, gap = 12, x0 = 8;
    const y = (v) => top + H - (v / max) * H;
    const bars = wh.map((v, i) => {
      const x = x0 + i * (bw + gap), short = v < use;
      return `<rect class="mmp-bar${short ? ' mmp-bar--short' : ''}" x="${x}" y="${y(v).toFixed(1)}" width="${bw}" height="${(top + H - y(v)).toFixed(1)}" rx="2"></rect>
        <text class="mmj-tick" x="${x + bw / 2}" y="${(y(v) - 4).toFixed(1)}" text-anchor="middle">${esc(r1(v))}</text>
        <text class="mmj-tick" x="${x + bw / 2}" y="${top + H + 16}" text-anchor="middle">${MONTHS[i]}</text>`;
    }).join('');
    const w = x0 + 12 * (bw + gap);
    const darkest = wh.indexOf(Math.min(...wh));
    return `<svg class="mmp-chart" viewBox="0 0 ${w} ${top + H + 24}" role="img" aria-label="${esc(`Energy in each month against a day's use: ${MONTH_NAMES[darkest]} is the tight month, ${r1(wh[darkest])} Wh in against ${r1(use)} used`)}">
      <line class="mmj-axis" x1="0" y1="${top + H}" x2="${w}" y2="${top + H}"></line>${bars}
      <line class="mmp-use" x1="0" y1="${y(use).toFixed(1)}" x2="${w}" y2="${y(use).toFixed(1)}"></line></svg>`;
  }

  function sectionHtml() {
    return `<div class="mmp-card" id="mmPower">
      <p class="text-muted mml-note">What a repeater really uses, from how much it transmitted this week on both radios, and the panel and battery that keep it up through the darkest month where it is. With the power set above, so a change in the Lab shows here too.</p>
      <div class="mmp-pick">
        <div class="mmx-pick">
          <label for="mmpRep">Repeater</label>
          <div class="mmx-combo">
            <input id="mmpRep" type="search" role="combobox" aria-expanded="false" aria-controls="mmpRepList" aria-autocomplete="list" autocomplete="off" placeholder="Search MediaMesh repeaters">
            <ul id="mmpRepList" class="mmx-list" role="listbox" aria-label="MediaMesh repeaters" hidden></ul>
          </div>
        </div>
        <fieldset class="mmp-boards"><legend>Board</legend><div class="mmj-toggles" role="group">${BOARDS.map((b, i) => `<button type="button" class="mmj-toggle" data-mmp-board="${b.id}" aria-pressed="${i === 0}">${esc(b.label)}${b.ma ? ` <span class="text-muted">${b.ma} mA</span>` : ''}</button>`).join('')}</div>
          <label class="mmp-other" hidden>Listening draw <input type="number" id="mmpMa" min="1" max="500" step="1" value="20"> mA</label></fieldset>
      </div>
      <div id="mmpBody" aria-live="polite"><p class="text-muted">Pick a repeater.</p></div>
      <p class="text-muted mml-note">Use: the board's listening draw all day (typical figures; pick Other to give your own), plus its transmit draw at its power (about 35% efficient, at least 120 mA) for the time the observers heard it relay on the main mesh and radio2 over the last 7 days. Only relays the analyzer could pin on it count, so it's at least this much. Sun: the last year where it is, on a panel facing south at about 45° (Open-Meteo's historical weather), with 40% lost to angle, heat, charging and dirt. A rough guide: shade from trees or buildings isn't in it.</p>
    </div>`;
  }

  /**
   * el: the container. o: { reps (MediaMesh repeaters with lat/lon, busiest
   * first), txDbm(rep) (the Lab's power for it), fetch(url) → JSON }.
   */
  function init(el, o) {
    el.innerHTML = sectionHtml();
    const card = el.querySelector('#mmPower');
    const input = card.querySelector('#mmpRep'), list = card.querySelector('#mmpRepList'), body = card.querySelector('#mmpBody');
    const reps = (o.reps || []).slice().sort((a, b) => (b.media_relayed_7d || 0) - (a.media_relayed_7d || 0));
    const get = o.fetch || ((u) => root.CSApi.fetch(u).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }));
    const st = { rep: null, board: 'nrf', ma: 20, power: null, sun: null, nowW: '', nowAh: '', seq: 0 };
    let active = -1, shown = [], destroyed = false;
    const nameOf = (r) => r.name || r.public_key.slice(0, 8);

    function renderList() {
      const q = input.value === (st.rep && nameOf(st.rep)) ? '' : input.value.trim().toLowerCase();
      shown = reps.filter((r) => !q || (nameOf(r) + ' ' + (r.near || '')).toLowerCase().includes(q));
      list.innerHTML = shown.length ? shown.map((r, i) => `<li id="mmpOpt${i}" role="option" aria-selected="${!!st.rep && r.public_key === st.rep.public_key}" class="mmx-opt${i === active ? ' is-active' : ''}" data-mmp-i="${i}"><span>${esc(nameOf(r))} <span class="text-muted">${esc(r.near || '')}</span></span></li>`).join('')
        : '<li class="mmx-opt-none text-muted">No MediaMesh repeater by that name.</li>';
      input.setAttribute('aria-activedescendant', active >= 0 ? 'mmpOpt' + active : '');
    }
    function openList(on) { list.hidden = !on; input.setAttribute('aria-expanded', String(on)); if (on) renderList(); }

    function boardMa() { const b = BOARDS.find((x) => x.id === st.board); return b && b.ma ? b.ma : st.ma; }

    function draw() {
      if (destroyed || !st.rep) return;
      if (!st.power) return;
      const days = st.power.days || 7;
      const airS = (((st.power.main && st.power.main.airtimeS) || 0) + ((st.power.radio2 && st.power.radio2.airtimeS) || 0)) / days;
      const r2S = ((st.power.radio2 && st.power.radio2.airtimeS) || 0) / days;
      const dbm = o.txDbm ? o.txDbm(st.rep) : 22;
      const u = dayUse(boardMa(), dbm, airS);
      const dailySun = st.sun && st.sun.days && st.sun.days.length >= 300 ? st.sun.days : null;
      const months = (dailySun && monthlyPsh(dailySun)) || SEATTLE_PSH;
      const panel = sizePanel(u.total, months);
      const ah = sizeBattery(u.total, panel, dailySun);
      const rideOut = (ah * V * DOD) / u.total;
      const darkest = months.indexOf(Math.min(...months));
      const pctTx = u.frac * 100;
      const nowW = st.nowW === '' ? null : Number(st.nowW), nowAh = st.nowAh === '' ? null : Number(st.nowAh);
      const v = nowW != null && nowAh != null ? verdictText(u.total, nowW, nowAh, months, dailySun) : null;
      const sunNote = dailySun ? '' : '<p class="text-muted mml-note">The sun where it is couldn\'t be loaded, so this uses Seattle\'s typical months.</p>';
      body.innerHTML = `<div class="mmp-tiles">
          <div class="mmp-tile"><strong>${fmtWh(u.total)}</strong><span>used a day: ${fmtWh(u.listen)} listening, ${fmtWh(u.talk)} transmitting (${pctTx < 0.1 ? 'under 0.1' : r1(pctTx)}% of the time${airS > 0 ? `; radio2 ${Math.round(r2S / airS * 100)}% of it` : ''}), at ${dbm} dBm</span></div>
          <div class="mmp-tile"><strong>${panel} W</strong><span>panel, facing south at about 45°: keeps up with ${MONTH_NAMES[darkest]}'s average day</span></div>
          <div class="mmp-tile"><strong>${r1(ah)} Ah</strong><span>battery at 3.7 V, used to 80%${dailySun ? ': through the worst run of the last year' : ''}</span></div>
          <div class="mmp-tile"><strong>${Math.floor(rideOut)} day${Math.floor(rideOut) === 1 ? '' : 's'}</strong><span>with next to no sun it would ride out</span></div>
        </div>
        ${sunNote}
        <div class="mmp-split">
          <figure class="mmp-fig"><figcaption class="text-muted">A year with the ${panel} W panel: a day's sun in (bars), against a day's use (line)</figcaption>${monthsSvg(months, panel, u.total)}</figure>
          <div class="mmp-now">
            <h3>What's up there now?</h3>
            <div class="mmp-now-in">
              <label>Panel <input type="number" data-mmp-now="nowW" min="0" step="0.5" value="${esc(st.nowW)}" inputmode="decimal"> W</label>
              <label>Battery <input type="number" data-mmp-now="nowAh" min="0" step="0.1" value="${esc(st.nowAh)}" inputmode="decimal"> Ah</label>
            </div>
            <p class="mmp-verdict${v && v.ok === false ? ' mmp-verdict--short' : v && v.ok ? ' mmp-verdict--ok' : ''}" id="mmpVerdict">${v ? esc(v.text || v) : 'Give the panel and battery up there now to see whether they keep up.'}</p>
            <a href="https://cascadiamesh.org" target="_blank" rel="noopener">A CascadiaMesh solar node sized for this</a>
          </div>
        </div>`;
    }

    async function pick(r) {
      st.rep = r; st.power = null;
      input.value = nameOf(r); openList(false);
      const seq = ++st.seq;
      body.innerHTML = `<p class="text-muted">Loading what ${esc(nameOf(r))} sent this week, and the sun there…</p>`;
      const [power, sun] = await Promise.all([
        get('/api/analytics/mediamesh/power?pk=' + encodeURIComponent(r.public_key)).catch(() => null),
        get(`/api/mediamesh/sun?lat=${r.lat.toFixed(1)}&lon=${r.lon.toFixed(1)}`).catch(() => null),
      ]);
      if (seq !== st.seq || destroyed) return;
      if (!power) { body.innerHTML = '<p class="text-muted">Couldn\'t load what it sent this week.</p>'; return; }
      st.power = power; st.sun = sun;
      draw();
    }

    const onInput = () => { active = -1; openList(true); };
    const onFocus = () => { input.select(); openList(true); };
    const onKey = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) openList(true);
        active = shown.length ? (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length : -1;
        renderList();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const r = shown[active >= 0 ? active : 0];
        if (r) pick(r);
      } else if (e.key === 'Escape') {
        openList(false);
        if (st.rep) input.value = nameOf(st.rep);
      }
    };
    const onBlur = () => setTimeout(() => { if (!destroyed && !card.contains(document.activeElement)) { openList(false); if (st.rep) input.value = nameOf(st.rep); } }, 150);
    const onClick = (e) => {
      const opt = e.target.closest('[data-mmp-i]');
      if (opt) { pick(shown[Number(opt.dataset.mmpI)]); return; }
      const b = e.target.closest('[data-mmp-board]');
      if (b) {
        st.board = b.dataset.mmpBoard;
        card.querySelectorAll('[data-mmp-board]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        card.querySelector('.mmp-other').hidden = st.board !== 'other';
        draw();
      }
    };
    const onIn = (e) => {
      if (e.target.id === 'mmpMa') { const v = Number(e.target.value); if (v > 0) { st.ma = v; draw(); } return; }
      const k = e.target.dataset && e.target.dataset.mmpNow;
      if (!k) return;
      st[k] = e.target.value;
      // only the verdict: the inputs keep their focus
      const p = card.querySelector('#mmpVerdict');
      if (!p || !st.power) return;
      const cur = document.activeElement;
      draw();
      const again = cur && cur.dataset && cur.dataset.mmpNow ? card.querySelector(`[data-mmp-now="${cur.dataset.mmpNow}"]`) : null;
      if (again) { again.focus(); const n = again.value.length; try { again.setSelectionRange(n, n); } catch (_) { /* number inputs */ } }
    };
    input.addEventListener('input', onInput);
    input.addEventListener('focus', onFocus);
    input.addEventListener('keydown', onKey);
    input.addEventListener('blur', onBlur);
    list.addEventListener('mousedown', (e) => e.preventDefault());
    card.addEventListener('click', onClick);
    card.addEventListener('input', onIn);
    if (reps.length) pick(reps[0]); else body.innerHTML = '<p class="text-muted">No MediaMesh repeater has a position yet.</p>';
    return {
      off: () => { destroyed = true; card.removeEventListener('click', onClick); card.removeEventListener('input', onIn); },
      refresh: () => draw(),
    };
  }

  root.MediaMeshSolar = { BOARDS, PANELS, SEATTLE_PSH, txAmps, dayUse, monthlyPsh, sizePanel, worstDeficit, sizeBattery, simulate, verdictText, monthsSvg, sectionHtml, init };
})(typeof window !== 'undefined' ? window : globalThis);
