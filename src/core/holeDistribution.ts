import type { HoleSpec, RectBoltHoleConfig, ValidationMessage } from './types';

/** Preset lỗ Oval tiêu chuẩn xưởng */
export interface OvalPreset {
  id: string;
  label: string;
  ovalWidth: number;
  ovalLength: number;
}

export const OVAL_PRESETS: OvalPreset[] = [
  { id: 'D8', label: 'D8 (10×14)', ovalWidth: 10, ovalLength: 14 },
  { id: 'D10', label: 'D10 (12×16)', ovalWidth: 12, ovalLength: 16 },
  { id: 'D12', label: 'D12 (14×18)', ovalWidth: 14, ovalLength: 18 },
];

export const DEFAULT_ROUND_HOLE: HoleSpec = {
  shape: 'round',
  diameter: 12,
  ovalWidth: 10,
  ovalLength: 14,
  ovalOrientation: 'along',
  circularOvalOrientation: 'tangential',
};

export const DEFAULT_OVAL_HOLE: HoleSpec = {
  shape: 'oval',
  diameter: 12,
  ovalWidth: 10,
  ovalLength: 14,
  ovalOrientation: 'along',
  circularOvalOrientation: 'tangential',
};

export function createDefaultRectBoltConfig(): RectBoltHoleConfig {
  return {
    mode: 'standard',
    customStep: 100,
    edgeMin: 50,
    edgeMax: 120,
    skipCornerHoles: false,
    cornerHole: { ...DEFAULT_ROUND_HOLE },
    bodyHole: { ...DEFAULT_ROUND_HOLE },
  };
}

/** Mô tả ngắn quy cách lỗ cho bản vẽ PDF / UI */
export function formatHoleSpecShort(spec: HoleSpec): string {
  if (spec.shape === 'round') {
    return `Ø${formatCleanNumber(spec.diameter)}`;
  }
  return `Oval ${formatCleanNumber(spec.ovalWidth)}×${formatCleanNumber(spec.ovalLength)}`;
}

/** Định dạng số gọn tối đa 2 chữ số thập phân, bỏ .00 */
export function formatCleanNumber(val: number, maxDecimals = 2): string {
  const rounded = Number(val.toFixed(maxDecimals));
  return String(rounded);
}

/**
 * PA 1 — Định dạng kích thước bước lỗ trên bản vẽ PDF:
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
  /** Tọa độ tuyệt đối của các lỗ góc (trên thanh phủ bì, 0 hoặc 2 phần tử) */
  cornerPositions: number[];
  /** Tọa độ tuyệt đối của các lỗ thân (nằm trong khoảng giữa 2 đầu) */
  bodyPositions: number[];
  /** Tất cả tọa độ lỗ theo thứ tự tăng dần */
  allPositions: number[];
  /** Khoảng cách liên tiếp giữa các lỗ trong allPositions (mm thực chính xác) */
  steps: number[];
  /** Khoảng cách từ mép lọt lòng tới lỗ thân đầu tiên (chế độ Custom) */
  edgeFromInner: number | null;
  /** Khoảng cách từ tim lỗ góc tới lỗ thân đầu tiên (mm thực chính xác) */
  firstStepFromCorner: number | null;
  /** Bước lỗ thân thực tế (mm) */
  nominalStep: number;
  warnings: ValidationMessage[];
}

/**
 * Tính phân bố lỗ trên 1 cạnh có kích thước phủ bì K_CAD và cánh đột lỗ B.
 * - Chế độ Standard (< 150 mm):
 *   span = K_CAD - 2*d_lo
 *   N = Math.max(1, Math.ceil(span / 150))
 *   bước = span / N, các lỗ góc ở d_lo và K_CAD - d_lo, lỗ thân ở i = 1..N-1.
 * - Chế độ Custom:
 *   K_in = K_CAD - 2*B
 *   Nếu K_in < 2*edgeMin => 0 lỗ thân.
 *   Ngược lại n = Math.floor((K_in - 2*edgeMin) / step),
 *   edgeFromInner = (K_in - n * step) / 2,
 *   x_i = B + edgeFromInner + i * step (i = 0..n).
 * Luôn giữ đối xứng tâm tuyệt đối (PA 1) cho 3D và DXF.
 */
export function computeEdgeHoleDistribution(params: {
  K_CAD: number;
  wingB: number;
  holeEdgeOffset: number;
  config: RectBoltHoleConfig;
  axisLabel: string;
}): EdgeHoleDistribution {
  const { K_CAD, wingB, holeEdgeOffset: d_lo, config, axisLabel } = params;
  const warnings: ValidationMessage[] = [];

  const cornerPositions: number[] = config.skipCornerHoles
    ? []
    : K_CAD > 2 * d_lo
      ? [d_lo, K_CAD - d_lo]
      : [K_CAD / 2];

  const bodyPositions: number[] = [];
  let edgeFromInner: number | null = null;
  let nominalStep = 0;

  if (config.mode === 'standard') {
    const span = K_CAD - 2 * d_lo;
    if (span > 0) {
      // Đảm bảo bước lỗ < 150 mm (nếu span chia hết cho 150 như 300 thì bước = 150 -> tăng thêm 1 hoặc ceil(span / 149.999)?)
      // Theo công thức đặc tả chính xác: N = Math.max(1, Math.ceil(span / 150))
      const N = Math.max(1, Math.ceil(span / 150));
      const step = span / N;
      nominalStep = step;
      for (let i = 1; i < N; i++) {
        bodyPositions.push(d_lo + i * step);
      }
    }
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
          message: `Cạnh ${axisLabel} (${K_CAD} mm): khoảng cách lỗ mép tính ra = ${formatCleanNumber(edgeFromInner, 1)} mm vượt quá KC mép Max (${edgeMax} mm).`,
        });
      }
    } else {
      warnings.push({
        severity: 'info',
        code: `CUSTOM_NO_BODY_HOLES_${axisLabel}`,
        message: `Cạnh ${axisLabel}: lọt lòng ${K_in} mm < 2×mép Min (${2 * edgeMin} mm) nên không đột lỗ thân.`,
      });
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
 * - Tự động né vùng vát 45° / vùng ngàm vuông ở hai đầu (`safeStart` .. `safeEnd`)
 * - Bước lỗ <= maxStep (mặc định 100 mm), chia đều bằng nhau, đối xứng tâm.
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
