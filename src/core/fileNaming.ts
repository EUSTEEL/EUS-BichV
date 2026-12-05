/**
 * Chuẩn hóa tên file xuất DXF / PDF theo quy ước xưởng EUSTEEL Hải Phòng:
 * - Xuất lẻ 1 mục: V<soLSX>-<soMuc>-<DDMM>.dxf / .pdf (VD: V10016-33-0512.pdf)
 * - Xuất gộp cả LSX: V<soLSX>-<DDMM>.dxf / .pdf (VD: V10016-0512.pdf)
 */

function sanitizeToken(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_.-]+/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

export function formatDateDDMM(date: Date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}${mm}`;
}

export function buildSingleExportFilename(
  lsx: string,
  itemNo: string,
  ext: 'dxf' | 'pdf',
  date: Date = new Date(),
): string {
  const cleanLsx = sanitizeToken(lsx, '0000');
  const cleanItem = sanitizeToken(itemNo, '1');
  const ddmm = formatDateDDMM(date);
  return `V${cleanLsx}-${cleanItem}-${ddmm}.${ext}`;
}

export function buildBatchExportFilename(
  lsx: string,
  ext: 'dxf' | 'pdf',
  date: Date = new Date(),
): string {
  const cleanLsx = sanitizeToken(lsx, '0000');
  const ddmm = formatDateDDMM(date);
  return `V${cleanLsx}-${ddmm}.${ext}`;
}

/** Tải xuống Blob trên trình duyệt */
export function triggerFileDownload(content: Blob | string, filename: string, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
