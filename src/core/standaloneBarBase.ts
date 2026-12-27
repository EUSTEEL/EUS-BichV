import {
  applyVBendNotches,
  cleanCoord,
  createHolePolylineFromSpec,
  distancePointToPolygonEdges,
  pointInPolygon,
  samplePolylinePoints,
} from './geometry2d';
import { getDynamicOvalPresets } from './globalSettings';
import {
  areHoleSpecsEqual,
  computeEdgeHoleDistribution,
  computeRivetPositions,
  createDefaultRectBoltConfig,
  formatCleanNumber,
  formatHoleBoltTag,
  getEffectiveCornerHoleSpec,
  validateOvalSpec,
} from './holeDistribution';
import { DEFAULT_BEND_NOTCH } from './thicknessGeometry';
import type {
  BarShape,
  BarWingKey,
  ComputeContext,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  GlobalSettings,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  StandaloneBarEndChamfer,
  StandaloneBarNotch,
  StandaloneBarPunchDrawing,
  ThanhVUParams,
  ValidationMessage,
  Vertex2D,
} from './types';
import { getVMaterialPdfValue, V_MATERIAL_PDF_LABEL } from './vMaterial';

export interface BarVPreset {
  id: 'V30' | 'V40' | 'V50' | 'V80';
  label: string;
  wingA: number;
  wingB: number;
}

export const BAR_V_PRESETS: readonly BarVPreset[] = [
  { id: 'V30', label: 'V30 (30×30)', wingA: 30, wingB: 30 },
  { id: 'V40', label: 'V40 (40×40)', wingA: 40, wingB: 40 },
  { id: 'V50', label: 'V50 (50×50)', wingA: 50, wingB: 50 },
  { id: 'V80', label: 'V80 (30×80)', wingA: 30, wingB: 80 },
] as const;

export interface BarUPreset {
  id: string;
  label: string;
  wingA: number;
  wingB: number;
  lipG: number;
}

export const BAR_U_PRESETS: readonly BarUPreset[] = [
  { id: 'U30', label: '30×30×10', wingA: 30, wingB: 30, lipG: 10 },
  { id: 'U40', label: '40×40×10', wingA: 40, wingB: 40, lipG: 10 },
  { id: 'U50', label: '50×50×12', wingA: 50, wingB: 50, lipG: 12 },
] as const;

export function createDefaultEndChamfer(): StandaloneBarEndChamfer {
  return {
    enabled: false,
    mode: '45deg',
    size: 20,
    lengthX: 20,
    depthY: 20,
    wings: ['A'],
  };
}

export function createDefaultThanhVUParams(barShape: BarShape = 'v'): ThanhVUParams {
  return {
    barShape,
    L: 1000,
    wingA: 40,
    wingB: 40,
    lipG: 10,
    thickness: 2,
    holeEdgeOffset: null,
    holes: createDefaultRectBoltConfig(),
    rivet: {
      mode: 'weld',
      diameter: 4,
      maxStep: 100,
    },
    bendNotch: { ...DEFAULT_BEND_NOTCH },
    endChamfers: {
      left: createDefaultEndChamfer(),
      right: createDefaultEndChamfer(),
    },
    freeNotches: [],
  };
}

export function getStandaloneBarDefaultHoleEdgeOffset(wingB: number): number {
  return Math.floor(Math.max(15, wingB) / 2);
}

export function getEffectiveChamferDims(ch: StandaloneBarEndChamfer): { dx: number; dy: number } {
  if (!ch.enabled) return { dx: 0, dy: 0 };
  if (ch.mode === '45deg') {
    const s = Number.isFinite(ch.size) ? Math.max(0, ch.size) : 0;
    return { dx: s, dy: s };
  }
  const dx = Number.isFinite(ch.lengthX) ? Math.max(0, ch.lengthX) : 0;
  const dy = Number.isFinite(ch.depthY) ? Math.max(0, ch.depthY) : 0;
  return { dx, dy };
}

export function computeChamferAngleDeg(dx: number, dy: number): number {
  if (dx <= 1e-6 || dy <= 1e-6) return 0;
  return Number(((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1));
}

export function hasStandaloneBarCustomFreeHoles(params: ThanhVUParams): boolean {
  const ov = params.holes.customEdgeHoles?.top;
  return ov !== undefined && ov.mode === 'free';
}

function holeHalfExtentAlongBar(spec: HoleSpec): number {
  if (spec.shape === 'round') return spec.diameter / 2;
  return Math.max(spec.ovalWidth, spec.ovalLength) / 2;
}

function dedupeCollinearVertices(verts: Vertex2D[]): Vertex2D[] {
  const out: Vertex2D[] = [];
  for (const v of verts) {
    const c: Vertex2D = { x: cleanCoord(v.x), y: cleanCoord(v.y) };
    const prev = out[out.length - 1];
    if (prev && Math.hypot(c.x - prev.x, c.y - prev.y) < 1e-4) continue;
    out.push(c);
  }
  while (
    out.length >= 2 &&
    Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-4
  ) {
    out.pop();
  }
  // Khử các điểm nằm thẳng hàng thừa giữa 2 đoạn thẳng liên tiếp
  const simplified: Vertex2D[] = [];
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const prev = out[(i - 1 + n) % n];
    const cur = out[i];
    const next = out[(i + 1) % n];
    const ux = cur.x - prev.x;
    const uy = cur.y - prev.y;
    const vx = next.x - cur.x;
    const vy = next.y - cur.y;
    const cross = Math.abs(ux * vy - uy * vx);
    const dot = ux * vx + uy * vy;
    if (cross < 1e-4 && dot >= 0) continue;
    simplified.push(cur);
  }
  return simplified.length >= 3 ? simplified : out;
}

/**
 * Đánh giá biên 1D liên tục từng đoạn tuyến tính theo hoành độ X (`yTop(x)` hoặc `yBot(x)`):
 * - Mỗi khoảng `[x0, x1]` (giữa các tọa độ break X) có giá trị biên tại đầu trái `yL` và đầu phải `yR`.
 * - Đảm bảo toán học 100% đơn giản, không bao giờ sinh tự cắt dù nhiều vát/khấu sát hoặc đè nhau.
 */
interface PiecewiseLinearSegment {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function buildPiecewiseEnvelope(args: {
  L: number;
  baseY: number;
  dir: 'down' | 'up';
  clampMinY: number;
  clampMaxY: number;
  notches: Array<{ x0: number; x1: number; depth: number }>;
  leftChamfer: { dx: number; dy: number } | null;
  rightChamfer: { dx: number; dy: number } | null;
}): PiecewiseLinearSegment[] {
  const { L, baseY, dir, clampMinY, clampMaxY, notches, leftChamfer, rightChamfer } = args;
  const breakSet = new Set<number>([0, cleanCoord(L)]);

  const pushBreak = (x: number) => {
    const cx = cleanCoord(Math.max(0, Math.min(L, x)));
    breakSet.add(cx);
  };

  for (const nt of notches) {
    pushBreak(nt.x0);
    pushBreak(nt.x1);
  }
  if (leftChamfer && leftChamfer.dx > 1e-4 && leftChamfer.dy > 1e-4) {
    pushBreak(leftChamfer.dx);
  }
  if (rightChamfer && rightChamfer.dx > 1e-4 && rightChamfer.dy > 1e-4) {
    pushBreak(L - rightChamfer.dx);
  }

  // Thêm giao điểm giữa đường vát nghiêng và độ sâu vết khấu (nếu vát cắt ngang đáy khấu)
  if (leftChamfer && leftChamfer.dx > 1e-4 && leftChamfer.dy > 1e-4) {
    for (const nt of notches) {
      if (nt.depth < leftChamfer.dy - 1e-4 && nt.depth > 1e-4) {
        const xCross = leftChamfer.dx * (1 - nt.depth / leftChamfer.dy);
        if (xCross > nt.x0 + 1e-4 && xCross < nt.x1 - 1e-4) {
          pushBreak(xCross);
        }
      }
    }
  }
  if (rightChamfer && rightChamfer.dx > 1e-4 && rightChamfer.dy > 1e-4) {
    for (const nt of notches) {
      if (nt.depth < rightChamfer.dy - 1e-4 && nt.depth > 1e-4) {
        const xCross = L - rightChamfer.dx * (1 - nt.depth / rightChamfer.dy);
        if (xCross > nt.x0 + 1e-4 && xCross < nt.x1 - 1e-4) {
          pushBreak(xCross);
        }
      }
    }
  }
  // Giao điểm 2 đường vát nếu vát trái & phải giao nhau
  if (
    leftChamfer &&
    rightChamfer &&
    leftChamfer.dx > 1e-4 &&
    rightChamfer.dx > 1e-4 &&
    leftChamfer.dx > L - rightChamfer.dx
  ) {
    // leftDepth(x) = dyL*(1 - x/dxL); rightDepth(x) = dyR*(1 - (L-x)/dxR)
    const aL = -leftChamfer.dy / leftChamfer.dx;
    const bL = leftChamfer.dy;
    const aR = rightChamfer.dy / rightChamfer.dx;
    const bR = rightChamfer.dy * (1 - L / rightChamfer.dx);
    if (Math.abs(aL - aR) > 1e-6) {
      const xCross = (bR - bL) / (aL - aR);
      if (xCross > 1e-4 && xCross < L - 1e-4) pushBreak(xCross);
    }
  }

  const breaks = Array.from(breakSet).sort((a, b) => a - b);

  const evalDepthAt = (x: number, side: 'right' | 'left'): number => {
    let maxD = 0;
    const probeX = side === 'right' ? x + 1e-5 : x - 1e-5;
    for (const nt of notches) {
      if (probeX > nt.x0 && probeX < nt.x1) {
        if (nt.depth > maxD) maxD = nt.depth;
      }
    }
    if (leftChamfer && leftChamfer.dx > 1e-4 && leftChamfer.dy > 1e-4 && x <= leftChamfer.dx + 1e-6) {
      const d = leftChamfer.dy * Math.max(0, 1 - x / leftChamfer.dx);
      if (d > maxD) maxD = d;
    }
    if (
      rightChamfer &&
      rightChamfer.dx > 1e-4 &&
      rightChamfer.dy > 1e-4 &&
      x >= L - rightChamfer.dx - 1e-6
    ) {
      const d = rightChamfer.dy * Math.max(0, 1 - (L - x) / rightChamfer.dx);
      if (d > maxD) maxD = d;
    }
    return maxD;
  };

  const clampY = (y: number) => cleanCoord(Math.max(clampMinY, Math.min(clampMaxY, y)));
  const segs: PiecewiseLinearSegment[] = [];

  for (let i = 0; i < breaks.length - 1; i++) {
    const x0 = breaks[i];
    const x1 = breaks[i + 1];
    if (x1 - x0 < 1e-4) continue;
    const d0 = evalDepthAt(x0, 'right');
    const d1 = evalDepthAt(x1, 'left');
    const y0 = dir === 'down' ? clampY(baseY - d0) : clampY(baseY + d0);
    const y1 = dir === 'down' ? clampY(baseY - d1) : clampY(baseY + d1);
    segs.push({ x0, x1, y0, y1 });
  }

  return segs;
}

function profileToPointsForward(segs: PiecewiseLinearSegment[]): Vertex2D[] {
  const pts: Vertex2D[] = [];
  for (const s of segs) {
    const p0: Vertex2D = { x: s.x0, y: s.y0 };
    const p1: Vertex2D = { x: s.x1, y: s.y1 };
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(prev.x - p0.x, prev.y - p0.y) > 1e-4) {
      pts.push(p0);
    }
    pts.push(p1);
  }
  return pts;
}

function profileToPointsReverse(segs: PiecewiseLinearSegment[]): Vertex2D[] {
  const pts: Vertex2D[] = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    const p1: Vertex2D = { x: s.x1, y: s.y1 };
    const p0: Vertex2D = { x: s.x0, y: s.y0 };
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(prev.x - p1.x, prev.y - p1.y) > 1e-4) {
      pts.push(p1);
    }
    pts.push(p0);
  }
  return pts;
}

/**
 * Tách các đa giác vật liệu còn lại của 1 cánh (dải Y ∈ [yMin, yMax]) từ hồ sơ biên trên/dưới
 * phục vụ gấp 3D chính xác từng vết vát chéo và từng vết khấu chữ nhật trên từng cánh A / B / G.
 */
function extractStripPolygonsFromProfile(
  segs: PiecewiseLinearSegment[],
  yMin: number,
  yMax: number,
  profileSide: 'top' | 'bottom',
): Vertex2D[][] {
  // Chia thành các cụm đoạn liên tục mà cánh còn vật liệu (> 0.1 mm)
  const polys: Vertex2D[][] = [];
  let run: PiecewiseLinearSegment[] = [];

  const flushRun = () => {
    if (run.length === 0) return;
    const verts: Vertex2D[] = [];
    if (profileSide === 'top') {
      // Đáy nằm ở y = yMin (trái → phải), đỉnh theo profile (phải → trái)
      const xStart = run[0].x0;
      const xEnd = run[run.length - 1].x1;
      verts.push({ x: xStart, y: yMin }, { x: xEnd, y: yMin });
      for (const p of profileToPointsReverse(run)) {
        verts.push({ x: p.x, y: Math.max(yMin, Math.min(yMax, p.y)) });
      }
    } else {
      // Đáy theo profile (trái → phải), đỉnh nằm ở y = yMax (phải → trái)
      const xStart = run[0].x0;
      const xEnd = run[run.length - 1].x1;
      for (const p of profileToPointsForward(run)) {
        verts.push({ x: p.x, y: Math.max(yMin, Math.min(yMax, p.y)) });
      }
      verts.push({ x: xEnd, y: yMax }, { x: xStart, y: yMax });
    }
    const clean = dedupeCollinearVertices(verts);
    if (clean.length >= 3) {
      polys.push(clean);
    }
    run = [];
  };

  for (const s of segs) {
    const h0 = profileSide === 'top' ? s.y0 - yMin : yMax - s.y0;
    const h1 = profileSide === 'top' ? s.y1 - yMin : yMax - s.y1;
    if (h0 <= 0.1 && h1 <= 0.1) {
      flushRun();
    } else {
      run.push(s);
    }
  }
  flushRun();

  return polys;
}

export interface StandaloneBarFlatGeometry {
  L: number;
  wingA: number;
  wingB: number;
  lipG: number;
  blankH: number;
  yB0: number;
  yB1: number;
  yA1: number;
  rawContour: Polyline2D;
  contour: Polyline2D;
  bendGuides: NonNullable<FlatPart2D['bendGuides']>;
  /** Đa giác 2D từng mảnh còn lại trên từng cánh (tọa độ phôi phẳng) dùng dựng 3D gấp 90° chính xác */
  wingAPolys: Vertex2D[][];
  wingBPolys: Vertex2D[][];
  wingGPolys: Vertex2D[][];
  /** Khoảng an toàn cánh A (yTop = yA1) dùng để đặt nhãn PDF & rải đinh tán Ø4 */
  wingAIntactSpans: Array<{ x0: number; x1: number }>;
  /** Đánh dấu phôi có vát/khấu phức tạp nên không gộp Co-Edge cắt hở trên Trải tấm */
  coEdgeBlocked: boolean;
  messages: ValidationMessage[];
  chamferSummary?: string;
  notchSummary?: string;
}

export function buildStandaloneBarFlatGeometry(params: ThanhVUParams): StandaloneBarFlatGeometry {
  const messages: ValidationMessage[] = [];
  const isU = params.barShape === 'u';
  const L = Number.isFinite(params.L) ? Math.max(40, params.L) : 1000;
  const A = Number.isFinite(params.wingA) ? Math.max(15, params.wingA) : 40;
  const B = Number.isFinite(params.wingB) ? Math.max(15, params.wingB) : 40;
  const G = isU ? (Number.isFinite(params.lipG) ? Math.max(4, params.lipG) : 10) : 0;
  const t = Number.isFinite(params.thickness) ? params.thickness : 2;

  if (!Number.isFinite(params.L) || params.L < 40) {
    messages.push({
      severity: 'error',
      code: 'BAR_LENGTH_TOO_SMALL',
      message: `Chiều dài thanh L phải từ 40 mm trở lên (đang nhập ${formatCleanNumber(params.L)} mm).`,
    });
  }
  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${formatCleanNumber(t)} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  const yB0 = cleanCoord(G);
  const yB1 = cleanCoord(G + B);
  const yA1 = cleanCoord(G + B + A);
  const blankH = yA1;

  // 1. Validate & chuẩn hóa Vát đầu (Trái / Phải)
  const validateChamferEnd = (
    side: 'left' | 'right',
    ch: StandaloneBarEndChamfer,
  ): {
    wingA: { dx: number; dy: number } | null;
    wingB: { dx: number; dy: number } | null;
    wingG: { dx: number; dy: number } | null;
  } => {
    if (!ch?.enabled) return { wingA: null, wingB: null, wingG: null };
    const sideLbl = side === 'left' ? 'Đầu trái' : 'Đầu phải';
    const { dx, dy } = getEffectiveChamferDims(ch);
    const wings = (ch.wings ?? []).filter((w) => (isU ? true : w !== 'G'));

    if (dx <= 0.1 || dy <= 0.1) {
      messages.push({
        severity: 'error',
        code: `CHAMFER_INVALID_SIZE_${side.toUpperCase()}`,
        message: `Vát ${sideLbl.toLowerCase()}: kích thước vát phải lớn hơn 0 mm.`,
      });
      return { wingA: null, wingB: null, wingG: null };
    }
    if (wings.length === 0) {
      messages.push({
        severity: 'warning',
        code: `CHAMFER_NO_WING_${side.toUpperCase()}`,
        message: `Vát ${sideLbl.toLowerCase()}: chưa chọn cánh áp dụng.`,
      });
      return { wingA: null, wingB: null, wingG: null };
    }
    if (!isU && ch.wings.includes('G')) {
      messages.push({
        severity: 'warning',
        code: `CHAMFER_WING_G_ON_V_${side.toUpperCase()}`,
        message: `Thanh V không có gờ G — tự bỏ qua vát trên gờ G ở ${sideLbl.toLowerCase()}.`,
      });
    }
    if (dx >= L - 4) {
      messages.push({
        severity: 'error',
        code: `CHAMFER_EXCEEDS_LENGTH_${side.toUpperCase()}`,
        message: `Vát ${sideLbl.toLowerCase()}: chiều dài vát (${formatCleanNumber(dx)} mm) vượt quá chiều dài thanh L = ${formatCleanNumber(L)} mm.`,
      });
    }

    const clampWing = (
      wing: BarWingKey,
      maxDepth: number,
    ): { dx: number; dy: number } | null => {
      if (!wings.includes(wing)) return null;
      if (dy > maxDepth + 1e-6) {
        messages.push({
          severity: 'error',
          code: `CHAMFER_EXCEEDS_WING_${wing}_${side.toUpperCase()}`,
          message: `Vát ${sideLbl.toLowerCase()} trên cánh ${wing}: chiều sâu (${formatCleanNumber(dy)} mm) vượt bề rộng cánh ${wing} = ${formatCleanNumber(maxDepth)} mm.`,
        });
      }
      return {
        dx: cleanCoord(Math.min(dx, Math.max(1, L / 2 - 2))),
        dy: cleanCoord(Math.min(dy, maxDepth)),
      };
    };

    return {
      wingA: clampWing('A', A),
      wingB: clampWing('B', B),
      wingG: isU ? clampWing('G', G) : null,
    };
  };

  const leftCh = validateChamferEnd('left', params.endChamfers.left);
  const rightCh = validateChamferEnd('right', params.endChamfers.right);

  if (
    params.endChamfers.left.enabled &&
    params.endChamfers.right.enabled &&
    getEffectiveChamferDims(params.endChamfers.left).dx +
      getEffectiveChamferDims(params.endChamfers.right).dx >
      L - 4
  ) {
    messages.push({
      severity: 'error',
      code: 'CHAMFERS_OVERLAP_LENGTH',
      message: `Tổng chiều dài vát 2 đầu vượt quá chiều dài thanh L = ${formatCleanNumber(L)} mm.`,
    });
  }

  // 2. Validate & chuẩn hóa Khấu tự do theo ý trên cánh A / B / G
  const notchesA: Array<{ x0: number; x1: number; depth: number; anchor: StandaloneBarNotch['anchor'] }> = [];
  const notchesBot: Array<{ x0: number; x1: number; depth: number; anchor: StandaloneBarNotch['anchor'] }> = [];
  // Riêng Thanh U có thể khấu ngàm đầu trái/phải trên cánh B (giữa G và A)
  let uWingBLeftInset = 0;
  let uWingBRightInset = 0;
  let hasMidXNotch = false;

  const wingMaxDepth = (w: BarWingKey): number => (w === 'A' ? A : w === 'B' ? B : G);

  (params.freeNotches ?? []).forEach((nt, idx) => {
    const tag = `Vết khấu #${idx + 1} (cánh ${nt.wing})`;
    if (!isU && nt.wing === 'G') {
      messages.push({
        severity: 'error',
        code: `NOTCH_WING_G_ON_V_${idx}`,
        message: `${tag}: Thanh V không có gờ G.`,
      });
      return;
    }
    if (!Number.isFinite(nt.length) || nt.length <= 0 || !Number.isFinite(nt.depth) || nt.depth <= 0) {
      messages.push({
        severity: 'error',
        code: `NOTCH_INVALID_SIZE_${idx}`,
        message: `${tag}: chiều dài và chiều sâu phải lớn hơn 0 mm.`,
      });
      return;
    }
    const maxD = wingMaxDepth(nt.wing);
    if (nt.depth > maxD + 1e-6) {
      messages.push({
        severity: 'error',
        code: `NOTCH_DEPTH_EXCEEDS_WING_${idx}`,
        message: `${tag}: chiều sâu ${formatCleanNumber(nt.depth)} mm vượt bề rộng cánh ${nt.wing} (${formatCleanNumber(maxD)} mm).`,
      });
    }

    let x0: number;
    let x1: number;
    if (nt.anchor === 'left') {
      x0 = 0;
      x1 = nt.length;
    } else if (nt.anchor === 'right') {
      x0 = L - nt.length;
      x1 = L;
    } else {
      hasMidXNotch = true;
      const rawX = Number.isFinite(nt.x) ? (nt.x as number) : 0;
      x0 = rawX;
      x1 = rawX + nt.length;
    }

    if (x0 < -1e-4 || x1 > L + 1e-4 || nt.length >= L - 4) {
      messages.push({
        severity: 'error',
        code: `NOTCH_OUT_OF_BOUNDS_${idx}`,
        message: `${tag}: đoạn khấu [${formatCleanNumber(x0, 1)}..${formatCleanNumber(x1, 1)} mm] vượt biên chiều dài thanh L = ${formatCleanNumber(L)} mm.`,
      });
    }

    const clampedX0 = cleanCoord(Math.max(0, Math.min(L - 0.5, x0)));
    const clampedX1 = cleanCoord(Math.max(clampedX0 + 0.5, Math.min(L, x1)));
    const clampedDepth = cleanCoord(Math.min(nt.depth, maxD));

    if (nt.wing === 'A') {
      notchesA.push({ x0: clampedX0, x1: clampedX1, depth: clampedDepth, anchor: nt.anchor });
    } else if (!isU && nt.wing === 'B') {
      notchesBot.push({ x0: clampedX0, x1: clampedX1, depth: clampedDepth, anchor: nt.anchor });
    } else if (isU && nt.wing === 'G') {
      notchesBot.push({ x0: clampedX0, x1: clampedX1, depth: clampedDepth, anchor: nt.anchor });
    } else if (isU && nt.wing === 'B') {
      if (nt.anchor === 'x') {
        messages.push({
          severity: 'error',
          code: `NOTCH_U_WING_B_MID_${idx}`,
          message: `${tag}: Trên Thanh U, cánh B nằm giữa cánh A và gờ G nên chỉ khấu được ở đầu trái hoặc đầu phải.`,
        });
      } else if (nt.anchor === 'left') {
        uWingBLeftInset = Math.max(uWingBLeftInset, cleanCoord(Math.min(nt.length, L / 2 - 2)));
      } else {
        uWingBRightInset = Math.max(uWingBRightInset, cleanCoord(Math.min(nt.length, L / 2 - 2)));
      }
    }
  });

  // Kiểm tra chồng lấn giữa các vết khấu trên cùng 1 mép (cảnh báo nhẹ, envelope tự hợp nhất an toàn)
  const checkOverlapList = (
    list: Array<{ x0: number; x1: number; depth: number }>,
    wingLabel: string,
  ) => {
    const sorted = [...list].sort((a, b) => a.x0 - b.x0);
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i].x1 > sorted[i + 1].x0 + 0.05) {
        messages.push({
          severity: 'warning',
          code: `NOTCH_OVERLAP_${wingLabel}`,
          message: `Cánh ${wingLabel}: có 2 vết khấu chồng lấn nhau — hệ thống đã tự hợp nhất biên cắt chống tự cắt.`,
        });
        break;
      }
    }
  };
  checkOverlapList(notchesA, 'A');
  checkOverlapList(notchesBot, isU ? 'G' : 'B');

  if (isU && uWingBLeftInset + uWingBRightInset >= L - 4) {
    messages.push({
      severity: 'error',
      code: 'NOTCH_U_WING_B_TOO_LONG',
      message: `Thanh U: tổng chiều dài khấu 2 đầu cánh B vượt quá chiều dài thanh L = ${formatCleanNumber(L)} mm.`,
    });
    uWingBLeftInset = Math.min(uWingBLeftInset, L / 2 - 2);
    uWingBRightInset = Math.min(uWingBRightInset, L / 2 - 2);
  }

  // 3. Dựng hồ sơ biên trên (cánh A) và biên dưới (cánh B với V, gờ G với U)
  const topSegs = buildPiecewiseEnvelope({
    L,
    baseY: yA1,
    dir: 'down',
    clampMinY: yB1,
    clampMaxY: yA1,
    notches: notchesA,
    leftChamfer: leftCh.wingA,
    rightChamfer: rightCh.wingA,
  });

  const botSegs = buildPiecewiseEnvelope({
    L,
    baseY: 0,
    dir: 'up',
    clampMinY: 0,
    clampMaxY: isU ? yB0 : yB1,
    notches: notchesBot,
    leftChamfer: isU ? leftCh.wingG : leftCh.wingB,
    rightChamfer: isU ? rightCh.wingG : rightCh.wingB,
  });

  // Kiểm tra chống tự cắt / đứt thân (yTop(x) - yBot(x) >= 2 mm trên mọi đoạn X)
  const checkXs = new Set<number>([0, L]);
  for (const s of topSegs) {
    checkXs.add(s.x0);
    checkXs.add(s.x1);
    checkXs.add(cleanCoord((s.x0 + s.x1) / 2));
  }
  for (const s of botSegs) {
    checkXs.add(s.x0);
    checkXs.add(s.x1);
    checkXs.add(cleanCoord((s.x0 + s.x1) / 2));
  }

  const evalProfileY = (segs: PiecewiseLinearSegment[], x: number): number => {
    for (const s of segs) {
      if (x >= s.x0 - 1e-4 && x <= s.x1 + 1e-4) {
        const span = Math.max(1e-6, s.x1 - s.x0);
        const tRatio = Math.max(0, Math.min(1, (x - s.x0) / span));
        return s.y0 + (s.y1 - s.y0) * tRatio;
      }
    }
    return segs[0]?.y0 ?? 0;
  };

  let minWebFound = Infinity;
  for (const x of checkXs) {
    const yt = evalProfileY(topSegs, x);
    const yb = evalProfileY(botSegs, x);
    if (yt - yb < minWebFound) minWebFound = yt - yb;
  }
  if (minWebFound < 2 - 1e-4) {
    messages.push({
      severity: 'error',
      code: 'BAR_SELF_INTERSECT_OR_SPLIT',
      message: `Lỗi tự cắt / đứt thân thanh: vết khấu hoặc vát hai bên ăn sát nhau (phần còn lại ${formatCleanNumber(Math.max(0, minWebFound), 1)} mm < 2 mm).`,
    });
  }

  // 4. Hợp nhất đa giác CCW khép kín: biên dưới (trái→phải) → biên phải (dưới→trên) → biên trên (phải→trái) → biên trái (trên→dưới)
  const botPts = profileToPointsForward(botSegs);
  const topPtsRev = profileToPointsReverse(topSegs);

  // Xử lý đặc biệt khi Thanh U có khấu ngàm trên cánh B ở đầu trái/phải (VD tách từ thanh lọt lòng Bích U Quay Trong)
  const leftSideVerts: Vertex2D[] = [];
  const rightSideVerts: Vertex2D[] = [];

  if (isU && uWingBRightInset > 0.2) {
    const xR = cleanCoord(L - uWingBRightInset);
    // Nếu gờ G ở đầu phải đã bị khấu tối thiểu bằng uWingBRightInset, nối mượt từ y = yB0 lên yB1 tại x = xR
    const botAtEnd = botPts[botPts.length - 1];
    if (botAtEnd && Math.abs(botAtEnd.y - yB0) < 0.2) {
      // Cắt phần dư botPts nằm bên phải xR ở độ cao yB0
      while (botPts.length > 1 && botPts[botPts.length - 1].x > xR + 1e-4 && Math.abs(botPts[botPts.length - 1].y - yB0) < 0.2) {
        botPts.pop();
      }
      if (botPts[botPts.length - 1].x < xR - 1e-4) {
        botPts.push({ x: xR, y: yB0 });
      }
    } else {
      rightSideVerts.push({ x: L, y: yB0 }, { x: xR, y: yB0 });
    }
    rightSideVerts.push({ x: xR, y: yB1 });
  } else if (isU && rightCh.wingB) {
    // Vát đầu phải trên cánh B của Thanh U (ăn vào phía đường chấn A-B)
    const { dx, dy } = rightCh.wingB;
    rightSideVerts.push(
      { x: L, y: yB0 },
      { x: L, y: cleanCoord(yB1 - dy) },
      { x: cleanCoord(L - dx), y: yB1 },
    );
  }

  if (isU && uWingBLeftInset > 0.2) {
    const xL = cleanCoord(uWingBLeftInset);
    leftSideVerts.push({ x: xL, y: yB1 }, { x: xL, y: yB0 });
    const botAtStart = botPts[0];
    if (botAtStart && Math.abs(botAtStart.y - yB0) < 0.2) {
      while (botPts.length > 1 && botPts[0].x < xL - 1e-4 && Math.abs(botPts[0].y - yB0) < 0.2) {
        botPts.shift();
      }
      if (botPts[0].x > xL + 1e-4) {
        botPts.unshift({ x: xL, y: yB0 });
      }
    } else {
      leftSideVerts.push({ x: 0, y: yB0 });
    }
  } else if (isU && leftCh.wingB) {
    const { dx, dy } = leftCh.wingB;
    leftSideVerts.push(
      { x: cleanCoord(dx), y: yB1 },
      { x: 0, y: cleanCoord(yB1 - dy) },
      { x: 0, y: yB0 },
    );
  }

  const combinedVerts = dedupeCollinearVertices([
    ...botPts,
    ...rightSideVerts,
    ...topPtsRev,
    ...leftSideVerts,
  ]);

  const rawContour: Polyline2D = {
    vertices: combinedVerts,
    closed: true,
    kind: 'outer',
  };

  // 5. Áp Khấu điểm chấn 1×2 mm vào các đường chấn ngang cắt qua biên thẳng đứng
  const bendYs: number[] = [yB1];
  if (isU && G > 0) bendYs.push(yB0);
  const contour = applyVBendNotches(rawContour, bendYs, params.bendNotch);

  // 6. Đường chấn tham khảo (preview 2D / Phôi 2D)
  const bendGuides: NonNullable<FlatPart2D['bendGuides']> = [];
  const wingAPolys = extractStripPolygonsFromProfile(topSegs, yB1, yA1, 'top');
  for (const poly of wingAPolys) {
    const xs = poly.map((p) => p.x);
    const gx0 = cleanCoord(Math.min(...xs));
    const gx1 = cleanCoord(Math.max(...xs));
    if (gx1 - gx0 > 1) {
      bendGuides.push({ x1: gx0, y1: yB1, x2: gx1, y2: yB1, label: 'Chấn B-A' });
    }
  }

  let wingBPolys: Vertex2D[][];
  let wingGPolys: Vertex2D[][] = [];

  if (!isU) {
    wingBPolys = extractStripPolygonsFromProfile(botSegs, 0, yB1, 'bottom');
  } else {
    wingGPolys = extractStripPolygonsFromProfile(botSegs, 0, yB0, 'bottom');
    for (const poly of wingGPolys) {
      const xs = poly.map((p) => p.x);
      const gx0 = cleanCoord(Math.min(...xs));
      const gx1 = cleanCoord(Math.max(...xs));
      if (gx1 - gx0 > 1) {
        bendGuides.push({ x1: gx0, y1: yB0, x2: gx1, y2: yB0, label: 'Chấn G-B' });
      }
    }

    const bx0 = cleanCoord(uWingBLeftInset);
    const bx1 = cleanCoord(L - uWingBRightInset);
    const bVerts: Vertex2D[] = [{ x: bx0, y: yB0 }, { x: bx1, y: yB0 }];
    if (rightCh.wingB && uWingBRightInset <= 0.2) {
      bVerts.push(
        { x: bx1, y: cleanCoord(yB1 - rightCh.wingB.dy) },
        { x: cleanCoord(bx1 - rightCh.wingB.dx), y: yB1 },
      );
    } else {
      bVerts.push({ x: bx1, y: yB1 });
    }
    if (leftCh.wingB && uWingBLeftInset <= 0.2) {
      bVerts.push(
        { x: cleanCoord(bx0 + leftCh.wingB.dx), y: yB1 },
        { x: bx0, y: cleanCoord(yB1 - leftCh.wingB.dy) },
      );
    } else {
      bVerts.push({ x: bx0, y: yB1 });
    }
    wingBPolys = bx1 - bx0 > 1 ? [dedupeCollinearVertices(bVerts)] : [];
  }

  // Khoảng cánh A nguyên vẹn (dùng rải đinh tán Ø4 & đặt nhãn PDF an toàn)
  const wingAIntactSpans: Array<{ x0: number; x1: number }> = [];
  for (const s of topSegs) {
    if (s.y0 >= yB1 + A * 0.5 && s.y1 >= yB1 + A * 0.5) {
      const prev = wingAIntactSpans[wingAIntactSpans.length - 1];
      if (prev && Math.abs(prev.x1 - s.x0) < 0.05) {
        prev.x1 = s.x1;
      } else {
        wingAIntactSpans.push({ x0: s.x0, x1: s.x1 });
      }
    }
  }

  // Xác định an toàn Co-Edge: bất kỳ thanh nào có vát đầu hoặc khấu tự do đều xuất biên khép kín độc lập (chặn Co-Edge) để không mất biên vát/khấu trên .CNC
  const hasTopCut = topSegs.some((s) => s.y0 < yA1 - 0.1 || s.y1 < yA1 - 0.1);
  const hasBotCut = botSegs.some((s) => s.y0 > 0.1 || s.y1 > 0.1);
  const hasNon45Chamfer =
    (params.endChamfers.left.enabled && params.endChamfers.left.mode === 'custom') ||
    (params.endChamfers.right.enabled && params.endChamfers.right.mode === 'custom');
  const coEdgeBlocked =
    hasTopCut ||
    hasBotCut ||
    hasMidXNotch ||
    hasNon45Chamfer ||
    Boolean(isU && (leftCh.wingB || rightCh.wingB));

  // Tóm tắt vát đầu & khấu tự do cho PDF / UI
  const chamferParts: string[] = [];
  const fmtChamfer = (lbl: string, ch: StandaloneBarEndChamfer) => {
    if (!ch.enabled || ch.wings.length === 0) return;
    const validWings = ch.wings.filter((w) => (isU ? true : w !== 'G'));
    if (validWings.length === 0) return;
    const { dx, dy } = getEffectiveChamferDims(ch);
    const dimTxt =
      ch.mode === '45deg'
        ? `45° (${formatCleanNumber(dx)}mm)`
        : `${formatCleanNumber(dx)}×${formatCleanNumber(dy)}mm (${computeChamferAngleDeg(dx, dy)}°)`;
    chamferParts.push(`${lbl} ${dimTxt} [${validWings.join('+')}]`);
  };
  fmtChamfer('Trái', params.endChamfers.left);
  fmtChamfer('Phải', params.endChamfers.right);
  const chamferSummary = chamferParts.length > 0 ? chamferParts.join(' · ') : undefined;

  const validNotchCount = (params.freeNotches ?? []).filter(
    (nt) => (isU || nt.wing !== 'G') && nt.length > 0 && nt.depth > 0,
  ).length;
  const notchSummary =
    validNotchCount > 0
      ? (params.freeNotches ?? [])
          .filter((nt) => (isU || nt.wing !== 'G') && nt.length > 0 && nt.depth > 0)
          .map((nt) => {
            const posTxt =
              nt.anchor === 'left'
                ? 'Trái'
                : nt.anchor === 'right'
                  ? 'Phải'
                  : `X=${formatCleanNumber(nt.x ?? 0)}`;
            return `Cánh ${nt.wing} (${posTxt}: ${formatCleanNumber(nt.length)}×${formatCleanNumber(nt.depth)})`;
          })
          .join(' · ')
      : undefined;

  return {
    L,
    wingA: A,
    wingB: B,
    lipG: G,
    blankH,
    yB0,
    yB1,
    yA1,
    rawContour,
    contour,
    bendGuides,
    wingAPolys,
    wingBPolys,
    wingGPolys,
    wingAIntactSpans,
    coEdgeBlocked,
    messages,
    chamferSummary,
    notchSummary,
  };
}

export interface ResolvedStandaloneBarHole {
  pos: number;
  role: 'corner' | 'body';
  spec: HoleSpec;
  edgeOffsetY: number;
}

export function resolveStandaloneBarHoles(
  params: ThanhVUParams,
  geom: StandaloneBarFlatGeometry,
  settings?: GlobalSettings,
): {
  holes: ResolvedStandaloneBarHole[];
  cornerCount: number;
  bodyCount: number;
  holeEdgeOffset: number;
  hasCustomFreeHoles: boolean;
  warnings: ValidationMessage[];
} {
  const { L, wingB: B, yB0 } = geom;
  const warnings: ValidationMessage[] = [];
  const defaultOffset = getStandaloneBarDefaultHoleEdgeOffset(B);
  const rawOffset =
    params.holeEdgeOffset !== null && Number.isFinite(params.holeEdgeOffset)
      ? params.holeEdgeOffset
      : defaultOffset;

  if (rawOffset <= 2 || rawOffset >= B - 2) {
    warnings.push({
      severity: 'error',
      code: 'HOLE_EDGE_OUT_OF_WING',
      message: `LỖI TIM LỖ: Tim lỗ cách mép ngoài (${formatCleanNumber(rawOffset)} mm) nằm ngoài hoặc quá sát mép cánh đột lỗ B = ${formatCleanNumber(B)} mm.`,
    });
  }
  const safeOffset = cleanCoord(Math.max(2, Math.min(Math.max(2, B - 2), rawOffset)));

  const bodyOvalWarn = validateOvalSpec(params.holes.bodyHole, 'BAR_BODY', 'Lỗ thân');
  if (bodyOvalWarn) warnings.push(bodyOvalWarn);
  if (params.holes.independentCornerHoles && !params.holes.cornerHolesOnly) {
    const cornerOvalWarn = validateOvalSpec(params.holes.cornerHole, 'BAR_CORNER', 'Lỗ góc');
    if (cornerOvalWarn) warnings.push(cornerOvalWarn);
  }

  if (!params.holes.enabled) {
    return {
      holes: [],
      cornerCount: 0,
      bodyCount: 0,
      holeEdgeOffset: safeOffset,
      hasCustomFreeHoles: false,
      warnings,
    };
  }

  const freeOv = params.holes.customEdgeHoles?.top;
  const isFree = freeOv?.mode === 'free';
  const resolved: ResolvedStandaloneBarHole[] = [];

  if (isFree) {
    for (const fh of freeOv.freeHoles ?? []) {
      if (!Number.isFinite(fh.pos)) continue;
      const halfX = holeHalfExtentAlongBar(fh.spec);
      const yOff =
        fh.edgeOffsetY !== null && fh.edgeOffsetY !== undefined && Number.isFinite(fh.edgeOffsetY)
          ? cleanCoord(Math.max(2, Math.min(Math.max(2, B - 2), fh.edgeOffsetY)))
          : safeOffset;

      if (fh.pos - halfX < 0.5 || fh.pos + halfX > L - 0.5) {
        warnings.push({
          severity: 'warning',
          code: 'FREE_HOLE_NEAR_EDGE_BAR',
          message: `Lỗ tại ${formatCleanNumber(fh.pos, 1)} mm quá sát hoặc vượt biên thanh [0..${formatCleanNumber(L)}].`,
        });
      }
      if (fh.pos <= 0.5 || fh.pos >= L - 0.5) continue;

      resolved.push({
        pos: cleanCoord(fh.pos),
        role: fh.role === 'corner' ? 'corner' : 'body',
        spec: { ...fh.spec },
        edgeOffsetY: yOff,
      });
    }
    resolved.sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < resolved.length - 1; i++) {
      const gap =
        resolved[i + 1].pos -
        resolved[i].pos -
        holeHalfExtentAlongBar(resolved[i].spec) -
        holeHalfExtentAlongBar(resolved[i + 1].spec);
      if (gap < 2) {
        warnings.push({
          severity: 'error',
          code: 'FREE_HOLE_OVERLAP_BAR',
          message: `2 lỗ tại ${formatCleanNumber(resolved[i].pos, 1)} & ${formatCleanNumber(resolved[i + 1].pos, 1)} mm bị chồng hoặc quá sát (< 2 mm).`,
        });
        break;
      }
    }
  } else {
    const standardMaxStep = settings?.holes.standardMaxStep ?? 150;
    // Khớp điểm chốt [5]: chế độ Theo yêu cầu trên thanh rời tính trực tiếp trên [0..L] (wingB = 0, không trừ 2*B)
    const effectiveWingBForDist = params.holes.mode === 'custom' ? 0 : B;
    const dist = computeEdgeHoleDistribution({
      K_CAD: L,
      wingB: effectiveWingBForDist,
      holeEdgeOffset: safeOffset,
      config: params.holes,
      axisLabel: 'L',
      standardMaxStep,
      barRole: 'outer',
    });
    warnings.push(...dist.warnings);

    const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
    const bodySpec = params.holes.bodyHole;
    const isCornerOnly = params.holes.cornerHolesOnly === true;

    for (const cx of dist.cornerPositions) {
      resolved.push({
        pos: cleanCoord(cx),
        role: 'corner',
        spec: { ...cornerSpec },
        edgeOffsetY: safeOffset,
      });
    }
    if (!isCornerOnly) {
      for (const bx of dist.bodyPositions) {
        if (resolved.some((h) => Math.abs(h.pos - bx) < 0.5)) continue;
        resolved.push({
          pos: cleanCoord(bx),
          role: 'body',
          spec: { ...bodySpec },
          edgeOffsetY: safeOffset,
        });
      }
    }
    resolved.sort((a, b) => a.pos - b.pos);
  }

  // Kiểm tra va chạm từng lỗ với biên vát/khấu thực tế trên phôi phẳng
  const contourPts = samplePolylinePoints(geom.rawContour, 10);
  if (contourPts.length >= 3) {
    let cutoutWarned = false;
    for (const h of resolved) {
      const py = cleanCoord(yB0 + h.edgeOffsetY);
      const inside = pointInPolygon(h.pos, py, contourPts);
      const minR =
        h.spec.shape === 'round'
          ? h.spec.diameter / 2
          : Math.min(h.spec.ovalWidth, h.spec.ovalLength) / 2;
      const distEdge = distancePointToPolygonEdges(h.pos, py, contourPts);
      if (!inside || distEdge < minR + 0.5) {
        if (!cutoutWarned) {
          warnings.push({
            severity: 'error',
            code: 'BAR_HOLE_IN_CUTOUT',
            message: `Lỗ tại X = ${formatCleanNumber(h.pos, 1)} mm rơi vào vùng vát/khấu hoặc quá sát mép cắt.`,
          });
          cutoutWarned = true;
        }
      }
    }
  }

  const cornerCount = resolved.filter((h) => h.role === 'corner').length;
  const bodyCount = resolved.length - cornerCount;

  return {
    holes: resolved,
    cornerCount,
    bodyCount,
    holeEdgeOffset: safeOffset,
    hasCustomFreeHoles: isFree,
    warnings,
  };
}

export function computeStandaloneBar(
  params: ThanhVUParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const geom = buildStandaloneBarFlatGeometry(params);
  const holeRes = resolveStandaloneBarHoles(params, geom, ctx?.settings);
  const messages: ValidationMessage[] = [...geom.messages, ...holeRes.warnings];

  const { L, wingA: A, wingB: B, lipG: G, blankH, yB0, yB1, yA1 } = geom;
  const isU = params.barShape === 'u';
  const t = params.thickness;

  // 1. Chuyển lỗ bulong sang Polyline2D trên phôi phẳng (lỗ Oval nằm dọc trục X = 0 rad)
  const flatHoles: Polyline2D[] = [];
  const placedHoles: PlacedHole2D[] = [];

  for (const h of holeRes.holes) {
    const cyFlat = cleanCoord(yB0 + h.edgeOffsetY);
    flatHoles.push(
      createHolePolylineFromSpec(
        h.pos,
        cyFlat,
        h.spec,
        0,
        h.role === 'corner' ? 'hole-corner' : 'hole-body',
      ),
    );
    placedHoles.push({
      cx: h.pos,
      cy: cyFlat,
      spec: { ...h.spec },
      rotationRad: 0,
      role: h.role,
      edge: 'top',
    });
  }

  // 2. Tính hàng lỗ đinh tán Ø4 dọc chính giữa cánh ôm A, tự động né vùng vát/khấu
  const rivetXs: number[] = [];
  let rivetStep = 0;
  const yRivet = cleanCoord(yB1 + A / 2);
  const contourPts = samplePolylinePoints(geom.rawContour, 10);

  if (params.rivet.mode === 'rivet') {
    const dia = Math.max(2, params.rivet.diameter || 4);
    const minClear = dia / 2 + 2;
    for (const span of geom.wingAIntactSpans) {
      if (span.x1 - span.x0 < 20) continue;
      const r = computeRivetPositions({
        safeStart: span.x0,
        safeEnd: span.x1,
        maxStep: params.rivet.maxStep || 100,
      });
      if (r.step > rivetStep) rivetStep = r.step;
      for (const rx of r.positions) {
        const cx = cleanCoord(rx);
        if (
          contourPts.length >= 3 &&
          pointInPolygon(cx, yRivet, contourPts) &&
          distancePointToPolygonEdges(cx, yRivet, contourPts) >= minClear
        ) {
          rivetXs.push(cx);
          flatHoles.push(
            createHolePolylineFromSpec(
              cx,
              yRivet,
              { shape: 'round', diameter: dia, ovalWidth: dia, ovalLength: dia },
              0,
              'hole-rivet',
            ),
          );
        }
      }
    }
  }

  // 3. Nhãn PDF an toàn (KHÔNG sinh marks/markText vì bỏ hoàn toàn MARK!)
  const rawBaseTag =
    (ctx?.markTagOverride ?? '').trim() ||
    (ctx?.itemNo ?? '').trim() ||
    (ctx?.autoIndex ? String(ctx.autoIndex) : '1');

  const mainSpan =
    geom.wingAIntactSpans.reduce<{ x0: number; x1: number } | null>(
      (best, cur) => (!best || cur.x1 - cur.x0 > best.x1 - best.x0 ? cur : best),
      null,
    ) ?? { x0: 0, x1: L };
  const pdfLabelPos = {
    x: cleanCoord((mainSpan.x0 + mainSpan.x1) / 2),
    y: cleanCoord(yB1 + A / 2),
  };

  // 4. Kích thước chuẩn AutoCAD (layer DIM) cho Phôi 2D & DXF đơn
  const dimensions: Dimension2D[] = [
    {
      kind: 'linear',
      p1: { x: 0, y: yA1 },
      p2: { x: L, y: yA1 },
      angle: 0,
      offset: 24,
    },
    {
      kind: 'linear',
      p1: { x: L, y: yB1 },
      p2: { x: L, y: yA1 },
      angle: 90,
      offset: 20,
    },
    {
      kind: 'linear',
      p1: { x: L, y: yB0 },
      p2: { x: L, y: yB1 },
      angle: 90,
      offset: 20,
    },
    ...(isU && G > 0
      ? [
          {
            kind: 'linear' as const,
            p1: { x: L, y: 0 },
            p2: { x: L, y: yB0 },
            angle: 90,
            offset: 20,
          },
        ]
      : []),
    {
      kind: 'linear',
      p1: { x: L, y: 0 },
      p2: { x: L, y: yA1 },
      angle: 90,
      offset: 50,
    },
  ];

  const specCode = isU
    ? `U${formatCleanNumber(A)}×${formatCleanNumber(B)}×${formatCleanNumber(G)}`
    : `V${formatCleanNumber(A)}×${formatCleanNumber(B)}`;
  const shortTitle = isU ? `Thanh U ${specCode}` : `Thanh V ${specCode}`;

  const cncPart: FlatPart2D = {
    id: 'bar-1',
    label: shortTitle,
    quantity: 1,
    width: L,
    height: blankH,
    contours: [geom.contour],
    holes: flatHoles,
    noLaserMark: true,
    pdfLabel: rawBaseTag,
    pdfLabelPos,
    nestingKind: 'rect-bar',
    coEdgeBlocked: geom.coEdgeBlocked,
    bendGuides: geom.bendGuides,
    dimensions,
  };

  // 5. Bản vẽ đột 2D / PDF
  const holeXs = holeRes.holes.map((h) => h.pos);
  const holeSteps: number[] = [];
  if (!params.holes.cornerHolesOnly) {
    for (let i = 0; i < holeXs.length - 1; i++) {
      holeSteps.push(cleanCoord(holeXs[i + 1] - holeXs[i]));
    }
  }

  const rivetSummary =
    params.rivet.mode === 'rivet'
      ? `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)} (${rivetXs.length} lỗ${rivetStep > 0 ? `, bước ${formatCleanNumber(rivetStep, 1)} mm` : ''})`
      : undefined;

  const punchDrawing: StandaloneBarPunchDrawing = {
    kind: 'bar',
    barShape: params.barShape,
    L,
    wingA: A,
    wingB: B,
    lipG: G,
    blankHeight: blankH,
    holeEdgeOffset: holeRes.holeEdgeOffset,
    holesEnabled: params.holes.enabled && holeRes.holes.length > 0,
    ...(params.holes.cornerHolesOnly ? { cornerHolesOnly: true } : {}),
    ...(holeRes.hasCustomFreeHoles ? { hasCustomFreeHoles: true } : {}),
    flatContour: geom.contour,
    bendGuides: geom.bendGuides,
    holes: placedHoles,
    holeXs,
    holeSteps,
    rivetXs,
    rivetDiameter: params.rivet.diameter || 4,
    rivetSummary,
    chamferSummary: geom.chamferSummary,
    notchSummary: geom.notchSummary,
  };

  // 6. Khối thông tin PDF Đột
  const ovalPresets = ctx?.settings ? getDynamicOvalPresets(ctx.settings) : undefined;
  const bodyBoltTag = formatHoleBoltTag(params.holes.bodyHole, ovalPresets);
  const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
  const cornerBoltTag = formatHoleBoltTag(cornerSpec, ovalPresets);
  const cornerDiffers =
    !params.holes.cornerHolesOnly &&
    params.holes.independentCornerHoles &&
    !areHoleSpecsEqual(cornerSpec, params.holes.bodyHole);

  const formatBarHolesLine = (): string => {
    if (!params.holes.enabled || holeRes.holes.length === 0) return 'Không đột lỗ';
    if (holeRes.hasCustomFreeHoles) {
      const counts = new Map<string, number>();
      for (const h of holeRes.holes) {
        const tag = formatHoleBoltTag(h.spec, ovalPresets);
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return Array.from(counts.entries())
        .map(([tag, cnt]) => `${cnt} lỗ ${tag}`)
        .join(' + ');
    }
    if (cornerDiffers && holeRes.cornerCount > 0) {
      if (holeRes.bodyCount === 0) return `${holeRes.cornerCount} lỗ đầu ${cornerBoltTag}`;
      return `${holeRes.bodyCount} lỗ ${bodyBoltTag} + ${holeRes.cornerCount} lỗ đầu ${cornerBoltTag}`;
    }
    return `${holeRes.holes.length} lỗ ${bodyBoltTag}`;
  };

  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => {
    const lines: InfoBlockLine[] = [];
    const effectiveLsx = (meta.lsx ?? lsx).trim();
    if (effectiveLsx.length > 0) {
      lines.push({ label: 'LSX:', value: effectiveLsx, bold: true, tier: 'hero' });
    }
    if (meta.itemNo.trim().length > 0) {
      lines.push({ label: 'Mục Số:', value: meta.itemNo.trim(), bold: true, tier: 'primary' });
    }
    lines.push(
      { label: 'Chiều dài L:', value: `${formatCleanNumber(L)} mm`, bold: true, tier: 'primary' },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      {
        label: isU ? 'Loại Thanh U:' : 'Loại Thanh V:',
        value: `${specCode} dày ${formatCleanNumber(t)}mm`,
        bold: true,
        tier: 'primary',
      },
      {
        label: 'Khổ phôi:',
        value: `${formatCleanNumber(L)} × ${formatCleanNumber(blankH)} mm`,
        tier: 'normal',
      },
    );

    // Chỉ hiện Vật Liệu V cho Thanh V; ẩn hoàn toàn cho Thanh U
    if (!isU) {
      const vMatPdf = getVMaterialPdfValue(meta);
      if (vMatPdf) {
        lines.push({ label: V_MATERIAL_PDF_LABEL, value: vMatPdf, bold: true, tier: 'primary' });
      }
    }

    lines.push({
      label: 'Lỗ đột:',
      value: formatBarHolesLine(),
      bold: true,
      tier: 'normal',
    });

    if (params.holes.enabled && holeRes.holes.length > 0) {
      if (holeRes.hasCustomFreeHoles) {
        lines.push({ label: 'Chia lỗ:', value: 'Sửa lỗ tự do', tier: 'normal' });
      } else if (params.holes.cornerHolesOnly) {
        lines.push({ label: 'Chia lỗ:', value: 'Chỉ có lỗ góc (2 đầu)', tier: 'normal' });
      } else if (params.holes.mode === 'center-one') {
        lines.push({ label: 'Chia lỗ:', value: '1 lỗ giữa', tier: 'normal' });
      } else if (params.holes.mode === 'center-out' && params.holes.customStep) {
        lines.push({
          label: 'Chia lỗ:',
          value: `Từ tâm ra biên (P=${formatCleanNumber(params.holes.customStep)})`,
          tier: 'normal',
        });
      } else if (params.holes.mode === 'custom' && params.holes.customStep) {
        lines.push({
          label: 'Chia lỗ:',
          value: `Theo yêu cầu (P=${formatCleanNumber(params.holes.customStep)})`,
          tier: 'normal',
        });
      }
      if (params.holes.skipCornerHoles && !holeRes.hasCustomFreeHoles && !params.holes.cornerHolesOnly) {
        lines.push({ label: 'Ghi chú lỗ:', value: 'Bỏ 2 lỗ đầu', tier: 'normal' });
      }
    }

    if (geom.chamferSummary) {
      lines.push({ label: 'Vát đầu:', value: geom.chamferSummary, tier: 'normal' });
    }
    if (geom.notchSummary) {
      lines.push({ label: 'Khấu tự do:', value: geom.notchSummary, tier: 'normal' });
    }

    lines.push({
      label: 'Gia Công:',
      value:
        params.rivet.mode === 'weld'
          ? `Hàn${params.bendNotch.enabled ? '' : ' · Tắt khấu chấn'}`
          : `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)}${params.bendNotch.enabled ? '' : ' · Tắt khấu chấn'}`,
      tier: 'normal',
    });

    return lines;
  };

  return {
    flangeType: 'thanh-v-u',
    summary: {
      title: `${shortTitle} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `L = ${formatCleanNumber(L)} mm · Khổ phẳng ${formatCleanNumber(blankH)} mm (${isU ? `${formatCleanNumber(A)}+${formatCleanNumber(B)}+${formatCleanNumber(G)}` : `${formatCleanNumber(A)}+${formatCleanNumber(B)}`})`,
      blankSizeText: `${formatCleanNumber(L)} × ${formatCleanNumber(blankH)} mm`,
      totalBoltHoles: holeRes.holes.length,
      totalRivetHoles: rivetXs.length,
      ductLipMm: 0,
      metrics: {
        barShape: params.barShape,
        L,
        wingA: A,
        wingB: B,
        lipG: G,
        blankH,
        holeEdgeOffset: holeRes.holeEdgeOffset,
        coEdgeBlocked: geom.coEdgeBlocked,
      },
    },
    messages,
    cncParts: [cncPart],
    punchDrawing,
    infoLines,
  };
}
