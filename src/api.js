// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Public GET transport for the extension background. */
const PolyScopeAPI = (() => {
  const allowed = new Set(['gamma-api.polymarket.com', 'data-api.polymarket.com']);
  const wait = (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Cancelled', 'AbortError'));
        return;
      }
      const abort = () => {
        clearTimeout(timer);
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, { once: true });
    });
  // The background validates the route and filters before calling us.
  // Retry the same cursor URL. Only a loader may advance pagination.
  async function request(url, signal, attempt = 0) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (new URL(url).protocol !== 'https:' || !allowed.has(new URL(url).hostname))
      throw new Error('Unexpected data host');
    let status, text, retryAfter;
    try {
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal });
      status = response.status;
      text = await response.text();
      retryAfter = response.headers.get('Retry-After');
    } catch (e) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (attempt < 3) {
        await wait(2 ** (attempt + 1) * 1000, signal);
        return request(url, signal, attempt + 1);
      }
      throw new Error('Connection interrupted. Retrying automatically.');
    }
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if ([0, 429, 500, 502, 503, 504].includes(status) && attempt < 3) {
      const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : 2 ** (attempt + 1);
      await wait(Math.min(30, seconds) * 1000, signal);
      return request(url, signal, attempt + 1);
    }
    if (status === 451)
      throw new Error(
        'Polymarket’s trade API is unavailable from this connection (HTTP 451). No estimated data is shown.',
      );
    if (status < 200 || status >= 300)
      throw new Error(`Polymarket data request failed (HTTP ${status}).`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Polymarket returned an unreadable data response.');
    }
  }
  return { request };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeAPI;
