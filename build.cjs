// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Build with Node alone. All input paths are relative to this file, even when
// the command is run from another directory or from the bundled source tree.
const fs = require('node:fs');
const path = require('node:path');
const { version, description, license } = require('./package.json');
// Chromium warns about background.scripts in MV3. Firefox and Safari use
// event pages. Both packages run the same code and request the same access.
const targets = {
  dist: { service_worker: 'background.js' },
  'dist-firefox-safari': { scripts: ['background.js'] },
};
const files = new Map();
const inputs = new Set(['build.cjs', 'package.json']);
function read(name) {
  inputs.add(name);
  return fs.readFileSync(path.join(__dirname, name), 'utf8');
}
const manifest = {
  manifest_version: 3,
  name: 'PolyScope',
  version,
  description,
  permissions: ['storage'],
  host_permissions: ['https://gamma-api.polymarket.com/*', 'https://data-api.polymarket.com/*'],
  content_scripts: [
    {
      matches: ['https://polymarket.com/*', 'https://www.polymarket.com/*'],
      js: ['content.js'],
      run_at: 'document_start',
      all_frames: false,
    },
  ],
  action: { default_title: 'Manage PolyScope storage' },
  options_ui: { page: 'options.html', open_in_tab: true },
};

// Each entry point has a private scope. Keep the page guard ahead of all
// browser API access and load constants before the modules that capture them.
function bundle(name, parts) {
  files.set(
    name,
    [
      '// Copyright (c) 2026 PolyScope contributors',
      '// SPDX-License-Identifier: ' + license,
      '(() => {',
      "'use strict';",
      ...parts,
      '})();',
      '',
    ].join('\n'),
  );
}
const scope = read('src/scope.js');
const chunks = read('extension/chunks.js');
bundle('content.js', [
  scope,
  'if (window.top !== window.self || !PolyScopePageScope.supportsHost(location)) return;',
  'const PolyScopeVersion = ' + JSON.stringify(version) + ';',
  'const PolyScopeStyles = ' + JSON.stringify(read('src/styles.css')) + ';',
  chunks,
  read('extension/client.js'),
  ...[
    'config',
    'preferences',
    'core',
    'holdings',
    'history',
    'inspector',
    'ui',
    'chart',
    'layout',
    'app',
  ].map((name) => read('src/' + name + '.js')),
  read('extension/start.js'),
]);
bundle('background.js', [
  scope,
  read('src/api.js'),
  chunks,
  read('extension/database.js'),
  read('extension/background.js'),
]);
for (const file of ['options.html', 'options.css', 'options.js', 'database.js'])
  files.set(file, read('extension/' + file));

const terms = read('LICENSE');
files.set('LICENSE', terms);
const about = read('extension/about.html');
// Each install carries its exact editable inputs, including this build script.
// The explicit input list excludes local caches, test data and dependencies.
const names = [...inputs].sort();
for (const name of names) files.set('source/' + name, read(name));
const links = names.map(
  (name) => '<li><a download href="source/' + name + '">' + name + '</a></li>',
);
const escapeText = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
files.set(
  'about.html',
  about
    .replace('{{version}}', () => escapeText(version))
    .replace('{{sources}}', () => links.join('\n'))
    .replace('{{license}}', () => escapeText(terms)),
);
for (const [directory, background] of Object.entries(targets)) {
  const dist = path.join(__dirname, directory);
  fs.rmSync(dist, { recursive: true, force: true });
  files.set('manifest.json', JSON.stringify({ ...manifest, background }, null, 2) + '\n');
  for (const [name, data] of files) {
    const file = path.join(dist, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  console.log('Built PolyScope ' + version + ' in ' + dist);
}
