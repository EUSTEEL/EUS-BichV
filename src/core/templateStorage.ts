import {
  createWizardStateFromItem,
  getProductDisplayLabel,
  isVMaterialFlangeType,
  type WizardState,
} from './drawingWizard';
import {
  ensurePcDirectoryPermission,
  getSavedPcDirectoryEntry,
  INDEXEDDB_LOCATION_PREFIX,
  isFileSystemAccessSupported,
  resolvePcSubDirectoryHandle,
  type HistoryDirectoryHandleLike,
  type HistoryFileHandleLike,
} from './historyStorage';
import {
  formatCleanNumber,
  formatHoleSpecShort,
  hasActiveCustomEdgeHoles,
} from './holeDistribution';
import { isAccessoryId, isRectFlangeId, isStandaloneBarId } from './thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DrawingTemplateRecord,
  FlangeItemMeta,
  GlobalSettings,
  HistoryStorageBackend,
  Phase1FlangeId,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  TemplateBarSpec,
  TemplateCircularSpec,
  TemplateQuickBatchRow,
  TemplateRectSpec,
  TemplateSaveOutcome,
  TemplateSpecParams,
  TemplateSpecWarningCode,
  TemplateTaiSpec,
  ThanhVUParams,
  VanhVTronParams,
  VMaterial,
} from './types';
import { formatVMaterialLabel } from './vMaterial';

export const TEMPLATE_SCHEMA_VERSION = 1 as const;
export const TEMPLATE_BUNDLE_VERSION = 1 as const;
export const TEMPLATE_SUBDIR_NAME = 'MauHayDung';
export const TEMPLATE_IDB_NAME = 'EUS_BICHV_TEMPLATES_DB';
export const TEMPLATE_IDB_VERSION = 1;
const TEMPLATES_STORE = 'templates';

export const DEFAULT_TEMPLATE_CATEGORIES = [
  'Ống thường',
  'Chống cháy EI',
  'Bích U',
  'Thanh V / U',
  'Vành tròn',
  'Tai treo',
  'Đặc biệt',
] as const;

const VALID_FLANGE_IDS = new Set<Phase1FlangeId>([
  'bich-v-vuong',
  'bich-v8',
  'bich-u-vuong',
  'bich-v-tuy-chon',
  'vanh-v-tron',
  'thanh-v-u',
  'tai-treo-v',
  'tai-treo-u',
  'tai-treo-tuy-chon',
]);

const WINDOWS_RESERVED_BASES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

export interface TemplateStorageAdapter {
  readonly backend: HistoryStorageBackend;
  readonly locationName: string;
  exists: (fileName: string) => Promise<boolean>;
  read: (fileName: string) => Promise<DrawingTemplateRecord | null>;
  save: (record: DrawingTemplateRecord) => Promise<void>;
  list: () => Promise<DrawingTemplateRecord[]>;
  remove: (fileName: string) => Promise<void>;
}

export interface BuildTemplateRecordInput {
  name: string;
  category?: string;
  pinned?: boolean;
  note?: string;
  sourceItem: BatchFlangeItem;
  existingTemplate?: DrawingTemplateRecord | null;
  now?: Date;
}

export interface TemplateStorageOptions {
  interactivePermission?: boolean;
  adapter?: TemplateStorageAdapter;
  pcHandleOverride?: HistoryDirectoryHandleLike | null;
  fallbackAdapter?: TemplateStorageAdapter;
}

export interface SaveTemplateOptions extends TemplateStorageOptions {
  overwrite?: boolean;
  now?: Date;
}

export interface TemplateBundlePayload {
  bundleVersion: 1;
  app: 'EUS-BichV';
  kind: 'templates';
  exportedAt: string;
  templates: DrawingTemplateRecord[];
}

export interface TemplateSpecDetailBadge {
  label: string;
  value: string;
}

// ============================================================================
// 1. HÀM THUẦN: Chuẩn hóa tên File Mẫu, chống trùng tên & gợi ý tên/nhóm
// ============================================================================

function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/** Chuẩn hóa tên mẫu thành tên file an toàn ASCII trên Windows/macOS/Linux (không kèm .json) */
export function sanitizeTemplateFileBase(rawName: string): string {
  const stripped = stripVietnameseDiacritics(rawName.trim())
    .replace(/\.json$/i, '')
    .replace(/[\x00-\x1f\x7f]+/g, '')
    .replace(/[<>:"/\\|?*·•,;/+\s]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

  if (!stripped) return '';
  const safeBase = WINDOWS_RESERVED_BASES.test(stripped) ? `${stripped}_Mau` : stripped;
  return safeBase.slice(0, 80).replace(/[-.]+$/g, '');
}

/** Tạo tên File Mẫu chuẩn hóa `<slug>.json` (trả về `''` nếu tên không hợp lệ) */
export function buildTemplateFileName(rawName: string): string {
  const base = sanitizeTemplateFileBase(rawName);
  return base ? `${base}.json` : '';
}

/** Khóa chuẩn hóa không phân biệt hoa/thường & dấu để phát hiện trùng tên nhất quán */
export function normalizeTemplateKey(rawNameOrFile: string): string {
  return sanitizeTemplateFileBase(rawNameOrFile).toLowerCase();
}

/** Gợi ý tên mẫu kế tiếp khi bị trùng (VD `V4 EI-60` -> `V4 EI-60 (2)` -> `V4 EI-60 (3)`) */
export function suggestNextTemplateName(
  rawName: string,
  existingNamesOrFiles: string[],
): string {
  const trimmed = rawName.trim() || 'Mẫu mới';
  const existingKeys = new Set(
    existingNamesOrFiles
      .map((n) => normalizeTemplateKey(n))
      .filter((k) => k.length > 0),
  );

  const match = trimmed.match(/^(.*?)\s*\((\d+)\)$/);
  const root = match && match[1]?.trim() ? match[1].trim() : trimmed;
  let seq = match ? Math.max(2, Number(match[2]) + 1) : 2;

  while (seq < 9999) {
    const candidate = `${root} (${seq})`;
    if (!existingKeys.has(normalizeTemplateKey(candidate))) {
      return candidate;
    }
    seq += 1;
  }
  return `${root} (${Date.now().toString(36)})`;
}

export function formatTemplateLocationLabel(
  backend: HistoryStorageBackend,
  locationName: string,
  fileName: string,
): string {
  const cleanLabel = fileName.replace(/\.json$/i, '').trim() || 'File Mẫu';
  if (backend === 'pc-folder') {
    const cleanDir = locationName.trim() || `Thư mục lưu trên máy tính\\${TEMPLATE_SUBDIR_NAME}`;
    return `${cleanDir}\\${cleanLabel}`;
  }
  return `${INDEXEDDB_LOCATION_PREFIX} — ${cleanLabel}`;
}

export function suggestTemplateCategoryFromItem(item: BatchFlangeItem): string {
  if (isAccessoryId(item.flangeType)) return 'Tai treo';
  if (item.flangeType === 'vanh-v-tron') return 'Vành tròn';
  if (item.flangeType === 'thanh-v-u') return 'Thanh V / U';
  if (item.flangeType === 'bich-u-vuong') return 'Bích U';
  const p = item.params as BichVParams;
  if (p.ductType && p.ductType !== 'normal') return 'Chống cháy EI';
  return 'Ống thường';
}

export function suggestTemplateNameFromItem(item: BatchFlangeItem): string {
  const product = getProductDisplayLabel(item.flangeType, item.params);
  const thk = `Dày ${formatCleanNumber(item.params.thickness)}`;

  if (item.flangeType === 'thanh-v-u') {
    const p = item.params as ThanhVUParams;
    const specTxt =
      p.barShape === 'u'
        ? `${formatCleanNumber(p.wingA)}x${formatCleanNumber(p.wingB)}xG${formatCleanNumber(p.lipG)}`
        : `${formatCleanNumber(p.wingA)}x${formatCleanNumber(p.wingB)}`;
    const parts: string[] = [product, specTxt, thk];
    if (p.rivet?.mode === 'rivet') parts.push('Tán đinh');
    return parts.join(' ');
  }

  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    const seg = p.segments > 1 ? ` ${p.segments} mảnh` : ' nguyên vành';
    return `${product} bản ${formatCleanNumber(p.rimWidth)} ${thk}${seg}`;
  }

  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return `${product} ${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}x${formatCleanNumber(p.W)} ${thk}`;
  }
  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return `${product} ${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)}x${formatCleanNumber(p.W)} ${thk}`;
  }
  if (item.flangeType === 'tai-treo-tuy-chon') {
    const p = item.params as TaiTreoTuyChonParams;
    return `${product} dáng ${p.baseShape.toUpperCase()} ${thk}`;
  }

  const p = item.params as BichVParams | BichUParams;
  const orient = p.orientation === 'inward' ? 'Quay Trong' : 'Quay Ngoài';
  const parts: string[] = [product];
  if (item.flangeType === 'bich-u-vuong') {
    const up = p as BichUParams;
    parts.push(`${formatCleanNumber(up.wingA)}x${formatCleanNumber(up.wingB)}xG${formatCleanNumber(up.lipG)}`);
    parts.push(up.closedCorners ? 'Kín góc' : 'Hở góc');
  } else if (item.flangeType === 'bich-v-tuy-chon') {
    parts.push(`${formatCleanNumber(p.wingA)}x${formatCleanNumber(p.wingB)}`);
  }
  parts.push(orient);
  if (p.ductType && p.ductType !== 'normal') {
    parts.push(p.ductType);
  }
  parts.push(thk);
  if (p.rivet?.mode === 'rivet') {
    parts.push('Tán đinh');
  }
  return parts.join(' ');
}

// ============================================================================
// 2. TRÍCH XUẤT QUY CÁCH (LOẠI BỎ L×W / D_in / bcd / SL / SỐ MỤC / LSX)
// ============================================================================

/** Loại bỏ hoàn toàn kích thước biến đổi (L, W, dIn, bcd) khỏi spec theo loại sản phẩm */
export function sanitizeTemplateSpec(
  flangeType: Phase1FlangeId,
  rawParams: Record<string, unknown>,
): TemplateSpecParams {
  const cloned = structuredClone(rawParams) as Record<string, unknown>;

  if (isRectFlangeId(flangeType)) {
    delete cloned.L;
    delete cloned.W;
    return cloned as unknown as TemplateRectSpec;
  }

  if (isStandaloneBarId(flangeType)) {
    delete cloned.L;
    delete cloned.mark;
    return cloned as unknown as TemplateBarSpec;
  }

  if (flangeType === 'vanh-v-tron') {
    delete cloned.dIn;
    delete cloned.bcd;
    return cloned as unknown as TemplateCircularSpec;
  }

  return cloned as unknown as TemplateTaiSpec;
}

/** Trích xuất 100% quy cách kỹ thuật từ 1 mục vẽ, loại sạch L×W, D_in, bcd, SL, số mục, LSX */
export function extractTemplateSpecFromItem(item: BatchFlangeItem): {
  flangeType: Phase1FlangeId;
  vMaterial?: VMaterial;
  spec: TemplateSpecParams;
} {
  const flangeType = item.flangeType;
  const spec = sanitizeTemplateSpec(
    flangeType,
    item.params as unknown as Record<string, unknown>,
  );
  const vMaterial =
    isVMaterialFlangeType(flangeType, item.params) && item.meta.vMaterial
      ? item.meta.vMaterial
      : undefined;

  return {
    flangeType,
    ...(vMaterial ? { vMaterial } : {}),
    spec,
  };
}

/** Dựng đối tượng `DrawingTemplateRecord` hoàn chỉnh, không lưu cứng kích thước/SL/LSX/số mục */
export function buildDrawingTemplateRecord(
  input: BuildTemplateRecordInput,
): DrawingTemplateRecord {
  const cleanName = input.name.trim();
  const fileName = buildTemplateFileName(cleanName);
  if (!fileName) {
    throw new Error('Tên mẫu không hợp lệ. Vui lòng nhập ít nhất 1 ký tự chữ hoặc số.');
  }

  const now = input.now ?? new Date();
  const isoNow = now.toISOString();
  const extracted = extractTemplateSpecFromItem(input.sourceItem);
  const cleanCategory =
    (input.category ?? '').trim() || suggestTemplateCategoryFromItem(input.sourceItem);
  const cleanNote = (input.note ?? '').trim();

  return {
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    templateKey: normalizeTemplateKey(fileName),
    fileName,
    name: cleanName,
    category: cleanCategory,
    pinned: Boolean(input.pinned ?? input.existingTemplate?.pinned ?? false),
    ...(cleanNote ? { note: cleanNote } : {}),
    flangeType: extracted.flangeType,
    ...(extracted.vMaterial ? { vMaterial: extracted.vMaterial } : {}),
    spec: extracted.spec,
    usageCount: input.existingTemplate?.usageCount ?? 0,
    createdAt: input.existingTemplate?.createdAt ?? isoNow,
    updatedAt: isoNow,
    lastUsedAt: input.existingTemplate?.lastUsedAt ?? null,
  };
}

/** Phát hiện cảnh báo nhẹ cho mẫu có tọa độ lỗ tự do cố định, chia đoạn không đều cố định hoặc vết khấu X cố định */
export function detectTemplateWarnings(
  template: DrawingTemplateRecord,
): TemplateSpecWarningCode[] {
  if (isStandaloneBarId(template.flangeType)) {
    const spec = template.spec as TemplateBarSpec;
    const warnings: TemplateSpecWarningCode[] = [];
    if (spec.holes?.enabled && spec.holes.customEdgeHoles) {
      const hasFree = Object.values(spec.holes.customEdgeHoles).some(
        (ov) => ov?.mode === 'free' && (ov.freeHoles?.length ?? 0) > 0,
      );
      if (hasFree) warnings.push('fixed-free-holes');
    }
    if (Array.isArray(spec.freeNotches) && spec.freeNotches.some((n) => n.anchor === 'x')) {
      warnings.push('fixed-free-notches');
    }
    return warnings;
  }

  if (!isRectFlangeId(template.flangeType)) return [];
  const spec = template.spec as TemplateRectSpec;
  const warnings: TemplateSpecWarningCode[] = [];

  if (spec.holes?.enabled && spec.holes.customEdgeHoles) {
    const hasFree = Object.values(spec.holes.customEdgeHoles).some(
      (ov) => ov?.mode === 'free' && (ov.freeHoles?.length ?? 0) > 0,
    );
    if (hasFree) {
      warnings.push('fixed-free-holes');
    }
  }

  const split = spec.moduleSplit;
  if (split) {
    const unevenL = split.count > 1 && Array.isArray(split.customLengths) && split.customLengths.length > 0;
    const unevenW =
      (split.countW ?? 1) > 1 &&
      Array.isArray(split.customLengthsW) &&
      split.customLengthsW.length > 0;
    if (unevenL || unevenW) {
      warnings.push('uneven-module-split');
    }
  }

  return warnings;
}

export function getTemplateProductLabel(template: DrawingTemplateRecord): string {
  if (template.flangeType === 'bich-v-vuong') {
    const sp = template.spec as TemplateRectSpec;
    if (sp.wingA === 30 && sp.wingB === 30) return 'V3';
    if (sp.wingA === 50 && sp.wingB === 50) return 'V5';
    return 'V4';
  }
  return getProductDisplayLabel(
    template.flangeType,
    template.spec as unknown as AnyFlangeParams,
  );
}

/** Tóm tắt chi tiết quy cách kỹ thuật của mẫu để hiển thị trên thẻ & thanh khóa Cách 1 */
export function formatTemplateSpecDetails(
  template: DrawingTemplateRecord,
): TemplateSpecDetailBadge[] {
  const details: TemplateSpecDetailBadge[] = [];

  if (template.flangeType === 'thanh-v-u') {
    const sp = template.spec as TemplateBarSpec;
    if (sp.barShape === 'u') {
      details.push({
        label: 'Dáng & Cánh',
        value: `Thanh U ${formatCleanNumber(sp.wingA)}×${formatCleanNumber(sp.wingB)}×G${formatCleanNumber(sp.lipG)} mm`,
      });
    } else {
      details.push({
        label: 'Dáng & Cánh',
        value: `Thanh V ${formatCleanNumber(sp.wingA)}×${formatCleanNumber(sp.wingB)} mm`,
      });
    }
    details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
    if (sp.barShape === 'v' && template.vMaterial && template.vMaterial !== 'default') {
      details.push({ label: 'Vật liệu V', value: formatVMaterialLabel(template.vMaterial) });
    }
    const fabParts: string[] = [
      sp.rivet?.mode === 'rivet'
        ? `Tán đinh Ø${formatCleanNumber(sp.rivet.diameter)}`
        : 'Hàn',
      sp.bendNotch?.enabled ? 'Khấu chấn' : 'Không khấu chấn',
    ];
    const chEnds = (sp.endChamfers?.left?.enabled ? 1 : 0) + (sp.endChamfers?.right?.enabled ? 1 : 0);
    if (chEnds > 0) fabParts.push(chEnds === 2 ? 'Vát 2 đầu' : 'Vát 1 đầu');
    if (sp.freeNotches?.length) fabParts.push(`${sp.freeNotches.length} vết khấu`);
    details.push({ label: 'Gia công', value: fabParts.join(' · ') });

    let holeVal = 'Không đột';
    if (sp.holes?.enabled) {
      const bodyTxt = formatHoleSpecShort(sp.holes.bodyHole);
      if (sp.holes.cornerHolesOnly) {
        holeVal = `Chỉ 2 lỗ góc (${bodyTxt})`;
      } else {
        const modeLbl =
          sp.holes.mode === 'center-out'
            ? 'Từ tâm ra biên'
            : sp.holes.mode === 'custom'
              ? 'Theo yêu cầu'
              : sp.holes.mode === 'center-one'
                ? '1 lỗ giữa'
                : 'Tiêu chuẩn';
        const extras: string[] = [bodyTxt, modeLbl];
        if (sp.holes.skipCornerHoles) extras.push('Bỏ lỗ góc');
        if (hasActiveCustomEdgeHoles(sp.holes)) extras.push('Tùy chỉnh lỗ');
        if (sp.holeEdgeOffset !== null) {
          extras.push(`Tim lỗ cách mép ${formatCleanNumber(sp.holeEdgeOffset)} mm`);
        }
        holeVal = extras.join(' · ');
      }
    }
    details.push({ label: 'Đột lỗ', value: holeVal });
    return details;
  }

  if (template.flangeType === 'vanh-v-tron') {
    const sp = template.spec as TemplateCircularSpec;
    details.push({ label: 'Bản vành', value: `${formatCleanNumber(sp.rimWidth)} mm` });
    details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
    if (template.vMaterial && template.vMaterial !== 'default') {
      details.push({ label: 'Vật liệu V', value: formatVMaterialLabel(template.vMaterial) });
    }
    details.push({
      label: 'Chia mảnh',
      value: sp.segments > 1 ? `${sp.segments} mảnh Lego (khe ${formatCleanNumber(sp.legoClearance)} mm)` : 'Nguyên vành (1 mảnh)',
    });
    details.push({
      label: 'Đột lỗ',
      value: sp.holesEnabled
        ? `${formatHoleSpecShort(sp.holeSpec)}${sp.holeCount ? ` · ${sp.holeCount} lỗ` : ' · Tự chia'}`
        : 'Không đột',
    });
    return details;
  }

  if (template.flangeType === 'tai-treo-v') {
    const sp = template.spec as TaiTreoVParams;
    details.push({
      label: 'Kích thước tai',
      value: `L1 ${formatCleanNumber(sp.L1)} + L2 ${formatCleanNumber(sp.L2)} · Rộng ${formatCleanNumber(sp.W)} mm`,
    });
    details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
    details.push({
      label: 'Đột lỗ',
      value: sp.holesEnabled ? formatHoleSpecShort(sp.holeSpec) : 'Không đột',
    });
    return details;
  }

  if (template.flangeType === 'tai-treo-u') {
    const sp = template.spec as TaiTreoUParams;
    details.push({
      label: 'Kích thước tai',
      value: `L1 ${formatCleanNumber(sp.L1)} + L2 ${formatCleanNumber(sp.L2)} + L3 ${formatCleanNumber(sp.L3)} · Rộng ${formatCleanNumber(sp.W)} mm`,
    });
    details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
    details.push({
      label: 'Đột lỗ',
      value: sp.holesEnabled ? formatHoleSpecShort(sp.holeSpec) : 'Không đột',
    });
    return details;
  }

  if (template.flangeType === 'tai-treo-tuy-chon') {
    const sp = template.spec as TaiTreoTuyChonParams;
    const lenTxt =
      sp.baseShape === 'u'
        ? `L1 ${formatCleanNumber(sp.L1)} + L2 ${formatCleanNumber(sp.L2)} + L3 ${formatCleanNumber(sp.L3)}`
        : `L1 ${formatCleanNumber(sp.L1)} + L2 ${formatCleanNumber(sp.L2)}`;
    details.push({ label: 'Dáng nền', value: sp.baseShape === 'u' ? 'Dáng U' : 'Dáng V' });
    details.push({ label: 'Kích thước tai', value: `${lenTxt} · Rộng ${formatCleanNumber(sp.W)} mm` });
    details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
    details.push({
      label: 'Lỗ đầu tai',
      value: sp.holesEnabled ? formatHoleSpecShort(sp.holeSpec) : 'Không đột',
    });
    details.push({
      label: 'Đinh tán cánh ôm',
      value: `${sp.tailRivets.count}×Ø${formatCleanNumber(sp.tailRivets.diameter)}`,
    });
    return details;
  }

  // Nhóm Bích chữ nhật
  const sp = template.spec as TemplateRectSpec;
  if (template.flangeType === 'bich-u-vuong') {
    const up = sp as Omit<BichUParams, 'L' | 'W'>;
    details.push({
      label: 'Cánh & Gờ',
      value: `${formatCleanNumber(up.wingA)}×${formatCleanNumber(up.wingB)}×G${formatCleanNumber(up.lipG)} · ${up.closedCorners ? 'Kín 4 góc' : 'Hở 4 góc'}`,
    });
  } else {
    details.push({
      label: 'Cánh A×B',
      value: `${formatCleanNumber(sp.wingA)}×${formatCleanNumber(sp.wingB)} mm`,
    });
  }

  details.push({ label: 'Độ dày', value: `${formatCleanNumber(sp.thickness)} mm` });
  if (template.vMaterial && template.vMaterial !== 'default') {
    details.push({ label: 'Vật liệu V', value: formatVMaterialLabel(template.vMaterial) });
  }
  details.push({
    label: 'Chiều quay',
    value: sp.orientation === 'inward' ? 'Quay Trong' : 'Quay Ngoài',
  });
  if (template.flangeType === 'bich-v-vuong' || template.flangeType === 'bich-v-tuy-chon') {
    details.push({
      label: 'Hệ bích',
      value: sp.ductType === 'normal' ? 'Ống thường' : sp.ductType,
    });
  }

  const fabParts: string[] = [
    sp.rivet?.mode === 'rivet'
      ? `Tán đinh Ø${formatCleanNumber(sp.rivet.diameter)}`
      : 'Hàn',
  ];
  const splitL = sp.moduleSplit?.count ?? 1;
  const splitW = template.flangeType === 'bich-v-tuy-chon' ? (sp.moduleSplit?.countW ?? 1) : 1;
  if (splitL > 1 && splitW > 1) {
    fabParts.push(`Chia ${splitL}L × ${splitW}W`);
  } else if (splitL > 1) {
    fabParts.push(`Chia ${splitL} đoạn L`);
  } else if (splitW > 1) {
    fabParts.push(`Chia ${splitW} đoạn W`);
  }
  if (sp.outerBarMode && sp.outerBarMode !== 'auto') {
    fabParts.push(sp.outerBarMode === 'short' ? 'Cạnh ngắn phủ' : 'Cạnh dài phủ');
  }
  details.push({ label: 'Gia công', value: fabParts.join(' · ') });

  let holeVal = 'Không đột';
  if (sp.holes?.enabled) {
    const bodyTxt = formatHoleSpecShort(sp.holes.bodyHole);
    if (sp.holes.cornerHolesOnly) {
      holeVal = `Chỉ 4 lỗ góc (${bodyTxt})`;
    } else {
      const buildStepDetail = (label: string): string => {
        const parts: string[] = [
          `P=${sp.holes.customStep !== null && sp.holes.customStep !== undefined ? formatCleanNumber(sp.holes.customStep) : '?'}`,
        ];
        if (sp.holes.edgeMin !== null && sp.holes.edgeMin !== undefined) {
          parts.push(`Min=${formatCleanNumber(sp.holes.edgeMin)}`);
        }
        if (sp.holes.edgeMax !== null && sp.holes.edgeMax !== undefined) {
          parts.push(`Max=${formatCleanNumber(sp.holes.edgeMax)}`);
        }
        return `${label} (${parts.join(' · ')})`;
      };
      const modeLbl =
        sp.holes.mode === 'center-out'
          ? buildStepDetail('Từ tâm ra biên')
          : sp.holes.mode === 'custom'
            ? buildStepDetail('Theo yêu cầu')
            : sp.holes.mode === 'center-one'
              ? '1 lỗ giữa'
              : 'Tiêu chuẩn';
      const extras: string[] = [bodyTxt, modeLbl];
      if (sp.holes.skipCornerHoles) extras.push('Bỏ 4 lỗ góc');
      if (sp.holes.independentCornerHoles && !sp.holes.skipCornerHoles) {
        extras.push(`Lỗ góc ${formatHoleSpecShort(sp.holes.cornerHole)}`);
      }
      if (hasActiveCustomEdgeHoles(sp.holes)) extras.push('Tùy chỉnh cạnh');
      if (sp.holeEdgeOffset !== null) {
        extras.push(`Tim lỗ cách mép ${formatCleanNumber(sp.holeEdgeOffset)} mm`);
      }
      holeVal = extras.join(' · ');
    }
  }
  details.push({ label: 'Đột lỗ', value: holeVal });

  return details;
}

// ============================================================================
// 3. ÁP MẪU VÀO VẼ 1 MỤC (GIỮ "VẼ LÀ PHẢI CHỌN") & VẼ HÀNG LOẠT (CÁCH 1)
// ============================================================================

function materializeParamsFromTemplate(
  template: DrawingTemplateRecord,
  overrides: {
    L?: number;
    W?: number;
    dIn?: number;
    taiL1?: number | null;
    taiL2?: number | null;
    taiL3?: number | null;
  },
): AnyFlangeParams {
  if (isStandaloneBarId(template.flangeType)) {
    const base = structuredClone(template.spec as TemplateBarSpec);
    return {
      ...base,
      L: overrides.L ?? 1000,
    } satisfies ThanhVUParams;
  }

  if (isRectFlangeId(template.flangeType)) {
    const base = structuredClone(template.spec as TemplateRectSpec);
    return {
      ...base,
      L: overrides.L ?? 1000,
      W: overrides.W ?? 500,
    } as BichVParams | BichUParams;
  }

  if (template.flangeType === 'vanh-v-tron') {
    const base = structuredClone(template.spec as TemplateCircularSpec);
    return {
      ...base,
      dIn: overrides.dIn ?? 500,
      bcd: null,
    } satisfies VanhVTronParams;
  }

  const taiBase = structuredClone(template.spec as TemplateTaiSpec);
  if (template.flangeType === 'tai-treo-tuy-chon') {
    const ttc = taiBase as TaiTreoTuyChonParams;
    return {
      ...ttc,
      L1: overrides.taiL1 ?? ttc.L1,
      L2: overrides.taiL2 ?? ttc.L2,
      L3: overrides.taiL3 ?? ttc.L3,
    };
  }
  return taiBase;
}

/**
 * Dựng `WizardState` từ Mẫu hay dùng cho luồng `Vẽ 1 mục`:
 * - Nạp sẵn 100% quy cách kỹ thuật của mẫu.
 * - Để trống `L×W` (bích chữ nhật), `L` (thanh V/U rời) hoặc `dIn` (vành tròn), mở bước `dimensions`
 *   → giữ nguyên 100% triết lý "Vẽ là phải chọn".
 */
export function createWizardStateFromTemplate(
  template: DrawingTemplateRecord,
  keepLsx: string,
  settings: GlobalSettings,
): WizardState {
  const seedParams = materializeParamsFromTemplate(template, {});
  const syntheticItem: BatchFlangeItem = {
    id: '__template_seed__',
    flangeType: template.flangeType,
    meta: {
      lsx: keepLsx.trim(),
      itemNo: '',
      quantity: isAccessoryId(template.flangeType) ? 10 : 1,
      ...(isVMaterialFlangeType(template.flangeType, seedParams)
        ? { vMaterial: template.vMaterial ?? 'default' }
        : {}),
    },
    params: seedParams,
  };

  const state = createWizardStateFromItem(syntheticItem, keepLsx, settings);
  state.editingItemId = null;
  state.itemNo = '';
  state.note = '';
  state.quantity = isAccessoryId(template.flangeType) ? 10 : 1;

  if (isRectFlangeId(template.flangeType)) {
    state.L = null;
    state.W = null;
    state.expandedStep = 'dimensions';
  } else if (isStandaloneBarId(template.flangeType)) {
    state.L = null;
    state.expandedStep = 'dimensions';
  } else if (template.flangeType === 'vanh-v-tron') {
    state.dIn = null;
    state.bcd = null;
    state.expandedStep = 'dimensions';
  } else {
    state.expandedStep = template.flangeType === 'tai-treo-tuy-chon' ? 'dimensions' : null;
  }

  return state;
}

export function createEmptyQuickBatchRow(
  template: DrawingTemplateRecord,
  rowId: string,
  suggestedItemNo: string,
): TemplateQuickBatchRow {
  if (template.flangeType === 'tai-treo-tuy-chon') {
    const sp = template.spec as TaiTreoTuyChonParams;
    return {
      rowId,
      itemNo: suggestedItemNo,
      L: null,
      W: null,
      dIn: null,
      taiL1: sp.L1,
      taiL2: sp.L2,
      taiL3: sp.L3,
      quantity: 10,
      note: '',
    };
  }
  return {
    rowId,
    itemNo: suggestedItemNo,
    L: null,
    W: null,
    dIn: null,
    taiL1: null,
    taiL2: null,
    taiL3: null,
    quantity: isAccessoryId(template.flangeType) ? 10 : 1,
    note: '',
  };
}

/** Kiểm tra 1 dòng trong bảng nhập nhanh Cách 1 có đủ dữ liệu hợp lệ để tạo mục hay chưa */
export function validateQuickBatchRow(
  template: DrawingTemplateRecord,
  row: TemplateQuickBatchRow,
): { valid: boolean; reason?: string } {
  const qty = Math.round(Number(row.quantity) || 0);
  if (qty < 1 || qty > 9999) {
    return { valid: false, reason: 'SL phải từ 1 đến 9999.' };
  }

  if (isStandaloneBarId(template.flangeType)) {
    if (row.L === null) {
      return { valid: false, reason: 'Cần nhập chiều dài phôi L.' };
    }
    if (!Number.isFinite(row.L) || row.L < 40 || row.L > 12000) {
      return { valid: false, reason: 'Chiều dài L phải từ 40 đến 12000 mm.' };
    }
    return { valid: true };
  }

  if (isRectFlangeId(template.flangeType)) {
    if (row.L === null || row.W === null) {
      return { valid: false, reason: 'Cần nhập đủ L và W.' };
    }
    if (!Number.isFinite(row.L) || row.L < 80 || row.L > 12000) {
      return { valid: false, reason: 'Chiều dài L phải từ 80 đến 12000 mm.' };
    }
    if (!Number.isFinite(row.W) || row.W < 80 || row.W > 12000) {
      return { valid: false, reason: 'Chiều rộng W phải từ 80 đến 12000 mm.' };
    }
    return { valid: true };
  }

  if (template.flangeType === 'vanh-v-tron') {
    if (row.dIn === null) {
      return { valid: false, reason: 'Cần nhập ĐK trong.' };
    }
    if (!Number.isFinite(row.dIn) || row.dIn < 50 || row.dIn > 5000) {
      return { valid: false, reason: 'ĐK trong phải từ 50 đến 5000 mm.' };
    }
    return { valid: true };
  }

  if (template.flangeType === 'tai-treo-tuy-chon') {
    const sp = template.spec as TaiTreoTuyChonParams;
    const l1 = row.taiL1 ?? sp.L1;
    const l2 = row.taiL2 ?? sp.L2;
    const l3 = row.taiL3 ?? sp.L3;
    if (!Number.isFinite(l1) || l1 < 10 || l1 > 300) {
      return { valid: false, reason: 'L1 phải từ 10 đến 300 mm.' };
    }
    const minL2 = sp.baseShape === 'u' ? 2 : 10;
    if (!Number.isFinite(l2) || l2 < minL2 || l2 > 300) {
      return { valid: false, reason: `L2 phải từ ${minL2} đến 300 mm.` };
    }
    if (sp.baseShape === 'u' && (!Number.isFinite(l3) || l3 < 10 || l3 > 300)) {
      return { valid: false, reason: 'L3 phải từ 10 đến 300 mm.' };
    }
    return { valid: true };
  }

  return { valid: true };
}

/** Chuyển các dòng hợp lệ của bảng nhập nhanh Cách 1 thành danh sách `BatchFlangeItem[]` đẩy vào Vẽ Hàng Loạt */
export function buildBatchItemsFromTemplate(
  template: DrawingTemplateRecord,
  rows: TemplateQuickBatchRow[],
  options: {
    lsx: string;
    makeId: () => string;
  },
): BatchFlangeItem[] {
  const cleanLsx = options.lsx.trim();
  const out: BatchFlangeItem[] = [];

  for (const row of rows) {
    if (!validateQuickBatchRow(template, row).valid) continue;

    const cleanNote = row.note.trim();
    const params = materializeParamsFromTemplate(template, {
      L: row.L ?? undefined,
      W: row.W ?? undefined,
      dIn: row.dIn ?? undefined,
      taiL1: row.taiL1,
      taiL2: row.taiL2,
      taiL3: row.taiL3,
    });

    const meta: FlangeItemMeta = {
      lsx: cleanLsx,
      itemNo: row.itemNo.trim(),
      quantity: Math.max(1, Math.round(row.quantity || 1)),
      ...(cleanNote ? { note: cleanNote } : {}),
      ...(isVMaterialFlangeType(template.flangeType, params) &&
      template.vMaterial &&
      template.vMaterial !== 'default'
        ? { vMaterial: template.vMaterial }
        : {}),
    };

    out.push({
      id: options.makeId(),
      flangeType: template.flangeType,
      meta,
      params,
    });
  }

  return out;
}

// ============================================================================
// 4. SERIALIZE / PARSE FILE MẪU & XUẤT / NHẬP BỘ MẪU (100% TỪ PHỔ THÔNG)
// ============================================================================

export function serializeTemplateRecordJson(record: DrawingTemplateRecord): string {
  const cleanSpec = sanitizeTemplateSpec(
    record.flangeType,
    record.spec as unknown as Record<string, unknown>,
  );
  const cleanRecord: DrawingTemplateRecord = {
    ...record,
    spec: cleanSpec,
  };
  return JSON.stringify(cleanRecord, null, 2);
}

export function exportTemplatesBundleJson(
  templates: DrawingTemplateRecord[],
  now: Date = new Date(),
): string {
  const payload: TemplateBundlePayload = {
    bundleVersion: TEMPLATE_BUNDLE_VERSION,
    app: 'EUS-BichV',
    kind: 'templates',
    exportedAt: now.toISOString(),
    templates: templates.map((t) => ({
      ...structuredClone(t),
      spec: sanitizeTemplateSpec(t.flangeType, t.spec as unknown as Record<string, unknown>),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function normalizeParsedTemplateObject(
  raw: unknown,
  fallbackFileName?: string,
): { record: DrawingTemplateRecord | null; error: string | null } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { record: null, error: 'Cấu trúc File Mẫu không hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== TEMPLATE_SCHEMA_VERSION) {
    return {
      record: null,
      error: 'Phiên bản File Mẫu không được hỗ trợ.',
    };
  }
  if (
    typeof obj.flangeType !== 'string' ||
    !VALID_FLANGE_IDS.has(obj.flangeType as Phase1FlangeId)
  ) {
    return { record: null, error: 'File Mẫu thiếu loại sản phẩm hợp lệ.' };
  }
  if (!obj.spec || typeof obj.spec !== 'object' || Array.isArray(obj.spec)) {
    return { record: null, error: 'File Mẫu thiếu thông số quy cách kỹ thuật.' };
  }

  const flangeType = obj.flangeType as Phase1FlangeId;
  const rawName =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : fallbackFileName
        ? sanitizeTemplateFileBase(fallbackFileName)
        : '';

  const fileName =
    typeof obj.fileName === 'string' && buildTemplateFileName(obj.fileName)
      ? buildTemplateFileName(obj.fileName)
      : buildTemplateFileName(rawName || fallbackFileName || '');

  if (!fileName) {
    return { record: null, error: 'Không xác định được tên File Mẫu hợp lệ.' };
  }

  const name = rawName || sanitizeTemplateFileBase(fileName);
  const category =
    typeof obj.category === 'string' && obj.category.trim()
      ? obj.category.trim()
      : 'Khác';
  const nowIso = new Date().toISOString();
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim() ? obj.createdAt : nowIso;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt : createdAt;
  const lastUsedAt =
    typeof obj.lastUsedAt === 'string' && obj.lastUsedAt.trim() ? obj.lastUsedAt : null;

  const spec = sanitizeTemplateSpec(flangeType, obj.spec as Record<string, unknown>);
  const vMat =
    isVMaterialFlangeType(flangeType, spec as unknown as AnyFlangeParams) &&
    (obj.vMaterial === 'default' || obj.vMaterial === 'electro' || obj.vMaterial === 'hot-dip')
      ? (obj.vMaterial as VMaterial)
      : undefined;

  const note = typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined;

  const record: DrawingTemplateRecord = {
    schemaVersion: TEMPLATE_SCHEMA_VERSION,
    templateKey: normalizeTemplateKey(fileName),
    fileName,
    name,
    category,
    pinned: Boolean(obj.pinned),
    ...(note ? { note } : {}),
    flangeType,
    ...(vMat ? { vMaterial: vMat } : {}),
    spec,
    usageCount: Math.max(0, Math.floor(Number(obj.usageCount) || 0)),
    createdAt,
    updatedAt,
    lastUsedAt,
  };

  return { record, error: null };
}

export function parseTemplateRecordJson(
  text: string,
  fallbackFileName?: string,
): { record: DrawingTemplateRecord | null; error: string | null } {
  try {
    const parsed: unknown = JSON.parse(text);
    return normalizeParsedTemplateObject(parsed, fallbackFileName);
  } catch {
    return {
      record: null,
      error: 'Không thể đọc nội dung File Mẫu. Vui lòng kiểm tra lại tệp đã chọn.',
    };
  }
}

export function parseTemplateImportPayload(
  text: string,
  fallbackFileName?: string,
): { records: DrawingTemplateRecord[]; error: string | null } {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') {
      return { records: [], error: 'File Mẫu không hợp lệ.' };
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.bundleVersion === TEMPLATE_BUNDLE_VERSION && Array.isArray(obj.templates)) {
      const records: DrawingTemplateRecord[] = [];
      for (const rawItem of obj.templates) {
        const res = normalizeParsedTemplateObject(rawItem);
        if (res.record) records.push(res.record);
      }
      if (records.length === 0) {
        return { records: [], error: 'File Bộ mẫu không chứa mẫu hợp lệ nào.' };
      }
      return { records, error: null };
    }
    const single = normalizeParsedTemplateObject(parsed, fallbackFileName);
    if (single.error || !single.record) {
      return { records: [], error: single.error ?? 'File Mẫu không hợp lệ.' };
    }
    return { records: [single.record], error: null };
  } catch {
    return {
      records: [],
      error: 'Không thể đọc nội dung File Mẫu. Vui lòng kiểm tra lại tệp đã chọn.',
    };
  }
}

export function sortTemplatesDefault(
  records: DrawingTemplateRecord[],
): DrawingTemplateRecord[] {
  return [...records].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    const tA = Date.parse(a.updatedAt) || 0;
    const tB = Date.parse(b.updatedAt) || 0;
    if (tB !== tA) return tB - tA;
    return a.name.localeCompare(b.name, 'vi');
  });
}

// ============================================================================
// 5. KHO BỘ NHỚ TRÌNH DUYỆT RIÊNG CHO MẪU (EUS_BICHV_TEMPLATES_DB)
// ============================================================================

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openTemplatesDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('Trình duyệt không hỗ trợ bộ nhớ lưu trữ cục bộ.'));
      return;
    }
    const req = indexedDB.open(TEMPLATE_IDB_NAME, TEMPLATE_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TEMPLATES_STORE)) {
        db.createObjectStore(TEMPLATES_STORE, { keyPath: 'templateKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Không thể mở Bộ nhớ trình duyệt.'));
  });
}

async function idbGetTemplate(key: string): Promise<DrawingTemplateRecord | undefined> {
  const db = await openTemplatesDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readonly');
    const req = tx.objectStore(TEMPLATES_STORE).get(key);
    req.onsuccess = () => resolve(req.result as DrawingTemplateRecord | undefined);
    req.onerror = () => reject(req.error ?? new Error('Lỗi đọc mẫu từ Bộ nhớ trình duyệt.'));
    tx.oncomplete = () => db.close();
  });
}

async function idbGetAllTemplates(): Promise<DrawingTemplateRecord[]> {
  const db = await openTemplatesDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readonly');
    const req = tx.objectStore(TEMPLATES_STORE).getAll();
    req.onsuccess = () => resolve((req.result as DrawingTemplateRecord[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('Lỗi đọc danh sách mẫu từ Bộ nhớ trình duyệt.'));
    tx.oncomplete = () => db.close();
  });
}

async function idbPutTemplate(record: DrawingTemplateRecord): Promise<void> {
  const db = await openTemplatesDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readwrite');
    tx.objectStore(TEMPLATES_STORE).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Lỗi lưu mẫu vào Bộ nhớ trình duyệt.'));
    };
  });
}

async function idbDeleteTemplate(key: string): Promise<void> {
  const db = await openTemplatesDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPLATES_STORE, 'readwrite');
    tx.objectStore(TEMPLATES_STORE).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Lỗi xóa mẫu khỏi Bộ nhớ trình duyệt.'));
    };
  });
}

// ============================================================================
// 6. STORAGE ADAPTERS (Thư mục con MauHayDung\ trên PC / Bộ nhớ trình duyệt / Memory)
// ============================================================================

async function findActualFileNameInSubDir(
  dirHandle: HistoryDirectoryHandleLike,
  targetFileName: string,
): Promise<string | null> {
  const targetLower = targetFileName.toLowerCase();
  try {
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file' && entry.name.toLowerCase() === targetLower) {
        return entry.name;
      }
    }
  } catch {
    // Fallback sang getFileHandle
  }
  try {
    await dirHandle.getFileHandle(targetFileName, { create: false });
    return targetFileName;
  } catch {
    return null;
  }
}

/** Adapter lưu mỗi mẫu 1 File Mẫu trong thư mục con `MauHayDung\` của thư mục máy tính */
export function createPcTemplateSubDirAdapter(
  parentDirHandle: HistoryDirectoryHandleLike,
): TemplateStorageAdapter {
  const rootName = parentDirHandle.name || 'Thư mục lưu trên máy tính';
  const locationName = `${rootName}\\${TEMPLATE_SUBDIR_NAME}`;

  return {
    backend: 'pc-folder',
    locationName,
    async exists(fileName: string): Promise<boolean> {
      const sub = await resolvePcSubDirectoryHandle(parentDirHandle, TEMPLATE_SUBDIR_NAME, false);
      if (sub.status === 'not-found') return false;
      if (sub.status !== 'ok') {
        throw new Error('Không thể truy cập thư mục con MauHayDung trên máy tính.');
      }
      const actual = await findActualFileNameInSubDir(sub.handle, fileName);
      return actual !== null;
    },
    async read(fileName: string): Promise<DrawingTemplateRecord | null> {
      const sub = await resolvePcSubDirectoryHandle(parentDirHandle, TEMPLATE_SUBDIR_NAME, false);
      if (sub.status === 'not-found') return null;
      if (sub.status !== 'ok') {
        throw new Error('Không thể truy cập thư mục con MauHayDung trên máy tính.');
      }
      const actual = await findActualFileNameInSubDir(sub.handle, fileName);
      if (!actual) return null;
      try {
        const fh = await sub.handle.getFileHandle(actual, { create: false });
        const file = await fh.getFile();
        const text = await file.text();
        return parseTemplateRecordJson(text, actual).record;
      } catch {
        return null;
      }
    },
    async save(record: DrawingTemplateRecord): Promise<void> {
      const sub = await resolvePcSubDirectoryHandle(parentDirHandle, TEMPLATE_SUBDIR_NAME, true);
      if (sub.status !== 'ok') {
        throw new Error('Không thể tạo thư mục con MauHayDung trên máy tính.');
      }
      const existingActual = await findActualFileNameInSubDir(sub.handle, record.fileName);
      const targetName = existingActual ?? record.fileName;
      const fh = await sub.handle.getFileHandle(targetName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(serializeTemplateRecordJson(record));
      await writable.close();
    },
    async list(): Promise<DrawingTemplateRecord[]> {
      const sub = await resolvePcSubDirectoryHandle(parentDirHandle, TEMPLATE_SUBDIR_NAME, false);
      if (sub.status === 'not-found') return [];
      if (sub.status !== 'ok') {
        throw new Error('Không thể đọc thư mục con MauHayDung trên máy tính.');
      }
      const records: DrawingTemplateRecord[] = [];
      for await (const entry of sub.handle.values()) {
        if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.json')) {
          continue;
        }
        try {
          const fh = entry as HistoryFileHandleLike;
          const file = await fh.getFile();
          const text = await file.text();
          const parsed = parseTemplateRecordJson(text, entry.name);
          if (parsed.record) {
            records.push(parsed.record);
          }
        } catch {
          // Bỏ qua tệp lạ hoặc hỏng trong thư mục MauHayDung
        }
      }
      return sortTemplatesDefault(records);
    },
    async remove(fileName: string): Promise<void> {
      const sub = await resolvePcSubDirectoryHandle(parentDirHandle, TEMPLATE_SUBDIR_NAME, false);
      if (sub.status === 'not-found') return;
      if (sub.status !== 'ok') {
        throw new Error('Không thể truy cập thư mục con MauHayDung trên máy tính.');
      }
      const actual = await findActualFileNameInSubDir(sub.handle, fileName);
      if (!actual) return;
      await sub.handle.removeEntry(actual);
    },
  };
}

export function createIndexedDbTemplateAdapter(): TemplateStorageAdapter {
  return {
    backend: 'indexeddb',
    locationName: INDEXEDDB_LOCATION_PREFIX,
    async exists(fileName: string): Promise<boolean> {
      const key = normalizeTemplateKey(fileName);
      if (!key) return false;
      return Boolean(await idbGetTemplate(key));
    },
    async read(fileName: string): Promise<DrawingTemplateRecord | null> {
      const key = normalizeTemplateKey(fileName);
      if (!key) return null;
      const found = await idbGetTemplate(key);
      if (!found) return null;
      return normalizeParsedTemplateObject(found, found.fileName).record;
    },
    async save(record: DrawingTemplateRecord): Promise<void> {
      const clean: DrawingTemplateRecord = {
        ...structuredClone(record),
        templateKey: normalizeTemplateKey(record.fileName),
        spec: sanitizeTemplateSpec(
          record.flangeType,
          record.spec as unknown as Record<string, unknown>,
        ),
      };
      await idbPutTemplate(clean);
    },
    async list(): Promise<DrawingTemplateRecord[]> {
      const rawList = await idbGetAllTemplates();
      const records: DrawingTemplateRecord[] = [];
      for (const item of rawList) {
        const parsed = normalizeParsedTemplateObject(item, item?.fileName);
        if (parsed.record) records.push(parsed.record);
      }
      return sortTemplatesDefault(records);
    },
    async remove(fileName: string): Promise<void> {
      const key = normalizeTemplateKey(fileName);
      if (!key) return;
      await idbDeleteTemplate(key);
    },
  };
}

export function createMemoryTemplateAdapter(
  initialRecords: DrawingTemplateRecord[] = [],
  options?: { backend?: HistoryStorageBackend; locationName?: string },
): TemplateStorageAdapter {
  const backend: HistoryStorageBackend = options?.backend ?? 'indexeddb';
  const locationName =
    options?.locationName ??
    (backend === 'pc-folder' ? `MockFolder\\${TEMPLATE_SUBDIR_NAME}` : INDEXEDDB_LOCATION_PREFIX);
  const store = new Map<string, DrawingTemplateRecord>();
  for (const r of initialRecords) {
    store.set(normalizeTemplateKey(r.fileName), structuredClone(r));
  }

  return {
    backend,
    locationName,
    async exists(fileName: string): Promise<boolean> {
      return store.has(normalizeTemplateKey(fileName));
    },
    async read(fileName: string): Promise<DrawingTemplateRecord | null> {
      const found = store.get(normalizeTemplateKey(fileName));
      return found ? structuredClone(found) : null;
    },
    async save(record: DrawingTemplateRecord): Promise<void> {
      store.set(normalizeTemplateKey(record.fileName), structuredClone(record));
    },
    async list(): Promise<DrawingTemplateRecord[]> {
      return sortTemplatesDefault(Array.from(store.values()).map((r) => structuredClone(r)));
    },
    async remove(fileName: string): Promise<void> {
      store.delete(normalizeTemplateKey(fileName));
    },
  };
}

const sessionFallbackMemoryTemplates = createMemoryTemplateAdapter([], {
  backend: 'indexeddb',
  locationName: INDEXEDDB_LOCATION_PREFIX,
});

function getDefaultTemplateFallbackAdapter(
  customFallback?: TemplateStorageAdapter,
): TemplateStorageAdapter {
  if (customFallback) return customFallback;
  if (hasIndexedDb()) return createIndexedDbTemplateAdapter();
  return sessionFallbackMemoryTemplates;
}

export async function resolveActiveTemplateAdapter(
  options?: TemplateStorageOptions,
): Promise<{
  adapter: TemplateStorageAdapter;
  fellBackFromPcFolder: boolean;
}> {
  if (options?.adapter) {
    return { adapter: options.adapter, fellBackFromPcFolder: false };
  }

  let pcHandle: HistoryDirectoryHandleLike | null = null;
  if (options && 'pcHandleOverride' in options) {
    pcHandle = options.pcHandleOverride ?? null;
  } else if (isFileSystemAccessSupported()) {
    const saved = await getSavedPcDirectoryEntry();
    pcHandle = saved?.handle ?? null;
  }

  if (pcHandle) {
    const perm = await ensurePcDirectoryPermission(
      pcHandle,
      Boolean(options?.interactivePermission),
      'readwrite',
    );
    if (perm === 'granted' && typeof pcHandle.getDirectoryHandle === 'function') {
      return {
        adapter: createPcTemplateSubDirAdapter(pcHandle),
        fellBackFromPcFolder: false,
      };
    }
    return {
      adapter: getDefaultTemplateFallbackAdapter(options?.fallbackAdapter),
      fellBackFromPcFolder: true,
    };
  }

  return {
    adapter: getDefaultTemplateFallbackAdapter(options?.fallbackAdapter),
    fellBackFromPcFolder: false,
  };
}

// ============================================================================
// 7. NGHIỆP VỤ CRUD MẪU HAY DÙNG (LƯU / ĐỌC / SỬA / NHÂN BẢN / GHIM / XÓA / NHẬP)
// ============================================================================

async function saveTemplateWithAdapter(
  adapter: TemplateStorageAdapter,
  input: Omit<BuildTemplateRecordInput, 'existingTemplate'>,
  options?: {
    overwrite?: boolean;
    fellBackFromPcFolder?: boolean;
    now?: Date;
  },
): Promise<TemplateSaveOutcome> {
  const fileName = buildTemplateFileName(input.name);
  if (!fileName) {
    return {
      status: 'error',
      error: 'Tên mẫu không hợp lệ. Vui lòng nhập ít nhất 1 ký tự chữ hoặc số.',
    };
  }

  try {
    const locationLabel = formatTemplateLocationLabel(
      adapter.backend,
      adapter.locationName,
      fileName,
    );
    const alreadyExists = await adapter.exists(fileName);
    const existingTemplate = alreadyExists ? await adapter.read(fileName) : null;

    if (alreadyExists && !options?.overwrite) {
      const all = await adapter.list();
      const existingNames = Array.from(
        new Set([fileName, ...all.map((t) => t.name), ...all.map((t) => t.fileName)]),
      );
      return {
        status: 'conflict',
        fileName,
        name: input.name.trim(),
        backend: adapter.backend,
        locationLabel,
        existingTemplate,
        suggestedRename: suggestNextTemplateName(input.name, existingNames),
        fellBackFromPcFolder: options?.fellBackFromPcFolder,
      };
    }

    const record = buildDrawingTemplateRecord({
      ...input,
      existingTemplate: options?.overwrite ? existingTemplate : null,
      now: options?.now ?? input.now,
    });
    await adapter.save(record);

    return {
      status: 'saved',
      record,
      backend: adapter.backend,
      locationLabel,
      fellBackFromPcFolder: options?.fellBackFromPcFolder,
    };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Không thể lưu File Mẫu vào kho lưu trữ.',
    };
  }
}

export async function saveDrawingTemplate(
  input: Omit<BuildTemplateRecordInput, 'existingTemplate'>,
  options?: SaveTemplateOptions,
): Promise<TemplateSaveOutcome> {
  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  const outcome = await saveTemplateWithAdapter(resolved.adapter, input, {
    overwrite: options?.overwrite,
    fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    now: options?.now,
  });

  if (
    outcome.status === 'error' &&
    resolved.adapter.backend === 'pc-folder' &&
    !options?.adapter
  ) {
    const fallback = getDefaultTemplateFallbackAdapter(options?.fallbackAdapter);
    return saveTemplateWithAdapter(fallback, input, {
      overwrite: options?.overwrite,
      fellBackFromPcFolder: true,
      now: options?.now,
    });
  }

  return outcome;
}

export async function listDrawingTemplates(
  options?: TemplateStorageOptions,
): Promise<{
  records: DrawingTemplateRecord[];
  backend: HistoryStorageBackend;
  locationName: string;
  fellBackFromPcFolder: boolean;
}> {
  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? false,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  try {
    const records = await resolved.adapter.list();
    return {
      records,
      backend: resolved.adapter.backend,
      locationName: resolved.adapter.locationName,
      fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    };
  } catch {
    if (resolved.adapter.backend === 'pc-folder' && !options?.adapter) {
      const fallback = getDefaultTemplateFallbackAdapter(options?.fallbackAdapter);
      const records = await fallback.list();
      return {
        records,
        backend: fallback.backend,
        locationName: fallback.locationName,
        fellBackFromPcFolder: true,
      };
    }
    return {
      records: [],
      backend: resolved.adapter.backend,
      locationName: resolved.adapter.locationName,
      fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    };
  }
}

export async function updateDrawingTemplate(
  target: DrawingTemplateRecord,
  patch: {
    name?: string;
    category?: string;
    note?: string;
    pinned?: boolean;
  },
  options?: SaveTemplateOptions,
): Promise<TemplateSaveOutcome> {
  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  const nextName = (patch.name ?? target.name).trim();
  const nextFileName = buildTemplateFileName(nextName);
  if (!nextFileName) {
    return {
      status: 'error',
      error: 'Tên mẫu không hợp lệ. Vui lòng nhập ít nhất 1 ký tự chữ hoặc số.',
    };
  }

  const oldKey = normalizeTemplateKey(target.fileName);
  const newKey = normalizeTemplateKey(nextFileName);
  const renamed = oldKey !== newKey;

  const runWith = async (
    adapter: TemplateStorageAdapter,
    fellBack: boolean,
  ): Promise<TemplateSaveOutcome> => {
    const locationLabel = formatTemplateLocationLabel(
      adapter.backend,
      adapter.locationName,
      nextFileName,
    );
    if (renamed && !options?.overwrite) {
      const exists = await adapter.exists(nextFileName);
      if (exists) {
        const all = await adapter.list();
        const existingTemplate = await adapter.read(nextFileName);
        return {
          status: 'conflict',
          fileName: nextFileName,
          name: nextName,
          backend: adapter.backend,
          locationLabel,
          existingTemplate,
          suggestedRename: suggestNextTemplateName(
            nextName,
            all.flatMap((t) => [t.name, t.fileName]),
          ),
          fellBackFromPcFolder: fellBack,
        };
      }
    }

    const nowIso = (options?.now ?? new Date()).toISOString();
    const nextNote =
      patch.note !== undefined ? patch.note.trim() : (target.note ?? '').trim();
    const nextCategory =
      (patch.category ?? target.category).trim() || 'Khác';

    const updated: DrawingTemplateRecord = {
      ...structuredClone(target),
      templateKey: newKey,
      fileName: nextFileName,
      name: nextName,
      category: nextCategory,
      pinned: patch.pinned !== undefined ? patch.pinned : target.pinned,
      updatedAt: nowIso,
    };
    if (nextNote) {
      updated.note = nextNote;
    } else {
      delete updated.note;
    }

    await adapter.save(updated);
    if (renamed) {
      try {
        await adapter.remove(target.fileName);
      } catch {
        // Không làm hỏng thao tác nếu tệp cũ đã không còn
      }
    }

    return {
      status: 'saved',
      record: updated,
      backend: adapter.backend,
      locationLabel,
      fellBackFromPcFolder: fellBack,
    };
  };

  try {
    return await runWith(resolved.adapter, resolved.fellBackFromPcFolder);
  } catch (err) {
    if (resolved.adapter.backend === 'pc-folder' && !options?.adapter) {
      const fallback = getDefaultTemplateFallbackAdapter(options?.fallbackAdapter);
      try {
        return await runWith(fallback, true);
      } catch (fbErr) {
        return {
          status: 'error',
          error: fbErr instanceof Error ? fbErr.message : 'Không thể cập nhật File Mẫu.',
        };
      }
    }
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Không thể cập nhật File Mẫu.',
    };
  }
}

export async function duplicateDrawingTemplate(
  source: DrawingTemplateRecord,
  options?: SaveTemplateOptions,
): Promise<TemplateSaveOutcome> {
  const listed = await listDrawingTemplates({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  const nextName = suggestNextTemplateName(
    source.name,
    listed.records.flatMap((t) => [t.name, t.fileName]),
  );
  const nextFileName = buildTemplateFileName(nextName);
  const nowIso = (options?.now ?? new Date()).toISOString();

  const copyRecord: DrawingTemplateRecord = {
    ...structuredClone(source),
    templateKey: normalizeTemplateKey(nextFileName),
    fileName: nextFileName,
    name: nextName,
    pinned: false,
    usageCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastUsedAt: null,
  };

  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  try {
    await resolved.adapter.save(copyRecord);
    return {
      status: 'saved',
      record: copyRecord,
      backend: resolved.adapter.backend,
      locationLabel: formatTemplateLocationLabel(
        resolved.adapter.backend,
        resolved.adapter.locationName,
        copyRecord.fileName,
      ),
      fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    };
  } catch (err) {
    if (resolved.adapter.backend === 'pc-folder' && !options?.adapter) {
      const fallback = getDefaultTemplateFallbackAdapter(options?.fallbackAdapter);
      await fallback.save(copyRecord);
      return {
        status: 'saved',
        record: copyRecord,
        backend: fallback.backend,
        locationLabel: formatTemplateLocationLabel(
          fallback.backend,
          fallback.locationName,
          copyRecord.fileName,
        ),
        fellBackFromPcFolder: true,
      };
    }
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Không thể nhân bản File Mẫu.',
    };
  }
}

export async function incrementTemplateUsage(
  template: DrawingTemplateRecord,
  options?: TemplateStorageOptions & { now?: Date },
): Promise<DrawingTemplateRecord> {
  const nowIso = (options?.now ?? new Date()).toISOString();
  const nextRecord: DrawingTemplateRecord = {
    ...structuredClone(template),
    usageCount: Math.max(0, Math.floor(template.usageCount || 0)) + 1,
    lastUsedAt: nowIso,
    updatedAt: template.updatedAt,
  };

  try {
    const resolved = await resolveActiveTemplateAdapter({
      interactivePermission: options?.interactivePermission ?? false,
      adapter: options?.adapter,
      ...(options && 'pcHandleOverride' in options
        ? { pcHandleOverride: options.pcHandleOverride }
        : {}),
      fallbackAdapter: options?.fallbackAdapter,
    });
    await resolved.adapter.save(nextRecord);
  } catch {
    // Đếm lần dùng là thao tác phụ, không chặn luồng vẽ của người dùng
  }
  return nextRecord;
}

export async function deleteDrawingTemplate(
  fileName: string,
  options?: TemplateStorageOptions,
): Promise<{ ok: boolean; error?: string }> {
  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  try {
    await resolved.adapter.remove(fileName);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể xóa File Mẫu.',
    };
  }
}

export async function importTemplatesToStorage(
  records: DrawingTemplateRecord[],
  options?: SaveTemplateOptions,
): Promise<{
  importedCount: number;
  renamedCount: number;
  backend: HistoryStorageBackend;
  locationName: string;
}> {
  const resolved = await resolveActiveTemplateAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  const runImport = async (adapter: TemplateStorageAdapter) => {
    let importedCount = 0;
    let renamedCount = 0;

    for (const rawRec of records) {
      const exists = await adapter.exists(rawRec.fileName);
      let target: DrawingTemplateRecord = {
        ...structuredClone(rawRec),
        spec: sanitizeTemplateSpec(
          rawRec.flangeType,
          rawRec.spec as unknown as Record<string, unknown>,
        ),
      };
      if (exists && !options?.overwrite) {
        const current = await adapter.list();
        const nextName = suggestNextTemplateName(
          rawRec.name,
          current.flatMap((t) => [t.name, t.fileName]),
        );
        const nextFileName = buildTemplateFileName(nextName);
        target = {
          ...target,
          name: nextName,
          fileName: nextFileName,
          templateKey: normalizeTemplateKey(nextFileName),
        };
        renamedCount += 1;
      }
      await adapter.save(target);
      importedCount += 1;
    }

    return {
      importedCount,
      renamedCount,
      backend: adapter.backend,
      locationName: adapter.locationName,
    };
  };

  try {
    return await runImport(resolved.adapter);
  } catch {
    if (resolved.adapter.backend === 'pc-folder' && !options?.adapter) {
      const fallback = getDefaultTemplateFallbackAdapter(options?.fallbackAdapter);
      return runImport(fallback);
    }
    throw new Error('Không thể nhập File Mẫu vào kho lưu trữ.');
  }
}
