/**
 * Chuẩn hóa tên file xuất DXF / PDF / ZIP theo quy ước xưởng EUSTEEL Hải Phòng:
 * - Xuất lẻ 1 mục: V<soLSX>-<soMuc>-<DDMM>.dxf / .pdf (VD: V10016-33-0512.pdf)
 * - Xuất gộp cả LSX: V<soLSX>-<DDMM>.dxf / .pdf (VD: V10016-0512.pdf)
 * - Xuất trải tấm Kiểu B:
 *   + File ZIP: V<soLSX>-Nesting-<DDMM>.zip
 *   + File DXF từng tấm: V<soLSX>_<t>mm_Tam<n>_<DDMM>.dxf
 *   + File PDF sơ đồ trải tấm: V<soLSX>-Nesting-<DDMM>.pdf
 * - Cho phép để trống LSX hoặc Mục số: tự động loại bỏ phần trống, không dính dấu '-'/'_' thừa.
 */

function sanitizeOptionalToken(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_.-]+/g, '').replace(/^[-_]+|[-_]+$/g, '');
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

/** Tên file DXF riêng cho 1 tấm tôn trong gói Nesting Kiểu B: V<LSX>_<t>mm_Tam<n>_<DDMM>.dxf */
export function buildNestingSheetDxfFilename(
  lsx: string,
  thickness: number,
  sheetNumber: number,
  date: Date = new Date(),
): string {
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  const thk = String(Number(thickness.toFixed(2))).replace('.', 'p');
  const prefix = cleanLsx ? `V${cleanLsx}` : 'V';
  return `${prefix}_${thk}mm_Tam${sheetNumber}_${ddmm}.dxf`;
}

/** Tên file ZIP hoặc PDF cho bộ Trải tấm Nesting */
export function buildNestingArchiveFilename(
  lsx: string,
  ext: 'zip' | 'pdf',
  date: Date = new Date(),
): string {
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  return cleanLsx ? `V${cleanLsx}-Nesting-${ddmm}.${ext}` : `V-Nesting-${ddmm}.${ext}`;
}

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
