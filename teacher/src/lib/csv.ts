/** Escape one CSV cell, neutralizing spreadsheet formula injection. */
export function escapeCsvCell(value: string | number): string {
  // Real numbers (including negative scores) are data, not formulas:
  // never prefix them with an apostrophe.
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '');
  // A signed percentage ("-5%") is a score, not a formula.
  const isSignedPercent = /^[+-]\d+(\.\d+)?%$/.test(text.trim());
  // Formula injection can hide behind leading spaces/tabs (" =2+2",
  // "\t@SUM(...)"); spreadsheets trim those before evaluating.
  if (!isSignedPercent && /^[\s]*[=+\-@|%]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Build a CSV document. Prefixed with a UTF-8 BOM so Excel detects the
 * encoding instead of mangling non-Latin names (e.g. Bengali).
 */
export function buildCsv(rows: Array<Array<string | number>>): string {
  return '\uFEFF' + rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
