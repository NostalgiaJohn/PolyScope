# PolyScope privacy and permissions

PolyScope runs in the browser. It has no analytics service, account system or application server. It reads the displayed market and public Polymarket data. It never needs a private key or a wallet connection.

## Access

| Permission or site                                            | Purpose                                                                                                                                                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `https://polymarket.com/*` and `https://www.polymarket.com/*` | Detect event navigation, check the site language, read the selected outcome and range, and mount the chart. Starting on the home page lets PolyScope follow a transition to an event without a reload. |
| `https://gamma-api.polymarket.com/*`                          | Resolve an event slug to its markets and token IDs.                                                                                                                                                    |
| `https://data-api.polymarket.com/*`                           | Read public trades and open positions for a market.                                                                                                                                                    |
| `storage`                                                     | Save chart preferences in the extension's local browser profile.                                                                                                                                       |

The [background script](extension/background.js) allows only public event, trade and position requests. It constructs each URL from validated fields. Requests omit credentials and refuse redirects. Polymarket receives ordinary network information, including the IP address and the requested event slug or market condition ID. The extension never requests a wallet's full trading history.

## Local data

The extension's IndexedDB database stores event titles, slugs, IDs, checkpoints and market histories. Trade records can contain public wallet addresses, transaction hashes, outcome tokens, sides, times, prices and quantities. The event list can reveal which markets this browser profile has loaded.

Open position snapshots, estimated price distributions and pinned inspection state stay in the tab's memory. The extension saves view, timeframe, volume, outcome-combination and allocation preferences under `polyscope.preferences` in extension-local storage.

## Retention and deletion

PolyScope sets no automatic history expiration. The browser can evict storage. To remove history, open **Manage storage**, select events and confirm the deletion. This removes saved trade histories and checkpoints for those events while preserving chart settings. Open tabs can keep copies in memory until closed or reloaded. Reopening an event can cache it again.

The [storage implementation](extension/database.js) and [data flow](ARCHITECTURE.md#storage-and-deletion) describe the records and how deletion affects active tabs.
