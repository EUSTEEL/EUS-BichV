/**
 * Chuẩn hóa tên file xuất DXF / PDF / ZIP theo quy ước xưởng EUSTEEL Hải Phòng:
 * - Tiền tố họ sản phẩm (4 mã đơn giản, ghép đa họ theo thứ tự cố định V → U → TT → V_tron):
 *   + `V`: Bích V chuẩn (V3/V4/V5), V8, Bích V tùy chọn
 *   + `U`: Bích U
 *   + `TT`: Tai V, Tai U, Tai Treo tùy chọn
 *   + `V_tron`: Vành V tròn
 *   + Đa họ: ghép bằng `-` theo thứ tự cố định (VD: `V-U`, `U-TT`, `V-U-TT-V_tron`).
 * - Xuất lẻ 1 mục: <Prefix><soLSX>-<soMuc>-<DDMM>.dxf / .pdf (mã có `_`/`-` nối thêm `-` trước LSX/Mục)
 * - Xuất gộp cả LSX: <Prefix><soLSX>-<DDMM>.dxf / .pdf
 * - Xuất trải tấm Kiểu B:
 *   + File ZIP: <Prefix><soLSX>-Nesting-<DDMM>.zip
 *   + File DXF từng tấm: <Prefix><soLSX>_<t>mm_Tam<n>_<DDMM>.dxf
 *   + File PDF sơ đồ trải tấm: <Prefix><soLSX>-Nesting-<DDMM>.pdf
 * - Cho phép để trống LSX hoặc Mục số: tự động loại bỏ phần trống, không dính dấu '-'/'_' thừa.
 */

import type { NestedSheet, NestingResult, Phase1FlangeId } from './types';

export type ExportProductPrefixCode = 'V' | 'U' | 'TT' | 'V_tron';

export const EXPORT_PREFIX_ORDER: readonly ExportProductPrefixCode[] = [
  'V',
  'U',
  'TT',
  'V_tron',
] as const;

export function getProductPrefixCode(flangeType: Phase1FlangeId): ExportProductPrefixCode {
  if (flangeType === 'bich-u-vuong') return 'U';
  if (flangeType === 'vanh-v-tron') return 'V_tron';
  if (
    flangeType === 'tai-treo-v' ||
    flangeType === 'tai-treo-u' ||
    flangeType === 'tai-treo-tuy-chon'
  ) {
    return 'TT';
  }
  return 'V';
}

export type FlangeTypesInput = readonly Phase1FlangeId[] | Phase1FlangeId | null | undefined;

export function resolveExportProductPrefix(flangeTypes?: FlangeTypesInput): string {
  if (!flangeTypes) return 'V';
  const list = Array.isArray(flangeTypes) ? flangeTypes : [flangeTypes];
  if (list.length === 0) return 'V';

  const present = new Set<ExportProductPrefixCode>();
  for (const ft of list) {
    if (ft) present.add(getProductPrefixCode(ft));
  }
  if (present.size === 0) return 'V';

  return EXPORT_PREFIX_ORDER.filter((code) => present.has(code)).join('-');
}

export function getSheetFlangeTypes(sheet: Pick<NestedSheet, 'placements'>): Phase1FlangeId[] {
  return sheet.placements.map((pl) => pl.flangeType);
}

export function getNestingFlangeTypes(nesting: Pick<NestingResult, 'sheets'>): Phase1FlangeId[] {
  const out: Phase1FlangeId[] = [];
  for (const sheet of nesting.sheets) {
    for (const pl of sheet.placements) {
      out.push(pl.flangeType);
    }
  }
  return out;
}

function joinPrefixAndToken(prefix: string, token: string): string {
  if (!token) return prefix;
  return prefix.includes('-') || prefix.includes('_') ? `${prefix}-${token}` : `${prefix}${token}`;
}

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
  flangeTypes?: FlangeTypesInput,
): string {
  const prefix = resolveExportProductPrefix(flangeTypes);
  const cleanLsx = sanitizeOptionalToken(lsx);
  const cleanItem = sanitizeOptionalToken(itemNo);
  const ddmm = formatDateDDMM(date);

  const parts: string[] = [];
  if (cleanLsx) {
    parts.push(joinPrefixAndToken(prefix, cleanLsx));
    if (cleanItem) parts.push(cleanItem);
  } else if (cleanItem) {
    parts.push(joinPrefixAndToken(prefix, cleanItem));
  } else {
    parts.push(prefix);
  }
  parts.push(ddmm);

  return `${parts.join('-')}.${ext}`;
}

export function buildBatchExportFilename(
  lsx: string,
  ext: 'dxf' | 'pdf',
  date: Date = new Date(),
  flangeTypes?: FlangeTypesInput,
): string {
  const prefix = resolveExportProductPrefix(flangeTypes);
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  return `${joinPrefixAndToken(prefix, cleanLsx)}-${ddmm}.${ext}`;
}

/** Tên file DXF riêng cho 1 tấm tôn trong gói Nesting Kiểu B: <Prefix><LSX>_<t>mm_Tam<n>_<DDMM>.dxf */
export function buildNestingSheetDxfFilename(
  lsx: string,
  thickness: number,
  sheetNumber: number,
  date: Date = new Date(),
  flangeTypes?: FlangeTypesInput,
): string {
  const prefix = resolveExportProductPrefix(flangeTypes);
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  const thk = String(Number(thickness.toFixed(2))).replace('.', 'p');
  const head = joinPrefixAndToken(prefix, cleanLsx);
  return `${head}_${thk}mm_Tam${sheetNumber}_${ddmm}.dxf`;
}

/** Tên file ZIP hoặc PDF cho bộ Trải tấm Nesting */
export function buildNestingArchiveFilename(
  lsx: string,
  ext: 'zip' | 'pdf',
  date: Date = new Date(),
  flangeTypes?: FlangeTypesInput,
): string {
  const prefix = resolveExportProductPrefix(flangeTypes);
  const cleanLsx = sanitizeOptionalToken(lsx);
  const ddmm = formatDateDDMM(date);
  return `${joinPrefixAndToken(prefix, cleanLsx)}-Nesting-${ddmm}.${ext}`;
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
