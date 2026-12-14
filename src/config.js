// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* PolyScope loading, cache and UI timing policy. */
const PolyScopeConfig = Object.freeze({
  // Public API ceiling. A smaller overlap page is only an estimate; cursors
  // must still be followed until the entire overlap has been read.
  PAGE_SIZE: 1000,
  MIN_OVERLAP_PAGE_SIZE: 100,
  OVERLAP_PAGE_HEADROOM: 1.5,
  HISTORY_CHUNK_PAGES: 20,
  HOLDINGS_PAGE_CAP: 100,
  HISTORY_WINDOW_SECONDS: 3 * 365 * 86400,

  // Five minutes is a conservative late-indexing buffer, not an API guarantee.
  // Changing it changes the window in which delayed fills can be recovered.
  OVERLAP_SECONDS: 300,

  // Keep live memory current; batch large disk writes. A dirty cache must keep
  // its old checkedAt until the corresponding rows are committed with it.
  CACHE_CHECKPOINT_MS: 60000,
  CACHE_CLOCK_TOLERANCE_SECONDS: 60,

  LIVE_INTERVAL_MS: 1000,
  CHART_RETRY_MS: 5000,
  HOLDINGS_RETRY_MS: 10000,
  // Space starts of concurrent Holdings requests; this is not a server limit
  // or an extra delay added after every response.
  HOLDINGS_REQUEST_SPACING_MS: 110,
  HOLDINGS_RENDER_DELAY_MS: 100,

  // Let a replacement native chart reattach before cancelling its old loader.
  // Retain a few idle markets for navigation; none of them poll without a panel.
  REMOUNT_GRACE_MS: 1500,
  MAX_IDLE_MARKETS: 3,
});
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeConfig;
