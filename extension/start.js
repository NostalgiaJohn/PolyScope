// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Read extension-local settings once before mounting. Rendering the default
// view first would briefly replace a user-selected Original chart.
(async () => {
  const { key, validate } = PolyScopePreferences;
  const storage = extensionAPI.storage.local;
  const saved = await storage.get(key).catch(() => ({}));
  startPolyScope(
    validate(saved[key]),
    (prefs) => storage.set({ [key]: prefs }).catch(() => {}),
    () =>
      exchange({ op: 'options' }).catch(() =>
        console.warn('PolyScope could not open settings. Use the extension toolbar button.'),
      ),
  );
})();
