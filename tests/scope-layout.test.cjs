// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict');
const scope = require('../src/scope.js'),
  layout = require('../src/layout.js');

test('production entry is limited to HTTPS Polymarket event pages', () => {
  for (const url of [
    'https://polymarket.com/event/example',
    'https://www.polymarket.com/event/example/contract',
  ])
    assert.equal(scope.supportsLocation(new URL(url)), true);
  for (const url of [
    'https://example.com/event/example',
    'https://polymarket.com.evil.test/event/example',
    'http://polymarket.com/event/example',
    'https://data-api.polymarket.com/event/example',
    'https://polymarket.com/portfolio',
    'https://polymarket.com/event/',
    'http://localhost:8766/',
  ])
    assert.equal(scope.supportsLocation(new URL(url)), false, url);
});
test('localhost hosts and event pages are always outside the page scope', () => {
  for (const hostname of ['localhost', '127.0.0.1'])
    for (const protocol of ['http:', 'https:'])
      for (const pathname of ['/', '/event/example']) {
        const url = new URL(`${protocol}//${hostname}:8766${pathname}`);
        assert.equal(scope.supportsHost(url), false, url.href);
        assert.equal(scope.supportsLocation(url), false, url.href);
      }
});
test('toolbar is outside the positioned frame containing the chart and ROI', () => {
  const original = {};
  const frame = { querySelectorAll: () => [original] };
  const column = { parentElement: frame, querySelector: () => ({}), position: 'static' };
  original.parentElement = column;
  global.getComputedStyle = (el) => ({ position: el.position });
  try {
    assert.equal(layout.chartFrame(original), frame);
  } finally {
    delete global.getComputedStyle;
  }
});
test('one chart toolbar does not wrap multiple contracts', () => {
  const original = {},
    column = { position: 'static', querySelector: () => ({}) };
  column.parentElement = { querySelectorAll: () => [original, {}] };
  original.parentElement = column;
  global.getComputedStyle = (el) => ({ position: el.position });
  try {
    assert.equal(layout.chartFrame(original), column);
  } finally {
    delete global.getComputedStyle;
  }
});
test('expanded chart clears the ROI badge without extra gap when no badge overlaps', () => {
  assert.equal(layout.clearance(200, []), 0);
  assert.equal(layout.clearance(200, [170]), 0);
  assert.equal(layout.clearance(200, [224]), 32);
  assert.equal(layout.clearance(200, [224, 240]), 48);
});
