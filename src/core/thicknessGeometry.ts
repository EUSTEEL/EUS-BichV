import type {
  AccessoryId,
  BendNotchConfig,
  DuctType,
  FlangeOrientation,
  MarkConfig,
  ModuleSplitConfig,
  OuterBarMode,
  Phase1FlangeId,
  RectFlangeId,
  RectGeometryMode,
  StandaloneBarId,
  ValidationMessage,
} from './types';

export interface WingPreset {
  id: string;
  shortLabel: string;
  label: string;
  wingA: number;
  wingB: number;
}

/** 3 quy cách chính cho nhóm V Chuẩn (V3 / V4 / V5) */
export const STANDARD_V_PRESETS: WingPreset[] = [
  { id: 'V30x30', shortLabel: 'V3 (30×30)', label: 'V30×30', wingA: 30, wingB: 30 },
  { id: 'V40x40', shortLabel: 'V4 (40×40)', label: 'V40×40', wingA: 40, wingB: 40 },
  { id: 'V50x50', shortLabel: 'V5 (50×50)', label: 'V50×50', wingA: 50, wingB: 50 },
];

/** Bộ quy cách mở rộng (dùng cho Bích U & V Tùy chọn) */
export const WING_PRESETS: WingPreset[] = [
  ...STANDARD_V_PRESETS,
  { id: 'V80x30', shortLabel: 'V8 (80×30)', label: 'V80×30', wingA: 30, wingB: 80 },
];

export const THICKNESS_PRESETS = [1.5, 2, 3, 4, 5] as const;

export const DEFAULT_BEND_NOTCH: BendNotchConfig = {
  enabled: true,
  width: 1.0,
  depth: 2.0,
};

export const DEFAULT_MARK_CONFIG: MarkConfig = {
  enabled: null, // Tự động bật khi chia module; trong Trải tấm điều khiển độc lập qua công tắc Khắc Số Mục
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

export function isRectFlangeId(id: Phase1FlangeId): id is RectFlangeId {
  return (
    id === 'bich-v-vuong' ||
    id === 'bich-v8' ||
    id === 'bich-u-vuong' ||
    id === 'bich-v-tuy-chon'
  );
}

export function isAccessoryId(id: Phase1FlangeId): id is AccessoryId {
  return id === 'tai-treo-v' || id === 'tai-treo-u' || id === 'tai-treo-tuy-chon';
}

export function isStandaloneBarId(id: Phase1FlangeId): id is StandaloneBarId {
  return id === 'thanh-v-u';
}

export function isV80x30Spec(wingA: number, wingB: number): boolean {
  return wingA === 30 && wingB === 80;
}

/**
 * Xác định nhóm hình học xưởng cho bích chữ nhật (V Chuẩn, V8, Bích U, V Tùy chọn):
 * - 'inward': Quay Trong (phủ bì = L - 3, trừ 2*t trên thanh lọt lòng có ngàm B - t)
 * - 'outward-wrap': Bích V Ống thường Quay Ngoài (trừ V8/V80×30) -> cánh ôm bọc ngoài (L_in = L + 5), vát 45° nửa cánh ôm A/2
 * - 'outward-insert': Bích V EI Quay Ngoài, V8 (V80×30), Bích U -> cánh ôm nhét TRONG lòng ống (L_in = L - 3),
 *   KHÔNG vát 45°, 2 thanh lọt lòng vuông trơn, DỒN toàn bộ phần trừ 2*t sang 2 thanh phủ bì (khấu B + t mỗi đầu)!
 */
export function getRectGeometryMode(
  flangeType: RectFlangeId,
  ductType: DuctType,
  orientation: FlangeOrientation,
  wingA: number,
  wingB: number,
): RectGeometryMode {
  if (orientation === 'inward') {
    return 'inward';
  }
  if (
    flangeType === 'bich-u-vuong' ||
    flangeType === 'bich-v8' ||
    isV80x30Spec(wingA, wingB) ||
    ductType !== 'normal'
  ) {
    return 'outward-insert';
  }
  return 'outward-wrap';
}

export function getDefaultAssemblyOffset(
  flangeType: RectFlangeId,
  ductType: DuctType,
  orientation: FlangeOrientation,
  wingA: number,
  wingB: number,
  overrides?: { outwardWrapOffset?: number; inwardInsertOffset?: number },
): number {
  const mode = getRectGeometryMode(flangeType, ductType, orientation, wingA, wingB);
  return mode === 'outward-wrap'
    ? (overrides?.outwardWrapOffset ?? 5)
    : (overrides?.inwardInsertOffset ?? -3);
}

/**
 * Tim lỗ mặc định từ mép ngoài cánh đột lỗ B:
 * - Bích V (V Chuẩn / V Tùy chọn) + Quay Ngoài + EI-120:
 *   + V4 (40×40): 8 mm từ mép ngoài (32 mm từ lòng trong)
 *   + V5 (50×50): 10 mm từ mép ngoài (40 mm từ lòng trong)
 * - Các trường hợp khác: chính giữa cánh lỗ floor(B / 2).
 */
export function getDefaultHoleEdgeOffset(
  flangeType: RectFlangeId,
  wingA: number,
  wingB: number,
  ductType: DuctType,
  orientation: FlangeOrientation,
  overrides?: { ei120HoleEdgeV4?: number; ei120HoleEdgeV5?: number },
): number {
  if (
    (flangeType === 'bich-v-vuong' || flangeType === 'bich-v-tuy-chon') &&
    !isV80x30Spec(wingA, wingB) &&
    orientation === 'outward' &&
    ductType === 'EI-120'
  ) {
    if (wingA === 50 && wingB === 50) return overrides?.ei120HoleEdgeV5 ?? 10;
    return overrides?.ei120HoleEdgeV4 ?? 8;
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
  if (flangeType !== 'bich-v-vuong' && flangeType !== 'bich-v-tuy-chon') return 0;
  if (orientation !== 'outward') return 0;
  if (ductType !== 'normal') return 0;
  if (isV80x30Spec(wingA, wingB)) return 0;
  const isV30 = wingA === 30 && wingB === 30;
  const isV40 = wingA === 40 && wingB === 40;
  const isV50 = wingA === 50 && wingB === 50;
  return isV30 || isV40 || isV50 ? 8 : 0;
}

function roundClean(v: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

function fmtSigned(v: number): string {
  const r = roundClean(v, 2);
  return r >= 0 ? `+${r}` : `${r}`;
}

export interface ModuleSplitPlan {
  count: number;
  isSplit: boolean;
  /** Chiều dài danh nghĩa từng đoạn ống (mm, tổng = L) */
  nominalDuctLengths: number[];
  /** Chiều dài thực tế từng đoạn theo lòng trong L_in (mm, tổng = L_in) */
  innerLengths: number[];
  /** Chiều dài thực tế từng đoạn thanh phủ bì theo L_CAD (mm, tổng = L_CAD) */
  outerLengths: number[];
  /** Tọa độ X các vết cắt chia module trên khung lắp ghép L_CAD */
  cutXsOnFrame: number[];
  /** Ghi chú giải thích phân bổ phần bù (+5 / -3 mm) hiển thị gọn dưới ô chia mảnh */
  offsetNote: string | null;
}

/**
 * Lập phương án chia module dọc theo chiều dài L:
 * - Chia đều k đoạn (customLengths rỗng): lấy đúng L_in / k (VD 4500 quay ngoài -> 4505 / 2 = 2252.5 mm).
 * - Chia theo kích thước các đoạn ống không đều (VD 2500 + 2000): phân bổ nửa phần bù (+2.5 / -1.5 mm)
 *   vào 2 đoạn đầu mút (2 khung chữ C), đoạn giữa giữ nguyên kích thước ống!
 */
export function resolveModuleSplitPlan(args: {
  L: number;
  L_in: number;
  L_CAD: number;
  wingB: number;
  offsetUsed: number;
  geometryMode: RectGeometryMode;
  split?: ModuleSplitConfig;
}): ModuleSplitPlan {
  const { L, L_in, L_CAD, wingB: B, offsetUsed, geometryMode, split } = args;
  const count = Math.max(1, Math.min(12, Math.round(split?.count ?? 1)));

  if (count <= 1 || L_in <= 60) {
    return {
      count: 1,
      isSplit: false,
      nominalDuctLengths: [L],
      innerLengths: [L_in],
      outerLengths: [L_CAD],
      cutXsOnFrame: [],
      offsetNote: null,
    };
  }

  const custom = split?.customLengths ?? [];
  const hasCustom = custom.length >= count - 1;
  const minSeg = 40;

  let nominalDuctLengths: number[] = [];
  let innerLengths: number[] = [];
  let offsetNote: string;

  if (!hasCustom) {
    // Chia đều k mảnh: lấy đúng L_in / k (làm tròn 0.1 mm, đoạn cuối cân chính xác tổng L_in)
    const nomBase = roundClean(L / count, 1);
    let nomAcc = 0;
    for (let i = 0; i < count - 1; i++) {
      nominalDuctLengths.push(nomBase);
      nomAcc += nomBase;
    }
    nominalDuctLengths.push(roundClean(L - nomAcc, 2));

    // Nếu chia ra .5 chẵn (VD 4505 / 2 = 2252.5) giữ nguyên chính xác!
    const exactEach = L_in / count;
    const isExactHalf = Math.abs(exactEach * 2 - Math.round(exactEach * 2)) < 1e-6;
    const each = isExactHalf ? Math.round(exactEach * 2) / 2 : roundClean(exactEach, 1);
    let acc = 0;
    for (let i = 0; i < count - 1; i++) {
      innerLengths.push(each);
      acc += each;
    }
    innerLengths.push(roundClean(L_in - acc, 2));

    offsetNote = `Chia đều ${count} đoạn từ L lọt lòng ${roundClean(L_in, 1)} mm (ống ${L} ${fmtSigned(offsetUsed)} mm): ${innerLengths.map((v) => `${v}`).join(' + ')} mm.`;
  } else {
    // Chia không đều theo kích thước đoạn ống thực tế: phân bổ 1/2 phần bù vào 2 đoạn đầu mút, đoạn giữa giữ nguyên
    let nomUsed = 0;
    for (let i = 0; i < count - 1; i++) {
      const remainMin = (count - 1 - i) * minSeg;
      const maxAllowed = Math.max(minSeg, L - nomUsed - remainMin);
      const raw = custom[i];
      const val =
        Number.isFinite(raw) && raw > 0
          ? Math.max(minSeg, Math.min(maxAllowed, raw))
          : roundClean((L - nomUsed) / (count - i), 1);
      nominalDuctLengths.push(val);
      nomUsed += val;
    }
    nominalDuctLengths.push(roundClean(L - nomUsed, 2));

    const halfOff = roundClean(offsetUsed / 2, 2);
    if (geometryMode === 'inward') {
      // Quay trong: L_CAD = L + offsetUsed, L_in = L_CAD - 2*B -> mỗi đầu mút khung có phủ bì = nom + halfOff, lọt lòng = nom + halfOff - B
      innerLengths = nominalDuctLengths.map((nom, idx) => {
        if (idx === 0 || idx === count - 1) {
          return Math.max(20, roundClean(nom + halfOff - B, 2));
        }
        return nom;
      });
      const sumIn = innerLengths.reduce((s, v) => s + v, 0);
      innerLengths[count - 1] = roundClean(innerLengths[count - 1] + (L_in - sumIn), 2);
    } else {
      // Quay ngoài: L_in = L + offsetUsed -> 2 đầu mút cộng nửa phần bù (+2.5 hoặc -1.5), đoạn giữa giữ nguyên kích thước ống
      innerLengths = nominalDuctLengths.map((nom, idx) => {
        if (idx === 0 || idx === count - 1) {
          return Math.max(20, roundClean(nom + halfOff, 2));
        }
        return nom;
      });
      const sumIn = innerLengths.reduce((s, v) => s + v, 0);
      innerLengths[count - 1] = roundClean(innerLengths[count - 1] + (L_in - sumIn), 2);
    }

    const endLabel =
      geometryMode === 'inward'
        ? `mỗi đầu khung ${fmtSigned(halfOff)} mm`
        : `phân bổ ${fmtSigned(halfOff)} mm/đầu vào 2 khung C${count > 2 ? ', đoạn giữa giữ nguyên' : ''}`;
    offsetNote = `Bù ${fmtSigned(offsetUsed)} mm (${endLabel}) → Thực tế L lọt lòng: ${innerLengths
      .map((v, i) => `Đ${i + 1}=${v}`)
      .join(' · ')} mm.`;
  }

  // Chiều dài tương ứng nếu thanh L là thanh phủ bì (L_CAD = L_in + 2*B):
  // Đoạn 0 cộng +B trái, đoạn giữa giữ nguyên, đoạn cuối cộng +B phải
  const outerLengths = innerLengths.map((len, idx) => {
    let out = len;
    if (idx === 0) out += B;
    if (idx === count - 1) out += B;
    return roundClean(out, 2);
  });

  // Tọa độ X các đường cắt trên khung lắp ghép L_CAD (luôn đồng nhất bất kể hoán đổi phủ bì/lọt lòng!)
  const cutXsOnFrame: number[] = [];
  let accFrame = B;
  for (let i = 0; i < count - 1; i++) {
    accFrame += innerLengths[i];
    cutXsOnFrame.push(roundClean(accFrame, 2));
  }

  return {
    count,
    isSplit: true,
    nominalDuctLengths,
    innerLengths,
    outerLengths,
    cutXsOnFrame,
    offsetNote,
  };
}

/** Giữ lại hàm tương thích cho các module chỉ cần mảng số chia đều đơn giản */
export function resolveModuleSegmentLengths(
  totalSpan: number,
  split?: ModuleSplitConfig,
): number[] {
  const count = Math.max(1, Math.round(split?.count ?? 1));
  if (count <= 1 || totalSpan <= 60) {
    return [totalSpan];
  }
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
  /** Chiều dài cánh ôm A trên 2 thanh phủ bì */
  outerBarWingASpan: number;
  /** Chiều dài cánh ôm A trên 2 thanh lọt lòng (outward-wrap & outward-insert giữ vuông trơn = innerBarBoltSpan) */
  innerBarWingASpan: number;
  /** Chiều rộng ngàm vuông mỗi đầu trên thanh lọt lòng Quay Trong = B - t */
  inwardNotchWidth: number;
  /** Kích thước vát 45° nửa cánh ôm (chỉ dùng cho outward-wrap) = min(A/2, B) */
  outwardWrapChamfer: number;
  messages: ValidationMessage[];
}

export interface ResolvedOuterBarAxis {
  outerIsL: boolean;
  swapOuterBars: boolean;
  resolvedSide: 'long' | 'short';
  reason: 'manual' | 'split' | 'threshold' | 'default';
}

/**
 * Xác định cạnh nào đóng vai trò Cạnh phủ (bọc 2 đầu góc ngoài):
 * - 'long' / 'short': theo lựa chọn thủ công của người dùng.
 * - 'auto':
 *   + Ưu tiên 1 (Chia module): chia cạnh nào thì cạnh còn lại là Cạnh phủ
 *     (chia L -> W phủ; riêng V Tự Chọn chia W -> L phủ).
 *   + Ưu tiên 2 (Nguyên thanh mốc 500–2000 mm): nếu cạnh dài > 2000 mm VÀ cạnh ngắn > 500 mm
 *     -> tự đổi sang Cạnh ngắn phủ; ngược lại -> Cạnh dài phủ.
 */
export function resolveEffectiveOuterBarAxis(args: {
  L: number;
  W: number;
  outerBarMode?: OuterBarMode;
  swapOuterBars?: boolean;
  splitCountL?: number;
  splitCountW?: number;
  longThreshold?: number;
  shortThreshold?: number;
}): ResolvedOuterBarAxis {
  const {
    L,
    W,
    outerBarMode,
    swapOuterBars,
    splitCountL = 1,
    splitCountW = 1,
    longThreshold = 2000,
    shortThreshold = 500,
  } = args;

  const lIsLonger = L >= W;
  const longDim = Math.max(L, W);
  const shortDim = Math.min(L, W);

  let outerIsL: boolean;
  let reason: ResolvedOuterBarAxis['reason'];

  if (outerBarMode === 'long') {
    outerIsL = lIsLonger;
    reason = 'manual';
  } else if (outerBarMode === 'short') {
    outerIsL = !lIsLonger;
    reason = 'manual';
  } else if (swapOuterBars === true) {
    outerIsL = false;
    reason = 'manual';
  } else {
    const splitL = splitCountL > 1;
    const splitW = splitCountW > 1;
    if (splitL && !splitW) {
      outerIsL = false;
      reason = 'split';
    } else if (splitW && !splitL) {
      outerIsL = true;
      reason = 'split';
    } else if (longDim > longThreshold && shortDim > shortThreshold) {
      outerIsL = !lIsLonger;
      reason = 'threshold';
    } else {
      outerIsL = lIsLonger;
      reason = 'default';
    }
  }

  return {
    outerIsL,
    swapOuterBars: !outerIsL,
    resolvedSide: outerIsL === lIsLonger ? 'long' : 'short',
    reason,
  };
}

export function computeRectAssemblyDimensions(input: {
  flangeType: RectFlangeId;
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
  settingsOffsets?: {
    outwardWrapOffset?: number;
    inwardInsertOffset?: number;
    ei120HoleEdgeV4?: number;
    ei120HoleEdgeV5?: number;
  };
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
    settingsOffsets,
  } = input;

  const messages: ValidationMessage[] = [];
  const geometryMode = getRectGeometryMode(flangeType, ductType, orientation, wingA, wingB);
  const defaultOffset = getDefaultAssemblyOffset(
    flangeType,
    ductType,
    orientation,
    wingA,
    wingB,
    settingsOffsets,
  );
  const offsetUsed =
    customOffset !== null && Number.isFinite(customOffset) ? customOffset : defaultOffset;

  const defaultHoleEdgeOffset = getDefaultHoleEdgeOffset(
    flangeType,
    wingA,
    wingB,
    ductType,
    orientation,
    settingsOffsets,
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

  // v1.3: Mở rộng EI-120 Quay Ngoài cho CẢ V4 (40×40) và V5 (50×50); chỉ khóa/cảnh báo khi chọn V3 (hoặc khác V4/V5)
  if (
    (flangeType === 'bich-v-vuong' || flangeType === 'bich-v-tuy-chon') &&
    !isV80x30Spec(wingA, wingB) &&
    orientation === 'outward' &&
    ductType === 'EI-120'
  ) {
    const isV4 = wingA === 40 && wingB === 40;
    const isV5 = wingA === 50 && wingB === 50;
    if (!isV4 && !isV5) {
      messages.push({
        severity: 'error',
        code: 'EI120_REQUIRES_V4_OR_V5',
        message: `LỖI KỸ THUẬT EI-120: Ống EI-120 Quay Ngoài chỉ hỗ trợ quy cách V4 (40×40) hoặc V5 (50×50) — không dùng A=${wingA} × B=${wingB}.`,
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
      message: `Kích thước cạnh lọt lòng (${L_in} × ${W_in} mm) quá nhỏ so với cánh đột lỗ B = ${wingB} mm.`,
    });
  }

  if (resolvedHoleEdge <= 2 || resolvedHoleEdge >= wingB - 2) {
    messages.push({
      severity: 'error',
      code: 'HOLE_EDGE_OUT_OF_WING',
      message: `LỖI TIM LỖ: Tim lỗ cách mép ngoài (${resolvedHoleEdge} mm) nằm ngoài hoặc quá sát mép cánh đột lỗ B = ${wingB} mm (tọa độ phôi CNC được giới hạn an toàn trong cánh B).`,
    });
  }

  const outerBarSpan = swapOuterBars ? W_CAD : L_CAD;
  const innerBarFullSpan = swapOuterBars ? L_CAD : W_CAD;
  const innerBarBoltSpan = innerBarFullSpan - 2 * wingB;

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
