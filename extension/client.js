// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* One port for one operation. Closing the port aborts an outstanding public GET.
 * Send large cached histories in pieces, below browser message limits. */
const extensionAPI = globalThis.browser ?? globalThis.chrome;
function exchange(message, signal, json) {
  return new Promise((resolve, reject) => {
    const port = extensionAPI.runtime.connect({ name: 'polyscope' });
    const parts = [];
    let settled = false;
    function finish(error, reply) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      port.disconnect();
      if (error) reject(error);
      else resolve(reply);
    }
    const cancel = () => finish(new DOMException('Cancelled', 'AbortError'));
    port.onDisconnect.addListener(() => {
      const error = extensionAPI.runtime.lastError;
      finish(new Error(error?.message || 'Extension connection closed'));
    });
    port.onMessage.addListener((reply) => {
      if (typeof reply === 'string') parts.push(reply);
      else if (reply.error) finish(new Error(reply.error));
      else finish(null, { ...reply, json: parts.join('') });
    });
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (json) sendHistory(port, json);
      port.postMessage(message);
    } catch (error) {
      finish(error);
    }
  });
}

const PolyScopeAPI = {
  async request(url, signal) {
    const { pathname, searchParams, origin } = new URL(url);
    const reply = await exchange(
      { op: 'read', origin, pathname, params: Object.fromEntries(searchParams) },
      signal,
    );
    return reply.data;
  },
};

// One instance tracks a single feed of one market. Both feeds share the
// market ticket. Only a full write changes the feed-specific write ID.
class PolyScopeCache {
  constructor(feed, event) {
    this.feed = feed;
    this.event = event;
  }

  async get(condition) {
    this.condition = condition;
    try {
      const result = await exchange({ op: 'get', feed: this.feed, event: this.event, condition });
      this.ticket = result.ticket;
      this.writeId = result.writeId;
      if (!result.json) return null;
      const value = JSON.parse(result.json);
      if (!(value.checkedAt <= result.checkedAt)) return null;
      return { ...value, checkedAt: result.checkedAt };
    } catch {
      return null;
    }
  }

  async commit(op, condition, checkedAt, data) {
    if (this.retired || condition !== this.condition) return false;
    try {
      if (!this.ticket) await this.get(condition);
      if (!this.ticket) return false;
      const { feed, event, ticket, writeId } = this;
      const result = await exchange(
        { op, feed, event, condition, checkedAt, ticket, writeId },
        undefined,
        data && JSON.stringify(data),
      );
      // A clear action revoked this loader. Never re-create a deleted event
      // on the next live tick. A newly opened loader can reserve a new ticket.
      if (result.retired) this.retired = true;
      if (result.saved) this.writeId = result.writeId;
      return result.saved === true;
    } catch {
      return false;
    }
  }

  put(condition, value) {
    return this.commit('put', condition, value.checkedAt, value);
  }

  touch(condition, checkedAt) {
    return this.commit('touch', condition, checkedAt);
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { PolyScopeCache };
