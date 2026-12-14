// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Current UI preferences. Invalid fields use their defaults. */
const PolyScopePreferences = (() => {
  const key = 'polyscope.preferences';
  function validate(saved) {
    const prefs = {
      view: 'polyscope',
      interval: '3600',
      unit: 'dollars',
      both: false,
      allocation: 'proportional',
    };
    if (['original', 'polyscope'].includes(saved?.view)) prefs.view = saved.view;
    if (['300', '900', '3600', '14400', '86400'].includes(saved?.interval))
      prefs.interval = saved.interval;
    if (['dollars', 'shares'].includes(saved?.unit)) prefs.unit = saved.unit;
    prefs.both = saved?.both === true;
    if (['proportional', 'fifo', 'lifo'].includes(saved?.allocation))
      prefs.allocation = saved.allocation;
    return prefs;
  }
  return { key, validate };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopePreferences;
