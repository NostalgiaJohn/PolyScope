// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Estimate acquisition lots from market-wide trades; never invent a price. */
const PolyScopeHoldings = (() => {
  const config =
    typeof module !== 'undefined' && module.exports ? require('./config.js') : PolyScopeConfig;
  const EPS = 0.00011,
    METHODS = ['proportional', 'fifo', 'lifo'];
  const number = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
  const sum = (lots) => lots.reduce((n, l) => n + l.size, 0);
  function remove(lots, amount, method) {
    const total = sum(lots);
    if (amount > total + EPS) return false;
    amount = Math.min(amount, total);
    if (method === 'proportional') {
      const ratio = total ? (total - amount) / total : 0;
      for (const l of lots) l.size *= ratio;
    } else {
      const ordered = method === 'fifo' ? lots : [...lots].reverse();
      for (const l of ordered) {
        const take = Math.min(l.size, amount);
        l.size -= take;
        amount -= take;
        if (amount < 1e-10) break;
      }
    }
    for (let i = lots.length - 1; i >= 0; i--) if (lots[i].size < 1e-10) lots.splice(i, 1);
    return true;
  }
  /** Replay one wallet's acquisitions/disposals, then reconcile each token
   * against its current balance. Allocation is an estimate, not token tracing.
   * Any unexplained balance or invalid disposal leaves that token unpriced.
   * Rows are validated market trades in oldest-first execution order.
   */
  function reconstruct(rows, positions, tokens, method = 'proportional', selected = null) {
    if (!METHODS.includes(method)) throw new Error('Unknown holdings allocation');
    const wallet = positions[0]?.proxy_wallet.toLowerCase(),
      book = new Map(tokens.map((t) => [String(t), []])),
      invalid = new Set();
    const mark = (t) => {
      if (t && book.has(t)) invalid.add(t);
      else for (const key of book.keys()) invalid.add(key);
    };
    for (const r of rows) {
      if (r.proxy_wallet?.toLowerCase() !== wallet) continue;
      const token = String(r.token_id || ''),
        q = number(r.size),
        p = number(r.price);
      if (!Number.isFinite(q) || q < 0) {
        mark(token);
        continue;
      }
      if (!q) continue;
      if (!book.has(token)) continue;
      if (r.side === 'BUY')
        book.get(token).push({
          price: Number.isFinite(p) && p >= 0 && p <= 1 ? p : null,
          size: q,
          ...(selected ? { selected: selected(r) } : {}),
        });
      else if (r.side === 'SELL') {
        if (!remove(book.get(token), q, method)) mark(token);
      } else mark(token);
    }
    return positions.map((pos) => {
      const token = String(pos.token_id),
        balance = number(pos.current_size),
        lots = book.get(token) || [],
        computed = sum(lots);
      // A mismatch invalidates all lots for this wallet and outcome. The
      // balance alone cannot tell us which acquisition prices should survive.
      const tolerance = Math.max(EPS, Math.abs(balance) * 1e-9);
      if (
        invalid.has(token) ||
        !Number.isFinite(balance) ||
        Math.abs(computed - balance) > tolerance
      )
        return {
          token,
          total: Math.max(0, balance || 0),
          unpriced: Math.max(0, balance || 0),
          lots: [],
          reason: 'Activity does not reconcile to the current balance',
        };
      // The positions endpoint serves balances at lower precision than activity.
      const ratio = computed ? balance / computed : 0,
        priced = lots.filter((l) => l.price !== null).map((l) => ({ ...l, size: l.size * ratio }));
      return { token, total: balance, unpriced: Math.max(0, balance - sum(priced)), lots: priced };
    });
  }
  /** Price current holders from one published market snapshot. Wallet coverage
   * and balance reconciliation must both succeed before acquisition prices count.
   */
  function profile(snapshot, tokens, method) {
    const out = new Map(tokens.map((t) => [String(t), { lots: [], total: 0, unpriced: 0 }]));
    const bins = new Map(tokens.map((t) => [String(t), new Map()]));
    for (const { positions, rows, covered } of snapshot.wallets.values()) {
      const results = covered
        ? reconstruct(rows, positions, tokens, method)
        : positions.map((p) => ({
            token: String(p.token_id),
            total: Number(p.current_size),
            unpriced: Number(p.current_size),
            lots: [],
          }));
      for (const r of results) {
        const o = out.get(r.token);
        if (!o) continue;
        o.total += r.total;
        o.unpriced += r.unpriced;
        for (const l of r.lots) {
          const key = Math.round(l.price * 1e6);
          bins.get(r.token).set(key, (bins.get(r.token).get(key) || 0) + l.size);
        }
      }
    }
    for (const [token, o] of out)
      o.lots = [...bins.get(token)]
        .map(([p, size]) => ({ price: p / 1e6, size }))
        .sort((a, b) => a.price - b.price);
    return out;
  }
  // A key is a comparison tuple, not a unique fill ID. Count multiplicity before
  // tagging a lot; indistinguishable maker/taker matches must not be guessed.
  function tradeKey(r) {
    const wallet = r.wallet || r.proxy_wallet,
      tx = r.transaction || r.transaction_hash;
    if (!wallet || !tx || r.side !== 'BUY') return null;
    return [
      wallet.toLowerCase(),
      r.token || r.token_id,
      r.time ?? r.timestamp,
      Number(r.price),
      Number(r.size),
      tx.toLowerCase(),
    ].join('|');
  }
  /** Estimate how much of the inspector's selected BUY fills remains held.
   * Require matching multiplicity in the wallet's history; ambiguous maker/
   * taker matches and unreconciled balances produce no orange attribution.
   */
  function remaining(snapshot, tokens, method, fills, token) {
    const requested = new Map(),
      byWallet = new Map(),
      bins = new Map();
    let omitted = 0;
    for (const f of fills) {
      if (f.side !== 'BUY' || String(f.token) !== token) continue;
      const key = tradeKey(f);
      if (!key) {
        omitted++;
        continue;
      }
      requested.set(key, (requested.get(key) || 0) + 1);
      const w = f.wallet.toLowerCase();
      if (!byWallet.has(w)) byWallet.set(w, new Set());
      byWallet.get(w).add(key);
    }
    for (const [w, keys] of byWallet) {
      const holder = snapshot.wallets.get(w),
        pos = holder?.positions.find((p) => String(p.token_id) === token);
      if (!pos) continue; // A complete current snapshot contains no remaining shares.
      if (!holder.covered) {
        omitted += keys.size;
        continue;
      }
      const counts = new Map();
      for (const r of holder.rows) {
        const k = tradeKey(r);
        if (keys.has(k)) counts.set(k, (counts.get(k) || 0) + 1);
      }
      const matched = new Set();
      for (const k of keys) {
        if (counts.get(k) === requested.get(k)) matched.add(k);
        else omitted++;
      }
      const result = reconstruct(holder.rows, holder.positions, tokens, method, (r) =>
        matched.has(tradeKey(r)),
      ).find((p) => p.token === token);
      if (!result || result.unpriced > EPS) {
        omitted += matched.size;
        continue;
      }
      for (const l of result.lots) {
        if (!l.selected) continue;
        const p = Math.round(l.price * 1e6);
        bins.set(p, (bins.get(p) || 0) + l.size);
      }
    }
    return {
      lots: [...bins]
        .filter(([, size]) => size >= 1e-6)
        .map(([p, size]) => ({ price: p / 1e6, size })),
      omitted,
      status: omitted ? 'partial' : 'ready',
    };
  }
  function validPosition(p, condition, tokens) {
    return (
      p &&
      p.condition_id?.toLowerCase() === condition.toLowerCase() &&
      /^0x[0-9a-f]{40}$/i.test(p.proxy_wallet || '') &&
      tokens.includes(String(p.token_id)) &&
      Number.isFinite(number(p.current_size)) &&
      number(p.current_size) > 0
    );
  }
  // Store only public fields needed for accounting, not account profiles.
  function trade(r, condition, tokens) {
    const q = number(r?.size),
      p = number(r?.price),
      time = number(r?.timestamp);
    if (
      r?.condition_id?.toLowerCase() !== condition.toLowerCase() ||
      !/^0x[0-9a-f]{40}$/i.test(r.proxy_wallet || '') ||
      !tokens.includes(String(r.token_id)) ||
      !['BUY', 'SELL'].includes(r.side) ||
      !Number.isFinite(q) ||
      q <= 0 ||
      !Number.isFinite(p) ||
      p < 0 ||
      p > 1 ||
      !Number.isFinite(time) ||
      time <= 0
    )
      throw new Error('Invalid market trade');
    return {
      proxy_wallet: r.proxy_wallet.toLowerCase(),
      token_id: String(r.token_id),
      side: r.side,
      size: q,
      price: p,
      timestamp: time,
      transaction_hash:
        typeof r.transaction_hash === 'string' ? r.transaction_hash.toLowerCase() : null,
    };
  }
  /** Build one self-contained holdings snapshot from a validated pair. The
   * input history is newest first; each holder's replay is oldest first. No
   * wallet record is loaded separately or paired with different positions.
   */
  function createSnapshot(positions, history) {
    const wallets = new Map();
    for (const p of positions) {
      const wallet = p.proxy_wallet.toLowerCase();
      if (!wallets.has(wallet)) wallets.set(wallet, { positions: [], rows: [], covered: true });
      const holder = wallets.get(wallet);
      holder.positions.push(p);
      // History coverage applies to the whole wallet in this market.
      // Subsequent balance checks run independently for each outcome.
      if (p.first_entry_at && Number(p.first_entry_at) < history.from) holder.covered = false;
    }
    for (let i = history.rows.length - 1; i >= 0; i--) {
      const row = history.rows[i];
      wallets.get(row.proxy_wallet.toLowerCase())?.rows.push(row);
    }
    return { positions, rows: history.rows, wallets };
  }
  /** Own the maker+taker feed and the last published positions/profile pair.
   * historyData may advance when positions fail; snapshot retains the last
   * successfully published positions/history pair.
   * complete stays true after a later refresh failure; error exposes staleness.
   * loading is the initial spinner state, while busy guards every refresh.
   * savedRows is the committed array identity; a different array is dirty.
   */
  class Loader {
    constructor(condition, tokens, request, onChange, cache) {
      this.condition = condition;
      this.tokens = tokens.map(String);
      this.request = request;
      this.onChange = onChange;
      this.snapshot = createSnapshot([], { rows: [], from: 0 });
      this.cache = cache;
      this.busy = false;
      this.loading = false;
      this.complete = false;
      this.alive = true;
      this.nextRequest = 0;
      this.profiles = new Map();
      this.revision = 0;
    }
    emit() {
      const stamp = [this.loading, this.complete, this.error || '', this.revision].join('|');
      if (this.alive && stamp !== this.emitted) {
        this.emitted = stamp;
        this.onChange(this);
      }
    }
    async page(path, params, signal) {
      const delay = Math.max(0, this.nextRequest - Date.now());
      this.nextRequest =
        Math.max(Date.now(), this.nextRequest) + config.HOLDINGS_REQUEST_SPACING_MS;
      if (delay)
        await new Promise((resolve, reject) => {
          const abort = () => {
            clearTimeout(timer);
            reject(new DOMException('Cancelled', 'AbortError'));
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
          }, delay);
          signal.addEventListener('abort', abort, { once: true });
        });
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const url = new URL('https://data-api.polymarket.com' + path);
      url.search = new URLSearchParams(params);
      return this.request(url.href, signal);
    }
    /** Read a cursor chain in API order, without guessing execution IDs.
     * A supplied state retains validated pages/cursor across retries. History
     * uses one; positions start fresh because they are a changing snapshot.
     * stopBefore must be crossed strictly to include every equal-second row.
     */
    async walk(
      path,
      params,
      signal,
      maxPages = config.HOLDINGS_PAGE_CAP,
      stopBefore = 0,
      state = { rows: [], seen: new Set(), cursor: null, pages: 0 },
    ) {
      const { rows, seen } = state;
      if (state.done) return rows;
      for (; state.pages < maxPages; ) {
        const b = await this.page(
            path,
            { ...params, ...(state.cursor ? { cursor: state.cursor } : {}) },
            signal,
          ),
          next = b.pagination?.next_cursor;
        if (!Array.isArray(b.data) || typeof b.pagination?.has_more !== 'boolean')
          throw new Error('Invalid holdings response');
        const batch =
          path === '/v2/trades' ? b.data.map((r) => trade(r, this.condition, this.tokens)) : b.data;
        if (
          path === '/v2/trades' &&
          batch.some((r, i) => r.timestamp > (i ? batch[i - 1] : rows.at(-1))?.timestamp)
        )
          throw new Error('Unordered market history');
        if (b.pagination.has_more && (!next || seen.has(next) || !b.data.length))
          throw new Error('Holdings pagination stopped advancing');
        rows.push(...batch);
        state.pages++;
        state.cursor = next || null;
        if (next) seen.add(next);
        state.done =
          !b.pagination.has_more || Boolean(stopBefore && batch.at(-1)?.timestamp < stopBefore);
        if (state.done) return rows;
      }
      throw new Error('Holdings history exceeded the page limit');
    }
    async balances(signal) {
      const raw = await this.walk(
        '/v2/positions',
        {
          condition: this.condition,
          status: 'OPEN',
          limit: String(config.PAGE_SIZE),
          filter_type: 'TOKENS',
          filter_amount: '0.000001',
        },
        signal,
      );
      if (raw.some((p) => !validPosition(p, this.condition, this.tokens)))
        throw new Error('Invalid holdings balance');
      const unique = new Set();
      return raw.map((p) => {
        const key = p.proxy_wallet.toLowerCase() + ':' + p.token_id;
        if (unique.has(key)) throw new Error('Holdings changed during pagination');
        unique.add(key);
        return {
          proxy_wallet: p.proxy_wallet.toLowerCase(),
          token_id: String(p.token_id),
          current_size: Number(p.current_size),
          first_entry_at: p.first_entry_at,
          last_event_at: p.last_event_at,
        };
      });
    }
    /** Fill the market-history cache or replace its complete recent overlap.
     * checkedAt is captured before the walk, so requests that take time leave
     * a conservative watermark for the next refresh. from is the API window
     * floor, not a claim that every holder's lifetime history is available.
     */
    async history(signal) {
      const old = this.historyData,
        now = Math.floor(Date.now() / 1000),
        start = old ? Math.max(old.from, old.checkedAt - config.OVERLAP_SECONDS) : 0;
      // Keep the cursor and validated pages when a later request fails or the UI
      // detaches. A retry resumes the same walk, including same-second ordering.
      if (!this.historyWalk)
        this.historyWalk = { rows: [], seen: new Set(), cursor: null, pages: 0, start, now, old };
      const walk = this.historyWalk;
      let n = 0;
      while (n < (old?.rows.length || 0) && old.rows[n].timestamp >= walk.start) n++;
      const limit = old
        ? Math.min(
            config.PAGE_SIZE,
            Math.max(
              config.MIN_OVERLAP_PAGE_SIZE,
              Math.ceil(((n + 1) * config.OVERLAP_PAGE_HEADROOM) / config.MIN_OVERLAP_PAGE_SIZE) *
                config.MIN_OVERLAP_PAGE_SIZE,
            ),
          )
        : config.PAGE_SIZE;
      const fresh = await this.walk(
        '/v2/trades',
        {
          condition: this.condition,
          limit: String(limit),
          taker_only: 'false',
          filter_type: 'TOKENS',
          filter_amount: '0.000001',
        },
        signal,
        config.HOLDINGS_PAGE_CAP,
        walk.start,
        walk,
      );
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const recent = fresh.filter((r) => r.timestamp >= walk.start),
        prior = old?.rows.slice(0, n);
      const fields = [
        'proxy_wallet',
        'token_id',
        'side',
        'size',
        'price',
        'timestamp',
        'transaction_hash',
      ];
      const changed =
        !prior ||
        recent.length !== prior.length ||
        recent.some((r, i) => fields.some((k) => r[k] !== prior[i][k]));
      const rows = !changed ? old.rows : old ? [...recent, ...old.rows.slice(n)] : fresh;
      const history = {
        rows,
        from: old?.from || walk.now - config.HISTORY_WINDOW_SECONDS,
        checkedAt: walk.now,
      };
      this.historyData = history;
      this.historyWalk = null;
      // A balance error must not discard a successfully completed history.
      if (
        rows !== this.savedRows &&
        (!this.savedRows || Date.now() - (this.savedAt || 0) >= config.CACHE_CHECKPOINT_MS)
      ) {
        const saved = await this.cache.put(this.condition, history);
        if (saved === true) {
          this.savedRows = rows;
          this.savedAt = Date.now();
        }
      } else if (
        rows === this.savedRows &&
        Date.now() - (this.savedAt || 0) > config.CACHE_CHECKPOINT_MS
      ) {
        if ((await this.cache.touch(this.condition, history.checkedAt)) === true)
          this.savedAt = Date.now();
        else this.savedRows = undefined;
      }
      return history;
    }
    /** Fetch positions and history independently; publish after both succeed.
     * allSettled lets history finish/cache even when positions fail early.
     * This is a complete validated pair, not an atomic on-chain snapshot:
     * balance reconciliation is still required before displaying priced lots.
     */
    async refresh() {
      if (this.busy || !this.alive || Date.now() < (this.retryAt || 0)) return;
      this.busy = true;
      this.controller = new AbortController();
      const signal = this.controller.signal;
      this.loading = !this.complete;
      this.emit();
      try {
        if (!this.cacheRead) {
          this.cacheRead = true;
          const cached = await this.cache.get(this.condition);
          if (
            Array.isArray(cached?.rows) &&
            Number.isFinite(cached.checkedAt) &&
            Number.isFinite(cached.from) &&
            cached.from < cached.checkedAt &&
            cached.checkedAt <= Date.now() / 1000 + config.CACHE_CLOCK_TOLERANCE_SECONDS
          ) {
            // Validate cached records too; a bad cache simply triggers a new walk.
            try {
              this.historyData = {
                ...cached,
                rows: cached.rows.map((r) =>
                  trade({ ...r, condition_id: this.condition }, this.condition, this.tokens),
                ),
              };
              if (
                this.historyData.rows.some(
                  (r, i) =>
                    r.timestamp > Date.now() / 1000 + config.CACHE_CLOCK_TOLERANCE_SECONDS ||
                    (i && r.timestamp > this.historyData.rows[i - 1].timestamp),
                )
              )
                throw new Error('Unordered cache');
              this.savedRows = this.historyData.rows;
              this.savedAt = Date.now();
            } catch {
              this.historyData = null;
            }
          }
        }
        if (signal.aborted) return;
        const results = await Promise.allSettled([this.balances(signal), this.history(signal)]);
        const failure = results.find((r) => r.status === 'rejected');
        if (failure) throw failure.reason;
        const [positions, history] = results.map((r) => r.value);
        if (signal.aborted || !this.alive) return;
        // Commit a complete pair only. Failed or cancelled walks retain the prior snapshot.
        const changed =
          JSON.stringify(positions) !== JSON.stringify(this.snapshot.positions) ||
          history.rows !== this.snapshot.rows;
        if (changed || !this.complete) {
          const next = createSnapshot(positions, history);
          this.snapshot = next;
          this.profiles.clear();
          this.revision++;
        }
        this.complete = true;
        this.error = '';
        this.retryAt = 0;
      } catch (e) {
        if (!signal.aborted) {
          this.error = e.message;
          this.retryAt = Date.now() + config.HOLDINGS_RETRY_MS;
        }
      } finally {
        this.busy = false;
        this.loading = false;
        this.emit();
      }
    }
    get(method) {
      if (!this.profiles.has(method))
        this.profiles.set(method, profile(this.snapshot, this.tokens, method));
      return this.profiles.get(method);
    }
    remaining(fills, token, method) {
      return this.complete
        ? remaining(this.snapshot, this.tokens, method, fills, String(token))
        : { lots: [], status: 'loading', omitted: 0 };
    }
    pause() {
      this.controller?.abort();
    }
    destroy() {
      this.alive = false;
      this.pause();
    }
  }
  return { remove, reconstruct, createSnapshot, profile, remaining, tradeKey, Loader, METHODS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeHoldings;
