// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Uses a fresh Chromium profile and entirely local fixture responses.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../dist');
const clock = Math.floor(Date.now() / 1000);
const id = (i) => '0x' + i.toString(16).padStart(64, '0');
const markets = [
  { id: '1', title: 'One event, two markets', slug: 'event-one', markets: [1, 2] },
  { id: '2', title: 'Separate event', slug: 'other', markets: [3] },
];
for (const e of markets) {
  e.markets = e.markets.map((i) => ({
    slug: 'market-' + i,
    conditionId: id(i),
    clobTokenIds: ['101', '102'],
    outcomes: ['Yes', 'No'],
    startDate: new Date((clock - 86400) * 1000).toISOString(),
  }));
}
const wallet = '0x' + 'a'.repeat(40);
const pageHTML =
  '<!doctype html><html><body><main><h1>Event</h1><section style="position:relative">' +
  '<div role="tablist" aria-label="Select chart window"><button aria-selected="true">ALL</button></div>' +
  '<button aria-label="Switch to No">Yes</button><div id="group-chart-container">Graph</div></section></main></body></html>';
let reads = 0;
let rate = 100;
function endpoint(url) {
  reads++;
  const condition_id = url.searchParams.get('condition');
  if (url.hostname === 'gamma-api.polymarket.com')
    return markets.find((e) => url.pathname.endsWith(e.slug));
  const base = { condition_id, proxy_wallet: wallet, token_id: '101' };
  const data =
    url.pathname === '/v2/positions'
      ? [{ ...base, current_size: rate, first_entry_at: clock - 90, last_event_at: clock - 50 }]
      : [
          {
            ...base,
            timestamp: clock - 50,
            price: 0.4,
            size: rate,
            side: 'BUY',
            transaction_hash: '0xabc',
          },
        ];
  return { data, pagination: { has_more: false } };
}

async function checkLanguage(ctx) {
  const page = await ctx.newPage();
  const prompt = page.locator('[data-polyscope-language]');
  const chart = page.locator('[data-polyscope][data-fills="1"][data-holdings-state="ready"]');
  const market = '/event/event-one/market-1?source=example#graph';
  await page.goto('https://polymarket.com/fr/');
  await page.evaluate((path) => {
    document.documentElement.lang = 'fr';
    history.pushState({}, '', '/fr' + path);
  }, market);
  await prompt.waitFor();
  assert.equal(await prompt.count(), 1);
  assert(await page.locator('#group-chart-container').isVisible());
  assert.equal(await page.locator('[data-polyscope-toolbar]').count(), 0);
  await prompt.getByRole('button', { name: 'Dismiss language reminder' }).click();
  await page.evaluate(() => document.querySelector('main').append(document.createElement('div')));
  assert(await prompt.isHidden());
  await page.goto('https://polymarket.com/zh' + market);
  await prompt.waitFor();
  assert.equal(reads, 0);
  await prompt.getByRole('link', { name: 'open this market in English' }).click();
  await chart.waitFor();
  assert.equal(page.url(), 'https://polymarket.com' + market);
  assert.equal(await prompt.count(), 0);
  // The site can change the document language without changing the URL.
  await page.evaluate(() => (document.documentElement.lang = 'fr'));
  await prompt.waitFor();
  assert.equal(await page.locator('[data-polyscope]').count(), 0);
  assert(await page.locator('#group-chart-container').isVisible());
  assert.equal(await prompt.getByRole('link').count(), 0);
  await page.evaluate(() => (document.documentElement.lang = 'en-GB'));
  await chart.waitFor();
  assert.equal(await prompt.count(), 0);
  assert.equal(await page.locator('[data-polyscope-toolbar]').count(), 1);
  return page;
}

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    viewport: { width: 1176, height: 824 },
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    const errors = [];
    ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 5000 }));
    const ext = new URL(worker.url()).host;
    ctx.setDefaultTimeout(6000);
    await ctx.route(/^https?:/, (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'polymarket.com')
        return route.fulfill({ contentType: 'text/html', body: pageHTML });
      if (['gamma-api.polymarket.com', 'data-api.polymarket.com'].includes(u.hostname))
        return route.fulfill({ json: endpoint(u) });
      return route.abort();
    });
    const open = async (i) => {
      const p = await ctx.newPage();
      await p.goto(
        'https://polymarket.com/event/' + (i === 3 ? 'other' : 'event-one') + '/market-' + i,
      );
      try {
        await p.locator('[data-polyscope][data-fills="1"][data-holdings-state="ready"]').waitFor();
      } catch (e) {
        console.error('Chart', await p.locator('body').innerText(), errors, reads);
        throw e;
      }
      return p;
    };
    const first = await checkLanguage(ctx);
    const second = await open(2);
    const other = await open(3);
    const opts = ctx.waitForEvent('page');
    await other.getByRole('button', { name: 'PolyScope settings' }).click();
    await other.getByRole('button', { name: 'Manage storage' }).click();
    const options = await opts;
    await options.waitForURL('chrome-extension://' + ext + '/options.html');
    await options.waitForLoadState();
    await options.locator('tbody tr').nth(1).waitFor();
    // The bundled license and source must work entirely offline. Download one
    // input to ensure Chromium permits the extension-local download links.
    const about = await ctx.newPage();
    const link = await options
      .getByRole('link', { name: 'License and source' })
      .getAttribute('href');
    await about.goto(new URL(link, options.url()).href);
    assert.match(await about.locator('pre').textContent(), /GNU AFFERO GENERAL PUBLIC LICENSE/);
    const download = about.waitForEvent('download');
    await about.getByRole('link', { name: 'src/holdings.js', exact: true }).click();
    const fs = require('node:fs');
    assert.deepEqual(
      fs.readFileSync(await (await download).path()),
      fs.readFileSync(path.resolve(__dirname, '../src/holdings.js')),
    );
    await about.close();
    const list = () => options.evaluate(() => EventStorage.list());
    const rows = await list();
    assert.equal(rows.length, 2);
    assert.equal(rows.find((e) => e.id === '1').markets, 2);
    assert(rows.every((e) => e.chart > 0 && e.holdings > 0 && e.total === e.chart + e.holdings));
    assert.equal(
      await options.locator('tbody tr').first().locator('.title').innerText(),
      markets[0].title,
    );
    console.log(
      'Grouped real chart/holdings writes',
      rows.map((e) => [e.markets, e.total]),
    );
    const oldWriters = await options.evaluate(
      async ({ event, conditions }) => {
        const receipts = [];
        for (const condition of conditions)
          for (const feed of ['chartHistory', 'holdingsHistory']) {
            const key = { condition, feed, event };
            const { ticket, writeId, checkedAt, json } = await EventStorage.access({
              ...key,
              op: 'get',
            });
            receipts.push({ ...key, ticket, writeId, checkedAt, json });
          }
        return receipts;
      },
      { event: rows.find((e) => e.id === '1'), conditions: [id(1), id(2)] },
    );
    await options.evaluate(() =>
      chrome.storage.local.set({ 'polyscope.preferences': { unit: 'shares' } }),
    );
    await options.locator('[data-sort="total"]').click();
    assert.equal(
      await options.locator('tbody tr').first().locator('.title').innerText(),
      markets[1].title,
    );
    await options.locator('.delete').first().click();
    await options.keyboard.press('Escape');
    assert.equal((await list()).length, 2);
    await options.locator('#search').fill('two markets');
    assert(await options.locator('#clear-all').isHidden());
    await options.locator('#select-all').check();
    await options.locator('#clear-picked').click();
    assert.match(await options.locator('#details').innerText(), /One event/);
    await options.locator('#confirm').click();
    await options
      .locator('#status')
      .filter({ hasText: /Cleared/ })
      .waitFor();
    const kept = await list();
    assert.equal(kept.length, 1);
    assert.equal(kept[0].id, '2');
    assert.equal(kept[0].total, rows.find((e) => e.id === '2').total);
    const sizes = () =>
      options.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const q = indexedDB.open('polyscope');
          q.onsuccess = () => resolve(q.result);
          q.onerror = () => reject(q.error);
        });
        try {
          return await Promise.all(
            [...db.objectStoreNames].map(
              (name) =>
                new Promise((resolve) => {
                  const q = db.transaction(name).objectStore(name).getAll();
                  q.onsuccess = () =>
                    resolve({
                      name,
                      count: q.result.length,
                      bytes: q.result.reduce((s, t) => s + new Blob([t]).size, 0),
                    });
                }),
            ),
          );
        } finally {
          db.close();
        }
      });
    const remaining = await sizes();
    assert(remaining.every((s) => s.count === 1));
    assert.equal(remaining.find((s) => s.name === 'chartHistory').bytes, kept[0].chart);
    assert.equal(remaining.find((s) => s.name === 'holdingsHistory').bytes, kept[0].holdings);
    // Existing tabs can still change the visible time range after clearing.
    rate = 120;
    for (const p of [first, second]) {
      await p.bringToFront();
      await p.evaluate(() => (document.querySelector('[aria-selected]').textContent = '1D'));
      await p.evaluate(() =>
        document.querySelector('[aria-selected]').setAttribute('aria-selected', 'true'),
      );
      await p.locator('[data-horizon="1D"]').waitFor();
    }
    assert.deepEqual(
      (await list()).map((e) => e.id),
      ['2'],
    );
    await first.close();
    await second.close();
    await other.close();
    await options.bringToFront();
    await options.locator('#search').fill('');
    await open(1);
    await options.bringToFront();
    await options.locator('tbody tr').nth(1).waitFor();
    assert.equal((await list()).find((e) => e.id === '1').markets, 1);
    // A delayed checkpoint or full write from a pre-clear tab must fail
    // even if a new tab has already cached the same condition again.
    assert(
      await options.evaluate(async (writers) => {
        for (const writer of writers) {
          for (const op of ['touch', 'put']) {
            const result = await EventStorage.access({ ...writer, op }, writer.json);
            if (!result.retired) return false;
          }
        }
        return true;
      }, oldWriters),
    );
    await options.locator('#clear-all').click();
    await options.locator('#confirm').click();
    await options
      .locator('#empty')
      .filter({ hasText: /No cached/ })
      .waitFor();
    assert((await sizes()).every((s) => s.count === 0));
    // A chart may still be on its very first request, with only a reservation.
    const inFlight = await options.evaluate(async () => {
      const key = {
        event: { id: 'pending', title: 'Downloading', slug: 'download' },
        condition: 'pending',
        feed: 'chartHistory',
      };
      const { ticket } = await EventStorage.access({ ...key, op: 'get' });
      return { ...key, ticket };
    });
    await options.reload();
    await options.locator('.delete').click();
    await options.locator('#confirm').click();
    await options
      .locator('#empty')
      .filter({ hasText: /No cached/ })
      .waitFor();
    assert(
      await options.evaluate(
        async (key) =>
          (await EventStorage.access({ ...key, op: 'put', checkedAt: 100 }, '{}')).retired,
        inFlight,
      ),
    );
    assert.equal(
      await options.evaluate(
        async () =>
          (await chrome.storage.local.get('polyscope.preferences'))['polyscope.preferences'].unit,
      ),
      'shares',
    );
    assert.deepEqual(errors, []);
    console.log(
      'Passed scoped deletion, byte counts, stale writes, reopening, clear all and preference isolation.',
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
