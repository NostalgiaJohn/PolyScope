// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Keep extension controls outside Polymarket's positioned chart overlays. */
const PolyScopeLayout = (() => {
  function chartFrame(original) {
    for (
      let parent = original.parentElement, depth = 0;
      parent && depth < 5;
      parent = parent.parentElement, depth++
    ) {
      if (parent.querySelector('[role="tablist"][aria-label="Select chart window"]')) {
        // The live chart uses a static flex column inside a relative overlay frame.
        const frame =
          getComputedStyle(parent).position === 'static' ? parent.parentElement : parent;
        if (frame && frame.querySelectorAll('[id="group-chart-container"]').length === 1)
          return frame;
        return parent;
      }
    }
    return original;
  }
  function clearance(plotTop, overlayBottoms, gap = 8) {
    return Math.max(0, ...overlayBottoms.map((bottom) => bottom + gap - plotTop));
  }
  function plotMargin(original, frame) {
    const rect = original.getBoundingClientRect();
    const base = parseFloat(getComputedStyle(original).marginTop) || 0;
    const bottoms = [];
    const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!/^\s*ROI(?:\s|:|$)/i.test(text.nodeValue || '')) continue;
      const badge = text.parentElement?.getBoundingClientRect();
      if (
        badge?.width > 0 &&
        badge.height > 0 &&
        badge.left < rect.right &&
        badge.right > rect.left
      )
        bottoms.push(badge.bottom);
    }
    return base + clearance(rect.top, bottoms);
  }
  return { chartFrame, clearance, plotMargin };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PolyScopeLayout;
