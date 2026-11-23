// ============================================================
// CMOS - AI Assistant Table Export Utility (Excel-compatible CSV)
// ============================================================

import { AiTableData } from './ai-assistant-types';

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Protect against spreadsheet formula injection (=, +, -, @, tab, CR)
  const safeStr = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safeStr)) {
    return `"${safeStr.replace(/"/g, '""')}"`;
  }
  return safeStr;
}

export function exportAiTableToExcelCsv(table: AiTableData, filenameBase?: string): void {
  if (!table || !Array.isArray(table.columns) || table.columns.length === 0) return;

  const headerLine = table.columns.map(escapeCsvCell).join(',');
  const rowLines = (table.rows || []).map((row) =>
    table.columns.map((_, colIdx) => escapeCsvCell(row[colIdx])).join(',')
  );

  // UTF-8 BOM ensures Microsoft Excel opens Indonesian characters & columns cleanly
  const csvContent = '\uFEFF' + [headerLine, ...rowLines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const now = new Date();
  const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

  const slug = (filenameBase || table.title || 'cmoms-ai-export')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug || 'cmoms-ai-export'}-${dateStamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
