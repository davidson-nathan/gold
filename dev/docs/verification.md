# Verification

Run `pnpm run verify` for lint, formatting, server, Electron and renderer tests, and Vue SFC compilation checks. Checks run in order and stop at the first failure with a nonzero exit code.

The generated financial boundary tests use fixed seeds and explicit dates. They cover signed rounding ties, safe integer limits, currency transfers, Gregorian month ends, daylight-saving changes, report totals and CSV escaping.

## Electron smoke

Run `pnpm run smoke` separately. It builds the renderer and starts Electron with an isolated temporary user-data directory. Linux requires `xvfb-run` for a headless run, or a working display with `GOLD_SMOKE_ALLOW_DISPLAY=1`. The Electron binary must be installed. The smoke creates a sample book, saves a transaction, checks CSV and book exports, and verifies a report PDF. Its profile and screenshots are stored together in the temporary directory and removed by the smoke runner on completion.

For an existing isolated renderer build, set `GOLD_SMOKE_RENDERER_DIR` to its absolute directory and run `node scripts/smoke-electron.mjs`. Set `GOLD_SMOKE_BINARY` only when testing a packaged executable that contains its own renderer.

On slow CI hosts, set `GOLD_SMOKE_TIMEOUT_MS` between 90000 and 600000 to allow additional startup and tour time.

Set `GOLD_SMOKE_WORKFLOW_ONLY=1` for the focused book, transaction and export workflow without the full route tour.
