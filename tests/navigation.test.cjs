// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  path = require('node:path');
const scope = require('../src/scope.js');
const bundle = fs.readFileSync(path.join(__dirname, '../dist/content.js'), 'utf8');
async function boot(url) {
  let scans = 0,
    observations = 0,
    domChange;
  const events = {},
    navigationEvents = {};
  const window = {
    addEventListener: (name, fn) => (events[name] = fn),
    navigation: { addEventListener: (name, fn) => (navigationEvents[name] = fn) },
  };
  window.self = window.top = window;
  const context = {
    window,
    location: new URL(url),
    URL,
    Set,
    Map,
    console,
    chrome: {
      storage: { local: { get: async () => ({}), set: async () => {} } },
      runtime: { connect: () => assert.fail('No requests before an event chart mounts') },
    },
    queueMicrotask: (fn) => fn(),
    document: {
      addEventListener: () => {},
      querySelectorAll: () => {
        scans++;
        return [];
      },
    },
    MutationObserver: class {
      constructor(fn) {
        domChange = fn;
      }
      observe() {
        observations++;
      }
    },
    fetch: () => assert.fail('No data requests are allowed without an event chart'),
  };
  vm.runInNewContext(bundle, context);
  // The extension reads storage.local before starting the DOM observer.
  await new Promise((resolve) => setImmediate(resolve));
  return {
    get scans() {
      return scans;
    },
    get observations() {
      return observations;
    },
    navigate(url, event = 'dom') {
      context.location = new URL(url);
      if (event === 'dom') domChange?.();
      else if (event === 'navigation') navigationEvents.navigatesuccess?.();
      else events[event]?.();
    },
  };
}
test('bootstrap remains restricted to the two Polymarket hosts', () => {
  for (const url of [
    'https://polymarket.com/',
    'https://polymarket.com/portfolio',
    'https://www.polymarket.com/tech',
  ])
    assert.equal(scope.supportsHost(new URL(url)), true);
  for (const url of [
    'https://bing.com/',
    'https://polymarket.com.evil.test/',
    'http://polymarket.com/',
    'https://data-api.polymarket.com/',
    'http://localhost:8766/',
    'http://127.0.0.1:8766/',
  ])
    assert.equal(scope.supportsHost(new URL(url)), false);
  const { content_scripts, host_permissions, permissions } = require('../dist/manifest.json');
  assert.deepEqual(permissions, ['storage']);
  assert.deepEqual(host_permissions, [
    'https://gamma-api.polymarket.com/*',
    'https://data-api.polymarket.com/*',
  ]);
  assert.equal(content_scripts.length, 1);
  assert.equal(content_scripts[0].all_frames, false);
  assert.equal(content_scripts[0].run_at, 'document_start');
  const { matches } = content_scripts[0];
  assert.deepEqual(matches, ['https://polymarket.com/*', 'https://www.polymarket.com/*']);
});
for (const entry of ['/', '/portfolio'])
  test(`fresh ${entry} page activates on an internal event navigation without reload`, async () => {
    const app = await boot('https://polymarket.com' + entry);
    assert.equal(app.observations, 1);
    assert.equal(app.scans, 0);
    app.navigate('https://polymarket.com/event/example');
    assert.equal(app.scans, 1);
    app.navigate('https://polymarket.com/portfolio', 'popstate');
    assert.equal(app.scans, 1);
    app.navigate('https://polymarket.com/event/another', 'navigation');
    assert.equal(app.scans, 2);
  });
test('off-site pages never start the observer or chart scanning', async () => {
  for (const url of [
    'https://bing.com/',
    'http://polymarket.com/event/example',
    'http://localhost:8766/',
    'http://localhost:8766/event/example',
    'https://localhost/event/example',
    'http://127.0.0.1:8766/',
    'http://127.0.0.1:8766/event/example',
    'https://127.0.0.1/event/example',
  ]) {
    const app = await boot(url);
    assert.equal(app.observations, 0, url);
    assert.equal(app.scans, 0, url);
  }
});
