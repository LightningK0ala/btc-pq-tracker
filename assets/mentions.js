// "Mentions over time" chart: three weekly lines, each indexed to its own peak
// in the visible range, with event markers, a crosshair tooltip and keyboard
// support. Data comes from the JSON block the build writes into the page.
(() => {
  const dataEl = document.getElementById('mentions-data');
  const box = document.getElementById('mentions-chart');
  const tip = document.getElementById('mentions-tip');
  const form = document.getElementById('mentions-controls');
  if (!dataEl || !box) return;
  const data = JSON.parse(dataEl.textContent);
  const SVG = 'http://www.w3.org/2000/svg';
  const DAY = 86400000;
  const t0 = Date.parse(data.start + 'T00:00:00Z');
  const n = data.lines[0].values.length;
  const weekStart = (i) => new Date(t0 + i * 7 * DAY);
  const fmt = (d, opts) => d.toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts });
  const num = (v) => (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('en-GB');

  // ---- state in the URL: ?range=all|2024|12m&smooth=0 ----
  const params = new URLSearchParams(location.search);
  const state = {
    range: ['all', '2024', '12m'].includes(params.get('range')) ? params.get('range') : 'all',
    smooth: params.get('smooth') !== '0',
  };
  form.hidden = false;
  form.range.value = state.range;
  form.smooth.checked = state.smooth;
  form.addEventListener('change', () => {
    state.range = form.range.value;
    state.smooth = form.smooth.checked;
    const p = new URLSearchParams();
    if (state.range !== 'all') p.set('range', state.range);
    if (!state.smooth) p.set('smooth', '0');
    history.replaceState(null, '', p.toString() ? `?${p}` : location.pathname);
    render();
  });

  const smoothed = (vals) => vals.map((_, i) => {
    const from = Math.max(0, i - 3);
    let s = 0;
    for (let j = from; j <= i; j++) s += vals[j];
    return s / (i - from + 1);
  });

  function firstIndex() {
    if (state.range === '2024') return Math.round((Date.UTC(2024, 0, 1) - t0) / (7 * DAY));
    if (state.range === '12m') return Math.max(0, n - 53);
    return 0;
  }

  const el = (name, attrs = {}, parent) => {
    const e = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };

  let view = null; // what the pointer handlers need from the last render
  let focusIdx = null;

  function render() {
    const W = Math.max(280, box.clientWidth);
    const narrow = W < 520;
    const H = narrow ? 250 : 320;
    const m = { top: 34, right: 10, bottom: 26, left: 30 };
    const pw = W - m.left - m.right;
    const ph = H - m.top - m.bottom;
    const i0 = firstIndex();
    const i1 = n - 1;
    const x = (i) => m.left + ((i - i0) / Math.max(1, i1 - i0)) * pw;
    const y = (v) => m.top + ph * (1 - v / 100);

    const series = data.lines.map((l) => {
      const shown = state.smooth ? smoothed(l.values) : l.values;
      let peak = 0;
      for (let i = i0; i <= i1; i++) peak = Math.max(peak, shown[i]);
      return { ...l, shown, peak, index: shown.map((v) => (peak ? (v / peak) * 100 : 0)) };
    });

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true', focusable: 'false' });

    // grid + y ticks
    const g = el('g', { class: 'grid' }, svg);
    for (const v of [0, 25, 50, 75, 100]) {
      el('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }, g);
      if (!narrow || v % 50 === 0) {
        const t = el('text', { x: m.left - 6, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, g);
        t.textContent = v;
      }
    }

    // x ticks: years, or months for the 12-month view
    const ticks = [];
    for (let i = i0; i <= i1; i++) {
      const d = weekStart(i);
      const prev = weekStart(i - 1);
      if (state.range === '12m') {
        if (d.getUTCMonth() !== prev.getUTCMonth()) ticks.push([i, fmt(d, { month: 'short' })]);
      } else if (d.getUTCFullYear() !== prev.getUTCFullYear()) ticks.push([i, String(d.getUTCFullYear())]);
    }
    const minGap = narrow ? 40 : 34;
    let lastX = -Infinity;
    for (const [i, label] of ticks) {
      const tx = x(i);
      el('line', { x1: tx, x2: tx, y1: m.top + ph, y2: m.top + ph + 4, class: 'axis' }, svg);
      if (tx - lastX < minGap || tx > W - m.right - 14) continue;
      const t = el('text', { x: tx, y: H - 8, class: 'tick', 'text-anchor': 'middle' }, svg);
      t.textContent = label;
      lastX = tx;
    }
    el('line', { x1: m.left, x2: W - m.right, y1: y(0), y2: y(0), class: 'axis' }, svg);

    // event markers: hairline + numbered badge; badges closer than 22px merge
    const notes = data.notes
      .map((nt) => ({ ...nt, i: (Date.parse(nt.date + 'T00:00:00Z') - t0) / (7 * DAY) }))
      .filter((nt) => nt.i >= i0 && nt.i <= i1 + 1);
    // Start with one badge per event; merge neighbours until no two badges overlap.
    const badge = (c) => {
      const label = c.items.length === 1 ? String(c.items[0].n) : `${c.items[0].n}–${c.items.at(-1).n}`;
      const bw = Math.max(18, label.length * 7 + 8);
      const cx = Math.min(Math.max((c.x0 + c.x1) / 2, m.left + bw / 2), W - m.right - bw / 2);
      return { label, bw, cx };
    };
    let clusters = notes.map((nt) => { const nx = x(Math.min(nt.i, i1)); return { x0: nx, x1: nx, items: [nt] }; });
    for (let merged = true; merged; ) {
      merged = false;
      for (let k = 0; k + 1 < clusters.length; k++) {
        const a = badge(clusters[k]);
        const b = badge(clusters[k + 1]);
        if (b.cx - b.bw / 2 - (a.cx + a.bw / 2) < 4) {
          const [p, q] = [clusters[k], clusters[k + 1]];
          clusters.splice(k, 2, { x0: p.x0, x1: q.x1, items: [...p.items, ...q.items] });
          merged = true;
          break;
        }
      }
    }
    const ng = el('g', { class: 'notes' }, svg);
    for (const c of clusters) {
      for (const nt of c.items) el('line', { x1: x(Math.min(nt.i, i1)), x2: x(Math.min(nt.i, i1)), y1: 22, y2: m.top + ph, class: 'note-line' }, ng);
      const { label, bw, cx } = badge(c);
      const a = el('a', { href: `#note-${c.items[0].n}`, class: 'note-badge', tabindex: '0' }, ng);
      a.setAttribute('aria-label', c.items.map((nt) => `${nt.n}: ${nt.date}, ${nt.label}`).join('; '));
      el('rect', { x: cx - bw / 2 - 3, y: 0, width: bw + 6, height: 28, class: 'hit' }, a);
      el('rect', { x: cx - bw / 2, y: 4, width: bw, height: 18, rx: 9 }, a);
      const t = el('text', { x: cx, y: 17, 'text-anchor': 'middle' }, a);
      t.textContent = label;
      const show = () => showNotes(c.items, cx);
      a.addEventListener('pointerenter', show);
      a.addEventListener('focus', show);
      a.addEventListener('pointerleave', hideTip);
      a.addEventListener('blur', hideTip);
    }

    // lines
    series.forEach((s, k) => {
      let d = '';
      for (let i = i0; i <= i1; i++) d += `${i === i0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(s.index[i]).toFixed(1)}`;
      el('path', { d, class: `line s${k + 1}` }, svg);
    });

    // crosshair layer
    const cross = el('g', { class: 'cross', visibility: 'hidden' }, svg);
    const cl = el('line', { y1: m.top, y2: m.top + ph }, cross);
    const dots = series.map((_, k) => el('circle', { r: 4, class: `dot s${k + 1}` }, cross));
    const hit = el('rect', { x: m.left, y: m.top, width: pw, height: ph, class: 'hit', tabindex: '0' }, svg);
    hit.setAttribute('aria-label', 'Chart values: use the left and right arrow keys to move between weeks');

    box.replaceChildren(svg);
    view = { x, y, i0, i1, series, cross, cl, dots, m, pw, W };

    const idxAt = (clientX) => {
      const r = svg.getBoundingClientRect();
      const px = ((clientX - r.left) / r.width) * W;
      return Math.round(i0 + ((px - m.left) / pw) * (i1 - i0));
    };
    hit.addEventListener('pointermove', (e) => showWeek(Math.min(i1, Math.max(i0, idxAt(e.clientX)))));
    hit.addEventListener('pointerdown', (e) => showWeek(Math.min(i1, Math.max(i0, idxAt(e.clientX)))));
    hit.addEventListener('pointerleave', hideTip);
    hit.addEventListener('focus', () => showWeek(focusIdx ?? i1));
    hit.addEventListener('blur', hideTip);
    hit.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -4, PageDown: 4, Home: -Infinity, End: Infinity }[e.key];
      if (e.key === 'Escape') return hideTip();
      if (step === undefined) return;
      e.preventDefault();
      showWeek(Math.min(i1, Math.max(i0, (focusIdx ?? i1) + step)));
    });
    if (focusIdx !== null && (focusIdx < i0 || focusIdx > i1)) focusIdx = null;
  }

  function placeTip(px) {
    tip.hidden = false;
    const boxW = box.clientWidth;
    const tw = tip.offsetWidth;
    const left = px + 12 + tw > boxW ? px - 12 - tw : px + 12;
    tip.style.left = `${Math.max(0, Math.min(boxW - tw, left)) + box.offsetLeft}px`;
    tip.style.top = `${box.offsetTop + 40}px`;
  }

  function showWeek(i) {
    if (!view) return;
    focusIdx = i;
    const { x, y, series, cross, cl, dots } = view;
    const px = x(i);
    cross.setAttribute('visibility', 'visible');
    cl.setAttribute('x1', px); cl.setAttribute('x2', px);
    series.forEach((s, k) => { dots[k].setAttribute('cx', px); dots[k].setAttribute('cy', y(s.index[i])); });

    const start = weekStart(i);
    const end = new Date(start.getTime() + 6 * DAY);
    const partial = i === n - 1;
    tip.replaceChildren();
    const h = document.createElement('p');
    h.className = 'tip-head';
    h.textContent = `Week of ${fmt(start, { day: 'numeric', month: 'short', year: 'numeric' })}${partial ? ` (to ${fmt(new Date(data.through + 'T00:00:00Z'), { day: 'numeric', month: 'short' })}, not over)` : ` – ${fmt(end, { day: 'numeric', month: 'short' })}`}`;
    tip.appendChild(h);
    series.forEach((s, k) => {
      const row = document.createElement('p');
      row.className = 'tip-row';
      const key = document.createElement('span');
      key.className = `key s${k + 1}`;
      const val = document.createElement('strong');
      val.textContent = Math.round(s.index[i]);
      const name = document.createElement('span');
      name.textContent = ` ${s.label}`;
      const raw = document.createElement('span');
      raw.className = 'raw';
      const narrow = box.clientWidth < 520;
      raw.textContent = narrow
        ? `${num(s.values[i])} this week${state.smooth ? ` · avg ${num(s.shown[i])}` : ''}`
        : state.smooth
          ? `${num(s.values[i])} ${s.unit} this week · 4-week avg ${num(s.shown[i])}`
          : `${num(s.values[i])} ${s.unit}`;
      row.append(key, val, name, document.createElement('br'), raw);
      tip.appendChild(row);
    });
    placeTip(px);
  }

  function showNotes(items, px) {
    tip.replaceChildren();
    for (const nt of items) {
      const row = document.createElement('p');
      row.className = 'tip-row';
      const b = document.createElement('strong');
      b.textContent = `${nt.n}. `;
      const d = document.createElement('span');
      d.className = 'raw';
      d.textContent = `${nt.date} `;
      const t = document.createElement('span');
      t.textContent = nt.label;
      row.append(b, d, t);
      tip.appendChild(row);
    }
    placeTip(px);
  }

  function hideTip() {
    tip.hidden = true;
    view?.cross.setAttribute('visibility', 'hidden');
  }

  render();
  let lastW = box.clientWidth;
  new ResizeObserver(() => {
    if (box.clientWidth !== lastW) { lastW = box.clientWidth; render(); }
  }).observe(box);
})();
