// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Start on both site hosts so an in-page navigation can mount the first chart.
 * Only event routes actually scan for a chart. Keep the manifest in sync. */
const PolyScopePageScope = (() => {
  function supportsHost(location) {
    return (
      location.protocol === 'https:' &&
      ['polymarket.com', 'www.polymarket.com'].includes(location.hostname)
    );
  }
  function supportsLocation(location) {
    return supportsHost(location) && /^\/event\/[^/]+(?:\/|$)/.test(location.pathname);
  }
  return { supportsHost, supportsLocation };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopePageScope;
