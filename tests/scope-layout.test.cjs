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
    assert.ok(scope.eventRoute(new URL(url)));
  for (const url of [
    'https://example.com/event/example',
    'https://polymarket.com.evil.test/event/example',
    'http://polymarket.com/event/example',
    'https://data-api.polymarket.com/event/example',
    'https://polymarket.com/portfolio',
    'https://polymarket.com/event/',
    'http://localhost:8766/',
  ])
    assert.equal(scope.eventRoute(new URL(url)), null, url);
});
test('localized events link to the same English market and retain the selection', () => {
  for (const locale of ['fr', 'zh', 'pt-BR', 'zh-Hant']) {
    const url = new URL(
      'https://www.polymarket.com/' + locale + '/event/example/first?marketSlug=second#graph',
    );
    const route = scope.eventRoute(url, 'en');
    assert.equal(route.needsEnglish, true);
    assert.equal(route.slug, 'example');
    assert.equal(route.marketSlug, 'second');
    assert.equal(
      route.englishURL,
      'https://www.polymarket.com/event/example/first?marketSlug=second#graph',
    );
  }
  const event = new URL('https://polymarket.com/event/example/first');
  assert.equal(scope.eventRoute(event, 'fr').needsEnglish, true);
  assert.equal(scope.eventRoute(event, 'fr').englishURL, null);
  for (const lang of ['', 'en', 'en-US', 'EN-GB'])
    assert.equal(scope.eventRoute(event, lang).needsEnglish, false);
  const en = scope.eventRoute(new URL('https://polymarket.com/en/event/example/first'));
  assert.equal(en.needsEnglish, false);
  assert.equal(en.marketSlug, 'first');
  assert.equal(scope.eventRoute(new URL('https://polymarket.com/fr/portfolio'), 'fr'), null);
});
test('localhost hosts and event pages are always outside the page scope', () => {
  for (const hostname of ['localhost', '127.0.0.1'])
    for (const protocol of ['http:', 'https:'])
      for (const pathname of ['/', '/event/example']) {
        const url = new URL(`${protocol}//${hostname}:8766${pathname}`);
        assert.equal(scope.supportsHost(url), false, url.href);
        assert.equal(scope.eventRoute(url), null, url.href);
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
