import type {
  CustomEdgeHolesMap,
  HoleSpec,
  RectBoltHoleConfig,
  RectEdgeKey,
  ValidationMessage,
} from './types';

/** Preset lỗ Oval tiêu chuẩn xưởng (thống nhất trên toàn app v1.3) */
export interface OvalPreset {
  id: 'D8' | 'D10' | 'D12';
  boltLabel: 'Ø8' | 'Ø10' | 'Ø12';
  label: string;
  shortLabel: string;
  ovalWidth: number;
  ovalLength: number;
}

export const OVAL_PRESETS: OvalPreset[] = [
  { id: 'D8', boltLabel: 'Ø8', label: 'D8 (10×14)', shortLabel: 'Oval D8', ovalWidth: 10, ovalLength: 14 },
  { id: 'D10', boltLabel: 'Ø10', label: 'D10 (11×15)', shortLabel: 'Oval D10', ovalWidth: 11, ovalLength: 15 },
  { id: 'D12', boltLabel: 'Ø12', label: 'D12 (13×17)', shortLabel: 'Oval D12', ovalWidth: 13, ovalLength: 17 },
];

export const DEFAULT_ROUND_HOLE: HoleSpec = {
  shape: 'round',
  diameter: 12,
  ovalWidth: 10,
  ovalLength: 14,
  ovalOrientation: 'along',
  circularOvalOrientation: 'tangential',
};

/** Mặc định cho Hệ Bích: Oval D8 = 10 × 14 mm */
export const DEFAULT_OVAL_HOLE: HoleSpec = {
  shape: 'oval',
  diameter: 12,
  ovalWidth: 10,
  ovalLength: 14,
  ovalOrientation: 'along',
  circularOvalOrientation: 'tangential',
};

/** Mặc định cho Tai treo V / Tai treo U: Oval D10 = 11 × 15 mm */
export const DEFAULT_ACCESSORY_OVAL_HOLE: HoleSpec = {
  shape: 'oval',
  diameter: 10,
  ovalWidth: 11,
  ovalLength: 15,
  ovalOrientation: 'along',
  circularOvalOrientation: 'tangential',
};

/** Mặc định khi tạo mới: Bật lỗ đột, đổi đồng loạt, lỗ Oval D8 (10×14), Theo yêu cầu để trống */
export function createDefaultRectBoltConfig(): RectBoltHoleConfig {
  return {
    enabled: true,
    independentCornerHoles: false,
    mode: 'standard',
    customStep: null,
    edgeMin: null,
    edgeMax: null,
    skipCornerHoles: false,
    cornerHolesOnly: false,
    cornerHole: { ...DEFAULT_OVAL_HOLE },
    bodyHole: { ...DEFAULT_OVAL_HOLE },
  };
}

/** Lấy quy cách lỗ góc hiệu lực (khi chưa tách riêng thì đồng bộ tuyệt đối với bodyHole) */
export function getEffectiveCornerHoleSpec(config: RectBoltHoleConfig): HoleSpec {
  if (config.cornerHolesOnly === true) return config.bodyHole;
  return config.independentCornerHoles ? config.cornerHole : config.bodyHole;
}

/** Kiểm tra 2 quy cách lỗ có giống nhau hoàn toàn hay không */
export function areHoleSpecsEqual(a: HoleSpec, b: HoleSpec): boolean {
  if (a.shape !== b.shape) return false;
  if (a.shape === 'round') {
    return Math.abs(a.diameter - b.diameter) < 1e-6;
  }
  return (
    Math.abs(a.ovalWidth - b.ovalWidth) < 1e-6 &&
    Math.abs(a.ovalLength - b.ovalLength) < 1e-6
  );
}

/** Cảnh báo khi người dùng nhập lỗ Oval có chiều rộng > chiều dài (hình học tự chuẩn hóa min×max) */
export function validateOvalSpec(
  spec: HoleSpec,
  codeSuffix = 'BODY',
  contextLabel = 'Lỗ đột',
): ValidationMessage | null {
  if (spec.shape !== 'oval') return null;
  if (spec.ovalWidth > spec.ovalLength + 1e-6) {
    return {
      severity: 'warning',
      code: `OVAL_WIDTH_EXCEEDS_LENGTH_${codeSuffix}`,
      message: `${contextLabel}: lỗ Oval đang nhập rộng (${formatCleanNumber(spec.ovalWidth)}) > dài (${formatCleanNumber(spec.ovalLength)}) — hệ thống tự chuẩn hóa thành ${formatCleanNumber(spec.ovalLength)}×${formatCleanNumber(spec.ovalWidth)} mm.`,
    };
  }
  return null;
}

/**
 * Ký hiệu cỡ bulong gọn đúng thực tế thợ đột (Cách B trên bản vẽ PDF):
 * - Oval 10×14 -> 'oval Ø8'
 * - Oval 11×15 -> 'oval Ø10'
 * - Oval 13×17 -> 'oval Ø12'
 * - Oval tự do -> 'oval W×L'
 * - Tròn Ød -> 'Ød'
 */
export function formatHoleBoltTag(
  spec: HoleSpec,
  _ovalPresets: OvalPreset[] = OVAL_PRESETS,
): string {
  if (spec.shape === 'round') {
    return `Ø${formatCleanNumber(spec.diameter)}`;
  }
  return `oval ${formatCleanNumber(spec.ovalWidth)}x${formatCleanNumber(spec.ovalLength)}`;
}

/** Mô tả ngắn quy cách lỗ cho bản vẽ PDF / UI */
export function formatHoleSpecShort(
  spec: HoleSpec,
  _ovalPresets: OvalPreset[] = OVAL_PRESETS,
): string {
  if (spec.shape === 'round') {
    return `Tròn Ø${formatCleanNumber(spec.diameter)}`;
  }
  return `Lỗ oval ${formatCleanNumber(spec.ovalWidth)}x${formatCleanNumber(spec.ovalLength)}`;
}

/** Định dạng số gọn tối đa 2 chữ số thập phân, bỏ .00 */
export function formatCleanNumber(val: number, maxDecimals = 2): string {
  const rounded = Number(val.toFixed(maxDecimals));
  return String(rounded);
}

/**
 * Định dạng kích thước bước lỗ trên bản vẽ PDF:
 * - Khi roundSymmetricInteger = true (mặc định):
 *   + Nếu đúng số lẻ .5 (VD: 72.5) -> làm tròn xuống đối xứng (72 - 72), giữ nguyên tổng.
 *   + Các số thực khác (VD: 136.71, 114.25) -> làm tròn số nguyên gần nhất (137, 114).
 * - Khi roundSymmetricInteger = false: hiển thị số thực chính xác (VD: 72.5, 136.7).
 */
export function formatPdfStepDim(value: number, roundSymmetricInteger: boolean): string {
  if (!roundSymmetricInteger) {
    return formatCleanNumber(value, 1);
  }
  const frac = Math.abs(value - Math.floor(value));
  if (Math.abs(frac - 0.5) < 1e-6) {
    return String(Math.floor(value));
  }
  return String(Math.round(value));
}

export interface EdgeHoleDistribution {
  cornerPositions: number[];
  bodyPositions: number[];
  allPositions: number[];
  steps: number[];
  edgeFromInner: number | null;
  firstStepFromCorner: number | null;
  nominalStep: number;
  warnings: ValidationMessage[];
}

export const RECT_EDGE_KEYS: RectEdgeKey[] = ['top', 'bottom', 'left', 'right'];

export function hasActiveCustomEdgeHoles(config: RectBoltHoleConfig): boolean {
  const map = config.customEdgeHoles;
  if (!map) return false;
  return RECT_EDGE_KEYS.some((k) => {
    const ov = map[k];
    return ov !== undefined && ov.mode !== 'inherit';
  });
}

export function sanitizeCustomEdgeHoles(
  map?: CustomEdgeHolesMap,
): CustomEdgeHolesMap | undefined {
  if (!map) return undefined;
  const cleaned: CustomEdgeHolesMap = {};
  let hasAny = false;
  for (const k of RECT_EDGE_KEYS) {
    const ov = map[k];
    if (ov && ov.mode !== 'inherit') {
      cleaned[k] = ov;
      hasAny = true;
    }
  }
  return hasAny ? cleaned : undefined;
}

export function computeEdgeHoleDistribution(params: {
  K_CAD: number;
  wingB: number;
  holeEdgeOffset: number;
  config: RectBoltHoleConfig;
  axisLabel: string;
  standardMaxStep?: number;
  /** Vai trò thanh khi chia Từ tâm ra biên ('outer' = mốc tâm lỗ góc/mép ngoài, 'inner' = mốc mép đầu thanh wingB) */
  barRole?: 'outer' | 'inner';
}): EdgeHoleDistribution {
  const {
    K_CAD,
    wingB,
    holeEdgeOffset: d_lo,
    config,
    axisLabel,
    standardMaxStep = 150,
    barRole = 'inner',
  } = params;

  if (!config.enabled) {
    return {
      cornerPositions: [],
      bodyPositions: [],
      allPositions: [],
      steps: [],
      edgeFromInner: null,
      firstStepFromCorner: null,
      nominalStep: 0,
      warnings: [],
    };
  }

  if (config.cornerHolesOnly === true) {
    const cornerPositions: number[] =
      K_CAD > 2 * d_lo ? [d_lo, K_CAD - d_lo] : [K_CAD / 2];
    return {
      cornerPositions,
      bodyPositions: [],
      allPositions: [...cornerPositions],
      steps: [],
      edgeFromInner: null,
      firstStepFromCorner: null,
      nominalStep: 0,
      warnings: [],
    };
  }

  const warnings: ValidationMessage[] = [];

  const cornerPositions: number[] = config.skipCornerHoles
    ? []
    : K_CAD > 2 * d_lo
      ? [d_lo, K_CAD - d_lo]
      : [K_CAD / 2];

  const bodyPositions: number[] = [];
  let edgeFromInner: number | null = null;
  let nominalStep = 0;

  if (config.mode === 'center-one') {
    // Đúng 1 lỗ tại chính giữa cạnh (vẫn giữ 4 lỗ góc nếu skipCornerHoles = false)
    const mid = K_CAD / 2;
    if (K_CAD > 2 * d_lo + 4) {
      bodyPositions.push(mid);
      nominalStep = mid - d_lo;
    }
  } else if (config.mode === 'standard') {
    const span = K_CAD - 2 * d_lo;
    if (span > 0) {
      const N = Math.max(1, Math.ceil(span / Math.max(30, standardMaxStep)));
      const step = span / N;
      nominalStep = step;
      for (let i = 1; i < N; i++) {
        bodyPositions.push(d_lo + i * step);
      }
    }
  } else if (config.mode === 'center-out') {
    // Chia đối xứng Từ tâm ra biên: đặt 1 lỗ tâm tại K_CAD / 2, rải ±P, ±2P... tới mốc DIM mới
    if (
      config.customStep === null ||
      !Number.isFinite(config.customStep) ||
      config.customStep <= 0 ||
      config.edgeMin === null ||
      !Number.isFinite(config.edgeMin) ||
      config.edgeMin < 0 ||
      config.edgeMax === null ||
      !Number.isFinite(config.edgeMax) ||
      config.edgeMax < config.edgeMin
    ) {
      warnings.push({
        severity: 'warning',
        code: 'CENTER_OUT_PARAMS_REQUIRED',
        message: `Cạnh ${axisLabel}: chế độ Từ tâm ra biên cần nhập đủ Bước cố định P, Lỗ mép Min và Lỗ mép Max.`,
      });
    } else {
      const step = Math.max(10, config.customStep);
      const edgeMin = Math.max(0, config.edgeMin);
      const edgeMax = Math.max(edgeMin, config.edgeMax);
      const anchorStart =
        barRole === 'outer' ? (config.skipCornerHoles ? 0 : d_lo) : wingB;
      const anchorEnd = K_CAD - anchorStart;
      const mid = K_CAD / 2;
      const halfSpan = mid - anchorStart;
      nominalStep = step;

      if (halfSpan < edgeMin - 1e-6) {
        warnings.push({
          severity: 'error',
          code: `CENTER_OUT_SPAN_TOO_SMALL_${axisLabel}`,
          message: `Cạnh ${axisLabel}: nửa nhịp ${formatCleanNumber(Math.max(0, halfSpan), 1)} mm < Mép Min (${formatCleanNumber(edgeMin)} mm).`,
        });
      } else {
        const hasCornerAnchor = barRole === 'outer' && !config.skipCornerHoles;
        const effectiveEdgeMin = hasCornerAnchor ? Math.max(edgeMin, 1) : edgeMin;
        let kMax = Math.floor(halfSpan / step);
        let rem = halfSpan - kMax * step;
        if (kMax >= 1 && rem < effectiveEdgeMin - 1e-6) {
          kMax -= 1;
          rem = halfSpan - kMax * step;
        }

        bodyPositions.push(mid);
        for (let k = 1; k <= kMax; k++) {
          bodyPositions.push(mid - k * step, mid + k * step);
        }

        if (rem > edgeMax + 1e-6) {
          const pinOffset = Math.round((edgeMin + edgeMax) / 2);
          const gapToAdj = rem - pinOffset;
          const clearsCorner = !hasCornerAnchor || pinOffset > 0.5;
          if (
            clearsCorner &&
            pinOffset >= edgeMin - 1e-6 &&
            pinOffset <= edgeMax + 1e-6 &&
            gapToAdj >= edgeMin - 1e-6 &&
            anchorStart + pinOffset < mid - 1e-6
          ) {
            bodyPositions.push(anchorStart + pinOffset, anchorEnd - pinOffset);
            edgeFromInner = pinOffset;
          } else {
            edgeFromInner = rem;
            warnings.push({
              severity: 'error',
              code: `CENTER_OUT_PIN_CONFLICT_${axisLabel}`,
              message: `Cạnh ${axisLabel}: dư biên ${formatCleanNumber(rem, 1)} mm > Max (${formatCleanNumber(edgeMax)} mm) nhưng không chèn được lỗ chốt ${pinOffset} mm (cách lỗ kề ${formatCleanNumber(gapToAdj, 1)} < Min ${formatCleanNumber(edgeMin)} mm).`,
            });
          }
        } else {
          edgeFromInner = rem;
        }

        bodyPositions.sort((a, b) => a - b);
      }
    }
  } else {
    if (
      config.customStep === null ||
      !Number.isFinite(config.customStep) ||
      config.customStep <= 0 ||
      config.edgeMin === null ||
      !Number.isFinite(config.edgeMin) ||
      config.edgeMin < 0 ||
      config.edgeMax === null ||
      !Number.isFinite(config.edgeMax)
    ) {
      warnings.push({
        severity: 'warning',
        code: 'CUSTOM_PARAMS_REQUIRED',
        message: `Cạnh ${axisLabel}: chế độ Theo yêu cầu cần nhập đủ Bước lỗ, Mép Min và Mép Max.`,
      });
    } else if (config.edgeMax < config.edgeMin) {
      warnings.push({
        severity: 'warning',
        code: `CUSTOM_EDGE_RANGE_INVALID_${axisLabel}`,
        message: `Cạnh ${axisLabel}: Mép Max (${formatCleanNumber(config.edgeMax)} mm) nhỏ hơn Mép Min (${formatCleanNumber(config.edgeMin)} mm).`,
      });
    } else {
      const step = Math.max(10, config.customStep);
      const edgeMin = Math.max(0, config.edgeMin);
      const edgeMax = Math.max(edgeMin, config.edgeMax);
      const K_in = K_CAD - 2 * wingB;
      nominalStep = step;

      if (K_in >= 2 * edgeMin) {
        const n = Math.floor((K_in - 2 * edgeMin) / step);
        edgeFromInner = (K_in - n * step) / 2;

        for (let i = 0; i <= n; i++) {
          bodyPositions.push(wingB + edgeFromInner + i * step);
        }

        if (edgeFromInner > edgeMax + 1e-6) {
          warnings.push({
            severity: 'warning',
            code: `CUSTOM_EDGE_EXCEEDS_MAX_${axisLabel}`,
            message: `Cạnh ${axisLabel} (${K_CAD} mm): khoảng cách lỗ mép = ${formatCleanNumber(edgeFromInner, 1)} mm vượt quá KC mép Max (${edgeMax} mm).`,
          });
        }
      } else {
        warnings.push({
          severity: 'info',
          code: `CUSTOM_NO_BODY_HOLES_${axisLabel}`,
          message: `Cạnh ${axisLabel}: cạnh lọt lòng ${K_in} mm < 2×mép Min (${2 * edgeMin} mm) nên không đột lỗ thân.`,
        });
      }
    }
  }

  const allPositions = [...cornerPositions, ...bodyPositions].sort((a, b) => a - b);
  const steps: number[] = [];
  for (let i = 0; i < allPositions.length - 1; i++) {
    steps.push(allPositions[i + 1] - allPositions[i]);
  }

  let firstStepFromCorner: number | null = null;
  if (!config.skipCornerHoles && bodyPositions.length > 0 && cornerPositions.length === 2) {
    firstStepFromCorner = bodyPositions[0] - cornerPositions[0];
  } else if (steps.length > 0) {
    firstStepFromCorner = steps[0];
  }

  return {
    cornerPositions,
    bodyPositions,
    allPositions,
    steps,
    edgeFromInner,
    firstStepFromCorner,
    nominalStep,
    warnings,
  };
}

/**
 * Tính tọa độ hàng lỗ đinh tán dọc chính giữa bề rộng cánh ôm A:
 * - Tự động né vùng vát / ngàm / khấu 2 đầu (`safeStart` .. `safeEnd`)
 * - Bước lỗ <= maxStep (mặc định 100 mm), chia đều đối xứng tâm.
 */
export function computeRivetPositions(params: {
  safeStart: number;
  safeEnd: number;
  maxStep: number;
  edgeMargin?: number;
}): { positions: number[]; step: number } {
  const { safeStart, safeEnd, maxStep } = params;
  const usableLength = safeEnd - safeStart;
  if (usableLength <= 10) {
    return { positions: [], step: 0 };
  }

  const margin = Math.min(params.edgeMargin ?? 25, usableLength / 4);
  const x0 = safeStart + margin;
  const x1 = safeEnd - margin;
  const span = x1 - x0;

  if (span <= 0) {
    return { positions: [(safeStart + safeEnd) / 2], step: 0 };
  }

  const clampedMax = Math.max(20, maxStep);
  const N = Math.max(1, Math.ceil(span / clampedMax));
  const step = span / N;
  const positions: number[] = [];
  for (let i = 0; i <= N; i++) {
    positions.push(x0 + i * step);
  }
  return { positions, step };
}
