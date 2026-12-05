import type {
  DuctType,
  FlangeOrientation,
  Phase1FlangeId,
  ValidationMessage,
} from './types';

/** Danh sách preset cánh V / U tiêu chuẩn */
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
  { id: 'V80x30', label: 'V80×30', wingA: 80, wingB: 30 },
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

/**
 * Hệ số bù trừ mặc định (mm) theo loại ống & chiều quay:
 * - Quay Trong (Ống thường & EI): -3 mm (phủ bì giảm 3)
 * - Quay Ngoài + Ống thường: +5 mm (lòng trong tăng 5)
 * - Quay Ngoài + EI-30/45/60/120: -3 mm (lòng trong giảm 3)
 */
export function getDefaultAssemblyOffset(
  ductType: DuctType,
  orientation: FlangeOrientation,
): number {
  if (orientation === 'inward') {
    return -3;
  }
  return ductType === 'normal' ? 5 : -3;
}

/**
 * Khoảng cách tim lỗ mặc định tính từ mép ngoài cánh đột lỗ B (mm):
 * - Quay Ngoài + EI-120: 8 mm từ mép ngoài (= 32 mm từ lòng trong với V40x40)
 * - Các trường hợp khác: Math.floor(B / 2)
 */
export function getDefaultHoleEdgeOffset(
  wingB: number,
  ductType: DuctType,
  orientation: FlangeOrientation,
): number {
  if (orientation === 'outward' && ductType === 'EI-120') {
    return 8;
  }
  return Math.floor(wingB / 2);
}

/**
 * Quy ước mép đầu miệng ống mô phỏng 3D đồng bộ EUSTEEL DUCT3D:
 * - Bích V ngoài + Ống thường (V30/V40/V50): bẻ lật mép +8 mm
 * - Bích V ngoài + EI / V80x30, Bích V trong, và Bích U: để thẳng +0 mm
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
  const isV30 = wingA === 30 && wingB === 30;
  const isV40 = wingA === 40 && wingB === 40;
  const isV50 = wingA === 50 && wingB === 50;
  return isV30 || isV40 || isV50 ? 8 : 0;
}

export interface RectAssemblyDimensions {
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
  /** Chiều dài tổng phương còn lại (2 thanh lọt lòng): mặc định W_CAD, khi swap = L_CAD */
  innerBarFullSpan: number;
  /** Chiều dài cánh đột lỗ của 2 thanh lọt lòng = innerBarFullSpan - 2*B */
  innerBarBoltSpan: number;
  /** Chiều dài cánh ôm A của 2 thanh lọt lòng (Quay Trong = innerBarFullSpan - 2*t; Quay Ngoài = innerBarBoltSpan) */
  innerBarWingASpan: number;
  /** Chiều rộng ngàm vuông mỗi đầu trên thanh lọt lòng Quay Trong = B - t */
  inwardNotchWidth: number;
  messages: ValidationMessage[];
}

/**
 * Tính toàn bộ kích thước lắp ghép L_CAD, W_CAD và kiểm tra điều kiện kỹ thuật (đặc biệt EI-120).
 */
export function computeRectAssemblyDimensions(input: {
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
  const defaultOffset = getDefaultAssemblyOffset(ductType, orientation);
  const offsetUsed = customOffset !== null && Number.isFinite(customOffset) ? customOffset : defaultOffset;

  const defaultHoleEdgeOffset = getDefaultHoleEdgeOffset(wingB, ductType, orientation);
  const resolvedHoleEdge =
    holeEdgeOffset !== null && Number.isFinite(holeEdgeOffset)
      ? holeEdgeOffset
      : defaultHoleEdgeOffset;

  let L_CAD: number;
  let W_CAD: number;
  let L_in: number;
  let W_in: number;

  if (orientation === 'inward') {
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

  // Kiểm tra lỗi kỹ thuật EI-120 Quay Ngoài bắt buộc V40x40
  if (orientation === 'outward' && ductType === 'EI-120') {
    if (wingA !== 40 || wingB !== 40) {
      messages.push({
        severity: 'error',
        code: 'EI120_REQUIRES_V40',
        message: `LỖI KỸ THUẬT EI-120: Ống EI-120 Quay Ngoài bắt buộc dùng quy cách V40×40 (hiện đang chọn ${wingA}×${wingB}).`,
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
  const innerBarWingASpan =
    orientation === 'inward' ? innerBarFullSpan - 2 * t : innerBarBoltSpan;
  const inwardNotchWidth = Math.max(0, wingB - t);

  return {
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
    innerBarWingASpan,
    inwardNotchWidth,
    messages,
  };
}
