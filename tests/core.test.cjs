// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  core = require('../src/core.js');
const condition = '0xabc';
const trade = (time, price, size, token = 'yes', ordinal = 0) => ({
  time,
  price,
  size,
  token,
  ordinal,
});
const raw = (time, price = 0.4, size = 10, token = 'yes') => ({
  timestamp: time,
  price,
  size,
  token_id: token,
  condition_id: condition,
  transaction_hash: 'same-transaction',
});
const options = { token: 'yes', interval: 60, start: 0, end: 200, both: true };
test('OHLC uses executions in chronological order; dollar and share sums differ', () => {
  const data = core.aggregate([trade(90, 0.7, 10), trade(80, 0.3, 5), trade(60, 0.4, 20)], options);
  assert.deepEqual(data, [
    {
      time: 60,
      open: 0.4,
      high: 0.7,
      low: 0.3,
      close: 0.7,
      shares: 35,
      dollars: 16.5,
      fills: 3,
      partial: false,
    },
  ]);
});
test('same-second fills retain reverse API sequence order', () => {
  const rows = Object.freeze([
    Object.freeze(trade(70, 0.7, 1, 'yes', 0)),
    Object.freeze(trade(70, 0.4, 1, 'yes', 1)),
  ]);
  assert.deepEqual(core.aggregate(rows, options), [
    {
      time: 60,
      open: 0.4,
      high: 0.7,
      low: 0.4,
      close: 0.7,
      shares: 2,
      dollars: 1.1,
      fills: 2,
      partial: false,
    },
  ]);
});
test('outcomes are not mixed into price candles; volume scope is explicit', () => {
  const rows = [trade(65, 0.8, 20, 'no'), trade(60, 0.2, 10)];
  assert.deepEqual(core.aggregate(rows, options), [
    {
      time: 60,
      open: 0.2,
      high: 0.2,
      low: 0.2,
      close: 0.2,
      shares: 30,
      dollars: 18,
      fills: 2,
      partial: false,
    },
  ]);
  assert.deepEqual(core.aggregate(rows, { ...options, both: false }), [
    {
      time: 60,
      open: 0.2,
      high: 0.2,
      low: 0.2,
      close: 0.2,
      shares: 10,
      dollars: 2,
      fills: 1,
      partial: false,
    },
  ]);
});
test('no fabricated candle for other-outcome-only activity or empty time intervals', () => {
  const data = core.aggregate([trade(190, 0.2, 5), trade(65, 0.8, 20, 'no')], options);
  assert.deepEqual(data, [
    {
      time: 60,
      open: null,
      high: null,
      low: null,
      close: null,
      shares: 20,
      dollars: 16,
      fills: 1,
      partial: false,
    },
    {
      time: 180,
      open: 0.2,
      high: 0.2,
      low: 0.2,
      close: 0.2,
      shares: 5,
      dollars: 1,
      fills: 1,
      partial: true,
    },
  ]);
});
test('null values are unavailable, not zero; rejects wrong markets and invalid prices', () => {
  assert.equal(core.normalize({ ...raw(60), size: null }, condition, 0), null);
  assert.equal(core.normalize({ ...raw(60), condition_id: 'wrong' }, condition, 0), null);
  assert.equal(core.normalize(raw(60, 1.1), condition, 0), null);
  assert.equal(core.normalize(raw(60, 0), condition, 0).price, 0);
});
test('marks earliest incomplete and in-progress candles; filters requested bounds', () => {
  const data = core.aggregate(
    [trade(190, 0.5, 1), trade(130, 0.4, 1), trade(70, 0.3, 1), trade(10, 0.2, 1)],
    { ...options, start: 65, end: 170, completeFrom: 75 },
  );
  assert.deepEqual(data, [
    {
      time: 60,
      open: 0.3,
      high: 0.3,
      low: 0.3,
      close: 0.3,
      shares: 1,
      dollars: 0.3,
      fills: 1,
      partial: true,
    },
    {
      time: 120,
      open: 0.4,
      high: 0.4,
      low: 0.4,
      close: 0.4,
      shares: 1,
      dollars: 0.4,
      fills: 1,
      partial: true,
    },
  ]);
});
test('cursor pagination preserves filters, same-second order and multiple fills per transaction', async () => {
  const s = core.createSession(condition, 0, 200),
    urls = [];
  await core.loadChunk(s, async (u) => {
    urls.push(new URL(u));
    return urls.length === 1
      ? {
          data: [raw(100, 0.7), raw(90, 0.6)],
          pagination: { has_more: true, next_cursor: 'next' },
        }
      : {
          data: [raw(90, 0.3), raw(80, 0.2)],
          pagination: { has_more: false, next_cursor: null },
        };
  });
  assert.deepEqual(
    s.rows.map(({ time, price, ordinal }) => [time, price, ordinal]),
    [
      [100, 0.7, 0],
      [90, 0.6, 1],
      [90, 0.3, 2],
      [80, 0.2, 3],
    ],
  );
  assert.equal(s.done, true);
  assert.equal(s.exhausted, true);
  assert.equal(urls[1].searchParams.get('cursor'), 'next');
  for (const u of urls) {
    assert.equal(u.searchParams.get('condition'), condition);
    assert.equal(u.searchParams.get('taker_only'), 'true');
    assert.equal(u.searchParams.get('filter_amount'), '0.000001');
  }
});
test('unordered pages are rejected without advancing validated history', async () => {
  for (const data of [
    [raw(80), raw(85)],
    [raw(100), raw(80)],
  ]) {
    const s = core.createSession(condition, 0, 200);
    await core.loadChunk(
      s,
      async () => ({ data: [raw(90)], pagination: { has_more: true, next_cursor: 'a' } }),
      { maxPages: 1 },
    );
    const before = structuredClone(s);
    await assert.rejects(
      core.loadChunk(s, async () => ({
        data,
        pagination: { has_more: true, next_cursor: 'b' },
      })),
      /Unordered trade history/,
    );
    assert.deepEqual(s, before);
  }
});
test('chunk cap is partial and can resume without repeating page', async () => {
  const s = core.createSession(condition, 0, 200);
  await core.loadChunk(
    s,
    async () => ({ data: [raw(100)], pagination: { has_more: true, next_cursor: 'a' } }),
    { maxPages: 1 },
  );
  assert.equal(s.done, false);
  assert.equal(s.cursor, 'a');
  await core.loadChunk(s, async (u) => {
    assert.equal(new URL(u).searchParams.get('cursor'), 'a');
    return { data: [raw(50)], pagination: { has_more: false, next_cursor: null } };
  });
  assert.equal(s.rows.length, 2);
  assert.equal(s.done, true);
});
test('stops after walking past start; newer-than-snapshot fills are excluded', async () => {
  const s = core.createSession(condition, 50, 100);
  await core.loadChunk(s, async () => ({
    data: [raw(110), raw(70), raw(30)],
    pagination: { has_more: true, next_cursor: 'a' },
  }));
  assert.equal(s.rows.length, 1);
  assert.equal(s.rows[0].time, 70);
  assert.equal(s.done, true);
  assert.equal(s.exhausted, false);
});
test('repeated cursor errors before appending duplicate page', async () => {
  const s = core.createSession(condition, 0, 200),
    response = { data: [raw(80)], pagination: { has_more: true, next_cursor: 'a' } };
  await assert.rejects(
    core.loadChunk(s, async () => response),
    /stopped advancing/,
  );
  assert.equal(s.rows.length, 1);
  assert.equal(s.done, false);
});
test('API errors keep earlier rows explicitly incomplete', async () => {
  const s = core.createSession(condition, 0, 200);
  let calls = 0;
  await assert.rejects(
    core.loadChunk(s, async () => {
      if (calls++) throw new Error('offline');
      return { data: [raw(80)], pagination: { has_more: true, next_cursor: 'a' } };
    }),
    /offline/,
  );
  assert.equal(s.rows.length, 1);
  assert.equal(s.done, false);
});
test('refresh replaces overlap without dropping equal fills or counting them twice', () => {
  const s = core.createSession(condition, 0, 100);
  s.rows = [
    trade(90, 0.4, 10, 'yes', 0),
    trade(90, 0.4, 10, 'yes', 1),
    trade(60, 0.2, 3, 'yes', 2),
  ];
  s.done = true;
  const f = core.createSession(condition, 80, 110);
  f.done = true;
  f.rows = [
    trade(105, 0.6, 2, 'yes', 0),
    trade(90, 0.4, 10, 'yes', 1),
    trade(90, 0.4, 10, 'yes', 2),
  ];
  core.replaceWindow(s, f);
  core.replaceWindow(s, f);
  assert.equal(s.rows.length, 4);
  assert.equal(s.end, 110);
  assert.equal(s.rows.filter((t) => t.time === 90).length, 2);
  assert.equal(
    core.aggregate(s.rows, options).reduce((n, b) => n + b.fills, 0),
    4,
  );
});
test('refresh keeps old data when its overlap is incomplete or rejected', () => {
  const s = core.createSession(condition, 0, 100);
  s.rows = [trade(90, 0.4, 10)];
  const before = JSON.stringify(s.rows);
  const f = core.createSession(condition, 80, 110);
  f.rows = [];
  assert.throws(() => core.replaceWindow(s, f), /incomplete/);
  f.done = true;
  f.rejected = 1;
  assert.throws(() => core.replaceWindow(s, f), /incomplete/);
  assert.equal(JSON.stringify(s.rows), before);
  assert.equal(s.end, 100);
});
test('refresh accepts late indexing inside overlap and preserves same-second OHLC order', () => {
  const s = core.createSession(condition, 0, 100);
  s.rows = [trade(90, 0.4, 1)];
  const f = core.createSession(condition, 80, 110);
  f.done = true;
  f.rows = [trade(90, 0.7, 1, 'yes', 0), trade(90, 0.4, 1, 'yes', 1), trade(85, 0.2, 1, 'yes', 2)];
  core.replaceWindow(s, f);
  const b = core.aggregate(s.rows, options)[0];
  assert.equal(b.open, 0.2);
  assert.equal(b.close, 0.7);
  assert.equal(b.fills, 3);
});
