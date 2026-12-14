// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

const PolyScopeUI = (() => {
  const intervals = [
    ['300', '5m'],
    ['900', '15m'],
    ['3600', '1h'],
    ['14400', '4h'],
    ['86400', '1d'],
  ];
  function detectLight(original) {
    const ancestors = [];
    for (let el = original; el; el = el.parentElement) ancestors.push(el);
    for (const el of ancestors) {
      const explicit = el.getAttribute?.('data-theme') || el.getAttribute?.('data-color-mode');
      if (explicit === 'light' || explicit === 'dark') return explicit === 'light';
      if (el.classList?.contains('dark')) return false;
      if (el.classList?.contains('light')) return true;
    }
    for (const el of ancestors) {
      const style = getComputedStyle(el),
        color = style.backgroundColor;
      if (!color || color === 'transparent') continue;
      const rgb = /^rgba?\(([^)]+)\)/
        .exec(color)?.[1]
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number);
      if (rgb?.length > 3 && rgb[3] === 0) continue;
      if (rgb?.length >= 3 && rgb.slice(0, 3).every(Number.isFinite))
        return rgb[0] * 0.21 + rgb[1] * 0.72 + rgb[2] * 0.07 > 140;
      // Computed colors can be oklch()/color() on modern Safari.
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        const ctx = c.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const p = ctx.getImageData(0, 0, 1, 1).data;
        if (p[3]) return p[0] * 0.21 + p[1] * 0.72 + p[2] * 0.07 > 140;
      } catch {}
    }
    return !window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  }
  // Shadow roots cannot rely on page CSS variables alone. Watch native theme
  // changes, update both hosts, and coalesce redraws into one animation frame.
  class Theme {
    constructor(original, hosts, onChange) {
      this.original = original;
      this.hosts = hosts;
      this.onChange = onChange;
      this.schedule = () => {
        if (!this.frame)
          this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            this.sync();
          });
      };
      this.observer = new MutationObserver(this.schedule);
      for (let el = original; el; el = el.parentElement)
        this.observer.observe(el, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode'],
        });
      this.media = window.matchMedia?.('(prefers-color-scheme: dark)');
      this.media?.addEventListener?.('change', this.schedule);
      this.sync();
    }
    sync() {
      const light = detectLight(this.original);
      if (light === this.light) return;
      this.light = light;
      for (const host of this.hosts) host.toggleAttribute('data-light', light);
      this.onChange();
    }
    destroy() {
      this.observer.disconnect();
      this.media?.removeEventListener?.('change', this.schedule);
      cancelAnimationFrame(this.frame);
    }
  }
  function languageNotice(englishURL) {
    const host = document.createElement('div');
    host.dataset.polyscopeLanguage = '';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>${PolyScopeStyles}</style>
      <div class="language" lang="en" dir="ltr" role="status">
        <span>To use <strong>PolyScope</strong>, <a>open this market in English</a>.</span>
        <button type="button" aria-label="Dismiss language reminder">×</button>
      </div>`;
    const link = root.querySelector('a');
    if (englishURL) link.href = englishURL;
    else link.replaceWith('set Polymarket’s language to English');
    root.querySelector('button').onclick = () => {
      host.hidden = true;
    };
    return host;
  }
  // Wheel, keyboard and pointer input share one bounded selection path.
  // Wheel accumulation avoids skipping intervals on high-resolution trackpads.
  class Timeframe {
    constructor(root, value, onChange) {
      this.root = root;
      this.value = value;
      this.onChange = onChange;
      this.opened = false;
      this.delta = 0;
      this.lastWheel = -Infinity;
      root.innerHTML =
        '<span>Timeframe</span><button type="button" role="combobox" aria-label="Candle timeframe" aria-haspopup="listbox" aria-expanded="false"></button><div class="interval-list" role="listbox" aria-label="Candle timeframe options" hidden>' +
        intervals
          .map(
            ([v, label]) =>
              `<button type="button" role="option" data-interval="${v}" tabindex="-1">${label}</button>`,
          )
          .join('') +
        '</div>';
      this.button = root.querySelector('[role=combobox]');
      this.list = root.querySelector('[role=listbox]');
      this.button.onclick = () => this.toggle(!this.opened);
      this.list.onclick = (e) => {
        const option = e.target.closest('[data-interval]');
        if (option) {
          this.choose(option.dataset.interval);
          this.toggle(false);
          this.button.focus();
        }
      };
      root.addEventListener('keydown', (e) => {
        const i = intervals.findIndex((x) => x[0] === this.value);
        if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          this.choose(
            intervals[
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? intervals.length - 1
                  : Math.max(
                      0,
                      Math.min(intervals.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)),
                    )
            ][0],
          );
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.toggle(false);
          this.button.focus();
        } else if (e.key === 'Enter' || e.key === ' ') {
          if (e.target === this.button) {
            e.preventDefault();
            this.toggle(!this.opened);
          }
        } else if (e.key === 'Tab') this.toggle(false);
      });
      root.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          const now = e.timeStamp;
          if (now - this.lastWheel < 220) return;
          const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX,
            delta = raw * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
          if (Math.sign(delta) !== Math.sign(this.delta)) this.delta = 0;
          this.delta += delta;
          if (Math.abs(this.delta) < 35) return;
          const i = intervals.findIndex((x) => x[0] === this.value),
            next = Math.max(0, Math.min(intervals.length - 1, i + Math.sign(this.delta)));
          this.delta = 0;
          this.lastWheel = now;
          this.choose(intervals[next][0]);
        },
        { passive: false },
      );
      this.outside = (e) => {
        if (!e.composedPath().includes(root)) this.toggle(false);
      };
      document.addEventListener('pointerdown', this.outside);
      this.paint();
    }
    choose(value) {
      if (!intervals.some((x) => x[0] === value) || value === this.value) return;
      this.value = value;
      this.paint();
      this.onChange(value);
    }
    paint() {
      this.button.textContent =
        (intervals.find((x) => x[0] === this.value) || intervals[2])[1] + ' ▾';
      for (const o of this.list.querySelectorAll('[role=option]'))
        o.setAttribute('aria-selected', String(o.dataset.interval === this.value));
    }
    toggle(open) {
      this.opened = open;
      this.list.hidden = !open;
      this.button.setAttribute('aria-expanded', String(open));
    }
    destroy() {
      document.removeEventListener('pointerdown', this.outside);
    }
  }
  return { detectLight, Theme, Timeframe, intervals, languageNotice };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeUI;
