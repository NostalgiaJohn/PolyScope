# Developing PolyScope

## Build and test

Use Node.js 22 or later. The build and unit tests use only Node's standard library. Run these commands from the project root.

```sh
node build.cjs
node --test tests/*.test.cjs
```

The build replaces `dist/` for Chromium and `dist-firefox-safari/` for Firefox and Safari. Keep edits in the source directories. Reload the extension in the browser's extension manager after rebuilding, then reload the Polymarket tab.

To run the Chromium test or format the project, install the pinned development tools with npm.

```sh
npm ci
npx playwright-core install chromium
npm test
npm run test:browser
npm run format:check
```

`npm test` rebuilds before running the unit suite. `npm run test:browser` creates a temporary Chromium profile, loads the unpacked extension and intercepts page and API requests with local fixtures. It exercises the language reminder, content script, background, native IndexedDB, storage controls, stale writes, preferences and a local source download. It does not measure live API latency.

## Where to make a change

| Task                                          | Start here                                                                                                                                             | Check with                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Manifest, bundle order or source distribution | [build.cjs](build.cjs), [about.html](extension/about.html)                                                                                             | [build tests](tests/build.test.cjs)                                            |
| Page activation and layout                    | [scope.js](src/scope.js), [app.js](src/app.js), [layout.js](src/layout.js)                                                                             | [navigation](tests/navigation.test.cjs), [layout](tests/scope-layout.test.cjs) |
| Request transport                             | [client.js](extension/client.js), [background.js](extension/background.js), [api.js](src/api.js)                                                       | [API tests](tests/api.test.cjs), Chromium                                      |
| Pagination, overlap and chart accounting      | [core.js](src/core.js), [history.js](src/history.js)                                                                                                   | [core](tests/core.test.cjs), [history](tests/history.test.cjs)                 |
| Pricing and selected buys                     | [holdings.js](src/holdings.js)                                                                                                                         | [Holdings tests](tests/holdings.test.cjs)                                      |
| Chart and inspection                          | [chart.js](src/chart.js), [inspector.js](src/inspector.js), [styles.css](src/styles.css)                                                               | [chart](tests/chart.test.cjs), [inspector](tests/inspector.test.cjs)           |
| Preferences, theme and timeframe              | [start.js](extension/start.js), [preferences.js](src/preferences.js), [ui.js](src/ui.js)                                                               | [preferences](tests/preferences.test.cjs), [UI](tests/ui.test.cjs)             |
| Event storage and deletion                    | [database.js](extension/database.js), [options.js](extension/options.js), [options.html](extension/options.html), [options.css](extension/options.css) | [Chromium test](tests/storage.chromium.cjs)                                    |
| Timing and page sizes                         | [config.js](src/config.js)                                                                                                                             | History and Holdings tests                                                     |

The [architecture guide](ARCHITECTURE.md) explains the boundaries between these files. Keep comments close to decisions that are easy to break, such as how two equal-looking fills remain distinct or why a deleted event rejects a stale writer.

## Browser checks

1. Load the matching browser build in a clean test profile. Open a localized event and follow the English link. Check that the same market opens, then reach a second event from Home without a full reload. Confirm one switch appears for each native chart.
2. Switch outcomes and time horizons. Check that the price scale fits the visible candles. Pin a candle, sort its fills and press Esc. The readouts should resume following the pointer.
3. Open **Manage storage**. Check a multi-market event, reload it and compare the saved sizes. Clear that event while a chart is open. Verify that another event's data and your preferences remain intact.
4. For performance work, record cold and warm visits to the same market and range. Mark chart coverage, live verification and Holdings publication separately. Identify the browser, build and data source with each result.

## Prepare a release

Set the version in [package.json](package.json). Keep the lockfile in sync. Run the formatter check, unit tests and Chromium test. Confirm the manifest lists only the intended site and API permissions. Update [privacy disclosures](PRIVACY.md) when changing requests or saved data.

Each build contains `manifest.json`, the runtime, the AGPLv3 license and an offline `source/` tree. The build includes only the files it uses. The [rebuild test](tests/build.test.cjs) copies that source to an empty directory and compares its entire output with the installed files. Keep the license and matching source with the distributed build.

### GitHub Actions

[Build](.github/workflows/build.yml) checks formatting, runs the Node and Chromium tests, and packages the extension for pull requests, pushes to `main` and version tags. A manual run also produces a downloadable artifact. The build verifies that each ZIP matches its unpacked directory and keeps the artifact for 14 days.

When the checks on `main` pass, tag the tested commit. Run these commands from a clean, up-to-date `main` checkout after updating the version.

```sh
tag="v$(node -p "require('./package.json').version")"
git tag -a "$tag" -m "PolyScope $tag"
git push origin "$tag"
```

A pushed tag must match `v` followed by the exact version in `package.json`. Only a successful tag build runs the release job. It downloads the tested artifact, rechecks SHA-256 and publishes both ZIPs and their checksums on [GitHub Releases](https://github.com/NostalgiaJohn/PolyScope/releases). The workflow does not sign or submit builds to browser stores.

### Star history

[Star history](.github/workflows/stars.yml) checks the repository's aggregate star count on a new star, once a day and on manual runs. It updates [the daily series](docs/stars.csv) and [the chart](docs/star-history.svg) only when the series changes. The daily check also catches removed stars. The chart begins with the first observation. The workflow uses the repository token and sends no private data to an external chart service.
