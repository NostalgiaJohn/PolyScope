// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  i = require('../src/inspector.js'),
  core = require('../src/core.js');
const r = (time, price, size, side = 'BUY', token = 'yes', ordinal = 0) => ({
  time,
  price,
  size,
  side,
  token,
  ordinal,
});
test('inspection respects candle, native horizon and outcome scope without merging duplicates', () => {
  const rows = [
    r(59, 0.1, 1),
    r(60, 0.2, 2),
    r(65, 0.3, 3),
    r(65, 0.3, 3),
    r(70, 0.7, 2, 'SELL', 'no'),
    r(120, 0.4, 4),
  ];
  assert.equal(i.candleRows(rows, 60, 60, 'yes', false).length, 3);
  assert.equal(i.candleRows(rows, 60, 60, 'yes', true, 65, 70).length, 3);
  const snapshot = i.candleRows(rows, 60, 60, 'yes', false);
  rows[1].size = 99;
  assert.equal(snapshot[0].size, 2);
});
test('ascending time retains execution order within a second; header sorts reverse deterministically', () => {
  const rows = [
    r(70, 0.4, 10, 'BUY', 'yes', 0),
    r(70, 0.2, 5, 'BUY', 'yes', 1),
    r(60, 0.3, 20, 'SELL', 'yes', 2),
  ];
  assert.deepEqual(
    i.sorted(rows).map((r) => r.ordinal),
    [2, 1, 0],
  );
  assert.deepEqual(
    i.sorted(rows, 'time', -1).map((r) => r.ordinal),
    [0, 1, 2],
  );
  assert.deepEqual(
    i.sorted(rows, 'price').map((r) => r.price),
    [0.2, 0.3, 0.4],
  );
  assert.deepEqual(
    i.sorted(rows, 'shares', -1).map((r) => r.size),
    [20, 10, 5],
  );
  assert.deepEqual(
    rows.map((r) => r.ordinal),
    [0, 1, 2],
  );
});
test('Buy/Sell totals use taker direction and selected unit over every row', () => {
  const rows = Array.from({ length: 100 }, () => r(60, 0.2, 10));
  rows.push(r(65, 0.3, 30, 'SELL'));
  assert.deepEqual(i.totals(rows, 'shares'), { buy: 1000, sell: 30, unknown: 0 });
  const t = i.totals(rows, 'dollars');
  assert.ok(Math.abs(t.buy - 200) < 1e-9);
  assert.equal(t.sell, 9);
});
test('normalization retains fill identity and actual side without changing volume', () => {
  const row = core.normalize(
    {
      condition_id: 'c',
      token_id: 'no',
      proxy_wallet: '0x' + 'A'.repeat(40),
      transaction_hash: '0xABC',
      timestamp: 60,
      size: 20,
      price: 0.8,
      side: 'SELL',
    },
    'c',
    0,
  );
  assert.equal(row.wallet, '0x' + 'a'.repeat(40));
  assert.equal(row.transaction, '0xabc');
  assert.equal(row.side, 'SELL');
  assert.equal(row.token, 'no');
  assert.equal(row.size * row.price, 16);
});

test('popup stays inside a resized chart and flips away from edges', () => {
  const desktop = i.placement({ x: 590, y: 300 }, 244, 170, 800, 344, 640);
  assert.ok(desktop.left + 244 <= 640);
  assert.ok(desktop.top + 170 <= 344);
  assert.ok(desktop.left < 590);
  const narrow = i.placement({ x: 380, y: 110 }, 280, 170, 320, 344, 790);
  assert.ok(narrow.left >= 4);
  assert.ok(narrow.left + 280 <= 316);
  assert.ok(narrow.top + 170 <= 340);
});
