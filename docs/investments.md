# Investments

Savings goals earmark cash for a purpose. Debt goals track liabilities in the ledger. Investments
remain in Investments, where holdings, prices and returns are tracked separately. Savings and debt
estimates do not assume investment returns.

A holding belongs to an investment account and inherits that account's currency. Its records
are product terms, lots, events, dated valuations and activities.

- **Purchases and sales**: each purchase creates a dated lot. Sales consume the oldest
  available lots first, including fractional units. Purchase fees enter cost basis and
  sale fees reduce proceeds. A full sale archives the holding while retaining its history.
  Editing or deleting a trade replays later events and rejects overselling.
- **Dividends**: record the payment date, gross amount and withholding. The net payment
  enters the investment account once. An optional linked purchase uses the proceeds
  for reinvestment. Investment events can be exported as CSV.
- **Legacy books**: the version 4 upgrade preserves original cash activities and converts
  their position effects into events. Where the original opening lots are unavailable,
  Gold records an explicitly labelled opening position using the legacy average cost.
  This estimate can differ from the original historical tax basis. The upgrade creates
  a recoverable pre-upgrade backup.

- **Values**: every value carries a basis. It is actual when all required inputs are recorded and
  dated, estimated when an assumption or fallback was used, and unavailable when an input is
  missing. An estimate is labelled with its as-of date, assumptions and warnings, and an
  unavailable value shows no amount instead of zero.
- **Returns**: economic gain excludes external contributions and withdrawals. Time-weighted
  return needs a valuation at every flow boundary, money-weighted return needs dated flows, and
  FX decomposition needs historical rates for both the start and end dates. Each shows
  unavailable, with a reason, when its inputs are missing.
