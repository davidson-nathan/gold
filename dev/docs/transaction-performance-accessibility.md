# Transaction performance and accessibility

## Transaction lists

The transaction view requests 200 records at a time and renders the visible rows plus five rows of overscan on each side. Row heights are measured as they change. Filtering, sorting and pagination remain server-authoritative. Changing the query aborts the previous request and ignores late responses. The paginated list option uses the previous 50-row layout and is available for assistive technology or when a full page of rows is preferable.

Scroll positions and measured heights are retained in a bounded, in-memory cache of 32 query pages. The server still holds and sorts the ledger in memory; the renderer never requests the entire ledger for this view. CSV export retains its existing server-side behavior.

## Accessibility checks

Shared dialogs trap focus, close on Escape and restore focus to the trigger or main content when the trigger has disappeared. Form errors are associated with their controls. Navigation includes a skip link, settings sections identify their content, and charts offer expandable data tables. Motion preferences disable chart animation and smooth scrolling. Forced-color styles preserve visible controls and focus indicators.

The Chromium audit exercises keyboard skip navigation and dialog dismissal, inspects accessibility trees for transactions, settings and reports, and emulates reduced motion, forced colors and 200% zoom. Run `scripts/audit-accessibility.mjs` with `GOLD_AUDIT_DIR` set to a new empty task-owned directory and `CHROME_BIN` set to a Chromium executable if needed. The audit creates a browser profile and a demo book in that directory. A real screen reader and physical multi-monitor hardware were not available for verification.

## Measurements

The opt-in renderer benchmark runs against 30,000 synthetic transactions. Run `GOLD_BENCHMARK=1 vitest run test/renderer/transaction-list-benchmark.test.js --pool=threads --maxWorkers=1 --disableConsoleIntercept --reporter=verbose`. It compares the 50-row paginated table with the windowed 200-record page. Timings are local jsdom measurements and vary with machine load. Process heap includes the synthetic ledger and test runtime, so it is not an isolated renderer memory measurement.

One run on 2026-12-27 produced the following results.

| Measurement             | Paginated | Windowed |
| ----------------------- | --------: | -------: |
| Server selection        |  17.19 ms | 13.72 ms |
| Initial mount           | 200.88 ms | 43.14 ms |
| Scroll event            |   2.07 ms | 39.55 ms |
| Initially rendered rows |        50 |       14 |
| Rows after scrolling    |        50 |       19 |

The paginated scroll event does not replace rows, while the windowed event updates the DOM. The measured process heap was 74.3 MiB. The earlier baseline run measured 18.71 ms for selection, 177.15 ms for mounting and 1.6 ms for scrolling the 50-row table. These measurements do not establish native browser frame rates or an isolated memory saving.
