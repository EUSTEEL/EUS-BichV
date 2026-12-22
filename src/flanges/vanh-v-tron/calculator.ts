import {
  cleanCoord,
  computePolylinesBBox,
  createCircleHolePolyline,
  createHolePolylineFromSpec,
} from '../../core/geometry2d';
import {
  DEFAULT_OVAL_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
  validateOvalSpec,
} from '../../core/holeDistribution';
import { DEFAULT_MARK_CONFIG } from '../../core/thicknessGeometry';
import {
  buildTxtMarkPolylines,
  getAutoMarkHeight,
  measureTxtMarkWidth,
} from '../../core/txtFontVector';
import type {
  CircularPunchDrawing,
  ComputeContext,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  ValidationMessage,
  VanhVTronParams,
  Vertex2D,
} from '../../core/types';
import { getVMaterialPdfValue, V_MATERIAL_PDF_LABEL } from '../../core/vMaterial';

const TWO_PI = Math.PI * 2;
/** Tỷ lệ cổ mộng / đầu mộng hình thang loe (dovetail) so với bề rộng trung bình w_avg = W_rim / 3 */
export const DOVETAIL_NECK_RATIO = 0.8;
export const DOVETAIL_TIP_RATIO = 1.2;

export function createDefaultVanhVTronParams(): VanhVTronParams {
  return {
    dIn: 500,
    rimWidth: 40,
    bcd: null, // Tự động chính giữa vành = D_in + W_rim = 540
    thickness: 2,
    holesEnabled: true,
    holeCount: null, // Tự động gợi ý theo bước < 150 mm
    holeSpec: { ...DEFAULT_OVAL_HOLE },
    segments: 3,
    legoTabWidth: null, // Mặc định W_rim / 3
    legoTabDepth: null, // Mặc định W_rim / 3
    legoClearance: 0.2,
    mark: { ...DEFAULT_MARK_CONFIG },
  };
}

/** Gợi ý số lỗ mặc định sao cho bước cung trên đường kính vòng lỗ luôn < maxStep (mặc định 150 mm) */
export function suggestCircularHoleCount(pitchDia: number, maxStep = 150): number {
  if (pitchDia <= 0) return 4;
  const circ = Math.PI * pitchDia;
  return Math.max(4, Math.floor(circ / Math.max(30, maxStep)) + 1);
}

function normalizeAngle(rad: number): number {
  let a = rad % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** Tính kích thước hình học khớp mộng hình thang loe (dovetail) cho cả đầu dương và ngàm âm */
export function computeDovetailDimensions(
  tabW: number,
  tabD: number,
  clearance: number,
): {
  maleHalfNeck: number;
  maleHalfTip: number;
  maleDepth: number;
  femaleHalfNeck: number;
  femaleHalfTip: number;
  femaleDepth: number;
} {
  const maleHalfNeck = (tabW * DOVETAIL_NECK_RATIO) / 2;
  const maleHalfTip = (tabW * DOVETAIL_TIP_RATIO) / 2;
  const maleDepth = tabD;

  // Mở rộng thành ngàm âm theo phương pháp tuyến đều đúng bằng `clearance` trên cả 2 cạnh nghiêng & đáy ngàm
  const slope = (maleHalfTip - maleHalfNeck) / Math.max(1e-6, maleDepth);
  const radialOffset = clearance * Math.sqrt(1 + slope * slope);
  const femaleDepth = maleDepth + clearance;
  const femaleHalfNeck = maleHalfNeck + radialOffset;
  const femaleHalfTip = maleHalfNeck + slope * femaleDepth + radialOffset;

  return {
    maleHalfNeck,
    maleHalfTip,
    maleDepth,
    femaleHalfNeck,
    femaleHalfTip,
    femaleDepth,
  };
}

/**
 * Tính khoảng cách tối thiểu (mm) từ biên lỗ đột tới biên cắt khớp Lego hình thang loe tại góc `seamAngle`.
 */
function holeToSeamClearanceMm(
  rBcd: number,
  holeAngle: number,
  holeHalfMax: number,
  seamAngle: number,
  rIn: number,
  rOut: number,
  tabW: number,
  tabD: number,
  clearance: number,
): number {
  const rel = holeAngle - seamAngle;
  const r = rBcd * Math.cos(rel);
  const t = rBcd * Math.sin(rel);
  const rMid = (rIn + rOut) / 2;

  const dt = computeDovetailDimensions(tabW, tabD, clearance);
  const rNeck1 = rMid - dt.femaleHalfNeck;
  const rNeck2 = rMid + dt.femaleHalfNeck;
  const rTip1 = rMid - dt.femaleHalfTip;
  const rTip2 = rMid + dt.femaleHalfTip;
  const sockD = dt.femaleDepth;

  const segs: Array<[number, number, number, number]> = [
    [rIn, 0, rNeck1, 0],
    [rNeck1, 0, rTip1, sockD],
    [rTip1, sockD, rTip2, sockD],
    [rTip2, sockD, rNeck2, 0],
    [rNeck2, 0, rOut, 0],
  ];

  let minDist = Infinity;
  for (const [ax, ay, bx, by] of segs) {
    const d = distPointToSegment(r, t, ax, ay, bx, by);
    if (d < minDist) minDist = d;
  }

  // Kiểm tra tâm lỗ có rơi vào bên trong hình thang ngàm âm hay không
  if (t >= 0 && t <= sockD) {
    const frac = sockD > 1e-6 ? t / sockD : 0;
    const halfAtT = dt.femaleHalfNeck + frac * (dt.femaleHalfTip - dt.femaleHalfNeck);
    if (Math.abs(r - rMid) <= halfAtT) {
      return -minDist - holeHalfMax;
    }
  }
  return minDist - holeHalfMax;
}

/**
 * Tối ưu góc xoay bắt đầu `psi0` của các mối nối Lego sao cho khoảng cách tối thiểu từ
 * mọi lỗ đột tới mọi khớp nối Lego hình thang là LỚN NHẤT.
 */
function optimizeLegoSeamStartAngle(params: {
  segments: 2 | 3 | 4;
  holeAngles: number[];
  rBcd: number;
  holeHalfMax: number;
  rIn: number;
  rOut: number;
  tabW: number;
  tabD: number;
  clearance: number;
}): { seamStartRad: number; minClearanceMm: number } {
  const { segments, holeAngles, rBcd, holeHalfMax, rIn, rOut, tabW, tabD, clearance } = params;
  if (holeAngles.length === 0) {
    return { seamStartRad: 0, minClearanceMm: Infinity };
  }

  const segStep = TWO_PI / segments;
  const searchSpan = TWO_PI / holeAngles.length;

  const evaluate = (psi0: number): number => {
    let worst = Infinity;
    for (let m = 0; m < segments; m++) {
      const seamAngle = psi0 + m * segStep;
      for (const phi of holeAngles) {
        const c = holeToSeamClearanceMm(
          rBcd,
          phi,
          holeHalfMax,
          seamAngle,
          rIn,
          rOut,
          tabW,
          tabD,
          clearance,
        );
        if (c < worst) worst = c;
      }
    }
    return worst;
  };

  let bestPsi = 0;
  let bestScore = -Infinity;
  const coarseSteps = 360;
  for (let i = 0; i < coarseSteps; i++) {
    const candidate = (i / coarseSteps) * searchSpan;
    const score = evaluate(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestPsi = candidate;
    }
  }

  const halfStep = searchSpan / coarseSteps;
  for (let i = -20; i <= 20; i++) {
    const candidate = bestPsi + (i / 20) * halfStep;
    const score = evaluate(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestPsi = candidate;
    }
  }

  return {
    seamStartRad: normalizeAngle(bestPsi),
    minClearanceMm: bestScore,
  };
}

/**
 * Dựng biên LWPOLYLINE khép kín cho 1 mảnh vành tròn có khớp nối Lego HÌNH THANG LOE (dovetail):
 * - Cung ngoài CCW từ `startRad` đến `endRad` (bulge = +tan(Δθ/4))
 * - Đầu `endRad` (dương): mộng hình thang loe dần từ cổ `0.80*w` ra đầu `1.20*w`, sâu `tabD`
 * - Cung trong CW từ `endRad` về `startRad` (bulge = -tan(Δθ/4))
 * - Đầu `startRad` (âm): ngàm hình thang loe vào trong khớp ngược với mộng dương + khe cắt laser `clearance`
 */
export function createLegoArcSegmentPolyline(params: {
  rIn: number;
  rOut: number;
  startRad: number;
  endRad: number;
  tabW: number;
  tabD: number;
  clearance: number;
}): Polyline2D {
  const { rIn, rOut, startRad, endRad, tabW, tabD, clearance } = params;
  const rMid = (rIn + rOut) / 2;
  const delta = endRad - startRad;
  const arcBulge = Math.tan(delta / 4);

  const dt = computeDovetailDimensions(tabW, tabD, clearance);

  const urE = { x: Math.cos(endRad), y: Math.sin(endRad) };
  const utE = { x: -Math.sin(endRad), y: Math.cos(endRad) };

  const urS = { x: Math.cos(startRad), y: Math.sin(startRad) };
  const utS = { x: -Math.sin(startRad), y: Math.cos(startRad) };

  const pt = (
    ur: { x: number; y: number },
    ut: { x: number; y: number },
    r: number,
    t: number,
    bulge?: number,
  ): Vertex2D => ({
    x: cleanCoord(r * ur.x + t * ut.x),
    y: cleanCoord(r * ur.y + t * ut.y),
    ...(bulge !== undefined ? { bulge } : {}),
  });

  const vertices: Vertex2D[] = [
    // 0. Cung ngoài CCW tới endRad
    pt(urS, utS, rOut, 0, arcBulge),
    // 1..5. Đầu mộng hình thang loe (dương) tại endRad (cổ hẹp -> đầu loe rộng chống bung)
    pt(urE, utE, rOut, 0),
    pt(urE, utE, rMid + dt.maleHalfNeck, 0),
    pt(urE, utE, rMid + dt.maleHalfTip, dt.maleDepth),
    pt(urE, utE, rMid - dt.maleHalfTip, dt.maleDepth),
    pt(urE, utE, rMid - dt.maleHalfNeck, 0),
    // 6. Cung trong CW về startRad
    pt(urE, utE, rIn, 0, -arcBulge),
    // 7..11. Đầu ngàm hình thang loe (âm) tại startRad (loe vào trong + khe cắt laser clearance)
    pt(urS, utS, rIn, 0),
    pt(urS, utS, rMid - dt.femaleHalfNeck, 0),
    pt(urS, utS, rMid - dt.femaleHalfTip, dt.femaleDepth),
    pt(urS, utS, rMid + dt.femaleHalfTip, dt.femaleDepth),
    pt(urS, utS, rMid + dt.femaleHalfNeck, 0),
  ];

  return {
    closed: true,
    kind: 'outer',
    vertices,
  };
}

function getCircularHoleRotation(spec: HoleSpec, holeAngleRad: number): number {
  const orient = spec.circularOvalOrientation ?? 'tangential';
  return orient === 'radial' ? holeAngleRad : holeAngleRad + Math.PI / 2;
}

/** Tìm vị trí an toàn (tránh xa lỗ đột, ưu tiên gần đỉnh cung π/2) trên giữa bề rộng vành tròn */
function findSafeRimAnchor(params: {
  rIn: number;
  rOut: number;
  startRad: number;
  endRad: number;
  holeAngles: number[];
  marginArcMm?: number;
}): { cx: number; cy: number; bestAng: number } {
  const { rIn, rOut, startRad, endRad, holeAngles, marginArcMm = 12 } = params;
  const rMid = (rIn + rOut) / 2;
  const fullCircle = endRad - startRad >= TWO_PI - 1e-4;
  const halfAngSpan = marginArcMm / Math.max(20, rMid);
  const candStart = fullCircle ? 0 : startRad + Math.max(halfAngSpan, 0.14);
  const candEnd = fullCircle ? TWO_PI : endRad - Math.max(halfAngSpan, 0.14);

  const midAng = (startRad + endRad) / 2;
  if (!fullCircle && candEnd <= candStart) {
    return {
      cx: cleanCoord(rMid * Math.cos(midAng)),
      cy: cleanCoord(rMid * Math.sin(midAng)),
      bestAng: midAng,
    };
  }

  const samples = 48;
  let bestAng = midAng;
  let bestScore = -Infinity;

  for (let i = 0; i <= samples; i++) {
    const ang = candStart + ((candEnd - candStart) * i) / samples;
    let minHoleDist = Infinity;
    for (const ha of holeAngles) {
      let diff = Math.abs(normalizeAngle(ang - ha));
      if (diff > Math.PI) diff = TWO_PI - diff;
      const arcDist = diff * rMid;
      if (arcDist < minHoleDist) minHoleDist = arcDist;
    }
    const centerBias = -Math.abs(ang - midAng) * 3;
    const score = Math.min(minHoleDist, 80) + centerBias;
    if (score > bestScore) {
      bestScore = score;
      bestAng = ang;
    }
  }

  return {
    cx: cleanCoord(rMid * Math.cos(bestAng)),
    cy: cleanCoord(rMid * Math.sin(bestAng)),
    bestAng,
  };
}

/** Dựng nét khắc MARK 1 nét trên vành tròn tại vị trí an toàn tránh lỗ đột */
function buildCircularRimMarks(params: {
  text: string;
  height: number;
  rIn: number;
  rOut: number;
  startRad: number;
  endRad: number;
  holeAngles: number[];
}): { marks: Polyline2D[]; anchor: { x: number; y: number } } {
  const { text, height, rIn, rOut, startRad, endRad, holeAngles } = params;
  const markW = measureTxtMarkWidth(text, height);
  const anchor = findSafeRimAnchor({
    rIn,
    rOut,
    startRad,
    endRad,
    holeAngles,
    marginArcMm: Math.max(10, markW / 2 + 4),
  });

  if (markW <= 0 || rOut - rIn < height + 4) {
    return { marks: [], anchor: { x: anchor.cx, y: anchor.cy } };
  }

  const rot = anchor.bestAng - Math.PI / 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ox = anchor.cx - (markW / 2) * cos + (height / 2) * sin;
  const oy = anchor.cy - (markW / 2) * sin - (height / 2) * cos;

  return {
    marks: buildTxtMarkPolylines(text, ox, oy, height, rot),
    anchor: { x: anchor.cx, y: anchor.cy },
  };
}

export function computeVanhVTron(
  params: VanhVTronParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const dIn = Math.max(40, params.dIn);
  const rimWidth = Math.max(12, params.rimWidth);
  const dOut = dIn + 2 * rimWidth;
  const rIn = dIn / 2;
  const rOut = dOut / 2;
  const bcd =
    params.bcd !== null && Number.isFinite(params.bcd) ? params.bcd : dIn + rimWidth;
  const rBcd = bcd / 2;
  const t = params.thickness;
  const holesEnabled = params.holesEnabled !== false;

  const markCfg = params.mark ?? DEFAULT_MARK_CONFIG;
  const markEnabled =
    ctx?.forceMark !== undefined
      ? ctx.forceMark
      : markCfg.enabled === true;
  const markHeight =
    markCfg.height !== null && Number.isFinite(markCfg.height)
      ? Math.max(5, Math.min(10, markCfg.height))
      : getAutoMarkHeight(rimWidth);
  const baseMarkTag =
    ctx?.markTagOverride && ctx.markTagOverride.trim().length > 0
      ? ctx.markTagOverride.trim()
      : ctx?.itemNo && ctx.itemNo.trim().length > 0
        ? ctx.itemNo.trim()
        : String(ctx?.autoIndex ?? 1);

  const maxStep = ctx?.settings?.holes.standardMaxStep ?? 150;
  const suggestedHoles = suggestCircularHoleCount(bcd, maxStep);
  const rawHoleCount =
    params.holeCount !== null && Number.isFinite(params.holeCount)
      ? Math.max(0, Math.round(params.holeCount))
      : suggestedHoles;
  const holeCount = holesEnabled ? rawHoleCount : 0;

  const segments = params.segments;
  const tabDivisor = ctx?.settings?.geometry.legoTabDivisor ?? 3;
  const defaultTab = rimWidth / Math.max(2, tabDivisor);
  const rawTabW =
    params.legoTabWidth !== null && Number.isFinite(params.legoTabWidth)
      ? params.legoTabWidth
      : defaultTab;
  const rawTabD =
    params.legoTabDepth !== null && Number.isFinite(params.legoTabDepth)
      ? params.legoTabDepth
      : defaultTab;
  const clearance = Math.max(0, params.legoClearance);

  const messages: ValidationMessage[] = [];

  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${t} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  const holeMaxDia =
    params.holeSpec.shape === 'oval'
      ? Math.max(params.holeSpec.ovalWidth, params.holeSpec.ovalLength)
      : params.holeSpec.diameter;
  const holeHalfMax = holeMaxDia / 2;

  if (holesEnabled && holeCount > 0) {
    const ovalWarn = validateOvalSpec(params.holeSpec, 'RING', 'Lỗ vành V tròn');
    if (ovalWarn) messages.push(ovalWarn);
  }
  if (holesEnabled && holeCount > 0 && (bcd <= dIn + holeMaxDia || bcd >= dOut - holeMaxDia)) {
    messages.push({
      severity: 'error',
      code: 'BCD_OUT_OF_RIM',
      message: `Đường kính vòng lỗ Ø${formatCleanNumber(bcd)} quá sát biên vành (Ø${formatCleanNumber(dIn)} – Ø${formatCleanNumber(dOut)}).`,
    });
  }

  const maxSafeTabW = Math.max(4, (rimWidth - 2 * clearance - 6) / DOVETAIL_TIP_RATIO);
  const tabW = Math.max(3, Math.min(rawTabW, maxSafeTabW));
  const rOuterSocket = (rIn + rOut) / 2 + (tabW * DOVETAIL_TIP_RATIO) / 2 + clearance * 1.2;
  const maxSafeTabD = Math.max(
    4,
    Math.sqrt(Math.max(1, (rOut - 2) * (rOut - 2) - rOuterSocket * rOuterSocket)) - clearance,
  );
  const tabD = Math.max(3, Math.min(rawTabD, maxSafeTabD));

  if (rawTabW > maxSafeTabW + 0.1 || rawTabD > maxSafeTabD + 0.1) {
    messages.push({
      severity: 'warning',
      code: 'LEGO_CLAMPED',
      message: `Kích thước mộng Lego đã tự động giới hạn an toàn (${formatCleanNumber(tabW, 1)} × ${formatCleanNumber(tabD, 1)} mm) để không cắt thủng biên vành.`,
    });
  }

  const holeAngles: number[] = [];
  const holeStepDeg = holeCount > 0 ? 360 / holeCount : 0;
  for (let k = 0; k < holeCount; k++) {
    holeAngles.push((k * TWO_PI) / holeCount);
  }

  const placedHoles: PlacedHole2D[] = holeAngles.map((phi) => ({
    cx: cleanCoord(rBcd * Math.cos(phi)),
    cy: cleanCoord(rBcd * Math.sin(phi)),
    spec: params.holeSpec,
    rotationRad: getCircularHoleRotation(params.holeSpec, phi),
    role: 'circular',
  }));

  let seamAnglesRad: number[] = [];
  let assembledContours: Polyline2D[] = [];
  let cncParts: FlatPart2D[] = [];
  let minClearanceMm = Infinity;
  let allSegmentsIdentical = true;

  if (segments === 1) {
    const outerCircle = createCircleHolePolyline(0, 0, dOut, 'outer');
    const innerCircle = createCircleHolePolyline(0, 0, dIn, 'inner-contour');
    assembledContours = [outerCircle, innerCircle];

    const cncHoles = placedHoles.map((h) =>
      createHolePolylineFromSpec(h.cx, h.cy, h.spec, h.rotationRad, 'hole-body'),
    );

    const dims: Dimension2D[] = [
      {
        kind: 'diameter',
        p1: { x: -rOut, y: 0 },
        p2: { x: rOut, y: 0 },
      },
      {
        kind: 'diameter',
        p1: { x: 0, y: -rIn },
        p2: { x: 0, y: rIn },
      },
    ];

    const fullRimInfo = buildCircularRimMarks({
      text: baseMarkTag,
      height: markHeight,
      rIn,
      rOut,
      startRad: 0,
      endRad: TWO_PI,
      holeAngles,
    });

    cncParts = [
      {
        id: 'ring-full',
        label: `Nguyên vành (Ø${formatCleanNumber(dIn)}/Ø${formatCleanNumber(dOut)})`,
        quantity: 1,
        width: dOut,
        height: dOut,
        contours: [outerCircle, innerCircle],
        holes: cncHoles,
        marks: markEnabled ? fullRimInfo.marks : [],
        markText: markEnabled ? baseMarkTag : undefined,
        pdfLabel: baseMarkTag,
        pdfLabelPos: fullRimInfo.anchor,
        nestingKind: 'circular-full',
        arcMeta: { rIn, rOut, deltaRad: TWO_PI, rimWidth },
        dimensions: dims,
      },
    ];
  } else {
    const opt = optimizeLegoSeamStartAngle({
      segments,
      holeAngles,
      rBcd,
      holeHalfMax,
      rIn,
      rOut,
      tabW,
      tabD,
      clearance,
    });
    minClearanceMm = opt.minClearanceMm;
    const delta = TWO_PI / segments;

    for (let m = 0; m < segments; m++) {
      seamAnglesRad.push(normalizeAngle(opt.seamStartRad + m * delta));
    }

    allSegmentsIdentical = holeCount === 0 || holeCount % segments === 0;
    if (holesEnabled && !allSegmentsIdentical) {
      const lower = Math.floor(holeCount / segments) * segments;
      const upper = Math.ceil(holeCount / segments) * segments;
      const suggestStr = lower >= segments ? `${lower} hoặc ${upper}` : `${upper}`;
      messages.push({
        severity: 'info',
        code: 'HOLES_NOT_DIVISIBLE',
        message: `Số lỗ (${holeCount}) không chia hết cho ${segments} mảnh — gợi ý dùng ${suggestStr} lỗ để toàn bộ ${segments} mảnh giống hệt nhau (×${segments}).`,
      });
    }

    if (holeCount > 0 && minClearanceMm < 3) {
      messages.push({
        severity: minClearanceMm <= 0 ? 'error' : 'warning',
        code: 'LEGO_NEAR_HOLE',
        message:
          minClearanceMm <= 0
            ? `CẢNH BÁO VA CHẠM: Khớp nối Lego đang cắt sát/đè vào lỗ đột (khoảng hở ${formatCleanNumber(minClearanceMm, 1)} mm). Hãy giảm số lỗ hoặc giảm sâu mộng.`
            : `Khớp nối Lego khá sát lỗ gần nhất (cách mép lỗ ${formatCleanNumber(minClearanceMm, 1)} mm).`,
      });
    }

    const ANGLE_EPS = 1e-7;
    for (let m = 0; m < segments; m++) {
      const startRad = opt.seamStartRad + m * delta;
      const endRad = startRad + delta;

      const assembledPoly = createLegoArcSegmentPolyline({
        rIn,
        rOut,
        startRad,
        endRad,
        tabW,
        tabD,
        clearance,
      });
      assembledContours.push(assembledPoly);

      const cncStart = Math.PI / 2 - delta / 2;
      const cncEnd = Math.PI / 2 + delta / 2;
      const rotShift = cncStart - startRad;

      const cncPoly = createLegoArcSegmentPolyline({
        rIn,
        rOut,
        startRad: cncStart,
        endRad: cncEnd,
        tabW,
        tabD,
        clearance,
      });

      const segHoles: Polyline2D[] = [];
      const segHoleCncAngles: number[] = [];
      for (const phi of holeAngles) {
        let rel = normalizeAngle(phi - startRad);
        if (TWO_PI - rel < ANGLE_EPS) rel = 0;
        if (rel >= 0 && rel < delta - ANGLE_EPS) {
          const cncPhi = startRad + rel + rotShift;
          segHoleCncAngles.push(cncPhi);
          const hx = cleanCoord(rBcd * Math.cos(cncPhi));
          const hy = cleanCoord(rBcd * Math.sin(cncPhi));
          const rot = getCircularHoleRotation(params.holeSpec, cncPhi);
          segHoles.push(createHolePolylineFromSpec(hx, hy, params.holeSpec, rot, 'hole-body'));
        }
      }

      const bbox = computePolylinesBBox([cncPoly]);
      const partW = bbox.maxX - bbox.minX;
      const partH = bbox.maxY - bbox.minY;

      const segDims: Dimension2D[] =
        m === 0
          ? [
              {
                kind: 'linear',
                p1: { x: bbox.minX, y: bbox.maxY },
                p2: { x: bbox.maxX, y: bbox.maxY },
                angle: 0,
                offset: 24,
              },
              {
                kind: 'linear',
                p1: { x: bbox.maxX, y: bbox.minY },
                p2: { x: bbox.maxX, y: bbox.maxY },
                angle: 90,
                offset: 22,
              },
            ]
          : [];

      const segMarkTag = allSegmentsIdentical ? baseMarkTag : `${baseMarkTag}-${m + 1}`;
      const segRimInfo = buildCircularRimMarks({
        text: segMarkTag,
        height: markHeight,
        rIn,
        rOut,
        startRad: cncStart,
        endRad: cncEnd,
        holeAngles: segHoleCncAngles,
      });

      const holeTag = holesEnabled ? ` · ${segHoles.length} lỗ` : '';
      cncParts.push({
        id: `ring-seg-${m + 1}`,
        label: `Mảnh #${m + 1}/${segments}${holeTag}`,
        quantity: 1,
        width: partW,
        height: partH,
        contours: [cncPoly],
        holes: segHoles,
        marks: markEnabled ? segRimInfo.marks : [],
        markText: markEnabled ? segMarkTag : undefined,
        pdfLabel: segMarkTag,
        pdfLabelPos: segRimInfo.anchor,
        nestingKind: 'circular-arc',
        arcMeta: { rIn, rOut, deltaRad: delta, rimWidth },
        dimensions: segDims,
      });
    }
  }

  const punchDrawing: CircularPunchDrawing = {
    kind: 'circular',
    dIn,
    dOut,
    bcd,
    rimWidth,
    segments,
    seamAnglesRad,
    assembledContours,
    holesEnabled,
    holes: placedHoles,
    holeCount,
    holeStepDeg,
    tabWidth: tabW,
    tabDepth: tabD,
    clearance,
    allSegmentsIdentical,
  };

  // Khối thông tin gọn gàng cho PDF (dùng "ĐK vòng lỗ", ưu tiên meta.lsx ?? lsx, ẩn LSX/Mục nếu trống)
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
      { label: 'KT Vành:', value: `Ø${formatCleanNumber(dIn)} / Ø${formatCleanNumber(dOut)}`, bold: true, tier: 'primary' },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      {
        label: 'Loại:',
        value: `Vành V tròn dày ${formatCleanNumber(t)}mm`,
        bold: true,
        tier: 'primary',
      },
      ...(getVMaterialPdfValue(meta)
        ? [
            {
              label: V_MATERIAL_PDF_LABEL,
              value: getVMaterialPdfValue(meta)!,
              bold: true,
              tier: 'primary' as const,
            },
          ]
        : []),
      { label: 'Rộng vành:', value: `${formatCleanNumber(rimWidth)} mm`, tier: 'normal' },
    );

    if (holesEnabled && holeCount > 0) {
      lines.push(
        { label: 'ĐK vòng lỗ:', value: `Ø${formatCleanNumber(bcd)}`, bold: true, tier: 'primary' },
        {
          label: 'Lỗ:',
          value: `${formatHoleSpecShort(params.holeSpec)} (${holeCount} lỗ × ${formatCleanNumber(holeStepDeg, 1)}°)`,
          tier: 'normal',
        },
      );
    } else {
      lines.push({ label: 'Lỗ:', value: 'Không đột lỗ', bold: true, tier: 'normal' });
    }

    lines.push({
      label: 'Chia mảnh:',
      value:
        segments === 1
          ? 'Nguyên vành'
          : allSegmentsIdentical
            ? `Chia ${segments} mảnh giống nhau`
            : `Chia ${segments} mảnh`,
      tier: 'normal',
    });

    return lines;
  };

  const arcPitch = holeCount > 0 ? (Math.PI * bcd) / holeCount : 0;
  const dovetail = computeDovetailDimensions(tabW, tabD, clearance);

  return {
    flangeType: 'vanh-v-tron',
    summary: {
      title: `Vành V tròn Ø${formatCleanNumber(dIn)}/Ø${formatCleanNumber(dOut)} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `Ø trong ${formatCleanNumber(dIn)} · Ø ngoài ${formatCleanNumber(dOut)} · ĐK vòng lỗ Ø${formatCleanNumber(bcd)}`,
      blankSizeText:
        segments === 1
          ? 'Nguyên vành (1 mảnh)'
          : allSegmentsIdentical
            ? `Chia ${segments} mảnh giống nhau`
            : `Chia ${segments} mảnh khớp Lego`,
      totalBoltHoles: holeCount,
      totalRivetHoles: 0,
      ductLipMm: 0,
      metrics: {
        dIn,
        dOut,
        rimWidth,
        bcd,
        holesEnabled,
        holeCount,
        suggestedHoles,
        arcPitchMm: Number(arcPitch.toFixed(2)),
        segments,
        tabWidth: Number(tabW.toFixed(3)),
        tabDepth: Number(tabD.toFixed(3)),
        maleNeckWidth: Number((dovetail.maleHalfNeck * 2).toFixed(3)),
        maleTipWidth: Number((dovetail.maleHalfTip * 2).toFixed(3)),
        femaleNeckWidth: Number((dovetail.femaleHalfNeck * 2).toFixed(3)),
        femaleTipWidth: Number((dovetail.femaleHalfTip * 2).toFixed(3)),
        clearance,
        allSegmentsIdentical,
        minHoleClearanceMm: Number.isFinite(minClearanceMm)
          ? Number(minClearanceMm.toFixed(2))
          : 999,
      },
    },
    messages,
    cncParts,
    punchDrawing,
    infoLines,
  };
}
