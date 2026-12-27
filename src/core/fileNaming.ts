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

import type { AnyFlangeParams, NestedSheet, NestingResult, Phase1FlangeId, ThanhVUParams } from './types';

export type ExportProductPrefixCode = 'V' | 'U' | 'ThanhV' | 'ThanhU' | 'TT' | 'V_tron';

export const EXPORT_PREFIX_ORDER: readonly ExportProductPrefixCode[] = [
  'V',
  'U',
  'ThanhV',
  'ThanhU',
  'TT',
  'V_tron',
] as const;

export type FlangeTypeDescriptor =
  | Phase1FlangeId
  | { flangeType: Phase1FlangeId; params?: AnyFlangeParams };

export function getProductPrefixCode(
  flangeType: Phase1FlangeId,
  params?: AnyFlangeParams,
): ExportProductPrefixCode {
  if (flangeType === 'thanh-v-u') {
    return (params as ThanhVUParams | undefined)?.barShape === 'u' ? 'ThanhU' : 'ThanhV';
  }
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

export type FlangeTypesInput =
  | readonly FlangeTypeDescriptor[]
  | FlangeTypeDescriptor
  | null
  | undefined;

export function resolveExportProductPrefix(flangeTypes?: FlangeTypesInput): string {
  if (!flangeTypes) return 'V';
  const list = Array.isArray(flangeTypes) ? flangeTypes : [flangeTypes];
  if (list.length === 0) return 'V';

  const present = new Set<ExportProductPrefixCode>();
  for (const entry of list as readonly FlangeTypeDescriptor[]) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      present.add(getProductPrefixCode(entry));
    } else if (entry.flangeType) {
      present.add(getProductPrefixCode(entry.flangeType, entry.params));
    }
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
  const needsDash =
    prefix.includes('-') ||
    prefix.includes('_') ||
    prefix === 'ThanhV' ||
    prefix === 'ThanhU';
  return needsDash ? `${prefix}-${token}` : `${prefix}${token}`;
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

/** Chuẩn hóa mã gốc cho tên file Trải tấm: dùng số LSX đã làm sạch hoặc `BanVe` nếu trống */
function resolveNestingSheetBaseToken(lsx: string): string {
  const cleanLsx = sanitizeOptionalToken(lsx);
  return cleanLsx || 'BanVe';
}

/** Tên file .CNC riêng cho 1 tấm tôn Trải tấm: `<LSX>_#<n>.cnc` (hoặc `BanVe_#<n>.cnc` nếu chưa nhập LSX) */
export function buildNestingSheetCncFilename(lsx: string, sheetNumber: number): string {
  const base = resolveNestingSheetBaseToken(lsx);
  const idx = Math.max(1, Math.round(Number.isFinite(sheetNumber) ? sheetNumber : 1));
  return `${base}_#${idx}.cnc`;
}

/** Tên file .DXF phụ kiểm tra CAD cho 1 tấm tôn Trải tấm: `<LSX>_#<n>.dxf` (hoặc `BanVe_#<n>.dxf` nếu chưa nhập LSX) */
export function buildNestingSheetDxfFilename(
  lsx: string,
  _thickness?: number,
  sheetNumber = 1,
  _date: Date = new Date(),
  _flangeTypes?: FlangeTypesInput,
): string {
  const base = resolveNestingSheetBaseToken(lsx);
  const idx = Math.max(1, Math.round(Number.isFinite(sheetNumber) ? sheetNumber : 1));
  return `${base}_#${idx}.dxf`;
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
