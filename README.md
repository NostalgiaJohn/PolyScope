# PolyScope

[![Build](https://github.com/NostalgiaJohn/PolyScope/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/NostalgiaJohn/PolyScope/actions/workflows/build.yml)
[![Download the latest release](docs/badges/release.svg)](https://github.com/NostalgiaJohn/PolyScope/releases/latest)
[![Manifest V3](docs/badges/manifest.svg)](#installation)
[![AGPLv3](docs/badges/license.svg)](LICENSE)
[![Star history](docs/badges/stars.svg)](#star-history)

**Candlesticks, volume, fills and estimated holdings in Polymarket’s Graph tab.** Switch between the original chart and PolyScope without leaving the market. PolyScope reads public data and never connects to a wallet or submits an order.

[![David Lisnard’s Yes market in PolyScope, with hourly candles, volume, fills and a holdings profile](docs/lisnard-chart.png)](https://polymarket.com/event/next-french-presidential-election/will-david-lisnard-win-the-2027-french-presidential-election)

### Why look at both volume and fills?

In the [Next French Presidential Election](https://polymarket.com/event/next-french-presidential-election) event, open **David Lisnard → Graph → PolyScope**. Select **Yes**, the **1W** range and a **1h** timeframe. With **Volume** set to **USD** and **Combine Yes + No** off, the chart counts taker executions on Yes.

In the snapshot above, **7 fills traded more dollars than the next 41**. Click either candle to see the individual trades behind it.

| 10 Dec 2026 · UTC | Open → Close  | Fills | Taker buys | Taker sells |     Volume |
| ----------------- | ------------- | ----: | ---------: | ----------: | ---------: |
| 10:00–11:00       | 39.3¢ → 37.1¢ |     7 |     $62.19 |  $31,151.77 | $31,213.96 |
| 11:00–12:00       | 37.0¢ → 40.8¢ |    41 | $28,203.37 |     $573.93 | $28,777.30 |

![The 11:00 UTC candle pinned with 41 taker fills, buy and sell totals, and orange remaining-share estimates](docs/lisnard-fills.png)

The **11:00** candle is pinned here. The orange bars estimate that **31.97K shares** bought that hour were still held at capture time, using proportional allocation. Blue bars include all priced holdings for the selected outcome.

_Captured in Chromium on 14 Dec 2026 at 17:13 UTC from the [David Lisnard market](https://polymarket.com/event/next-french-presidential-election/will-david-lisnard-win-the-2027-french-presidential-election). The seven-day window contained 1,101 Yes fills worth $286,887.57. The live window moves with time._

## Installation

**Set Polymarket’s language to English.** PolyScope reads the English labels on the outcome and time range controls. On a localized event page, use the link under the event title to open the same market in English.

Choose the ZIP for your browser under **Assets** in [the latest release](https://github.com/NostalgiaJohn/PolyScope/releases/latest). Extract it and locate the folder containing `manifest.json`. Each ZIP has a matching `.sha256` checksum.

| Browser                                         | Release file                          | Local build            |
| ----------------------------------------------- | ------------------------------------- | ---------------------- |
| Chrome, Edge, Brave and other Chromium browsers | `PolyScope-Chromium-vX.Y.Z.zip`       | `dist/`                |
| Firefox and Safari                              | `PolyScope-Firefox-Safari-vX.Y.Z.zip` | `dist-firefox-safari/` |

To build both folders from source, run `node build.cjs` in the project root with Node.js 22 or later.

| Browser                                                                                                       | Load the extension                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Chromium](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)       | Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the extension folder.                                   |
| [Firefox](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)             | Open `about:debugging`, choose **This Firefox → Load Temporary Add-on** and select `manifest.json` in the extension folder.                         |
| [Safari on macOS](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension) | In **Settings → Developer**, choose **Add Temporary Extension** and select the extension folder. Safari removes it when you quit or after 24 hours. |

Chromium has an automated [browser test](tests/storage.chromium.cjs). The Firefox and Safari instructions describe temporary development installs. This project does not include a signed store release.

To update an unpacked Chromium install, replace the files in the same folder and click **Reload** on the PolyScope card in `chrome://extensions`.

Enable one copy of PolyScope at a time. Reload any open Polymarket tabs, open an event and select a market's **Graph** tab. On a multi-market event, expand the contract you want to inspect.

## Read the chart

| Control                        | What it changes                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **Original / PolyScope**       | Switch views in the same Graph area.                                                                        |
| Polymarket's outcome and range | Select Yes or No and the history to display.                                                                |
| **Timeframe**                  | Set the duration of one candle. Use the menu, arrow keys or scroll wheel.                                   |
| **Settings**                   | Choose USD or shares, combine both outcomes for volume and fills, or change the Holdings allocation method. |
| Axis scroll / double-click     | Zoom around the pointer or reset that axis. **Fit** resets all axes.                                        |
| Candle click                   | Pin the chart readouts and inspect the fills. Select a column heading to sort. Close with **×** or **Esc**. |

Each candle uses the first, highest, lowest and last taker execution prices for the selected outcome. **Volume** adds traded shares or the dollar amount of each execution. **Fills** counts executions. A single order can produce several fills. Buy and Sell describe the taker's action on that outcome.

**Combine Yes + No** includes both tokens in volume and fills. Candle prices and Holdings still follow the selected token. Totals cover the selected time range of one market. The event may contain other markets.

### Holdings

Blue bars group open shares by estimated acquisition price. Orange bars estimate how many shares bought in the pinned candle are still held. Hover over a price level to read the quantity. Zooming the price axis can refine the bins to 0.1¢.

Suppose one holder buys 100 Yes shares at 20¢ and another 100 at 40¢, then sells 100. The allocation method decides which purchases remain.

| Method                  | Remaining at 20¢ | Remaining at 40¢ |
| ----------------------- | ---------------: | ---------------: |
| Proportional (default)  |               50 |               50 |
| FIFO, oldest sold first |                0 |              100 |
| LIFO, newest sold first |              100 |                0 |

**Priced** measures how many open shares PolyScope could assign to price levels. If the reconstructed balance is 100 but the reported balance is 99, all 99 shares remain unpriced. The [reconciliation rules](ARCHITECTURE.md#holdings-reconciliation) explain when this happens.

## Manage cached data

Select the toolbar icon or **Settings → Manage storage**. Search by event title or slug. Each row counts the saved chart and Holdings histories of every market in that event. Sizes show the bytes in the saved data. Browser disk usage can differ.

Use the trash icon for one event, **Clear selected** for checked events or **Clear all** with an empty search. Confirm the deletion or press **Esc** to cancel. Clearing history preserves preferences. Open charts can keep displaying in-memory data. Reloading an event starts a fresh download.

## Star history

[![GitHub stars recorded over time](docs/star-history.svg)](docs/stars.csv)

[GitHub Actions](.github/workflows/stars.yml) records the total when it changes, with one entry per UTC day at most. Only aggregate counts are stored.

## Project

- [Architecture](ARCHITECTURE.md) follows a chart from page navigation through data loading, calculation and storage.
- [Development](CONTRIBUTING.md) covers source files, tests, browser checks and releases.
- [Privacy](PRIVACY.md) lists permissions, public requests and locally stored data.

PolyScope is independent of Polymarket. Copyright © 2026 PolyScope contributors. Distributed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`), without warranty. **Settings → License and source** provides the license text and the exact code needed to rebuild that installation.
