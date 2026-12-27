import type { OvalPreset } from './holeDistribution';
import type {
  AnyFlangeParams,
  BichUParams,
  BichVParams,
  BoltSizeCode,
  GlobalSettings,
  HoleSpec,
  NestingRotationMode,
  NestingSheetConfig,
  Phase1FlangeId,
  SheetSizePreset,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
} from './types';

export const GLOBAL_SETTINGS_STORAGE_KEY = 'EUS_BICHV_GLOBAL_SETTINGS_V2';

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  defaults: {
    productType: 'bich-v-vuong',
    wingPreset: 'V4',
    thickness: 2,
    orientation: 'outward',
    ductType: 'normal',
    connectionMode: 'weld',
    holesEnabled: true,
    holeMode: 'standard',
    holeShape: 'oval',
    boltSize: 'D8',
  },
  holes: {
    ovalSizes: {
      D8: { width: 10, length: 14 },
      D10: { width: 11, length: 15 },
      D12: { width: 13, length: 17 },
    },
    roundSizes: {
      D8: 10,
      D10: 12,
      D12: 14,
    },
    standardMaxStep: 150,
    rivetDiameter: 4,
    rivetMaxStep: 100,
  },
  geometry: {
    outwardWrapOffset: 5,
    inwardInsertOffset: -3,
    ei120HoleEdgeV4: 8,
    ei120HoleEdgeV5: 10,
    uLipG: 10,
    autoShortOuterLongThreshold: 2000,
    autoShortOuterShortThreshold: 500,
    bendNotchEnabled: true,
    bendNotchWidth: 1.0,
    bendNotchDepth: 2.0,
    legoTabDivisor: 3,
    legoClearance: 0.2,
    taiV: { L1: 45, L2: 45, W: 40, filletR: 5, chamferC: 5 },
    taiU: { L1: 45, L2: 40, L3: 45, W: 40, filletR: 5, chamferC: 5 },
  },
  output: {
    sheetPresets: [
      { id: '1250x3200', label: '1250 × 3200', sheetWidth: 1250, sheetLength: 3200 },
      { id: '830x3200', label: '830 × 3200', sheetWidth: 830, sheetLength: 3200 },
      { id: '1200x6000', label: '1200 × 6000', sheetWidth: 1200, sheetLength: 6000 },
    ],
    defaultSheetPresetId: '1250x3200',
    nestingMargin: 0,
    nestingGap: 3,
    nestingCoEdge: false,
    nestingSmartRotate: false,
    nestingPackDirection: 'left-to-right',
    nestingRemnantCut: true,
    dxfColors: {
      cut: 2,
      mark: 1,
      sheet: 8,
    },
    markDefaultEnabled: false,
    markHeight: null,
    markEdgeOffset: 25,
    pdfItemsPerPage: 1,
    pdfBreakOnLsxChange: true,
    pdfRoundSymmetricInteger: true,
  },
  history: {
    autoSaveOnPdf: true,
    pcFolderName: null,
  },
};

export function createDefaultGlobalSettings(): GlobalSettings {
  return structuredClone(DEFAULT_GLOBAL_SETTINGS);
}

function numOr(val: unknown, fallback: number, min = -1000, max = 20000): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function boolOr(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

const VALID_PRODUCT_IDS: Phase1FlangeId[] = [
  'bich-v-vuong',
  'bich-v8',
  'bich-u-vuong',
  'vanh-v-tron',
  'bich-v-tuy-chon',
  'thanh-v-u',
  'tai-treo-v',
  'tai-treo-u',
  'tai-treo-tuy-chon',
];

export function normalizeGlobalSettings(raw: unknown): GlobalSettings {
  const d = createDefaultGlobalSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;

  if (r.defaults && typeof r.defaults === 'object') {
    const src = r.defaults as Record<string, unknown>;
    if (typeof src.productType === 'string' && VALID_PRODUCT_IDS.includes(src.productType as Phase1FlangeId)) {
      d.defaults.productType = src.productType as Phase1FlangeId;
    }
    if (src.wingPreset === 'V3' || src.wingPreset === 'V4' || src.wingPreset === 'V5') {
      d.defaults.wingPreset = src.wingPreset;
    }
    d.defaults.thickness = numOr(src.thickness, d.defaults.thickness, 0.5, 20);
    if (src.orientation === 'outward' || src.orientation === 'inward') {
      d.defaults.orientation = src.orientation;
    }
    if (
      src.ductType === 'normal' ||
      src.ductType === 'EI-30' ||
      src.ductType === 'EI-45' ||
      src.ductType === 'EI-60' ||
      src.ductType === 'EI-120'
    ) {
      d.defaults.ductType = src.ductType;
    }
    if (src.connectionMode === 'weld' || src.connectionMode === 'rivet') {
      d.defaults.connectionMode = src.connectionMode;
    }
    d.defaults.holesEnabled = boolOr(src.holesEnabled, d.defaults.holesEnabled);
    if (
      src.holeMode === 'standard' ||
      src.holeMode === 'custom' ||
      src.holeMode === 'center-out' ||
      src.holeMode === 'center-one'
    ) {
      d.defaults.holeMode = src.holeMode;
    }
    if (src.holeShape === 'oval' || src.holeShape === 'round') {
      d.defaults.holeShape = src.holeShape;
    }
    if (src.boltSize === 'D8' || src.boltSize === 'D10' || src.boltSize === 'D12') {
      d.defaults.boltSize = src.boltSize;
    }
  }

  if (r.holes && typeof r.holes === 'object') {
    const src = r.holes as Record<string, unknown>;
    if (src.ovalSizes && typeof src.ovalSizes === 'object') {
      const ov = src.ovalSizes as Record<string, unknown>;
      for (const k of ['D8', 'D10', 'D12'] as const) {
        const entry = ov[k];
        if (entry && typeof entry === 'object') {
          const e = entry as Record<string, unknown>;
          const w = numOr(e.width, d.holes.ovalSizes[k].width, 2, 40);
          const l = numOr(e.length, d.holes.ovalSizes[k].length, w, 80);
          d.holes.ovalSizes[k] = { width: w, length: Math.max(w, l) };
        }
      }
    }
    if (src.roundSizes && typeof src.roundSizes === 'object') {
      const rd = src.roundSizes as Record<string, unknown>;
      for (const k of ['D8', 'D10', 'D12'] as const) {
        d.holes.roundSizes[k] = numOr(rd[k], d.holes.roundSizes[k], 2, 60);
      }
    }
    d.holes.standardMaxStep = numOr(src.standardMaxStep, d.holes.standardMaxStep, 30, 500);
    d.holes.rivetDiameter = numOr(src.rivetDiameter, d.holes.rivetDiameter, 2, 20);
    d.holes.rivetMaxStep = numOr(src.rivetMaxStep, d.holes.rivetMaxStep, 20, 300);
  }

  if (r.geometry && typeof r.geometry === 'object') {
    const src = r.geometry as Record<string, unknown>;
    d.geometry.outwardWrapOffset = numOr(src.outwardWrapOffset, d.geometry.outwardWrapOffset, -50, 50);
    d.geometry.inwardInsertOffset = numOr(src.inwardInsertOffset, d.geometry.inwardInsertOffset, -50, 50);
    d.geometry.ei120HoleEdgeV4 = numOr(src.ei120HoleEdgeV4, d.geometry.ei120HoleEdgeV4, 3, 35);
    d.geometry.ei120HoleEdgeV5 = numOr(src.ei120HoleEdgeV5, d.geometry.ei120HoleEdgeV5, 3, 45);
    d.geometry.uLipG = numOr(src.uLipG, d.geometry.uLipG, 4, 40);
    d.geometry.autoShortOuterLongThreshold = numOr(
      src.autoShortOuterLongThreshold,
      d.geometry.autoShortOuterLongThreshold,
      300,
      10000,
    );
    d.geometry.autoShortOuterShortThreshold = numOr(
      src.autoShortOuterShortThreshold,
      d.geometry.autoShortOuterShortThreshold,
      100,
      5000,
    );
    d.geometry.bendNotchEnabled = boolOr(src.bendNotchEnabled, d.geometry.bendNotchEnabled);
    d.geometry.bendNotchWidth = numOr(src.bendNotchWidth, d.geometry.bendNotchWidth, 0.2, 5);
    d.geometry.bendNotchDepth = numOr(src.bendNotchDepth, d.geometry.bendNotchDepth, 0.5, 6);
    d.geometry.legoTabDivisor = numOr(src.legoTabDivisor, d.geometry.legoTabDivisor, 2, 6);
    d.geometry.legoClearance = numOr(src.legoClearance, d.geometry.legoClearance, 0, 2);

    if (src.taiV && typeof src.taiV === 'object') {
      const tv = src.taiV as Record<string, unknown>;
      d.geometry.taiV = {
        L1: numOr(tv.L1, d.geometry.taiV.L1, 10, 500),
        L2: numOr(tv.L2, d.geometry.taiV.L2, 10, 500),
        W: numOr(tv.W, d.geometry.taiV.W, 12, 300),
        filletR: numOr(tv.filletR, d.geometry.taiV.filletR, 0, 25),
        chamferC: numOr(tv.chamferC, d.geometry.taiV.chamferC, 0, 25),
      };
    }
    if (src.taiU && typeof src.taiU === 'object') {
      const tu = src.taiU as Record<string, unknown>;
      d.geometry.taiU = {
        L1: numOr(tu.L1, d.geometry.taiU.L1, 10, 500),
        L2: numOr(tu.L2, d.geometry.taiU.L2, 2, 500),
        L3: numOr(tu.L3, d.geometry.taiU.L3, 10, 500),
        W: numOr(tu.W, d.geometry.taiU.W, 12, 300),
        filletR: numOr(tu.filletR, d.geometry.taiU.filletR, 0, 25),
        chamferC: numOr(tu.chamferC, d.geometry.taiU.chamferC, 0, 25),
      };
    }
  }

  if (r.output && typeof r.output === 'object') {
    const src = r.output as Record<string, unknown>;
    if (Array.isArray(src.sheetPresets) && src.sheetPresets.length > 0) {
      const parsedSheets: SheetSizePreset[] = [];
      for (const item of src.sheetPresets) {
        if (!item || typeof item !== 'object') continue;
        const it = item as Record<string, unknown>;
        const w = numOr(it.sheetWidth, 1250, 200, 4000);
        const l = numOr(it.sheetLength, 3200, 500, 15000);
        const id = typeof it.id === 'string' && it.id.trim() ? it.id.trim() : `${w}x${l}`;
        const label =
          typeof it.label === 'string' && it.label.trim() ? it.label.trim() : `${w} × ${l}`;
        parsedSheets.push({ id, label, sheetWidth: w, sheetLength: l });
      }
      if (parsedSheets.length > 0) {
        d.output.sheetPresets = parsedSheets;
      }
    }
    if (
      typeof src.defaultSheetPresetId === 'string' &&
      d.output.sheetPresets.some((s) => s.id === src.defaultSheetPresetId)
    ) {
      d.output.defaultSheetPresetId = src.defaultSheetPresetId;
    } else {
      d.output.defaultSheetPresetId = d.output.sheetPresets[0].id;
    }
    // Khóa cứng lề tấm = 0 mm vì máy cắt laser Bodor Thinker 3.0 tự dò mép (Edge Seek 2–3 mm)
    d.output.nestingMargin = 0;
    d.output.nestingGap = numOr(src.nestingGap, d.output.nestingGap, 0, 50);
    d.output.nestingCoEdge = boolOr(src.nestingCoEdge, d.output.nestingCoEdge);
    d.output.nestingSmartRotate = boolOr(src.nestingSmartRotate, d.output.nestingSmartRotate);
    if (
      src.nestingRotationMode === '0' ||
      src.nestingRotationMode === '90' ||
      src.nestingRotationMode === '0-90' ||
      src.nestingRotationMode === 'smart'
    ) {
      d.output.nestingRotationMode = src.nestingRotationMode;
      d.output.nestingSmartRotate = src.nestingRotationMode === 'smart';
    }
    d.output.nestingPackDirection =
      src.nestingPackDirection === 'bottom-to-top' ? 'bottom-to-top' : 'left-to-right';
    d.output.nestingRemnantCut = boolOr(src.nestingRemnantCut, true);
    if (src.dxfColors && typeof src.dxfColors === 'object') {
      const dc = src.dxfColors as Record<string, unknown>;
      const rawCut = Math.round(numOr(dc.cut, d.output.dxfColors.cut, 1, 255));
      const rawMark = Math.round(numOr(dc.mark, d.output.dxfColors.mark, 1, 255));
      const rawSheet = Math.round(numOr(dc.sheet, d.output.dxfColors.sheet, 1, 255));
      d.output.dxfColors = {
        cut: rawCut === 4 ? 2 : rawCut,
        mark: rawMark === 4 ? 1 : rawMark,
        sheet: rawSheet === 4 ? 8 : rawSheet,
      };
    } else if (src.cutColor !== undefined) {
      const rawCut = Math.round(numOr(src.cutColor, d.output.dxfColors.cut, 1, 255));
      d.output.dxfColors.cut = rawCut === 4 ? 2 : rawCut;
    }
    d.output.markDefaultEnabled = boolOr(src.markDefaultEnabled, d.output.markDefaultEnabled);
    d.output.markHeight =
      src.markHeight === null || src.markHeight === undefined
        ? null
        : numOr(src.markHeight, 8, 5, 12);
    d.output.markEdgeOffset = numOr(src.markEdgeOffset, d.output.markEdgeOffset, 5, 150);
    d.output.pdfItemsPerPage = src.pdfItemsPerPage === 2 ? 2 : 1;
    d.output.pdfBreakOnLsxChange = boolOr(src.pdfBreakOnLsxChange, d.output.pdfBreakOnLsxChange);
    const resolvedRoundDim =
      typeof src.roundDim === 'boolean'
        ? src.roundDim
        : boolOr(src.pdfRoundSymmetricInteger, d.output.pdfRoundSymmetricInteger);
    d.output.pdfRoundSymmetricInteger = resolvedRoundDim;
    (d.output as Record<string, unknown>).roundDim = resolvedRoundDim;
  } else {
    (d.output as Record<string, unknown>).roundDim = d.output.pdfRoundSymmetricInteger;
  }

  if (r.history && typeof r.history === 'object') {
    const src = r.history as Record<string, unknown>;
    d.history.autoSaveOnPdf = boolOr(src.autoSaveOnPdf, d.history.autoSaveOnPdf);
    d.history.pcFolderName =
      typeof src.pcFolderName === 'string' && src.pcFolderName.trim().length > 0
        ? src.pcFolderName.trim()
        : null;
  }

  if (r.cutColor !== undefined) {
    const rawRootCut = Math.round(numOr(r.cutColor, d.output.dxfColors.cut, 1, 255));
    d.output.dxfColors.cut = rawRootCut === 4 ? 2 : rawRootCut;
  }

  return d;
}

/**
 * Định dạng chữ số hiển thị DIM (2D, Phôi 2D, Modal sửa lỗ, PDF, DXF layer DIM):
 * - Khi `roundDim = true` (mặc định): làm tròn số nguyên, giữ đối xứng `.5` (72.5 -> 72).
 * - Khi `roundDim = false`: hiển thị số thực chính xác tối đa 2 chữ số thập phân, cắt số 0 thừa (150, 137.5, 142.33).
 */
export function formatDimValue(val: number, roundDim = true): string {
  if (!Number.isFinite(val)) return '0';
  if (!roundDim) {
    const rounded = Number(val.toFixed(2));
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }
  const frac = Math.abs(val - Math.floor(val));
  if (Math.abs(frac - 0.5) < 1e-6) {
    const floored = Math.floor(val);
    return String(Object.is(floored, -0) ? 0 : floored);
  }
  const rounded = Math.round(val);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** Đọc cờ chung `roundDim` (mặc định true, đồng bộ với `pdfRoundSymmetricInteger`) */
export function getRoundDim(settings: GlobalSettings): boolean {
  const out = settings.output as Record<string, unknown>;
  if (typeof out.roundDim === 'boolean') return out.roundDim;
  return settings.output.pdfRoundSymmetricInteger !== false;
}

/** Trả về bản sao `GlobalSettings` đã cập nhật đồng bộ cả `roundDim` và `pdfRoundSymmetricInteger` */
export function withRoundDim(settings: GlobalSettings, roundDim: boolean): GlobalSettings {
  const next = normalizeGlobalSettings(settings);
  next.output.pdfRoundSymmetricInteger = roundDim;
  (next.output as Record<string, unknown>).roundDim = roundDim;
  return next;
}

function hasLegacyCyanCutColor(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  if (Number(r.cutColor) === 4) return true;
  if (r.output && typeof r.output === 'object') {
    const out = r.output as Record<string, unknown>;
    if (Number(out.cutColor) === 4) return true;
    if (out.dxfColors && typeof out.dxfColors === 'object') {
      const dc = out.dxfColors as Record<string, unknown>;
      if (Number(dc.cut) === 4) return true;
    }
  }
  return false;
}

export function loadGlobalSettings(): GlobalSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return createDefaultGlobalSettings();
    }
    const raw = window.localStorage.getItem(GLOBAL_SETTINGS_STORAGE_KEY);
    if (!raw) return createDefaultGlobalSettings();
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeGlobalSettings(parsed);
    if (hasLegacyCyanCutColor(parsed)) {
      try {
        window.localStorage.setItem(GLOBAL_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // Bỏ qua lỗi quota / sandbox
      }
    }
    return normalized;
  } catch {
    return createDefaultGlobalSettings();
  }
}

export function saveGlobalSettings(settings: GlobalSettings): GlobalSettings {
  const clean = normalizeGlobalSettings(settings);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GLOBAL_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Bỏ qua lỗi quota / sandbox
  }
  return clean;
}

export function exportGlobalSettingsJson(settings: GlobalSettings): string {
  return JSON.stringify(normalizeGlobalSettings(settings), null, 2);
}

export function parseGlobalSettingsJson(jsonText: string): {
  settings: GlobalSettings | null;
  error: string | null;
} {
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') {
      return { settings: null, error: 'Tệp JSON không hợp lệ.' };
    }
    return { settings: normalizeGlobalSettings(parsed), error: null };
  } catch (err) {
    return {
      settings: null,
      error: err instanceof Error ? `Không thể đọc JSON: ${err.message}` : 'Không thể đọc JSON.',
    };
  }
}

export function getDynamicOvalPresets(settings: GlobalSettings): OvalPreset[] {
  const ov = settings.holes.ovalSizes;
  return [
    {
      id: 'D8',
      boltLabel: 'Ø8',
      label: `D8 (${ov.D8.width}×${ov.D8.length})`,
      shortLabel: 'Oval D8',
      ovalWidth: ov.D8.width,
      ovalLength: ov.D8.length,
    },
    {
      id: 'D10',
      boltLabel: 'Ø10',
      label: `D10 (${ov.D10.width}×${ov.D10.length})`,
      shortLabel: 'Oval D10',
      ovalWidth: ov.D10.width,
      ovalLength: ov.D10.length,
    },
    {
      id: 'D12',
      boltLabel: 'Ø12',
      label: `D12 (${ov.D12.width}×${ov.D12.length})`,
      shortLabel: 'Oval D12',
      ovalWidth: ov.D12.width,
      ovalLength: ov.D12.length,
    },
  ];
}

export function getDynamicRoundPresets(
  settings: GlobalSettings,
): Array<{ id: BoltSizeCode; label: string; diameter: number }> {
  const rd = settings.holes.roundSizes;
  return [
    { id: 'D8', label: `Tròn Ø${rd.D8}`, diameter: rd.D8 },
    { id: 'D10', label: `Tròn Ø${rd.D10}`, diameter: rd.D10 },
    { id: 'D12', label: `Tròn Ø${rd.D12}`, diameter: rd.D12 },
  ];
}

export function getOvalHoleSpecFromSettings(
  settings: GlobalSettings,
  size: BoltSizeCode,
): HoleSpec {
  const ov = settings.holes.ovalSizes[size];
  return {
    shape: 'oval',
    diameter: settings.holes.roundSizes[size],
    ovalWidth: ov.width,
    ovalLength: ov.length,
    ovalOrientation: 'along',
    circularOvalOrientation: 'tangential',
  };
}

export function getRoundHoleSpecFromSettings(
  settings: GlobalSettings,
  size: BoltSizeCode,
): HoleSpec {
  const ov = settings.holes.ovalSizes[size];
  return {
    shape: 'round',
    diameter: settings.holes.roundSizes[size],
    ovalWidth: ov.width,
    ovalLength: ov.length,
    ovalOrientation: 'along',
    circularOvalOrientation: 'tangential',
  };
}

export function getEusStandardOvalSpec(settings: GlobalSettings): HoleSpec {
  const ov = settings.holes.ovalSizes.D8;
  return {
    shape: 'oval',
    diameter: settings.holes.roundSizes.D8,
    ovalWidth: ov.width,
    ovalLength: ov.length,
    ovalOrientation: 'along',
    circularOvalOrientation: 'tangential',
  };
}

export function getDefaultHoleSpecFromSettings(settings: GlobalSettings): HoleSpec {
  return settings.defaults.holeShape === 'round'
    ? getRoundHoleSpecFromSettings(settings, settings.defaults.boltSize)
    : getOvalHoleSpecFromSettings(settings, settings.defaults.boltSize);
}

export function createNestingConfigFromSettings(settings: GlobalSettings): NestingSheetConfig {
  const sheet =
    settings.output.sheetPresets.find((s) => s.id === settings.output.defaultSheetPresetId) ??
    settings.output.sheetPresets[0] ??
    DEFAULT_GLOBAL_SETTINGS.output.sheetPresets[0];
  const rotationMode: NestingRotationMode =
    settings.output.nestingRotationMode ??
    (settings.output.nestingSmartRotate ? 'smart' : '0');
  return {
    sheetWidth: sheet.sheetWidth,
    sheetLength: sheet.sheetLength,
    margin: 0,
    gap: settings.output.nestingGap,
    coEdge: settings.output.nestingCoEdge,
    smartRotate: rotationMode === 'smart',
    rotationMode,
    packDirection: settings.output.nestingPackDirection,
    /** Gỡ tính năng Khắc Số Mục trên Trải tấm (.CNC & .DXF phụ); số mục in PDF luôn hiển thị độc lập */
    laserMarkEnabled: false,
    remnantCutEnabled: settings.output.nestingRemnantCut !== false,
  };
}

/** Áp dụng toàn bộ Cài đặt chung vào tham số tạo mới cho đúng từng phân hệ sản phẩm */
export function buildDefaultParamsWithSettings(
  type: Phase1FlangeId,
  baseParams: AnyFlangeParams,
  settings: GlobalSettings,
): AnyFlangeParams {
  const cloned = structuredClone(baseParams);
  const holeSpec = getDefaultHoleSpecFromSettings(settings);

  if (type === 'tai-treo-v') {
    const p = cloned as TaiTreoVParams;
    p.L1 = settings.geometry.taiV.L1;
    p.L2 = settings.geometry.taiV.L2;
    p.W = settings.geometry.taiV.W;
    p.thickness = settings.defaults.thickness;
    p.holesEnabled = settings.defaults.holesEnabled;
    p.holeSpec = getOvalHoleSpecFromSettings(settings, 'D10');
    return p;
  }

  if (type === 'tai-treo-u') {
    const p = cloned as TaiTreoUParams;
    p.L1 = settings.geometry.taiU.L1;
    p.L2 = settings.geometry.taiU.L2;
    p.L3 = settings.geometry.taiU.L3;
    p.W = settings.geometry.taiU.W;
    p.thickness = settings.defaults.thickness;
    p.holesEnabled = settings.defaults.holesEnabled;
    p.holeSpec = getOvalHoleSpecFromSettings(settings, 'D10');
    return p;
  }

  if (type === 'tai-treo-tuy-chon') {
    const p = cloned as TaiTreoTuyChonParams;
    const baseCfg = p.baseShape === 'u' ? settings.geometry.taiU : settings.geometry.taiV;
    p.L1 = baseCfg.L1;
    p.L2 = baseCfg.L2;
    if (p.baseShape === 'u') {
      p.L3 = settings.geometry.taiU.L3;
    }
    p.W = baseCfg.W;
    p.thickness = settings.defaults.thickness;
    p.holesEnabled = settings.defaults.holesEnabled;
    p.holeSpec = getOvalHoleSpecFromSettings(settings, 'D10');
    return p;
  }

  if (type === 'vanh-v-tron') {
    const p = cloned as VanhVTronParams;
    p.thickness = settings.defaults.thickness;
    p.holesEnabled = settings.defaults.holesEnabled;
    p.holeSpec = holeSpec;
    p.legoClearance = settings.geometry.legoClearance;
    p.mark = {
      enabled: settings.output.markDefaultEnabled ? true : null,
      height: settings.output.markHeight,
    };
    return p;
  }

  if (type === 'thanh-v-u') {
    const p = cloned as ThanhVUParams;
    p.thickness = settings.defaults.thickness;
    p.holes.enabled = settings.defaults.holesEnabled;
    p.holes.mode = settings.defaults.holeMode;
    p.holes.bodyHole = { ...holeSpec };
    p.holes.cornerHole = { ...holeSpec };
    p.rivet.mode = settings.defaults.connectionMode;
    p.rivet.diameter = settings.holes.rivetDiameter;
    p.rivet.maxStep = settings.holes.rivetMaxStep;
    p.bendNotch = {
      enabled: settings.geometry.bendNotchEnabled,
      width: settings.geometry.bendNotchWidth,
      depth: settings.geometry.bendNotchDepth,
    };
    if (p.barShape === 'u') {
      p.lipG = settings.geometry.uLipG;
    }
    return p;
  }

  const p = cloned as BichVParams;
  p.thickness = settings.defaults.thickness;
  p.outerBarMode = 'auto';
  if (type === 'bich-v-vuong') {
    const wSize =
      settings.defaults.wingPreset === 'V3' ? 30 : settings.defaults.wingPreset === 'V5' ? 50 : 40;
    p.wingA = wSize;
    p.wingB = wSize;
  }
  if (type === 'bich-v-vuong' || type === 'bich-v-tuy-chon') {
    p.ductType = settings.defaults.ductType;
    p.orientation = settings.defaults.orientation;
  }
  if (type === 'bich-u-vuong') {
    (p as BichUParams).lipG = settings.geometry.uLipG;
  }
  p.holes = {
    enabled: settings.defaults.holesEnabled,
    independentCornerHoles: false,
    mode: settings.defaults.holeMode,
    customStep: null,
    edgeMin: null,
    edgeMax: null,
    skipCornerHoles: false,
    cornerHole: { ...holeSpec },
    bodyHole: { ...holeSpec },
  };
  p.rivet = {
    mode: settings.defaults.connectionMode,
    diameter: settings.holes.rivetDiameter,
    maxStep: settings.holes.rivetMaxStep,
  };
  p.bendNotch = {
    enabled: settings.geometry.bendNotchEnabled,
    width: settings.geometry.bendNotchWidth,
    depth: settings.geometry.bendNotchDepth,
  };
  p.mark = {
    enabled: settings.output.markDefaultEnabled ? true : null,
    height: settings.output.markHeight,
  };
  return p;
}
