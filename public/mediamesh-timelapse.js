/* === CoreScope — mediamesh-timelapse.js ===
 * Mesh growth time-lapse (docs/mediamesh-xray.md): the coverage card's
 * "Play growth", made into a video to post. Each MediaMesh repeater joins on
 * the day it was first seen, and the coverage it adds lights up; the date,
 * the repeaters and the area count up beside it. Drawn on its own canvas
 * (the shaded terrain from the same elevation tiles, the coverage from the
 * card's estimate) and recorded in the browser with MediaRecorder: MP4
 * where the browser records it, WebM otherwise.
 *
 * mediamesh-coverage.js calls attach() with its map's estimate and terrain.
 */
'use strict';

(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const DAY_MS = 86400000;
  const FPS = 30;

  const FORMATS = {
    post: { label: 'Instagram post', size: '1080 × 1350', w: 1080, h: 1350 },
    story: { label: 'Reels, Shorts, TikTok', size: '1080 × 1920', w: 1080, h: 1920 },
    wide: { label: 'YouTube', size: '1920 × 1080', w: 1920, h: 1080 },
  };
  // CascadiaMesh's own colours (navy, blue, green; gold only to pick out),
  // or MediaMesh's pink, as on the analyzer.
  const THEMES = {
    cascadia: { label: 'CascadiaMesh', bg: '#14213D', water: [16, 30, 58], land: [38, 64, 104], cover: [143, 182, 115], glow: [255, 216, 116], dot: '#ffffff', accent: '#FFD874', text: '#ffffff', muted: '#c9d4ea' },
    mediamesh: { label: 'MediaMesh pink', bg: '#0b1424', water: [10, 20, 40], land: [34, 48, 80], cover: [232, 121, 249], glow: [250, 232, 255], dot: '#ffffff', accent: '#f0abfc', text: '#ffffff', muted: '#c7cde0' },
  };
  const SECONDS = { intro: 1.5, outro: 3.5 };

  // ---- Pure parts (tested) ---------------------------------------------------

  /**
   * When each cell of the estimate first had coverage: the earliest
   * first-seen (ms) of the repeaters reaching it, Infinity where none does.
   * times[ri]: repeater ri's first-seen, NaN when unknown (counted from the
   * start). One pass over every raster.
   */
  function firstCovered(cov, times, start) {
    const out = new Float64Array(cov.width * cov.height).fill(Infinity);
    cov.rasters.forEach((r, ri) => {
      if (!r || !r.data) return;
      const t = Number.isFinite(times[ri]) ? times[ri] : start;
      const data = r.data;
      for (let y = 0; y < r.h; y++) {
        let i = (r.row0 + y) * cov.width + r.col0, j = y * r.w;
        for (let x = 0; x < r.w; x++, i++, j++) {
          if (data[j] >= 0 && t < out[i]) out[i] = t;
        }
      }
    });
    return out;
  }

  /**
   * The box to show: around every covered cell and repeater, padded, then
   * widened in one direction to the map area's shape (aspect = w / h in
   * pixels), in degrees, with the cos(latitude) of the middle.
   */
  function fitBox(cov, first, reps, aspect) {
    const b = cov.bounds;
    let s = 90, n = -90, w = 180, e = -180;
    const dLat = (b.north - b.south) / cov.height, dLon = (b.east - b.west) / cov.width;
    for (let row = 0, i = 0; row < cov.height; row++) {
      for (let col = 0; col < cov.width; col++, i++) {
        if (first[i] === Infinity) continue;
        const lat = b.north - (row + 0.5) * dLat, lon = b.west + (col + 0.5) * dLon;
        if (lat < s) s = lat; if (lat > n) n = lat; if (lon < w) w = lon; if (lon > e) e = lon;
      }
    }
    (reps || []).forEach((r) => { s = Math.min(s, r.lat); n = Math.max(n, r.lat); w = Math.min(w, r.lon); e = Math.max(e, r.lon); });
    if (s > n) return null;
    const k = Math.cos(((s + n) / 2) * Math.PI / 180);
    const pad = 0.06;
    let hDeg = (n - s) * (1 + 2 * pad), wDeg = (e - w) * (1 + 2 * pad);
    // in "screen degrees", a degree of longitude is k as wide as one of latitude
    if (wDeg * k / hDeg < aspect) wDeg = hDeg * aspect / k; else hDeg = wDeg * k / aspect;
    const cLat = (s + n) / 2, cLon = (w + e) / 2;
    return { south: cLat - hDeg / 2, north: cLat + hDeg / 2, west: cLon - wDeg / 2, east: cLon + wDeg / 2 };
  }

  /** Where the map, the title and the figures go in a frame of w × h. */
  function layout(w, h) {
    if (w > h) {
      const side = Math.round(w * 0.3);
      return { map: { x: side, y: 0, w: w - side, h }, panel: { x: 64, y: 72, w: side - 112, h: h - 144 }, wide: true };
    }
    const head = Math.round(h * (h / w > 1.5 ? 0.2 : 0.17)), foot = Math.round(h * (h / w > 1.5 ? 0.16 : 0.15));
    return { map: { x: 0, y: head, w, h: h - head - foot }, panel: { x: 64, y: 60, w: w - 128, h: head - 60 }, foot: { x: 64, y: h - foot + 28, w: w - 128, h: foot - 56 }, wide: false };
  }

  /** The days the video runs over, and where it is at a second into it. */
  function timeline(starts, nowMs, growSec) {
    const ts = starts.filter(Number.isFinite);
    if (!ts.length) return null;
    const start = Math.floor(Math.min(...ts) / DAY_MS) * DAY_MS;
    const end = Math.max(start + DAY_MS, nowMs);
    const total = SECONDS.intro + growSec + SECONDS.outro;
    return {
      start, end, total, growSec,
      at(sec) {
        const f = Math.max(0, Math.min(1, (sec - SECONDS.intro) / growSec));
        // ease in and out, so the start and the end linger a little
        const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
        return start + (end - start) * e;
      },
    };
  }

  /** A length that suits the span: about a third of a second a day, 10 to 24 s. */
  function growSeconds(days) { return Math.max(10, Math.min(24, Math.round(days / 3))); }

  /** The first type this browser records, MP4 before WebM. */
  function pickMime(isSupported) {
    const want = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.4d0028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (const m of want) { try { if (isSupported(m)) return m; } catch (_) { /* next */ } }
    return '';
  }

  /** How many land cells were covered by each time: a sorted list to count with. */
  function areaTimes(cov, first) {
    const out = [];
    for (let i = 0; i < first.length; i++) if (first[i] !== Infinity && !(cov.water && cov.water[i])) out.push(first[i]);
    return Float64Array.from(out).sort();
  }
  function countUpTo(sorted, t) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= t) lo = m + 1; else hi = m; }
    return lo;
  }

  // ---- Drawing ---------------------------------------------------------------

  /**
   * Everything that doesn't change from frame to frame: the shaded terrain
   * and, per map pixel, when it first had coverage.
   */
  function prepare(cov, elevAt, box, map, theme) {
    const W = map.w, H = map.h;
    const elev = new Float32Array(W * H);
    for (let y = 0, i = 0; y < H; y++) {
      const lat = box.north - (y + 0.5) / H * (box.north - box.south);
      for (let x = 0; x < W; x++, i++) {
        const e = elevAt(lat, box.west + (x + 0.5) / W * (box.east - box.west));
        elev[i] = Number.isFinite(e) ? e : NaN;
      }
    }
    const base = new Uint8ClampedArray(W * H * 4);
    const mPerPx = (box.north - box.south) * 111320 / H;
    for (let y = 0, i = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++) {
        const e = elev[i];
        let c;
        if (!Number.isFinite(e) || e <= 0.5) c = theme.water;
        else {
          // light from the northwest
          const ex = elev[i + (x < W - 1 ? 1 : 0)] - elev[i - (x > 0 ? 1 : 0)];
          const ey = elev[i + (y < H - 1 ? W : 0)] - elev[i - (y > 0 ? W : 0)];
          const shade = Math.max(-1, Math.min(1, (-ex + ey) / (4 * mPerPx) * 2));
          const lift = Math.min(1, e / 1500) * 0.25;
          c = theme.land.map((v) => v * (1 + shade * 0.45 + lift));
        }
        base[i * 4] = c[0]; base[i * 4 + 1] = c[1]; base[i * 4 + 2] = c[2]; base[i * 4 + 3] = 255;
      }
    }
    const b = cov.bounds, first = cov._first;
    const px = new Float64Array(W * H).fill(Infinity);
    for (let y = 0, i = 0; y < H; y++) {
      const lat = box.north - (y + 0.5) / H * (box.north - box.south);
      const row = Math.floor((b.north - lat) / (b.north - b.south) * cov.height);
      if (row < 0 || row >= cov.height) { i += W; continue; }
      for (let x = 0; x < W; x++, i++) {
        const col = Math.floor((box.west + (x + 0.5) / W * (box.east - box.west) - b.west) / (b.east - b.west) * cov.width);
        if (col >= 0 && col < cov.width) px[i] = first[row * cov.width + col];
      }
    }
    return { base, px, W, H };
  }

  /** Text at up to size px, smaller until it fits maxW: never squeezed. */
  function fitText(ctx, text, x, y, maxW, size, weight, font) {
    let px = size;
    ctx.font = `${weight} ${px}px ${font}`;
    while (px > 10 && ctx.measureText(text).width > maxW) { px -= 2; ctx.font = `${weight} ${px}px ${font}`; }
    ctx.fillText(text, x, y);
  }

  function drawFrame(ctx, f, p, theme, t, sec) {
    const { layoutBox: lay, box, reps, times, area, cellKm2, fmt } = f;
    const m = lay.map;
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, fmt.w, fmt.h);
    // the map: terrain, then coverage so far, the newest glowing
    const img = f.img;
    const d = img.data, base = p.base, px = p.px, glowMs = 4 * DAY_MS;
    const [cr, cg, cb] = theme.cover, [gr, gg, gb] = theme.glow;
    for (let i = 0, n = px.length; i < n; i++) {
      const k = i * 4, ft = px[i];
      if (ft > t) { d[k] = base[k]; d[k + 1] = base[k + 1]; d[k + 2] = base[k + 2]; d[k + 3] = 255; continue; }
      const age = t - ft;
      const g = age < glowMs ? 1 - age / glowMs : 0;
      const a = 0.62 + 0.25 * g;
      const r = cr + (gr - cr) * g * 0.7, gg2 = cg + (gg - cg) * g * 0.7, bb = cb + (gb - cb) * g * 0.7;
      d[k] = base[k] * (1 - a) + r * a; d[k + 1] = base[k + 1] * (1 - a) + gg2 * a; d[k + 2] = base[k + 2] * (1 - a) + bb * a; d[k + 3] = 255;
    }
    ctx.putImageData(img, m.x, m.y);
    // repeaters, all alike; a ring goes out as each one joins
    const X = (lon) => m.x + (lon - box.west) / (box.east - box.west) * m.w;
    const Y = (lat) => m.y + (box.north - lat) / (box.north - box.south) * m.h;
    const dotR = Math.max(5, Math.round(Math.min(m.w, m.h) / 150));
    reps.forEach((r, i) => {
      if (!(times[i] <= t)) return;
      const x = X(r.lon), y = Y(r.lat);
      const age = (t - times[i]) / DAY_MS;
      if (age < 3) {
        ctx.beginPath();
        ctx.arc(x, y, dotR + age * dotR * 3, 0, Math.PI * 2);
        ctx.strokeStyle = theme.accent;
        ctx.globalAlpha = 1 - age / 3;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, Math.PI * 2);
      ctx.fillStyle = theme.dot;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = theme.bg;
      ctx.stroke();
    });
    // the words
    const n = times.filter((v) => v <= t).length;
    const km2 = countUpTo(area, t) * cellKm2;
    const day = new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
    const font = f.font;
    const P = lay.panel;
    const big = lay.wide ? 84 : Math.round(fmt.w * 0.085);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = theme.muted;
    ctx.font = `600 ${Math.round(big * 0.36)}px ${font}`;
    ctx.fillText('MediaMesh grows', P.x, P.y + big * 0.4);
    ctx.fillStyle = theme.text;
    fitText(ctx, day, P.x, P.y + big * 1.45, P.w, big, 700, font);
    const figs = [[n.toLocaleString(), n === 1 ? 'repeater' : 'repeaters'], [Math.round(km2).toLocaleString() + ' km²', f.areaLabel]];
    if (lay.wide) {
      figs.forEach(([v, l], j) => {
        const y = P.y + big * 3.1 + j * big * 1.9;
        ctx.fillStyle = theme.accent; fitText(ctx, v, P.x, y, P.w, Math.round(big * 0.82), 700, font);
        ctx.fillStyle = theme.muted; fitText(ctx, l, P.x, y + big * 0.48, P.w, Math.round(big * 0.3), 500, font);
      });
      ctx.fillStyle = theme.muted; ctx.font = `600 ${Math.round(big * 0.3)}px ${font}`;
      ctx.fillText('CascadiaMesh.org', P.x, P.y + P.h);
    } else {
      const F = lay.foot, colW = F.w / 2;
      figs.forEach(([v, l], j) => {
        ctx.fillStyle = theme.accent; fitText(ctx, v, F.x + j * colW, F.y + big * 0.75, colW - 24, Math.round(big * 0.8), 700, font);
        ctx.fillStyle = theme.muted; fitText(ctx, l, F.x + j * colW, F.y + big * 1.2, colW - 24, Math.round(big * 0.3), 500, font);
      });
      ctx.fillStyle = theme.muted; ctx.font = `600 ${Math.round(big * 0.3)}px ${font}`;
      ctx.textAlign = 'right'; ctx.fillText('CascadiaMesh.org', fmt.w - 64, F.y + F.h); ctx.textAlign = 'left';
    }
    // a thin bar for how far through it is
    const prog = Math.max(0, Math.min(1, (t - f.tl.start) / (f.tl.end - f.tl.start)));
    ctx.fillStyle = theme.muted; ctx.globalAlpha = 0.25;
    ctx.fillRect(0, fmt.h - 8, fmt.w, 8);
    ctx.globalAlpha = 1; ctx.fillStyle = theme.accent;
    ctx.fillRect(0, fmt.h - 8, fmt.w * prog, 8);
    return sec;
  }

  // ---- The panel on the card --------------------------------------------------

  function panelHtml(sel) {
    const fmts = Object.entries(FORMATS).map(([k, f]) => `<label class="mmt-choice"><input type="radio" name="mmtFormat" value="${k}"${k === sel.format ? ' checked' : ''}> <span><strong>${esc(f.label)}</strong> <span class="text-muted">${f.size}</span></span></label>`).join('');
    const themes = Object.entries(THEMES).map(([k, t]) => `<label class="mmt-choice"><input type="radio" name="mmtTheme" value="${k}"${k === sel.theme ? ' checked' : ''}> <span>${esc(t.label)}</span></label>`).join('');
    return `<div class="mmt-panel" id="mmtPanel">
      <div class="mmt-opts">
        <fieldset><legend>Size</legend>${fmts}</fieldset>
        <fieldset><legend>Colours</legend>${themes}</fieldset>
      </div>
      <div class="mmt-go">
        <button type="button" class="tab-btn mmt-make" data-mmt-make>Make the video</button>
        <span class="text-muted mmt-status" id="mmtStatus" aria-live="polite">It records as it plays, about ${'{SECS}'} seconds. Keep this tab in front until it's done.</span>
      </div>
      <div class="mmt-out" id="mmtOut" hidden></div>
    </div>`;
  }

  /**
   * On the coverage card, beside "Play growth". ctx: { el (the card),
   * shown(), terrain(), modeLabel() }. Returns a destroy function.
   */
  function attach(ctx) {
    const timeEl = ctx.el.querySelector('#mmCovTime');
    if (!timeEl || typeof document === 'undefined') return () => {};
    const canRecord = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && HTMLCanvasElement.prototype.captureStream;
    timeEl.insertAdjacentHTML('beforeend', `<button type="button" class="tab-btn mmt-open" data-mmt-open aria-expanded="false"${canRecord ? '' : ' disabled title="This browser can\'t record video"'}><svg class="ph-icon" aria-hidden="true"><use href="/icons/phosphor-sprite.svg#ph-film-strip"/></svg> Make a video</button>`);
    const sel = { format: 'post', theme: 'cascadia' };
    let panel = null, busy = false, url = '', stopped = false;

    function growSecFor() {
      const cov = ctx.shown();
      if (!cov) return 12;
      const ts = cov.reps.map((r) => Date.parse(r.first_seen)).filter(Number.isFinite);
      return ts.length ? growSeconds((Date.now() - Math.min(...ts)) / DAY_MS) : 12;
    }

    function open(on) {
      const btn = timeEl.querySelector('[data-mmt-open]');
      if (btn) btn.setAttribute('aria-expanded', String(on));
      if (!on) { if (panel) panel.remove(); panel = null; return; }
      timeEl.insertAdjacentHTML('afterend', panelHtml(sel).replace('{SECS}', String(Math.round(growSecFor() + SECONDS.intro + SECONDS.outro))));
      panel = ctx.el.querySelector('#mmtPanel');
    }

    async function make() {
      const cov = ctx.shown(), elevAt = ctx.terrain();
      const status = panel.querySelector('#mmtStatus'), out = panel.querySelector('#mmtOut'), btn = panel.querySelector('[data-mmt-make]');
      if (!cov || !elevAt) { status.textContent = 'The coverage map is still being worked out. Try again when it\'s up.'; return; }
      const mime = pickMime((m) => MediaRecorder.isTypeSupported(m));
      if (!mime) { status.textContent = 'This browser can\'t record video.'; return; }
      busy = true; stopped = false; btn.disabled = true;
      status.textContent = 'Getting the map ready…';
      await new Promise((res) => setTimeout(res, 30));
      const fmt = FORMATS[sel.format], theme = THEMES[sel.theme];
      const reps = cov.reps;
      const times = reps.map((r) => Date.parse(r.first_seen));
      const tl = timeline(times, Date.now(), growSecFor());
      if (!tl) { status.textContent = 'No first-seen dates to grow from.'; busy = false; btn.disabled = false; return; }
      cov._first = firstCovered(cov, times, tl.start);
      const lay = layout(fmt.w, fmt.h);
      const box = fitBox(cov, cov._first, reps, lay.map.w / lay.map.h);
      const p = prepare(cov, elevAt, box, lay.map, theme);
      const canvas = document.createElement('canvas');
      canvas.width = fmt.w; canvas.height = fmt.h;
      const c2 = canvas.getContext('2d');
      const font = (getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif').replace(/"/g, "'");
      const f = { layoutBox: lay, box, reps, times: times.map((v) => (Number.isFinite(v) ? v : tl.start)), area: areaTimes(cov, cov._first), cellKm2: root.MediaMeshCoverage.cellAreaKm2(cov), fmt, img: c2.createImageData(lay.map.w, lay.map.h), font, tl, areaLabel: ctx.modeLabel() };
      drawFrame(c2, f, p, theme, tl.at(0), 0);
      const stream = canvas.captureStream(FPS);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10000000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const done = new Promise((res) => { rec.onstop = res; });
      rec.start(1000);
      const t0 = performance.now();
      await new Promise((res) => {
        const tick = () => {
          if (stopped) { res(); return; }
          const sec = (performance.now() - t0) / 1000;
          drawFrame(c2, f, p, theme, tl.at(sec), sec);
          status.textContent = `Recording… ${Math.min(100, Math.round(sec / tl.total * 100))}%`;
          if (sec >= tl.total) { res(); return; }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      rec.stop();
      await done;
      stream.getTracks().forEach((tr) => tr.stop());
      busy = false; btn.disabled = false;
      if (stopped) return;
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      const name = `mediamesh-growth-${new Date().toISOString().slice(0, 10)}-${sel.format}.${ext}`;
      status.textContent = `Done: ${(blob.size / 1048576).toFixed(1)} MB${ext === 'webm' ? '. This browser records WebM: Instagram wants MP4, so Chrome or Safari for that, or convert it.' : '.'}`;
      out.hidden = false;
      out.innerHTML = `<video class="mmt-video mmt-video--${sel.format}" src="${url}" controls playsinline muted></video><a class="tab-btn mmt-download" href="${url}" download="${name}">Download ${ext.toUpperCase()}</a>`;
    }

    const onClick = (e) => {
      if (e.target.closest('[data-mmt-open]')) { open(!panel); return; }
      if (e.target.closest('[data-mmt-make]') && !busy) { make(); }
    };
    const onChange = (e) => {
      if (e.target.name === 'mmtFormat') sel.format = e.target.value;
      if (e.target.name === 'mmtTheme') sel.theme = e.target.value;
    };
    ctx.el.addEventListener('click', onClick);
    ctx.el.addEventListener('change', onChange);
    return () => {
      stopped = true;
      ctx.el.removeEventListener('click', onClick);
      ctx.el.removeEventListener('change', onChange);
      if (url) URL.revokeObjectURL(url);
    };
  }

  root.MediaMeshTimelapse = { FORMATS, THEMES, firstCovered, fitBox, layout, timeline, growSeconds, pickMime, areaTimes, countUpTo, prepare, drawFrame, panelHtml, attach };
})(typeof window !== 'undefined' ? window : globalThis);
