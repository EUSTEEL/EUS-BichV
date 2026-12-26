import {
  cleanCoord,
  computePolygonPointsBBox,
  computePolylinesBBox,
  computeSafePartLabelPlacement,
  computeSheetRemnantPlan,
  distancePointToPolygonEdges,
  pointInPolygon,
  type PolygonBBox,
  polygonsIntersectOrCloserThan,
  rotatePointDeg,
  rotatePolylineDeg,
  samplePolylinePoints,
  translatePolyline,
} from './geometry2d';
import type {
  ComputedFlangeResult,
  FlatPart2D,
  NestedPartPlacement,
  NestedSheet,
  NestingGroupSummary,
  NestingResult,
  NestingRotationMode,
  NestingSheetConfig,
  OversizePartAlert,
  Phase1FlangeId,
  Polyline2D,
} from './types';

/** Dung sai biên tấm thống nhất (mm) giúp xếp khít margin=0 / gap=0 không bị loại nhầm do sai số dấu phẩy động */
const SHEET_BOUND_EPS = 1e-3;

export interface SheetPreset {
  id: string;
  label: string;
  sheetWidth: number;
  sheetLength: number;
}

export const SHEET_SIZE_PRESETS: SheetPreset[] = [
  { id: '1250x3200', label: '1250 × 3200', sheetWidth: 1250, sheetLength: 3200 },
  { id: '830x3200', label: '830 × 3200', sheetWidth: 830, sheetLength: 3200 },
  { id: '1200x6000', label: '1200 × 6000', sheetWidth: 1200, sheetLength: 6000 },
];

export const DEFAULT_NESTING_CONFIG: NestingSheetConfig = {
  sheetWidth: 1250,
  sheetLength: 3200,
  margin: 0,
  gap: 3,
  coEdge: false,
  smartRotate: false,
  packDirection: 'left-to-right',
  /** Công tắc khắc laser MARK (DXF) mặc định TẮT — độc lập hoàn toàn với số mục hiển thị trên PDF */
  laserMarkEnabled: false,
  /** Đường cắt khoanh tách tôn thừa thông minh mặc định BẬT */
  remnantCutEnabled: true,
};

/** Đủ 12 góc chuẩn 0°..165° (bước 15°) cho chế độ Xoay thông minh */
const SMART_ANGLES_15 = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165];

export interface NestingInputItem {
  id: string;
  lsx?: string;
  itemNo: string;
  flangeType: Phase1FlangeId;
  thickness: number;
  quantity: number;
  /** Tổng chiều dài thanh L hiện tại của mục (dùng gợi ý số đoạn chia khi vượt khổ tôn) */
  totalLengthL?: number;
  computed: ComputedFlangeResult;
}

export function resolveNestingRotationMode(config: NestingSheetConfig): NestingRotationMode {
  if (
    config.rotationMode === '0' ||
    config.rotationMode === '90' ||
    config.rotationMode === '0-90' ||
    config.rotationMode === 'smart'
  ) {
    return config.rotationMode;
  }
  return config.smartRotate ? 'smart' : '0';
}

/**
 * Tạo bảng nhãn hiển thị phân biệt khi nhiều LSX khác nhau trùng số mục trên cùng 1 phiên Trải tấm:
 * - Không trùng số mục giữa các LSX: giữ nguyên số mục (VD '33', '1')
 * - Có 2 LSX khác nhau trùng số mục (VD LSX 10016 mục 1 & LSX 10018 mục 1): tự gắn 3 ký tự cuối LSX -> '016-1', '018-1'.
 */
export function resolveNestingTagMap(
  items: Array<{ id: string; lsx?: string; itemNo: string }>,
): Map<string, string> {
  const lsxByItemNo = new Map<string, Set<string>>();
  items.forEach((it, idx) => {
    const tag = it.itemNo.trim() || String(idx + 1);
    const cleanLsx = (it.lsx ?? '').trim();
    if (!lsxByItemNo.has(tag)) lsxByItemNo.set(tag, new Set());
    if (cleanLsx) lsxByItemNo.get(tag)!.add(cleanLsx);
  });

  const out = new Map<string, string>();
  items.forEach((it, idx) => {
    const tag = it.itemNo.trim() || String(idx + 1);
    const cleanLsx = (it.lsx ?? '').trim().replace(/[^a-zA-Z0-9]/g, '');
    const conflict = (lsxByItemNo.get(tag)?.size ?? 0) > 1;
    if (conflict && cleanLsx.length > 0) {
      const shortLsx = cleanLsx.slice(-3);
      out.set(it.id, `${shortLsx}-${tag}`);
    } else {
      out.set(it.id, tag);
    }
  });
  return out;
}

interface RawNestPart {
  uid: string;
  templateKey: string;
  sourceItemId: string;
  sourceLsx: string;
  sourceItemNo: string;
  flangeType: Phase1FlangeId;
  totalLengthL?: number;
  part: FlatPart2D;
  normW: number;
  normH: number;
  normContours: Polyline2D[];
  normHoles: Polyline2D[];
  normMarks: Polyline2D[];
  normPdfLabelPos: { x: number; y: number };
  normPdfLabelClearRadius: number;
  pdfLabel: string;
  areaMm2: number;
}

interface RotatedTemplateCache {
  angleDeg: number;
  w: number;
  h: number;
  bboxMinX: number;
  bboxMinY: number;
  outerPts: Array<{ x: number; y: number }>;
  innerHolePts: Array<{ x: number; y: number }> | null;
  outerBBox: PolygonBBox;
  /** Đa giác thô 6 đoạn cung tính lazy — CHỈ dùng cho vòng 1 lọc thô 12 góc; bước đặt phôi & validate luôn dùng outerPts 10 đoạn */
  coarsePts?: Array<{ x: number; y: number }>;
  coarseBBox?: PolygonBBox;
  polyAreaMm2: number;
  alignedContours: Polyline2D[];
  alignedPdfLabelPos: { x: number; y: number };
  /** Lazy cache lỗ & nét khắc xoay sẵn — chỉ tính 1 lần duy nhất cho phương án chiến thắng */
  alignedHoles?: Polyline2D[];
  alignedMarks?: Polyline2D[];
}

function getCoarseOuterPoly(tpl: RotatedTemplateCache): {
  pts: Array<{ x: number; y: number }>;
  bbox: PolygonBBox;
} {
  if (!tpl.coarsePts || !tpl.coarseBBox) {
    const pts = samplePolylinePoints(tpl.alignedContours[0], 6);
    tpl.coarsePts = pts;
    tpl.coarseBBox = computePolygonPointsBBox(pts);
  }
  return { pts: tpl.coarsePts, bbox: tpl.coarseBBox };
}

function computePolygonArea(pts: Array<{ x: number; y: number }>): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function normalizePartToOrigin(part: FlatPart2D, fallbackTag: string): {
  w: number;
  h: number;
  contours: Polyline2D[];
  holes: Polyline2D[];
  marks: Polyline2D[];
  pdfLabelPos: { x: number; y: number };
  pdfLabelClearRadius: number;
  pdfLabel: string;
} {
  const bbox = computePolylinesBBox(part.contours);
  const dx = -bbox.minX;
  const dy = -bbox.minY;
  const w = cleanCoord(bbox.maxX - bbox.minX);
  const h = cleanCoord(bbox.maxY - bbox.minY);
  const normContours = part.contours.map((c) => translatePolyline(c, dx, dy));
  const normHoles = part.holes.map((hPoly) => translatePolyline(hPoly, dx, dy));
  const rawPos = part.pdfLabelPos
    ? { x: cleanCoord(part.pdfLabelPos.x + dx), y: cleanCoord(part.pdfLabelPos.y + dy) }
    : { x: cleanCoord(w / 2), y: cleanCoord(h / 2) };

  const safeLabel = computeSafePartLabelPlacement(normContours, normHoles, rawPos);

  return {
    w,
    h,
    contours: normContours,
    holes: normHoles,
    // Tai treo (noLaserMark = true) tuyệt đối không mang nét khắc MARK!
    marks: part.noLaserMark ? [] : (part.marks ?? []).map((m) => translatePolyline(m, dx, dy)),
    pdfLabelPos: safeLabel.pos,
    pdfLabelClearRadius: safeLabel.clearRadiusMm,
    pdfLabel: part.pdfLabel ?? part.markText ?? fallbackTag,
  };
}

function getRotatedTemplate(
  raw: RawNestPart,
  angleDeg: number,
  cache: Map<string, RotatedTemplateCache>,
): RotatedTemplateCache {
  const normAng = cleanCoord(((angleDeg % 360) + 360) % 360);
  const key = `${raw.templateKey}|${normAng}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const isZero = Math.abs(normAng) <= 1e-6;
  const rotC = isZero ? raw.normContours : raw.normContours.map((p) => rotatePolylineDeg(p, normAng));
  const bbox = isZero
    ? { minX: 0, minY: 0, maxX: raw.normW, maxY: raw.normH }
    : computePolylinesBBox(rotC);
  const dx = -bbox.minX;
  const dy = -bbox.minY;
  const alignedContours = isZero ? rotC : rotC.map((p) => translatePolyline(p, dx, dy));
  const outerPts = samplePolylinePoints(alignedContours[0], 10);
  const innerHolePts =
    alignedContours.length >= 2 ? samplePolylinePoints(alignedContours[1], 10) : null;
  const rotLbl = isZero ? raw.normPdfLabelPos : rotatePointDeg(raw.normPdfLabelPos, normAng);
  const alignedPdfLabelPos = {
    x: cleanCoord(rotLbl.x + dx),
    y: cleanCoord(rotLbl.y + dy),
  };

  const res: RotatedTemplateCache = {
    angleDeg: normAng,
    w: cleanCoord(bbox.maxX - bbox.minX),
    h: cleanCoord(bbox.maxY - bbox.minY),
    bboxMinX: bbox.minX,
    bboxMinY: bbox.minY,
    outerPts,
    innerHolePts,
    outerBBox: computePolygonPointsBBox(outerPts),
    polyAreaMm2: computePolygonArea(outerPts),
    alignedContours,
    alignedPdfLabelPos,
  };
  cache.set(key, res);
  return res;
}

function createFastPlacementFromTemplate(
  raw: RawNestPart,
  tpl: RotatedTemplateCache,
  x: number,
  y: number,
  laserMarkEnabled: boolean,
): NestedPartPlacement {
  const isOrtho = Math.abs(tpl.angleDeg % 90) < 1e-6;
  return {
    uid: raw.uid,
    sourceItemId: raw.sourceItemId,
    sourceLsx: raw.sourceLsx,
    sourceItemNo: raw.sourceItemNo,
    flangeType: raw.flangeType,
    partLabel: raw.part.label,
    markText: laserMarkEnabled && !raw.part.noLaserMark ? raw.part.markText : undefined,
    pdfLabel: raw.pdfLabel,
    pdfLabelPos: {
      x: cleanCoord(tpl.alignedPdfLabelPos.x + x),
      y: cleanCoord(tpl.alignedPdfLabelPos.y + y),
    },
    pdfLabelClearRadius: raw.normPdfLabelClearRadius,
    x: cleanCoord(x),
    y: cleanCoord(y),
    rotationDeg: tpl.angleDeg,
    placedWidth: tpl.w,
    placedHeight: tpl.h,
    contours: tpl.alignedContours.map((p) => translatePolyline(p, x, y)),
    // Lỗ và nét khắc sẽ được gắn 1 lần duy nhất ở bước finalize cho phương án chiến thắng
    holes: [],
    marks: [],
    coEdgeEligible: raw.part.nestingKind === 'rect-bar' && isOrtho,
  };
}

function finalizeSheetPlacements(ws: WorkingSheet, laserMarkEnabled: boolean): void {
  for (let i = 0; i < ws.placements.length; i++) {
    const pl = ws.placements[i];
    const spec = ws.placementSpecs[i];
    if (!spec) continue;
    const { raw, tpl, x, y } = spec;
    const isZero = Math.abs(tpl.angleDeg) <= 1e-6;
    if (!tpl.alignedHoles) {
      if (isZero) {
        tpl.alignedHoles = raw.normHoles;
      } else {
        const dx = -tpl.bboxMinX;
        const dy = -tpl.bboxMinY;
        tpl.alignedHoles = raw.normHoles.map((h) =>
          translatePolyline(rotatePolylineDeg(h, tpl.angleDeg), dx, dy),
        );
      }
    }
    pl.holes = tpl.alignedHoles.map((h) => translatePolyline(h, x, y));

    if (laserMarkEnabled && !raw.part.noLaserMark && raw.normMarks.length > 0) {
      if (!tpl.alignedMarks) {
        if (isZero) {
          tpl.alignedMarks = raw.normMarks;
        } else {
          const dx = -tpl.bboxMinX;
          const dy = -tpl.bboxMinY;
          tpl.alignedMarks = raw.normMarks.map((m) =>
            translatePolyline(rotatePolylineDeg(m, tpl.angleDeg), dx, dy),
          );
        }
      }
      pl.marks = tpl.alignedMarks.map((m) => translatePolyline(m, x, y));
    } else {
      pl.marks = [];
    }
  }
}

/**
 * Tính bước dịch dọc `dyNest` tối ưu khi lồng 2 mảnh cung tròn Lego giống nhau song song theo trục Y.
 */
export function computeArcStackPitchY(contour: Polyline2D, gap: number): number {
  const pts = samplePolylinePoints(contour, 24);
  if (pts.length < 3) return 50;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const bins = 96;
  const span = Math.max(1e-3, maxX - minX);
  const topY = new Float64Array(bins).fill(-Infinity);
  const botY = new Float64Array(bins).fill(Infinity);

  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const steps = Math.max(1, Math.ceil(Math.abs(b.x - a.x) / (span / bins)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const bi = Math.max(0, Math.min(bins - 1, Math.floor(((x - minX) / span) * bins)));
      if (y > topY[bi]) topY[bi] = y;
      if (y < botY[bi]) botY[bi] = y;
    }
  }

  let maxVerticalThickness = 0;
  for (let i = 0; i < bins; i++) {
    if (topY[i] > -Infinity && botY[i] < Infinity) {
      const thick = topY[i] - botY[i];
      if (thick > maxVerticalThickness) maxVerticalThickness = thick;
    }
  }
  if (gap <= 1e-6) {
    return cleanCoord(maxVerticalThickness + 0.05);
  }
  return cleanCoord(maxVerticalThickness + Math.max(0.5, gap) + 0.5);
}

function estimatePartAreaMm2(part: FlatPart2D, w: number, h: number): number {
  if (part.nestingKind === 'circular-arc' && part.arcMeta) {
    const { rIn, rOut, deltaRad } = part.arcMeta;
    return 0.5 * deltaRad * (rOut * rOut - rIn * rIn);
  }
  if (part.nestingKind === 'circular-full' && part.arcMeta) {
    const { rIn, rOut } = part.arcMeta;
    return Math.PI * (rOut * rOut - rIn * rIn);
  }
  return w * h;
}

interface WorkingShelf {
  y: number;
  height: number;
  usedX: number;
  isRectShelf: boolean;
}

interface WorkingColumn {
  x: number;
  width: number;
  usedY: number;
  isRectCol: boolean;
}

interface OccupiedPolyRecord {
  outerPts: Array<{ x: number; y: number }>;
  innerHolePts: Array<{ x: number; y: number }> | null;
  outerBBox: PolygonBBox;
  polyAreaMm2: number;
  coEdgeEligible: boolean;
}

interface PlacementSpecRecord {
  raw: RawNestPart;
  tpl: RotatedTemplateCache;
  x: number;
  y: number;
}

interface WorkingSheet {
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  shelves: WorkingShelf[];
  columns: WorkingColumn[];
  rightRotCursorX: number;
  rightRotCursorY: number;
  rightRotColW: number;
  placements: NestedPartPlacement[];
  placementSpecs: PlacementSpecRecord[];
  occupied: OccupiedPolyRecord[];
  usedAreaMm2: number;
}

function createWorkingSheet(
  thickness: number,
  sheetLength: number,
  sheetWidth: number,
  margin: number,
): WorkingSheet {
  return {
    thickness,
    sheetLength,
    sheetWidth,
    shelves: [],
    columns: [],
    rightRotCursorX: sheetLength - margin,
    rightRotCursorY: margin,
    rightRotColW: 0,
    placements: [],
    placementSpecs: [],
    occupied: [],
    usedAreaMm2: 0,
  };
}

function translatePts(
  pts: Array<{ x: number; y: number }>,
  dx: number,
  dy: number,
): Array<{ x: number; y: number }> {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

function translateBBox(b: PolygonBBox, dx: number, dy: number): PolygonBBox {
  return {
    minX: b.minX + dx,
    minY: b.minY + dy,
    maxX: b.maxX + dx,
    maxY: b.maxY + dy,
  };
}

function canPlaceWithoutCollision(
  ws: WorkingSheet,
  tpl: RotatedTemplateCache,
  x: number,
  y: number,
  margin: number,
  gap: number,
  coEdge: boolean,
  isRectBar: boolean,
): boolean {
  if (
    x < margin - 1e-3 ||
    y < margin - 1e-3 ||
    x + tpl.w > ws.sheetLength - margin + 1e-3 ||
    y + tpl.h > ws.sheetWidth - margin + 1e-3
  ) {
    return false;
  }

  const candBBox = translateBBox(tpl.outerBBox, x, y);
  const candOuter = translatePts(tpl.outerPts, x, y);
  const candInner = tpl.innerHolePts ? translatePts(tpl.innerHolePts, x, y) : null;
  const candCoEdge = isRectBar && Math.abs(tpl.angleDeg % 90) < 1e-6;

  for (const occ of ws.occupied) {
    const reqGap = coEdge && candCoEdge && occ.coEdgeEligible ? 0 : gap;
    const gTol = Math.max(0, reqGap) - 1e-3;
    if (
      candBBox.maxX + gTol <= occ.outerBBox.minX ||
      occ.outerBBox.maxX + gTol <= candBBox.minX ||
      candBBox.maxY + gTol <= occ.outerBBox.minY ||
      occ.outerBBox.maxY + gTol <= candBBox.minY
    ) {
      continue;
    }

    // Trường hợp phôi nằm lọt trong lòng trống của Vành tròn nguyên (donut)
    if (occ.innerHolePts && occ.innerHolePts.length >= 3) {
      const innerCheck = !polygonsIntersectOrCloserThan(candOuter, occ.innerHolePts, reqGap);
      if (
        innerCheck &&
        candOuter.every((pt) => pointInPolygon(pt.x, pt.y, occ.innerHolePts!))
      ) {
        continue;
      }
    }
    if (candInner && candInner.length >= 3) {
      const innerCheck = !polygonsIntersectOrCloserThan(occ.outerPts, candInner, reqGap);
      if (
        innerCheck &&
        occ.outerPts.every((pt) => pointInPolygon(pt.x, pt.y, candInner))
      ) {
        continue;
      }
    }

    if (polygonsIntersectOrCloserThan(candOuter, occ.outerPts, reqGap, candBBox, occ.outerBBox)) {
      return false;
    }
  }

  return true;
}

function recordPlacement(
  ws: WorkingSheet,
  raw: RawNestPart,
  tpl: RotatedTemplateCache,
  x: number,
  y: number,
  laserMarkEnabled: boolean,
): void {
  const pl = createFastPlacementFromTemplate(raw, tpl, x, y, laserMarkEnabled);
  ws.placements.push(pl);
  ws.placementSpecs.push({ raw, tpl, x: cleanCoord(x), y: cleanCoord(y) });
  ws.occupied.push({
    outerPts: translatePts(tpl.outerPts, x, y),
    innerHolePts: tpl.innerHolePts ? translatePts(tpl.innerHolePts, x, y) : null,
    outerBBox: translateBBox(tpl.outerBBox, x, y),
    polyAreaMm2: tpl.polyAreaMm2,
    coEdgeEligible: pl.coEdgeEligible,
  });
  ws.usedAreaMm2 += raw.areaMm2;
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function subtractFreeRects(rects: FreeRect[], used: FreeRect): FreeRect[] {
  const next: FreeRect[] = [];
  for (const r of rects) {
    if (
      used.x >= r.x + r.w - SHEET_BOUND_EPS ||
      used.x + used.w <= r.x + SHEET_BOUND_EPS ||
      used.y >= r.y + r.h - SHEET_BOUND_EPS ||
      used.y + used.h <= r.y + SHEET_BOUND_EPS
    ) {
      next.push(r);
      continue;
    }
    if (used.x > r.x + SHEET_BOUND_EPS) {
      next.push({ x: r.x, y: r.y, w: cleanCoord(used.x - r.x), h: r.h });
    }
    if (used.x + used.w < r.x + r.w - SHEET_BOUND_EPS) {
      next.push({
        x: cleanCoord(used.x + used.w),
        y: r.y,
        w: cleanCoord(r.x + r.w - (used.x + used.w)),
        h: r.h,
      });
    }
    if (used.y > r.y + SHEET_BOUND_EPS) {
      next.push({ x: r.x, y: r.y, w: r.w, h: cleanCoord(used.y - r.y) });
    }
    if (used.y + used.h < r.y + r.h - SHEET_BOUND_EPS) {
      next.push({
        x: r.x,
        y: cleanCoord(used.y + used.h),
        w: r.w,
        h: cleanCoord(r.y + r.h - (used.y + used.h)),
      });
    }
  }

  // Loại bỏ các hình chữ nhật bị chứa hoàn toàn trong hình chữ nhật khác
  const filtered: FreeRect[] = [];
  for (let i = 0; i < next.length; i++) {
    const a = next[i];
    if (a.w < 2 || a.h < 2) continue;
    let contained = false;
    for (let j = 0; j < next.length; j++) {
      if (i === j) continue;
      const b = next[j];
      if (
        a.x >= b.x - SHEET_BOUND_EPS &&
        a.y >= b.y - SHEET_BOUND_EPS &&
        a.x + a.w <= b.x + b.w + SHEET_BOUND_EPS &&
        a.y + a.h <= b.y + b.h + SHEET_BOUND_EPS
      ) {
        contained = true;
        break;
      }
    }
    if (!contained) filtered.push(a);
  }
  return filtered;
}

/**
 * Tìm bước dịch tối thiểu theo X hoặc Y cho 2 mảnh (cặp hoặc hàng) bằng tìm kiếm nhị phân đa giác thật.
 */
function findMinHorizontalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  dy: number,
  gap: number,
): number {
  const shiftedB = dy === 0 ? ptsB : translatePts(ptsB, 0, dy);
  const shiftedBBox = dy === 0 ? bboxB : translateBBox(bboxB, 0, dy);
  let lo = 0;
  let hi = cleanCoord(bboxA.maxX - bboxB.minX + gap + 2);
  for (let iter = 0; iter < 11; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(shiftedB, mid, 0);
    const candBox = translateBBox(shiftedBBox, mid, 0);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return cleanCoord(hi + 0.15);
}

function findMinVerticalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  dx: number,
  gap: number,
): number {
  const shiftedB = dx === 0 ? ptsB : translatePts(ptsB, dx, 0);
  const shiftedBBox = dx === 0 ? bboxB : translateBBox(bboxB, dx, 0);
  let lo = 0;
  let hi = cleanCoord(bboxA.maxY - bboxB.minY + gap + 2);
  for (let iter = 0; iter < 11; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(shiftedB, 0, mid);
    const candBox = translateBBox(shiftedBBox, 0, mid);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return cleanCoord(hi + 0.15);
}

/**
 * Tìm bước dịch chính xác theo trục X/Y cho chuỗi thanh lồng liên hoàn 0°→180°→0°→180°...
 * Dùng 16 vòng tìm kiếm nhị phân + làm tròn tinh không va chạm đa giác thật (chạm khít 0.0 mm khi coEdge).
 */
function findExactHorizontalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  gap: number,
): number {
  let lo = 0;
  let hi = cleanCoord(bboxA.maxX - bboxB.minX + gap + 2);
  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(ptsB, mid, 0);
    const candBox = translateBBox(bboxB, mid, 0);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const snapCandidates =
    gap <= 1e-4
      ? [
          cleanCoord(Math.floor(hi * 10) / 10),
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi),
        ]
      : [
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi + 0.05),
        ];
  for (const dx of snapCandidates) {
    if (dx < 0) continue;
    const candB = translatePts(ptsB, dx, 0);
    const candBox = translateBBox(bboxB, dx, 0);
    if (!polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      return dx;
    }
  }
  return cleanCoord(hi + 0.05);
}

function findExactVerticalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  gap: number,
): number {
  let lo = 0;
  let hi = cleanCoord(bboxA.maxY - bboxB.minY + gap + 2);
  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(ptsB, 0, mid);
    const candBox = translateBBox(bboxB, 0, mid);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const snapCandidates =
    gap <= 1e-4
      ? [
          cleanCoord(Math.floor(hi * 10) / 10),
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi),
        ]
      : [
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi + 0.05),
        ];
  for (const dy of snapCandidates) {
    if (dy < 0) continue;
    const candB = translatePts(ptsB, 0, dy);
    const candBox = translateBBox(bboxB, 0, dy);
    if (!polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      return dy;
    }
  }
  return cleanCoord(hi + 0.05);
}

function getRectOuterGeomKey(rp: RawNestPart): string {
  const outerVerts = rp.normContours[0]?.vertices ?? [];
  const geomSig = outerVerts
    .map((v) => `${Math.round(v.x * 10)},${Math.round(v.y * 10)},${Math.round((v.bulge ?? 0) * 1000)}`)
    .join(';');
  return `${rp.normW.toFixed(1)}x${rp.normH.toFixed(1)}|${geomSig}`;
}

function isNotchedRectTemplate(tpl: RotatedTemplateCache): boolean {
  return tpl.polyAreaMm2 < tpl.w * tpl.h - 200;
}

/**
 * Tìm vị trí trượt lồng chéo (thử cả 0° và 180°, và lệch dải dy khi có khe cắt)
 * cho thanh `nextPart` nối ngay sau `prev` trên cùng một hàng `rowY`.
 * Hỗ trợ cả cùng mục lẫn khác mục cùng khổ, kiểm định 100% qua `canPlaceWithoutCollision`.
 */
function findCrossRowInterlockPlacement(args: {
  ws: WorkingSheet;
  prevGeomKey: string;
  prevTpl: RotatedTemplateCache;
  prevX: number;
  prevLocalY: number;
  nextPart: RawNestPart;
  nextGeomKey: string;
  rowY: number;
  rowBandH: number;
  effGap: number;
  margin: number;
  gap: number;
  coEdge: boolean;
  tplCache: Map<string, RotatedTemplateCache>;
  pitchCache: Map<string, number>;
}): { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number } | null {
  const {
    ws,
    prevGeomKey,
    prevTpl,
    prevX,
    prevLocalY,
    nextPart,
    nextGeomKey,
    rowY,
    rowBandH,
    effGap,
    margin,
    gap,
    coEdge,
    tplCache,
    pitchCache,
  } = args;

  const tpl0 = getRotatedTemplate(nextPart, 0, tplCache);
  const tpl180 = getRotatedTemplate(nextPart, 180, tplCache);
  const preferOpposite = prevTpl.angleDeg === 0 ? [tpl180, tpl0] : [tpl0, tpl180];
  const prevNotched = isNotchedRectTemplate(prevTpl);
  const nextNotched = isNotchedRectTemplate(tpl0);

  // Nếu cả hai không có khuyết hình học, đặt sát ngay sau prevX + prevTpl.w + effGap
  if (!prevNotched || !nextNotched) {
    const candX = cleanCoord(prevX + prevTpl.w + effGap);
    const candY = cleanCoord(rowY);
    if (
      candX + tpl0.w <= ws.sheetLength - margin + SHEET_BOUND_EPS &&
      candY + tpl0.h <= ws.sheetWidth - margin + SHEET_BOUND_EPS &&
      canPlaceWithoutCollision(ws, tpl0, candX, candY, margin, gap, coEdge, true)
    ) {
      return { tpl: tpl0, x: candX, y: candY, localY: 0, endX: cleanCoord(candX + tpl0.w) };
    }
    return null;
  }

  let best: { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number } | null = null;
  const maxLocalY = Math.max(0, cleanCoord(rowBandH - tpl0.h));
  const localYCands =
    maxLocalY > 0.05
      ? prevLocalY > 0.05
        ? [0, maxLocalY]
        : [maxLocalY, 0]
      : [0];

  for (const candTpl of preferOpposite) {
    for (const localY of localYCands) {
      const candY = cleanCoord(rowY + localY);
      if (candY + candTpl.h > ws.sheetWidth - margin + SHEET_BOUND_EPS) continue;

      const cacheKey = `${prevGeomKey}|${prevTpl.angleDeg}|${prevLocalY.toFixed(2)}|${nextGeomKey}|${candTpl.angleDeg}|${localY.toFixed(2)}|${effGap.toFixed(2)}`;
      let stepX = pitchCache.get(cacheKey);
      if (stepX === undefined) {
        const ptsA = prevLocalY === 0 ? prevTpl.outerPts : translatePts(prevTpl.outerPts, 0, prevLocalY);
        const bbA = prevLocalY === 0 ? prevTpl.outerBBox : translateBBox(prevTpl.outerBBox, 0, prevLocalY);
        const ptsB = localY === 0 ? candTpl.outerPts : translatePts(candTpl.outerPts, 0, localY);
        const bbB = localY === 0 ? candTpl.outerBBox : translateBBox(candTpl.outerBBox, 0, localY);
        stepX = findExactHorizontalPitch(ptsA, bbA, ptsB, bbB, effGap);
        pitchCache.set(cacheKey, stepX);
      }

      const candX = cleanCoord(prevX + stepX);
      const endX = cleanCoord(candX + candTpl.w);
      if (endX > ws.sheetLength - margin + SHEET_BOUND_EPS) continue;
      if (best && endX >= best.endX - 1e-3) continue;

      if (canPlaceWithoutCollision(ws, candTpl, candX, candY, margin, gap, coEdge, true)) {
        best = { tpl: candTpl, x: candX, y: candY, localY, endX };
      }
    }
  }

  return best;
}

/**
 * Xác định chiều cao dải hàng ngang tối ưu cho nhóm thanh có cùng khổ rộng `H`:
 * - V8 (A=30, B=80): lồng sâu ngay tại dy = 0 -> giữ nguyên rowBandH = H (110 mm) kể cả khi gap > 0.
 * - V5 (A=50, B=50): khi gap > 0, cần lệch dải dy = gap + 0.05 để 0° và 180° lồng sâu vào ngàm.
 */
function resolveNotchedRowBandHeight(
  sample: RawNestPart,
  effGap: number,
  usableW: number,
  tplCache: Map<string, RotatedTemplateCache>,
): number {
  const tpl0 = getRotatedTemplate(sample, 0, tplCache);
  if (effGap <= 1e-4 || !isNotchedRectTemplate(tpl0)) {
    return tpl0.h;
  }
  const tpl180 = getRotatedTemplate(sample, 180, tplCache);
  const step0 = findExactHorizontalPitch(tpl0.outerPts, tpl0.outerBBox, tpl180.outerPts, tpl180.outerBBox, effGap);
  if (step0 < tpl0.w + effGap - 3) {
    return tpl0.h;
  }
  const dyShift = cleanCoord(effGap + 0.05);
  const shiftedH = cleanCoord(tpl0.h + dyShift);
  if (shiftedH > usableW + SHEET_BOUND_EPS) return tpl0.h;

  for (const [dyA, dyB] of [
    [0, dyShift],
    [dyShift, 0],
  ] as const) {
    const ptsA = dyA === 0 ? tpl0.outerPts : translatePts(tpl0.outerPts, 0, dyA);
    const bbA = dyA === 0 ? tpl0.outerBBox : translateBBox(tpl0.outerBBox, 0, dyA);
    const ptsB = dyB === 0 ? tpl180.outerPts : translatePts(tpl180.outerPts, 0, dyB);
    const bbB = dyB === 0 ? tpl180.outerBBox : translateBBox(tpl180.outerBBox, 0, dyB);
    const stepShift = findExactHorizontalPitch(ptsA, bbA, ptsB, bbB, effGap);
    if (stepShift < step0 - 3) {
      return shiftedH;
    }
  }
  return tpl0.h;
}

/**
 * Tìm tọa độ X trượt lồng sát nhất vào thanh có ngàm khuyết đứng ngay bên trái trên cùng dải Y
 * (dùng khi đặt chuỗi hoặc thanh lẻ vào FreeRect nối sau một mục khác).
 */
function findLeftInterlockXOnSheet(args: {
  ws: WorkingSheet;
  tpl: RotatedTemplateCache;
  by: number;
  frX: number;
  effGap: number;
  margin: number;
}): number {
  const { ws, tpl, by, frX, effGap, margin } = args;
  if (frX <= margin + 1e-3 || !isNotchedRectTemplate(tpl)) return frX;

  let leftNeighbor: (typeof ws.occupied)[number] | null = null;
  for (const occ of ws.occupied) {
    if (occ.outerBBox.maxY <= by + 0.5 || occ.outerBBox.minY >= by + tpl.h - 0.5) continue;
    if (occ.outerBBox.maxX > frX + 1.0) continue;
    if (occ.outerBBox.maxX < frX - Math.max(tpl.h * 1.5, 160)) continue;
    if (!leftNeighbor || occ.outerBBox.maxX > leftNeighbor.outerBBox.maxX) {
      leftNeighbor = occ;
    }
  }
  if (!leftNeighbor) return frX;

  const occW = leftNeighbor.outerBBox.maxX - leftNeighbor.outerBBox.minX;
  const occH = leftNeighbor.outerBBox.maxY - leftNeighbor.outerBBox.minY;
  if (leftNeighbor.polyAreaMm2 >= occW * occH - 200) return frX;

  const candPtsAtY = translatePts(tpl.outerPts, 0, by);
  const candBBoxAtY = translateBBox(tpl.outerBBox, 0, by);
  const maxSlide = Math.min(occW * 0.5, tpl.w * 0.5, Math.max(tpl.h, occH) * 1.5);
  let lo = Math.max(margin, leftNeighbor.outerBBox.minX, leftNeighbor.outerBBox.maxX - maxSlide);
  let hi = Math.min(frX, leftNeighbor.outerBBox.maxX + effGap + 1);
  if (lo >= hi - 0.5) return frX;

  // Kiểm tra nhanh tại hi - 1.5: nếu đã va chạm sát mép thì không thể trượt lồng đáng kể -> thoát O(1)!
  const probeX = Math.max(lo, hi - 1.5);
  if (
    polygonsIntersectOrCloserThan(
      leftNeighbor.outerPts,
      translatePts(candPtsAtY, probeX, 0),
      effGap,
      leftNeighbor.outerBBox,
      translateBBox(candBBoxAtY, probeX, 0),
    )
  ) {
    return frX;
  }

  for (let iter = 0; iter < 11; iter++) {
    const mid = (lo + hi) / 2;
    const shifted = translatePts(candPtsAtY, mid, 0);
    const shiftedBB = translateBBox(candBBoxAtY, mid, 0);
    if (
      polygonsIntersectOrCloserThan(
        leftNeighbor.outerPts,
        shifted,
        effGap,
        leftNeighbor.outerBBox,
        shiftedBB,
      )
    ) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const snapCandidates =
    effGap <= 1e-4
      ? [
          cleanCoord(Math.floor(hi * 10) / 10),
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi),
        ]
      : [
          cleanCoord(Math.round(hi * 10) / 10),
          cleanCoord(Math.ceil(hi * 10) / 10),
          cleanCoord(hi + 0.05),
        ];
  for (const sx of snapCandidates) {
    if (sx < margin || sx > frX) continue;
    const shifted = translatePts(candPtsAtY, sx, 0);
    const shiftedBB = translateBBox(candBBoxAtY, sx, 0);
    if (
      !polygonsIntersectOrCloserThan(
        leftNeighbor.outerPts,
        shifted,
        effGap,
        leftNeighbor.outerBBox,
        shiftedBB,
      )
    ) {
      return sx;
    }
  }
  return Math.min(frX, cleanCoord(hi + 0.05));
}

interface HorizontalInterlockRowState {
  y: number;
  bandH: number;
  endX: number;
  lastGeomKey: string | null;
  lastTpl: RotatedTemplateCache | null;
  lastX: number;
  lastLocalY: number;
}

/**
 * Chiến lược xếp hàng ngang cân bằng tải (LPT) + lồng liên hoàn & lồng chéo khác mục cùng khổ `H`:
 * - Gom nhóm các thanh có cùng chiều cao dải `H` (VD V8 khổ 110 mm của nhiều mục L1, L2, L3 khác nhau)
 * - Trải đều lên các hàng bám đáy Y = 0, mỗi thanh mới gắn vào hàng ngắn nhất hiện tại và tự thử 0°/180°
 *   để trượt lồng trực tiếp vào ngàm thanh đứng trước, rút ngắn X_end tối đa.
 */
function packCrossItemNotchedRowStrategy(args: {
  thickness: number;
  sheetL: number;
  sheetW: number;
  margin: number;
  gap: number;
  rectGap: number;
  usableL: number;
  usableW: number;
  coEdge: boolean;
  laserMarkEnabled: boolean;
  rectParts: RawNestPart[];
  tplCache: Map<string, RotatedTemplateCache>;
  pitchCache: Map<string, number>;
}): WorkingSheet[] {
  const {
    thickness,
    sheetL,
    sheetW,
    margin,
    gap,
    rectGap,
    usableL,
    usableW,
    coEdge,
    laserMarkEnabled,
    rectParts,
    tplCache,
    pitchCache,
  } = args;

  if (rectParts.length === 0) return [];
  const effGap = coEdge ? 0 : gap;
  const geomKeys = new Map<string, string>();
  const getKey = (rp: RawNestPart): string => {
    let k = geomKeys.get(rp.templateKey);
    if (!k) {
      k = getRectOuterGeomKey(rp);
      geomKeys.set(rp.templateKey, k);
    }
    return k;
  };

  // Gom nhóm theo chiều cao khổ bản cánh H (làm tròn 0.5 mm) để lồng chéo tối đa các mục cùng khổ
  const heightGroups = new Map<string, RawNestPart[]>();
  for (const rp of rectParts) {
    const hKey = (Math.round(rp.normH * 2) / 2).toFixed(1);
    const list = heightGroups.get(hKey) ?? [];
    list.push(rp);
    heightGroups.set(hKey, list);
  }

  const orderedGroups = Array.from(heightGroups.values())
    .map((list) => {
      const sorted = [...list].sort((a, b) => b.normW - a.normW || b.areaMm2 - a.areaMm2);
      const sampleNotched = sorted.find((p) => isNotchedRectTemplate(getRotatedTemplate(p, 0, tplCache))) ?? sorted[0];
      const bandH = resolveNotchedRowBandHeight(sampleNotched, effGap, usableW, tplCache);
      return { parts: sorted, bandH };
    })
    .sort((a, b) => b.bandH - a.bandH || b.parts.length - a.parts.length);

  interface RowSheet {
    ws: WorkingSheet;
    rows: HorizontalInterlockRowState[];
    usedY: number;
  }

  const sheets: RowSheet[] = [];
  const openSheet = (): RowSheet => {
    const rs: RowSheet = {
      ws: createWorkingSheet(thickness, sheetL, sheetW, margin),
      rows: [],
      usedY: margin,
    };
    sheets.push(rs);
    return rs;
  };

  const tryPlaceOnRow = (
    ws: WorkingSheet,
    row: HorizontalInterlockRowState,
    rp: RawNestPart,
    gKey: string,
  ): { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number } | null => {
    if (!row.lastTpl || !row.lastGeomKey) {
      const tpl0 = getRotatedTemplate(rp, 0, tplCache);
      const x = margin;
      const y = row.y;
      if (
        x + tpl0.w <= sheetL - margin + SHEET_BOUND_EPS &&
        y + tpl0.h <= sheetW - margin + SHEET_BOUND_EPS &&
        canPlaceWithoutCollision(ws, tpl0, x, y, margin, gap, coEdge, true)
      ) {
        return { tpl: tpl0, x, y, localY: 0, endX: cleanCoord(x + tpl0.w) };
      }
      return null;
    }
    return findCrossRowInterlockPlacement({
      ws,
      prevGeomKey: row.lastGeomKey,
      prevTpl: row.lastTpl,
      prevX: row.lastX,
      prevLocalY: row.lastLocalY,
      nextPart: rp,
      nextGeomKey: gKey,
      rowY: row.y,
      rowBandH: row.bandH,
      effGap,
      margin,
      gap,
      coEdge,
      tplCache,
      pitchCache,
    });
  };

  const commitToRow = (
    rs: RowSheet,
    row: HorizontalInterlockRowState,
    rp: RawNestPart,
    gKey: string,
    fit: { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number },
  ): void => {
    recordPlacement(rs.ws, rp, fit.tpl, fit.x, fit.y, laserMarkEnabled);
    row.endX = fit.endX;
    row.lastGeomKey = gKey;
    row.lastTpl = fit.tpl;
    row.lastX = fit.x;
    row.lastLocalY = fit.localY;
  };

  for (const grp of orderedGroups) {
    const queue = [...grp.parts];
    const bandH = grp.bandH;
    let qIdx = 0;

    while (qIdx < queue.length) {
      // Tìm tấm còn mở được hàng hoặc đặt nối vào hàng cùng bandH
      let targetSheet: RowSheet | null = null;
      for (const rs of sheets) {
        const hasCompatibleRow = rs.rows.some((r) => Math.abs(r.bandH - bandH) <= 1.0);
        const canAddRow = rs.usedY + bandH <= sheetW - margin + SHEET_BOUND_EPS;
        if (hasCompatibleRow || canAddRow) {
          targetSheet = rs;
          break;
        }
      }
      if (!targetSheet) {
        targetSheet = openSheet();
      }

      // Mở tối đa số hàng song song cần thiết cho số thanh còn lại của nhóm trên tấm này (bám từ đáy Y = 0 lên)
      const remInGrp = queue.length - qIdx;
      const existingCompat = targetSheet.rows.filter((r) => Math.abs(r.bandH - bandH) <= 1.0);
      while (
        existingCompat.length < remInGrp &&
        targetSheet.usedY + bandH <= sheetW - margin + SHEET_BOUND_EPS
      ) {
        const newRow: HorizontalInterlockRowState = {
          y: targetSheet.usedY,
          bandH,
          endX: margin,
          lastGeomKey: null,
          lastTpl: null,
          lastX: margin,
          lastLocalY: 0,
        };
        targetSheet.rows.push(newRow);
        existingCompat.push(newRow);
        targetSheet.usedY = cleanCoord(targetSheet.usedY + bandH + rectGap);
      }

      // LPT: đặt từng thanh vào hàng ngắn nhất hiện tại (curEndX nhỏ nhất) có thể chứa vừa
      let placedAnyOnSheet = false;
      while (qIdx < queue.length) {
        const rp = queue[qIdx];
        const gKey = getKey(rp);

        // Sắp các hàng tương thích theo endX tăng dần, sau đó y tăng dần (dồn TRÁI rồi DƯỚI)
        const candRows = existingCompat.slice().sort((a, b) => a.endX - b.endX || a.y - b.y);
        let bestMove: {
          row: HorizontalInterlockRowState;
          fit: { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number };
        } | null = null;

        for (const row of candRows) {
          const fit = tryPlaceOnRow(targetSheet.ws, row, rp, gKey);
          if (!fit) continue;
          if (
            !bestMove ||
            fit.endX < bestMove.fit.endX - 1e-3 ||
            (Math.abs(fit.endX - bestMove.fit.endX) <= 1e-3 && row.y < bestMove.row.y - 1e-3)
          ) {
            bestMove = { row, fit };
          }
          // Vì candRows đã sort theo endX tăng dần, nếu hàng hiện tại đã tốt hơn đáng kể các hàng sau thì dừng sớm
          if (bestMove && row.endX > bestMove.fit.endX) break;
        }

        if (bestMove) {
          commitToRow(targetSheet, bestMove.row, rp, gKey, bestMove.fit);
          qIdx++;
          placedAnyOnSheet = true;
        } else {
          break;
        }
      }

      if (!placedAnyOnSheet) {
        // Không còn vừa trên bất kỳ tấm đã mở -> mở tấm mới
        const fresh = openSheet();
        const rp = queue[qIdx];
        const gKey = getKey(rp);
        const tpl0 = getRotatedTemplate(rp, 0, tplCache);
        if (tpl0.w > usableL + SHEET_BOUND_EPS || tpl0.h > usableW + SHEET_BOUND_EPS) {
          qIdx++;
          continue;
        }
        const newRow: HorizontalInterlockRowState = {
          y: fresh.usedY,
          bandH,
          endX: margin,
          lastGeomKey: null,
          lastTpl: null,
          lastX: margin,
          lastLocalY: 0,
        };
        fresh.rows.push(newRow);
        fresh.usedY = cleanCoord(fresh.usedY + bandH + rectGap);
        commitToRow(fresh, newRow, rp, gKey, {
          tpl: tpl0,
          x: margin,
          y: newRow.y,
          localY: 0,
          endX: cleanCoord(margin + tpl0.w),
        });
        qIdx++;
      }
    }
  }

  return sheets.map((s) => s.ws);
}

/**
 * Chiến lược Xếp dải đồng nhất (Band Packing) khi xoay 0°/90°:
 * - Dải Dưới (bám sát đáy Y = 0 từ X = 0 sang phải): xếp liền mạch toàn bộ cột thanh dọc (90°/270°).
 * - Dải Trên (ngay phía trên Dải Dưới): dồn toàn bộ các thanh ngang (cả thanh dài bắt buộc > sheetW
 *   lẫn số thanh tối ưu chuyển lên từ nhóm xoay được để giảm X_end), hỗ trợ lồng liên hoàn & lồng chéo khác mục.
 * - Tuyệt đối không để thanh ngang lẻ chui xuống đáy đầu tấm làm gãy dải cột dọc.
 */
function packHomogeneousBandStrategy(args: {
  thickness: number;
  sheetL: number;
  sheetW: number;
  margin: number;
  gap: number;
  rectGap: number;
  usableL: number;
  usableW: number;
  coEdge: boolean;
  laserMarkEnabled: boolean;
  rectParts: RawNestPart[];
  tplCache: Map<string, RotatedTemplateCache>;
  pitchCache: Map<string, number>;
}): WorkingSheet[] {
  const {
    thickness,
    sheetL,
    sheetW,
    margin,
    gap,
    rectGap,
    usableL,
    usableW,
    coEdge,
    laserMarkEnabled,
    rectParts,
    tplCache,
    pitchCache,
  } = args;

  if (rectParts.length === 0) return [];
  const effGap = coEdge ? 0 : gap;

  const geomKeys = new Map<string, string>();
  const getKey = (rp: RawNestPart): string => {
    let k = geomKeys.get(rp.templateKey);
    if (!k) {
      k = getRectOuterGeomKey(rp);
      geomKeys.set(rp.templateKey, k);
    }
    return k;
  };

  let remHorizOnly = rectParts
    .filter((rp) => rp.normW > usableW + SHEET_BOUND_EPS)
    .sort((a, b) => b.normH - a.normH || b.normW - a.normW);
  let remRotatable = rectParts
    .filter((rp) => rp.normW <= usableW + SHEET_BOUND_EPS && rp.normH <= usableL + SHEET_BOUND_EPS)
    .sort((a, b) => b.normW - a.normW || b.normH - a.normH);

  // Nếu không có thanh nào dựng dọc được, nhường cho chiến lược hàng ngang lồng chéo
  if (remRotatable.length === 0) return [];

  const resultSheets: WorkingSheet[] = [];

  const placeHorizontalQueueInRegion = (
    ws: WorkingSheet,
    queue: RawNestPart[],
    startX: number,
    startY: number,
    maxX: number,
    maxY: number,
  ): { placedIndices: Set<number>; maxUsedX: number } => {
    const placedIndices = new Set<number>();
    let maxUsedX = startX;
    if (queue.length === 0 || maxX - startX < 5 || maxY - startY < 5) {
      return { placedIndices, maxUsedX };
    }

    // Gom theo khổ chiều cao H để các mục cùng khổ lồng chéo trên cùng dải hàng
    const groups = new Map<string, number[]>();
    queue.forEach((rp, idx) => {
      const hKey = (Math.round(rp.normH * 2) / 2).toFixed(1);
      const list = groups.get(hKey) ?? [];
      list.push(idx);
      groups.set(hKey, list);
    });

    const ordered = Array.from(groups.values())
      .map((idxs) => {
        const sortedIdxs = [...idxs].sort((a, b) => queue[b].normW - queue[a].normW);
        const sample =
          sortedIdxs.map((i) => queue[i]).find((p) => isNotchedRectTemplate(getRotatedTemplate(p, 0, tplCache))) ??
          queue[sortedIdxs[0]];
        const bandH = resolveNotchedRowBandHeight(sample, effGap, usableW, tplCache);
        return { idxs: sortedIdxs, bandH };
      })
      .sort((a, b) => b.bandH - a.bandH);

    let curY = startY;
    const rows: HorizontalInterlockRowState[] = [];

    for (const grp of ordered) {
      const compatRows = rows.filter((r) => Math.abs(r.bandH - grp.bandH) <= 1.0);
      let cursor = 0;
      while (cursor < grp.idxs.length) {
        const availRows = Math.max(0, Math.floor((maxY - curY + rectGap + SHEET_BOUND_EPS) / (grp.bandH + rectGap)));
        const remCount = grp.idxs.length - cursor;
        while (compatRows.length < Math.min(remCount, compatRows.length + availRows) && curY + grp.bandH <= maxY + SHEET_BOUND_EPS) {
          const newRow: HorizontalInterlockRowState = {
            y: curY,
            bandH: grp.bandH,
            endX: startX,
            lastGeomKey: null,
            lastTpl: null,
            lastX: startX,
            lastLocalY: 0,
          };
          rows.push(newRow);
          compatRows.push(newRow);
          curY = cleanCoord(curY + grp.bandH + rectGap);
        }

        if (compatRows.length === 0) break;

        let anyPlaced = false;
        while (cursor < grp.idxs.length) {
          const qIdx = grp.idxs[cursor];
          const rp = queue[qIdx];
          const gKey = getKey(rp);
          const sortedRows = compatRows.slice().sort((a, b) => a.endX - b.endX || a.y - b.y);
          let bestMove: {
            row: HorizontalInterlockRowState;
            fit: { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number };
          } | null = null;

          for (const row of sortedRows) {
            let fit: { tpl: RotatedTemplateCache; x: number; y: number; localY: number; endX: number } | null = null;
            if (!row.lastTpl || !row.lastGeomKey) {
              const tpl0 = getRotatedTemplate(rp, 0, tplCache);
              if (
                startX + tpl0.w <= maxX + SHEET_BOUND_EPS &&
                row.y + tpl0.h <= maxY + SHEET_BOUND_EPS &&
                canPlaceWithoutCollision(ws, tpl0, startX, row.y, margin, gap, coEdge, true)
              ) {
                fit = { tpl: tpl0, x: startX, y: row.y, localY: 0, endX: cleanCoord(startX + tpl0.w) };
              }
            } else {
              const cand = findCrossRowInterlockPlacement({
                ws,
                prevGeomKey: row.lastGeomKey,
                prevTpl: row.lastTpl,
                prevX: row.lastX,
                prevLocalY: row.lastLocalY,
                nextPart: rp,
                nextGeomKey: gKey,
                rowY: row.y,
                rowBandH: row.bandH,
                effGap,
                margin,
                gap,
                coEdge,
                tplCache,
                pitchCache,
              });
              if (cand && cand.endX <= maxX + SHEET_BOUND_EPS && cand.y + cand.tpl.h <= maxY + SHEET_BOUND_EPS) {
                fit = cand;
              }
            }

            if (fit) {
              if (
                !bestMove ||
                fit.endX < bestMove.fit.endX - 1e-3 ||
                (Math.abs(fit.endX - bestMove.fit.endX) <= 1e-3 && row.y < bestMove.row.y - 1e-3)
              ) {
                bestMove = { row, fit };
              }
              if (row.endX > bestMove.fit.endX) break;
            }
          }

          if (bestMove) {
            recordPlacement(ws, rp, bestMove.fit.tpl, bestMove.fit.x, bestMove.fit.y, laserMarkEnabled);
            bestMove.row.endX = bestMove.fit.endX;
            bestMove.row.lastGeomKey = gKey;
            bestMove.row.lastTpl = bestMove.fit.tpl;
            bestMove.row.lastX = bestMove.fit.x;
            bestMove.row.lastLocalY = bestMove.fit.localY;
            if (bestMove.fit.endX > maxUsedX) maxUsedX = bestMove.fit.endX;
            placedIndices.add(qIdx);
            cursor++;
            anyPlaced = true;
          } else {
            break;
          }
        }
        if (!anyPlaced) break;
      }
    }

    return { placedIndices, maxUsedX };
  };

  const safetyMaxSheets = rectParts.length + 2;
  for (let sheetLoop = 0; sheetLoop < safetyMaxSheets && (remHorizOnly.length > 0 || remRotatable.length > 0); sheetLoop++) {
    if (remRotatable.length === 0) {
      // Còn toàn thanh dài bắt buộc ngang -> đóng nốt bằng chiến lược hàng ngang lồng chéo
      const tailSheets = packCrossItemNotchedRowStrategy({
        thickness,
        sheetL,
        sheetW,
        margin,
        gap,
        rectGap,
        usableL,
        usableW,
        coEdge,
        laserMarkEnabled,
        rectParts: remHorizOnly,
        tplCache,
        pitchCache,
      });
      resultSheets.push(...tailSheets);
      break;
    }

    const ws = createWorkingSheet(thickness, sheetL, sheetW, margin);
    const bandH = remRotatable[0].normW;
    const topAvailH = cleanCoord(usableW - bandH - rectGap);

    // Ưu tiên chọn thanh đẩy lên Dải Trên từ nhóm có chiều cao vừa topAvailH (ưu tiên thanh có ngàm để lồng ngang tốt hơn)
    const eligibleForTopIdxs: number[] = [];
    if (topAvailH >= 10) {
      remRotatable.forEach((rp, idx) => {
        if (rp.normH <= topAvailH + SHEET_BOUND_EPS) {
          eligibleForTopIdxs.push(idx);
        }
      });
      eligibleForTopIdxs.sort((a, b) => {
        const pA = remRotatable[a];
        const pB = remRotatable[b];
        const nA = isNotchedRectTemplate(getRotatedTemplate(pA, 0, tplCache)) ? 1 : 0;
        const nB = isNotchedRectTemplate(getRotatedTemplate(pB, 0, tplCache)) ? 1 : 0;
        return nB - nA || pB.normW - pA.normW;
      });
    }

    // Ước lượng nhanh số lượng thanh xoay được nên đẩy lên Dải Trên (m = 0 .. maxM) để đạt:
    // (1) Nhiều chi tiết nhất trên tấm, (2) X_end nhỏ nhất, (3) Dồn nhiều thanh nhất xuống Dải Dưới bám Y = 0
    const avgTopH = eligibleForTopIdxs.length > 0 ? remRotatable[eligibleForTopIdxs[0]].normH : 110;
    const estTopRows =
      topAvailH >= avgTopH - SHEET_BOUND_EPS
        ? Math.max(1, Math.floor((topAvailH + rectGap + SHEET_BOUND_EPS) / (avgTopH + rectGap)))
        : 0;
    const maxTryM =
      estTopRows > 0
        ? Math.min(eligibleForTopIdxs.length, Math.max(1, estTopRows * Math.ceil(usableL / Math.max(200, bandH * 0.6))))
        : 0;

    let bestM = 0;
    let bestEstPlaced = -1;
    let bestEstXEnd = Infinity;
    let bestEstVert = -1;

    for (let m = 0; m <= maxTryM; m++) {
      const moveSet = new Set<number>(eligibleForTopIdxs.slice(0, m));
      let estXBot = margin;
      let estVert = 0;
      for (let i = 0; i < remRotatable.length; i++) {
        if (moveSet.has(i)) continue;
        const wCol = remRotatable[i].normH;
        const nextX = estVert === 0 ? cleanCoord(margin + wCol) : cleanCoord(estXBot + rectGap + wCol);
        if (nextX <= sheetL - margin + SHEET_BOUND_EPS) {
          estXBot = nextX;
          estVert++;
        }
      }

      // Ước lượng Dải Trên (gồm remHorizOnly + m thanh chuyển lên)
      const topList = [...remHorizOnly, ...eligibleForTopIdxs.slice(0, m).map((i) => remRotatable[i])];
      let estTopPlaced = 0;
      let estXTop = margin;
      if (estTopRows > 0 && topList.length > 0) {
        const rowEnds = new Array<number>(estTopRows).fill(margin);
        for (const tp of topList) {
          if (tp.normH > topAvailH + SHEET_BOUND_EPS) continue;
          let minRowIdx = 0;
          for (let r = 1; r < rowEnds.length; r++) {
            if (rowEnds[r] < rowEnds[minRowIdx]) minRowIdx = r;
          }
          const curEnd = rowEnds[minRowIdx];
          const isNotched = isNotchedRectTemplate(getRotatedTemplate(tp, 0, tplCache));
          const approxInterlock = curEnd > margin + 1e-3 && isNotched ? Math.max(0, tp.normH * 0.45 - effGap) : 0;
          const addLen = curEnd === margin ? tp.normW : Math.max(20, tp.normW - approxInterlock + (approxInterlock > 0 ? 0 : effGap));
          if (curEnd + addLen <= sheetL - margin + SHEET_BOUND_EPS) {
            rowEnds[minRowIdx] = cleanCoord(curEnd + addLen);
            estTopPlaced++;
          }
        }
        estXTop = Math.max(...rowEnds);
      }

      const estPlaced = estVert + estTopPlaced;
      const estXEnd = Math.max(estXBot, estXTop);
      if (
        estPlaced > bestEstPlaced ||
        (estPlaced === bestEstPlaced &&
          (estXEnd < bestEstXEnd - 2 ||
            (Math.abs(estXEnd - bestEstXEnd) <= 2 && estVert > bestEstVert)))
      ) {
        bestEstPlaced = estPlaced;
        bestEstXEnd = estXEnd;
        bestEstVert = estVert;
        bestM = m;
      }
    }

    const moveToTopSet = new Set<number>(eligibleForTopIdxs.slice(0, bestM));
    const vertOrder = remRotatable.filter((_, idx) => !moveToTopSet.has(idx));
    const topFromRot = eligibleForTopIdxs.slice(0, bestM).map((idx) => remRotatable[idx]);

    // Bước 1: Xếp Dải Dưới liền mạch các cột thanh dọc 90° bám đáy Y = 0 từ X = 0 sang phải
    const placedVertSet = new Set<number>();
    let curColX = margin;
    let actualBandH = 0;
    for (let vi = 0; vi < vertOrder.length; vi++) {
      if (placedVertSet.has(vi)) continue;
      const rp = vertOrder[vi];
      const tpl90 = getRotatedTemplate(rp, 90, tplCache);
      if (curColX + tpl90.w > sheetL - margin + SHEET_BOUND_EPS) break;
      if (!canPlaceWithoutCollision(ws, tpl90, curColX, margin, margin, gap, coEdge, true)) {
        continue;
      }
      recordPlacement(ws, rp, tpl90, curColX, margin, laserMarkEnabled);
      placedVertSet.add(vi);
      let colTopY = cleanCoord(margin + tpl90.h);
      if (colTopY > actualBandH) actualBandH = colTopY;

      // Nếu còn thanh dọc ngắn cùng độ rộng cột đặt chồng vừa trên cùng cột X (trong phạm vi bandH) -> chồng gọn cột
      for (let vj = vi + 1; vj < vertOrder.length; vj++) {
        if (placedVertSet.has(vj)) continue;
        const rp2 = vertOrder[vj];
        if (Math.abs(rp2.normH - rp.normH) > 0.5) continue;
        const tpl2 = getRotatedTemplate(rp2, 270, tplCache);
        const candY = cleanCoord(colTopY + rectGap);
        if (candY + tpl2.h > bandH + SHEET_BOUND_EPS) continue;
        if (canPlaceWithoutCollision(ws, tpl2, curColX, candY, margin, gap, coEdge, true)) {
          recordPlacement(ws, rp2, tpl2, curColX, candY, laserMarkEnabled);
          placedVertSet.add(vj);
          colTopY = cleanCoord(candY + tpl2.h);
          if (colTopY > actualBandH) actualBandH = colTopY;
        }
      }

      curColX = cleanCoord(curColX + tpl90.w + rectGap);
    }

    const bottomEndX = curColX > margin ? cleanCoord(curColX - rectGap) : margin;
    const topStartY = actualBandH > 0 ? cleanCoord(actualBandH + rectGap) : margin;

    // Bước 2: Dải Trên — dồn toàn bộ thanh ngang (remHorizOnly + topFromRot) lên trên Dải Dưới, có lồng liên hoàn & lồng chéo khác mục
    const topQueue = [...remHorizOnly, ...topFromRot];
    const topPlacedRes = placeHorizontalQueueInRegion(
      ws,
      topQueue,
      margin,
      topStartY,
      sheetL - margin,
      sheetW - margin,
    );

    const unplacedTopQueue = topQueue.filter((_, idx) => !topPlacedRes.placedIndices.has(idx));

    // Nếu vẫn còn thanh ngang dài chưa vừa Dải Trên và bên phải khối cột dọc còn rộng (không chui dưới cột dọc!) -> đặt ở vùng phải X >= bottomEndX + rectGap
    const stillUnplacedHoriz: RawNestPart[] = [];
    if (unplacedTopQueue.length > 0 && bottomEndX + rectGap + 200 < sheetL - margin) {
      const rightStartX = bottomEndX > margin ? cleanCoord(bottomEndX + rectGap) : margin;
      const rightRes = placeHorizontalQueueInRegion(
        ws,
        unplacedTopQueue,
        rightStartX,
        margin,
        sheetL - margin,
        topStartY > margin ? cleanCoord(topStartY - rectGap) : sheetW - margin,
      );
      unplacedTopQueue.forEach((rp, idx) => {
        if (!rightRes.placedIndices.has(idx)) {
          stillUnplacedHoriz.push(rp);
        }
      });
    } else {
      stillUnplacedHoriz.push(...unplacedTopQueue);
    }

    const unplacedVert = vertOrder.filter((_, idx) => !placedVertSet.has(idx));
    remHorizOnly = stillUnplacedHoriz.filter((rp) => rp.normW > usableW + SHEET_BOUND_EPS);
    remRotatable = [
      ...unplacedVert,
      ...stillUnplacedHoriz.filter((rp) => rp.normW <= usableW + SHEET_BOUND_EPS),
    ].sort((a, b) => b.normW - a.normW || b.normH - a.normH);

    if (ws.placements.length === 0) break;
    resultSheets.push(ws);
  }

  return resultSheets;
}

/**
 * Tìm bước lồng dọc tối thiểu giữa 2 cặp mảnh đảo đầu giống nhau {(A1,B1)} và {(A2,B2)} bằng đa giác thật.
 */
function findMinPairVerticalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  pairH: number,
  gap: number,
): number {
  let lo = 0;
  let hi = cleanCoord(pairH + gap + 2);
  for (let iter = 0; iter < 10; iter++) {
    const mid = (lo + hi) / 2;
    const a2 = translatePts(ptsA, 0, mid);
    const bbA2 = translateBBox(bboxA, 0, mid);
    const b2 = translatePts(ptsB, 0, mid);
    const bbB2 = translateBBox(bboxB, 0, mid);
    const hit =
      polygonsIntersectOrCloserThan(ptsA, a2, gap, bboxA, bbA2) ||
      polygonsIntersectOrCloserThan(ptsA, b2, gap, bboxA, bbB2) ||
      polygonsIntersectOrCloserThan(ptsB, a2, gap, bboxB, bbA2) ||
      polygonsIntersectOrCloserThan(ptsB, b2, gap, bboxB, bbB2);
    if (hit) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return cleanCoord(hi + 0.2);
}

function packFixedOrientation(args: {
  thickness: number;
  sheetL: number;
  sheetW: number;
  margin: number;
  gap: number;
  rectGap: number;
  usableL: number;
  usableW: number;
  packDir: NestingPackDirectionType;
  fixedRot: 0 | 90 | '0-90';
  coEdge: boolean;
  laserMarkEnabled: boolean;
  rectParts: RawNestPart[];
  arcParts: RawNestPart[];
  accessoryParts: RawNestPart[];
  otherParts: RawNestPart[];
  tplCache: Map<string, RotatedTemplateCache>;
}): WorkingSheet[] {
  const {
    thickness,
    sheetL,
    sheetW,
    margin,
    gap,
    rectGap,
    usableL,
    usableW,
    packDir,
    fixedRot,
    coEdge,
    laserMarkEnabled,
    rectParts,
    arcParts,
    accessoryParts,
    otherParts,
    tplCache,
  } = args;

  const workingSheets: WorkingSheet[] = [];
  const newSheet = (): WorkingSheet => {
    const ws = createWorkingSheet(thickness, sheetL, sheetW, margin);
    workingSheets.push(ws);
    return ws;
  };

  const getCandidatesForPart = (
    rp: RawNestPart,
    preferRot: 0 | 90,
  ): RotatedTemplateCache[] => {
    const t0 = getRotatedTemplate(rp, 0, tplCache);
    const t90 = getRotatedTemplate(rp, 90, tplCache);
    const fits0 = t0.w <= usableL + SHEET_BOUND_EPS && t0.h <= usableW + SHEET_BOUND_EPS;
    const fits90 = t90.w <= usableL + SHEET_BOUND_EPS && t90.h <= usableW + SHEET_BOUND_EPS;

    if (fixedRot === 0) {
      if (fits0) return [t0];
      return fits90 && rp.part.nestingKind === 'accessory-rect' ? [t90] : [];
    }
    if (fixedRot === 90) {
      if (fits90) return [t90];
      return fits0 ? [t0] : [];
    }
    // '0-90'
    if (preferRot === 90) {
      return [
        ...(fits90 ? [t90] : []),
        ...(fits0 ? [t0] : []),
      ];
    }
    return [
      ...(fits0 ? [t0] : []),
      ...(fits90 ? [t90] : []),
    ];
  };

  if (packDir === 'bottom-to-top') {
    const placeInColumns = (
      rp: RawNestPart,
      isRectCol: boolean,
      colGap: number,
      preferRot: 0 | 90,
    ): void => {
      const cands = getCandidatesForPart(rp, preferRot);
      if (cands.length === 0) return;

      for (const ws of workingSheets) {
        const matches: Array<{ col: WorkingColumn; tpl: RotatedTemplateCache; yStart: number }> = [];
        for (const col of ws.columns) {
          if (isRectCol && !col.isRectCol) continue;
          const gY = col.isRectCol && isRectCol ? rectGap : colGap;
          const yStart = col.usedY > margin ? cleanCoord(col.usedY + gY) : margin;
          for (const tpl of cands) {
            if (
              tpl.w <= col.width + SHEET_BOUND_EPS &&
              yStart + tpl.h <= sheetW - margin + SHEET_BOUND_EPS &&
              canPlaceWithoutCollision(ws, tpl, col.x, yStart, margin, gap, coEdge, isRectCol)
            ) {
              matches.push({ col, tpl, yStart });
            }
          }
        }
        if (matches.length > 0) {
          matches.sort((a, b) => a.col.width - a.tpl.w - (b.col.width - b.tpl.w) || a.yStart - b.yStart);
          const best = matches[0];
          recordPlacement(ws, rp, best.tpl, best.col.x, best.yStart, laserMarkEnabled);
          best.col.usedY = cleanCoord(best.yStart + best.tpl.h);
          return;
        }

        const lastCol = ws.columns[ws.columns.length - 1];
        const gX = lastCol ? (lastCol.isRectCol && isRectCol ? rectGap : colGap) : 0;
        const nextX = lastCol ? cleanCoord(lastCol.x + lastCol.width + gX) : margin;
        for (const tpl of cands) {
          if (
            nextX + tpl.w <= sheetL - margin + SHEET_BOUND_EPS &&
            margin + tpl.h <= sheetW - margin + SHEET_BOUND_EPS &&
            canPlaceWithoutCollision(ws, tpl, nextX, margin, margin, gap, coEdge, isRectCol)
          ) {
            ws.columns.push({
              x: nextX,
              width: tpl.w,
              usedY: cleanCoord(margin + tpl.h),
              isRectCol,
            });
            recordPlacement(ws, rp, tpl, nextX, margin, laserMarkEnabled);
            return;
          }
        }
      }

      const ws = newSheet();
      const first = cands[0];
      ws.columns.push({
        x: margin,
        width: first.w,
        usedY: cleanCoord(margin + first.h),
        isRectCol,
      });
      recordPlacement(ws, rp, first, margin, margin, laserMarkEnabled);
    };

    const sortedRects = [...rectParts].sort((a, b) => b.normW - a.normW || b.normH - a.normH);
    for (const rp of sortedRects) {
      placeInColumns(rp, true, rectGap, fixedRot === 90 ? 90 : 0);
    }

    // Vành tròn chia mảnh
    if (arcParts.length > 0) {
      const arcAngle = fixedRot === 90 ? 90 : 0;
      const arcBuckets = new Map<string, RawNestPart[]>();
      for (const ap of arcParts) {
        const bKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}`;
        const list = arcBuckets.get(bKey) ?? [];
        list.push(ap);
        arcBuckets.set(bKey, list);
      }
      for (const bucket of arcBuckets.values()) {
        const sample = bucket[0];
        const tpl = getRotatedTemplate(sample, arcAngle, tplCache);
        const fits = tpl.w <= usableL + SHEET_BOUND_EPS && tpl.h <= usableW + SHEET_BOUND_EPS;
        const effTpl = fits ? tpl : getRotatedTemplate(sample, 0, tplCache);
        const pitchY =
          effTpl.angleDeg === 0
            ? computeArcStackPitchY(sample.normContours[0], gap)
            : findMinVerticalPitch(effTpl.outerPts, effTpl.outerBBox, effTpl.outerPts, effTpl.outerBBox, 0, gap);

        let idx = 0;
        while (idx < bucket.length) {
          let targetSheet: WorkingSheet | null = null;
          let colX = margin;
          for (const ws of workingSheets) {
            const lastCol = ws.columns[ws.columns.length - 1];
            const nextX = lastCol ? cleanCoord(lastCol.x + lastCol.width + gap) : margin;
            if (nextX + effTpl.w <= sheetL - margin + SHEET_BOUND_EPS && effTpl.h <= usableW + SHEET_BOUND_EPS) {
              targetSheet = ws;
              colX = nextX;
              break;
            }
          }
          if (!targetSheet) {
            targetSheet = newSheet();
            colX = margin;
          }

          let curY = margin;
          let topY = margin;
          let countInCol = 0;
          while (idx < bucket.length && curY + effTpl.h <= sheetW - margin + SHEET_BOUND_EPS) {
            const ap = bucket[idx++];
            recordPlacement(targetSheet, ap, effTpl, colX, curY, laserMarkEnabled);
            topY = Math.max(topY, cleanCoord(curY + effTpl.h));
            curY = cleanCoord(curY + pitchY);
            countInCol++;
          }
          if (countInCol > 0) {
            targetSheet.columns.push({
              x: colX,
              width: effTpl.w,
              usedY: topY,
              isRectCol: false,
            });
          } else {
            break;
          }
        }
      }
    }

    const sortedAcc = [...accessoryParts].sort((a, b) => b.normW - a.normW || b.normH - a.normH);
    for (const acc of sortedAcc) {
      const pref: 0 | 90 = fixedRot === 90 ? 90 : fixedRot === 0 ? 0 : acc.normH > acc.normW ? 90 : 0;
      placeInColumns(acc, false, gap, pref);
    }

    const sortedOther = [...otherParts].sort((a, b) => b.normW - a.normW || b.normH - a.normH);
    for (const op of sortedOther) {
      placeInColumns(op, false, gap, fixedRot === 90 ? 90 : 0);
    }

    return workingSheets;
  }

  // --- LEFT -> RIGHT ---
  const sortedRects = [...rectParts].sort((a, b) => b.normH - a.normH || b.normW - a.normW);
  for (const rp of sortedRects) {
    const prefRot: 0 | 90 = fixedRot === 90 ? 90 : 0;
    const cands = getCandidatesForPart(rp, prefRot);
    if (cands.length === 0) continue;

    let placed = false;
    for (const ws of workingSheets) {
      for (const tpl of cands) {
        const candidateShelves = ws.shelves
          .filter((s) => s.isRectShelf && tpl.h <= s.height + SHEET_BOUND_EPS)
          .sort((a, b) => a.height - b.height);
        for (const shelf of candidateShelves) {
          const xStart = shelf.usedX > margin ? shelf.usedX + rectGap : margin;
          if (xStart + tpl.w <= ws.rightRotCursorX + SHEET_BOUND_EPS) {
            recordPlacement(ws, rp, tpl, xStart, shelf.y, laserMarkEnabled);
            shelf.usedX = cleanCoord(xStart + tpl.w);
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
      if (placed) break;

      for (const tpl of cands) {
        const lastShelf = ws.shelves[ws.shelves.length - 1];
        const nextY = lastShelf
          ? cleanCoord(lastShelf.y + lastShelf.height + (lastShelf.isRectShelf ? rectGap : gap))
          : margin;
        if (
          nextY + tpl.h <= sheetW - margin + SHEET_BOUND_EPS &&
          margin + tpl.w <= ws.rightRotCursorX + SHEET_BOUND_EPS
        ) {
          ws.shelves.push({
            y: nextY,
            height: tpl.h,
            usedX: cleanCoord(margin + tpl.w),
            isRectShelf: true,
          });
          recordPlacement(ws, rp, tpl, margin, nextY, laserMarkEnabled);
          placed = true;
          break;
        }
      }
      if (placed) break;

      // Dải cột phải khi được phép 0-90
      if (fixedRot === '0-90') {
        const t90 = getRotatedTemplate(rp, 90, tplCache);
        if (t90.h <= usableW + SHEET_BOUND_EPS) {
          const maxShelfX = ws.shelves.reduce((mx, s) => Math.max(mx, s.usedX), margin);
          if (
            ws.rightRotColW > 0 &&
            t90.w <= ws.rightRotColW + SHEET_BOUND_EPS &&
            ws.rightRotCursorY + t90.h <= sheetW - margin + SHEET_BOUND_EPS
          ) {
            const rx = cleanCoord(ws.rightRotCursorX);
            const ry = cleanCoord(ws.rightRotCursorY);
            recordPlacement(ws, rp, t90, rx, ry, laserMarkEnabled);
            ws.rightRotCursorY = cleanCoord(ry + t90.h + rectGap);
            placed = true;
            break;
          } else {
            const newColX = cleanCoord(
              ws.rightRotColW > 0 ? ws.rightRotCursorX - rectGap - t90.w : sheetL - margin - t90.w,
            );
            if (newColX >= maxShelfX + rectGap - SHEET_BOUND_EPS && margin + t90.h <= sheetW - margin + SHEET_BOUND_EPS) {
              ws.rightRotCursorX = newColX;
              ws.rightRotColW = t90.w;
              recordPlacement(ws, rp, t90, newColX, margin, laserMarkEnabled);
              ws.rightRotCursorY = cleanCoord(margin + t90.h + rectGap);
              placed = true;
              break;
            }
          }
        }
      }
    }

    if (!placed) {
      const ws = newSheet();
      const first = cands[0];
      ws.shelves.push({
        y: margin,
        height: first.h,
        usedX: cleanCoord(margin + first.w),
        isRectShelf: true,
      });
      recordPlacement(ws, rp, first, margin, margin, laserMarkEnabled);
    }
  }

  // Arc Nesting Left -> Right
  if (arcParts.length > 0) {
    const arcBuckets = new Map<string, RawNestPart[]>();
    for (const ap of arcParts) {
      const bKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}`;
      const list = arcBuckets.get(bKey) ?? [];
      list.push(ap);
      arcBuckets.set(bKey, list);
    }

    for (const bucket of arcBuckets.values()) {
      const sample = bucket[0];
      const tpl90 = getRotatedTemplate(sample, 90, tplCache);
      const tpl0 = getRotatedTemplate(sample, 0, tplCache);
      const use90 = fixedRot === 90 && tpl90.w <= usableL + SHEET_BOUND_EPS && tpl90.h <= usableW + SHEET_BOUND_EPS;
      const effTpl = use90 ? tpl90 : tpl0;
      const dyPitch = use90
        ? findMinVerticalPitch(effTpl.outerPts, effTpl.outerBBox, effTpl.outerPts, effTpl.outerBBox, 0, gap)
        : computeArcStackPitchY(sample.normContours[0], gap);

      let idx = 0;
      while (idx < bucket.length) {
        let targetSheet: WorkingSheet | null = null;
        let colX = margin;
        let colStartY = margin;
        let maxColH = usableW;

        for (const ws of workingSheets) {
          const lastShelf = ws.shelves[ws.shelves.length - 1];
          const freeY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
          const remainH = sheetW - margin - freeY;
          if (remainH >= effTpl.h - SHEET_BOUND_EPS && margin + effTpl.w <= ws.rightRotCursorX + SHEET_BOUND_EPS) {
            targetSheet = ws;
            colX = margin;
            colStartY = freeY;
            maxColH = remainH;
            break;
          }
        }

        if (!targetSheet) {
          targetSheet = newSheet();
          colX = margin;
          colStartY = margin;
          maxColH = usableW;
        }

        let bandMaxTopY = colStartY;
        let bandMaxRightX = colX;
        while (idx < bucket.length && colX + effTpl.w <= targetSheet.rightRotCursorX + SHEET_BOUND_EPS) {
          let curY = colStartY;
          let countInCol = 0;
          while (idx < bucket.length && curY + effTpl.h <= colStartY + maxColH + SHEET_BOUND_EPS) {
            const ap = bucket[idx++];
            recordPlacement(targetSheet, ap, effTpl, colX, curY, laserMarkEnabled);
            bandMaxTopY = Math.max(bandMaxTopY, curY + effTpl.h);
            curY = cleanCoord(curY + dyPitch);
            countInCol++;
          }
          if (countInCol === 0) break;
          bandMaxRightX = Math.max(bandMaxRightX, colX + effTpl.w);
          colX = cleanCoord(colX + effTpl.w + gap);
        }

        if (bandMaxTopY > colStartY) {
          targetSheet.shelves.push({
            y: colStartY,
            height: cleanCoord(bandMaxTopY - colStartY),
            usedX: bandMaxRightX,
            isRectShelf: false,
          });
        } else {
          break;
        }
      }
    }
  }

  // Tai Treo
  if (accessoryParts.length > 0) {
    const sortedAcc = [...accessoryParts].sort((a, b) => b.normW - a.normW || b.normH - a.normH);
    for (const acc of sortedAcc) {
      const prefRot: 0 | 90 =
        fixedRot === 90
          ? 90
          : fixedRot === 0
            ? acc.normH > acc.normW && acc.normW <= usableW && acc.normH <= usableL
              ? 90
              : 0
            : acc.normH > acc.normW
              ? 90
              : 0;
      const tplPref = getRotatedTemplate(acc, prefRot, tplCache);
      const tplAlt = getRotatedTemplate(acc, prefRot === 90 ? 0 : 90, tplCache);
      const effTpl =
        tplPref.w <= usableL + SHEET_BOUND_EPS && tplPref.h <= usableW + SHEET_BOUND_EPS
          ? tplPref
          : tplAlt;

      let placed = false;
      for (const ws of workingSheets) {
        const candShelves = ws.shelves
          .filter((s) => effTpl.h <= s.height + SHEET_BOUND_EPS)
          .sort((a, b) => a.height - b.height);
        for (const shelf of candShelves) {
          const xStart = shelf.usedX > margin ? shelf.usedX + gap : margin;
          if (
            xStart + effTpl.w <= ws.rightRotCursorX + SHEET_BOUND_EPS &&
            canPlaceWithoutCollision(ws, effTpl, xStart, shelf.y, margin, gap, coEdge, false)
          ) {
            recordPlacement(ws, acc, effTpl, xStart, shelf.y, laserMarkEnabled);
            shelf.usedX = cleanCoord(xStart + effTpl.w);
            placed = true;
            break;
          }
        }
        if (placed) break;

        const lastShelf = ws.shelves[ws.shelves.length - 1];
        const nextY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
        if (
          nextY + effTpl.h <= sheetW - margin + SHEET_BOUND_EPS &&
          margin + effTpl.w <= ws.rightRotCursorX + SHEET_BOUND_EPS &&
          canPlaceWithoutCollision(ws, effTpl, margin, nextY, margin, gap, coEdge, false)
        ) {
          ws.shelves.push({
            y: nextY,
            height: effTpl.h,
            usedX: cleanCoord(margin + effTpl.w),
            isRectShelf: false,
          });
          recordPlacement(ws, acc, effTpl, margin, nextY, laserMarkEnabled);
          placed = true;
          break;
        }
      }

      if (!placed) {
        const ws = newSheet();
        ws.shelves.push({
          y: margin,
          height: effTpl.h,
          usedX: cleanCoord(margin + effTpl.w),
          isRectShelf: false,
        });
        recordPlacement(ws, acc, effTpl, margin, margin, laserMarkEnabled);
      }
    }
  }

  // Phần còn lại
  const sortedOther = [...otherParts].sort((a, b) => b.normH - a.normH || b.normW - a.normW);
  for (const op of sortedOther) {
    const effTpl = getRotatedTemplate(op, fixedRot === 90 ? 90 : 0, tplCache);
    const effFallback =
      effTpl.w <= usableL + SHEET_BOUND_EPS && effTpl.h <= usableW + SHEET_BOUND_EPS
        ? effTpl
        : getRotatedTemplate(op, 0, tplCache);
    let placed = false;

    for (const ws of workingSheets) {
      for (const shelf of ws.shelves) {
        if (effFallback.h <= shelf.height + SHEET_BOUND_EPS) {
          const xStart = shelf.usedX > margin ? shelf.usedX + gap : margin;
          if (
            xStart + effFallback.w <= ws.rightRotCursorX + SHEET_BOUND_EPS &&
            canPlaceWithoutCollision(ws, effFallback, xStart, shelf.y, margin, gap, coEdge, false)
          ) {
            recordPlacement(ws, op, effFallback, xStart, shelf.y, laserMarkEnabled);
            shelf.usedX = cleanCoord(xStart + effFallback.w);
            placed = true;
            break;
          }
        }
      }
      if (placed) break;

      const lastShelf = ws.shelves[ws.shelves.length - 1];
      const nextY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
      if (
        nextY + effFallback.h <= sheetW - margin + SHEET_BOUND_EPS &&
        margin + effFallback.w <= ws.rightRotCursorX + SHEET_BOUND_EPS &&
        canPlaceWithoutCollision(ws, effFallback, margin, nextY, margin, gap, coEdge, false)
      ) {
        ws.shelves.push({
          y: nextY,
          height: effFallback.h,
          usedX: cleanCoord(margin + effFallback.w),
          isRectShelf: false,
        });
        recordPlacement(ws, op, effFallback, margin, nextY, laserMarkEnabled);
        placed = true;
        break;
      }
    }

    if (!placed) {
      const ws = newSheet();
      ws.shelves.push({
        y: margin,
        height: effFallback.h,
        usedX: cleanCoord(margin + effFallback.w),
        isRectShelf: false,
      });
      recordPlacement(ws, op, effFallback, margin, margin, laserMarkEnabled);
    }
  }

  return workingSheets;
}

type NestingPackDirectionType = 'left-to-right' | 'bottom-to-top';

interface SmartSheetState {
  ws: WorkingSheet;
  freeRects: FreeRect[];
}

function packMaxRectsOrtho(args: {
  thickness: number;
  sheetL: number;
  sheetW: number;
  margin: number;
  gap: number;
  rectGap: number;
  coEdge: boolean;
  laserMarkEnabled: boolean;
  parts: RawNestPart[];
  allowedAngles: number[];
  sortMode: 'area' | 'maxside' | 'height';
  heuristic?: 'bssf' | 'bottom-left';
  tplCache: Map<string, RotatedTemplateCache>;
}): WorkingSheet[] {
  const {
    thickness,
    sheetL,
    sheetW,
    margin,
    gap,
    rectGap,
    coEdge,
    laserMarkEnabled,
    parts,
    allowedAngles,
    sortMode,
    heuristic = 'bssf',
    tplCache,
  } = args;

  const usableL = sheetL - 2 * margin;
  const usableW = sheetW - 2 * margin;
  const sorted = [...parts].sort((a, b) => {
    if (sortMode === 'area') return b.normW * b.normH - a.normW * a.normH || b.normW - a.normW;
    if (sortMode === 'height') return Math.max(b.normW, b.normH) - Math.max(a.normW, a.normH) || b.normH - a.normH;
    return Math.max(b.normW, b.normH) - Math.max(a.normW, a.normH) || b.areaMm2 - a.areaMm2;
  });

  const sheets: SmartSheetState[] = [];
  const openNewSheet = (): SmartSheetState => {
    const st: SmartSheetState = {
      ws: createWorkingSheet(thickness, sheetL, sheetW, margin),
      freeRects: [{ x: margin, y: margin, w: usableL, h: usableW }],
    };
    sheets.push(st);
    return st;
  };

  for (const part of sorted) {
    const isRectBar = part.part.nestingKind === 'rect-bar';
    const isAcc = part.part.nestingKind === 'accessory-rect';
    const effGap = isRectBar ? rectGap : gap;
    const baseAngles = allowedAngles.length > 0 ? allowedAngles : [0, 90];
    const hasFitInBase = baseAngles.some((a) => {
      const t = getRotatedTemplate(part, a, tplCache);
      return t.w <= usableL + SHEET_BOUND_EPS && t.h <= usableW + SHEET_BOUND_EPS;
    });
    const angles = hasFitInBase ? baseAngles : isAcc ? [90, 0] : baseAngles;

    let bestChoice: {
      sheetIdx: number;
      tpl: RotatedTemplateCache;
      x: number;
      y: number;
      score1: number;
      score2: number;
      score3: number;
    } | null = null;

    for (let si = 0; si < sheets.length; si++) {
      const st = sheets[si];
      for (const ang of angles) {
        const tpl = getRotatedTemplate(part, ang, tplCache);
        if (tpl.w > usableL + SHEET_BOUND_EPS || tpl.h > usableW + SHEET_BOUND_EPS) continue;

        for (const fr of st.freeRects) {
          if (tpl.w <= fr.w + SHEET_BOUND_EPS && tpl.h <= fr.h + SHEET_BOUND_EPS) {
            const x = cleanCoord(fr.x);
            const y = cleanCoord(fr.y);
            const score1 =
              heuristic === 'bottom-left'
                ? cleanCoord(x + tpl.w)
                : Math.min(fr.h - tpl.h, fr.w - tpl.w);
            const score2 =
              heuristic === 'bottom-left'
                ? x
                : Math.max(fr.h - tpl.h, fr.w - tpl.w);
            const score3 = y;
            if (
              bestChoice &&
              (si > bestChoice.sheetIdx ||
                (si === bestChoice.sheetIdx &&
                  (score1 > bestChoice.score1 + 1e-3 ||
                    (Math.abs(score1 - bestChoice.score1) <= 1e-3 &&
                      (score2 > bestChoice.score2 + 1e-3 ||
                        (Math.abs(score2 - bestChoice.score2) <= 1e-3 &&
                          score3 >= bestChoice.score3 - 1e-3))))))
            ) {
              continue;
            }
            if (
              canPlaceWithoutCollision(
                st.ws,
                tpl,
                x,
                y,
                margin,
                gap,
                coEdge,
                isRectBar,
              )
            ) {
              bestChoice = { sheetIdx: si, tpl, x, y, score1, score2, score3 };
            }
          }
        }
      }

      // Thử nhét các phôi nhỏ / Tai Treo vào khoảng rỗng tâm Vành tròn nguyên trên tấm đang mở
      if (!bestChoice && st.ws.occupied.some((o) => o.innerHolePts !== null)) {
        for (const occ of st.ws.occupied) {
          if (!occ.innerHolePts) continue;
          const hb = computePolygonPointsBBox(occ.innerHolePts);
          const cx = (hb.minX + hb.maxX) / 2;
          const cy = (hb.minY + hb.maxY) / 2;
          for (const ang of [0, 90, 45]) {
            const tpl = getRotatedTemplate(part, ang, tplCache);
            const px = cleanCoord(cx - tpl.w / 2);
            const py = cleanCoord(cy - tpl.h / 2);
            if (canPlaceWithoutCollision(st.ws, tpl, px, py, margin, gap, coEdge, isRectBar)) {
              bestChoice = { sheetIdx: si, tpl, x: px, y: py, score1: 0, score2: 0, score3: 0 };
              break;
            }
          }
          if (bestChoice) break;
        }
      }
      if (bestChoice) break;
    }

    if (!bestChoice) {
      const st = openNewSheet();
      let pickTpl = getRotatedTemplate(part, 0, tplCache);
      for (const ang of angles) {
        const t = getRotatedTemplate(part, ang, tplCache);
        if (t.w <= usableL + SHEET_BOUND_EPS && t.h <= usableW + SHEET_BOUND_EPS) {
          pickTpl = t;
          break;
        }
      }
      recordPlacement(st.ws, part, pickTpl, margin, margin, laserMarkEnabled);
      st.freeRects = subtractFreeRects(st.freeRects, {
        x: margin,
        y: margin,
        w: pickTpl.w + effGap,
        h: pickTpl.h + effGap,
      });
    } else {
      const st = sheets[bestChoice.sheetIdx];
      recordPlacement(st.ws, part, bestChoice.tpl, bestChoice.x, bestChoice.y, laserMarkEnabled);
      st.freeRects = subtractFreeRects(st.freeRects, {
        x: bestChoice.x,
        y: bestChoice.y,
        w: bestChoice.tpl.w + effGap,
        h: bestChoice.tpl.h + effGap,
      });
    }
  }

  return sheets.map((s) => s.ws);
}

/**
 * Chiến lược Trải tấm Thông minh Lát 2 (đa giác thật):
 * 1) Thanh chữ nhật: xoay 0°/90° độc lập + ghép cặp đảo đầu 0°+180° / 90°+270° (nối đầu-đuôi & áp lưng) cho thanh vát 45° / chữ T.
 * 2) Vành V tròn chia mảnh: đủ 12 góc 0°..165° (bước 15°) + so sánh lồng cùng chiều với ghép cặp đảo đầu 180° bằng đa giác thật.
 * 3) Tai Treo: lấp khe trống đa giác thật (lòng Vành tròn, bụng lõm cung tròn, góc vát 45°) + ghép cặp đảo đầu 180° + đủ góc 0°..165°.
 */
interface SmartPlanCache {
  arcPlans: Map<string, unknown>;
  accPairs: Map<string, unknown>;
}

function packSmartMultiAngleStrategy(args: {
  thickness: number;
  sheetL: number;
  sheetW: number;
  margin: number;
  gap: number;
  rectGap: number;
  usableL: number;
  usableW: number;
  coEdge: boolean;
  laserMarkEnabled: boolean;
  rectParts: RawNestPart[];
  arcParts: RawNestPart[];
  accessoryParts: RawNestPart[];
  otherParts: RawNestPart[];
  rectPreferRot: 0 | 90;
  tplCache: Map<string, RotatedTemplateCache>;
  smartCache?: SmartPlanCache;
}): WorkingSheet[] {
  const {
    thickness,
    sheetL,
    sheetW,
    margin,
    gap,
    rectGap,
    usableL,
    usableW,
    coEdge,
    laserMarkEnabled,
    rectParts,
    arcParts,
    accessoryParts,
    otherParts,
    rectPreferRot,
    tplCache,
    smartCache = { arcPlans: new Map(), accPairs: new Map() },
  } = args;

  const sheets: SmartSheetState[] = [];
  const openNewSheet = (): SmartSheetState => {
    const st: SmartSheetState = {
      ws: createWorkingSheet(thickness, sheetL, sheetW, margin),
      freeRects: [{ x: margin, y: margin, w: usableL, h: usableW }],
    };
    sheets.push(st);
    return st;
  };

  const reserveRectOnSheet = (st: SmartSheetState, rx: number, ry: number, rw: number, rh: number) => {
    st.freeRects = subtractFreeRects(st.freeRects, { x: rx, y: ry, w: rw, h: rh });
  };

  /** Chọn FreeRect theo Bottom-Left (ưu tiên x + w nhỏ nhất để gom X_max, sau đó x, rồi y) */
  const findBestBottomLeftRect = (
    st: SmartSheetState,
    needW: number,
    needH: number,
    canPlaceFn: (bx: number, by: number) => boolean,
  ): { x: number; y: number } | null => {
    let best: { x: number; y: number; rightX: number } | null = null;
    for (const fr of st.freeRects) {
      if (needW > fr.w + SHEET_BOUND_EPS || needH > fr.h + SHEET_BOUND_EPS) continue;
      const bx = cleanCoord(fr.x);
      const by = cleanCoord(fr.y);
      const rightX = cleanCoord(bx + needW);
      if (
        best &&
        (rightX > best.rightX + 1e-3 ||
          (Math.abs(rightX - best.rightX) <= 1e-3 &&
            (bx > best.x + 1e-3 || (Math.abs(bx - best.x) <= 1e-3 && by >= best.y - 1e-3))))
      ) {
        continue;
      }
      if (canPlaceFn(bx, by)) {
        best = { x: bx, y: by, rightX };
      }
    }
    return best ? { x: best.x, y: best.y } : null;
  };

  // 1. Thanh chữ nhật có ngàm khuyết / vát 45°: ghép chuỗi liên hoàn luân phiên 0°→180°→0°→180°...
  // (hoặc 90°→270°→90°→270°...) dọc cả hàng/cột để loại bỏ hoàn toàn khoảng hở chữ Z giữa các cặp.
  // Gom nhóm theo chữ ký biên ngoài hình học (không phân biệt part.id / mục LSX) để Cạnh lọt #1 & #2
  // và các thanh cùng biên dạng tự động nối thành 1 chuỗi liên hoàn duy nhất.
  const usedRectIdx = new Set<number>();
  const rectBuckets = new Map<string, number[]>();
  rectParts.forEach((rp, idx) => {
    const outerVerts = rp.normContours[0]?.vertices ?? [];
    const geomSig = outerVerts
      .map((v) => `${Math.round(v.x * 10)},${Math.round(v.y * 10)},${Math.round((v.bulge ?? 0) * 1000)}`)
      .join(';');
    const key = `${rp.normW.toFixed(1)}x${rp.normH.toFixed(1)}|${geomSig}`;
    const list = rectBuckets.get(key) ?? [];
    list.push(idx);
    rectBuckets.set(key, list);
  });

  // Ưu tiên xếp nhóm thanh dài trước để hàng chuỗi ổn định và dồn chặt Dưới-Trái
  const sortedRectBuckets = Array.from(rectBuckets.values()).sort((a, b) => {
    const pA = rectParts[a[0]];
    const pB = rectParts[b[0]];
    return Math.max(pB.normW, pB.normH) - Math.max(pA.normW, pA.normH);
  });

  const effRectPairGap = coEdge ? 0 : gap;
  for (const idxs of sortedRectBuckets) {
    if (idxs.length < 2) continue;
    const sample = rectParts[idxs[0]];
    const angA = rectPreferRot;
    const angB = (angA + 180) % 360;
    const tplA = getRotatedTemplate(sample, angA, tplCache);
    const tplB = getRotatedTemplate(sample, angB, tplCache);

    // Nhận diện thanh có vát 45° hoặc ngàm chữ T bằng độ khuyết tuyệt đối >= 200 mm² (không phụ thuộc chiều dài L)
    if (tplA.polyAreaMm2 >= tplA.w * tplA.h - 200) continue;

    interface RectChainPlan {
      axis: 'x' | 'y';
      dxA: number;
      dyA: number;
      dxB: number;
      dyB: number;
      stepAB: number;
      stepBA: number;
      crossSize: number;
      effAreaPerBar: number;
    }

    const computeChainItemPos = (plan: RectChainPlan, i: number): { rx: number; ry: number } => {
      const pairIdx = Math.floor(i / 2);
      const period = plan.stepAB + plan.stepBA;
      const along = i % 2 === 0 ? pairIdx * period : pairIdx * period + plan.stepAB;
      if (plan.axis === 'x') {
        return {
          rx: cleanCoord(along),
          ry: i % 2 === 0 ? plan.dyA : plan.dyB,
        };
      }
      return {
        rx: i % 2 === 0 ? plan.dxA : plan.dxB,
        ry: cleanCoord(along),
      };
    };

    const computeChainSpan = (plan: RectChainPlan, count: number): number => {
      let maxEnd = 0;
      const start = Math.max(0, count - 2);
      for (let i = start; i < count; i++) {
        const pos = computeChainItemPos(plan, i);
        const tpl = i % 2 === 0 ? tplA : tplB;
        const end = plan.axis === 'x' ? pos.rx + tpl.w : pos.ry + tpl.h;
        if (end > maxEnd) maxEnd = end;
      }
      return cleanCoord(maxEnd);
    };

    let bestChain: RectChainPlan | null = null;
    const baseRectArea = (tplA.w + effRectPairGap) * (tplA.h + effRectPairGap);
    const crossOffsets: Array<[number, number]> =
      effRectPairGap > 0
        ? [
            [0, 0],
            [0, cleanCoord(effRectPairGap + 0.05)],
            [cleanCoord(effRectPairGap + 0.05), 0],
          ]
        : [[0, 0]];

    // 1a. Chuỗi ngang dọc trục X: A(0°) → B(180°) → A(0°) → B(180°) → ...
    for (const [dyA, dyB] of crossOffsets) {
      const chainH = cleanCoord(Math.max(dyA + tplA.h, dyB + tplB.h));
      if (chainH > usableW + SHEET_BOUND_EPS) continue;

      const ptsA = dyA === 0 ? tplA.outerPts : translatePts(tplA.outerPts, 0, dyA);
      const bbA = dyA === 0 ? tplA.outerBBox : translateBBox(tplA.outerBBox, 0, dyA);
      const ptsB = dyB === 0 ? tplB.outerPts : translatePts(tplB.outerPts, 0, dyB);
      const bbB = dyB === 0 ? tplB.outerBBox : translateBBox(tplB.outerBBox, 0, dyB);

      const stepAB = findExactHorizontalPitch(ptsA, bbA, ptsB, bbB, effRectPairGap);
      let stepBA = findExactHorizontalPitch(ptsB, bbB, ptsA, bbA, effRectPairGap);

      // Đảm bảo thanh A0 không va chạm A2 và B1 không va chạm B3 (đối với ngàm siêu sâu > 50% L)
      let period = cleanCoord(stepAB + stepBA);
      if (
        polygonsIntersectOrCloserThan(
          ptsA,
          translatePts(ptsA, period, 0),
          effRectPairGap,
          bbA,
          translateBBox(bbA, period, 0),
        )
      ) {
        const minAA = findExactHorizontalPitch(ptsA, bbA, ptsA, bbA, effRectPairGap);
        stepBA = Math.max(stepBA, cleanCoord(minAA - stepAB));
        period = cleanCoord(stepAB + stepBA);
      }
      if (
        polygonsIntersectOrCloserThan(
          ptsB,
          translatePts(ptsB, period, 0),
          effRectPairGap,
          bbB,
          translateBBox(bbB, period, 0),
        )
      ) {
        const minBB = findExactHorizontalPitch(ptsB, bbB, ptsB, bbB, effRectPairGap);
        stepBA = Math.max(stepBA, cleanCoord(minBB - stepAB));
        period = cleanCoord(stepAB + stepBA);
      }

      const cand: RectChainPlan = {
        axis: 'x',
        dxA: 0,
        dyA,
        dxB: 0,
        dyB,
        stepAB,
        stepBA,
        crossSize: chainH,
        effAreaPerBar: (period * 0.5) * chainH,
      };
      const twoW = computeChainSpan(cand, 2);
      if (
        twoW <= usableL + SHEET_BOUND_EPS &&
        (twoW < tplA.w * 2 + effRectPairGap - 3 || period * 0.5 < tplA.w + effRectPairGap - 2) &&
        cand.effAreaPerBar < baseRectArea - 10 &&
        (!bestChain || cand.effAreaPerBar < bestChain.effAreaPerBar - 1)
      ) {
        bestChain = cand;
      }
    }

    // 1b. Chuỗi dọc theo trục Y: A(90°) → B(270°) → A(90°) → B(270°) → ... (hoặc áp lưng dọc)
    for (const [dxA, dxB] of crossOffsets) {
      const chainW = cleanCoord(Math.max(dxA + tplA.w, dxB + tplB.w));
      if (chainW > usableL + SHEET_BOUND_EPS) continue;

      const ptsA = dxA === 0 ? tplA.outerPts : translatePts(tplA.outerPts, dxA, 0);
      const bbA = dxA === 0 ? tplA.outerBBox : translateBBox(tplA.outerBBox, dxA, 0);
      const ptsB = dxB === 0 ? tplB.outerPts : translatePts(tplB.outerPts, dxB, 0);
      const bbB = dxB === 0 ? tplB.outerBBox : translateBBox(tplB.outerBBox, dxB, 0);

      const stepAB = findExactVerticalPitch(ptsA, bbA, ptsB, bbB, effRectPairGap);
      let stepBA = findExactVerticalPitch(ptsB, bbB, ptsA, bbA, effRectPairGap);

      let period = cleanCoord(stepAB + stepBA);
      if (
        polygonsIntersectOrCloserThan(
          ptsA,
          translatePts(ptsA, 0, period),
          effRectPairGap,
          bbA,
          translateBBox(bbA, 0, period),
        )
      ) {
        const minAA = findExactVerticalPitch(ptsA, bbA, ptsA, bbA, effRectPairGap);
        stepBA = Math.max(stepBA, cleanCoord(minAA - stepAB));
        period = cleanCoord(stepAB + stepBA);
      }
      if (
        polygonsIntersectOrCloserThan(
          ptsB,
          translatePts(ptsB, 0, period),
          effRectPairGap,
          bbB,
          translateBBox(bbB, 0, period),
        )
      ) {
        const minBB = findExactVerticalPitch(ptsB, bbB, ptsB, bbB, effRectPairGap);
        stepBA = Math.max(stepBA, cleanCoord(minBB - stepAB));
        period = cleanCoord(stepAB + stepBA);
      }

      const cand: RectChainPlan = {
        axis: 'y',
        dxA,
        dyA: 0,
        dxB,
        dyB: 0,
        stepAB,
        stepBA,
        crossSize: chainW,
        effAreaPerBar: chainW * (period * 0.5),
      };
      const twoH = computeChainSpan(cand, 2);
      if (
        twoH <= usableW + SHEET_BOUND_EPS &&
        (twoH < tplA.h * 2 + effRectPairGap - 3 || period * 0.5 < tplA.h + effRectPairGap - 2) &&
        cand.effAreaPerBar < baseRectArea - 10 &&
        (!bestChain || cand.effAreaPerBar < bestChain.effAreaPerBar - 1)
      ) {
        bestChain = cand;
      }
    }

    if (bestChain) {
      const plan = bestChain;
      const period = Math.max(1e-3, plan.stepAB + plan.stepBA);
      const minTwoSpan = computeChainSpan(plan, 2);

      const calcMaxKFit = (availAlong: number, remCount: number): number => {
        if (remCount < 2 || availAlong < minTwoSpan - SHEET_BOUND_EPS) return 0;
        const barAlong = plan.axis === 'x' ? Math.max(tplA.w, tplB.w) : Math.max(tplA.h, tplB.h);
        let k = Math.min(remCount, Math.max(2, Math.floor(((availAlong - barAlong) / period) * 2) + 2));
        while (k < remCount && computeChainSpan(plan, k + 1) <= availAlong + SHEET_BOUND_EPS) {
          k++;
        }
        while (k >= 2 && computeChainSpan(plan, k) > availAlong + SHEET_BOUND_EPS) {
          k--;
        }
        return k >= 2 ? k : 0;
      };

      const canPlaceChainAt = (
        ws: WorkingSheet,
        bx: number,
        by: number,
        k: number,
      ): boolean => {
        for (let i = 0; i < k; i++) {
          const pos = computeChainItemPos(plan, i);
          const tpl = i % 2 === 0 ? tplA : tplB;
          if (
            !canPlaceWithoutCollision(
              ws,
              tpl,
              cleanCoord(bx + pos.rx),
              cleanCoord(by + pos.ry),
              margin,
              gap,
              coEdge,
              true,
            )
          ) {
            return false;
          }
        }
        return true;
      };

      const placeChainOnSheet = (
        st: SmartSheetState,
        bx: number,
        by: number,
        k: number,
        startCursor: number,
      ): void => {
        const span = computeChainSpan(plan, k);
        const placedW = plan.axis === 'x' ? span : plan.crossSize;
        const placedH = plan.axis === 'x' ? plan.crossSize : span;
        for (let i = 0; i < k; i++) {
          const pos = computeChainItemPos(plan, i);
          const partIdx = idxs[startCursor + i];
          const part = rectParts[partIdx];
          const partAng = i % 2 === 0 ? angA : angB;
          const partTpl = getRotatedTemplate(part, partAng, tplCache);
          recordPlacement(
            st.ws,
            part,
            partTpl,
            cleanCoord(bx + pos.rx),
            cleanCoord(by + pos.ry),
            laserMarkEnabled,
          );
          usedRectIdx.add(partIdx);
        }
        reserveRectOnSheet(
          st,
          bx,
          by,
          cleanCoord(placedW + rectGap),
          cleanCoord(placedH + rectGap),
        );
      };

      // Cân bằng chiều dài chuỗi giữa các hàng trên tấm để vừa tối đa bước lồng (k-1) vừa rút gọn X_end
      const maxStripsPerSheet =
        plan.axis === 'x'
          ? Math.max(1, Math.floor((usableW + rectGap + SHEET_BOUND_EPS) / (plan.crossSize + rectGap)))
          : Math.max(1, Math.floor((usableL + rectGap + SHEET_BOUND_EPS) / (plan.crossSize + rectGap)));
      const fullAlong = plan.axis === 'x' ? usableL : usableW;
      const maxBarsPerStrip = calcMaxKFit(fullAlong, idxs.length);
      const balancedTargetPerStrip =
        plan.axis === 'x' &&
        maxBarsPerStrip >= 2 &&
        idxs.length <= maxStripsPerSheet * maxBarsPerStrip
          ? Math.min(maxBarsPerStrip, Math.max(2, Math.ceil(idxs.length / maxStripsPerSheet)))
          : maxBarsPerStrip;

      let cursor = 0;
      while (cursor + 1 < idxs.length) {
        const remCount = idxs.length - cursor;
        const capForStrip = Math.min(remCount, balancedTargetPerStrip);
        let placed = false;

        for (const st of sheets) {
          let bestSpot: {
            x: number;
            y: number;
            k: number;
            placedW: number;
            placedH: number;
            rightX: number;
          } | null = null;

          for (const fr of st.freeRects) {
            const availCross = plan.axis === 'x' ? fr.h : fr.w;
            const availAlong = plan.axis === 'x' ? fr.w : fr.h;
            if (availCross < plan.crossSize - SHEET_BOUND_EPS) continue;
            const kFit = calcMaxKFit(availAlong, capForStrip);
            if (kFit < 2) continue;

            const span = computeChainSpan(plan, kFit);
            const placedW = plan.axis === 'x' ? span : plan.crossSize;
            const placedH = plan.axis === 'x' ? plan.crossSize : span;
            const bx = cleanCoord(fr.x);
            const by = cleanCoord(fr.y);
            const rightX = cleanCoord(bx + placedW);

            // Ưu tiên chuỗi dài nhất (tối đa hóa số bước lồng (k - 1)), sau đó dồn Dưới-Trái
            const isBetter =
              !bestSpot ||
              kFit > bestSpot.k ||
              (kFit === bestSpot.k &&
                (rightX < bestSpot.rightX - 1e-3 ||
                  (Math.abs(rightX - bestSpot.rightX) <= 1e-3 &&
                    (bx < bestSpot.x - 1e-3 ||
                      (Math.abs(bx - bestSpot.x) <= 1e-3 && by < bestSpot.y - 1e-3)))));
            if (!isBetter) continue;

            if (canPlaceChainAt(st.ws, bx, by, kFit)) {
              bestSpot = { x: bx, y: by, k: kFit, placedW, placedH, rightX };
            }
          }

          if (bestSpot) {
            placeChainOnSheet(st, bestSpot.x, bestSpot.y, bestSpot.k, cursor);
            cursor += bestSpot.k;
            placed = true;
            break;
          }
        }

        if (!placed) {
          const st = openNewSheet();
          const kFit = calcMaxKFit(fullAlong, capForStrip);
          if (kFit < 2) break;
          placeChainOnSheet(st, margin, margin, kFit, cursor);
          cursor += kFit;
        }
      }
    }
  }

  // Đặt nốt các thanh Bích V/U còn lại bằng 0°/90° (+ thử 180° trượt lồng chéo vào ngàm thanh bên trái cùng hàng Y)
  const remainingRects = rectParts
    .filter((_, idx) => !usedRectIdx.has(idx))
    .sort((a, b) => Math.max(b.normW, b.normH) - Math.max(a.normW, a.normH));

  for (const rp of remainingRects) {
    const tPref = getRotatedTemplate(rp, rectPreferRot, tplCache);
    const tAlt = getRotatedTemplate(rp, rectPreferRot === 90 ? 0 : 90, tplCache);
    const baseCands = [tPref, tAlt];
    if (isNotchedRectTemplate(tPref)) {
      const tFlip0 = getRotatedTemplate(rp, 180, tplCache);
      if (!baseCands.some((c) => c.angleDeg === 180)) baseCands.push(tFlip0);
    }
    const candidates = baseCands.filter(
      (t) => t.w <= usableL + SHEET_BOUND_EPS && t.h <= usableW + SHEET_BOUND_EPS,
    );
    if (candidates.length === 0) continue;

    let placed = false;
    for (const st of sheets) {
      let best: { tpl: RotatedTemplateCache; x: number; y: number; rightX: number } | null = null;
      for (const tpl of candidates) {
        const isHorizNotched = (tpl.angleDeg === 0 || tpl.angleDeg === 180) && isNotchedRectTemplate(tpl);
        const maxPossibleSlide = isHorizNotched ? Math.min(tpl.w * 0.4, tpl.h * 1.5) : 0;
        for (const fr of st.freeRects) {
          if (tpl.h > fr.h + SHEET_BOUND_EPS) continue;
          const by = cleanCoord(fr.y);
          const rawX = cleanCoord(fr.x);
          // Cắt tỉa nhánh sớm: nếu ngay cả khi trượt tối đa vào ngàm vẫn không vượt qua best.rightX hoặc vượt khổ tấm -> bỏ qua O(1)
          if (rawX - maxPossibleSlide + tpl.w > sheetL - margin + SHEET_BOUND_EPS) continue;
          if (!isHorizNotched && tpl.w > fr.w + SHEET_BOUND_EPS) continue;
          if (best && rawX - maxPossibleSlide + tpl.w > best.rightX + 1e-3) continue;
          const bx =
            isHorizNotched && rawX > margin + 1e-3
              ? findLeftInterlockXOnSheet({
                  ws: st.ws,
                  tpl,
                  by,
                  frX: rawX,
                  effGap: effRectPairGap,
                  margin,
                })
              : rawX;
          if (bx + tpl.w > sheetL - margin + SHEET_BOUND_EPS) continue;
          if (bx === rawX && tpl.w > fr.w + SHEET_BOUND_EPS) continue;
          const rightX = cleanCoord(bx + tpl.w);
          if (
            best &&
            (rightX > best.rightX + 1e-3 ||
              (Math.abs(rightX - best.rightX) <= 1e-3 &&
                (bx > best.x + 1e-3 || (Math.abs(bx - best.x) <= 1e-3 && by >= best.y - 1e-3))))
          ) {
            continue;
          }
          if (canPlaceWithoutCollision(st.ws, tpl, bx, by, margin, gap, coEdge, true)) {
            best = { tpl, x: bx, y: by, rightX };
          }
        }
      }
      if (best) {
        recordPlacement(st.ws, rp, best.tpl, best.x, best.y, laserMarkEnabled);
        reserveRectOnSheet(st, best.x, best.y, best.tpl.w + rectGap, best.tpl.h + rectGap);
        placed = true;
        break;
      }
    }
    if (!placed) {
      const st = openNewSheet();
      const chosen = candidates[0];
      recordPlacement(st.ws, rp, chosen, margin, margin, laserMarkEnabled);
      reserveRectOnSheet(st, margin, margin, chosen.w + rectGap, chosen.h + rectGap);
    }
  }

  // 2. Vành V tròn chia mảnh: gom theo hình học biên ngoài (Mảnh #1/#2/#3 lồng chung 1 cột),
  // đủ 12 góc 0°..165° bước 15° + 2-pass lọc nhanh so sánh lồng cùng chiều vs ghép cặp đảo đầu 180°
  if (arcParts.length > 0) {
    const arcBuckets = new Map<string, RawNestPart[]>();
    for (const ap of arcParts) {
      const geomKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}:${ap.normContours[0]?.vertices.length ?? 0}`;
      const list = arcBuckets.get(geomKey) ?? [];
      list.push(ap);
      arcBuckets.set(geomKey, list);
    }

    for (const [geomKey, bucket] of arcBuckets.entries()) {
      const sample = bucket[0];

      interface ArcSinglePlan {
        mode: 'single';
        angleDeg: number;
        w: number;
        h: number;
        pitchY: number;
        areaPerPart: number;
      }
      interface ArcPairPlan {
        mode: 'pair180';
        angleA: number;
        angleB: number;
        dxA: number;
        dyA: number;
        dxB: number;
        dyB: number;
        pairW: number;
        pairH: number;
        pairPitchY: number;
        areaPerPart: number;
      }
      const cacheKey = `${geomKey}|${bucket.length >= 2 ? 'pair' : 'one'}|${gap}|${usableL}x${usableW}`;
      let bestPlan = smartCache.arcPlans.get(cacheKey) as ArcSinglePlan | ArcPairPlan | null | undefined;

      if (bestPlan === undefined) {
        bestPlan = null;
        const singleAngleScores: Array<{
          ang: number;
          tplA: RotatedTemplateCache;
          roughArea: number;
        }> = [];
        const pairAngleScores: Array<{
          ang: number;
          tplA: RotatedTemplateCache;
          tplB: RotatedTemplateCache;
          roughArea: number;
        }> = [];

        // Vòng 1: lọc thô đủ 12 góc 0°..165° (bước 15°) bằng đa giác 6 đoạn cung (tăng tốc ~5x)
        for (const ang of SMART_ANGLES_15) {
          const tplA = getRotatedTemplate(sample, ang, tplCache);
          const cA = getCoarseOuterPoly(tplA);
          if (tplA.w <= usableL + SHEET_BOUND_EPS && tplA.h <= usableW + SHEET_BOUND_EPS) {
            const coarsePitchY = findMinVerticalPitch(cA.pts, cA.bbox, cA.pts, cA.bbox, 0, gap);
            singleAngleScores.push({
              ang,
              tplA,
              roughArea: (tplA.w + gap) * Math.max(1, coarsePitchY),
            });
          }

          if (bucket.length >= 2) {
            const tplB = getRotatedTemplate(sample, (ang + 180) % 360, tplCache);
            const cB = getCoarseOuterPoly(tplB);
            const dx0 = findMinHorizontalPitch(cA.pts, cA.bbox, cB.pts, cB.bbox, 0, gap);
            const dy0 = findMinVerticalPitch(cA.pts, cA.bbox, cB.pts, cB.bbox, 0, gap);
            const aH = Math.max(tplA.w, dx0 + tplB.w) * Math.max(tplA.h, tplB.h);
            const aV = Math.max(tplA.w, tplB.w) * Math.max(tplA.h, dy0 + tplB.h);
            pairAngleScores.push({ ang, tplA, tplB, roughArea: Math.min(aH, aV) });
          }
        }

        // Vòng 2a: tính chính xác bằng đa giác 10 đoạn cung cho top 2 góc lồng cùng chiều
        singleAngleScores.sort((a, b) => a.roughArea - b.roughArea);
        for (const cand of singleAngleScores.slice(0, 2)) {
          const { ang, tplA } = cand;
          const pitchY = findMinVerticalPitch(
            tplA.outerPts,
            tplA.outerBBox,
            tplA.outerPts,
            tplA.outerBBox,
            0,
            gap,
          );
          const effArea = (tplA.w + gap) * Math.max(1, pitchY);
          if (!bestPlan || effArea < bestPlan.areaPerPart - 1e-2) {
            bestPlan = {
              mode: 'single',
              angleDeg: ang,
              w: tplA.w,
              h: tplA.h,
              pitchY,
              areaPerPart: effArea,
            };
          }
        }

        // Vòng 2b: tinh chỉnh ±0.25 & tính pairPitchY bằng đa giác 10 đoạn chuẩn xác cho top 2 góc ghép cặp 180°
        pairAngleScores.sort((a, b) => a.roughArea - b.roughArea);
        for (const cand of pairAngleScores.slice(0, 2)) {
          const { ang, tplA, tplB } = cand;
          let bestLocalPair: {
            dxA: number;
            dyA: number;
            dxB: number;
            dyB: number;
            pairW: number;
            pairH: number;
            area: number;
          } | null = null;

          for (const dyRatio of [0, 0.25, -0.25]) {
            const dy = cleanCoord(tplA.h * dyRatio);
            const dx = findMinHorizontalPitch(
              tplA.outerPts,
              tplA.outerBBox,
              tplB.outerPts,
              tplB.outerBBox,
              dy,
              gap,
            );
            const minY = Math.min(0, dy);
            const dyA = cleanCoord(-minY);
            const dxB = cleanCoord(dx);
            const dyB = cleanCoord(dy - minY);
            const pairW = cleanCoord(Math.max(tplA.w, dxB + tplB.w));
            const pairH = cleanCoord(Math.max(dyA + tplA.h, dyB + tplB.h));
            if (pairW <= usableL + SHEET_BOUND_EPS && pairH <= usableW + SHEET_BOUND_EPS) {
              const area = pairW * pairH;
              if (!bestLocalPair || area < bestLocalPair.area - 1) {
                bestLocalPair = { dxA: 0, dyA, dxB, dyB, pairW, pairH, area };
              }
            }
          }

          for (const dxRatio of [0, 0.25, -0.25]) {
            const dx = cleanCoord(tplA.w * dxRatio);
            const dy = findMinVerticalPitch(
              tplA.outerPts,
              tplA.outerBBox,
              tplB.outerPts,
              tplB.outerBBox,
              dx,
              gap,
            );
            const minX = Math.min(0, dx);
            const dxA = cleanCoord(-minX);
            const dxB = cleanCoord(dx - minX);
            const dyB = cleanCoord(dy);
            const pairW = cleanCoord(Math.max(dxA + tplA.w, dxB + tplB.w));
            const pairH = cleanCoord(Math.max(tplA.h, dyB + tplB.h));
            if (pairW <= usableL + SHEET_BOUND_EPS && pairH <= usableW + SHEET_BOUND_EPS) {
              const area = pairW * pairH;
              if (!bestLocalPair || area < bestLocalPair.area - 1) {
                bestLocalPair = { dxA, dyA: 0, dxB, dyB, pairW, pairH, area };
              }
            }
          }

          if (bestLocalPair) {
            const ptsA = translatePts(tplA.outerPts, bestLocalPair.dxA, bestLocalPair.dyA);
            const bbA = translateBBox(tplA.outerBBox, bestLocalPair.dxA, bestLocalPair.dyA);
            const ptsB = translatePts(tplB.outerPts, bestLocalPair.dxB, bestLocalPair.dyB);
            const bbB = translateBBox(tplB.outerBBox, bestLocalPair.dxB, bestLocalPair.dyB);
            const pairPitchY = findMinPairVerticalPitch(
              ptsA,
              bbA,
              ptsB,
              bbB,
              bestLocalPair.pairH,
              gap,
            );
            const effAreaPerPart = ((bestLocalPair.pairW + gap) * Math.max(1, pairPitchY)) / 2;
            if (!bestPlan || effAreaPerPart < bestPlan.areaPerPart - 1e-2) {
              bestPlan = {
                mode: 'pair180',
                angleA: ang,
                angleB: (ang + 180) % 360,
                dxA: bestLocalPair.dxA,
                dyA: bestLocalPair.dyA,
                dxB: bestLocalPair.dxB,
                dyB: bestLocalPair.dyB,
                pairW: bestLocalPair.pairW,
                pairH: bestLocalPair.pairH,
                pairPitchY,
                areaPerPart: effAreaPerPart,
              };
            }
          }
        }
        smartCache.arcPlans.set(cacheKey, bestPlan);
      }

      if (bestPlan && bestPlan.mode === 'pair180') {
        const plan = bestPlan;
        let idx = 0;
        while (idx + 1 < bucket.length) {
          const apA = bucket[idx];
          const apB = bucket[idx + 1];
          const tplA = getRotatedTemplate(apA, plan.angleA, tplCache);
          const tplB = getRotatedTemplate(apB, plan.angleB, tplCache);
          let targetSt: SmartSheetState | null = null;
          let box: FreeRect | null = null;
          let bestRightX = Infinity;

          for (const st of sheets) {
            for (const fr of st.freeRects) {
              if (plan.pairW <= fr.w + SHEET_BOUND_EPS && plan.pairH <= fr.h + SHEET_BOUND_EPS) {
                const rightX = fr.x + plan.pairW;
                if (rightX >= bestRightX - 1e-3) continue;
                const ax = cleanCoord(fr.x + plan.dxA);
                const ay = cleanCoord(fr.y + plan.dyA);
                const bx = cleanCoord(fr.x + plan.dxB);
                const by = cleanCoord(fr.y + plan.dyB);
                if (
                  canPlaceWithoutCollision(st.ws, tplA, ax, ay, margin, gap, coEdge, false) &&
                  canPlaceWithoutCollision(st.ws, tplB, bx, by, margin, gap, coEdge, false)
                ) {
                  targetSt = st;
                  box = fr;
                  bestRightX = rightX;
                }
              }
            }
            if (targetSt) break;
          }

          if (!targetSt || !box) {
            targetSt = openNewSheet();
            box = { x: margin, y: margin, w: usableL, h: usableW };
          }

          const startX = cleanCoord(box.x);
          const startY = cleanCoord(box.y);
          let curX = startX;
          let bandMaxY = startY;
          let bandMaxX = startX;

          while (idx + 1 < bucket.length && curX + plan.pairW <= box.x + box.w + SHEET_BOUND_EPS) {
            let curY = startY;
            let colPairs = 0;
            while (idx + 1 < bucket.length && curY + plan.pairH <= box.y + box.h + SHEET_BOUND_EPS) {
              const pA = bucket[idx];
              const pB = bucket[idx + 1];
              const tA = getRotatedTemplate(pA, plan.angleA, tplCache);
              const tB = getRotatedTemplate(pB, plan.angleB, tplCache);
              const ax = cleanCoord(curX + plan.dxA);
              const ay = cleanCoord(curY + plan.dyA);
              const bx = cleanCoord(curX + plan.dxB);
              const by = cleanCoord(curY + plan.dyB);
              if (
                !canPlaceWithoutCollision(targetSt.ws, tA, ax, ay, margin, gap, coEdge, false) ||
                !canPlaceWithoutCollision(targetSt.ws, tB, bx, by, margin, gap, coEdge, false)
              ) {
                break;
              }
              recordPlacement(targetSt.ws, pA, tA, ax, ay, laserMarkEnabled);
              recordPlacement(targetSt.ws, pB, tB, bx, by, laserMarkEnabled);
              idx += 2;
              bandMaxY = Math.max(bandMaxY, curY + plan.pairH);
              curY = cleanCoord(curY + plan.pairPitchY);
              colPairs++;
            }
            if (colPairs === 0) break;
            bandMaxX = Math.max(bandMaxX, curX + plan.pairW);
            curX = cleanCoord(curX + plan.pairW + gap);
          }

          if (bandMaxY > startY && bandMaxX > startX) {
            reserveRectOnSheet(
              targetSt,
              startX,
              startY,
              bandMaxX - startX + gap,
              bandMaxY - startY + gap,
            );
          } else {
            const stFb = openNewSheet();
            const pA = bucket[idx];
            const pB = bucket[idx + 1];
            const tA = getRotatedTemplate(pA, plan.angleA, tplCache);
            const tB = getRotatedTemplate(pB, plan.angleB, tplCache);
            const ax = cleanCoord(margin + plan.dxA);
            const ay = cleanCoord(margin + plan.dyA);
            const bx = cleanCoord(margin + plan.dxB);
            const by = cleanCoord(margin + plan.dyB);
            recordPlacement(stFb.ws, pA, tA, ax, ay, laserMarkEnabled);
            recordPlacement(stFb.ws, pB, tB, bx, by, laserMarkEnabled);
            idx += 2;
            reserveRectOnSheet(stFb, margin, margin, plan.pairW + gap, plan.pairH + gap);
          }
        }

        // Nếu còn dư 1 mảnh lẻ: đặt bằng angleA hoặc góc gọn nhất
        if (idx < bucket.length) {
          const remPart = bucket[idx];
          let placedRem = false;
          for (const st of sheets) {
            for (const ang of [plan.angleA, 0, 90]) {
              const t = getRotatedTemplate(remPart, ang, tplCache);
              const spot = findBestBottomLeftRect(st, t.w, t.h, (bx, by) =>
                canPlaceWithoutCollision(st.ws, t, bx, by, margin, gap, coEdge, false),
              );
              if (spot) {
                recordPlacement(st.ws, remPart, t, spot.x, spot.y, laserMarkEnabled);
                reserveRectOnSheet(st, spot.x, spot.y, t.w + gap, t.h + gap);
                placedRem = true;
                break;
              }
            }
            if (placedRem) break;
          }
          if (!placedRem) {
            const st = openNewSheet();
            const t = getRotatedTemplate(remPart, plan.angleA, tplCache);
            recordPlacement(st.ws, remPart, t, margin, margin, laserMarkEnabled);
            reserveRectOnSheet(st, margin, margin, t.w + gap, t.h + gap);
          }
        }
      } else {
        const chosenAng = bestPlan && bestPlan.mode === 'single' ? bestPlan.angleDeg : 0;
        const chosenSampleTpl = getRotatedTemplate(sample, chosenAng, tplCache);
        const chosenPitchY =
          bestPlan && bestPlan.mode === 'single'
            ? bestPlan.pitchY
            : computeArcStackPitchY(sample.normContours[0], gap);

        let idx = 0;
        while (idx < bucket.length) {
          const firstTpl = getRotatedTemplate(bucket[idx], chosenAng, tplCache);
          let targetSt: SmartSheetState | null = null;
          let box: FreeRect | null = null;
          let bestRightX = Infinity;

          for (const st of sheets) {
            for (const fr of st.freeRects) {
              if (chosenSampleTpl.w <= fr.w + SHEET_BOUND_EPS && chosenSampleTpl.h <= fr.h + SHEET_BOUND_EPS) {
                const rightX = fr.x + chosenSampleTpl.w;
                if (rightX >= bestRightX - 1e-3) continue;
                if (canPlaceWithoutCollision(st.ws, firstTpl, fr.x, fr.y, margin, gap, coEdge, false)) {
                  targetSt = st;
                  box = fr;
                  bestRightX = rightX;
                }
              }
            }
            if (targetSt) break;
          }

          if (!targetSt || !box) {
            targetSt = openNewSheet();
            box = { x: margin, y: margin, w: usableL, h: usableW };
          }

          const startX = cleanCoord(box.x);
          const startY = cleanCoord(box.y);
          let curX = startX;
          let bandMaxY = startY;
          let bandMaxX = startX;

          while (idx < bucket.length && curX + chosenSampleTpl.w <= box.x + box.w + SHEET_BOUND_EPS) {
            let curY = startY;
            let colPlaced = 0;
            while (idx < bucket.length && curY + chosenSampleTpl.h <= box.y + box.h + SHEET_BOUND_EPS) {
              const ap = bucket[idx];
              const apTpl = getRotatedTemplate(ap, chosenAng, tplCache);
              if (!canPlaceWithoutCollision(targetSt.ws, apTpl, curX, curY, margin, gap, coEdge, false)) {
                break;
              }
              idx++;
              recordPlacement(targetSt.ws, ap, apTpl, curX, curY, laserMarkEnabled);
              bandMaxY = Math.max(bandMaxY, curY + apTpl.h);
              curY = cleanCoord(curY + chosenPitchY);
              colPlaced++;
            }
            if (colPlaced === 0) break;
            bandMaxX = Math.max(bandMaxX, curX + chosenSampleTpl.w);
            curX = cleanCoord(curX + chosenSampleTpl.w + gap);
          }

          if (bandMaxY > startY && bandMaxX > startX) {
            reserveRectOnSheet(
              targetSt,
              startX,
              startY,
              bandMaxX - startX + gap,
              bandMaxY - startY + gap,
            );
          } else {
            const ap = bucket[idx++];
            const apTpl = getRotatedTemplate(ap, chosenAng, tplCache);
            const stFallback = openNewSheet();
            recordPlacement(stFallback.ws, ap, apTpl, margin, margin, laserMarkEnabled);
            reserveRectOnSheet(stFallback, margin, margin, apTpl.w + gap, apTpl.h + gap);
          }
        }
      }
    }
  }

  // 3. Đặt Vành tròn nguyên & các phần khác
  const sortedOther = [...otherParts].sort((a, b) => b.areaMm2 - a.areaMm2);
  for (const op of sortedOther) {
    const t0 = getRotatedTemplate(op, 0, tplCache);
    const t90 = getRotatedTemplate(op, 90, tplCache);
    let placed = false;

    for (const st of sheets) {
      for (const tpl of [t0, t90]) {
        if (tpl.w > usableL + SHEET_BOUND_EPS || tpl.h > usableW + SHEET_BOUND_EPS) continue;
        const spot = findBestBottomLeftRect(st, tpl.w, tpl.h, (bx, by) =>
          canPlaceWithoutCollision(st.ws, tpl, bx, by, margin, gap, coEdge, false),
        );
        if (spot) {
          recordPlacement(st.ws, op, tpl, spot.x, spot.y, laserMarkEnabled);
          reserveRectOnSheet(st, spot.x, spot.y, tpl.w + gap, tpl.h + gap);
          placed = true;
          break;
        }
      }
      if (placed) break;
    }

    if (!placed) {
      const st = openNewSheet();
      const tpl = t0.w <= usableL + SHEET_BOUND_EPS && t0.h <= usableW + SHEET_BOUND_EPS ? t0 : t90;
      recordPlacement(st.ws, op, tpl, margin, margin, laserMarkEnabled);
      reserveRectOnSheet(st, margin, margin, tpl.w + gap, tpl.h + gap);
    }
  }

  // 4. Tai Treo: Pha 1 lấp khe đa giác thật (lòng Vành tròn + bụng lõm cung tròn / vát 45°),
  // Pha 2 ghép cặp đảo đầu 180° + đủ 12 góc 0°..165° bước 15° theo Bottom-Left!
  if (accessoryParts.length > 0) {
    const accTryAngles = [...SMART_ANGLES_15, 180, 270];
    const gapFillAngles = [0, 90, 180, 270, 45, 135, 30, 60, 120, 150, 15, 75, 105, 165];
    const remainingAcc: RawNestPart[] = [];

    // Pha 4a: Thử nhét từng Tai Treo vào lòng trống Vành tròn nguyên hoặc bụng lõm đa giác thật bên trong X_max hiện tại
    for (const acc of [...accessoryParts].sort((a, b) => b.areaMm2 - a.areaMm2)) {
      let placed = false;

      for (const st of sheets) {
        if (st.ws.occupied.length === 0) continue;
        let sheetMaxX = 0;
        for (const occ of st.ws.occupied) {
          if (occ.outerBBox.maxX > sheetMaxX) sheetMaxX = occ.outerBBox.maxX;
        }

        // (i) Lòng trống Vành tròn nguyên
        for (const occ of st.ws.occupied) {
          if (!occ.innerHolePts) continue;
          const hb = computePolygonPointsBBox(occ.innerHolePts);
          const cx = (hb.minX + hb.maxX) / 2;
          const cy = (hb.minY + hb.maxY) / 2;
          for (const ang of [0, 90, 45, 135]) {
            const tpl = getRotatedTemplate(acc, ang, tplCache);
            const px = cleanCoord(cx - tpl.w / 2);
            const py = cleanCoord(cy - tpl.h / 2);
            if (canPlaceWithoutCollision(st.ws, tpl, px, py, margin, gap, coEdge, false)) {
              recordPlacement(st.ws, acc, tpl, px, py, laserMarkEnabled);
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
        if (placed) break;

        // (ii) Bụng lõm cung tròn / khoảng trống góc vát 45° (chỉ xét occ có diện tích thực < 88% hộp bao)
        let checks = 0;
        const MAX_CHECKS = 48;
        for (const occ of st.ws.occupied) {
          if (checks >= MAX_CHECKS) break;
          const bb = occ.outerBBox;
          const bbArea = (bb.maxX - bb.minX) * (bb.maxY - bb.minY);
          if (bbArea < 100 || occ.polyAreaMm2 >= bbArea * 0.88) continue;

          // Các điểm ứng viên nằm bên trong hộp bao lõm (góc + trung điểm)
          const candAnchors: Array<{ ax: number; ay: number; mode: 'tl' | 'tr' | 'bl' | 'br' | 'c' }> = [
            { ax: (bb.minX + bb.maxX) * 0.5, ay: (bb.minY + bb.maxY) * 0.5, mode: 'c' },
            { ax: bb.minX, ay: bb.minY, mode: 'bl' },
            { ax: bb.maxX, ay: bb.minY, mode: 'br' },
            { ax: bb.minX, ay: bb.maxY, mode: 'tl' },
            { ax: bb.maxX, ay: bb.maxY, mode: 'tr' },
          ];

          for (const anc of candAnchors) {
            if (checks >= MAX_CHECKS) break;
            for (const ang of gapFillAngles) {
              if (checks >= MAX_CHECKS) break;
              const tpl = getRotatedTemplate(acc, ang, tplCache);
              const px = cleanCoord(
                anc.mode === 'c'
                  ? anc.ax - tpl.w * 0.5
                  : anc.mode === 'br' || anc.mode === 'tr'
                    ? anc.ax - tpl.w
                    : anc.ax,
              );
              const py = cleanCoord(
                anc.mode === 'c'
                  ? anc.ay - tpl.h * 0.5
                  : anc.mode === 'tl' || anc.mode === 'tr'
                    ? anc.ay - tpl.h
                    : anc.ay,
              );
              if (px < margin - 1e-3 || py < margin - 1e-3) continue;
              if (px + tpl.w > sheetMaxX + 1) continue; // Chỉ nhận khi KHÔNG làm phình X_max tấm!
              checks++;
              if (canPlaceWithoutCollision(st.ws, tpl, px, py, margin, gap, coEdge, false)) {
                recordPlacement(st.ws, acc, tpl, px, py, laserMarkEnabled);
                placed = true;
                break;
              }
            }
            if (placed) break;
          }
          if (placed) break;
        }
        if (placed) break;
      }

      if (!placed) remainingAcc.push(acc);
    }

    // Pha 4b: Ghép cặp đảo đầu 180° cho nhóm Tai Treo không đặc (chữ L / chữ U) còn lại
    const usedAccIdx = new Set<number>();
    const accBuckets = new Map<string, number[]>();
    remainingAcc.forEach((acc, i) => {
      const list = accBuckets.get(acc.templateKey) ?? [];
      list.push(i);
      accBuckets.set(acc.templateKey, list);
    });

    for (const idxs of accBuckets.values()) {
      if (idxs.length < 2) continue;
      const sample = remainingAcc[idxs[0]];
      const t0 = getRotatedTemplate(sample, 0, tplCache);
      if (t0.polyAreaMm2 >= t0.w * t0.h * 0.94) continue;

      interface AccPairPlan {
        tplA: RotatedTemplateCache;
        tplB: RotatedTemplateCache;
        dxB: number;
        dyB: number;
        pairW: number;
        pairH: number;
        area: number;
      }
      const accCacheKey = `${sample.templateKey}|${gap}|${usableL}x${usableW}`;
      let bestPair = smartCache.accPairs.get(accCacheKey) as AccPairPlan | null | undefined;
      if (bestPair === undefined) {
        bestPair = null;
        const baseArea = t0.w * t0.h * 2;
        for (const ang of [0, 30, 45, 60, 90, 120, 135, 150, 165]) {
          const tplA = getRotatedTemplate(sample, ang, tplCache);
          const tplB = getRotatedTemplate(sample, (ang + 180) % 360, tplCache);
          const minDx = findMinHorizontalPitch(
            tplA.outerPts,
            tplA.outerBBox,
            tplB.outerPts,
            tplB.outerBBox,
            0,
            gap,
          );
          const pwH = cleanCoord(Math.max(tplA.w, minDx + tplB.w));
          const phH = cleanCoord(Math.max(tplA.h, tplB.h));
          if (
            pwH <= usableL + SHEET_BOUND_EPS &&
            phH <= usableW + SHEET_BOUND_EPS &&
            pwH * phH < baseArea * 0.92 &&
            (!bestPair || pwH * phH < bestPair.area - 1)
          ) {
            bestPair = { tplA, tplB, dxB: minDx, dyB: 0, pairW: pwH, pairH: phH, area: pwH * phH };
          }
          const minDy = findMinVerticalPitch(
            tplA.outerPts,
            tplA.outerBBox,
            tplB.outerPts,
            tplB.outerBBox,
            0,
            gap,
          );
          const pwV = cleanCoord(Math.max(tplA.w, tplB.w));
          const phV = cleanCoord(Math.max(tplA.h, minDy + tplB.h));
          if (
            pwV <= usableL + SHEET_BOUND_EPS &&
            phV <= usableW + SHEET_BOUND_EPS &&
            pwV * phV < baseArea * 0.92 &&
            (!bestPair || pwV * phV < bestPair.area - 1)
          ) {
            bestPair = { tplA, tplB, dxB: 0, dyB: minDy, pairW: pwV, pairH: phV, area: pwV * phV };
          }
        }
        smartCache.accPairs.set(accCacheKey, bestPair);
      }

      if (bestPair) {
        for (let k = 0; k + 1 < idxs.length; k += 2) {
          const aPart = remainingAcc[idxs[k]];
          const bPart = remainingAcc[idxs[k + 1]];
          let placed = false;
          for (const st of sheets) {
            const spot = findBestBottomLeftRect(st, bestPair.pairW, bestPair.pairH, (bx, by) => {
              const xB = cleanCoord(bx + bestPair!.dxB);
              const yB = cleanCoord(by + bestPair!.dyB);
              return (
                canPlaceWithoutCollision(st.ws, bestPair!.tplA, bx, by, margin, gap, coEdge, false) &&
                canPlaceWithoutCollision(st.ws, bestPair!.tplB, xB, yB, margin, gap, coEdge, false)
              );
            });
            if (spot) {
              recordPlacement(st.ws, aPart, bestPair.tplA, spot.x, spot.y, laserMarkEnabled);
              recordPlacement(
                st.ws,
                bPart,
                bestPair.tplB,
                cleanCoord(spot.x + bestPair.dxB),
                cleanCoord(spot.y + bestPair.dyB),
                laserMarkEnabled,
              );
              reserveRectOnSheet(st, spot.x, spot.y, bestPair.pairW + gap, bestPair.pairH + gap);
              placed = true;
              break;
            }
          }
          if (!placed) {
            const st = openNewSheet();
            recordPlacement(st.ws, aPart, bestPair.tplA, margin, margin, laserMarkEnabled);
            recordPlacement(
              st.ws,
              bPart,
              bestPair.tplB,
              cleanCoord(margin + bestPair.dxB),
              cleanCoord(margin + bestPair.dyB),
              laserMarkEnabled,
            );
            reserveRectOnSheet(st, margin, margin, bestPair.pairW + gap, bestPair.pairH + gap);
          }
          usedAccIdx.add(idxs[k]);
          usedAccIdx.add(idxs[k + 1]);
        }
      }
    }

    // Pha 4c: Đặt nốt Tai Treo lẻ vào FreeRect với đủ 12 góc 0°..165° (+ 180°, 270°) theo Bottom-Left
    for (let i = 0; i < remainingAcc.length; i++) {
      if (usedAccIdx.has(i)) continue;
      const acc = remainingAcc[i];
      let placed = false;

      for (const st of sheets) {
        let best: { tpl: RotatedTemplateCache; x: number; y: number; rightX: number } | null = null;
        for (const ang of accTryAngles) {
          const tpl = getRotatedTemplate(acc, ang, tplCache);
          if (tpl.w > usableL + SHEET_BOUND_EPS || tpl.h > usableW + SHEET_BOUND_EPS) continue;
          const spot = findBestBottomLeftRect(st, tpl.w, tpl.h, (bx, by) =>
            canPlaceWithoutCollision(st.ws, tpl, bx, by, margin, gap, coEdge, false),
          );
          if (spot) {
            const rightX = cleanCoord(spot.x + tpl.w);
            if (
              !best ||
              rightX < best.rightX - 1e-3 ||
              (Math.abs(rightX - best.rightX) <= 1e-3 && spot.y < best.y - 1e-3)
            ) {
              best = { tpl, x: spot.x, y: spot.y, rightX };
            }
          }
        }
        if (best) {
          recordPlacement(st.ws, acc, best.tpl, best.x, best.y, laserMarkEnabled);
          reserveRectOnSheet(st, best.x, best.y, best.tpl.w + gap, best.tpl.h + gap);
          placed = true;
          break;
        }
      }

      if (!placed) {
        const st = openNewSheet();
        const tpl = getRotatedTemplate(acc, acc.normH > acc.normW ? 90 : 0, tplCache);
        const safeTpl =
          tpl.w <= usableL + SHEET_BOUND_EPS && tpl.h <= usableW + SHEET_BOUND_EPS
            ? tpl
            : getRotatedTemplate(acc, 0, tplCache);
        recordPlacement(st.ws, acc, safeTpl, margin, margin, laserMarkEnabled);
        reserveRectOnSheet(st, margin, margin, safeTpl.w + gap, safeTpl.h + gap);
      }
    }
  }

  return sheets.map((s) => s.ws);
}

/**
 * Kiểm chứng toàn bộ phương án xếp phôi:
 * 1) Mọi đỉnh biên cắt + lỗ nằm trong `[margin, sheetL - margin] × [margin, sheetW - margin]`
 * 2) Không có 2 phôi nào giao nhau hoặc nhỏ hơn `gap` (`rectGap` khi `coEdge` cho `rect-bar` thẳng góc).
 */
function validateWorkingSheets(
  sheets: WorkingSheet[],
  margin: number,
  gap: number,
  coEdge: boolean,
): boolean {
  for (const ws of sheets) {
    for (let i = 0; i < ws.placements.length; i++) {
      const pl = ws.placements[i];
      if (
        pl.x < margin - 0.05 ||
        pl.y < margin - 0.05 ||
        pl.x + pl.placedWidth > ws.sheetLength - margin + 0.05 ||
        pl.y + pl.placedHeight > ws.sheetWidth - margin + 0.05
      ) {
        return false;
      }

      const occA = ws.occupied[i];
      if (!occA) continue;
      for (let j = i + 1; j < ws.occupied.length; j++) {
        const occB = ws.occupied[j];
        const reqGap = coEdge && occA.coEdgeEligible && occB.coEdgeEligible ? 0 : gap;
        const gCheck = Math.max(0, reqGap - 0.02);
        if (
          occA.outerBBox.maxX + gCheck <= occB.outerBBox.minX ||
          occB.outerBBox.maxX + gCheck <= occA.outerBBox.minX ||
          occA.outerBBox.maxY + gCheck <= occB.outerBBox.minY ||
          occB.outerBBox.maxY + gCheck <= occA.outerBBox.minY
        ) {
          continue;
        }

        if (occA.innerHolePts && occA.innerHolePts.length >= 3) {
          const okInside =
            !polygonsIntersectOrCloserThan(occB.outerPts, occA.innerHolePts, reqGap) &&
            occB.outerPts.every((pt) => pointInPolygon(pt.x, pt.y, occA.innerHolePts!));
          if (okInside) continue;
        }
        if (occB.innerHolePts && occB.innerHolePts.length >= 3) {
          const okInside =
            !polygonsIntersectOrCloserThan(occA.outerPts, occB.innerHolePts, reqGap) &&
            occA.outerPts.every((pt) => pointInPolygon(pt.x, pt.y, occB.innerHolePts!));
          if (okInside) continue;
        }

        if (
          polygonsIntersectOrCloserThan(
            occA.outerPts,
            occB.outerPts,
            gCheck,
            occA.outerBBox,
            occB.outerBBox,
          )
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

interface SheetRankMetrics {
  /** Tầng 1: Số tấm ít nhất (tận dụng cao nhất) */
  sheetCount: number;
  /** Tầng 1b: Tổng chiều dài sử dụng trên tất cả các tấm */
  totalMaxRightMm: number;
  /** Tầng 2: X_end nhỏ nhất trên tấm cuối (dồn chặt TRÁI, đẩy tôn thừa sang PHẢI) */
  lastMaxRightMm: number;
  /** Tầng 3a: Số thanh dọc bị thanh ngang lẻ chui xuống đáy đẩy khỏi Y = 0 (gãy dải) */
  bottomBandBreakCount: number;
  /** Tầng 3b: Chiều dài đáy Y = 0 bị hở trong [0, X_end] */
  bottomUncoveredX: number;
  /** Tầng 3c: Trọng tâm Y theo diện tích trên tấm cuối (nhỏ -> dồn sát đáy Y = 0, đẩy trống lên TRÊN) */
  lastAreaAvgCy: number;
  /** Tầng 3d: Chiều cao đỉnh khối phôi trên tấm cuối */
  lastMaxY: number;
  /** Tầng 4a: Cạnh ngắn lớn nhất của mảng tôn thừa vuông vắn */
  bestRemShortSide: number;
  /** Tầng 4b: Chất lượng vuông vắn tổng thể area × shortSide */
  remSquareQuality: number;
  /** Tầng 4c: Số mảnh tôn thừa (ít mảnh vụn hơn tốt hơn) */
  remFragmentCount: number;
  /** Tie-breaker cuối: Trọng tâm X theo diện tích sát TRÁI nhất */
  lastAreaAvgCx: number;
}

/**
 * Đánh giá phương án xếp phôi theo đúng quy tắc 4 tầng từ cao xuống thấp:
 * (1) Ít tôn thừa nhất (số tấm ít nhất, tận dụng cao nhất)
 * (2) Dồn chặt sang TRÁI để X_end nhỏ nhất, đẩy tối đa tôn thừa về bên PHẢI
 * (3) Dồn chặt xuống DƯỚI bám Y = 0 để đẩy khoảng trống còn lại lên TRÊN (không gãy dải đáy)
 * (4) Ưu tiên mảng tôn thừa vuông vắn nhất (cạnh ngắn lớn nhất, ít mảnh vụn nhất)
 */
function evaluateWorkingSheetsMetrics(
  sheets: WorkingSheet[],
  sheetL: number,
  sheetW: number,
  coEdge: boolean,
  gap: number,
  minShortMm: number,
  minLongMm: number,
): SheetRankMetrics {
  if (sheets.length === 0) {
    return {
      sheetCount: Number.MAX_SAFE_INTEGER,
      totalMaxRightMm: Infinity,
      lastMaxRightMm: Infinity,
      bottomBandBreakCount: Number.MAX_SAFE_INTEGER,
      bottomUncoveredX: Infinity,
      lastAreaAvgCy: Infinity,
      lastMaxY: Infinity,
      bestRemShortSide: 0,
      remSquareQuality: 0,
      remFragmentCount: Number.MAX_SAFE_INTEGER,
      lastAreaAvgCx: Infinity,
    };
  }

  let totalMaxRightMm = 0;
  for (const sh of sheets) {
    let shMaxX = 0;
    for (const o of sh.occupied) {
      if (o.outerBBox.maxX > shMaxX) shMaxX = o.outerBBox.maxX;
    }
    totalMaxRightMm += shMaxX;
  }

  const last = sheets[sheets.length - 1];
  if (last.occupied.length === 0) {
    return {
      sheetCount: sheets.length,
      totalMaxRightMm,
      lastMaxRightMm: 0,
      bottomBandBreakCount: 0,
      bottomUncoveredX: 0,
      lastAreaAvgCy: 0,
      lastMaxY: 0,
      bestRemShortSide: Math.min(sheetL, sheetW),
      remSquareQuality: sheetL * sheetW * Math.min(sheetL, sheetW),
      remFragmentCount: 1,
      lastAreaAvgCx: 0,
    };
  }

  let lastMaxRightMm = 0;
  let lastMaxY = 0;
  let totalArea = 0;
  let weightedCx = 0;
  let weightedCy = 0;
  const bottomIntervals: Array<[number, number]> = [];
  let hasHorizAtBottom = false;
  let liftedVertCount = 0;

  for (const o of last.occupied) {
    const bb = o.outerBBox;
    const w = Math.max(0, bb.maxX - bb.minX);
    const h = Math.max(0, bb.maxY - bb.minY);
    const area = Math.max(1, o.polyAreaMm2);
    if (bb.maxX > lastMaxRightMm) lastMaxRightMm = bb.maxX;
    if (bb.maxY > lastMaxY) lastMaxY = bb.maxY;
    totalArea += area;
    weightedCx += ((bb.minX + bb.maxX) * 0.5) * area;
    weightedCy += ((bb.minY + bb.maxY) * 0.5) * area;

    if (bb.minY <= 1.0 + gap) {
      bottomIntervals.push([bb.minX, bb.maxX]);
      if (w > h + 10) hasHorizAtBottom = true;
    } else if (h > w + 10) {
      liftedVertCount++;
    }
  }

  // Hợp các khoảng tiếp xúc đáy Y = 0 để tính đoạn hở đáy trong [0, X_end]
  bottomIntervals.sort((a, b) => a[0] - b[0]);
  let bottomCoveredX = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [s, e] of bottomIntervals) {
    if (curEnd < 0) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd + Math.max(1, gap) + 0.5) {
      if (e > curEnd) curEnd = e;
    } else {
      bottomCoveredX += Math.max(0, curEnd - curStart);
      curStart = s;
      curEnd = e;
    }
  }
  if (curEnd >= 0) {
    bottomCoveredX += Math.max(0, curEnd - curStart);
  }
  const bottomUncoveredX = Math.max(0, lastMaxRightMm - bottomCoveredX);
  const bottomBandBreakCount = hasHorizAtBottom ? liftedVertCount : 0;

  // Tầng 4: Đánh giá trực tiếp chất lượng mảng tôn thừa vuông vắn (cạnh ngắn lớn nhất & ít mảnh vụn)
  const remPlan = computeSheetRemnantPlan({
    sheetLength: sheetL,
    sheetWidth: sheetW,
    placements: last.placements,
    enabled: true,
    coEdge,
    gap,
    minShortMm,
    minLongMm,
  });

  let bestRemShortSide = 0;
  let remSquareQuality = 0;
  for (const rem of remPlan.remnants) {
    const shortSide = Math.min(rem.width, rem.height);
    if (shortSide > bestRemShortSide) bestRemShortSide = shortSide;
    remSquareQuality += rem.areaMm2 * shortSide;
  }

  return {
    sheetCount: sheets.length,
    totalMaxRightMm,
    lastMaxRightMm,
    bottomBandBreakCount,
    bottomUncoveredX,
    lastAreaAvgCy: weightedCy / Math.max(1, totalArea),
    lastMaxY,
    bestRemShortSide,
    remSquareQuality,
    remFragmentCount: remPlan.remnants.length,
    lastAreaAvgCx: weightedCx / Math.max(1, totalArea),
  };
}

function compareWorkingSheetsMetrics(a: SheetRankMetrics, b: SheetRankMetrics): number {
  // Tầng 1: Ít tấm nhất (tận dụng cao nhất)
  if (a.sheetCount !== b.sheetCount) return a.sheetCount - b.sheetCount;
  if (a.sheetCount > 1 && Math.abs(a.totalMaxRightMm - b.totalMaxRightMm) > 2.0) {
    return a.totalMaxRightMm - b.totalMaxRightMm;
  }

  // Tầng 2: Dồn chặt sang TRÁI để X_end nhỏ nhất, đẩy tối đa tôn thừa về bên PHẢI
  if (Math.abs(a.lastMaxRightMm - b.lastMaxRightMm) > 1.0) {
    return a.lastMaxRightMm - b.lastMaxRightMm;
  }

  // Tầng 3: Dồn chặt xuống DƯỚI bám Y = 0 (không để thanh ngang lẻ đẩy cột dọc lên trên), đẩy khoảng trống lên TRÊN
  if (a.bottomBandBreakCount !== b.bottomBandBreakCount) {
    return a.bottomBandBreakCount - b.bottomBandBreakCount;
  }
  if (Math.abs(a.bottomUncoveredX - b.bottomUncoveredX) > 5.0) {
    return a.bottomUncoveredX - b.bottomUncoveredX;
  }
  if (Math.abs(a.lastAreaAvgCy - b.lastAreaAvgCy) > 2.0) {
    return a.lastAreaAvgCy - b.lastAreaAvgCy;
  }
  if (Math.abs(a.lastMaxY - b.lastMaxY) > 2.0) {
    return a.lastMaxY - b.lastMaxY;
  }

  // Tầng 4: Ưu tiên mảng tôn thừa vuông vắn nhất (cạnh ngắn lớn nhất, chất lượng vuông cao nhất, ít mảnh vụn nhất)
  if (Math.abs(a.bestRemShortSide - b.bestRemShortSide) > 2.0) {
    return b.bestRemShortSide - a.bestRemShortSide;
  }
  if (Math.abs(a.remSquareQuality - b.remSquareQuality) > 1e5) {
    return b.remSquareQuality - a.remSquareQuality;
  }
  if (a.remFragmentCount !== b.remFragmentCount) {
    return a.remFragmentCount - b.remFragmentCount;
  }

  return a.lastAreaAvgCx - b.lastAreaAvgCx;
}

/**
 * Thuật toán Trải tấm (Nesting) cho toàn bộ danh sách đa LSX:
 * 1) Gom nhóm chặt chẽ theo Độ dày tôn (`t`).
 * 2) Nhân bản theo `Số lượng` từng mục (gồm cả Tai treo V/U/Tùy chọn xếp chung cùng độ dày t).
 * 3) Phát hiện phôi vượt khổ tôn & gợi ý số đoạn chia `k` theo chiều L.
 * 4) Hỗ trợ 4 chế độ xoay: `0°`, `90°`, `0°/90°` và `Xoay thông minh` (lồng ghép 180°, lồng chéo khác mục, dải đồng nhất, xếp chéo Vành tròn, điền khoảng trống).
 * 5) Tách bạch hoàn toàn cờ khắc laser DXF `laserMarkEnabled` với nhãn số mục PDF `pdfLabel`.
 */
export function computeNestingLayout(
  items: NestingInputItem[],
  config: NestingSheetConfig = DEFAULT_NESTING_CONFIG,
): NestingResult {
  const sheetW = Math.max(100, config.sheetWidth);
  const sheetL = Math.max(100, config.sheetLength);
  // Luôn khóa lề tấm = 0 mm vì máy cắt laser Bodor Thinker 3.0 tự dò mép (Edge Seek 2–3 mm)
  const margin = 0;
  const gap = Math.max(0, config.gap);
  const rectGap = config.coEdge ? 0 : gap;
  const packDir: NestingPackDirectionType =
    config.packDirection === 'bottom-to-top' ? 'bottom-to-top' : 'left-to-right';
  const rotationMode = resolveNestingRotationMode(config);
  const laserMarkEnabled = Boolean(config.laserMarkEnabled);
  const remnantCutEnabled = config.remnantCutEnabled !== false;
  const remnantMinShortMm = Math.max(20, config.remnantMinShortMm ?? 100);
  const remnantMinLongMm = Math.max(remnantMinShortMm, config.remnantMinLongMm ?? 500);
  const usableL = Math.max(10, sheetL - 2 * margin);
  const usableW = Math.max(10, sheetW - 2 * margin);

  const tagMap = resolveNestingTagMap(items);
  const tplCache = new Map<string, RotatedTemplateCache>();

  const groups = new Map<string, { thickness: number; parts: RawNestPart[] }>();
  const oversizeMap = new Map<string, OversizePartAlert>();

  let partUidSeq = 1;
  items.forEach((item, itemIdx) => {
    const thk = Number(item.thickness.toFixed(2));
    const key = String(thk);
    if (!groups.has(key)) {
      groups.set(key, { thickness: thk, parts: [] });
    }
    const group = groups.get(key)!;
    const itemQty = Math.max(1, Math.round(item.quantity));
    const fallbackTag = tagMap.get(item.id) ?? (item.itemNo.trim() || String(itemIdx + 1));

    for (const part of item.computed.cncParts) {
      const norm = normalizePartToOrigin(part, fallbackTag);
      const isAccessory = part.nestingKind === 'accessory-rect';
      const allowAny90 =
        rotationMode !== '0' || isAccessory;

      const fits0 = norm.w <= usableL + SHEET_BOUND_EPS && norm.h <= usableW + SHEET_BOUND_EPS;
      const fits90 = allowAny90 && norm.h <= usableL + SHEET_BOUND_EPS && norm.w <= usableW + SHEET_BOUND_EPS;
      let fitsDiagonal = false;
      if (!fits0 && !fits90 && rotationMode === 'smart') {
        for (const ang of [15, 30, 45, 60, 75]) {
          const rotC = norm.contours.map((c) => rotatePolylineDeg(c, ang));
          const rb = computePolylinesBBox(rotC);
          if (rb.maxX - rb.minX <= usableL + SHEET_BOUND_EPS && rb.maxY - rb.minY <= usableW + SHEET_BOUND_EPS) {
            fitsDiagonal = true;
            break;
          }
        }
      }

      if (!fits0 && !fits90 && !fitsDiagonal) {
        if (!oversizeMap.has(item.id)) {
          const totalLen = item.totalLengthL ?? norm.w;
          oversizeMap.set(item.id, {
            itemId: item.id,
            lsx: (item.lsx ?? '').trim(),
            itemNo: item.itemNo,
            flangeType: item.flangeType,
            partLabel: part.label,
            barLength: norm.w,
            usableSheetLength: usableL,
            recommendedSplits: Math.max(2, Math.ceil(totalLen / usableL)),
          });
        }
        continue;
      }

      const repeat = itemQty * Math.max(1, part.quantity);
      const area = estimatePartAreaMm2(part, norm.w, norm.h);
      const tplKey = `${item.id}:${part.id}:${norm.w.toFixed(2)}x${norm.h.toFixed(2)}:${norm.contours[0]?.vertices.length ?? 0}`;
      for (let q = 0; q < repeat; q++) {
        group.parts.push({
          uid: `np-${partUidSeq++}`,
          templateKey: tplKey,
          sourceItemId: item.id,
          sourceLsx: (item.lsx ?? '').trim(),
          sourceItemNo: item.itemNo.trim(),
          flangeType: item.flangeType,
          totalLengthL: item.totalLengthL,
          part,
          normW: norm.w,
          normH: norm.h,
          normContours: norm.contours,
          normHoles: norm.holes,
          normMarks: norm.marks,
          normPdfLabelPos: norm.pdfLabelPos,
          normPdfLabelClearRadius: norm.pdfLabelClearRadius,
          pdfLabel: norm.pdfLabel,
          areaMm2: area,
        });
      }
    }
  });

  const allSheets: NestedSheet[] = [];
  const groupSummaries: NestingGroupSummary[] = [];
  let globalSheetNumber = 1;
  let totalPartsPlaced = 0;

  const sortedGroups = Array.from(groups.values()).sort((a, b) => a.thickness - b.thickness);

  for (const grp of sortedGroups) {
    if (grp.parts.length === 0) continue;

    const rectParts = grp.parts.filter((p) => p.part.nestingKind === 'rect-bar');
    const arcParts = grp.parts.filter((p) => p.part.nestingKind === 'circular-arc');
    const accessoryParts = grp.parts.filter((p) => p.part.nestingKind === 'accessory-rect');
    const otherParts = grp.parts.filter(
      (p) =>
        p.part.nestingKind !== 'rect-bar' &&
        p.part.nestingKind !== 'circular-arc' &&
        p.part.nestingKind !== 'accessory-rect',
    );

    const commonArgs = {
      thickness: grp.thickness,
      sheetL,
      sheetW,
      margin,
      gap,
      rectGap,
      usableL,
      usableW,
      packDir,
      coEdge: config.coEdge,
      laserMarkEnabled,
      rectParts,
      arcParts,
      accessoryParts,
      otherParts,
      tplCache,
    };

    const candidates: WorkingSheet[][] = [];
    const bothDirs: NestingPackDirectionType[] = ['bottom-to-top', 'left-to-right'];
    const pitchCache = new Map<string, number>();

    if (rotationMode === '0' || rotationMode === '90') {
      const fixedRot: 0 | 90 = rotationMode === '90' ? 90 : 0;
      for (const dir of bothDirs) {
        candidates.push(packFixedOrientation({ ...commonArgs, packDir: dir, fixedRot }));
      }
      candidates.push(
        packMaxRectsOrtho({
          thickness: grp.thickness,
          sheetL,
          sheetW,
          margin,
          gap,
          rectGap,
          coEdge: config.coEdge,
          laserMarkEnabled,
          parts: grp.parts,
          allowedAngles: [fixedRot],
          sortMode: 'maxside',
          heuristic: 'bottom-left',
          tplCache,
        }),
        packMaxRectsOrtho({
          thickness: grp.thickness,
          sheetL,
          sheetW,
          margin,
          gap,
          rectGap,
          coEdge: config.coEdge,
          laserMarkEnabled,
          parts: grp.parts,
          allowedAngles: [fixedRot],
          sortMode: 'area',
          heuristic: 'bssf',
          tplCache,
        }),
      );
    } else if (rotationMode === 'smart') {
      const hasCurvedOrAcc = arcParts.length > 0 || accessoryParts.length > 0;
      const smartCache: SmartPlanCache = { arcPlans: new Map(), accPairs: new Map() };
      candidates.push(
        packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: '0-90' }),
        packMaxRectsOrtho({
          thickness: grp.thickness,
          sheetL,
          sheetW,
          margin,
          gap,
          rectGap,
          coEdge: config.coEdge,
          laserMarkEnabled,
          parts: grp.parts,
          allowedAngles: [0, 90],
          sortMode: 'maxside',
          heuristic: 'bottom-left',
          tplCache,
        }),
        packSmartMultiAngleStrategy({ ...commonArgs, rectPreferRot: 0, smartCache }),
        packSmartMultiAngleStrategy({ ...commonArgs, rectPreferRot: 90, smartCache }),
      );
      if (!hasCurvedOrAcc) {
        candidates.push(
          packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: 0 }),
          packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: 90 }),
        );
        if (otherParts.length === 0 && rectParts.length >= 2) {
          candidates.push(
            packCrossItemNotchedRowStrategy({ ...commonArgs, pitchCache }),
            packHomogeneousBandStrategy({ ...commonArgs, pitchCache }),
          );
        }
      }
    } else {
      candidates.push(
        packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: 0 }),
        packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: 90 }),
        packFixedOrientation({ ...commonArgs, packDir: 'bottom-to-top', fixedRot: '0-90' }),
        packFixedOrientation({ ...commonArgs, packDir: 'left-to-right', fixedRot: '0-90' }),
        packMaxRectsOrtho({
          thickness: grp.thickness,
          sheetL,
          sheetW,
          margin,
          gap,
          rectGap,
          coEdge: config.coEdge,
          laserMarkEnabled,
          parts: grp.parts,
          allowedAngles: [0, 90],
          sortMode: 'maxside',
          heuristic: 'bottom-left',
          tplCache,
        }),
        packMaxRectsOrtho({
          thickness: grp.thickness,
          sheetL,
          sheetW,
          margin,
          gap,
          rectGap,
          coEdge: config.coEdge,
          laserMarkEnabled,
          parts: grp.parts,
          allowedAngles: [0, 90],
          sortMode: 'area',
          heuristic: 'bssf',
          tplCache,
        }),
      );
      if (arcParts.length === 0 && accessoryParts.length === 0 && otherParts.length === 0 && rectParts.length >= 2) {
        candidates.push(packHomogeneousBandStrategy({ ...commonArgs, pitchCache }));
      }
    }

    // Sắp các ứng viên đủ số chi tiết theo số tấm tăng dần; chỉ chạy validateWorkingSheets (đa giác 10 đoạn chuẩn) cho nhóm ít tấm nhất đạt hợp lệ
    const completeCandidates = candidates
      .filter((c) => c.reduce((s, sh) => s + sh.placements.length, 0) === grp.parts.length)
      .sort((a, b) => a.length - b.length);

    const topPool: WorkingSheet[][] = [];
    let bestValidSheets = Infinity;
    for (const c of completeCandidates) {
      if (c.length > bestValidSheets) break;
      if (validateWorkingSheets(c, margin, gap, config.coEdge)) {
        bestValidSheets = c.length;
        topPool.push(c);
      }
    }

    const poolToScore = topPool.length > 0 ? topPool : [candidates[0]];
    const scoredPool = poolToScore.map((c) => ({
      sheets: c,
      metrics: evaluateWorkingSheetsMetrics(
        c,
        sheetL,
        sheetW,
        config.coEdge,
        gap,
        remnantMinShortMm,
        remnantMinLongMm,
      ),
    }));
    scoredPool.sort((a, b) => compareWorkingSheetsMetrics(a.metrics, b.metrics));
    const chosenSheets: WorkingSheet[] = scoredPool[0].sheets;

    const totalSheetArea = sheetL * sheetW;
    let groupUsedArea = 0;
    let groupPartsCount = 0;

    chosenSheets.forEach((ws, idxInGroup) => {
      // Gắn lỗ đột & nét khắc MARK 1 lần duy nhất cho phương án chiến thắng
      finalizeSheetPlacements(ws, laserMarkEnabled);

      const util = Math.min(100, (ws.usedAreaMm2 / Math.max(1, totalSheetArea)) * 100);
      groupUsedArea += ws.usedAreaMm2;
      groupPartsCount += ws.placements.length;
      totalPartsPlaced += ws.placements.length;

      const remnantPlan = computeSheetRemnantPlan({
        sheetLength: ws.sheetLength,
        sheetWidth: ws.sheetWidth,
        placements: ws.placements,
        enabled: remnantCutEnabled,
        coEdge: config.coEdge,
        gap,
        minShortMm: remnantMinShortMm,
        minLongMm: remnantMinLongMm,
      });

      allSheets.push({
        sheetIndex: globalSheetNumber++,
        groupIndex: idxInGroup + 1,
        thickness: ws.thickness,
        sheetLength: ws.sheetLength,
        sheetWidth: ws.sheetWidth,
        placements: ws.placements,
        utilizationPct: Number(util.toFixed(1)),
        usedAreaMm2: Math.round(ws.usedAreaMm2),
        totalAreaMm2: Math.round(totalSheetArea),
        remnantPlan,
      });
    });

    const avgUtil =
      chosenSheets.length > 0
        ? Math.min(100, (groupUsedArea / (chosenSheets.length * totalSheetArea)) * 100)
        : 0;

    groupSummaries.push({
      thickness: grp.thickness,
      sheetCount: chosenSheets.length,
      partCount: groupPartsCount,
      avgUtilizationPct: Number(avgUtil.toFixed(1)),
    });
  }

  return {
    config: {
      ...config,
      sheetWidth: sheetW,
      sheetLength: sheetL,
      margin,
      gap,
      smartRotate: rotationMode === 'smart',
      rotationMode,
      packDirection: packDir,
      laserMarkEnabled,
      remnantCutEnabled,
      remnantMinShortMm,
      remnantMinLongMm,
    },
    sheets: allSheets,
    groupSummaries,
    oversizeAlerts: Array.from(oversizeMap.values()),
    totalPartsPlaced,
  };
}

// Re-export helpers nếu cần kiểm thử hoặc tái sử dụng
export { distancePointToPolygonEdges };
