import type {
  DuctType,
  FlangeOrientation,
  Phase1FlangeId,
  RectGeometryMode,
  ValidationMessage,
} from './types';

/** Danh sách preset cánh V / U tiêu chuẩn (Lưu ý: V80x30 có cánh ôm A=30, cánh lỗ B=80) */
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

/** Kiểm tra quy cách đặc biệt V80×30 (cánh ôm A = 30, cánh lỗ B = 80) */
export function isV80x30Spec(wingA: number, wingB: number): boolean {
  return wingA === 30 && wingB === 80;
}

/**
 * Xác định nhóm hình học xưởng cho bích chữ nhật (V & U):
 * - 'inward': Quay Trong (cánh lỗ quay vào trong, cánh ôm lồng trong ống, L_CAD = L - 3)
 * - 'outward-wrap': Bích V Ống thường Quay Ngoài (trừ V80x30) -> cánh ôm bọc ngoài ống (L_in = L + 5), vát 45° nửa cánh ôm A/2
 * - 'outward-insert': Bích V EI Quay Ngoài, V80×30 Quay Ngoài, và Bích U Quay Ngoài -> cánh ôm nhét TRONG lòng ống (L_in = L - 3), KHÔNG vát 45°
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

/**
 * Hệ số bù trừ mặc định (mm) theo nhóm hình học:
 * - Quay Trong: -3 mm (phủ bì giảm 3)
 * - Quay Ngoài + Ống thường (bọc ngoài): +5 mm (lòng trong tăng 5)
 * - Quay Ngoài + EI / V80×30 / Bích U (nhét trong lòng ống): -3 mm (lòng trong giảm 3)
 */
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

/**
 * Khoảng cách tim lỗ mặc định tính từ mép ngoài cánh đột lỗ B (mm):
 * - Bích V Quay Ngoài + EI-120 (không phải V80×30): 8 mm từ mép ngoài (= 32 mm từ lòng trong với V40×40)
 * - Các trường hợp khác: Math.floor(B / 2)
 */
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

/**
 * Quy ước mép đầu miệng ống mô phỏng 3D đồng bộ EUSTEEL DUCT3D:
 * - Bích V ngoài + Ống thường (V30/V40/V50): bẻ lật mép +8 mm
 * - Bích V ngoài + EI / V80×30, Bích V trong, và Bích U: để thẳng +0 mm
 */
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
  /** Chiều dài phủ bì (2 thanh phủ bì): mặc định L_CAD, khi swap = W_CAD */
  outerBarSpan: number;
  /** Chiều dài phủ bì phương còn lại (2 thanh lọt lòng): mặc định W_CAD, khi swap = L_CAD */
  innerBarFullSpan: number;
  /** Chiều dài cánh đột lỗ của 2 thanh lọt lòng = innerBarFullSpan - 2*B */
  innerBarBoltSpan: number;
  /** Chiều dài cánh ôm A của 2 thanh phủ bì:
   *  - inward / outward-wrap: outerBarSpan
   *  - outward-insert: outerBarSpan - 2*B (= L_in) */
  outerBarWingASpan: number;
  /** Chiều dài cánh ôm A của 2 thanh lọt lòng:
   *  - inward: innerBarFullSpan - 2*t
   *  - outward-wrap: innerBarBoltSpan (= W_in)
   *  - outward-insert: innerBarBoltSpan - 2*t (= W_in - 2*t) */
  innerBarWingASpan: number;
  /** Chiều rộng ngàm vuông mỗi đầu trên thanh lọt lòng Quay Trong = B - t */
  inwardNotchWidth: number;
  /** Kích thước vát 45° nửa cánh ôm (chỉ dùng cho outward-wrap) = min(A/2, B) */
  outwardWrapChamfer: number;
  messages: ValidationMessage[];
}

/**
 * Tính toàn bộ kích thước lắp ghép L_CAD, W_CAD, nhóm hình học và kiểm tra điều kiện kỹ thuật.
 */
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

  // Kiểm tra lỗi kỹ thuật EI-120 Quay Ngoài trên Bích V (khi không phải V80×30) bắt buộc V40×40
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

  const outerBarWingASpan =
    geometryMode === 'outward-insert' ? outerBarSpan - 2 * wingB : outerBarSpan;

  const innerBarWingASpan =
    geometryMode === 'inward'
      ? innerBarFullSpan - 2 * t
      : geometryMode === 'outward-insert'
        ? innerBarBoltSpan - 2 * t
        : innerBarBoltSpan;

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
    outerBarWingASpan,
    innerBarWingASpan,
    inwardNotchWidth,
    outwardWrapChamfer,
    messages,
  };
}
