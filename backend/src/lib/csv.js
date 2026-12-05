/**
 * Thin CSV read/write helpers so the rest of the codebase deals in plain
 * arrays of row objects, never a CSV library directly. Numeric-looking
 * columns are left as strings on read except where a caller explicitly
 * needs a number (pandas auto-infers dtypes; this doesn't, so callers must
 * coerce the specific fields they use - see adapters for where that happens).
 */
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';

export function parseInvoicesCsv(csvText) {
  return parse(csvText, { columns: true, skip_empty_lines: true });
}

export function readInvoicesCsv(filePath) {
  return parseInvoicesCsv(fs.readFileSync(filePath, 'utf-8'));
}

/** Whether the file already on disk uses Windows line endings. pandas
 * writes \r\n on Windows, so the generated datasets do. */
function usesCrlf(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(4096);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytes).includes('\r\n');
  } finally {
    fs.closeSync(fd);
  }
}

export function writeInvoicesCsv(filePath, rows) {
  // Keep the file's existing line endings. Rewriting a \r\n file with \n
  // changes no data, but makes git report every one of its thousands of
  // lines as modified, hiding the one row that was actually added.
  const csvText = stringify(rows, {
    header: true,
    record_delimiter: usesCrlf(filePath) ? 'windows' : 'unix',
  });
  fs.writeFileSync(filePath, csvText);
}
