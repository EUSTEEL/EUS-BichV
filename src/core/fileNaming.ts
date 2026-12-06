/**
 * Chuẩn hóa tên file xuất DXF / PDF theo quy ước xưởng EUSTEEL Hải Phòng:
 * - Xuất lẻ 1 mục: V<soLSX>-<soMuc>-<DDMM>.dxf / .pdf (VD: V10016-33-0512.pdf)
 * - Xuất gộp cả LSX: V<soLSX>-<DDMM>.dxf / .pdf (VD: V10016-0512.pdf)
 * - Cho phép để trống LSX hoặc Mục số: tự động loại bỏ phần trống, không dính dấu '-' thừa.
 */

function sanitizeOptionalToken(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_.-]+/g, '').replace(/^-+|-+$/g, '');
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
  const cleanLsx = sanitizeOptionalToken(lsx);
  const cleanItem = sanitizeOptionalToken(itemNo);
  const ddmm = formatDateDDMM(date);

  const parts: string[] = [];
  if (cleanLsx) {
    parts.push(`V${cleanLsx}`);
    if (cleanItem) parts.push(cleanItem);
  } else if (cleanItem) {
    parts.push(`V${cleanItem}`);
  } else {
    parts.push('V');
  }
  parts.push(ddmm);

  return `${parts.join('-')}.${ext}`;
}

export function buildBatchExportFilename(
  lsx: string,
  ext: 'dxf' | 'pdf',
  date: Date = new Date(),
): string {
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  return cleanLsx ? `V${cleanLsx}-${ddmm}.${ext}` : `V-${ddmm}.${ext}`;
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
