// Export the preview snapshot currently shown to the user.
function cell(value) {
  let text = value == null ? '' : String(value);
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) || text.startsWith(' ')
    ? '"' + text.replaceAll('"', '""') + '"'
    : text;
}

export function customReportCsv(report) {
  const measures = report.definition.measures;
  const sections = [
    ['Cell', report.cells],
    ['Subtotal', report.subtotals],
    ['Row total', report.rowTotals],
    ['Column total', report.columnTotals],
    ['Grand total', report.totals],
  ];
  const rows = [
    [
      'Section',
      'From',
      'To',
      'Filters',
      'Currency policy',
      'Rows',
      'Columns',
      'Currency',
      ...measures,
      'Denominator',
    ],
  ];
  for (const [section, entries] of sections) {
    for (const entry of entries) {
      rows.push([
        section,
        report.range.from,
        report.range.to,
        JSON.stringify(report.filters),
        report.currencyPolicy.description,
        entry.row.map((v) => v.label).join(' / '),
        entry.column.map((v) => v.label).join(' / '),
        entry.currency,
        ...measures.map((m) => entry.values[m]),
        entry.denominator,
      ]);
    }
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
