// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Validate, paginate and aggregate public fills in their original feed order. */
const PolyScopeCore = (() => {
  const config =
    typeof module !== 'undefined' && module.exports ? require('./config.js') : PolyScopeConfig;
  const API = 'https://data-api.polymarket.com/v2/trades';
  /** Convert one public taker row to the chart's internal shape.
   * Prices are fractions of $1; size is shares; time is Unix seconds.
   * ordinal preserves the API's newest-first sequence within one second.
   * Missing wallet/side identity is allowed for charting, never inferred.
   */
  function normalize(raw, condition, ordinal) {
    if (
      !raw ||
      [raw.size, raw.price, raw.timestamp].some((v) => v === null || v === undefined || v === '')
    )
      return null;
    const size = Number(raw.size),
      price = Number(raw.price),
      time = Number(raw.timestamp);
    const token = raw.token_id;
    if (
      String(raw.condition_id).toLowerCase() !== condition.toLowerCase() ||
      typeof token !== 'string'
    )
      return null;
    if (
      ![size, price, time].every(Number.isFinite) ||
      size <= 0 ||
      price < 0 ||
      price > 1 ||
      time <= 0
    )
      return null;
    return {
      time,
      price,
      size,
      token,
      ordinal,
      side: ['BUY', 'SELL'].includes(raw.side) ? raw.side : null,
      wallet: /^0x[0-9a-f]{40}$/i.test(raw.proxy_wallet || '')
        ? raw.proxy_wallet.toLowerCase()
        : null,
      transaction:
        typeof raw.transaction_hash === 'string' ? raw.transaction_hash.toLowerCase() : null,
    };
  }
  /** A resumable newest-first walk. start/end are inclusive Unix seconds.
   * done: the requested start has been crossed, or the API is exhausted.
   * exhausted: the API explicitly returned has_more=false, within its window.
   * A done, non-exhausted session still has a cursor for an older horizon.
   * rawCount includes rejected/out-of-window rows so ordinals remain ordered.
   */
  function createSession(condition, start, end) {
    return {
      condition,
      start,
      end,
      rows: [],
      rawCount: 0,
      rejected: 0,
      cursor: null,
      seen: new Set(),
      done: false,
      exhausted: false,
      oldest: Infinity,
      pages: 0,
    };
  }
  /** Append only validated pages, advancing the cursor after each page.
   * maxPages bounds this call, not the total history. Exceptions leave prior
   * pages available for retry. retainHistory also keeps older boundary rows
   * so a later horizon extension can continue without losing that page's tail.
   */
  async function loadChunk(
    s,
    request,
    { maxPages = config.HISTORY_CHUNK_PAGES, signal, onProgress = () => {} } = {},
  ) {
    for (let page = 0; page < maxPages && !s.done; page++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const url = new URL(API);
      // Repeat filters on EVERY page: trade-feed cursors do not bind filters.
      url.search = new URLSearchParams({
        condition: s.condition,
        limit: String(s.limit || config.PAGE_SIZE),
        taker_only: 'true',
        filter_type: 'TOKENS',
        filter_amount: '0.000001',
        ...(s.cursor ? { cursor: s.cursor } : {}),
      });
      const body = await request(url.href, signal);
      if (!Array.isArray(body?.data) || typeof body?.pagination?.has_more !== 'boolean')
        throw new Error('Unexpected trade API response. No volume was estimated.');
      const next = body.pagination.next_cursor;
      if (
        body.pagination.has_more &&
        (!next || next === s.cursor || s.seen.has(next) || body.data.length === 0)
      )
        throw new Error('Trade pagination stopped advancing. The loaded history is incomplete.');
      const batch = [],
        baseOrdinal = s.rawCount;
      let oldest = Infinity,
        rejected = 0;
      body.data.forEach((r, i) => {
        const t = normalize(r, s.condition, baseOrdinal + i);
        if (!t) {
          rejected++;
          return;
        }
        oldest = Math.min(oldest, t.time);
        if ((s.retainHistory || t.time >= s.start) && t.time <= s.end) batch.push(t);
      });
      if (batch.some((t, i) => t.time > (i ? batch[i - 1] : s.rows.at(-1))?.time))
        throw new Error('Unordered trade history; previous data retained.');
      // Cursor pages are stable and serve each taker fill once. Do NOT deduplicate
      // by transaction hash: one transaction can contain several legitimate fills.
      s.rows.push(...batch);
      s.rawCount += body.data.length;
      s.rejected += rejected;
      s.pages++;
      s.oldest = Math.min(s.oldest, oldest);
      s.cursor = next || null;
      if (next) s.seen.add(next);
      s.exhausted = !body.pagination.has_more;
      s.done = s.exhausted || oldest < s.start;
      onProgress(s);
    }
    return s;
  }
  /** Build OHLC from the selected token; optionally sum volume across tokens.
   * Requires the validated newest-first feed, preserving API order within a second.
   * completeFrom marks the earliest covered time; edge candles stay partial.
   */
  function aggregate(rows, { token, interval, start, end, both = true, completeFrom = start }) {
    if (!(interval > 0)) throw new Error('Invalid candle interval');
    const buckets = new Map();
    // API is newest-first, including sequence order within the same second.
    for (let i = rows.length - 1; i >= 0; i--) {
      const t = rows[i];
      if (t.time < start || t.time > end) continue;
      const selected = t.token === token;
      if (!selected && !both) continue;
      const time = Math.floor(t.time / interval) * interval;
      let b = buckets.get(time);
      if (!b) {
        b = {
          time,
          open: null,
          high: null,
          low: null,
          close: null,
          shares: 0,
          dollars: 0,
          fills: 0,
          partial: time < completeFrom || time + interval > end,
        };
        buckets.set(time, b);
      }
      if (selected) {
        if (b.open === null) b.open = b.high = b.low = t.price;
        b.high = Math.max(b.high, t.price);
        b.low = Math.min(b.low, t.price);
        b.close = t.price;
      }
      b.shares += t.size;
      b.dollars += t.size * t.price;
      b.fills++;
    }
    // No fabricated candles or volumes for intervals without selected-outcome fills.
    return [...buckets.values()].sort((a, b) => a.time - b.time);
  }
  function parseList(value) {
    if (Array.isArray(value)) return value;
    try {
      const p = JSON.parse(value);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  // Replace a fully fetched overlapping time window, preserving every fill even
  // when several executions share a timestamp, transaction, price and size.
  function replaceWindow(session, fresh) {
    if (!fresh.done || fresh.rejected || fresh.condition !== session.condition)
      throw new Error('Recent trades are incomplete; previous data retained.');
    let first = 0,
      last = 0;
    while (first < session.rows.length && session.rows[first].time > fresh.end) first++;
    last = first;
    while (last < session.rows.length && session.rows[last].time >= fresh.start) last++;
    const old = session.rows.slice(first, last);
    session.changed = !sameRows(old, fresh.rows);
    if (session.changed)
      session.rows = [...session.rows.slice(0, first), ...fresh.rows, ...session.rows.slice(last)]
        .sort((a, b) => b.time - a.time || a.ordinal - b.ordinal)
        .map((t, ordinal) => ({ ...t, ordinal }));
    session.end = fresh.end;
    return session;
  }
  function sameRows(a, b) {
    return (
      a.length === b.length &&
      a.every((t, i) => {
        const u = b[i];
        return (
          t.time === u.time &&
          t.price === u.price &&
          t.size === u.size &&
          t.token === u.token &&
          t.side === u.side &&
          t.wallet === u.wallet &&
          t.transaction === u.transaction
        );
      })
    );
  }
  // Size the next overlap request from observed density. Always follow cursors
  // until coverage is complete; this estimate never decides completeness.
  function pageLimit(rows, start, timeKey = 'time') {
    let n = 0;
    while (n < rows.length && rows[n][timeKey] >= start) n++;
    return Math.min(
      config.PAGE_SIZE,
      Math.max(
        config.MIN_OVERLAP_PAGE_SIZE,
        Math.ceil(((n + 1) * config.OVERLAP_PAGE_HEADROOM) / config.MIN_OVERLAP_PAGE_SIZE) *
          config.MIN_OVERLAP_PAGE_SIZE,
      ),
    );
  }
  return {
    normalize,
    createSession,
    loadChunk,
    aggregate,
    parseList,
    replaceWindow,
    sameRows,
    pageLimit,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeCore;
