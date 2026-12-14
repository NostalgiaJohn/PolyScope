// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const ext = globalThis.browser ?? globalThis.chrome;

function openSettings() {
  return ext.runtime.openOptionsPage
    ? ext.runtime.openOptionsPage()
    : ext.tabs.create({ url: ext.runtime.getURL('options.html') });
}
ext.action?.onClicked.addListener(openSettings);

// Rebuild the request from allowed fields. Ignore arbitrary query keys from
// the page so the background cannot be used as a general network proxy.
function publicURL({ origin, pathname, params }) {
  if (
    origin === 'https://gamma-api.polymarket.com' &&
    /^\/events\/slug\/[a-z0-9_%.-]+$/i.test(pathname)
  ) {
    const slug = decodeURIComponent(pathname.slice('/events/slug/'.length));
    if (!slug || /[/\\?#]/.test(slug) || slug === '.' || slug === '..')
      throw Error('Invalid event');
    return origin + '/events/slug/' + encodeURIComponent(slug);
  }
  if (
    origin !== 'https://data-api.polymarket.com' ||
    !['/v2/trades', '/v2/positions'].includes(pathname) ||
    !/^0x[a-f0-9]{64}$/i.test(params.condition) ||
    !/^\d{1,4}$/.test(params.limit) ||
    Number(params.limit) < 1 ||
    Number(params.limit) > 1000
  )
    throw Error('Invalid market request');
  const query = new URLSearchParams({
    condition: params.condition,
    limit: params.limit,
    filter_type: 'TOKENS',
    filter_amount: '0.000001',
  });
  if (pathname === '/v2/trades') {
    if (!['true', 'false'].includes(params.taker_only)) throw Error('Invalid feed');
    query.set('taker_only', params.taker_only);
  } else query.set('status', 'OPEN');
  if (params.cursor) query.set('cursor', params.cursor);
  return origin + pathname + '?' + query;
}

ext.runtime.onConnect.addListener((port) => {
  // Accept only our own content script on a top-level Polymarket page.
  const sender = port.sender;
  if (
    port.name !== 'polyscope' ||
    sender?.id !== ext.runtime.id ||
    !sender.url ||
    (sender.frameId != null && sender.frameId !== 0) ||
    !PolyScopePageScope.supportsHost(new URL(sender.url))
  ) {
    port.disconnect();
    return;
  }
  const controller = new AbortController();
  const parts = [];
  let started = false;
  port.onDisconnect.addListener(() => controller.abort());
  port.onMessage.addListener(async (message) => {
    // String fragments precede the one operation descriptor on this port.
    // Mark it started before awaiting I/O so it cannot execute twice.
    if (started) return;
    if (typeof message === 'string') {
      parts.push(message);
      return;
    }
    started = true;
    try {
      let result;
      if (message.op === 'options') {
        await openSettings();
        result = {};
      } else if (message.op === 'read') {
        result = { data: await PolyScopeAPI.request(publicURL(message), controller.signal) };
      } else {
        result = await EventStorage.access(message, parts.join(''));
      }
      if (controller.signal.aborted) return;
      if (result.json) sendHistory(port, result.json);
      delete result.json;
      port.postMessage(result);
    } catch (error) {
      if (!controller.signal.aborted) port.postMessage({ error: error.message });
    }
  });
});
