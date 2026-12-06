import type {
  BendNotchConfig,
  DuctType,
  FlangeOrientation,
  MarkConfig,
  ModuleSplitConfig,
  Phase1FlangeId,
  RectGeometryMode,
  ValidationMessage,
} from './types';

export interface WingPreset {
  id: string;
  label: string;
  wingA: number;
  wingB: number;
}

export const WING_PRESETS: WingPreset[] = [
  { id: 'V30x30', label: 'V30×30', wingA: 30, wingB: 30 },
  { id: 'V40x40', label: 'V40×40', wingA: 40, wingB: 40 },
  { id: 'V50x50', label: 'V50×50', wingA: 50, wingB: 50 },
  { id: 'V80x30', label: 'V80×30', wingA: 30, wingB: 80 },
];

export const THICKNESS_PRESETS = [1.5, 2, 3, 4, 5] as const;

export const DEFAULT_BEND_NOTCH: BendNotchConfig = {
  enabled: true,
  width: 1.0,
  depth: 2.0,
};

export const DEFAULT_MARK_CONFIG: MarkConfig = {
  enabled: null, // Tự động bật khi chia module hoặc trải tấm nhiều mục
  height: null, // Tự động 6/8/10 mm theo bề rộng cánh ôm A
};

export const DEFAULT_MODULE_SPLIT: ModuleSplitConfig = {
  count: 1,
  customLengths: [],
};

export const DUCT_TYPE_LABELS: Record<DuctType, string> = {
  normal: 'Ống Thường',
  'EI-30': 'EI-30',
  'EI-45': 'EI-45',
  'EI-60': 'EI-60',
  'EI-120': 'EI-120',
};

export const ORIENTATION_LABELS: Record<FlangeOrientation, string> = {
  inward: 'Quay Trong',
  outward: 'Quay Ngoài',
};

export function isV80x30Spec(wingA: number, wingB: number): boolean {
  return wingA === 30 && wingB === 80;
}

/**
 * Xác định nhóm hình học xưởng cho bích chữ nhật (V & U):
 * - 'inward': Quay Trong (cánh lỗ quay vào trong, phủ bì = L - 3, trừ 2*t trên thanh lọt lòng có ngàm B - t)
 * - 'outward-wrap': Bích V Ống thường Quay Ngoài (trừ V80×30) -> cánh ôm bọc ngoài (L_in = L + 5), vát 45° nửa cánh ôm A/2
 * - 'outward-insert': Bích V EI Quay Ngoài, V80×30, Bích U -> cánh ôm nhét TRONG lòng ống (L_in = L - 3),
 *   KHÔNG vát 45°, 2 thanh lọt lòng vuông trơn W_in, DỒN toàn bộ phần trừ 2*t sang 2 thanh phủ bì (khấu B + t mỗi đầu, cánh ôm còn L_in - 2*t)!
 */
export function getRectGeometryMode(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  ductType: DuctType,
  orientation: FlangeOrientation,
  wingA: number,
  wingB: number,
): RectGeometryMode {
  if (orientation === 'inward') {
    return 'inward';
  }
  if (flangeType === 'bich-u-vuong' || isV80x30Spec(wingA, wingB) || ductType !== 'normal') {
    return 'outward-insert';
  }
  return 'outward-wrap';
}

export function getDefaultAssemblyOffset(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  ductType: DuctType,
  orientation: FlangeOrientation,
  wingA: number,
  wingB: number,
): number {
  const mode = getRectGeometryMode(flangeType, ductType, orientation, wingA, wingB);
  return mode === 'outward-wrap' ? 5 : -3;
}

export function getDefaultHoleEdgeOffset(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  wingA: number,
  wingB: number,
  ductType: DuctType,
  orientation: FlangeOrientation,
): number {
  if (
    flangeType === 'bich-v-vuong' &&
    !isV80x30Spec(wingA, wingB) &&
    orientation === 'outward' &&
    ductType === 'EI-120'
  ) {
    return 8;
  }
  return Math.floor(wingB / 2);
}

export function getSimulatedDuctLipMm(
  flangeType: Phase1FlangeId,
  ductType: DuctType,
  orientation: FlangeOrientation,
  wingA: number,
  wingB: number,
): 0 | 8 {
  if (flangeType !== 'bich-v-vuong') return 0;
  if (orientation !== 'outward') return 0;
  if (ductType !== 'normal') return 0;
  if (isV80x30Spec(wingA, wingB)) return 0;
  const isV30 = wingA === 30 && wingB === 30;
  const isV40 = wingA === 40 && wingB === 40;
  const isV50 = wingA === 50 && wingB === 50;
  return isV30 || isV40 || isV50 ? 8 : 0;
}

/** Tính danh sách chiều dài từng đoạn khi chia Module dọc theo chiều L (tổng luôn khớp tuyệt đối totalSpan) */
export function resolveModuleSegmentLengths(
  totalSpan: number,
  split?: ModuleSplitConfig,
): number[] {
  const count = Math.max(1, Math.round(split?.count ?? 1));
  if (count <= 1 || totalSpan <= 60) {
    return [totalSpan];
  }

  const custom = split?.customLengths ?? [];
  if (custom.length >= count - 1) {
    const segs: number[] = [];
    let used = 0;
    const minSeg = 30;
    for (let i = 0; i < count - 1; i++) {
      const remainingMin = (count - 1 - i) * minSeg;
      const maxAllowed = Math.max(minSeg, totalSpan - used - remainingMin);
      const raw = custom[i];
      const val =
        Number.isFinite(raw) && raw > 0
          ? Math.max(minSeg, Math.min(maxAllowed, raw))
          : Math.round(((totalSpan - used) / (count - i)) * 10) / 10;
      segs.push(val);
      used += val;
    }
    segs.push(Math.round((totalSpan - used) * 1000) / 1000);
    return segs;
  }

  // Chia đều mặc định, làm tròn gọn 0.5 mm cho các đoạn đầu và cân chính xác đoạn cuối
  const base = Math.round((totalSpan / count) * 2) / 2;
  const segs: number[] = [];
  let acc = 0;
  for (let i = 0; i < count - 1; i++) {
    segs.push(base);
    acc += base;
  }
  segs.push(Math.round((totalSpan - acc) * 1000) / 1000);
  return segs;
}

export interface RectAssemblyDimensions {
  geometryMode: RectGeometryMode;
  offsetUsed: number;
  defaultOffset: number;
  holeEdgeOffset: number;
  defaultHoleEdgeOffset: number;
  L_CAD: number;
  W_CAD: number;
  L_in: number;
  W_in: number;
  outerBarSpan: number;
  innerBarFullSpan: number;
  innerBarBoltSpan: number;
  /** Chiều dài bậc khấu vuông mỗi đầu trên 2 thanh phủ bì (outward-insert = B + t; các nhóm khác = 0) */
  outerInsertNotchLength: number;
  /** Chiều dài cánh ôm A trên 2 thanh phủ bì:
   *  - inward / outward-wrap: outerBarSpan
   *  - outward-insert: outerBarSpan - 2*(B + t) (= L_in - 2*t) */
  outerBarWingASpan: number;
  /** Chiều dài cánh ôm A trên 2 thanh lọt lòng:
   *  - inward: innerBarFullSpan - 2*t (giữ nguyên trên thanh có ngàm B - t)
   *  - outward-wrap & outward-insert: innerBarBoltSpan (= W_in, tấm vuông trơn KHÔNG cắt bậc nhỏ t!) */
  innerBarWingASpan: number;
  /** Chiều rộng ngàm vuông mỗi đầu trên thanh lọt lòng Quay Trong = B - t */
  inwardNotchWidth: number;
  /** Kích thước vát 45° nửa cánh ôm (chỉ dùng cho outward-wrap) = min(A/2, B) */
  outwardWrapChamfer: number;
  messages: ValidationMessage[];
}

export function computeRectAssemblyDimensions(input: {
  flangeType: 'bich-v-vuong' | 'bich-u-vuong';
  L: number;
  W: number;
  wingA: number;
  wingB: number;
  thickness: number;
  ductType: DuctType;
  orientation: FlangeOrientation;
  customOffset: number | null;
  holeEdgeOffset: number | null;
  swapOuterBars: boolean;
}): RectAssemblyDimensions {
  const {
    flangeType,
    L,
    W,
    wingA,
    wingB,
    thickness: t,
    ductType,
    orientation,
    customOffset,
    holeEdgeOffset,
    swapOuterBars,
  } = input;

  const messages: ValidationMessage[] = [];
  const geometryMode = getRectGeometryMode(flangeType, ductType, orientation, wingA, wingB);
  const defaultOffset = getDefaultAssemblyOffset(flangeType, ductType, orientation, wingA, wingB);
  const offsetUsed =
    customOffset !== null && Number.isFinite(customOffset) ? customOffset : defaultOffset;

  const defaultHoleEdgeOffset = getDefaultHoleEdgeOffset(
    flangeType,
    wingA,
    wingB,
    ductType,
    orientation,
  );
  const resolvedHoleEdge =
    holeEdgeOffset !== null && Number.isFinite(holeEdgeOffset)
      ? holeEdgeOffset
      : defaultHoleEdgeOffset;

  let L_CAD: number;
  let W_CAD: number;
  let L_in: number;
  let W_in: number;

  if (geometryMode === 'inward') {
    L_CAD = L + offsetUsed;
    W_CAD = W + offsetUsed;
    L_in = L_CAD - 2 * wingB;
    W_in = W_CAD - 2 * wingB;
  } else {
    L_in = L + offsetUsed;
    W_in = W + offsetUsed;
    L_CAD = L_in + 2 * wingB;
    W_CAD = W_in + 2 * wingB;
  }

  if (
    flangeType === 'bich-v-vuong' &&
    !isV80x30Spec(wingA, wingB) &&
    orientation === 'outward' &&
    ductType === 'EI-120'
  ) {
    if (wingA !== 40 || wingB !== 40) {
      messages.push({
        severity: 'error',
        code: 'EI120_REQUIRES_V40',
        message: `LỖI KỸ THUẬT EI-120: Ống EI-120 Quay Ngoài bắt buộc dùng quy cách V40×40 (hiện đang chọn A=${wingA} × B=${wingB}).`,
      });
    }
  }

  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${t} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  if (L_in <= 20 || W_in <= 20) {
    messages.push({
      severity: 'error',
      code: 'INNER_TOO_SMALL',
      message: `Kích thước lọt lòng (${L_in} × ${W_in} mm) quá nhỏ so với cánh đột lỗ B = ${wingB} mm.`,
    });
  }

  if (resolvedHoleEdge <= 2 || resolvedHoleEdge >= wingB - 2) {
    messages.push({
      severity: 'warning',
      code: 'HOLE_EDGE_OUT_OF_WING',
      message: `Tim lỗ cách mép ngoài (${resolvedHoleEdge} mm) quá sát mép cánh đột lỗ B = ${wingB} mm.`,
    });
  }

  const outerBarSpan = swapOuterBars ? W_CAD : L_CAD;
  const innerBarFullSpan = swapOuterBars ? L_CAD : W_CAD;
  const innerBarBoltSpan = innerBarFullSpan - 2 * wingB;

  // DỒN PHẦN TRỪ 2*t SANG TẤM PHỦ BÌ (vốn đã có bậc khấu 2 đầu):
  // - outward-insert: thanh phủ bì khấu mỗi đầu B + t (cánh ôm còn P_in - 2*t = L_in - 2*t),
  //   còn 2 thanh lọt lòng giữ nguyên hình chữ nhật vuông trơn W_in!
  // - inward: thanh phủ bì vuông trơn L_CAD, giữ trừ 2*t trên thanh lọt lòng có ngàm vuông B - t!
  const outerInsertNotchLength = geometryMode === 'outward-insert' ? wingB + t : 0;
  const outerBarWingASpan =
    geometryMode === 'outward-insert'
      ? Math.max(0, outerBarSpan - 2 * outerInsertNotchLength)
      : outerBarSpan;

  const innerBarWingASpan =
    geometryMode === 'inward' ? innerBarFullSpan - 2 * t : innerBarBoltSpan;

  const inwardNotchWidth = Math.max(0, wingB - t);
  const outwardWrapChamfer = geometryMode === 'outward-wrap' ? Math.min(wingA / 2, wingB) : 0;

  return {
    geometryMode,
    offsetUsed,
    defaultOffset,
    holeEdgeOffset: resolvedHoleEdge,
    defaultHoleEdgeOffset,
    L_CAD,
    W_CAD,
    L_in,
    W_in,
    outerBarSpan,
    innerBarFullSpan,
    innerBarBoltSpan,
    outerInsertNotchLength,
    outerBarWingASpan,
    innerBarWingASpan,
    inwardNotchWidth,
    outwardWrapChamfer,
    messages,
  };
}
