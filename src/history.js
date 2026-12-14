// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Market-scoped loading outlives DOM panels. Taker and maker feeds stay distinct. */
const PolyScopeMarketData = (() => {
  const config =
    typeof module !== 'undefined' && module.exports ? require('./config.js') : PolyScopeConfig;
  const core =
    typeof module !== 'undefined' && module.exports ? require('./core.js') : PolyScopeCore;
  const holdings =
    typeof module !== 'undefined' && module.exports ? require('./holdings.js') : PolyScopeHoldings;
  const Cache =
    typeof module !== 'undefined' && module.exports
      ? require('../extension/client.js').PolyScopeCache
      : PolyScopeCache;
  /** Own the taker feed independently of any mounted chart panel.
   * session holds the widest downloaded range; view() supplies display bounds.
   * pending/busy serialize consumers onto one walk. wantedStart only widens.
   * verified means a live load/overlap has succeeded in this loader's lifetime;
   * cache restore alone cannot set it. Later errors still indicate staleness.
   * revision changes when rows/coverage change; savedRevision tracks disk.
   */
  class ChartHistory {
    constructor(condition, request, onChange, cache) {
      this.condition = condition;
      this.request = request;
      this.onChange = onChange;
      this.cache = cache;
      this.revision = 0;
      this.verified = false;
    }
    emit() {
      this.onChange(this);
    }
    // Validate persisted rows and coverage before reuse. A bad cache is a miss.
    // Restoring checkedAt only extends the time bound: unchanged-row metadata
    // checkpoints guarantee no omitted data between the old and new bounds.
    async restore() {
      if (!this.cacheRead)
        this.cacheRead = (async () => {
          const value = await this.cache.get(this.condition);
          if (value?.condition !== this.condition || !Array.isArray(value.rows)) return;
          try {
            if (
              !Number.isFinite(value.start) ||
              !Number.isFinite(value.end) ||
              value.start > value.end ||
              value.end > Date.now() / 1000 + config.CACHE_CLOCK_TOLERANCE_SECONDS ||
              !Number.isFinite(value.checkedAt) ||
              value.checkedAt < value.end ||
              value.checkedAt > Date.now() / 1000 + config.CACHE_CLOCK_TOLERANCE_SECONDS
            )
              throw Error('Invalid cache bounds');
            const rows = value.rows.map((r, i) => {
              const t = core.normalize(
                {
                  size: r.size,
                  price: r.price,
                  timestamp: r.time,
                  token_id: r.token,
                  condition_id: this.condition,
                  side: r.side,
                  proxy_wallet: r.wallet,
                  transaction_hash: r.transaction,
                },
                this.condition,
                i,
              );
              if (!t || t.time > value.end || (i && t.time > value.rows[i - 1].time))
                throw Error('Invalid cached trade');
              return t;
            });
            if (
              typeof value.exhausted !== 'boolean' ||
              (!value.exhausted && typeof value.cursor !== 'string')
            )
              throw Error('Invalid cache cursor');
            this.session = {
              ...core.createSession(this.condition, value.start, value.checkedAt),
              rows,
              rawCount: rows.length,
              cursor: value.cursor,
              exhausted: value.exhausted,
              oldest: rows.at(-1)?.time ?? Infinity,
              pages: value.pages || 0,
              retainHistory: true,
            };
            this.session.done = this.session.exhausted || this.session.oldest < this.session.start;
            this.revision++;
            this.savedRevision = this.revision;
            this.savedAt = Date.now();
            this.emit();
          } catch {
            this.session = null;
          }
        })();
      await this.cacheRead;
    }
    /** Return display bounds over the shared rows without trimming history.
     * Coverage (done) is relative to this view. verified is a separate freshness
     * condition; the panel needs both before marking the chart complete.
     */
    view(start, end) {
      if (!this.session) return null;
      const s = this.session;
      return {
        ...s,
        start,
        end: Math.min(end, s.end),
        done: s.exhausted || s.oldest < start,
        verified: this.verified,
      };
    }
    /** Commit the rows together with the time through which they were checked.
     * Initial loads/extensions may force a checkpoint. Routine changes batch
     * for one minute; dirty rows must never receive a timestamp-only checkpoint.
     */
    async save(force = false) {
      const s = this.session;
      if (!s || s.rejected) return;
      if (this.savedRevision !== this.revision) {
        if (
          !force &&
          this.savedRevision !== undefined &&
          Date.now() - (this.savedAt || 0) < config.CACHE_CHECKPOINT_MS
        )
          return;
        const saved = await this.cache.put(this.condition, {
          condition: s.condition,
          start: s.start,
          end: s.end,
          checkedAt: s.end,
          rows: s.rows,
          cursor: s.cursor,
          exhausted: s.exhausted,
          pages: s.pages,
        });
        if (saved === true) {
          this.savedRevision = this.revision;
          this.savedAt = Date.now();
        }
      } else if (Date.now() - (this.savedAt || 0) > config.CACHE_CHECKPOINT_MS) {
        if ((await this.cache.touch(this.condition, s.end)) === true) this.savedAt = Date.now();
        else this.savedRevision = undefined;
      }
    }
    /** Replace a fully fetched overlap; preserve indistinguishable duplicates.
     * The adaptive page size controls payload size only. Coverage, rather than
     * a predicted count or a full page, decides when the walk can stop.
     */
    async recent(end, signal) {
      const s = this.session,
        start = s.end - config.OVERLAP_SECONDS;
      // When the overlap reaches the loaded frontier, replace that entire
      // short history, including its cursor, to avoid a duplicated boundary.
      const replacesFrontier = start <= s.oldest && !s.exhausted;
      const fresh = core.createSession(
        this.condition,
        replacesFrontier ? Math.min(s.start, start) : start,
        end,
      );
      fresh.limit = core.pageLimit(s.rows, fresh.start);
      fresh.retainHistory = replacesFrontier;
      while (!fresh.done) await core.loadChunk(fresh, this.request, { signal });
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (fresh.rejected) throw Error('Recent trades are incomplete; previous data retained.');
      if (replacesFrontier) {
        this.session = fresh;
        fresh.retainHistory = true;
        this.revision++;
      } else {
        core.replaceWindow(s, fresh);
        if (s.changed) this.revision++;
        s.rawCount = Math.max(s.rawCount, s.rows.length);
      }
      this.verified = true;
    }
    /** Share an in-flight load and extend older coverage only when requested.
     * A narrower view reuses the same rows. Failed/cancelled pages retain the
     * cursor; retries resume instead of starting the downloaded history again.
     */
    async load(start, end) {
      this.wantedStart = this.wantedStart === undefined ? start : Math.min(this.wantedStart, start);
      if (this.pending) {
        await this.pending;
        if (
          this.controller?.signal.aborted ||
          !this.session ||
          (!this.session.exhausted && this.session.oldest >= start && start < this.session.start)
        )
          return this.load(start, end);
        return;
      }
      const controller = new AbortController();
      this.controller = controller;
      this.busy = true;
      this.pending = (async () => {
        try {
          await this.restore();
          if (controller.signal.aborted) return;
          const hadSession = !!this.session;
          if (!this.session) {
            this.session = core.createSession(this.condition, this.wantedStart, end);
            this.session.retainHistory = true;
          }
          const s = this.session;
          s.start = Math.min(s.start, this.wantedStart);
          s.done = s.exhausted || s.oldest < s.start;
          this.emit();
          while (!s.done) {
            await core.loadChunk(s, this.request, {
              signal: controller.signal,
              onProgress: () => {
                s.start = Math.min(s.start, this.wantedStart);
                s.done = s.exhausted || s.oldest < s.start;
                this.revision++;
                this.emit();
              },
            });
          }
          if (hadSession && !this.verified) await this.recent(end, controller.signal);
          else this.verified = true;
          this.error = '';
          this.retryAt = 0;
          await this.save(true);
        } catch (e) {
          if (!controller.signal.aborted) {
            this.error = e.message;
            this.retryAt = Date.now() + config.CHART_RETRY_MS;
          }
          await this.save(true);
        } finally {
          this.busy = false;
          this.pending = null;
          this.emit();
        }
      })();
      await this.pending;
    }
    async poll(end) {
      if (this.busy || !this.session || Date.now() < (this.retryAt || 0)) return;
      if (!this.session.done) return this.load(this.wantedStart, end);
      const controller = new AbortController();
      this.controller = controller;
      this.busy = true;
      this.pending = (async () => {
        try {
          await this.recent(end, controller.signal);
          this.error = '';
          this.retryAt = 0;
          await this.save();
        } catch (e) {
          if (!controller.signal.aborted) {
            this.error = e.message;
            this.retryAt = Date.now() + config.CHART_RETRY_MS;
          }
        } finally {
          this.busy = false;
          this.pending = null;
          this.emit();
        }
      })();
      await this.pending;
    }
    // Stop network work, preserving pages and cache state for a later acquire.
    pause() {
      this.controller?.abort();
    }
  }
  /** One store per market condition, shared by transient DOM panels.
   * acquire subscribes a panel; release starts the remount grace period only
   * after the last subscriber leaves. Reacquiring cancels that pending pause.
   * Idle stores do not poll. Eviction drops memory, not persistent IndexedDB.
   */
  class Registry {
    constructor(
      request,
      { grace = config.REMOUNT_GRACE_MS, maxIdle = config.MAX_IDLE_MARKETS } = {},
    ) {
      this.request = request;
      this.grace = grace;
      this.maxIdle = maxIdle;
      this.stores = new Map();
    }
    acquire(condition, tokens, listener, event) {
      let store = this.stores.get(condition);
      if (!store) {
        const listeners = new Set(),
          emit = (kind) => {
            for (const fn of listeners) fn(kind);
          };
        store = {
          listeners,
          chart: new ChartHistory(
            condition,
            this.request,
            () => emit('chart'),
            new Cache('chartHistory', event),
          ),
          holdings: new holdings.Loader(
            condition,
            tokens,
            this.request,
            () => emit('holdings'),
            new Cache('holdingsHistory', event),
          ),
        };
        this.stores.set(condition, store);
      }
      clearTimeout(store.releaseTimer);
      store.listeners.add(listener);
      store.used = Date.now();
      return {
        store,
        release: () => {
          store.listeners.delete(listener);
          if (store.listeners.size) return;
          store.releaseTimer = setTimeout(() => {
            store.chart.pause();
            store.holdings.pause();
            const idle = [...this.stores.entries()]
              .filter(([, s]) => !s.listeners.size)
              .sort((a, b) => b[1].used - a[1].used);
            for (const [key, s] of idle.slice(this.maxIdle)) {
              s.chart.pause();
              s.holdings.destroy();
              this.stores.delete(key);
            }
          }, this.grace);
        },
      };
    }
    destroy() {
      for (const s of this.stores.values()) {
        clearTimeout(s.releaseTimer);
        s.chart.pause();
        s.holdings.destroy();
      }
      this.stores.clear();
    }
  }
  return { ChartHistory, Registry };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeMarketData;
