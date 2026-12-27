# Currencies and exchange rates

Gold supports USD, BRL and JPY. USD and BRL use two minor-unit decimals; JPY is whole yen.

- The base currency is configurable in Settings. Net worth, reports, dashboard totals, and the
  income plan are reported in it.
- Every account has its own currency, and records carry the currency of their account.
- A transfer between accounts with different currencies requires an explicit amount for both
  legs, so no transfer assumes a 1:1 rate.
- Exchange rates are entered manually in Settings as units per 1 USD. The USD rate is fixed at
  1; the BRL rate is required and the JPY rate is optional. Each entered rate must be a positive
  number with at most six decimal places.
- Settings stores dated FX observations for currency pairs. The rate is target units per one
  base unit, with exactly six decimal places and one observation per pair and date. The source
  can be manual, official or estimated. A conversion uses the latest direct or inverse
  observation on or before its date. If there is no direct pair, it uses USD legs and flags
  any missing leg that falls back to the current manual rate. Older observations use USD as
  their base. Conversion rounds once to the target minor unit, with ties away from zero.
- Reports and posted spending forecasts use the transaction date. Balance and portfolio
  valuations use the valuation date, and scheduled forecast flows use their occurrence date.
  Reports show the rates used and flag current-setting fallbacks. Editing the current rate
  leaves conversions with complete dated history unchanged.
- A transaction may override a specific pair with target units per one source unit, up to eight
  decimal places. The override also applies in the inverse direction for that pair. Other pairs
  continue to use observations or the marked current-rate fallback. Transfer account balances
  always use the explicitly recorded amounts on each leg.
- Loading a demo account sets the exchange rates to the demo defaults (USD 1, BRL 5.4, JPY 150)
  so the generated amounts are consistent. The previous store is backed up first, so earlier
  rates are preserved in that backup.
- Gold does not look up exchange rates or investment prices.
