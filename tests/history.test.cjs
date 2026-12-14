// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict');
const core = require('../src/core.js'),
  { ChartHistory, Registry } = require('../src/history.js');
const condition = '0xabc',
  now = Math.floor(Date.now() / 1000);
const raw = (time, price = 0.4) => ({
  condition_id: condition,
  token_id: 'yes',
  timestamp: time,
  price,
  size: 10,
  side: 'BUY',
  proxy_wallet: '0x' + 'a'.repeat(40),
  transaction_hash: 'tx',
});
const page = (data, more = false, cursor = null) => ({
  data,
  pagination: { has_more: more, next_cursor: cursor },
});
const cache = () => ({
  value: null,
  writes: 0,
  touches: 0,
  async get() {
    return this.value && structuredClone(this.value);
  },
  async put(k, v) {
    this.value = structuredClone(v);
    this.writes++;
    return true;
  },
  async touch(k, t) {
    this.value.checkedAt = t;
    this.touches++;
    return true;
  },
});
test('cached taker history loads once, refreshes only overlap, and preserves duplicates and OHLC', async () => {
  const db = cache(),
    rows = [raw(now - 10, 0.7), raw(now - 10, 0.4), raw(now - 1000, 0.2)];
  let calls = 0;
  const h = new ChartHistory(
    condition,
    async () => {
      calls++;
      return page(rows);
    },
    () => {},
    db,
  );
  await h.load(now - 2000, now);
  assert.equal(calls, 1);
  assert.equal(db.writes, 1);
  const expected = core.aggregate(h.session.rows, {
    token: 'yes',
    interval: 60,
    start: now - 2000,
    end: now,
    both: false,
  });
  const urls = [],
    warm = new ChartHistory(
      condition,
      async (url) => {
        urls.push(new URL(url));
        return page(rows);
      },
      () => {},
      db,
    );
  await warm.load(now - 2000, now + 1);
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('limit'), '100');
  assert.equal(db.writes, 1);
  assert.deepEqual(
    core.aggregate(warm.session.rows, {
      token: 'yes',
      interval: 60,
      start: now - 2000,
      end: now,
      both: false,
    }),
    expected,
  );
  assert.equal(warm.verified, true);
});
test('shorter horizons reuse rows; extending history follows the retained cursor', async () => {
  const urls = [],
    h = new ChartHistory(
      condition,
      async (url) => {
        const u = new URL(url);
        urls.push(u);
        return u.searchParams.has('cursor')
          ? page([raw(now - 2000)])
          : page([raw(now - 10), raw(now - 500)], true, 'older');
      },
      () => {},
      cache(),
    );
  await h.load(now - 100, now);
  assert.equal(urls.length, 1);
  assert.equal(h.session.rows.length, 2);
  await h.load(now - 50, now);
  assert.equal(urls.length, 1);
  await h.load(now - 3000, now);
  assert.equal(urls.length, 2);
  assert.equal(urls[1].searchParams.get('cursor'), 'older');
  assert.equal(h.session.rows.length, 3);
});
test('failed page resumes at its cursor instead of downloading earlier pages', async () => {
  let fail = true;
  const seen = [],
    h = new ChartHistory(
      condition,
      async (url) => {
        const cursor = new URL(url).searchParams.get('cursor');
        seen.push(cursor);
        if (!cursor) return page([raw(now - 10)], true, 'next');
        if (fail) throw Error('offline');
        return page([raw(now - 500)]);
      },
      () => {},
      cache(),
    );
  await h.load(now - 1000, now);
  assert.equal(h.session.done, false);
  assert.equal(h.session.rows.length, 1);
  fail = false;
  await h.load(now - 1000, now);
  assert.deepEqual(seen.slice(0, 3), [null, 'next', 'next']);
  assert.equal(h.session.rows.length, 2);
  assert.equal(h.session.done, true);
});
test('unchanged overlap retains the array; metadata checkpoints do not rewrite history', async () => {
  const db = cache(),
    h = new ChartHistory(
      condition,
      async () => page([raw(now - 10), raw(now - 1000)]),
      () => {},
      db,
    );
  await h.load(now - 2000, now);
  const rows = h.session.rows,
    revision = h.revision;
  h.savedAt = Date.now() - 61000;
  await h.poll(now + 1);
  assert.strictEqual(h.session.rows, rows);
  assert.equal(h.revision, revision);
  assert.equal(db.writes, 1);
  assert.equal(db.touches, 1);
});
test('an underestimated recent page follows every cursor until the overlap is covered', async () => {
  let stage = 0;
  const urls = [],
    h = new ChartHistory(
      condition,
      async (url) => {
        const u = new URL(url);
        urls.push(u);
        if (!stage) return page([raw(now - 1000)]);
        return u.searchParams.has('cursor')
          ? page([raw(now - 500), raw(now - 1000)])
          : page([raw(now - 1), raw(now - 10)], true, 'recent-next');
      },
      () => {},
      cache(),
    );
  await h.load(now - 2000, now);
  stage++;
  await h.poll(now + 1);
  assert.equal(urls.length, 3);
  assert.equal(h.session.rows.length, 3);
  assert.equal(h.session.rows[0].time, now - 1);
});
test('frontier overlap updates the cursor instead of duplicating boundary fills on extension', async () => {
  let stage = 0;
  const h = new ChartHistory(
    condition,
    async (url) => {
      const cursor = new URL(url).searchParams.get('cursor');
      if (!stage) return page([raw(now - 10)], true, 'old-boundary');
      if (cursor === 'new-boundary') return page([raw(now - 2000)]);
      assert.equal(cursor, null);
      return page([raw(now - 10), raw(now - 500)], true, 'new-boundary');
    },
    () => {},
    cache(),
  );
  await h.load(now - 5, now);
  stage++;
  await h.poll(now + 1);
  await h.load(now - 3000, now + 1);
  assert.equal(h.session.rows.length, 3);
  assert.equal(h.session.rows.filter((r) => r.time === now - 10).length, 1);
});
test('invalid or unordered cached history triggers a fresh full walk', async () => {
  const db = cache();
  db.value = {
    condition,
    start: now - 2000,
    end: now,
    checkedAt: now,
    exhausted: true,
    rows: [
      core.normalize(raw(now - 100), condition, 0),
      core.normalize(raw(now - 10), condition, 1),
    ],
  };
  const limits = [],
    h = new ChartHistory(
      condition,
      async (url) => {
        limits.push(new URL(url).searchParams.get('limit'));
        return page([raw(now - 10)]);
      },
      () => {},
      db,
    );
  await h.load(now - 2000, now);
  assert.deepEqual(limits, ['1000']);
  assert.equal(h.session.rows.length, 1);
});
test('UI remount shares one in-flight history walk, then detached stores pause', async () => {
  let finish,
    requests = 0;
  const registry = new Registry(
    async () => {
      requests++;
      return new Promise((r) => (finish = () => r(page([raw(now - 1000)]))));
    },
    { grace: 10 },
  );
  const first = registry.acquire(condition, ['yes', 'no'], () => {});
  first.store.chart.cache = cache();
  const loading = first.store.chart.load(now - 2000, now);
  await new Promise((r) => setImmediate(r));
  first.release();
  const second = registry.acquire(condition, ['yes', 'no'], () => {});
  assert.strictEqual(second.store, first.store);
  const joined = second.store.chart.load(now - 2000, now);
  finish();
  await Promise.all([loading, joined]);
  assert.equal(requests, 1);
  second.release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(second.store.chart.controller.signal.aborted, true);
  registry.destroy();
});
test('newest-first aggregation preserves same-second open/close and exact totals', () => {
  const rows = [raw(650, 0.7), raw(650, 0.3), raw(50, 0.1)].map((r, i) =>
    core.normalize(r, condition, i),
  );
  assert.deepEqual(
    core.aggregate(rows, { token: 'yes', interval: 300, start: 0, end: 900, both: false }),
    [
      {
        time: 0,
        open: 0.1,
        high: 0.1,
        low: 0.1,
        close: 0.1,
        shares: 10,
        dollars: 1,
        fills: 1,
        partial: false,
      },
      {
        time: 600,
        open: 0.3,
        high: 0.7,
        low: 0.3,
        close: 0.7,
        shares: 20,
        dollars: 10,
        fills: 2,
        partial: false,
      },
    ],
  );
});
test('changed live data is immediate but disk checkpoints coalesce without advancing stale timestamps', async () => {
  const db = cache();
  let stage = 0;
  const h = new ChartHistory(
    condition,
    async () => page(stage ? [raw(now - 1, 0.7), raw(now - 1000)] : [raw(now - 1000)]),
    () => {},
    db,
  );
  await h.load(now - 2000, now);
  stage++;
  await h.poll(now + 1);
  assert.equal(h.session.rows.length, 2);
  assert.equal(db.value.rows.length, 1);
  assert.equal(db.value.checkedAt, now);
  assert.equal(db.writes, 1);
  assert.equal(db.touches, 0);
  h.savedAt = Date.now() - 61000;
  await h.poll(now + 2);
  assert.equal(db.value.rows.length, 2);
  assert.equal(db.writes, 2);
  assert.equal(db.value.checkedAt, now + 2);
});

test('failed chart writes leave both saved revision and checkpoint time unchanged', async () => {
  const db = cache(),
    h = new ChartHistory(
      condition,
      async () => page([raw(now - 1000)]),
      () => {},
      db,
    );
  const put = db.put;
  db.put = async () => false;
  await h.load(now - 2000, now);
  assert.equal(h.savedRevision, undefined);
  assert.equal(h.savedAt, undefined);
  db.put = put;
  await h.save(true);
  assert.equal(h.savedRevision, h.revision);
  const before = (h.savedAt = Date.now() - 61000);
  const touch = db.touch;
  db.touch = async () => false;
  await h.poll(now + 1);
  assert.equal(h.savedAt, before);
  db.touch = touch;
  await h.poll(now + 2);
  assert.ok(h.savedAt > before);
});
