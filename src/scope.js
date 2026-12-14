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
  // Polymarket prefixes localized events with a language tag. The browser's
  // own language can differ from the language of the chart controls.
  function eventRoute(location, lang = '') {
    if (!supportsHost(location)) return null;
    const match = /^\/(?:([a-z]{2,3}(?:-[a-z0-9]+)*)\/)?event\/([^/]+)(?:\/([^/]+))?/i.exec(
      location.pathname,
    );
    if (!match) return null;
    const [, locale, slug, marketSlug] = match;
    const translated = (tag) => Boolean(tag) && !/^en(?:-|$)/i.test(tag);
    const url = new URL(location.href);
    if (locale) url.pathname = url.pathname.slice(locale.length + 1);
    return {
      slug,
      marketSlug: url.searchParams.get('marketSlug') || marketSlug,
      needsEnglish: translated(locale) || translated(lang),
      englishURL: locale ? url.href : null,
    };
  }
  return { supportsHost, eventRoute };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopePageScope;
