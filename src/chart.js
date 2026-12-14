// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Three aligned panes. Each axis is bounded by its fitted data domain. */
class PolyScopeChart {
  // Every axis view stays within its fitted data bounds; zoom-out cannot
  // expand beyond those bounds. Prices use 0..1 internally, labels use cents.
  static fitDomain(lo, hi, limits) {
    const span = Math.min(hi - lo, limits[1] - limits[0]);
    const low = Math.max(limits[0], Math.min(limits[1] - span, lo));
    return [low, low + span];
  }
  static zoomDomain(domain, fraction, factor, limits, minSpan) {
    const full = limits[1] - limits[0],
      span = Math.max(Math.min(minSpan, full), Math.min(full, (domain[1] - domain[0]) * factor));
    const f = Math.max(0, Math.min(1, fraction)),
      anchor = domain[0] + f * (domain[1] - domain[0]);
    return this.fitDomain(anchor - f * span, anchor + (1 - f) * span, limits);
  }
  constructor(canvas, readout, date, holdingsReadout = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.readout = readout;
    this.date = date;
    this.holdingsReadout = holdingsReadout;
    this.data = [];
    this.domains = {};
    this.bounds = {};
    this.unit = 'dollars';
    this.interval = 3600;
    this.resize = new ResizeObserver(() => this.schedule());
    this.resize.observe(canvas);
    const position = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    canvas.addEventListener(
      'wheel',
      (e) => {
        const p = position(e),
          key = this.axisAt(p);
        if (!key || (!this.data.length && !(key === 'price' && this.holdings?.lots.length))) return;
        e.preventDefault();
        const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const delta = raw * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1),
          factor = Math.exp(Math.max(-180, Math.min(180, delta)) * 0.003);
        const g = this.geometry,
          pane = g.panes[key];
        const fraction =
          key === 'time'
            ? (p.x - g.left) / (g.right - g.left)
            : (pane.bottom - p.y) / (pane.bottom - pane.top);
        this.domains[key] = PolyScopeChart.zoomDomain(
          this.domains[key],
          fraction,
          factor,
          this.bounds[key],
          key === 'time'
            ? this.interval
            : key === 'price'
              ? 0.0001
              : key === 'fills'
                ? 1
                : this.bounds.volume[1] / 10000,
        );
        if (key === 'time') this.updatePriceScale(true, true);
        this.pointer = p;
        this.schedule();
      },
      { passive: false },
    );
    canvas.addEventListener('pointermove', (e) => {
      const p = position(e),
        key = this.axisAt(p),
        g = this.geometry;
      if (!g) return;
      canvas.style.cursor = this.drag
        ? 'grabbing'
        : p.x >= g.right && key
          ? 'ns-resize'
          : p.y >= g.timeTop
            ? 'ew-resize'
            : 'crosshair';
      if (this.drag) {
        const d = this.drag;
        if (Math.hypot(p.x - d.x, p.y - d.y) > 4) d.moved = true;
        if (!d.moved) {
          this.pointer = p;
          this.schedule();
          return;
        }
        const span = d.domain[1] - d.domain[0],
          pane = g.panes[d.key];
        const shift =
          d.key === 'time'
            ? (-(p.x - d.x) / (g.right - g.left)) * span
            : ((p.y - d.y) / (pane.bottom - pane.top)) * span;
        this.domains[d.key] = PolyScopeChart.fitDomain(
          d.domain[0] + shift,
          d.domain[1] + shift,
          this.bounds[d.key],
        );
        if (d.key === 'time') this.updatePriceScale(true, true);
        this.pointer = null;
      } else this.pointer = key ? p : null;
      this.schedule();
    });
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.pointer = null;
        this.schedule();
      }
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const p = position(e),
        key = this.axisAt(p);
      if (!key || (!this.data.length && !(key === 'price' && this.holdings?.lots.length))) return;
      this.drag = { ...p, key, domain: [...this.domains[key]] };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointerup', (e) => {
      const drag = this.drag;
      this.drag = null;
      canvas.style.cursor = 'crosshair';
      if (drag && !drag.moved && e.button === 0) {
        const p = position(e),
          bar = this.candleAt(p);
        if (bar) this.onInspect?.(bar, p);
      }
    });
    canvas.addEventListener('pointercancel', () => {
      this.drag = null;
      canvas.style.cursor = 'crosshair';
    });
    canvas.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const g = this.geometry;
        if (!g) return;
        const fallback = { x: g.right - 1, y: (g.panes.price.top + g.panes.price.bottom) / 2 },
          p = this.candleAt(this.pointer || {}) ? this.pointer : fallback,
          bar = this.candleAt(p);
        if (bar) {
          e.preventDefault();
          this.onInspect?.(bar, p);
        }
      }
    });
    canvas.addEventListener('dblclick', (e) => {
      const key = this.axisAt(position(e));
      if (key) this.fit(key);
    });
  }
  candleAt(p) {
    const g = this.geometry;
    if (
      !g ||
      !p ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      !this.domains.time ||
      p.x < g.left ||
      p.x >= g.right ||
      p.y < g.panes.price.top ||
      p.y > g.panes.price.bottom
    )
      return null;
    const time =
      Math.floor(
        (this.domains.time[0] +
          ((p.x - g.left) / (g.right - g.left)) * (this.domains.time[1] - this.domains.time[0])) /
          this.interval,
      ) * this.interval;
    return (
      this.data.find((b) => b.time === time) || {
        time,
        open: null,
        high: null,
        low: null,
        close: null,
        shares: 0,
        dollars: 0,
        fills: 0,
        partial: this.dataComplete === false,
      }
    );
  }
  // Snapshot the readouts, blue holdings and price bounds for inspection.
  // Live data may continue changing underneath; unpin returns to that data.
  pinCandle(bar, remaining) {
    this.pin = {
      bar: { ...bar },
      holdings: this.holdings
        ? { ...this.holdings, lots: this.holdings.lots.map((l) => ({ ...l })) }
        : null,
      meta: { ...this.holdingsMeta },
      priceBounds: this.holdingsMeta?.complete && this.bounds.price ? [...this.bounds.price] : null,
      remaining,
    };
    this.draw();
  }
  finishPendingHoldings(holdings, meta, remaining) {
    if (!this.pin || this.pin.meta.complete) return;
    this.pin.holdings = holdings
      ? { ...holdings, lots: holdings.lots.map((l) => ({ ...l })) }
      : null;
    this.pin.meta = { ...meta };
    this.pin.remaining = remaining;
    this.setData(this.data, this.interval, this.unit, false, this.both);
    if (meta.complete && this.bounds?.price) this.pin.priceBounds = [...this.bounds.price];
  }
  unpin() {
    this.pin = null;
    this.pointer = null;
    this.setData(this.data, this.interval, this.unit, false, this.both);
  }
  static holdingsStep(domain, height) {
    return Math.max(
      0.001,
      Math.ceil((domain[1] - domain[0]) / Math.max(1, Math.floor(height / 12)) / 0.001 - 1e-9) *
        0.001,
    );
  }
  axisAt(p) {
    const g = this.geometry;
    if (!g || p.x < g.left || p.x > g.width || p.y < 0 || p.y > g.height) return null;
    if (g.holdStart !== undefined && p.x >= g.holdStart)
      return p.y >= g.panes.price.top && p.y <= g.panes.price.bottom ? 'price' : null;
    if (p.y >= g.timeTop && p.x <= g.right) return 'time';
    for (const key of ['price', 'volume', 'fills']) {
      const pane = g.panes[key];
      if (p.y >= pane.top - 5 && p.y <= pane.bottom + 5) return p.x >= g.right ? key : 'time';
    }
    return null;
  }
  // Fit only priced candles in the visible time domain. Holdings are a fallback
  // for an empty price window, otherwise they must not flatten the candles.
  priceExtent() {
    const time = this.domains.time;
    let low = Infinity,
      high = -Infinity;
    for (const b of this.data) {
      if (
        b.close === null ||
        !Number.isFinite(b.low) ||
        !Number.isFinite(b.high) ||
        (time && (b.time + this.interval <= time[0] || b.time >= time[1]))
      )
        continue;
      low = Math.min(low, b.low);
      high = Math.max(high, b.high);
    }
    // Holdings provide a useful fallback only when the visible window has no prices.
    if (!Number.isFinite(low))
      for (const l of (this.pin ? this.pin.holdings : this.holdings)?.lots || []) {
        low = Math.min(low, l.price);
        high = Math.max(high, l.price);
      }
    if (!Number.isFinite(low)) return [0, 1];
    const pad = Math.max(0.0005, (high - low) * 0.03);
    return [Math.max(0, low - pad), Math.min(1, high + pad)];
  }
  updatePriceScale(reset = false, timeChanged = false) {
    const old = this.bounds.price,
      d = this.domains.price;
    const fitted = d && old && Math.abs(d[0] - old[0]) + Math.abs(d[1] - old[1]) < 1e-7;
    const next =
      this.pin?.priceBounds && !timeChanged ? [...this.pin.priceBounds] : this.priceExtent();
    this.bounds.price = next;
    this.domains.price = reset || !d || fitted ? [...next] : PolyScopeChart.fitDomain(...d, next);
    if (this.pin && timeChanged) this.pin.priceBounds = [...next];
  }
  // Keep manual zoom while fitted axes follow new bounds. A reset explicitly
  // fits every axis; this is used for native horizon/outcome/timeframe changes.
  setData(data, interval, unit, reset = false, both = false) {
    this.data = data;
    this.interval = interval;
    this.unit = unit;
    this.both = both;
    let volume = 1,
      fills = 1;
    for (const b of data) {
      volume = Math.max(volume, b[unit]);
      fills = Math.max(fills, b.fills);
    }
    const previous = this.bounds;
    this.bounds = {
      time: data.length ? [data[0].time, data.at(-1).time + interval] : [0, interval],
      price: previous.price,
      volume: [0, volume * 1.05],
      fills: [0, Math.ceil(fills * 1.05)],
    };
    for (const key of ['time', 'volume', 'fills']) {
      const d = this.domains[key],
        b = previous[key],
        fitted = d && b && Math.abs(d[0] - b[0]) + Math.abs(d[1] - b[1]) < 1e-7;
      this.domains[key] =
        reset || !d || fitted
          ? [...this.bounds[key]]
          : PolyScopeChart.fitDomain(...d, this.bounds[key]);
    }
    this.updatePriceScale(reset);
    this.draw();
  }
  setHoldings(holdings, meta = {}) {
    this.holdings = holdings;
    this.holdingsMeta = meta;
    this.setData(this.data, this.interval, this.unit, false, this.both);
  }
  fit(key) {
    for (const k of key ? [key] : Object.keys(this.bounds)) this.domains[k] = [...this.bounds[k]];
    if (!key || key === 'time') this.updatePriceScale(true, true);
    this.pointer = null;
    this.draw();
  }
  schedule() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
  }
  draw() {
    const c = this.ctx,
      el = this.canvas,
      w = Math.floor(el.getBoundingClientRect().width),
      h = 344;
    if (w < 1 || !c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (el.width !== w * dpr || el.height !== h * dpr) {
      el.width = w * dpr;
      el.height = h * dpr;
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const style = getComputedStyle(el),
      color = (k) => style.getPropertyValue('--ps-' + k).trim();
    const ink = color('ink'),
      dim = color('dim'),
      line = color('line'),
      up = color('up'),
      down = color('down'),
      blue = color('blue'),
      bg = color('bg');
    const font = '11px -apple-system,BlinkMacSystemFont,sans-serif';
    c.font = font;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.lineWidth = 1;
    const holdWidth = Math.max(126, Math.min(160, w * 0.18)),
      holdStart = w - holdWidth,
      left = 4,
      right = holdStart - (w < 500 ? 54 : 65),
      panes = {
        price: { top: 18, bottom: 174 },
        volume: { top: 220, bottom: 248 },
        fills: { top: 284, bottom: 312 },
      };
    this.geometry = { left, right, holdStart, width: w, height: h, panes, timeTop: 320 };
    const d =
        this.data.length || this.holdings?.lots.length
          ? this.domains
          : { time: [0, 1], price: [0, 1], volume: [0, 1], fills: [0, 1] },
      span = d.time[1] - d.time[0],
      plotW = right - left;
    const x = (t) => left + ((t - d.time[0]) / span) * plotW;
    const y = (key, v) =>
      panes[key].bottom -
      ((v - d[key][0]) / (d[key][1] - d[key][0])) * (panes[key].bottom - panes[key].top);
    const fmt = (n) =>
      Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
    const price = (v) => (v == null ? '—' : (v * 100).toFixed(2) + '¢');
    const visible = this.data.filter(
        (b) => b.time + this.interval > d.time[0] && b.time < d.time[1],
      ),
      priced = visible.filter((b) => b.close !== null);
    const pointer = this.pointer,
      hoverTime =
        pointer && pointer.x <= right ? d.time[0] + ((pointer.x - left) / plotW) * span : null;
    const hovered =
      this.pin?.bar ||
      (hoverTime === null
        ? null
        : visible.find((b) => Math.floor(hoverTime / this.interval) * this.interval === b.time));
    const read = hovered || priced.at(-1) || visible.at(-1),
      last = priced.at(-1);
    const lastY =
      last && last.close >= d.price[0] && last.close <= d.price[1]
        ? Math.max(panes.price.top + 9, Math.min(panes.price.bottom - 9, y('price', last.close)))
        : null;
    for (let i = 0; i < 5; i++) {
      const v = d.price[0] + ((d.price[1] - d.price[0]) * i) / 4,
        yy = y('price', v);
      c.strokeStyle = line;
      c.beginPath();
      c.moveTo(left, yy);
      c.lineTo(right, yy);
      c.stroke();
      c.fillStyle = dim;
      if (lastY === null || Math.abs(yy - lastY) > 16) c.fillText(price(v), right + 8, yy);
    }
    for (const yy of [196, 260]) {
      c.strokeStyle = line;
      c.beginPath();
      c.moveTo(left, yy);
      c.lineTo(w, yy);
      c.stroke();
    }
    c.strokeStyle = line;
    c.beginPath();
    c.moveTo(holdStart, 0);
    c.lineTo(holdStart, 312);
    c.stroke();
    const combined = this.both && plotW >= 280 ? ' · Yes + No' : '';
    c.fillStyle = dim;
    c.fillText(
      'Volume' +
        (plotW >= 240 ? ' (' + (this.unit === 'shares' ? 'shares' : 'USD') + ')' : '') +
        combined,
      left,
      208,
    );
    c.fillText('Fills' + combined, left, 272);
    c.textAlign = 'right';
    c.fillStyle = ink;
    c.fillText(
      read ? (this.unit === 'dollars' ? '$' : '') + fmt(read[this.unit]) : '—',
      right - 5,
      208,
    );
    c.fillText(read ? String(read.fills) : '—', right - 5, 272);
    c.textAlign = 'left';
    const total = this.data.reduce(
        (a, b) => ({ volume: a.volume + b[this.unit], fills: a.fills + b.fills }),
        { volume: 0, fills: 0 },
      ),
      suffix = this.dataComplete === false ? '*' : '';
    const totalVolume =
      !this.data.length && this.dataComplete === false
        ? '—'
        : (this.unit === 'dollars' ? '$' : '') +
          fmt(total.volume) +
          (this.unit === 'shares' ? ' shares' : '') +
          suffix;
    const totalFills =
      !this.data.length && this.dataComplete === false ? '—' : fmt(total.fills) + suffix;
    c.fillStyle = ink;
    c.fillText('Total: ' + totalVolume, holdStart + 10, 208);
    c.fillText('Total: ' + totalFills, holdStart + 10, 272);
    for (const key of ['volume', 'fills']) {
      c.fillStyle = dim;
      for (const v of d[key])
        c.fillText(key === 'fills' ? fmt(Math.round(v)) : fmt(v), right + 8, y(key, v));
    }
    const clipped = (key, fn) => {
      const p = panes[key];
      c.save();
      c.beginPath();
      c.rect(left, p.top - 1, plotW, p.bottom - p.top + 2);
      c.clip();
      fn();
      c.restore();
    };
    const bw = Math.max(1, Math.min(14, (this.interval / span) * plotW * 0.68));
    clipped('price', () => {
      for (const b of priced) {
        const xx = x(b.time + this.interval / 2);
        c.globalAlpha = b.partial ? 0.55 : 1;
        c.fillStyle = c.strokeStyle = b.close >= b.open ? up : down;
        c.beginPath();
        c.moveTo(xx, y('price', b.high));
        c.lineTo(xx, y('price', b.low));
        c.stroke();
        c.fillRect(
          xx - bw / 2,
          Math.min(y('price', b.open), y('price', b.close)),
          bw,
          Math.max(1.2, Math.abs(y('price', b.open) - y('price', b.close))),
        );
      }
      c.globalAlpha = 0.35;
      const last = priced.at(-1);
      if (last) {
        c.strokeStyle = blue;
        c.setLineDash([3, 4]);
        c.beginPath();
        c.moveTo(left, y('price', last.close));
        c.lineTo(right, y('price', last.close));
        c.stroke();
      }
    });
    for (const key of ['volume', 'fills'])
      clipped(key, () => {
        c.fillStyle = blue;
        for (const b of visible) {
          const v = key === 'volume' ? b[this.unit] : b.fills,
            yy = y(key, v);
          c.globalAlpha = b.partial ? 0.3 : 0.65;
          c.fillRect(x(b.time + this.interval / 2) - bw / 2, yy, bw, Math.max(0, y(key, 0) - yy));
        }
      });
    if (
      hovered &&
      x(hovered.time + this.interval / 2) >= left &&
      x(hovered.time + this.interval / 2) <= right
    ) {
      c.strokeStyle = dim;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(x(hovered.time + this.interval / 2), panes.price.top);
      c.lineTo(x(hovered.time + this.interval / 2), panes.fills.bottom);
      c.stroke();
      c.setLineDash([]);
    }
    if (lastY !== null) {
      const yy = lastY;
      c.fillStyle = blue;
      const labelWidth = holdStart - right - 5;
      c.fillRect(right + 3, yy - 9, labelWidth, 18);
      c.fillStyle = bg;
      c.textAlign = 'center';
      c.fillText(price(last.close), right + 3 + labelWidth / 2, yy);
    }
    if (!this.data.length) {
      c.fillStyle = dim;
      c.textAlign = 'center';
      c.fillText(
        this.dataComplete === false ? 'Loading trades…' : 'No fills in this period',
        (left + right) / 2,
        120,
      );
    }
    const holdingBar = this.drawHoldings({
      c,
      dim,
      ink,
      blue,
      orange: color('orange'),
      bg,
      y,
      d,
      fmt,
      holdStart,
      w,
      panes,
    });
    const ticks = plotW < 250 ? 2 : plotW < 450 ? 3 : 5;
    c.fillStyle = dim;
    for (let i = 0; this.data.length && i < ticks; i++) {
      const date = new Date((d.time[0] + (span * i) / (ticks - 1)) * 1000),
        label =
          span > 172800
            ? date.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
            : date.toLocaleTimeString('en', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                timeZone: 'UTC',
              });
      c.textAlign = i === 0 ? 'left' : i === ticks - 1 ? 'right' : 'center';
      c.fillText(label, left + (plotW * i) / (ticks - 1), 332);
    }
    this.readout.textContent = read
      ? `O ${price(read.open)}  H ${price(read.high)}  L ${price(read.low)}  C ${price(read.close)}`
      : '';
    if (this.holdingsReadout)
      this.holdingsReadout.textContent = holdingBar
        ? `${(holdingBar.lo * 100).toFixed(1)}–${(holdingBar.hi * 100).toFixed(1)}¢ · ${holdingBar.size.toLocaleString('en', { maximumFractionDigits: 2 })} shares`
        : '';
    this.date.textContent = hovered
      ? new Date(hovered.time * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
      : '';
    const hm = (this.pin ? this.pin.meta : this.holdingsMeta) || {},
      hp = this.pin ? this.pin.holdings : this.holdings;
    el.setAttribute(
      'aria-label',
      `Candlesticks, volume and fills${this.both ? ' (Yes + No)' : ''}. Total: ${totalFills} fills. Total volume: ${totalVolume}. Holdings: ${hp ? fmt(hp.total) + ' shares, ' + fmt(hp.unpriced) + ' unpriced' : 'loading'}, ${hm.method || 'proportional'} allocation. ${this.pin ? 'Pinned candle. Estimated remaining: ' + fmt(this.pin.remaining.lots.reduce((n, l) => n + l.size, 0)) + ' shares' + (this.pin.remaining.status !== 'ready' ? ' (incomplete)' : '') + '. ' : ''}Scroll each axis to zoom; double-click to fit. Click a candle or press Enter to inspect.`,
    );
  }
  // Bin acquisitions on the shared price axis. Orange remains an overlay:
  // neither its quantities nor its labels may change blue-bar width or scale.
  drawHoldings({ c, dim, ink, blue, orange, bg, y, d, fmt, holdStart, w, panes }) {
    const hp = this.pin ? this.pin.holdings : this.holdings,
      meta = (this.pin ? this.pin.meta : this.holdingsMeta) || {},
      overlay = this.pin?.remaining,
      x0 = holdStart + 10,
      x1 = w - 8;
    c.fillStyle = ink;
    c.textAlign = 'left';
    const font = c.font;
    c.font = '10px -apple-system,BlinkMacSystemFont,sans-serif';
    c.fillText('Holdings', x0, 6);
    c.font = font;
    if (!hp || (!hp.total && !meta.complete)) {
      c.fillStyle = dim;
      c.fillText(meta.error ? 'Unavailable' : 'Loading…', x0, 75);
      return;
    }
    const step = PolyScopeChart.holdingsStep(d.price, panes.price.bottom - panes.price.top),
      bins = new Map();
    const keyFor = (p) => Math.min(Math.floor((1 - 1e-10) / step), Math.floor((p + 1e-10) / step));
    for (const l of hp.lots) {
      const key = keyFor(l.price);
      if (!bins.has(key)) bins.set(key, { size: 0, remaining: 0 });
      bins.get(key).size += l.size;
    }
    for (const l of overlay?.lots || []) {
      const bin = bins.get(keyFor(l.price));
      if (bin) bin.remaining += l.size;
    }
    const bars = [...bins]
      .map(([key, b]) => ({ lo: key * step, hi: Math.min(1, (key + 1) * step), ...b }))
      .filter((b) => b.hi > d.price[0] && b.lo < d.price[1]);
    const max = Math.max(1, ...bars.map((b) => b.size));
    const remainingText = (n) => (n > 0 && n < 0.01 ? n.toPrecision(2) : fmt(n));
    // Overlay labels never reserve space or change the blue histogram scale.
    const barWidth = x1 - x0;
    c.save();
    c.beginPath();
    c.rect(x0, panes.price.top, x1 - x0, panes.price.bottom - panes.price.top);
    c.clip();
    let hit = null;
    for (const b of bars) {
      const top = Math.max(panes.price.top, y('price', b.hi)),
        bottom = Math.min(panes.price.bottom, y('price', b.lo)),
        height = Math.max(1, bottom - top - 1),
        width = (barWidth * b.size) / max;
      const hover =
        this.pointer &&
        this.pointer.x >= holdStart &&
        this.pointer.x <= w &&
        this.pointer.y >= top &&
        this.pointer.y < bottom;
      c.globalAlpha = hover ? 0.95 : 0.6;
      c.fillStyle = blue;
      c.fillRect(x0, top, width, height);
      if (hover) hit = b;
      if (b.remaining > 1e-10) {
        const orangeWidth = (barWidth * Math.min(b.size, b.remaining)) / max,
          label = remainingText(b.remaining),
          end = x0 + orangeWidth,
          inside = end + 4 + c.measureText(label).width > x1;
        c.globalAlpha = 1;
        c.fillStyle = orange;
        c.fillRect(x0, top, orangeWidth, height);
        c.textAlign = inside ? 'right' : 'left';
        c.fillStyle = inside ? bg : orange;
        c.fillText(label, inside ? end - 3 : end + 4, top + height / 2);
        c.textAlign = 'left';
      }
    }
    c.restore();
    c.globalAlpha = 1;
    c.fillStyle = dim;
    c.textAlign = 'left';
    c.fillText('0', x0, 184);
    c.textAlign = 'right';
    c.fillText(fmt(max) + ' shares', x1, 184);
    c.textAlign = 'left';
    if (!hp.lots.length)
      c.fillText(
        !meta.complete ? 'Loading…' : hp.total ? 'Unpriced holdings' : 'No holdings',
        x0,
        100,
      );
    return hit;
  }
  destroy() {
    this.resize.disconnect();
    cancelAnimationFrame(this.frame);
  }
}
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeChart;
