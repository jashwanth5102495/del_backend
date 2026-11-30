/** Escape a value for RFC 4180 CSV. */
function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv<T extends Record<string, unknown>>(rows: T[], columns?: { key: keyof T & string; header: string }[]): string {
  const cols = columns ?? (rows[0] ? Object.keys(rows[0]).map((key) => ({ key: key as keyof T & string, header: key })) : []);
  const header = cols.map((c) => escapeCell(c.header)).join(",");
  const body = rows.map((row) => cols.map((c) => escapeCell(row[c.key])).join(",")).join("\n");
  return `${header}\n${body}`;
}
