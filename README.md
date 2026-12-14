# PolyScope

PolyScope adds a candlestick chart to the **Graph** tab on Polymarket. It shows trading volume, fill counts and an estimate of the acquisition prices of shares still held. It reads public market data. It never connects to a wallet or submits an order.

## Run locally

From the project root, build the extension with Node.js 22 or later.

```sh
node build.cjs
```

The build uses only Node's standard library. It creates `dist/` with a Manifest V3 extension. The folder contains everything the browser needs. Rebuilding replaces its contents.

| Browser                                                                                                       | Load the development build                                                                                                             |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [Chromium](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)       | Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `dist/`.                                   |
| [Firefox](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)             | Open `about:debugging`, choose **This Firefox → Load Temporary Add-on** and select `dist/manifest.json`.                               |
| [Safari on macOS](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension) | In **Settings → Developer**, choose **Add Temporary Extension** and select `dist/`. Safari removes it when you quit or after 24 hours. |

Chromium has an automated [browser test](tests/storage.chromium.cjs). The Firefox and Safari instructions describe temporary development installs. This project does not include a signed store release.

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

## Project

- [Architecture](ARCHITECTURE.md) follows a chart from page navigation through data loading, calculation and storage.
- [Development](CONTRIBUTING.md) covers source files, tests, browser checks and releases.
- [Privacy](PRIVACY.md) lists permissions, public requests and locally stored data.

PolyScope is independent of Polymarket. Copyright © 2026 PolyScope contributors. Distributed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`), without warranty. **Settings → License and source** provides the license text and the exact code needed to rebuild that installation.
