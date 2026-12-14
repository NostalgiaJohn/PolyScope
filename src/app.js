// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* PolyScope: public data only, native page selections, no trading actions. */
function startPolyScope(prefs, savePreferences, openStorage) {
  const config = PolyScopeConfig,
    core = PolyScopeCore,
    request = PolyScopeAPI.request,
    mounts = new Map();
  const dataRegistry = new PolyScopeMarketData.Registry(request);
  const horizons = { '1H': 3600, '6H': 21600, '1D': 86400, '1W': 604800, '1M': 2592000, ALL: 0 };
  let currentPath = '',
    currentLang = '',
    route = null,
    languageNote = null,
    eventPromise = null,
    scheduled = false;
  const save = () => savePreferences(prefs);
  // Panels on the same route can request metadata concurrently. Share one
  // promise until navigation, but allow the next open to retry a failed fetch.
  function getEvent() {
    if (!eventPromise)
      eventPromise = request(
        'https://gamma-api.polymarket.com/events/slug/' + encodeURIComponent(route.slug),
      ).catch((e) => {
        eventPromise = null;
        throw e;
      });
    return eventPromise;
  }
  // The build embeds styles.css; source styles are maintained separately.
  const css = PolyScopeStyles;

  /** Own DOM, interaction state and the polling timer, not the market history.
   * The registry lease lets React replace this panel without restarting I/O.
   * generation discards stale metadata callbacks after close/reopen; lease
   * callbacks only render into a currently open panel.
   */
  class Panel {
    constructor(original) {
      this.original = original;
      this.display = original.style.getPropertyValue('display');
      this.priority = original.style.getPropertyPriority('display');
      this.opened = false;
      this.generation = 0;
      this.frame = PolyScopeLayout.chartFrame(original);
      this.toolbarHost = document.createElement('div');
      this.toolbarHost.dataset.polyscopeToolbar = PolyScopeVersion;
      this.frame.before(this.toolbarHost);
      this.toolbar = this.toolbarHost.attachShadow({ mode: 'open' });
      this.toolbar.innerHTML = `
        <style>
          ${css}
        </style>
        <div class="toolbar">
          <div class="switch" role="group" aria-label="Chart view">
            <button type="button" data-view="original" aria-pressed="true">Original</button
            ><button type="button" data-view="polyscope" aria-pressed="false">PolyScope</button>
          </div>
          <div class="tools" hidden>
            <div class="timeframe"></div>
            <span class="live" role="status">Loading…</span
            ><button class="icon" data-fit aria-label="Fit all axes" title="Fit all axes">
              <svg viewBox="0 0 20 20"><path d="M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4" /></svg></button
            ><button
              class="icon"
              data-settings
              aria-label="PolyScope settings"
              aria-expanded="false"
              title="PolyScope settings"
            >
              <svg viewBox="0 0 20 20"><path d="M3 5h14M3 10h14M3 15h14M7 3v4m6 1v4m-6 1v4" /></svg>
            </button>
          </div>
          <div class="menu" hidden>
            <label
              >Volume<select class="volume-unit" aria-label="Volume units">
                <option value="dollars">USD</option>
                <option value="shares">Shares</option>
              </select></label
            ><label>Combine Yes + No<input type="checkbox" aria-label="Combine Yes and No" /></label
            ><label
              >Holdings allocation<select class="allocation" aria-label="Holdings allocation">
                <option value="proportional">Proportional</option>
                <option value="fifo">FIFO</option>
                <option value="lifo">LIFO</option>
              </select></label
            >
            <button type="button" class="storage">Manage storage</button>
          </div>
        </div>
      `;
      this.t = (s) => this.toolbar.querySelector(s);
      this.t('.storage').onclick = () => {
        this.closeMenu();
        openStorage();
      };
      this.t('.volume-unit').value = prefs.unit;
      this.t('.allocation').value = prefs.allocation;
      this.t('input').checked = prefs.both;
      this.host = document.createElement('div');
      this.host.dataset.polyscope = PolyScopeVersion;
      original.before(this.host);
      this.host.hidden = true;
      this.shadow = this.host.attachShadow({ mode: 'open' });
      this.shadow.innerHTML = `
        <style>
          ${css}
        </style>
        <section class="panel" aria-label="PolyScope chart">
          <div class="readout">
            <span class="outcome"></span><span class="ohlc"></span
            ><span class="holdings-readout" aria-label="Holdings shares"></span><span class="date"></span>
          </div>
          <div class="chart-wrap">
            <canvas tabindex="0" aria-label="Candlesticks, volume and fills"></canvas
            ><span class="holdings-coverage" role="status"
              ><i class="holdings-spinner" aria-hidden="true" hidden></i
              ><span class="priced">— priced</span></span
            >
          </div>
          <div class="notice" role="status" hidden></div>
        </section>
      `;
      this.q = (s) => this.shadow.querySelector(s);
      this.chart = new PolyScopeChart(
        this.q('canvas'),
        this.q('.ohlc'),
        this.q('.date'),
        this.q('.holdings-readout'),
      );
      this.inspector = new PolyScopeInspector.Popup(this.q('.chart-wrap'), (focus) => {
        this.chart.unpin();
        this.updateHoldings();
        if (focus) this.q('canvas').focus({ preventScroll: true });
      });
      this.chart.onInspect = (bar, point) => this.inspect(bar, point);
      this.toolbar.querySelectorAll('[data-view]').forEach(
        (b) =>
          (b.onclick = () => {
            prefs.view = b.dataset.view;
            save();
            if (prefs.view === 'polyscope') this.open();
            else this.close();
          }),
      );
      this.timeframe = new PolyScopeUI.Timeframe(this.t('.timeframe'), prefs.interval, (value) => {
        prefs.interval = value;
        save();
        this.render(true);
      });
      this.t('.volume-unit').onchange = (e) => {
        prefs.unit = e.target.value;
        save();
        this.render(true);
      };
      this.t('.allocation').onchange = (e) => {
        this.inspector.close();
        prefs.allocation = e.target.value;
        save();
        this.updateHoldings();
      };
      this.t('input').onchange = (e) => {
        prefs.both = e.target.checked;
        save();
        this.render(true);
      };
      this.t('[data-fit]').onclick = () => this.chart.fit();
      this.t('[data-settings]').onclick = () => {
        const open = this.t('.menu').hidden;
        this.t('.menu').hidden = !open;
        this.t('[data-settings]').setAttribute('aria-expanded', String(open));
      };
      this.outside = (e) => {
        if (!e.composedPath().includes(this.toolbarHost)) this.closeMenu();
      };
      document.addEventListener('pointerdown', this.outside);
      this.toolbar.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeMenu();
      });
      this.timer = setInterval(() => this.tick(), config.LIVE_INTERVAL_MS);
      this.themeWatch = new PolyScopeUI.Theme(this.original, [this.host, this.toolbarHost], () =>
        this.chart.schedule(),
      );
      if (prefs.view === 'polyscope') this.open();
    }
    closeMenu() {
      this.t('.menu').hidden = true;
      this.t('[data-settings]').setAttribute('aria-expanded', 'false');
    }
    setView() {
      for (const b of this.toolbar.querySelectorAll('[data-view]'))
        b.setAttribute('aria-pressed', String((b.dataset.view === 'polyscope') === this.opened));
      this.t('.tools').hidden = !this.opened;
    }
    notice(message = '', error = false) {
      const e = this.q('.notice');
      e.textContent = message;
      e.hidden = !message;
      e.className = 'notice' + (error ? ' error' : '');
    }
    state(label, warning = false) {
      const e = this.t('.live');
      if (e.textContent !== label) e.textContent = label;
      e.className = 'live' + (warning ? ' warn' : '');
    }
    native() {
      const range =
        this.frame
          .querySelector('[aria-label="Select chart window"] [aria-selected="true"]')
          ?.textContent.trim()
          .toUpperCase() || 'ALL';
      const no = Boolean(this.frame.querySelector('button[aria-label="Switch to Yes"]'));
      return { range: range in horizons ? range : 'ALL', outcome: no ? 1 : 0 };
    }
    resolveMarket(event) {
      const markets = (event.markets || []).filter(
        (m) => m.conditionId && core.parseList(m.clobTokenIds).length,
      );
      const region = this.original.closest('[role="region"]');
      const label =
        region
          ?.getAttribute('aria-labelledby')
          ?.split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ') ||
        region?.getAttribute('aria-label') ||
        '';
      return (
        markets.find((m) => m.groupItemTitle && label.includes(m.groupItemTitle)) ||
        markets.find((m) => m.slug === route.marketSlug) ||
        (markets.length === 1 ? markets[0] : null)
      );
    }
    async open() {
      if (this.opened) return;
      this.opened = true;
      this.generation++;
      const generation = this.generation;
      this.host.style.marginTop = PolyScopeLayout.plotMargin(this.original, this.frame) + 'px';
      this.host.hidden = false;
      this.original.style.setProperty('display', 'none', 'important');
      this.setView();
      this.state('Loading…');
      this.notice('Loading trades…');
      try {
        const event = await getEvent();
        if (!this.opened || generation !== this.generation) return;
        this.market = this.resolveMarket(event);
        if (!this.market) throw new Error('Open a contract’s Graph tab to view its candles.');
        this.selection = this.native();
        this.acquireMarketData(event);
        await this.loadHistory();
      } catch (e) {
        if (generation === this.generation && this.opened) {
          this.state('Retrying…', true);
          this.notice(e.message, true);
          this.retryAt = Date.now() + config.CHART_RETRY_MS;
        }
      }
    }
    // Acquire both feeds as one market lease. Each feed keeps its own rows,
    // completion/error state and refresh guard; maker rows never enter candles.
    acquireMarketData(event) {
      if (this.holdings) return;
      const lease = dataRegistry.acquire(
        this.market.conditionId,
        core.parseList(this.market.clobTokenIds),
        (kind) => {
          if (!this.opened) return;
          if (kind === 'chart') {
            this.render(false);
            if (this.history?.error) {
              this.state('Retrying…', true);
              this.notice(this.history.error, true);
            } else if (this.history?.verified && this.session?.done) this.updated();
            else {
              this.state('Loading…');
              this.notice(
                `Loading history · ${(this.session?.rows.length || 0).toLocaleString()} fills`,
              );
            }
          } else if (!this.holdingsFrame)
            this.holdingsFrame = setTimeout(() => {
              this.holdingsFrame = 0;
              this.updateHoldings();
            }, config.HOLDINGS_RENDER_DELAY_MS);
        },
        { id: String(event.id ?? route.slug), title: event.title || route.slug, slug: route.slug },
      );
      this.releaseData = lease.release;
      this.history = lease.store.chart;
      this.holdings = lease.store.holdings;
      this.updateHoldings();
      this.holdings.refresh();
    }
    updateHoldings() {
      if (!this.opened || !this.holdings || !this.market) return;
      const token = String(core.parseList(this.market.clobTokenIds)[this.selection.outcome]),
        method = this.t('.allocation').value,
        all = this.holdings.get(method);
      let profile = all.get(token);
      let meta = {
        method,
        complete: this.holdings.complete,
        loading: this.holdings.loading,
        error: this.holdings.error,
      };
      this.chart.setHoldings(profile, meta);
      if (this.chart.pin) {
        if (!this.chart.pin.meta.complete)
          this.chart.finishPendingHoldings(
            profile,
            meta,
            this.holdings.remaining(this.inspector.rows || [], token, method),
          );
        profile = this.chart.pin.holdings;
        meta = this.chart.pin.meta;
      }
      this.host.dataset.holdingsState = meta.error
        ? 'partial'
        : meta.complete
          ? 'ready'
          : 'loading';
      this.host.dataset.holdingsMethod = method;
      this.host.dataset.holdingsShares = String(profile?.total || 0);
      this.host.dataset.unpricedShares = String(profile?.unpriced || 0);
      // Coverage is share-weighted across this one outcome. Round down so
      // a small unreconciled balance cannot display as full coverage.
      const priced = profile?.total
        ? Math.max(
            0,
            Math.min(
              100,
              Math.floor(((profile.total - profile.unpriced) / profile.total) * 1000 + 1e-7) / 10,
            ),
          )
        : null;
      const label =
        (priced === null ? '—' : priced.toFixed(1) + '%') +
        ' priced' +
        (meta.error && meta.complete ? ' · stale' : '');
      this.q('.priced').textContent = label;
      this.q('.holdings-spinner').hidden = !meta.loading;
      this.q('.holdings-coverage').setAttribute(
        'aria-label',
        meta.loading
          ? 'Loading holdings'
          : meta.error
            ? meta.complete
              ? label
              : 'Holdings unavailable'
            : label,
      );
    }
    inspect(bar, point) {
      const s = this.session,
        m = this.market;
      if (!s || !m) return;
      const tokens = core.parseList(m.clobTokenIds).map(String),
        token = tokens[this.selection.outcome],
        interval = this.chart.interval,
        both = this.chart.both;
      const rows = PolyScopeInspector.candleRows(
        s.rows,
        bar.time,
        interval,
        token,
        both,
        s.start,
        s.end,
      );
      const remaining = this.holdings?.remaining(rows, token, this.t('.allocation').value) || {
        lots: [],
        status: 'loading',
      };
      this.chart.pinCandle(bar, remaining);
      this.inspector.open(rows, {
        point,
        unit: this.chart.unit,
        both,
        partial: !this.chart.dataComplete,
        outcomes: new Map(tokens.map((t, i) => [t, core.parseList(m.outcomes)[i] || '—'])),
        plotRight: this.chart.geometry.holdStart - 4,
      });
      this.updateHoldings();
    }
    startTime(now) {
      const seconds = horizons[this.selection.range],
        created = Date.parse(this.market.startDate || this.market.createdAt) / 1000;
      return Math.max(
        now - config.HISTORY_WINDOW_SECONDS,
        seconds
          ? now - seconds
          : Number.isFinite(created)
            ? created
            : now - config.HISTORY_WINDOW_SECONDS,
      );
    }
    async loadHistory() {
      const history = this.history;
      if (!history) return;
      this.busy = true;
      this.retryAt = 0;
      const now = Math.floor(Date.now() / 1000);
      this.render(true);
      try {
        await history.load(this.startTime(now), now);
        if (this.opened && this.history === history) {
          this.render(false);
          if (!history.error) this.updated();
        }
      } finally {
        if (this.history === history) this.busy = false;
      }
    }
    updated() {
      this.host.dataset.updatedAt = new Date().toISOString();
      this.t('.live').title = 'Last updated ' + new Date().toLocaleTimeString();
      const rejected = this.session.rejected;
      if (rejected) {
        this.state('Partial', true);
        this.notice(`${rejected} invalid trade records omitted.`, true);
      } else {
        this.state('Live · 1s');
        this.notice();
      }
    }
    syncNative() {
      const frame = PolyScopeLayout.chartFrame(this.original);
      if (frame !== this.frame) {
        this.frame = frame;
        frame.before(this.toolbarHost);
      }
      if (!this.opened || !this.market) return;
      const next = this.native(),
        old = this.selection;
      this.selection = next;
      if (next.range !== old?.range) {
        this.loadHistory();
        return;
      }
      if (next.outcome !== old?.outcome) {
        this.updateHoldings();
        this.render(true);
      }
    }
    // The one-second timer is a scheduling opportunity, not a freshness promise.
    // Hidden/detached panels do no polling; each feed skips work while busy.
    async tick() {
      if (
        !this.opened ||
        document.hidden ||
        !this.host.isConnected ||
        !this.host.getBoundingClientRect().width
      )
        return;
      this.syncNative();
      if (this.holdings && !this.holdings.busy) this.holdings.refresh();
      if (this.busy) return;
      if (this.retryAt) {
        if (Date.now() < this.retryAt) return;
        this.retryAt = 0;
        if (!this.market) {
          this.opened = false;
          this.open();
          return;
        }
      }
      if (this.history && !this.history.busy)
        await this.history.poll(Math.floor(Date.now() / 1000));
    }
    // Memoize by data identity and visible membership/bucket boundaries.
    // Even without new fills, an expiring horizon or newly closed candle may
    // require rendering. reset also clears inspection and refits the axes.
    render(reset = false) {
      if (reset) this.inspector.close();
      const m = this.market;
      if (!m || !this.history) return;
      const now = Math.floor(Date.now() / 1000),
        s = this.history.view(this.startTime(now), now);
      this.session = s;
      if (!s) return;
      const token = String(core.parseList(m.clobTokenIds)[this.selection.outcome]),
        name = core.parseList(m.outcomes)[this.selection.outcome] || '';
      this.q('.outcome').textContent = name;
      this.host.dataset.outcome = name;
      this.host.dataset.horizon = this.selection.range;
      const interval = Number(this.timeframe.value),
        unit = this.t('.volume-unit').value,
        both = this.t('input').checked;
      // Range membership and candle boundaries can change without a new trade.
      const after = (time) => {
        let lo = 0,
          hi = s.rows.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (s.rows[mid].time >= time) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };
      const key = [
        token,
        both,
        interval,
        unit,
        after(s.start),
        after(s.end + 1),
        Math.floor(s.start / interval),
        Math.floor(s.end / interval),
        s.done,
        s.verified,
        s.rejected,
      ].join('|');
      if (!reset && this.renderedRows === s.rows && this.renderedKey === key) return;
      this.renderedRows = s.rows;
      this.renderedKey = key;
      const data = core.aggregate(s.rows, {
        token,
        both,
        interval,
        start: s.start,
        end: s.end,
        completeFrom: s.done ? s.start : Math.max(s.start, s.oldest),
      });
      this.host.dataset.fills = String(data.reduce((n, b) => n + b.fills, 0));
      this.host.dataset.volume = String(data.reduce((n, b) => n + b[unit], 0));
      this.chart.dataComplete = s.done && s.verified && !s.rejected;
      this.chart.setData(data, interval, unit, reset, both);
    }
    // Release data ownership without destroying the shared loaders. Registry
    // pause/eviction handles their lifetime after the remount grace period.
    close() {
      this.inspector.close();
      this.releaseData?.();
      this.releaseData = null;
      this.holdings = null;
      this.history = null;
      clearTimeout(this.holdingsFrame);
      this.holdingsFrame = 0;
      this.opened = false;
      this.generation++;
      this.busy = false;
      this.host.hidden = true;
      this.setView();
      this.closeMenu();
      this.timeframe.toggle(false);
      this.restore();
    }
    restore() {
      if (this.display) this.original.style.setProperty('display', this.display, this.priority);
      else this.original.style.removeProperty('display');
    }
    destroy() {
      this.close();
      this.inspector.destroy();
      this.themeWatch.destroy();
      this.timeframe.destroy();
      clearInterval(this.timer);
      document.removeEventListener('pointerdown', this.outside);
      this.chart.destroy();
      this.host.remove();
      this.toolbarHost.remove();
    }
  }
  function scan() {
    const path = location.pathname + location.search;
    const lang = document.documentElement?.lang || '';
    if (path !== currentPath || lang !== currentLang) {
      for (const p of mounts.values()) p.destroy();
      mounts.clear();
      languageNote?.remove();
      languageNote = null;
      eventPromise = null;
      currentPath = path;
      currentLang = lang;
      route = PolyScopePageScope.eventRoute(location, lang);
    }
    if (!route) return;
    // Translated outcome and range labels cannot reliably identify the data.
    // Leave the native chart intact and ask once, even on multi-market events.
    if (route.needsEnglish) {
      if (languageNote?.hidden || languageNote?.isConnected) return;
      const title = document.querySelector('main h1');
      const chart = !title && document.querySelector('#group-chart-container');
      if (!title && !chart) return;
      languageNote = PolyScopeUI.languageNotice(route.englishURL);
      if (title) title.after(languageNote);
      else chart.before(languageNote);
      return;
    }
    for (const [el, p] of mounts) {
      if (!el.isConnected || !p.host.isConnected || !p.toolbarHost.isConnected) {
        p.destroy();
        mounts.delete(el);
      } else p.syncNative();
    }
    for (const original of document.querySelectorAll('[id="group-chart-container"]')) {
      if (mounts.has(original)) continue;
      const frame = PolyScopeLayout.chartFrame(original);
      // A multi-contract overview has no single Yes/No series. Use each native
      // contract's Graph tab; do not add a competing contract selector.
      if (
        !frame.querySelector('button[aria-label="Switch to Yes"],button[aria-label="Switch to No"]')
      )
        continue;
      mounts.set(original, new Panel(original));
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      scan();
    });
  }
  // At document-start, body may not exist. Mount on the first DOM update that
  // supplies a chart; do not wait for idle, price history, sizing or a timer.
  new MutationObserver(schedule).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-label', 'aria-selected', 'lang'],
  });
  window.addEventListener('popstate', schedule);
  window.addEventListener('pageshow', schedule);
  window.navigation?.addEventListener('navigatesuccess', schedule);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) for (const p of mounts.values()) p.tick();
  });
  scan();
}
