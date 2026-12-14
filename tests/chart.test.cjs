// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  Chart = require('../src/chart.js');
test('zoom preserves the value under the pointer, away from boundaries', () => {
  const d = [10, 30],
    f = 0.25,
    z = Chart.zoomDomain(d, f, 0.5, [0, 40], 1);
  assert.equal(z[0] + f * (z[1] - z[0]), 15);
  assert.deepEqual(z, [12.5, 22.5]);
});
test('all axes stop zooming out at fit, including a narrow price range', () => {
  for (const limits of [
    [1790000000, 1790600000],
    [0.09, 0.13],
    [0, 12000],
    [0, 27],
  ]) {
    let d = [...limits];
    for (let i = 0; i < 50; i++) d = Chart.zoomDomain(d, 0.17, 1.7, limits, 0.0001);
    assert.deepEqual(d, limits);
  }
});
test('pan and boundary zoom never leave the fitted domain', () => {
  assert.deepEqual(Chart.fitDomain(-50, -30, [0, 100]), [0, 20]);
  assert.deepEqual(Chart.fitDomain(90, 110, [0, 100]), [80, 100]);
  assert.deepEqual(Chart.zoomDomain([0, 20], 1, 3, [0, 100], 1), [0, 60]);
});
test('axis hit testing separates price, volume, fills and shared time', () => {
  const c = Object.create(Chart.prototype);
  c.geometry = {
    left: 4,
    right: 700,
    width: 765,
    height: 344,
    timeTop: 320,
    panes: {
      price: { top: 18, bottom: 174 },
      volume: { top: 220, bottom: 248 },
      fills: { top: 284, bottom: 312 },
    },
  };
  assert.equal(c.axisAt({ x: 730, y: 100 }), 'price');
  assert.equal(c.axisAt({ x: 730, y: 234 }), 'volume');
  assert.equal(c.axisAt({ x: 730, y: 298 }), 'fills');
  assert.equal(c.axisAt({ x: 300, y: 332 }), 'time');
  assert.equal(c.axisAt({ x: 300, y: 100 }), 'time');
});
test('wheel changes the pointed axis, refits price for time zoom, and updates preserve zoom', () => {
  const handlers = {},
    oldResize = global.ResizeObserver;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  try {
    const canvas = {
      getContext: () => ({}),
      addEventListener: (n, f) => (handlers[n] = f),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 765 }),
      style: {},
    };
    const c = new Chart(canvas, {}, {});
    c.draw = () => {};
    c.schedule = () => {};
    const rows = [
      { time: 100, low: 0.1, high: 0.12, open: 0.1, close: 0.12, dollars: 100, fills: 2 },
      { time: 200, low: 0.11, high: 0.13, open: 0.12, close: 0.11, dollars: 200, fills: 4 },
    ];
    c.setData(rows, 100, 'dollars', true);
    c.geometry = {
      left: 4,
      right: 700,
      width: 765,
      height: 344,
      timeTop: 320,
      panes: {
        price: { top: 18, bottom: 174 },
        volume: { top: 220, bottom: 248 },
        fills: { top: 284, bottom: 312 },
      },
    };
    let prevented = 0;
    for (const [axis, y] of [
      ['price', 96],
      ['volume', 234],
      ['fills', 298],
      ['time', 332],
    ]) {
      c.fit();
      const before = structuredClone(c.domains),
        x = axis === 'time' ? 352 : 730;
      handlers.wheel({
        clientX: x,
        clientY: y,
        deltaX: 0,
        deltaY: -100,
        deltaMode: 0,
        preventDefault: () => prevented++,
      });
      assert.ok(c.domains[axis][1] - c.domains[axis][0] < before[axis][1] - before[axis][0]);
      assert.ok(
        Math.abs(c.domains[axis][0] + c.domains[axis][1] - (before[axis][0] + before[axis][1])) <
          1e-9,
      );
      for (const other of Object.keys(before))
        if (other !== axis && !(axis === 'time' && other === 'price'))
          assert.deepEqual(c.domains[other], before[other]);
    }
    const zoomed = [...c.domains.time];
    c.setData([...rows, { ...rows[1], time: 300 }], 100, 'dollars', false);
    assert.deepEqual(c.domains.time, zoomed);
    assert.equal(prevented, 4);
  } finally {
    global.ResizeObserver = oldResize;
  }
});
test('holdings follow candle prices without expanding the range or resetting manual zoom', () => {
  const c = Object.create(Chart.prototype);
  c.data = [];
  c.domains = {};
  c.bounds = {};
  c.draw = () => {};
  c.setData(
    [{ time: 100, low: 0.19, high: 0.21, open: 0.19, close: 0.2, dollars: 10, fills: 1 }],
    60,
    'dollars',
    true,
  );
  const fitted = [...c.domains.price];
  c.setHoldings({
    lots: [
      { price: 0.1, size: 100 },
      { price: 0.3, size: 20 },
    ],
    total: 120,
    unpriced: 0,
  });
  assert.deepEqual(c.domains.price, fitted);
  assert.ok(fitted[0] > 0.18 && fitted[1] < 0.22);
  c.domains.price = [0.195, 0.205];
  c.setHoldings({ lots: [{ price: 0.05, size: 100 }], total: 100, unpriced: 0 });
  assert.deepEqual(c.domains.price, [0.195, 0.205]);
  c.geometry = {
    left: 4,
    right: 500,
    holdStart: 565,
    width: 750,
    height: 344,
    timeTop: 320,
    panes: {
      price: { top: 18, bottom: 174 },
      volume: { top: 220, bottom: 248 },
      fills: { top: 284, bottom: 312 },
    },
  };
  assert.equal(c.axisAt({ x: 650, y: 100 }), 'price');
  assert.equal(c.axisAt({ x: 650, y: 234 }), null);
});
test('drawn totals cover all horizon data and remain unchanged by time zoom or hover', () => {
  const keys = ['getComputedStyle', 'window'],
    old = Object.fromEntries(keys.map((k) => [k, global[k]]));
  const text = [];
  global.getComputedStyle = () => ({ getPropertyValue: () => '#123456' });
  global.window = { devicePixelRatio: 1 };
  try {
    const c = Object.create(Chart.prototype);
    c.ctx = new Proxy(
      {
        fillText: (s, x, y) => text.push({ s, x, y }),
        measureText: (s) => ({ width: s.length * 6 }),
      },
      { get: (o, k) => (k in o ? o[k] : () => {}) },
    );
    c.canvas = { getBoundingClientRect: () => ({ width: 800 }), setAttribute() {} };
    c.readout = {};
    c.holdingsReadout = {};
    c.date = {};
    c.domains = {};
    c.bounds = {};
    c.dataComplete = true;
    c.setData(
      [
        {
          time: 100,
          low: 0.1,
          high: 0.2,
          open: 0.1,
          close: 0.2,
          shares: 100,
          dollars: 15,
          fills: 2,
        },
        {
          time: 200,
          low: 0.2,
          high: 0.3,
          open: 0.2,
          close: 0.3,
          shares: 200,
          dollars: 50,
          fills: 3,
        },
      ],
      100,
      'shares',
      true,
    );
    let totals = text.filter((x) => x.s.startsWith('Total:'));
    assert.deepEqual(
      totals.map((x) => x.s),
      ['Total: 300 shares', 'Total: 5'],
    );
    assert.ok(totals[0].y < c.geometry.panes.volume.top);
    assert.ok(totals[1].y < c.geometry.panes.fills.top);
    assert.ok(totals.every((x) => x.x > c.geometry.holdStart));
    text.length = 0;
    c.domains.time = [100, 150];
    c.pointer = { x: 100, y: 100 };
    c.draw();
    assert.deepEqual(
      text.filter((x) => x.s.startsWith('Total:')).map((x) => x.s),
      ['Total: 300 shares', 'Total: 5'],
    );
    text.length = 0;
    c.dataComplete = false;
    c.draw();
    assert.ok(text.some((x) => x.s === 'Total: 300 shares*'));
  } finally {
    Object.assign(global, old);
  }
});
test('holdings still fit and zoom when the selected horizon has no fills', () => {
  const handlers = {},
    oldResize = global.ResizeObserver;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  try {
    const c = new Chart(
      {
        getContext: () => ({}),
        addEventListener: (n, f) => (handlers[n] = f),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }),
        style: {},
      },
      {},
      {},
    );
    c.draw = () => {};
    c.schedule = () => {};
    c.setHoldings({
      lots: [
        { price: 0.2, size: 100 },
        { price: 0.4, size: 20 },
      ],
      total: 120,
      unpriced: 0,
    });
    assert.ok(c.bounds.price[0] < 0.2 && c.bounds.price[1] > 0.4);
    c.geometry = {
      left: 4,
      right: 500,
      holdStart: 565,
      width: 800,
      height: 344,
      timeTop: 320,
      panes: {
        price: { top: 18, bottom: 174 },
        volume: { top: 220, bottom: 248 },
        fills: { top: 284, bottom: 312 },
      },
    };
    const before = [...c.domains.price];
    handlers.wheel({
      clientX: 650,
      clientY: 96,
      deltaX: 0,
      deltaY: -100,
      deltaMode: 0,
      preventDefault() {},
    });
    assert.ok(c.domains.price[1] - c.domains.price[0] < before[1] - before[0]);
    c.fit('price');
    assert.deepEqual(c.domains.price, before);
  } finally {
    global.ResizeObserver = oldResize;
  }
});

test('holdings hover has its own readout beside unchanged OHLC and clears on leave', () => {
  const old = { getComputedStyle: global.getComputedStyle, window: global.window },
    texts = [],
    lines = [];
  global.getComputedStyle = () => ({ getPropertyValue: () => '#123456' });
  global.window = { devicePixelRatio: 1 };
  try {
    const c = Object.create(Chart.prototype);
    c.ctx = new Proxy(
      {
        fillText: (s, x, y) => texts.push({ s, x, y }),
        moveTo: (x, y) => lines.push({ x, y }),
        measureText: (s) => ({ width: s.length * 6 }),
      },
      { get: (o, k) => (k in o ? o[k] : () => {}) },
    );
    c.canvas = { getBoundingClientRect: () => ({ width: 800 }), setAttribute() {} };
    c.readout = {};
    c.holdingsReadout = {};
    c.date = {};
    c.domains = {};
    c.bounds = {};
    c.dataComplete = true;
    c.setData(
      [
        {
          time: 100,
          low: 0.1,
          high: 0.3,
          open: 0.1,
          close: 0.2,
          shares: 100,
          dollars: 20,
          fills: 1,
        },
      ],
      100,
      'shares',
      true,
    );
    c.setHoldings(
      { lots: [{ price: 0.2, size: 100 }], total: 100, unpriced: 0 },
      { complete: true },
    );
    const { panes, holdStart, height } = c.geometry;
    assert.ok(height < 360);
    assert.ok(800 - holdStart <= 160);
    assert.ok(panes.price.top <= 18);
    assert.ok(panes.price.bottom - panes.price.top >= 156);
    c.pointer = { x: holdStart + 11, y: (panes.price.top + panes.price.bottom) / 2 - 1 };
    c.draw();
    assert.match(c.holdingsReadout.textContent, /¢ · 100 shares$/);
    assert.match(c.readout.textContent, /^O /);
    assert.equal(c.date.textContent, '');
    c.pointer = null;
    c.draw();
    assert.equal(c.holdingsReadout.textContent, '');
    assert.match(c.readout.textContent, /^O /);
    assert.equal(c.canvas.title, undefined);
    const axis = texts.find((t) => t.s === '100 shares'),
      separator = lines.filter((l) => l.x === 4 && l.y > axis.y).sort((a, b) => a.y - b.y)[0];
    assert.ok(separator.y - axis.y >= 12);
  } finally {
    Object.assign(global, old);
  }
});

test('holdings bins reach 0.1 cent regardless of market tick, while labels have vertical room', () => {
  assert.equal(Chart.holdingsStep([0.2, 0.21], 140), 0.001);
  assert.ok(Chart.holdingsStep([0, 1], 140) * 140 >= 12);
});
test('click pins but a drag does not open the inspector; empty intervals remain empty', () => {
  const old = global.ResizeObserver;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  try {
    const events = {},
      canvas = {
        getContext: () => ({}),
        addEventListener: (k, f) => (events[k] = f),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }),
        setPointerCapture() {},
        style: {},
      };
    const c = new Chart(canvas, {}, {});
    c.draw = () => {};
    c.schedule = () => {};
    c.domains = { time: [0, 120] };
    c.interval = 60;
    c.data = [{ time: 0, open: 0.1, high: 0.2, low: 0.1, close: 0.2 }];
    c.bounds = { time: [0, 120] };
    c.geometry = {
      left: 0,
      right: 600,
      holdStart: 660,
      width: 800,
      height: 344,
      timeTop: 320,
      panes: { price: { top: 18, bottom: 174 } },
    };
    const clicks = [];
    c.onInspect = (bar) => clicks.push(bar);
    const event = (x, y = 100) => ({ button: 0, clientX: x, clientY: y, pointerId: 1 });
    events.pointerdown(event(100));
    events.pointerup(event(100));
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].time, 0);
    events.pointerdown(event(100));
    events.pointermove(event(150));
    events.pointerup(event(150));
    assert.equal(clicks.length, 1);
    c.domains.time = [0, 120];
    events.pointerdown(event(450));
    events.pointerup(event(450));
    assert.equal(clicks[1].close, null);
    c.pointer = null;
    events.keydown({ key: 'Enter', preventDefault() {} });
    assert.equal(clicks.length, 3);
    assert.equal(clicks[2].time, 60);
  } finally {
    global.ResizeObserver = old;
  }
});
test('full-width holdings hover and full-thickness orange labels coexist with pinned readouts', () => {
  const old = { getComputedStyle: global.getComputedStyle, window: global.window },
    rects = [],
    texts = [];
  global.getComputedStyle = () => ({ getPropertyValue: (k) => k });
  global.window = { devicePixelRatio: 1 };
  try {
    const c = Object.create(Chart.prototype),
      ctx = {
        fillText: (text, x, y) =>
          texts.push({ text, x, y, color: ctx.fillStyle, align: ctx.textAlign }),
        fillRect: (x, y, w, h) => rects.push({ color: ctx.fillStyle, x, y, w, h }),
        measureText: (s) => ({ width: s.length * 6 }),
      };
    c.ctx = new Proxy(ctx, { get: (o, k) => (k in o ? o[k] : () => {}) });
    c.canvas = { getBoundingClientRect: () => ({ width: 800 }), setAttribute() {} };
    c.readout = {};
    c.holdingsReadout = {};
    c.date = {};
    c.domains = {};
    c.bounds = {};
    c.dataComplete = true;
    const bar = {
      time: 100,
      low: 0.19,
      high: 0.21,
      open: 0.19,
      close: 0.2,
      shares: 100,
      dollars: 20,
      fills: 2,
    };
    c.setData([bar], 100, 'shares', true);
    c.setHoldings(
      {
        lots: [
          { price: 0.2, size: 100 },
          { price: 0.201, size: 1000 },
        ],
        total: 1100,
        unpriced: 0,
      },
      { complete: true },
    );
    c.domains.price = [0.195, 0.205];
    const g = c.geometry;
    c.pointer = {
      x: 799,
      y:
        g.panes.price.bottom -
        ((0.2005 - 0.195) / 0.01) * (g.panes.price.bottom - g.panes.price.top),
    };
    c.draw();
    assert.match(c.holdingsReadout.textContent, /100 shares$/);
    assert.match(c.readout.textContent, /^O /);
    rects.length = 0;
    c.draw();
    const beforeBlue = rects.filter((r) => r.color === '--ps-blue' && r.x >= g.holdStart + 10);
    const beforePrice = [...c.domains.price];
    c.pinCandle(bar, {
      lots: [
        { price: 0.2, size: 50 },
        { price: 0.201, size: 1000 },
      ],
      status: 'ready',
    });
    const frozen = c.readout.textContent;
    rects.length = 0;
    texts.length = 0;
    c.draw();
    const orange = rects.find((r) => r.color === '--ps-orange'),
      blue = rects.find((r) => r.color === '--ps-blue' && r.x === orange.x && r.y === orange.y);
    assert.equal(orange.h, blue.h);
    assert.ok(Math.abs(orange.w - blue.w / 2) < 1e-6);
    assert.ok(texts.some((t) => t.text === '50' && t.x > orange.x + orange.w && t.x + 12 < 800));
    assert.deepEqual(
      rects.filter((r) => r.color === '--ps-blue' && r.x >= g.holdStart + 10),
      beforeBlue,
    );
    assert.deepEqual(c.domains.price, beforePrice);
    const insideOrange = rects.find((r) => r.color === '--ps-orange' && r.w > 50),
      insideLabel = texts.find((t) => t.text === '1K' && t.color === '--ps-bg');
    assert.ok(insideLabel);
    assert.equal(insideLabel.align, 'right');
    assert.ok(insideLabel.x < insideOrange.x + insideOrange.w);
    assert.ok(insideLabel.x - 12 >= insideOrange.x);
    c.setHoldings(
      { lots: [{ price: 0.2, size: 500 }], total: 500, unpriced: 0 },
      { complete: true },
    );
    c.setData([{ ...bar, high: 0.95, close: 0.95, fills: 3 }], 100, 'shares', false);
    assert.equal(c.readout.textContent, frozen);
    assert.equal(c.pin.holdings.total, 1100);
    assert.deepEqual(c.domains.price, beforePrice);
    c.unpin();
    assert.match(c.readout.textContent, /C 95.00¢/);
    assert.equal(c.holdings.total, 500);
  } finally {
    Object.assign(global, old);
  }
});

test('an early click accepts the first completed holdings snapshot and then stays pinned', () => {
  const c = Object.create(Chart.prototype);
  c.draw = () => {};
  c.setData = () => {};
  c.holdings = { lots: [], total: 0 };
  c.holdingsMeta = { complete: false, loading: true };
  c.pinCandle({ time: 1 }, { lots: [], status: 'loading' });
  c.finishPendingHoldings(
    { lots: [{ price: 0.2, size: 10 }], total: 10 },
    { complete: true, loading: false },
    { lots: [{ price: 0.2, size: 5 }], status: 'ready' },
  );
  assert.equal(c.pin.holdings.total, 10);
  assert.equal(c.pin.meta.loading, false);
  c.finishPendingHoldings(
    { lots: [], total: 0 },
    { complete: true, loading: false },
    { lots: [], status: 'ready' },
  );
  assert.equal(c.pin.holdings.total, 10);
});

const priceChart = () => {
  const c = Object.create(Chart.prototype);
  c.data = [];
  c.domains = {};
  c.bounds = {};
  c.draw = () => {};
  return c;
};
const priceBar = (time, low, high) => ({
  time,
  low,
  high,
  open: low,
  close: high,
  shares: 10,
  dollars: 5,
  fills: 1,
});
test('a shorter native horizon refits retained history without old extremes or manual price zoom', () => {
  const c = priceChart(),
    recent = priceBar(200, 0.345, 0.355),
    history = [priceBar(100, 0.1, 0.9), recent];
  c.setData(history, 100, 'shares', true);
  c.setHoldings(
    {
      lots: [
        { price: 0.02, size: 1000 },
        { price: 0.98, size: 1000 },
      ],
      total: 2000,
    },
    { complete: true },
  );
  c.domains.price = [0.2, 0.8];
  // A horizon change immediately renders its candles from retained history.
  c.setData(
    history.filter((bar) => bar.time >= 200),
    100,
    'shares',
    true,
  );
  assert.ok(c.domains.price[0] > 0.34 && c.domains.price[1] < 0.36);
  assert.deepEqual(c.domains.price, c.bounds.price);
  assert.deepEqual(c.domains.time, [200, 300]);
  c.setData(history, 100, 'shares', true);
  assert.deepEqual(c.domains.time, [100, 300]);
  assert.ok(c.domains.price[0] < 0.1 && c.domains.price[1] > 0.9);
});
test('time zoom, pan and fit recompute price from overlapping visible candles', () => {
  const old = global.ResizeObserver;
  global.ResizeObserver = class {
    observe() {}
  };
  try {
    const handlers = {},
      c = new Chart(
        {
          getContext: () => ({}),
          addEventListener: (k, v) => (handlers[k] = v),
          getBoundingClientRect: () => ({ left: 0, top: 0 }),
          style: {},
          setPointerCapture() {},
        },
        {},
        {},
      );
    c.draw = () => {};
    c.schedule = () => {};
    c.setData(
      [priceBar(0, 0.1, 0.9), priceBar(100, 0.34, 0.35), priceBar(200, 0.35, 0.36)],
      100,
      'shares',
      true,
    );
    c.geometry = {
      left: 0,
      right: 600,
      width: 665,
      height: 344,
      timeTop: 320,
      panes: { price: { top: 18, bottom: 174 } },
    };
    const full = [...c.domains.price];
    for (let i = 0; i < 3; i++)
      handlers.wheel({
        clientX: 600,
        clientY: 330,
        deltaX: 0,
        deltaY: -180,
        deltaMode: 0,
        preventDefault() {},
      });
    assert.ok(c.domains.time[0] >= 100);
    assert.ok(c.domains.price[0] > 0.33 && c.domains.price[1] < 0.37);
    const zoomTime = [...c.domains.time];
    c.setData([...c.data, priceBar(300, 0.95, 0.99)], 100, 'shares', false);
    assert.deepEqual(c.domains.time, zoomTime);
    assert.ok(c.domains.price[1] < 0.37); // A new candle outside view must not compress it.
    handlers.pointerdown({ button: 0, clientX: 0, clientY: 100, pointerId: 1 });
    handlers.pointermove({ clientX: 900, clientY: 100 });
    handlers.pointerup({ button: 0, clientX: 900, clientY: 100 });
    assert.ok(c.domains.time[0] < 100);
    assert.ok(c.domains.price[0] < 0.1 && c.domains.price[1] > 0.9);
    c.fit('time');
    assert.ok(c.domains.price[1] > 0.99);
    assert.ok(c.domains.price[1] - c.domains.price[0] > full[1] - full[0]);
  } finally {
    global.ResizeObserver = old;
  }
});
test('price fit uses small padding and remains finite for flat or boundary prices', () => {
  const c = priceChart();
  c.setData([priceBar(0, 0.2, 0.6)], 60, 'shares', true);
  assert.ok(Math.abs(c.bounds.price[0] - 0.188) < 1e-9);
  assert.ok(Math.abs(c.bounds.price[1] - 0.612) < 1e-9);
  for (const p of [0, 0.35, 1]) {
    c.setData([priceBar(0, p, p)], 60, 'shares', true);
    const [lo, hi] = c.domains.price;
    assert.ok(lo >= 0 && hi <= 1 && lo < hi && lo <= p && hi >= p);
    assert.ok(hi - lo <= 0.00101);
  }
  c.setData([], 60, 'shares', true);
  assert.deepEqual(c.domains.price, [0, 1]);
});

test('tight price fit keeps axis labels clear of the latest-price badge', () => {
  const old = { getComputedStyle: global.getComputedStyle, window: global.window },
    texts = [],
    rects = [],
    ctx = {
      fillText: (text, x, y) => texts.push({ text, x, y }),
      fillRect: (x, y, w, h) => rects.push({ x, y, w, h }),
      measureText: (s) => ({ width: s.length * 6 }),
    };
  global.getComputedStyle = () => ({ getPropertyValue: () => '#123456' });
  global.window = { devicePixelRatio: 1 };
  try {
    const c = priceChart();
    delete c.draw;
    c.ctx = new Proxy(ctx, { get: (o, k) => (k in o ? o[k] : () => {}) });
    c.canvas = { getBoundingClientRect: () => ({ width: 800 }), setAttribute() {} };
    c.readout = {};
    c.date = {};
    c.setData(
      [priceBar(0, 0.66, 0.75), { ...priceBar(60, 0.66, 0.68), close: 0.66 }],
      60,
      'shares',
      true,
    );
    const { right, holdStart } = c.geometry,
      badge = rects.find((r) => r.x === right + 3 && r.h === 18);
    assert.ok(badge);
    const ticks = texts.filter((t) => t.x === right + 8 && t.text.endsWith('¢'));
    assert.ok(ticks.length >= 3);
    assert.ok(ticks.every((t) => t.y < badge.y - 5 || t.y > badge.y + badge.h + 5));
  } finally {
    Object.assign(global, old);
  }
});
