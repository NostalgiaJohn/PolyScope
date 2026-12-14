// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Build with Node alone. All input paths are relative to this file, even when
// the command is run from another directory or from the bundled source tree.
const fs = require('node:fs');
const path = require('node:path');
const { version, description, license } = require('./package.json');
const dist = path.join(__dirname, 'dist');
const inputs = new Set(['build.cjs', 'package.json']);
function read(name) {
  inputs.add(name);
  return fs.readFileSync(path.join(__dirname, name), 'utf8');
}
function write(name, data) {
  const file = path.join(dist, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

// This directory is generated. Do not package leftovers from earlier builds.
fs.rmSync(dist, { recursive: true, force: true });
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
  background: { service_worker: 'background.js', scripts: ['background.js'] },
  action: { default_title: 'Manage PolyScope storage' },
  options_ui: { page: 'options.html', open_in_tab: true },
};
write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

// Each entry point has a private scope. Keep the page guard ahead of all
// browser API access and load constants before the modules that capture them.
function bundle(name, parts) {
  write(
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
  write(file, read('extension/' + file));

const terms = read('LICENSE');
write('LICENSE', terms);
const about = read('extension/about.html');
// Each install carries its exact editable inputs, including this build script.
// The explicit input list excludes local caches, test data and dependencies.
const names = [...inputs].sort();
for (const name of names) write('source/' + name, read(name));
const links = names.map(
  (name) => '<li><a download href="source/' + name + '">' + name + '</a></li>',
);
const escapeText = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
write(
  'about.html',
  about
    .replace('{{version}}', () => escapeText(version))
    .replace('{{sources}}', () => links.join('\n'))
    .replace('{{license}}', () => escapeText(terms)),
);
console.log('Built PolyScope ' + version + ' in ' + dist);
