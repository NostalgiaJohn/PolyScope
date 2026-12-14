// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  ui = require('../src/ui.js');
function element({ parent = null, theme = null, classes = [], bg = 'rgba(0, 0, 0, 0)' } = {}) {
  return {
    parentElement: parent,
    bg,
    getAttribute: (k) => (k === 'data-theme' ? theme : null),
    classList: { contains: (c) => classes.includes(c) },
  };
}
test('explicit webpage theme overrides the system and opaque backgrounds', () => {
  const old = global.getComputedStyle;
  global.getComputedStyle = (el) => ({ backgroundColor: el.bg });
  try {
    const root = element({ classes: ['light'] }),
      plot = element({ parent: root, bg: 'rgb(0, 0, 0)' });
    assert.equal(ui.detectLight(plot), true);
    root.classList.contains = (c) => c === 'dark';
    plot.bg = 'rgb(255, 255, 255)';
    assert.equal(ui.detectLight(plot), false);
  } finally {
    global.getComputedStyle = old;
  }
});
test('transparent chart ancestors are skipped but black is a real dark background', () => {
  const old = global.getComputedStyle;
  global.getComputedStyle = (el) => ({ backgroundColor: el.bg });
  try {
    const root = element({ bg: 'rgb(255, 255, 255)' }),
      plot = element({ parent: root });
    assert.equal(ui.detectLight(plot), true);
    plot.bg = 'rgb(0, 0, 0)';
    assert.equal(ui.detectLight(plot), false);
  } finally {
    global.getComputedStyle = old;
  }
});
test('theme changes update both shadow hosts, redraw once and release observers', () => {
  const keys = [
      'MutationObserver',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'window',
    ],
    old = Object.fromEntries(keys.map((k) => [k, global[k]]));
  let changed,
    frame,
    draws = 0,
    disconnected = 0,
    removed = 0,
    theme = 'dark';
  const watched = [];
  Object.assign(global, {
    MutationObserver: class {
      constructor(fn) {
        changed = fn;
      }
      observe(el, options) {
        watched.push(options);
      }
      disconnect() {
        disconnected++;
      }
    },
    getComputedStyle: () => ({ backgroundColor: 'rgb(0,0,0)' }),
    requestAnimationFrame: (fn) => {
      frame = fn;
      return 1;
    },
    cancelAnimationFrame: () => {},
    window: {
      matchMedia: () => ({
        addEventListener() {},
        removeEventListener() {
          removed++;
        },
      }),
    },
  });
  try {
    const root = element();
    root.getAttribute = (k) => (k === 'data-theme' ? theme : null);
    const values = [{}, {}],
      hosts = values.map((v) => ({ toggleAttribute: (k, x) => (v[k] = x) }));
    const watcher = new ui.Theme(root, hosts, () => draws++);
    assert.equal(draws, 1);
    theme = 'light';
    changed();
    frame();
    assert.equal(draws, 2);
    assert.ok(values.every((v) => v['data-light']));
    changed();
    frame();
    assert.equal(draws, 2);
    assert.ok(watched[0].attributeFilter.includes('class'));
    watcher.destroy();
    assert.equal(disconnected, 1);
    assert.equal(removed, 1);
  } finally {
    Object.assign(global, old);
  }
});
test('timeframe wheel, keyboard and list choices share the same selection and stop at bounds', () => {
  const old = global.document,
    handlers = {},
    options = ui.intervals.map(([value]) => ({ dataset: { interval: value }, setAttribute() {} })),
    button = { setAttribute() {}, focus() {} },
    list = { hidden: true, querySelectorAll: () => options };
  const root = {
    querySelector: (q) => (q === '[role=combobox]' ? button : list),
    addEventListener: (n, f) => (handlers[n] = f),
  };
  global.document = { addEventListener() {}, removeEventListener() {} };
  try {
    const seen = [],
      picker = new ui.Timeframe(root, '3600', (v) => seen.push(v));
    let prevented = 0;
    const wheel = (time, delta) =>
      handlers.wheel({
        timeStamp: time,
        deltaY: delta,
        deltaX: 0,
        deltaMode: 0,
        preventDefault() {
          prevented++;
        },
        stopPropagation() {},
      });
    wheel(1000, 50);
    assert.equal(picker.value, '14400');
    wheel(1050, 120);
    assert.equal(picker.value, '14400');
    wheel(1300, 50);
    assert.equal(picker.value, '86400');
    wheel(1600, 50);
    assert.equal(picker.value, '86400');
    handlers.keydown({ key: 'Home', preventDefault() {} });
    assert.equal(picker.value, '300');
    handlers.keydown({ key: 'ArrowDown', preventDefault() {} });
    assert.equal(picker.value, '900');
    picker.toggle(true);
    list.onclick({ target: { closest: () => options[2] } });
    assert.equal(picker.value, '3600');
    assert.equal(picker.opened, false);
    assert.equal(prevented, 4);
    assert.deepEqual(seen, ['14400', '86400', '300', '900', '3600']);
    picker.destroy();
  } finally {
    global.document = old;
  }
});
