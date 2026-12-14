// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test');
const assert = require('node:assert/strict');
const prefs = require('../src/preferences.js');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const startup = fs.readFileSync(path.join(__dirname, '../extension/start.js'), 'utf8');

async function boot(storage) {
  let app;
  await vm.runInNewContext(startup, {
    PolyScopePreferences: prefs,
    extensionAPI: { storage: { local: storage } },
    startPolyScope: (value, save) => {
      app = { value, save };
    },
  });
  return app;
}

test('an empty extension profile opens PolyScope with the default values', async () => {
  const app = await boot({
    get: async (key) => {
      assert.equal(key, 'polyscope.preferences');
      return {};
    },
  });
  assert.deepEqual(app.value, {
    view: 'polyscope',
    interval: '3600',
    unit: 'dollars',
    both: false,
    allocation: 'proportional',
  });
});

test('the extension reads back preferences saved by a previous tab', async () => {
  let data = {};
  const storage = {
    get: async () => data,
    set: async (value) => {
      data = value;
    },
  };
  const first = await boot(storage);
  const changed = {
    view: 'original',
    interval: '14400',
    unit: 'shares',
    both: true,
    allocation: 'fifo',
  };
  await first.save(changed);
  assert.deepEqual(Object.keys(data), [prefs.key]);
  assert.deepEqual((await boot(storage)).value, changed);
});

test('validation replaces only invalid fields', () => {
  const value = prefs.validate({
    view: '',
    unit: 'shares',
    interval: 42,
    both: 1,
    allocation: 'unknown',
  });
  assert.deepEqual(value, { ...prefs.validate(null), unit: 'shares' });
});

test('storage failures leave the chart usable with defaults', async () => {
  const denied = async () => {
    throw Error('storage denied');
  };
  const app = await boot({ get: denied, set: denied });
  assert.deepEqual(app.value, prefs.validate());
  await app.save(app.value);
});
