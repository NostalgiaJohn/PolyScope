// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* Only extension contexts can open this database. The settings page reads the
 * small checkpoints store, even when the two feed stores contain large histories. */
const EventStorage = (() => {
  const feeds = ['chartHistory', 'holdingsHistory'];
  const catalog = 'checkpoints';
  // Notify other extension pages after a committed change without polling.
  const changes =
    typeof BroadcastChannel === 'function' ? new BroadcastChannel('polyscope-cache') : null;
  let connection;

  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open('polyscope', 1);
        request.onupgradeneeded = () => {
          for (const name of [...feeds, catalog]) request.result.createObjectStore(name);
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = db.onclose = () => {
            db.close();
            connection = null;
          };
          resolve(db);
        };
      }).catch((error) => {
        connection = null;
        throw error;
      });
    }
    return connection;
  }

  // All dependent reads/writes are queued from IDB callbacks. Never acknowledge
  // a save or a deletion until both the data and its metadata have committed.
  async function transaction(names, mode, run) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Storage operation cancelled'));
      try {
        run(tx, (value) => {
          result = value;
        });
      } catch (e) {
        tx.abort();
        reject(e);
      }
    });
  }

  async function access({ op, feed, event, condition, ticket, writeId, checkedAt }, json) {
    if (
      !feeds.includes(feed) ||
      !['get', 'put', 'touch'].includes(op) ||
      !event ||
      ![event.id, event.title, event.slug, condition].every(
        (s) => typeof s === 'string' && s.length && s.length <= 2048,
      )
    )
      throw Error('Invalid cache key');
    if (op !== 'get' && !Number.isFinite(checkedAt)) throw Error('Invalid checkpoint');
    // A multi-market event has several condition IDs. Keep payloads
    // separate while making all children addressable for event deletion.
    const key = [event.id, condition];
    const bytes = op === 'put' && typeof json === 'string' ? new Blob([json]).size : 0;
    if (op === 'put' && !bytes) throw Error('Missing history');
    let created = false;
    const result = await transaction(
      op === 'touch' ? [catalog] : [catalog, feed],
      'readwrite',
      (tx, done) => {
        const summaries = tx.objectStore(catalog);
        const request = summaries.get(key);
        request.onsuccess = () => {
          let record = request.result;
          if (op === 'get') {
            // Reserve a ticket before the first download. Clearing revokes it even
            // if the first page is still in flight. Empty reservations have no payload.
            if (!record) {
              record = { event, condition, ticket: crypto.randomUUID() };
              summaries.add(record, key);
              created = true;
            }
            const meta = record[feed];
            if (!meta) return done({ ticket: record.ticket });
            const data = tx.objectStore(feed).get(key);
            data.onsuccess = () => done({ ticket: record.ticket, ...meta, json: data.result });
            return;
          }
          if (!record || ticket !== record.ticket) return done({ retired: true });
          const meta = record[feed];
          if (op === 'touch') {
            // A different tab may have replaced this feed since our last read.
            if (!meta || meta.writeId !== writeId) return done({ saved: false });
            meta.checkedAt = Math.max(meta.checkedAt, checkedAt);
          } else {
            tx.objectStore(feed).put(json, key);
            record.event = event;
            record[feed] = { writeId: crypto.randomUUID(), checkedAt, bytes };
          }
          summaries.put(record, key);
          done({ saved: true, writeId: record[feed].writeId });
        };
      },
    );
    if (created || result.saved) changes?.postMessage('changed');
    return result;
  }

  // Aggregate the two byte counters without opening either history store.
  // Reservations appear immediately, even before their first nonempty write.
  function list() {
    return transaction([catalog], 'readonly', (tx, done) => {
      const request = tx.objectStore(catalog).getAll();
      request.onsuccess = () => {
        const groups = new Map();
        for (const record of request.result) {
          const { event, chartHistory: chart, holdingsHistory: holdings } = record;
          const item = groups.get(event.id) || {
            ...event,
            markets: 0,
            chart: 0,
            holdings: 0,
            total: 0,
            updated: 0,
          };
          item.markets++;
          item.chart += chart?.bytes || 0;
          item.holdings += holdings?.bytes || 0;
          item.total = item.chart + item.holdings;
          item.updated = Math.max(item.updated, chart?.checkedAt || 0, holdings?.checkedAt || 0);
          groups.set(event.id, item);
        }
        done([...groups.values()]);
      };
    });
  }

  // An event includes all its conditions. Never delete an unselected event,
  // even if a new tab began caching it while the confirmation dialog was open.
  async function remove(ids) {
    const selected = new Set(ids);
    await transaction([...feeds, catalog], 'readwrite', (tx, done) => {
      const summaries = tx.objectStore(catalog);
      const request = summaries.getAllKeys();
      request.onsuccess = () => {
        for (const key of request.result) {
          if (!selected.has(key[0])) continue;
          for (const feed of feeds) tx.objectStore(feed).delete(key);
          summaries.delete(key);
        }
        done(true);
      };
    });
    changes?.postMessage('changed');
  }

  return { access, list, remove, changes };
})();
