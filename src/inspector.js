// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Compact, local-only inspection of the already loaded taker executions. */
const PolyScopeInspector = (() => {
  const order = (a, b) => a.time - b.time || b.ordinal - a.ordinal;
  function candleRows(rows, time, interval, token, both, start = -Infinity, end = Infinity) {
    return rows
      .filter(
        (r) =>
          r.time >= time &&
          r.time < time + interval &&
          r.time >= start &&
          r.time <= end &&
          (both || r.token === token),
      )
      .map((r) => ({ ...r }));
  }
  function sorted(rows, column = 'time', direction = 1) {
    const field = column === 'shares' ? 'size' : column;
    return [...rows].sort(
      (a, b) => direction * (column === 'time' ? order(a, b) : a[field] - b[field]) || order(a, b),
    );
  }
  function totals(rows, unit) {
    const total = { buy: 0, sell: 0, unknown: 0 };
    for (const r of rows)
      total[r.side === 'BUY' ? 'buy' : r.side === 'SELL' ? 'sell' : 'unknown'] +=
        r.size * (unit === 'dollars' ? r.price : 1);
    return total;
  }
  function placement(point, width, height, containerWidth, containerHeight, plotRight) {
    const right = Math.min(plotRight || containerWidth, containerWidth),
      limit = right >= width + 8 ? right : containerWidth;
    let left = point.x + 10;
    if (left + width > limit - 4) left = point.x - width - 10;
    let top = point.y + 10;
    if (top + height > containerHeight - 4) top = point.y - height - 10;
    return {
      left: Math.max(4, Math.min(limit - width - 4, left)),
      top: Math.max(4, Math.min(containerHeight - height - 4, top)),
    };
  }
  const amount = (n) =>
    n.toLocaleString('en', {
      notation: n >= 100000 ? 'compact' : 'standard',
      maximumFractionDigits: n > 0 && n < 0.01 ? 6 : 2,
    });
  class Popup {
    constructor(parent, onClose) {
      this.parent = parent;
      this.onClose = onClose;
      this.element = document.createElement('div');
      this.element.className = 'fill-popup';
      this.element.hidden = true;
      this.element.setAttribute('role', 'dialog');
      this.element.setAttribute('aria-label', 'Taker fills');
      this.element.tabIndex = -1;
      parent.append(this.element);
      this.element.innerHTML = `
        <div class="fill-head">
          <span class="fill-title">Taker fills</span
          ><button class="fill-close" aria-label="Close fill inspector">×</button>
        </div>
        <div class="fill-totals">
          <span>Total Buy</span><span class="fill-buy"></span><span>Total Sell</span
          ><span class="fill-sell"></span>
        </div>
        <div class="fill-scroll" tabindex="0" aria-label="Fill list">
          <table>
            <thead>
              <tr>
                <th data-column="time"><button>Time</button></th>
                <th data-outcome>Outcome</th>
                <th>Side</th>
                <th data-column="price"><button>Price</button></th>
                <th data-column="shares"><button>Shares</button></th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
      `;
      this.q = (s) => this.element.querySelector(s);
      this.q('.fill-close').onclick = () => this.close(true);
      for (const th of this.element.querySelectorAll('[data-column]'))
        th.querySelector('button').onclick = () => this.sort(th.dataset.column);
      this.q('.fill-scroll').addEventListener('scroll', () => this.renderRows(), { passive: true });
      this.element.addEventListener('wheel', (e) => e.stopPropagation());
      this.escape = (e) => {
        if (e.key === 'Escape' && !this.element.hidden) {
          e.preventDefault();
          e.stopPropagation();
          this.close(true);
        }
      };
      document.addEventListener('keydown', this.escape, true);
      this.resize = new ResizeObserver(() => {
        if (!this.element.hidden) this.place();
      });
      this.resize.observe(parent);
    }
    open(rows, { point, unit, both, outcomes, partial = false, plotRight }) {
      this.rows = rows;
      this.options = { point, unit, both, outcomes, plotRight };
      this.column = 'time';
      this.direction = 1;
      this.element.hidden = false;
      this.element.classList.toggle('combined', both);
      this.q('[data-outcome]').hidden = !both;
      this.q('.fill-title').textContent = partial ? 'Taker fills · partial' : 'Taker fills';
      const t = totals(rows, unit),
        fmt = (n) =>
          (unit === 'dollars' ? '$' : '') + amount(n) + (unit === 'shares' ? ' shares' : '');
      this.q('.fill-buy').textContent = t.unknown ? '—' : fmt(t.buy);
      this.q('.fill-sell').textContent = t.unknown ? '—' : fmt(t.sell);
      this.updateSort();
      this.place();
      this.element.focus({ preventScroll: true });
    }
    sort(column) {
      this.direction = this.column === column ? -this.direction : 1;
      this.column = column;
      this.updateSort();
    }
    updateSort() {
      this.ordered = sorted(this.rows, this.column, this.direction);
      for (const th of this.element.querySelectorAll('[data-column]')) {
        const active = th.dataset.column === this.column;
        th.setAttribute(
          'aria-sort',
          active ? (this.direction === 1 ? 'ascending' : 'descending') : 'none',
        );
        th.querySelector('button').textContent =
          { time: 'Time', price: 'Price', shares: 'Shares' }[th.dataset.column] +
          (active ? (this.direction === 1 ? ' ↑' : ' ↓') : '');
      }
      this.q('.fill-scroll').scrollTop = 0;
      this.rowStart = -1;
      this.renderRows();
    }
    // Render only visible rows plus overscan. Totals/sorting use all loaded
    // fills; scroll spacers retain the full list height without thousands of DOM nodes.
    renderRows() {
      const scroller = this.q('.fill-scroll'),
        rows = this.ordered || [],
        start = Math.max(0, Math.floor((scroller.scrollTop - 22) / 20) - 2),
        end = Math.min(rows.length, start + 11);
      if (start === this.rowStart) return;
      this.rowStart = start;
      const body = this.q('tbody');
      body.replaceChildren();
      const spacer = (h) => {
        if (!h) return;
        const tr = document.createElement('tr'),
          td = document.createElement('td');
        tr.setAttribute('aria-hidden', 'true');
        td.colSpan = this.options.both ? 5 : 4;
        td.style.cssText = `height:${h}px;padding:0;border:0`;
        tr.append(td);
        body.append(tr);
      };
      spacer(start * 20);
      for (const r of rows.slice(start, end)) {
        const tr = document.createElement('tr'),
          values = [
            new Date(r.time * 1000).toISOString().slice(11, 19),
            ...(this.options.both ? [this.options.outcomes.get(r.token) || '—'] : []),
            r.side === 'BUY' ? 'Buy' : r.side === 'SELL' ? 'Sell' : '—',
            (r.price * 100).toLocaleString('en', { maximumFractionDigits: 3 }) + '¢',
            amount(r.size),
          ];
        for (const value of values) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        const side = tr.children[this.options.both ? 2 : 1];
        side.className = r.side === 'BUY' ? 'buy' : r.side === 'SELL' ? 'sell' : '';
        body.append(tr);
      }
      spacer((rows.length - end) * 20);
      if (!rows.length) {
        const tr = document.createElement('tr'),
          td = document.createElement('td');
        td.colSpan = this.options.both ? 5 : 4;
        td.textContent = 'No fills';
        td.className = 'fill-empty';
        tr.append(td);
        body.append(tr);
      }
    }
    place() {
      const r = this.parent.getBoundingClientRect(),
        { point, plotRight } = this.options,
        el = this.element;
      el.style.maxWidth = Math.max(0, r.width - 8) + 'px';
      const width = el.getBoundingClientRect().width,
        height = el.getBoundingClientRect().height;
      const box = placement(point, width, height, r.width, r.height, plotRight);
      el.style.left = box.left + 'px';
      el.style.top = box.top + 'px';
    }
    close(focus = false) {
      if (this.element.hidden) return;
      this.element.hidden = true;
      this.rows = [];
      this.ordered = [];
      this.q('tbody').replaceChildren();
      this.onClose(focus);
    }
    destroy() {
      document.removeEventListener('keydown', this.escape, true);
      this.resize.disconnect();
      this.element.remove();
    }
  }
  return { candleRows, sorted, totals, placement, Popup };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeInspector;
