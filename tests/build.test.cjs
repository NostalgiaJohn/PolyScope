// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const source = path.join(dist, 'source');
const meta = require('../package.json');

test('MV3 packages differ only in the background declaration', () => {
  const { background: worker, ...chromium } = require('../dist/manifest.json');
  const { background: page, ...other } = require('../dist-firefox-safari/manifest.json');
  assert.deepEqual(worker, { service_worker: 'background.js' });
  assert.deepEqual(page, { scripts: ['background.js'] });
  assert.deepEqual(chromium, other);
  const alternate = path.join(root, 'dist-firefox-safari');
  assert.deepEqual(namesIn(alternate), namesIn(dist));
  for (const name of namesIn(dist)) {
    if (name === 'manifest.json') continue;
    assert.deepEqual(
      fs.readFileSync(path.join(dist, name)),
      fs.readFileSync(path.join(alternate, name)),
      name,
    );
  }
});

test('the extension and the offline source identify the same licensed build', () => {
  const manifest = require('../dist/manifest.json');
  assert.equal(meta.license, 'AGPL-3.0-only');
  assert.equal(manifest.version, meta.version);
  assert.equal(manifest.description, meta.description);
  assert.equal(manifest.name, 'PolyScope');
  assert.equal(manifest.manifest_version, 3);
  const terms = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  assert.match(terms, /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  assert.equal(fs.readFileSync(path.join(dist, 'LICENSE'), 'utf8'), terms);
  const about = fs.readFileSync(path.join(dist, 'about.html'), 'utf8');
  assert(!about.includes('{{'));
  for (const name of ['content.js', 'background.js', 'options.js', 'database.js']) {
    const file = fs.readFileSync(path.join(dist, name), 'utf8');
    assert(file.includes('SPDX-License-Identifier: ' + meta.license), name);
  }
  for (const name of namesIn(source)) {
    assert(about.includes('href="source/' + name + '"'), name);
    assert.deepEqual(
      fs.readFileSync(path.join(source, name)),
      fs.readFileSync(path.join(root, name)),
      name,
    );
  }
});

function namesIn(folder) {
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
    )
    .sort();
}

test('the installed source alone reproduces both unpacked extensions', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'polyscope-build-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.cpSync(source, tmp, { recursive: true });
  execFileSync(process.execPath, [path.join(tmp, 'build.cjs')], { cwd: tmp });
  for (const directory of ['dist', 'dist-firefox-safari']) {
    const rebuilt = path.join(tmp, directory);
    const installed = path.join(root, directory);
    const files = namesIn(installed);
    assert.deepEqual(namesIn(rebuilt), files);
    for (const name of files)
      assert.deepEqual(
        fs.readFileSync(path.join(rebuilt, name)),
        fs.readFileSync(path.join(installed, name)),
        name,
      );
  }
});
