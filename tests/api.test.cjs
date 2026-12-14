// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict');
const vm = require('node:vm'),
  fs = require('node:fs'),
  path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/api.js'), 'utf8');
const endpoint = 'https://data-api.polymarket.com/v2/trades?condition=0xabc';
function api(globals = {}) {
  const context = {
    URL,
    DOMException,
    module: { exports: {} },
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout,
    ...globals,
  };
  vm.runInNewContext(source, context);
  return context.module.exports;
}
function response(status, body = '{"ok":true}') {
  return { status, text: async () => body, headers: { get: () => null } };
}
test('a bad JSON body does not trigger a second request', async () => {
  let calls = 0;
  const a = api({
    fetch: async () => {
      calls++;
      return response(200, '<html>');
    },
  });
  await assert.rejects(a.request(endpoint), /unreadable/);
  assert.equal(calls, 1);
});
test('public GET requests omit credentials and refuse redirects', async () => {
  const controller = new AbortController(),
    calls = [];
  const a = api({
    fetch: async (url, options) => {
      calls.push(url);
      assert.equal(options.method ?? 'GET', 'GET');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.strictEqual(options.signal, controller.signal);
      return response(200);
    },
  });
  assert.equal((await a.request(endpoint, controller.signal)).ok, true);
  assert.deepEqual(calls, [endpoint]);
});
test('fetch retries HTTP and network failures at the same public URL', async () => {
  const urls = [],
    delays = [];
  const a = api({
    setTimeout: (fn, ms) => {
      delays.push(ms);
      return setTimeout(fn, 0);
    },
    fetch: async (url) => {
      urls.push(url);
      if (urls.length === 2) throw new Error('offline');
      return {
        status: urls.length === 1 ? 429 : 200,
        text: async () => '{"ok":true}',
        headers: { get: () => '90' },
      };
    },
  });
  assert.equal((await a.request(endpoint)).ok, true);
  assert.deepEqual(urls, [endpoint, endpoint, endpoint]);
  assert.deepEqual(delays, [30000, 4000]);
});
test('transient HTTP failures retry the same URL without losing a page', async () => {
  let count = 0;
  const urls = [];
  const a = api({
    fetch: async (url) => {
      urls.push(url);
      return response(++count < 3 ? 503 : 200);
    },
  });
  assert.equal((await a.request(endpoint)).ok, true);
  assert.equal(count, 3);
  assert.equal(new Set(urls).size, 1);
});
test('network rejection retries are bounded', async () => {
  let count = 0;
  const a = api({
    fetch: () => {
      count++;
      return Promise.reject(new Error('timeout'));
    },
  });
  await assert.rejects(a.request(endpoint), /Connection interrupted/);
  assert.equal(count, 4);
});
test('HTTP 451 is explicit and is not retried', async () => {
  let count = 0;
  const a = api({
    fetch: () => {
      count++;
      return Promise.resolve(response(451));
    },
  });
  await assert.rejects(a.request(endpoint), /HTTP 451/);
  assert.equal(count, 1);
});
test('abort during backoff stops the next page attempt', async () => {
  const controller = new AbortController();
  let count = 0;
  const a = api({
    fetch: async () => {
      count++;
      return response(503);
    },
    setTimeout: () => {
      queueMicrotask(() => controller.abort());
      return 1;
    },
    clearTimeout: () => {},
  });
  await assert.rejects(a.request(endpoint, controller.signal), { name: 'AbortError' });
  assert.equal(count, 1);
});
test('cancelling a fetch request passes through the signal and prevents retry', async () => {
  let count = 0;
  const controller = new AbortController();
  const a = api({
    fetch: (_, { signal }) => {
      count++;
      assert.strictEqual(signal, controller.signal);
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    },
  });
  const pending = a.request(endpoint, controller.signal);
  controller.abort();
  await assert.rejects(pending, (e) => e.name === 'AbortError');
  assert.equal(count, 1);
});
test('other hosts and HTTP are rejected before any network request', async () => {
  const a = api({ fetch: () => assert.fail('unexpected network request') });
  for (const url of [
    'https://example.com',
    'http://data-api.polymarket.com/v2/trades',
    'http://localhost:8766/public-api',
    'https://localhost/v2/trades',
    'http://127.0.0.1:8766/public-api',
    'https://127.0.0.1/v2/trades',
  ])
    await assert.rejects(a.request(url), /Unexpected data host/);
});
