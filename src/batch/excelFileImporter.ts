import * as XLSX from 'xlsx';
import { parseExcelPaste, type ParsedPasteResult } from './excelPasteParser';

/**
 * Đọc ArrayBuffer file Excel (.xlsx / .xls) và phân tích sheet đầu tiên
 * thành danh sách mục cắt EUS-BichV (hỗ trợ cả tiêu đề 17 cột v2.1 và v2.2).
 */
export function parseExcelWorkbookArrayBuffer(
  buf: ArrayBuffer,
  defaultLsx = '',
  startIndex = 1,
): ParsedPasteResult {
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    return { items: [], errors: ['File Excel không có trang tính (sheet) nào.'] };
  }
  const ws = wb.Sheets[firstSheetName];
  if (!ws) {
    return { items: [], errors: ['Không thể đọc dữ liệu từ sheet đầu tiên.'] };
  }

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  const tsvLines = rawRows
    .filter((row) => Array.isArray(row) && row.some((c) => String(c ?? '').trim().length > 0))
    .map((row) =>
      row
        .map((cell) =>
          String(cell ?? '')
            .replace(/\t+/g, ' ')
            .replace(/\r?\n/g, ' ')
            .trim(),
        )
        .join('\t'),
    );

  if (tsvLines.length === 0) {
    return { items: [], errors: ['Sheet Excel trống, không có dòng dữ liệu nào.'] };
  }

  return parseExcelPaste(tsvLines.join('\n'), startIndex, defaultLsx);
}

/**
 * Đọc File object (.xlsx, .xls, .csv, .tsv) từ `<input type="file" />`.
 */
export async function parseExcelWorkbookFile(
  file: File,
  defaultLsx = '',
  startIndex = 1,
): Promise<ParsedPasteResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = await file.text();
    return parseExcelPaste(text, startIndex, defaultLsx);
  }
  const buf = await file.arrayBuffer();
  return parseExcelWorkbookArrayBuffer(buf, defaultLsx, startIndex);
}
