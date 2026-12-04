/* === CoreScope — mediamesh-xray.js ===
 * Antenna X-ray and Horizon view (docs/mediamesh-xray.md), a card on the
 * MediaMesh tab.
 *
 * Antenna X-ray: how a repeater's antenna really hears in each direction.
 * Every link it has with an SNR (/api/analytics/mediamesh/xray) is a
 * direction and a strength; the coverage model's path loss for that link
 * (distance, terrain, both antenna heights) says how strong it should be.
 * What's left over, the median in each 30° sector, is the antenna and what
 * is around it. Radio2 shares the antenna with the main mesh, so all of the
 * repeater's links count.
 *
 * Horizon view: the skyline from the antenna, all the way round, from the
 * same elevation tiles, with the neighbours where they'd be: above the
 * skyline in sight, below it behind the terrain.
 *
 * The radio sums are mediamesh-coverage.js's (MediaMeshCoverage).
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const SECTOR = 30;      // degrees per sector
  const JUDGE_N = 3;      // links in a sector before it's judged
  const OFF_DB = 2;       // further than this from expected says something
  const HORIZON_KM = 60;  // as far as the terrain is loaded
  const DIRS = ['north', 'north-northeast', 'east-northeast', 'east', 'east-southeast', 'south-southeast', 'south', 'south-southwest', 'west-southwest', 'west', 'west-northwest', 'north-northwest'];
  const COMPASS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  const fmtDb = (v) => (v > 0.05 ? '+' : '') + (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '').replace('-', '−') + ' dB';
  const fmtKm = (km) => (km < 10 ? km.toFixed(1) : String(Math.round(km))) + ' km';
  const fmtN = (n) => Math.round(n).toLocaleString();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const compass = (deg) => COMPASS16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

  function median(xs) {
    if (!xs.length) return null;
    const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /** The sector (0-11) a bearing falls in; sector k is centred on k*30°. */
  function sectorOf(deg) {
    return Math.floor(((((deg + SECTOR / 2) % 360) + 360) % 360) / SECTOR) % (360 / SECTOR);
  }

  // ---- Antenna X-ray --------------------------------------------------------

  /**
   * links: the endpoint's [{ public_key, name, lat, lon, km, snr, samples,
   * packets, heard_by }]. M: MediaMeshCoverage. Returns { points, sectors,
   * offset, skipped } or null when no link has terrain under it.
   *
   * points [{ ...link, brg, lossDb, expected, diff, ground, los }]: diff is
   * heard SNR minus expected, after taking out the one offset (power, gains,
   * noise floor) that makes the median link exactly as expected, expected
   * held to the SNR window the links show (window [lo, hi]).
   * sectors [{ k, deg, n, med (null under JUDGE_N), hint (1-2 links), names }].
   */
  function analyse(rep, links, elevAt, M) {
    const points = [];
    let skipped = 0;
    (links || []).forEach((l) => {
      if (!Number.isFinite(l.lat) || !Number.isFinite(l.lon) || !Number.isFinite(l.snr)) { skipped++; return; }
      const other = { public_key: l.public_key, name: l.name, lat: l.lat, lon: l.lon };
      const p = M.pathProfile(rep, l.lat, l.lon, elevAt, 'repeater', null, { rxHeightM: M.antennaHeight(other), noField: true });
      if (!p) { skipped++; return; }
      const lossDb = p.pathLossDb + (p.clutterDb || 0);
      points.push(Object.assign({}, l, {
        brg: M.bearingDeg(rep.lat, rep.lon, l.lat, l.lon), lossDb, ground: p.rxGround, los: p.lineOfSight,
        km: Number.isFinite(l.km) ? l.km : p.distM / 1000,
      }));
    });
    if (!points.length) return null;
    // A radio only reports SNR in a window: nothing weaker than the floor is
    // heard at all, and strong signals stop climbing near the top. So what
    // can be expected is held to the window the links show, and the usual
    // level (SNR + loss is the same for every link but for the antennas,
    // powers and noise) is taken from links clear of both ends.
    const snrs = points.map((p) => p.snr).sort((a, b) => a - b);
    const lo = snrs[0], hi = snrs[snrs.length - 1];
    const mid = points.filter((p) => p.snr > lo + 1 && p.snr < hi - 1);
    const offset = median((mid.length >= 3 ? mid : points).map((p) => p.snr + p.lossDb));
    points.forEach((p) => {
      p.expected = Math.max(lo, Math.min(hi, offset - p.lossDb));
      p.diff = p.snr - p.expected;
    });
    const sectors = [];
    for (let k = 0; k < 360 / SECTOR; k++) {
      const ins = points.filter((p) => sectorOf(p.brg) === k).sort((a, b) => (b.packets || 0) - (a.packets || 0));
      const m = median(ins.map((p) => p.diff));
      sectors.push({ k, deg: k * SECTOR, n: ins.length, med: ins.length >= JUDGE_N ? m : null, hint: ins.length > 0 && ins.length < JUDGE_N ? m : null, names: ins.map((p) => p.name || p.public_key.slice(0, 8)) });
    }
    return { points, sectors, offset, skipped, window: [lo, hi] };
  }

  /** What a sector says: 'few' (under JUDGE_N links), 'ok', 'strong' or 'weak'. */
  function sectorClass(s) {
    if (s.med == null) return 'few';
    return s.med >= OFF_DB ? 'strong' : s.med <= -OFF_DB ? 'weak' : 'ok';
  }

  /**
   * The sectors run together into what can be said: [{ cls, from, to (sector
   * indexes, clockwise), label ('North to north-northwest'), n, med, names }].
   */
  function verdicts(x) {
    const sec = x.sectors, K = sec.length, cls = sec.map(sectorClass);
    if (cls.every((c) => c === cls[0])) {
      return [{ cls: cls[0], from: 0, to: K - 1, label: 'All the way round', n: sec.reduce((a, s) => a + s.n, 0), med: median(x.points.map((p) => p.diff)), names: [].concat(...sec.map((s) => s.names)) }];
    }
    // start the walk where the class changes, so no run wraps past it
    let start = 0;
    while (cls[start] === cls[(start + K - 1) % K]) start++;
    const runs = [];
    for (let i = 0; i < K; i++) {
      const k = (start + i) % K;
      const last = runs[runs.length - 1];
      if (last && last.cls === cls[k]) { last.to = k; last.ks.push(k); } else runs.push({ cls: cls[k], from: k, to: k, ks: [k] });
    }
    return runs.map((r) => {
      const pts = x.points.filter((p) => r.ks.includes(sectorOf(p.brg))).sort((a, b) => (b.packets || 0) - (a.packets || 0));
      const label = r.from === r.to ? cap(DIRS[r.from]) : `${cap(DIRS[r.from])} to ${DIRS[r.to]}`;
      return { cls: r.cls, from: r.from, to: r.to, label, n: pts.length, med: median(pts.map((p) => p.diff)), names: pts.map((p) => p.name || p.public_key.slice(0, 8)), ground: median(pts.map((p) => p.ground).filter(Number.isFinite)) };
    });
  }

  const VERDICT_WORD = { ok: 'As expected', strong: 'Stronger than expected', weak: 'Weaker than expected', few: 'Too few to tell' };

  function verdictText(v, repGround) {
    const few = (n) => `${n} neighbour${n === 1 ? '' : 's'}`;
    const who = (k) => v.names.slice(0, k).map(esc).join(', ');
    if (v.cls === 'few') {
      return v.n ? `${few(v.n)} that way (${who(3)}${v.n > 3 ? '…' : ''}), ${fmtDb(v.med)} between them: a hint, not a finding. More repeaters there would show how it hears.`
        : 'No neighbours that way to judge it by. A repeater there would show how it hears.';
    }
    let s = `${fmtDb(v.med)} from ${few(v.n)}: ${who(4)}${v.n > 4 ? '…' : '.'}`;
    if (v.cls === 'strong' && Number.isFinite(v.ground) && Number.isFinite(repGround) && v.ground > repGround + 150) s += ' Mostly neighbours well above it, whose masts the model may underrate, not this antenna.';
    if (v.cls === 'weak') s += ' Something close to the antenna that way, a roof edge, wall or tree, or a mount that tilts it?';
    return s;
  }

  /** One line against what the model assumes for this repeater. */
  function againstModel(x, rep, M) {
    const judged = x.sectors.filter((s) => s.med != null);
    if (!judged.length) return 'Too few links in any one direction yet to judge the antenna.';
    const tune = M.tuneFull ? M.tuneFull(rep, null) : null;
    const kind = tune && M.antennaOf ? M.antennaOf(tune.antenna).label.toLowerCase() : 'omni';
    const gain = tune && Number.isFinite(tune.gainDbi) ? `, ${tune.gainDbi} dBi` : '';
    const worst = judged.reduce((a, s) => (Math.abs(s.med) > Math.abs(a.med) ? s : a));
    const spread = Math.max(...judged.map((s) => s.med)) - Math.min(...judged.map((s) => s.med));
    if (spread < 2 * OFF_DB) return `Wherever it can be judged (${judged.length} of 12 directions), it hears within ${Math.max(1, Math.ceil(spread / 2))} dB of the ${kind}${gain} the coverage map assumes.`;
    return `It isn't the even ${kind}${gain} the coverage map assumes: ${fmtDb(worst.med)} toward the ${DIRS[worst.k]}, ${Math.round(spread)} dB between its best and worst directions.`;
  }

  /** The pattern to use as an antenna: each sector's dB, null where too few
   * neighbours (the model's omni there). */
  function patternOf(x) {
    return x.sectors.map((s) => (s.med == null ? null : Math.round(s.med * 10) / 10));
  }

  // ---- Polar plot -------------------------------------------------------------

  const C0 = 200, R0 = 110, K_DB = 8, R_MAX = 190;
  const rOf = (db) => Math.max(14, Math.min(R_MAX, R0 + db * K_DB));
  function xy(deg, r) { const a = deg * Math.PI / 180; return [C0 + r * Math.sin(a), C0 - r * Math.cos(a)]; }
  const f1 = (v) => v.toFixed(1);

  function wedge(deg, r) {
    const [x0, y0] = xy(deg - SECTOR / 2, r), [x1, y1] = xy(deg + SECTOR / 2, r);
    return `M${C0},${C0} L${f1(x0)},${f1(y0)} A${r},${r} 0 0 1 ${f1(x1)},${f1(y1)} Z`;
  }

  /** The pattern as an SVG: rings by dB, the heard median per sector, dots. */
  function polarSvg(x, opts) {
    const o = opts || {};
    let shape = '', hints = '';
    x.sectors.forEach((s, i) => {
      const r = rOf(s.med != null ? s.med : 0);
      const [x0, y0] = xy(s.deg - SECTOR / 2, r), [x1, y1] = xy(s.deg + SECTOR / 2, r);
      shape += `${i ? 'L' : 'M'}${f1(x0)},${f1(y0)} A${f1(r)},${f1(r)} 0 0 1 ${f1(x1)},${f1(y1)} `;
      if (s.hint != null) {
        const rh = rOf(s.hint);
        const [hx0, hy0] = xy(s.deg - SECTOR / 2, rh), [hx1, hy1] = xy(s.deg + SECTOR / 2, rh);
        hints += `<path class="mmx-hint" d="M${f1(hx0)},${f1(hy0)} A${f1(rh)},${f1(rh)} 0 0 1 ${f1(hx1)},${f1(hy1)}"></path>`;
      }
    });
    const gaps = x.sectors.filter((s) => !s.n).map((s) => `<path class="mmx-none" d="${wedge(s.deg, R_MAX)}"></path>`).join('');
    const rings = [-10, -5, 5, 10].map((db) => `<circle class="mmx-ring" cx="${C0}" cy="${C0}" r="${rOf(db)}"></circle>`).join('');
    const spokes = [0, 45, 90, 135].map((d) => { const [a, b] = xy(d, R_MAX), [c, e] = xy(d + 180, R_MAX); return `<line class="mmx-ring" x1="${f1(a)}" y1="${f1(b)}" x2="${f1(c)}" y2="${f1(e)}"></line>`; }).join('');
    const dots = o.dots === false ? '' : x.points.map((p) => {
      const [cx, cy] = xy(p.brg, rOf(Math.max(-11, Math.min(11, p.diff))));
      const r = 2.5 + Math.min(5, Math.log10(Math.max(1, p.packets || 1)) * 1.6);
      return `<circle class="mmx-dot" cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}"><title>${esc(p.name || p.public_key.slice(0, 8))}: ${fmtDb(p.diff)} against expected, ${compass(p.brg)} ${fmtKm(p.km)}</title></circle>`;
    }).join('');
    const none = x.sectors.filter((s) => !s.n).map((s) => { const [tx, ty] = xy(s.deg, 150); return `<text class="mmx-none-t" x="${f1(tx)}" y="${f1(ty + 4)}" text-anchor="middle">none</text>`; }).join('');
    const summary = verdicts(x).map((v) => `${v.label}: ${VERDICT_WORD[v.cls].toLowerCase()}${v.med != null ? ` (${fmtDb(v.med)})` : ''}`).join('; ');
    return `<svg class="mmx-polar" viewBox="-30 -30 460 460" role="img" aria-label="${esc(`How ${o.name || 'the repeater'} hears in each direction. ${summary}.`)}">
      <defs><pattern id="mmxHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="mmx-hatch" x1="0" y1="0" x2="0" y2="8"></line></pattern></defs>
      ${gaps}${rings}${spokes}
      <circle class="mmx-expected" cx="${C0}" cy="${C0}" r="${R0}"></circle>
      <path class="mmx-shape" d="${shape}Z"></path>${hints}<g>${dots}</g>${none}
      <text class="mmx-compass" x="${C0}" y="-10" text-anchor="middle">N</text><text class="mmx-compass" x="${C0 + 212}" y="${C0 + 5}" text-anchor="middle">E</text>
      <text class="mmx-compass" x="${C0}" y="${C0 + 220}" text-anchor="middle">S</text><text class="mmx-compass" x="${C0 - 212}" y="${C0 + 5}" text-anchor="middle">W</text>
      <text class="mmx-tick" x="${C0 + 4}" y="${C0 - rOf(-10) - 4}">−10 dB</text><text class="mmx-tick" x="${C0 + 4}" y="${C0 - rOf(-5) - 4}">−5</text>
      <text class="mmx-tick" x="${C0 + 52}" y="${C0 - R0 + 6}">as expected</text>
      <text class="mmx-tick" x="${C0 + 4}" y="${C0 - rOf(5) - 4}">+5</text><text class="mmx-tick" x="${C0 + 4}" y="${C0 - rOf(10) - 4}">+10 dB</text>
    </svg>`;
  }

  // ---- Horizon view -----------------------------------------------------------

  const M_PER_DEG = 111320;

  /**
   * The skyline from the antenna: { stepDeg, angle[] (degrees above level,
   * earth's curve and refraction taken in), distM[] (where it is), h0 (the
   * antenna, metres above sea level), ground }. Directions with no terrain
   * at all get NaN.
   */
  function horizon(rep, elevAt, M, opts) {
    const o = opts || {};
    const stepDeg = o.stepDeg || 1, maxM = (o.maxKm || HORIZON_KM) * 1000;
    const effR = (M.CONFIG.kFactor || 4 / 3) * (M.CONFIG.earthRadiusM || 6371000);
    const ground = elevAt(rep.lat, rep.lon);
    if (!Number.isFinite(ground)) return null;
    const h0 = ground + M.antennaHeight(rep);
    const n = Math.round(360 / stepDeg), angle = new Float64Array(n), distM = new Float64Array(n);
    const cosLat = Math.cos(rep.lat * Math.PI / 180);
    for (let i = 0; i < n; i++) {
      const az = i * stepDeg * Math.PI / 180, sn = Math.sin(az), cs = Math.cos(az);
      let best = -Infinity, at = NaN;
      for (let d = 60; d <= maxM; d += Math.max(40, d * 0.008)) {
        const e = elevAt(rep.lat + d * cs / M_PER_DEG, rep.lon + d * sn / (M_PER_DEG * cosLat));
        if (!Number.isFinite(e)) break;
        const a = Math.atan2(e - h0 - d * d / (2 * effR), d);
        if (a > best) { best = a; at = d; }
      }
      angle[i] = best === -Infinity ? NaN : best * 180 / Math.PI;
      distM[i] = at;
    }
    return { stepDeg, angle, distM, h0, ground };
  }

  /** Where a neighbour's antenna is in that view: { az, angle, clear, ridgeKm }. */
  function sight(rep, p, elevAt, M) {
    const effR = (M.CONFIG.kFactor || 4 / 3) * (M.CONFIG.earthRadiusM || 6371000);
    const ground = elevAt(rep.lat, rep.lon), there = elevAt(p.lat, p.lon);
    if (!Number.isFinite(ground) || !Number.isFinite(there)) return null;
    const D = p.km * 1000, h0 = ground + M.antennaHeight(rep);
    const top = there + M.antennaHeight({ public_key: p.public_key, lat: p.lat, lon: p.lon });
    const angle = Math.atan2(top - h0 - D * D / (2 * effR), D) * 180 / Math.PI;
    // the highest thing in the way, short of the neighbour
    let worst = -Infinity, worstD = NaN;
    const n = Math.max(2, Math.min(800, Math.round(D / 40)));
    for (let i = 1; i < n; i++) {
      const t = i / n, d = D * t;
      const e = elevAt(rep.lat + (p.lat - rep.lat) * t, rep.lon + (p.lon - rep.lon) * t);
      if (!Number.isFinite(e)) continue;
      const a = Math.atan2(e - h0 - d * d / (2 * effR), d) * 180 / Math.PI;
      if (a > worst) { worst = a; worstD = d; }
    }
    return { az: p.brg, angle, clear: !(worst > angle), ridgeKm: worst > angle ? worstD / 1000 : null };
  }

  /**
   * The panorama: the skyline filled in, the neighbours as dots (filled in
   * sight, rings behind the terrain), and under it a band coloured by what
   * the X-ray found in each direction.
   */
  function horizonSvg(h, marks, x, opts) {
    const o = opts || {};
    const W = 1080, H = 292, top = 16, bottom = 240, band = 252;
    const vals = Array.from(h.angle).filter(Number.isFinite).concat(marks.map((m) => m.angle));
    if (!vals.length) return '';
    const lo = Math.min(-1, Math.min(...vals) - 0.3), hi = Math.max(0.5, Math.max(...vals) + 0.4);
    const X = (az) => (((az % 360) + 360) % 360) / 360 * W;
    const Y = (a) => top + (hi - a) / (hi - lo) * (bottom - top);
    let d = `M0,${bottom} `;
    for (let i = 0; i <= h.angle.length; i++) {
      const a = h.angle[i % h.angle.length];
      d += `L${f1(i * h.stepDeg / 360 * W)},${f1(Y(Number.isFinite(a) ? a : lo))} `;
    }
    d += `L${W},${bottom} Z`;
    const level = `<line class="mmx-level" x1="0" y1="${f1(Y(0))}" x2="${W}" y2="${f1(Y(0))}"></line><text class="mmx-tick" x="4" y="${f1(Y(0) - 4)}">level with the antenna</text>`;
    const ticks = [0, 45, 90, 135, 180, 225, 270, 315, 360].map((az) => `<line class="mmx-axis" x1="${f1(X(az === 360 ? 359.999 : az))}" y1="${bottom}" x2="${f1(X(az === 360 ? 359.999 : az))}" y2="${bottom + 6}"></line><text class="mmx-compass" x="${f1(az === 360 ? W : X(az))}" y="${band + 32}" text-anchor="${az === 0 ? 'start' : az === 360 ? 'end' : 'middle'}">${COMPASS16[(az / 22.5) % 16]}</text>`).join('');
    const bandCells = x ? x.sectors.map((s) => {
      const c = sectorClass(s);
      const x0 = X(s.deg - SECTOR / 2), w = SECTOR / 360 * W;
      // sector 0 straddles north: split it over both ends
      const cell = (a, ww) => `<rect class="mmx-band mmx-band--${c}" x="${f1(a)}" y="${band}" width="${f1(ww)}" height="10"><title>${cap(DIRS[s.k])}: ${VERDICT_WORD[c].toLowerCase()}${s.med != null ? ' ' + fmtDb(s.med) : ''}</title></rect>`;
      return s.k === 0 ? cell(0, w / 2) + cell(W - w / 2, w / 2) : cell(x0, w);
    }).join('') : '';
    // label the busiest few, staggered so they don't sit on each other
    const labelled = new Set(marks.slice().sort((a, b) => (b.packets || 0) - (a.packets || 0)).slice(0, o.labels || 9).map((m) => m.key));
    const placed = [];
    const dots = marks.map((m) => {
      const cx = X(m.az), cy = Y(m.angle);
      let t = '';
      if (labelled.has(m.key)) {
        let ly = cy - 10;
        while (placed.some((q) => Math.abs(q.x - cx) < 90 && Math.abs(q.y - ly) < 13)) ly -= 13;
        ly = Math.max(top + 10, ly);
        placed.push({ x: cx, y: ly });
        const anchor = cx < 60 ? 'start' : cx > W - 60 ? 'end' : 'middle';
        const lead = cy - ly > 16 ? `<line class="mmx-lead" x1="${f1(cx)}" y1="${f1(cy - 6)}" x2="${f1(cx)}" y2="${f1(ly + 3)}"></line>` : '';
        t = `${lead}<text class="mmx-mark-t" x="${f1(cx)}" y="${f1(ly)}" text-anchor="${anchor}">${esc(m.name)}</text>`;
      }
      return `<circle class="mmx-mark ${m.clear ? 'is-clear' : 'is-behind'}" cx="${f1(cx)}" cy="${f1(cy)}" r="5"><title>${esc(m.name)}: ${m.clear ? 'in sight' : `behind the terrain${m.ridgeKm ? `, ${fmtKm(m.ridgeKm)} out` : ''}`}, ${compass(m.az)} ${fmtKm(m.km)}</title></circle>${t}`;
    }).join('');
    const inSight = marks.filter((m) => m.clear).length;
    return `<svg class="mmx-horizon" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`The skyline all the way round from ${o.name || 'the antenna'}, with ${marks.length} neighbours: ${inSight} in sight, ${marks.length - inSight} behind the terrain.`)}">
      <rect class="mmx-sky" x="0" y="${top}" width="${W}" height="${bottom - top}"></rect>
      <path class="mmx-land" d="${d}"></path>${level}${ticks}${bandCells}${dots}
    </svg>`;
  }

  // ---- The card ---------------------------------------------------------------

  /** The card's inside; bare (no card or heading of its own) for a page
   * that gives it a heading, as MediaMeshLab does. */
  function cardHtml(bare) {
    return `${bare ? '<div class="mmx-card mmx-card--bare" id="mmXray">' : `<div class="analytics-row"><div class="analytics-card flex-1 mmx-card" id="mmXray">
      <h3>Antenna X-ray <span class="mmx-new">NEW</span></h3>`}
      <p class="text-muted ${bare ? 'mml-note' : 'mm-ins-sub'}">How each repeater's antenna really hears, worked out from links the analyzer already hears. Every neighbour heard is a direction and a strength; against what its distance, the terrain and both antenna heights say it should be, what's left in each direction draws the antenna's pattern. Radio2 shares the antenna with the main mesh, so all its links count.</p>
      <div class="mmx-pick">
        <label for="mmxRep">Repeater</label>
        <div class="mmx-combo">
          <input id="mmxRep" type="search" role="combobox" aria-expanded="false" aria-controls="mmxRepList" aria-autocomplete="list" autocomplete="off" placeholder="Search MediaMesh repeaters">
          <ul id="mmxRepList" class="mmx-list" role="listbox" aria-label="MediaMesh repeaters" hidden></ul>
        </div>
        <span class="text-muted mmx-pick-note">Busiest on MediaMesh first</span>
        <div class="mmj-toggles mmx-views" role="group" aria-label="View">
          <button type="button" class="mmj-toggle" data-mmx-view="pattern" aria-pressed="true">Pattern</button>
          <button type="button" class="mmj-toggle" data-mmx-view="horizon" aria-pressed="false">Horizon</button>
        </div>
      </div>
      <div class="mmx-body" id="mmxBody" aria-live="polite"><p class="text-muted">Pick a repeater.</p></div>
    </div>${bare ? '' : '</div>'}`;
  }

  function patternHtml(st) {
    const { x, rep, M } = st;
    const vs = verdicts(x);
    const cards = vs.map((v) => `<div class="mmx-verdict mmx-verdict--${v.cls}"><span class="mmx-verdict-dir">${esc(v.label)}</span><strong>${VERDICT_WORD[v.cls]}</strong><span>${verdictText(v, st.repGround)}</span></div>`).join('');
    const far = x.points.slice().sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 8);
    const rows = far.map((p) => `<tr><td>${esc(p.name || p.public_key.slice(0, 8))}</td><td>${compass(p.brg)} ${Math.round(p.brg)}°</td><td class="mm-ins-num">${fmtKm(p.km)}</td><td class="mm-ins-num">${fmtDb(p.snr).replace(' dB', '')}</td><td class="mm-ins-num mmx-diff ${p.diff >= 0 ? 'is-up' : 'is-down'}">${fmtDb(p.diff)}</td><td class="mm-ins-num">${fmtN(p.packets || 0)}</td><td>${p.heard_by === 'it' ? 'it heard them' : p.heard_by === 'them' ? 'they heard it' : 'both ways'}</td></tr>`).join('');
    const total = x.points.reduce((a, p) => a + (p.packets || 0), 0);
    const sameWay = (() => {
      // the widest spread inside one judged sector: why it's medians
      let best = null;
      x.sectors.filter((s) => s.n >= JUDGE_N).forEach((s) => {
        const ins = x.points.filter((p) => sectorOf(p.brg) === s.k);
        const hi = ins.reduce((a, p) => (p.diff > a.diff ? p : a)), lo = ins.reduce((a, p) => (p.diff < a.diff ? p : a));
        if (!best || hi.diff - lo.diff > best.hi.diff - best.lo.diff) best = { hi, lo, s };
      });
      return best && best.hi.diff - best.lo.diff >= 8
        ? `Neighbours in the same direction can differ a lot (${esc(best.hi.name)} ${fmtDb(best.hi.diff)}, ${esc(best.lo.name)} ${fmtDb(best.lo.diff)}, both ${DIRS[best.s.k]}): that's their antennas, power and height, not this one's. So each direction takes the median, and needs ${JUDGE_N} or more neighbours to count.`
        : `Each direction takes the median of its neighbours, and needs ${JUDGE_N} or more to count: one neighbour's own antenna or power shouldn't decide it.`;
    })();
    return `<div class="mmx-grid">
      <figure class="mmx-fig">
        ${polarSvg(x, { name: rep.name, dots: st.dots })}
        <figcaption class="mmx-key">
          <span><i class="mmx-sw mmx-sw--shape"></i>Heard: median per 30°</span>
          <span><i class="mmx-sw mmx-sw--expected"></i>As expected</span>
          <span><i class="mmx-sw mmx-sw--hint"></i>1 or 2 neighbours</span>
          <span><i class="mmx-sw mmx-sw--dot"></i>One neighbour (bigger: more heard)</span>
          <span><i class="mmx-sw mmx-sw--none"></i>No neighbours</span>
        </figcaption>
        <label class="mmx-dots"><input type="checkbox" data-mmx-dots${st.dots === false ? '' : ' checked'}> Show each neighbour</label>
      </figure>
      <div class="mmx-side">
        <div class="mmx-head"><h4>${esc(rep.name || rep.public_key.slice(0, 8))}</h4><span class="text-muted">${rep.near ? esc(rep.near) + ' · ' : ''}${x.points.length} neighbour${x.points.length === 1 ? '' : 's'} with a place and an SNR, ${fmtN(total)} packets${x.skipped ? ` · ${x.skipped} without terrain under them left out` : ''}</span></div>
        <div class="mmx-verdicts">${cards}</div>
        <div class="mmx-model"><span>${esc(againstModel(x, rep, M))}</span>${st.onUse && x.sectors.some((s) => s.med != null) ? `<button type="button" class="tab-btn mmx-use" data-mmx-use>${st.used === rep.public_key ? 'Using its pattern above' : 'Use this pattern in the Lab'}</button>` : st.onUse ? '' : ' <a href="#/mediamesh-lab">Open MediaMeshLab</a> to try another antenna there.'}</div>
        <h4 class="mmj-h4">Furthest from expected</h4>
        <div class="mm-ins-scroll"><table class="analytics-table mm-ins-table mmx-table"><thead><tr><th scope="col">Neighbour</th><th scope="col">Toward</th><th scope="col" class="mm-ins-num">Away</th><th scope="col" class="mm-ins-num">SNR</th><th scope="col" class="mm-ins-num">Against expected</th><th scope="col" class="mm-ins-num">Packets</th><th scope="col">Measured</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="text-muted mmj-note">${sameWay}</p>
      </div>
    </div>`;
  }

  function horizonHtml(st) {
    const { h, x, rep } = st;
    if (!h) return '<p class="text-muted">No terrain under this repeater, so no skyline.</p>';
    const marks = x ? x.points.map((p) => {
      const s = sight(rep, p, st.elevAt, st.M);
      return s ? Object.assign(s, { key: p.public_key, name: p.name || p.public_key.slice(0, 8), km: p.km, packets: p.packets, diff: p.diff }) : null;
    }).filter(Boolean) : [];
    const valid = Array.from(h.angle).filter(Number.isFinite);
    const highest = valid.length ? Math.max(...valid) : NaN;
    const iHigh = Array.from(h.angle).indexOf(highest);
    const open = valid.filter((a) => a <= 0).length / Math.max(1, valid.length);
    const behind = marks.filter((m) => !m.clear).sort((a, b) => (b.packets || 0) - (a.packets || 0));
    const inSight = marks.length - behind.length;
    const behindList = behind.slice(0, 6).map((m) => `<li><strong>${esc(m.name)}</strong> <span class="text-muted">${compass(m.az)} ${fmtKm(m.km)}${m.ridgeKm ? `, terrain ${fmtKm(m.ridgeKm)} out in the way` : ''}${Number.isFinite(m.diff) ? ` · heard ${fmtDb(m.diff)} against expected` : ''}</span></li>`).join('');
    return `<figure class="mmx-fig mmx-fig--wide">
        <div class="mmx-pano">${horizonSvg(h, marks, x, { name: rep.name })}</div>
        <figcaption class="mmx-key">
          <span><i class="mmx-sw mmx-sw--clear"></i>Neighbour in sight</span>
          <span><i class="mmx-sw mmx-sw--behind"></i>Behind the terrain</span>
          <span><i class="mmx-sw mmx-sw--ok"></i><i class="mmx-sw mmx-sw--strong"></i><i class="mmx-sw mmx-sw--weak"></i>X-ray: as expected, stronger, weaker</span>
          <span>Heights stretched so the skyline shows</span>
        </figcaption>
      </figure>
      <div class="mmx-tiles">
        <div class="mm-ins-tile"><div class="mm-ins-big">${Math.round(h.h0).toLocaleString()} m</div><div class="mm-ins-label">antenna above sea level (${Math.round(h.ground).toLocaleString()} m ground + ${Math.round(h.h0 - h.ground)} m up)</div></div>
        <div class="mm-ins-tile"><div class="mm-ins-big">${Math.round(open * 100)}%</div><div class="mm-ins-label">of the way round the skyline is below the antenna</div></div>
        <div class="mm-ins-tile"><div class="mm-ins-big">${Number.isFinite(highest) ? (highest >= 0 ? '+' : '−') + Math.abs(highest).toFixed(1) + '°' : '—'}</div><div class="mm-ins-label">highest skyline, ${iHigh >= 0 ? `${compass(iHigh * h.stepDeg)}, ${fmtKm(h.distM[iHigh] / 1000)} away` : ''}</div></div>
        <div class="mm-ins-tile"><div class="mm-ins-big">${inSight} of ${marks.length}</div><div class="mm-ins-label">neighbours in sight of the antenna</div></div>
      </div>
      ${behind.length ? `<h4 class="mmj-h4">Heard though behind the terrain</h4><ul class="mmx-behind">${behindList}</ul><p class="text-muted mmj-note">LoRa bends over ridges and bounces off buildings, so these still get through, just weaker. The terrain is about 30 to 150 m per pixel, so trees and buildings aren't in it.</p>` : ''}`;
  }

  /**
   * Sets the card up on the MediaMesh tab. el: the tab; mm: its data.
   * opts.fetch / opts.loadTile for tests. Returns a destroy function.
   */
  function init(el, mm, opts) {
    const M = root.MediaMeshCoverage;
    if (!el || !M || !mm) return () => {};
    const reps = (mm.repeaters || []).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && !r.position_from_name)
      .sort((a, b) => (b.media_relayed_7d || 0) - (a.media_relayed_7d || 0) || String(a.name || '').localeCompare(String(b.name || '')));
    if (!reps.length) return () => {};
    const o = opts || {};
    if (o.container) o.container.innerHTML = cardHtml(true);
    else {
      const anchor = el.querySelector('#mmCoverageCard');
      const row = anchor && anchor.closest('.analytics-row');
      if (row) row.insertAdjacentHTML('afterend', cardHtml());
      else el.insertAdjacentHTML('beforeend', cardHtml());
    }
    const card = (o.container || el).querySelector('#mmXray');
    const input = card.querySelector('#mmxRep'), list = card.querySelector('#mmxRepList'), body = card.querySelector('#mmxBody');
    const get = (opts && opts.fetch) || ((u) => root.CSApi.fetch(u).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }));
    const st = { rep: null, view: 'pattern', dots: true, x: null, h: null, elevAt: null, M, repGround: NaN, seq: 0, onUse: o.onUse || null, used: null };
    let active = -1, shown = [];
    let destroyed = false;

    function nameOf(r) { return r.name || r.public_key.slice(0, 8); }
    function renderList() {
      const q = input.value === (st.rep && nameOf(st.rep)) ? '' : input.value.trim().toLowerCase();
      shown = reps.filter((r) => !q || (nameOf(r) + ' ' + (r.near || '')).toLowerCase().includes(q));
      list.innerHTML = shown.length ? shown.map((r, i) => `<li id="mmxOpt${i}" role="option" aria-selected="${st.rep && r.public_key === st.rep.public_key}" class="mmx-opt${i === active ? ' is-active' : ''}" data-mmx-i="${i}"><span>${esc(nameOf(r))} <span class="text-muted">${esc(r.near || '')}</span></span><span class="text-muted">${fmtN(r.media_relayed_7d || 0)} relayed</span></li>`).join('')
        : '<li class="mmx-opt-none text-muted">No MediaMesh repeater by that name.</li>';
      input.setAttribute('aria-activedescendant', active >= 0 ? 'mmxOpt' + active : '');
    }
    function openList(on) { list.hidden = !on; input.setAttribute('aria-expanded', String(on)); if (on) renderList(); }

    function draw() {
      if (destroyed || !st.rep) return;
      if (!st.x && st.view === 'pattern') return;
      body.innerHTML = st.view === 'pattern'
        ? (st.x ? patternHtml(st) : '<p class="text-muted">No links with an SNR and a place yet.</p>')
        : horizonHtml(st);
    }

    async function pick(r) {
      st.rep = r; st.x = null; st.h = null;
      input.value = nameOf(r); openList(false);
      const seq = ++st.seq;
      body.innerHTML = `<p class="text-muted">Loading ${esc(nameOf(r))}'s links and terrain…</p>`;
      let data;
      try { data = await get('/api/analytics/mediamesh/xray?pk=' + encodeURIComponent(r.public_key)); } catch (e) {
        if (seq === st.seq) body.innerHTML = `<p class="text-muted">Couldn't load its links (${esc(e.message)}).</p>`;
        return;
      }
      if (seq !== st.seq || destroyed) return;
      const links = (data && data.links) || [];
      const plan = M.terrainPlan([r].concat(links), Object.assign({}, M.CONFIG.modes.repeater, { radiusKm: HORIZON_KM }));
      const terrain = await M.loadTerrainLevels(plan, opts && opts.loadTile);
      if (seq !== st.seq || destroyed) return;
      st.elevAt = terrain.elevAt;
      st.repGround = terrain.elevAt(r.lat, r.lon);
      if (!Number.isFinite(st.repGround)) { body.innerHTML = '<p class="text-muted">The elevation tiles for this spot couldn\'t be loaded.</p>'; return; }
      st.x = links.length ? analyse(r, links, terrain.elevAt, M) : null;
      if (st.x && o.onPattern) { try { o.onPattern(r, patternOf(st.x)); } catch (_) { /* the page's */ } }
      // the skyline is the slow part: after the pattern is up
      draw();
      await new Promise((res) => setTimeout(res, 0));
      if (seq !== st.seq || destroyed) return;
      st.h = horizon(r, terrain.elevAt, M);
      if (st.view === 'horizon') draw();
    }

    const onInput = () => { active = -1; openList(true); };
    const onFocus = () => { input.select(); openList(true); };
    const onKey = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) openList(true);
        active = shown.length ? (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length : -1;
        renderList();
        const li = list.querySelector('.is-active');
        if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' });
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
      const opt = e.target.closest('[data-mmx-i]');
      if (opt) { pick(shown[Number(opt.dataset.mmxI)]); return; }
      if (e.target.closest('[data-mmx-use]') && st.onUse && st.x && st.rep) {
        if (st.onUse(st.rep, patternOf(st.x)) !== false) { st.used = st.rep.public_key; draw(); }
        return;
      }
      const v = e.target.closest('[data-mmx-view]');
      if (v) {
        st.view = v.dataset.mmxView;
        card.querySelectorAll('[data-mmx-view]').forEach((b) => b.setAttribute('aria-pressed', String(b === v)));
        if (st.view === 'horizon' && !st.h && st.elevAt) { body.innerHTML = '<p class="text-muted">Working out the skyline…</p>'; setTimeout(() => { st.h = horizon(st.rep, st.elevAt, M); draw(); }, 0); return; }
        draw();
      }
    };
    const onChange = (e) => { if (e.target.matches('[data-mmx-dots]')) { st.dots = e.target.checked; draw(); } };
    input.addEventListener('input', onInput);
    input.addEventListener('focus', onFocus);
    input.addEventListener('keydown', onKey);
    input.addEventListener('blur', onBlur);
    list.addEventListener('mousedown', (e) => e.preventDefault());
    card.addEventListener('click', onClick);
    card.addEventListener('change', onChange);
    pick(reps[0]);
    return () => {
      destroyed = true;
      card.removeEventListener('click', onClick);
      card.removeEventListener('change', onChange);
    };
  }

  root.MediaMeshXray = { analyse, patternOf, sectorOf, sectorClass, verdicts, verdictText, againstModel, polarSvg, horizon, sight, horizonSvg, cardHtml, patternHtml, horizonHtml, init, median, SECTOR, JUDGE_N };
})(typeof window !== 'undefined' ? window : globalThis);
