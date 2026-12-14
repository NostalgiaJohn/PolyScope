// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  h = require('../src/holdings.js');
const wallet = '0x' + 'a'.repeat(40),
  condition = '0xabc',
  tokens = ['yes', 'no'];
const pos = (size, token = 'yes', who = wallet) => ({
  proxy_wallet: who,
  condition_id: condition,
  token_id: token,
  current_size: size,
  last_event_at: 1,
});
const trade = (size, price = 0, token = 'yes', side = '', who = wallet) => ({
  proxy_wallet: who,
  condition_id: condition,
  token_id: token,
  side,
  size,
  price,
});
const buy = (q, p, token = 'yes') => trade(q, p, token, 'BUY'),
  sell = (q) => trade(q, 0.25, 'yes', 'SELL');
test('proportional/FIFO/LIFO differ after a partial sale and retain actual acquisition prices', () => {
  const rows = [buy(100, 0.1), buy(100, 0.2), sell(100)];
  const p = h.reconstruct(rows, [pos(100)], tokens, 'proportional')[0];
  assert.deepEqual(p.lots, [
    { price: 0.1, size: 50 },
    { price: 0.2, size: 50 },
  ]);
  assert.equal(p.unpriced, 0);
  assert.deepEqual(h.reconstruct(rows, [pos(100)], tokens, 'fifo')[0].lots, [
    { price: 0.2, size: 100 },
  ]);
  assert.deepEqual(h.reconstruct(rows, [pos(100)], tokens, 'lifo')[0].lots, [
    { price: 0.1, size: 100 },
  ]);
});
const snapshot = (positions, rows, from = 0) =>
  h.createSnapshot(positions, { rows: [...rows].reverse(), from });
test('a sale only reduces the selling wallet, and the buyer retains the new price', () => {
  const w2 = '0x' + 'b'.repeat(40),
    positions = [pos(50), pos(100, 'yes', w2)],
    rows = [buy(100, 0.1), sell(50), trade(100, 0.3, 'yes', 'BUY', w2)];
  const p = h.profile(snapshot(positions, rows), tokens, 'proportional').get('yes');
  assert.deepEqual(p.lots, [
    { price: 0.1, size: 50 },
    { price: 0.3, size: 100 },
  ]);
  assert.equal(p.total, 150);
});
test('current-balance mismatch and impossible disposal expose unpriced holdings', () => {
  for (const rows of [[buy(100, 0.1)], [sell(100), buy(50, 0.2)]]) {
    const p = h.reconstruct(rows, [pos(50)], tokens)[0];
    assert.equal(p.unpriced, 50);
    assert.deepEqual(p.lots, []);
  }
});
test('4-decimal current balances reconcile with more precise activity', () => {
  const p = h.reconstruct([buy(100.123456, 0.1)], [pos(100.1234)], tokens)[0];
  assert.ok(Math.abs(p.lots[0].size - 100.1234) < 1e-9);
  assert.equal(p.unpriced, 0);
});
test('missing price is never interpreted as a free acquisition', () => {
  assert.equal(h.reconstruct([buy(30, null)], [pos(30)], tokens)[0].unpriced, 30);
  assert.deepEqual(h.reconstruct([buy(30, 0)], [pos(30)], tokens)[0].lots, [
    { price: 0, size: 30 },
  ]);
});
test('closed lots do not survive a complete exit followed by a new acquisition', () => {
  for (const method of h.METHODS)
    assert.deepEqual(
      h.reconstruct([buy(10, 0.1), sell(10), buy(20, 0.3)], [pos(20)], tokens, method)[0].lots,
      [{ price: 0.3, size: 20 }],
    );
});
test('missing or insufficient history leaves the current balance unpriced', () => {
  const cases = [
    snapshot([pos(10)], []),
    snapshot([{ ...pos(10), first_entry_at: 1 }], [buy(10, 0.1)], 2),
  ];
  for (const value of cases) {
    const out = h.profile(value, tokens, 'fifo').get('yes');
    assert.equal(out.unpriced, 10);
    assert.deepEqual(out.lots, []);
  }
});
const now = Math.floor(Date.now() / 1000),
  body = (data, more = false, cursor = null) => ({
    data,
    pagination: { has_more: more, next_cursor: cursor },
  });
const timed = (row, t = now - 10) => ({ ...row, timestamp: t });
const makeLoader = (request) => {
  const cache = { get: async () => null, put: async () => true, touch: async () => true };
  return new h.Loader(condition, tokens, request, () => {}, cache);
};
test('one market feed prices both counterparties without any per-wallet request', async () => {
  const w2 = '0x' + 'b'.repeat(40),
    urls = [];
  const loader = makeLoader(async (url) => {
    const u = new URL(url);
    urls.push(u);
    if (u.pathname === '/v2/positions') return body([pos(50), pos(50, 'yes', w2)]);
    if (!u.searchParams.has('cursor'))
      return body([timed(trade(50, 0.2, 'yes', 'BUY', w2)), timed(sell(50))], true, 'next');
    return body([timed(buy(100, 0.1), now - 20)]);
  });
  await loader.refresh();
  assert.equal(loader.error, '');
  assert.equal(loader.complete, true);
  assert.deepEqual(loader.get('proportional').get('yes').lots, [
    { price: 0.1, size: 50 },
    { price: 0.2, size: 50 },
  ]);
  assert.equal(urls.length, 3);
  for (const u of urls) {
    assert.equal(u.searchParams.has('user'), false);
    assert.ok(['/v2/positions', '/v2/trades'].includes(u.pathname));
    if (u.pathname === '/v2/trades') {
      assert.equal(u.searchParams.get('taker_only'), 'false');
      assert.equal(u.searchParams.get('condition'), condition);
      assert.equal(u.searchParams.get('filter_amount'), '0.000001');
    }
  }
});
test('repeated cursors and page limits fail explicitly', async () => {
  const loader = makeLoader(async () => body([pos(1)], true, 'n'));
  await assert.rejects(
    loader.walk('/v2/positions', { condition }, new AbortController().signal),
    /stopped advancing/,
  );
  await assert.rejects(
    loader.walk('/v2/positions', { condition }, new AbortController().signal, 1),
    /page limit/,
  );
});
test('same-second order and identical fills survive bulk replay and overlap replacement', async () => {
  let stage = 0;
  const urls = [];
  const old = [timed(buy(10, 0.1), now - 1000)],
    recent = [timed(buy(5, 0.3)), timed(buy(5, 0.3)), timed(sell(10))];
  const loader = makeLoader(async (url) => {
    const u = new URL(url);
    urls.push(u);
    return u.pathname === '/v2/positions'
      ? body([pos(10)])
      : body(stage ? [...recent, ...old] : old);
  });
  await loader.refresh();
  assert.deepEqual(loader.get('fifo').get('yes').lots, [{ price: 0.1, size: 10 }]);
  stage++;
  await loader.refresh();
  assert.deepEqual(loader.get('fifo').get('yes').lots, [{ price: 0.3, size: 10 }]);
  assert.equal(loader.historyData.rows.length, 4);
  const cachedProfile = loader.get('fifo');
  await loader.refresh();
  assert.equal(loader.historyData.rows.length, 4);
  assert.strictEqual(loader.get('fifo'), cachedProfile);
});
test('cache reuse stops the recent walk only after covering the whole overlap', async () => {
  const urls = [],
    cached = {
      from: now - 10000,
      checkedAt: now,
      rows: [timed(buy(10, 0.1), now - 1000)],
    };
  const loader = makeLoader(async (url) => {
    const u = new URL(url);
    urls.push(u);
    if (u.pathname === '/v2/positions') return body([pos(20)]);
    if (!u.searchParams.has('cursor')) return body([timed(buy(10, 0.2))], true, 'second');
    return body(cached.rows, true, 'older-not-needed');
  });
  loader.cache.get = async () => cached;
  await loader.refresh();
  assert.equal(loader.complete, true);
  assert.equal(urls.length, 3);
  assert.deepEqual(loader.get('fifo').get('yes').lots, [
    { price: 0.1, size: 10 },
    { price: 0.2, size: 10 },
  ]);
});
test('a history gap stays unpriced and never triggers a wallet history fallback', async () => {
  const urls = [],
    loader = makeLoader(async (url) => {
      const u = new URL(url);
      urls.push(u);
      return u.pathname === '/v2/positions' ? body([pos(15)]) : body([timed(buy(10, 0.1))]);
    });
  await loader.refresh();
  assert.equal(loader.get('fifo').get('yes').unpriced, 15);
  assert.equal(urls.length, 2);
  assert.equal(loader.loading, false);
  assert.equal(loader.complete, true);
});
test('routine polling does not restart the spinner; failures retain the complete snapshot', async () => {
  let fail = false,
    loader;
  const loading = [];
  loader = makeLoader(async (url) => {
    if (fail) throw new Error('Offline');
    return new URL(url).pathname === '/v2/positions'
      ? body([pos(10)])
      : body([timed(buy(10, 0.1))]);
  });
  loader.onChange = () => loading.push(loader.loading);
  await loader.refresh();
  assert.deepEqual(loading, [true, false]);
  loading.length = 0;
  const snapshot = loader.get('fifo');
  await loader.refresh();
  assert.deepEqual(loading, []);
  loading.length = 0;
  fail = true;
  await loader.refresh();
  assert.equal(loader.complete, true);
  assert.equal(loader.loading, false);
  assert.strictEqual(loader.get('fifo'), snapshot);
  assert.equal(loader.error, 'Offline');
});
test('cancellation and invalid bulk rows cannot commit partial or misleading prices', async () => {
  for (const mode of ['cancel', 'bad']) {
    let loader;
    loader = makeLoader(async (url) => {
      if (new URL(url).pathname === '/v2/positions') return body([pos(10)]);
      if (mode === 'cancel') {
        loader.destroy();
        return body([timed(buy(10, 0.1))]);
      }
      return body([timed(buy(10, null))]);
    });
    await loader.refresh();
    assert.equal(loader.complete, false);
    assert.equal(loader.snapshot.positions.length, 0);
    assert.equal(loader.get('fifo').get('yes').lots.length, 0);
  }
});
test('positions older than the available market window cannot be priced as complete', async () => {
  const loader = makeLoader(async (url) =>
    new URL(url).pathname === '/v2/positions'
      ? body([{ ...pos(10), first_entry_at: now - 4 * 365 * 86400 }])
      : body([timed(buy(10, 0.1))]),
  );
  await loader.refresh();
  assert.equal(loader.get('fifo').get('yes').unpriced, 10);
});
test('the runtime has no wallet activity endpoint', () => {
  const fs = require('node:fs'),
    path = require('node:path');
  const src = fs
    .readdirSync(path.join(__dirname, '../src'))
    .map((f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8'))
    .join('');
  assert.equal(src.includes('/v2/activity'), false);
});

const selectedFill = (size = 100, price = 0.1, time = 1, tx = 'tx1') => ({
  wallet,
  side: 'BUY',
  token: 'yes',
  size,
  price,
  time,
  transaction: tx,
  ordinal: 0,
});
const acquisition = (size = 100, price = 0.1, time = 1, tx = 'tx1') => ({
  ...buy(size, price),
  timestamp: time,
  transaction_hash: tx,
});
function overlay(rows, positions, fills, method = 'proportional') {
  return h.remaining(snapshot(positions, rows), tokens, method, fills, 'yes');
}
test('selected acquisitions retain only their remaining proportional, FIFO or LIFO shares', () => {
  const rows = [acquisition(), acquisition(100, 0.2, 2, 'tx2'), sell(100)],
    positions = [pos(100)],
    fills = [selectedFill()];
  assert.deepEqual(overlay(rows, positions, fills).lots, [{ price: 0.1, size: 50 }]);
  assert.deepEqual(overlay(rows, positions, fills, 'fifo').lots, []);
  assert.deepEqual(overlay(rows, positions, fills, 'lifo').lots, [{ price: 0.1, size: 100 }]);
});
test('same-price later buys and maker-only acquisitions are not attributed to the selected taker', () => {
  const rows = [acquisition(), sell(100), acquisition(100, 0.1, 2, 'tx2')];
  assert.deepEqual(overlay(rows, [pos(100)], [selectedFill()], 'fifo').lots, []);
});
test('identical fills are counted, while ambiguous maker/taker matches are excluded', () => {
  const rows = [acquisition(), acquisition(), sell(50)],
    ps = [pos(150)];
  const ambiguous = overlay(rows, ps, [selectedFill()]);
  assert.equal(ambiguous.status, 'partial');
  assert.deepEqual(ambiguous.lots, []);
  const full = overlay(rows, ps, [selectedFill(), selectedFill()]);
  assert.equal(full.status, 'ready');
  assert.deepEqual(full.lots, [{ price: 0.1, size: 150 }]);
});
test('unreconciled balances cannot become orange; a closed holding has zero remaining', () => {
  const unknown = overlay([acquisition()], [pos(90)], [selectedFill()]);
  assert.equal(unknown.status, 'partial');
  assert.deepEqual(unknown.lots, []);
  const closed = overlay([acquisition(), sell(100)], [], [selectedFill()]);
  assert.equal(closed.status, 'ready');
  assert.deepEqual(closed.lots, []);
});
test('sell fills, opposite tokens and missing identity never fabricate a selected acquisition', () => {
  const fills = [
    { ...selectedFill(), side: 'SELL' },
    { ...selectedFill(), token: 'no' },
    { ...selectedFill(), transaction: null },
  ];
  const result = overlay([acquisition()], [pos(100)], fills);
  assert.deepEqual(result.lots, []);
  assert.equal(result.omitted, 1);
});

test('a positions error retains and caches completed history; retry reads only its overlap', async () => {
  let failed = true;
  const requests = [],
    loader = makeLoader(async (url) => {
      const u = new URL(url);
      requests.push(u);
      if (u.pathname === '/v2/positions') {
        if (failed) throw Error('positions offline');
        return body([pos(10)]);
      }
      return body([timed(buy(10, 0.2), now - 1000)]);
    });
  let writes = 0;
  loader.cache.put = async () => {
    writes++;
    return true;
  };
  await loader.refresh();
  assert.equal(loader.complete, false);
  assert.equal(loader.historyData.rows.length, 1);
  assert.equal(writes, 1);
  failed = false;
  loader.retryAt = 0;
  await loader.refresh();
  assert.equal(loader.complete, true);
  assert.equal(writes, 1);
  assert.equal(
    requests
      .filter((u) => u.pathname === '/v2/trades')
      .at(-1)
      .searchParams.get('limit'),
    '100',
  );
});
test('holdings retries retain validated pages and retry only the failing cursor', async () => {
  let fail = true;
  const cursors = [],
    loader = makeLoader(async (url) => {
      const u = new URL(url);
      if (u.pathname === '/v2/positions') return body([pos(20)]);
      const cursor = u.searchParams.get('cursor');
      cursors.push(cursor);
      if (!cursor) return body([timed(buy(10, 0.2))], true, 'tail');
      if (fail) throw Error('tail offline');
      return body([timed(buy(10, 0.1), now - 1000)]);
    });
  await loader.refresh();
  assert.equal(loader.complete, false);
  assert.equal(loader.historyWalk.rows.length, 1);
  fail = false;
  loader.retryAt = 0;
  await loader.refresh();
  assert.deepEqual(cursors, [null, 'tail', 'tail']);
  assert.equal(loader.historyData.rows.length, 2);
  assert.equal(loader.complete, true);
});
test('changed holdings update immediately while full disk checkpoints are limited to once a minute', async () => {
  let stage = 0,
    writes = 0,
    touches = 0,
    saved;
  const loader = makeLoader(async (url) =>
    new URL(url).pathname === '/v2/positions'
      ? body([pos(stage ? 20 : 10)])
      : body(
          stage
            ? [timed(buy(10, 0.2)), timed(buy(10, 0.1), now - 1000)]
            : [timed(buy(10, 0.1), now - 1000)],
        ),
  );
  loader.cache.put = async (k, v) => {
    writes++;
    saved = v;
    return true;
  };
  loader.cache.touch = async () => {
    touches++;
    return true;
  };
  await loader.refresh();
  stage++;
  await loader.refresh();
  assert.equal(loader.get('fifo').get('yes').total, 20);
  assert.equal(saved.rows.length, 1);
  assert.equal(writes, 1);
  assert.equal(touches, 0);
  loader.savedAt = Date.now() - 61000;
  await loader.refresh();
  assert.equal(writes, 2);
  assert.equal(saved.rows.length, 2);
});

test('a failed refresh retains the published pair while completed history advances', async () => {
  let stage = 0;
  const loader = makeLoader(async (url) => {
    if (new URL(url).pathname === '/v2/positions') {
      if (stage === 1) throw Error('positions unavailable');
      return body([pos(stage ? 20 : 10)]);
    }
    return body(
      stage
        ? [timed(buy(10, 0.2)), timed(buy(10, 0.1), now - 1000)]
        : [timed(buy(10, 0.1), now - 1000)],
    );
  });
  await loader.refresh();
  const previous = loader.snapshot;
  stage = 1;
  await loader.refresh();
  assert.strictEqual(loader.snapshot, previous);
  assert.equal(loader.historyData.rows.length, 2);
  assert.equal(loader.get('fifo').get('yes').total, 10);
  stage = 2;
  loader.retryAt = 0;
  await loader.refresh();
  assert.notStrictEqual(loader.snapshot, previous);
  assert.strictEqual(loader.snapshot.rows, loader.historyData.rows);
  assert.equal(loader.get('fifo').get('yes').total, 20);
});

test('failed holdings writes never acknowledge rows or advance checkpoint time', async () => {
  const loader = makeLoader(async (url) =>
    new URL(url).pathname === '/v2/positions'
      ? body([pos(10)])
      : body([timed(buy(10, 0.1), now - 1000)]),
  );
  loader.cache.put = async () => false;
  await loader.refresh();
  assert.equal(loader.savedRows, undefined);
  assert.equal(loader.savedAt, undefined);
  loader.cache.put = async () => true;
  await loader.refresh();
  assert.strictEqual(loader.savedRows, loader.historyData.rows);
  const before = (loader.savedAt = Date.now() - 61000);
  loader.cache.touch = async () => false;
  await loader.refresh();
  assert.equal(loader.savedAt, before);
  loader.cache.touch = async () => true;
  await loader.refresh();
  assert.ok(loader.savedAt > before);
});

test('a conservative checkpoint can restore trades received after its capture time', async () => {
  const cached = { from: now - 10000, checkedAt: now - 5, rows: [timed(buy(10, 0.1), now - 2)] };
  const limits = [];
  const loader = makeLoader(async (url) => {
    const u = new URL(url);
    if (u.pathname === '/v2/positions') return body([pos(10)]);
    limits.push(u.searchParams.get('limit'));
    return body(cached.rows);
  });
  loader.cache.get = async () => cached;
  await loader.refresh();
  assert.deepEqual(limits, ['100']);
  assert.equal(loader.get('fifo').get('yes').unpriced, 0);
});
