# How PolyScope loads a market

## Where the code runs

```text
Polymarket tab                       Extension background
  app.js → history.js ─┐
           holdings.js ┴→ client.js ── port ──→ background.js → api.js → Polymarket
                                                     │
                                               database.js
                                                     │
                                                 IndexedDB
                                                     │
Settings tab                         options.js → database.js
```

The content script owns the chart, both data loaders and their live state. The background handles authorized network requests and cache operations. The settings page reads and clears the same extension database directly. The browser can restart the background between requests.

[build.cjs](build.cjs) assembles two private JavaScript scopes. In the content script, `PolyScopeAPI.request` sends a message through [client.js](extension/client.js). In the background, the same name refers to the HTTP implementation in [api.js](src/api.js). Only the background performs network requests.

Both builds use Manifest V3. Chromium loads `background.js` as a service worker. Firefox and Safari load it as an event page. Only the `background` declaration in `manifest.json` differs between the packages.

## From navigation to the first candle

1. [scope.js](src/scope.js) checks the top-level site. [start.js](extension/start.js) loads preferences from `storage.local` before the first render. Invalid settings fall back individually to [defaults](src/preferences.js).
2. [app.js](src/app.js) watches DOM changes and browser navigation. On a non-English event page, `scan()` leaves the native chart in place and shows one dismissible reminder. It checks the URL prefix and the page’s `lang` attribute. On English event pages, it locates each native chart. A `Panel` inserts the switch and chart into separate shadow roots. Choosing Original restores the native display.
3. `Panel.open()` shares one event request per route. The event supplies the condition ID for the displayed market and the outcome token IDs. A generation counter prevents a late response from opening a closed panel.
4. `Registry.acquire()` in [history.js](src/history.js) gives that market two loaders. Multiple panels for the same condition in one tab share them. The chart and Holdings progress independently.
5. The chart can render cached or partially downloaded rows. It considers the range complete once the loader covers it, verifies freshness and reports no rejected rows. Holdings publishes only after the market trade history and current positions both succeed.

When the last panel releases a market, the registry waits 1.5 seconds before pausing requests. This lets a replacement panel reuse the in-flight work. The registry retains up to three idle markets in memory. Evicting one leaves its disk cache intact.

## Network requests

[background.js](extension/background.js) accepts one operation per port from this extension's top-level Polymarket content script. It rebuilds the URL from permitted fields. A disconnected port aborts a pending fetch.

| Request  | Host and path                                               | What the response supplies                                  |
| -------- | ----------------------------------------------------------- | ----------------------------------------------------------- |
| Event    | `gamma-api.polymarket.com/events/slug/{slug}`               | Event metadata, markets and tokens                          |
| Chart    | `data-api.polymarket.com/v2/trades` with `taker_only=true`  | Executions counted once from the taker feed                 |
| Holdings | `data-api.polymarket.com/v2/trades` with `taker_only=false` | Maker and taker trades needed to replay purchases and sales |
| Balances | `data-api.polymarket.com/v2/positions` with `status=OPEN`   | Current shares by wallet and token                          |

Each data request repeats `condition`, `limit`, `filter_type=TOKENS` and `filter_amount=0.000001`. Follow-up pages include a cursor. The all-participant feed has no reliable role marker for the chart to extract exactly the taker rows. Mixing it into Volume would risk counting both sides of the same execution.

### First visit

- **Chart** starts with 1,000 rows per page. [loadChunk](src/core.js) reads up to 20 pages per call. The loader calls it again until a row is strictly older than the requested start or the server returns `has_more=false`. It retains the whole boundary page and the cursor. A shorter horizon reuses those rows. A longer one can resume from that cursor.
- **Holdings** begins the open-position and market-trade walks in parallel after checking its cache. The first history walk requests all available pages. Positions start from the newest page on each refresh. Each walk has a 100-page limit. Exceeding it raises an error. Request starts are spaced at least 110 ms apart within the Holdings loader.
- A repeated cursor or an empty page claiming more results stops pagination. Invalid chart executions increment the rejected count and prevent a clean checkpoint. Invalid Holdings records stop publication of the new snapshot.

### Return visits and live updates

A loader validates its saved history once. The chart checks bounds, ordering and cursor state. Holdings validates the records and their order, then fetches current positions again. A missing or unusable cache triggers a network load.

A visible, open chart schedules a refresh each second. Each loader skips overlapping work. A hidden tab or detached chart skips new polls. The interval describes when work may start. Actual data freshness depends on network latency and indexing.

Each history refresh begins at the newest page and works back through the previous checkpoint minus five minutes. For a checkpoint at 12:00, the next refresh covers 11:55 onward. It continues past all executions timestamped exactly 11:55:00. This catches recently delayed rows. Older corrections can still be missed.

The loader estimates the next page size from the number of rows seen in that overlap, adds headroom and rounds to a multiple of 100 between 100 and 1,000. The estimate controls request size. The time boundary and server cursor determine completion.

Only a complete overlap replaces the previous window. Equal-looking fills can legitimately occur more than once. The code preserves their count and order instead of deduplicating by transaction hash. Unchanged rows retain their array identity so the renderer can reuse previous results.

A transient network or HTTP failure permits up to three additional attempts at the same URL. Delays default to 2, 4 and 8 seconds. A numeric `Retry-After` is capped at 30 seconds. The chart and Holdings retry failed loads after 5 and 10 seconds respectively. A failed positions request leaves the last published Holdings snapshot on screen. A completed history download can still be cached.

## Chart accounting

[core.js](src/core.js) stores execution times in Unix seconds, prices as dollar fractions and sizes in shares. Scheduling uses milliseconds. For a timeframe of `n` seconds, the candle starts at `floor(time / n) × n`. A fill at the next boundary belongs to the next candle.

The feed arrives newest first. Aggregation reads it in reverse to recover chronological order, including the sequence within each second. The first and last selected-token prices set open and close. The extremes set high and low. Each eligible row adds one fill, `size` shares and `price × size` dollars. Combining outcomes can populate a volume bar even when the selected token has no price in that interval.

[chart.js](src/chart.js) fits the price axis to visible candles. Holdings supplies a fallback range when no visible prices exist. [inspector.js](src/inspector.js) filters already loaded rows, computes totals and renders only visible rows plus a small margin. Pinning freezes the chart readouts and blue histogram while the loaders continue.

## Holdings reconciliation

[holdings.js](src/holdings.js) groups current positions by wallet, then gives each holder the market's trades in chronological order. Each successful refresh publishes positions and market history together. The two responses can represent different moments.

1. **Check coverage.** The initial history walk records an estimated lower bound of its start time minus 1,095 days. If any known `first_entry_at` predates that bound, all current positions of that wallet in this market remain unpriced.
2. **Replay each token.** Each purchase creates a lot with a price and share quantity. A sale reduces all lots proportionally, consumes the oldest first under FIFO, or consumes the newest first under LIFO. A sale that exceeds reconstructed inventory by more than 0.00011 shares invalidates that token for this replay.
3. **Check the current balance.** The permitted difference is `max(0.00011, abs(current_size) × 10⁻⁹)` shares. A larger mismatch excludes the wallet's entire balance for that token from the price bars. A small rounding difference is spread across the remaining lots.
4. **Aggregate by outcome.** Blue bars sum accepted lots across holders. The label shows `100 × (total shares − unpriced shares) / total shares`, rounded down to one decimal place. With no shares the label shows a dash. Coverage measures how much could be assigned a price. The allocation method still makes these prices estimates.

Transfers, splits and merges are not replayed as separate operations. A balance discrepancy alone cannot identify which action caused it. Changing the visible chart horizon does not shorten Holdings history.

For orange bars, `remaining()` matches the selected candle's buys by wallet, token, timestamp, price, size and transaction hash. Matching groups must have equal counts in both feeds. Ambiguous matches contribute no orange quantity. Orange bars never rescale the blue histogram.

## Storage and deletion

[database.js](extension/database.js) opens `polyscope` with IndexedDB schema version 1. Every store uses the compound key `[eventId, conditionId]`. One event can have several market conditions.

| Store             | Contents                                                                            |
| ----------------- | ----------------------------------------------------------------------------------- |
| `chartHistory`    | Serialized taker rows, time bounds, pagination state and page count                 |
| `holdingsHistory` | Serialized maker and taker rows, history floor and check time                       |
| `checkpoints`     | Event metadata, a market ticket and each feed's byte count, write ID and check time |

The first read reserves a market ticket even before any history exists. [client.js](extension/client.js) sends large histories through a port in ordered string fragments. A final object marks the operation or the reply. The receiving context joins the fragments before processing the payload.

A full save writes the history and its summary in one transaction. Acknowledgement follows the commit. The chart tracks a revision number and Holdings tracks the saved row array. A new or expanded chart can save immediately. Routine saves of changed data are normally spaced one minute apart.

If rows are unchanged, `touch` can advance the check time without rewriting the history. It checks the feed's write ID first. When another tab has replaced the rows, the old ID fails and the loader schedules a full write. A failed commit never marks the current rows as saved.

Settings reads the small checkpoint records, groups by event and sums UTF-8 bytes of the two history payloads. A reserved market can show zero bytes. **Last checked** uses the latest saved check time across its feeds and markets. One MB is 1,000,000 bytes. Database overhead, compression and live memory are outside this measurement.

Clearing events removes their histories and checkpoints together. The deleted ticket prevents old loaders from recreating the entries on the next poll. A fresh loader can reserve a new ticket. Settings refreshes on focus and receives committed changes through `BroadcastChannel` where available.

Preferences use the extension's `storage.local` under `polyscope.preferences`. Clearing history leaves them intact. Current positions and computed profiles remain in memory.
