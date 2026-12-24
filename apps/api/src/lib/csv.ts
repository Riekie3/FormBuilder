// Spreadsheets run cells starting with = + - @ as formulas, and these values
// come from anonymous visitors — prefix a quote so they stay text. Plain
// numbers (including negative ones) and phone numbers are left alone.
function neutralize(value: string): string {
  return /^[=+\-@\t\r]/.test(value) && !/^[+-]?[\d\s().-]+$/.test(value) ? `'${value}` : value;
}

function escapeCell(value: string): string {
  const safe = neutralize(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: string[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(escapeCell).join(","));
  // The BOM makes Excel read the file as UTF-8.
  return "\uFEFF" + lines.join("\r\n");
}
