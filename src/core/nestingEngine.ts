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
import {
  makeManualPartSignature,
  validatePartsNoCollisionOnSheet,
} from './nestingEditor';
import type {
  ComputedFlangeResult,
  FlatPart2D,
  ManualSheetLayoutsByThicknessMap,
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

/** Ngưỡng độ dày tối đa dùng chế độ Tôn cuộn (mm): t <= 1.5 mm dùng Tôn cuộn, t > 1.5 mm dùng Tôn tấm rời */
export const COIL_MAX_THICKNESS_MM = 1.5;
/** Khổ rộng Tôn cuộn mặc định (mm) */
export const DEFAULT_COIL_WIDTH_MM = 1200;
/** Chiều dài cắt tối đa 1 đoạn Tôn cuộn (mm) */
export const DEFAULT_COIL_MAX_LENGTH_MM = 6000;
/** Khổ Tôn tấm rời mặc định khi chưa chọn khổ tấm rời riêng (mm) */
export const DEFAULT_FLAT_SHEET_WIDTH_MM = 1250;
export const DEFAULT_FLAT_SHEET_LENGTH_MM = 3200;

export interface GroupSheetSpec {
  isCoil: boolean;
  sheetWidth: number;
  sheetLength: number;
}

/** Kiểm tra độ dày có thuộc nhóm Tôn cuộn (t <= 1.5 mm) hay không */
export function isCoilThickness(thickness: number): boolean {
  return Number.isFinite(thickness) && thickness <= COIL_MAX_THICKNESS_MM + 1e-6;
}

/** Tạo khóa độ dày chuẩn hóa cho bản đồ ghi đè khổ tôn theo độ dày (`${Number(thickness.toFixed(2))}`, VD "1.5", "2") */
export function makeThicknessSizeKey(thickness: number): string {
  return String(Number(thickness.toFixed(2)));
}

/**
 * Xác định chế độ (Tôn cuộn vs Tôn tấm rời) và khổ tôn áp dụng cho 1 nhóm độ dày:
 * - Nếu người dùng đã ghi đè thủ công trong `sheetSizeOverridesByThickness[thkKey]`: dùng đúng khổ đó,
 *   và `isCoil` chỉ bật khi `t <= 1.5 mm` VÀ chiều dài thực tế `>= 6000 mm`.
 * - Nếu chưa ghi đè thủ công: giữ mặc định tự tách (`t <= 1.5 mm` → Tôn cuộn `1200 × 6000`, `t > 1.5 mm` → Tôn tấm rời `1250 × 3200` / `830 × 3200`).
 */
export function resolveGroupSheetSpec(
  thickness: number,
  config: NestingSheetConfig,
): GroupSheetSpec {
  const thkKey = makeThicknessSizeKey(thickness);
  const manualOverride = config.sheetSizeOverridesByThickness?.[thkKey];
  if (
    manualOverride &&
    Number.isFinite(manualOverride.sheetWidth) &&
    Number.isFinite(manualOverride.sheetLength)
  ) {
    const ovW = Math.max(100, manualOverride.sheetWidth);
    const ovL = Math.max(100, manualOverride.sheetLength);
    return {
      isCoil: isCoilThickness(thickness) && ovL >= DEFAULT_COIL_MAX_LENGTH_MM,
      sheetWidth: ovW,
      sheetLength: ovL,
    };
  }

  const cfgW = Math.max(100, config.sheetWidth);
  const cfgL = Math.max(100, config.sheetLength);

  if (isCoilThickness(thickness)) {
    const coilW =
      cfgL >= DEFAULT_COIL_MAX_LENGTH_MM
        ? cfgW
        : Math.max(100, config.coilSheetWidth ?? DEFAULT_COIL_WIDTH_MM);
    return {
      isCoil: true,
      sheetWidth: coilW,
      sheetLength: DEFAULT_COIL_MAX_LENGTH_MM,
    };
  }

  if (cfgL < DEFAULT_COIL_MAX_LENGTH_MM) {
    return {
      isCoil: false,
      sheetWidth: cfgW,
      sheetLength: cfgL,
    };
  }

  const flatW = Math.max(100, config.flatSheetWidth ?? DEFAULT_FLAT_SHEET_WIDTH_MM);
  const flatL = Math.min(
    DEFAULT_COIL_MAX_LENGTH_MM - 1,
    Math.max(100, config.flatSheetLength ?? DEFAULT_FLAT_SHEET_LENGTH_MM),
  );
  return {
    isCoil: false,
    sheetWidth: flatW,
    sheetLength: flatL,
  };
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

/** Tạo khóa định danh ổn định cho từng tấm trong nhóm độ dày tôn (`${thickness}:${groupIndex}`) */
export function makeSheetOrientationKey(thickness: number, groupIndex: number): string {
  const thk = Number(thickness.toFixed(2));
  return `${thk}:${Math.max(1, Math.round(groupIndex))}`;
}

/** Tra chế độ xoay hiệu lực của 1 tấm tôn cụ thể (ưu tiên ghi đè riêng của tấm, mặc định theo config chung) */
export function resolveSheetRotationMode(
  config: NestingSheetConfig,
  thickness: number,
  groupIndex: number,
): { mode: NestingRotationMode; hasOverride: boolean; key: string } {
  const key = makeSheetOrientationKey(thickness, groupIndex);
  const defaultMode = resolveNestingRotationMode(config);
  const ov = config.sheetOrientationOverrides?.[key];
  if (ov === '0' || ov === '90' || ov === '0-90' || ov === 'smart') {
    return { mode: ov, hasOverride: ov !== defaultMode, key };
  }
  return { mode: defaultMode, hasOverride: false, key };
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
    coEdgeEligible: raw.part.nestingKind === 'rect-bar' && !raw.part.coEdgeBlocked && isOrtho,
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
  placements: NestedPartPlacement[];
  placementSpecs: PlacementSpecRecord[];
  occupied: OccupiedPolyRecord[];
  usedAreaMm2: number;
}

function createWorkingSheet(
  thickness: number,
  sheetLength: number,
  sheetWidth: number,
): WorkingSheet {
  return {
    thickness,
    sheetLength,
    sheetWidth,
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
  iters = 12,
): number {
  const shiftedB = dy === 0 ? ptsB : translatePts(ptsB, 0, dy);
  const shiftedBBox = dy === 0 ? bboxB : translateBBox(bboxB, 0, dy);
  let lo = 0;
  let hi = cleanCoord(bboxA.maxX - bboxB.minX + gap + 2);
  for (let iter = 0; iter < iters; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(shiftedB, mid, 0);
    const candBox = translateBBox(shiftedBBox, mid, 0);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return cleanCoord(hi + 0.05);
}

function findMinVerticalPitch(
  ptsA: Array<{ x: number; y: number }>,
  bboxA: PolygonBBox,
  ptsB: Array<{ x: number; y: number }>,
  bboxB: PolygonBBox,
  dx: number,
  gap: number,
  iters = 12,
): number {
  const shiftedB = dx === 0 ? ptsB : translatePts(ptsB, dx, 0);
  const shiftedBBox = dx === 0 ? bboxB : translateBBox(bboxB, dx, 0);
  let lo = 0;
  let hi = cleanCoord(bboxA.maxY - bboxB.minY + gap + 2);
  for (let iter = 0; iter < iters; iter++) {
    const mid = (lo + hi) / 2;
    const candB = translatePts(shiftedB, 0, mid);
    const candBox = translateBBox(shiftedBBox, 0, mid);
    if (polygonsIntersectOrCloserThan(ptsA, candB, gap, bboxA, candBox)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return cleanCoord(hi + 0.05);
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
  iters = 9,
): number {
  let lo = 0;
  let hi = cleanCoord(pairH + gap + 2);
  for (let iter = 0; iter < iters; iter++) {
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

type NestingPackDirectionType = 'left-to-right' | 'bottom-to-top';

interface SmartPlanCache {
  arcPlans: Map<string, ArcSinglePlan | ArcPairPlan | null>;
  accPairs: Map<string, AccPairPlan | null>;
  notchStepX: Map<string, number>;
  notchStepY: Map<string, number>;
}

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

interface AccPairPlan {
  tplA: RotatedTemplateCache;
  tplB: RotatedTemplateCache;
  dxB: number;
  dyB: number;
  pairW: number;
  pairH: number;
  area: number;
}

interface ColumnBlock {
  x: number;
  width: number;
  /** Bề rộng hữu dụng còn lại trên đỉnh khối ngang để khóa đơn điệu (hàng trên không dài hơn hàng dưới) */
  topWidth?: number;
  topY: number;
  baseKind: 'horiz' | 'vert' | 'arc' | 'acc' | 'other';
  isRectBlock: boolean;
  baseSourceItemIds: Set<string>;
}

interface SingleSheetBuilder {
  ws: WorkingSheet;
  blocks: ColumnBlock[];
  placedUids: Set<string>;
  curX: number;
  lastBlockIsRect: boolean;
}

interface RectPartGroup {
  templateKey: string;
  sourceItemId: string;
  parts: RawNestPart[];
  sample: RawNestPart;
  w0: number;
  h0: number;
  hasNotch: boolean;
  totalArea: number;
}

interface SingleSheetBuildCtx {
  thickness: number;
  sheetL: number;
  sheetW: number;
  /** true khi đang xếp cho nhóm Tôn cuộn (t <= 1.5 mm) */
  isCoilMode: boolean;
  margin: number;
  gap: number;
  rectGap: number;
  usableL: number;
  usableW: number;
  coEdge: boolean;
  laserMarkEnabled: boolean;
  effectiveMode: NestingRotationMode;
  tplCache: Map<string, RotatedTemplateCache>;
  smartCache: SmartPlanCache;
}

interface LayoutConcavityMetrics {
  concavityAreaMm2: number;
  concavityRatio: number;
  colRiseViolationMm: number;
  rowOverhangViolationMm: number;
  /** Số hố kẹp giữa 2 tường cao hơn (>= 40 mm rộng, lõm sâu > 100 mm so với cả trái lẫn phải) */
  trappedPitCount: number;
  /** Tổng diện tích các hố kẹp giữa (mm²) */
  trappedPitAreaMm2: number;
}

interface SingleSheetScore {
  fitsAllRemaining: boolean;
  wasteAreaMm2: number;
  xEndMm: number;
  floorPenalty: number;
  avgCenterYRatio: number;
  concavityAreaMm2: number;
  concavityRatio: number;
  colRiseViolationMm: number;
  rowOverhangViolationMm: number;
  trappedPitCount: number;
  trappedPitAreaMm2: number;
  remnantCount: number;
  stepPocketCount: number;
  bestRemnantShortSideMm: number;
  remnantSquareQuality: number;
  /** Tổng diện tích phôi thuộc nhóm kích thước lớn nhất hiện còn đặt trên tấm này (mm²) */
  anchorAreaPlacedMm2: number;
  /** Số nhóm (mục + quy cách) bị nhồi lắt nhắt (<= 5 thanh & chưa hết nhóm) gây chắp vá ở tấm giữa */
  patchworkPenalty: number;
}

function createSingleSheetBuilder(ctx: SingleSheetBuildCtx): SingleSheetBuilder {
  return {
    ws: createWorkingSheet(ctx.thickness, ctx.sheetL, ctx.sheetW),
    blocks: [],
    placedUids: new Set<string>(),
    curX: ctx.margin,
    lastBlockIsRect: true,
  };
}

function getNextBlockX(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, isRectBlock: boolean): number {
  if (b.blocks.length === 0) return ctx.margin;
  const gX = b.lastBlockIsRect && isRectBlock ? ctx.rectGap : ctx.gap;
  return cleanCoord(b.curX + gX);
}

function commitBlock(b: SingleSheetBuilder, blk: ColumnBlock): void {
  b.blocks.push(blk);
  const rightX = cleanCoord(blk.x + blk.width);
  if (rightX > b.curX) b.curX = rightX;
  b.lastBlockIsRect = blk.isRectBlock;
}

function addPartToBuilder(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  raw: RawNestPart,
  tpl: RotatedTemplateCache,
  x: number,
  y: number,
): void {
  recordPlacement(b.ws, raw, tpl, x, y, ctx.laserMarkEnabled);
  b.placedUids.add(raw.uid);
}

function getCachedNotchPitchX(
  prevTpl: RotatedTemplateCache,
  _prevKey: string,
  nextTpl: RotatedTemplateCache,
  _nextKey: string,
  dy: number,
  reqGap: number,
  cache: SmartPlanCache,
): number {
  const sigA = `${prevTpl.w.toFixed(1)}x${prevTpl.h.toFixed(1)}:${prevTpl.outerPts.length}:${Math.round(prevTpl.polyAreaMm2)}:${prevTpl.angleDeg}`;
  const sigB = `${nextTpl.w.toFixed(1)}x${nextTpl.h.toFixed(1)}:${nextTpl.outerPts.length}:${Math.round(nextTpl.polyAreaMm2)}:${nextTpl.angleDeg}`;
  const k = `${sigA}|${sigB}|${dy.toFixed(2)}|${reqGap.toFixed(2)}`;
  const hit = cache.notchStepX.get(k);
  if (hit !== undefined) return hit;
  const val = findMinHorizontalPitch(
    prevTpl.outerPts,
    prevTpl.outerBBox,
    nextTpl.outerPts,
    nextTpl.outerBBox,
    dy,
    reqGap,
    12,
  );
  cache.notchStepX.set(k, val);
  return val;
}

function getCachedNotchPitchY(
  prevTpl: RotatedTemplateCache,
  _prevKey: string,
  nextTpl: RotatedTemplateCache,
  _nextKey: string,
  dx: number,
  reqGap: number,
  cache: SmartPlanCache,
): number {
  const sigA = `${prevTpl.w.toFixed(1)}x${prevTpl.h.toFixed(1)}:${prevTpl.outerPts.length}:${Math.round(prevTpl.polyAreaMm2)}:${prevTpl.angleDeg}`;
  const sigB = `${nextTpl.w.toFixed(1)}x${nextTpl.h.toFixed(1)}:${nextTpl.outerPts.length}:${Math.round(nextTpl.polyAreaMm2)}:${nextTpl.angleDeg}`;
  const k = `${sigA}|${sigB}|${dx.toFixed(2)}|${reqGap.toFixed(2)}`;
  const hit = cache.notchStepY.get(k);
  if (hit !== undefined) return hit;
  const val = findMinVerticalPitch(
    prevTpl.outerPts,
    prevTpl.outerBBox,
    nextTpl.outerPts,
    nextTpl.outerBBox,
    dx,
    reqGap,
    12,
  );
  cache.notchStepY.set(k, val);
  return val;
}

function groupRectParts(
  rectParts: RawNestPart[],
  tplCache: Map<string, RotatedTemplateCache>,
): RectPartGroup[] {
  const map = new Map<string, RawNestPart[]>();
  for (const rp of rectParts) {
    const list = map.get(rp.templateKey);
    if (list) list.push(rp);
    else map.set(rp.templateKey, [rp]);
  }
  const groups: RectPartGroup[] = [];
  for (const [templateKey, parts] of map.entries()) {
    const sample = parts[0];
    const t0 = getRotatedTemplate(sample, 0, tplCache);
    groups.push({
      templateKey,
      sourceItemId: sample.sourceItemId,
      parts: [...parts],
      sample,
      w0: t0.w,
      h0: t0.h,
      hasNotch: t0.polyAreaMm2 < t0.w * t0.h - 200,
      totalArea: parts.reduce((s, p) => s + p.areaMm2, 0),
    });
  }
  return groups;
}

/** Khóa hình học chuẩn hóa theo (dài × rộng × khuyết ngàm) để gom đồng nhất các thanh cùng loại (VD outer-1 + outer-2, inner-1 + inner-2) */
function makeRectGeomKey(normW: number, normH: number, hasNotch: boolean): string {
  const longSide = Math.max(normW, normH);
  const shortSide = Math.min(normW, normH);
  return `${Math.round(longSide * 2)}x${Math.round(shortSide * 2)}:${hasNotch ? 'N' : 'R'}`;
}

/** Gom các thanh chữ nhật theo cùng hình học biên ngoài (phục vụ đóng khối đồng nhất & đếm chính xác số thanh còn lại trên Tôn cuộn) */
function groupRectPartsByGeom(
  rectParts: RawNestPart[],
  tplCache: Map<string, RotatedTemplateCache>,
): RectPartGroup[] {
  const map = new Map<string, RawNestPart[]>();
  for (const rp of rectParts) {
    const t0 = getRotatedTemplate(rp, 0, tplCache);
    const hasNotch = t0.polyAreaMm2 < t0.w * t0.h - 200;
    const gKey = makeRectGeomKey(t0.w, t0.h, hasNotch);
    const list = map.get(gKey);
    if (list) list.push(rp);
    else map.set(gKey, [rp]);
  }
  const groups: RectPartGroup[] = [];
  for (const [geomKey, parts] of map.entries()) {
    const sample = parts[0];
    const t0 = getRotatedTemplate(sample, 0, tplCache);
    groups.push({
      templateKey: geomKey,
      sourceItemId: sample.sourceItemId,
      parts: [...parts],
      sample,
      w0: t0.w,
      h0: t0.h,
      hasNotch: t0.polyAreaMm2 < t0.w * t0.h - 200,
      totalArea: parts.reduce((s, p) => s + p.areaMm2, 0),
    });
  }
  return groups;
}

/**
 * Sắp xếp nhóm thanh chữ nhật theo quy tắc toàn lô "Lớn trước – Nhỏ sau":
 * ưu tiên chiều dài đơn chiếc (`w0`) → diện tích đơn chiếc (`sample.areaMm2`) → bề rộng (`h0`) → tổng diện tích nhóm.
 * Tuyệt đối không khóa theo số Mục (`#1, #2, #3`) để tránh phôi nhỏ ở Mục #1 chiếm Tấm #1.
 */
function compareRectGroupLargeFirst(a: RectPartGroup, b: RectPartGroup): number {
  if (Math.abs(b.w0 - a.w0) > 15) return b.w0 - a.w0;
  const singleAreaDiff = b.sample.areaMm2 - a.sample.areaMm2;
  if (Math.abs(singleAreaDiff) > 500) return singleAreaDiff;
  if (Math.abs(b.h0 - a.h0) > 1) return b.h0 - a.h0;
  return b.totalArea - a.totalArea;
}

interface LargeAnchorContext {
  anchorUids: Set<string>;
  maxW: number;
  minW: number;
  hasStratifiedSizes: boolean;
  remainingCountByItemGeom: Map<string, number>;
}

/**
 * Xác định nhóm phôi lớn nhất cần neo nền từ các tấm đầu trên rổ `remaining`:
 * chỉ kích hoạt khi có phân tầng kích thước rõ rệt (`maxW >= minW * 1.25` và chênh `>= 150 mm`).
 */
function extractLargeAnchorContext(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): LargeAnchorContext {
  let maxW = 0;
  let minW = Infinity;
  const rectEntries: Array<{ rp: RawNestPart; w0: number; itemGeomKey: string }> = [];
  const remainingCountByItemGeom = new Map<string, number>();

  for (const rp of remaining) {
    if (rp.part.nestingKind !== 'rect-bar' || rp.part.coEdgeBlocked) continue;
    const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
    const hasNotch = t0.polyAreaMm2 < t0.w * t0.h - 200;
    const gKey = makeRectGeomKey(t0.w, t0.h, hasNotch);
    const itemGeomKey = `${rp.sourceItemId}|${gKey}`;
    remainingCountByItemGeom.set(
      itemGeomKey,
      (remainingCountByItemGeom.get(itemGeomKey) ?? 0) + 1,
    );
    if (t0.w > maxW) maxW = t0.w;
    if (t0.w < minW) minW = t0.w;
    rectEntries.push({ rp, w0: t0.w, itemGeomKey });
  }

  const hasStratifiedSizes =
    rectEntries.length >= 2 &&
    Number.isFinite(minW) &&
    maxW >= minW * 1.25 &&
    maxW - minW >= 150;

  const anchorUids = new Set<string>();
  if (hasStratifiedSizes) {
    const sheetArea = ctx.sheetL * ctx.sheetW;
    // Sắp giảm dần theo w0 để tìm bậc lớn nhất có tổng diện tích tích lũy đủ mở khối neo (>= 25% tấm)
    const sortedByW = [...rectEntries].sort((a, b) => b.w0 - a.w0);
    let cumArea = 0;
    let effMaxW = maxW;
    for (const e of sortedByW) {
      cumArea += e.rp.areaMm2;
      effMaxW = e.w0;
      if (cumArea >= sheetArea * 0.25) break;
    }
    // Chỉ giữ kỷ luật neo khi bậc hiệu lực effMaxW vẫn lớn hơn rõ rệt so với phôi nhỏ nhất còn lại
    if (effMaxW >= minW * 1.22 && effMaxW - minW >= 120) {
      const threshold = effMaxW * 0.88;
      for (const e of rectEntries) {
        if (e.w0 >= threshold) {
          anchorUids.add(e.rp.uid);
        }
      }
    }
  }

  return {
    anchorUids,
    maxW,
    minW: Number.isFinite(minW) ? minW : 0,
    hasStratifiedSizes: hasStratifiedSizes && anchorUids.size > 0,
    remainingCountByItemGeom,
  };
}

/**
 * Đo mức neo phôi lớn (`anchorAreaPlacedMm2`) và mức chắp vá nhiều mẩu lẻ (`patchworkPenalty`) của 1 tấm ứng viên.
 */
function computeBatchSheetMetrics(
  b: SingleSheetBuilder,
  anchorCtx: LargeAnchorContext,
  fitsAllRemaining: boolean,
  ctx: SingleSheetBuildCtx,
): { anchorAreaPlacedMm2: number; patchworkPenalty: number } {
  let anchorAreaPlacedMm2 = 0;
  const placedCountByItemGeom = new Map<string, number>();

  for (const sp of b.ws.placementSpecs) {
    const rp = sp.raw;
    if (anchorCtx.anchorUids.has(rp.uid)) {
      anchorAreaPlacedMm2 += rp.areaMm2;
    }
    if (!fitsAllRemaining && rp.part.nestingKind === 'rect-bar' && !rp.part.coEdgeBlocked) {
      const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
      const hasNotch = t0.polyAreaMm2 < t0.w * t0.h - 200;
      const gKey = makeRectGeomKey(t0.w, t0.h, hasNotch);
      const itemGeomKey = `${rp.sourceItemId}|${gKey}`;
      placedCountByItemGeom.set(itemGeomKey, (placedCountByItemGeom.get(itemGeomKey) ?? 0) + 1);
    }
  }

  let patchworkPenalty = 0;
  if (!fitsAllRemaining) {
    let tinyFragmentGroups = 0;
    for (const [k, cnt] of placedCountByItemGeom.entries()) {
      const totalRem = anchorCtx.remainingCountByItemGeom.get(k) ?? cnt;
      // Chỉ coi là chắp vá nếu nhồi <= 5 thanh lẻ MÀ vẫn còn dư thanh cùng loại chưa xếp hết
      if (cnt <= 5 && cnt < totalRem) {
        tinyFragmentGroups++;
      }
    }
    // Phạt mạnh khi có nhóm nhồi lẻ rời rạc (đặc biệt >= 2 nhóm lẻ chắp vá trên 1 tấm giữa)
    if (tinyFragmentGroups >= 2) {
      patchworkPenalty = tinyFragmentGroups * 2;
    } else if (tinyFragmentGroups === 1 && placedCountByItemGeom.size >= 3) {
      patchworkPenalty = 1;
    }
  }

  return { anchorAreaPlacedMm2, patchworkPenalty };
}

function canFitAtAngle(
  tpl: RotatedTemplateCache,
  usableL: number,
  usableW: number,
): boolean {
  return tpl.w <= usableL + SHEET_BOUND_EPS && tpl.h <= usableW + SHEET_BOUND_EPS;
}

/**
 * Đặt nhóm thanh chữ nhật theo hướng đứng `90°` thành các tầng đứng đều bám sát đáy `Y = 0`.
 * Trả về số thanh đã đặt được từ đầu mảng `parts`.
 */
function placeRectPartsVerticalClean(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  parts: RawNestPart[],
  maxColsLimit?: number,
): number {
  if (parts.length === 0) return 0;
  const sample = parts[0];
  const tpl90 = getRotatedTemplate(sample, 90, ctx.tplCache);
  if (!canFitAtAngle(tpl90, ctx.usableL, ctx.usableW)) return 0;

  const g = ctx.rectGap;
  const startX = getNextBlockX(b, ctx, true);
  const availW = cleanCoord(ctx.sheetL - ctx.margin - startX);
  if (availW + SHEET_BOUND_EPS < tpl90.w) return 0;

  const tiers = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl90.h + g)));
  const maxColsFit = Math.floor((availW + g + SHEET_BOUND_EPS) / (tpl90.w + g));
  const colsNeeded = Math.ceil(parts.length / tiers);
  const colsToUse = Math.min(
    colsNeeded,
    maxColsFit,
    maxColsLimit !== undefined ? Math.max(0, maxColsLimit) : Infinity,
  );
  if (colsToUse <= 0) return 0;

  const totalToPlace = Math.min(parts.length, colsToUse * tiers);
  const fullColsCount = Math.floor(totalToPlace / tiers);
  const remInLastCol = totalToPlace % tiers;

  let placed = 0;
  let colX = startX;

  // Khối các cột đầy tầng (đỉnh phẳng đồng nhất)
  if (fullColsCount > 0) {
    const blockStartX = colX;
    let blockMaxX = blockStartX;
    let blockTopY = ctx.margin;
    const itemIds = new Set<string>();

    for (let c = 0; c < fullColsCount; c++) {
      let curY = ctx.margin;
      for (let t = 0; t < tiers; t++) {
        const rp = parts[placed];
        addPartToBuilder(b, ctx, rp, tpl90, colX, curY);
        itemIds.add(rp.sourceItemId);
        placed++;
        blockTopY = Math.max(blockTopY, cleanCoord(curY + tpl90.h));
        curY = cleanCoord(curY + tpl90.h + g);
      }
      blockMaxX = Math.max(blockMaxX, cleanCoord(colX + tpl90.w));
      colX = cleanCoord(colX + tpl90.w + g);
    }

    if (placed > 0) {
      commitBlock(b, {
        x: blockStartX,
        width: cleanCoord(blockMaxX - blockStartX),
        topY: blockTopY,
        baseKind: 'vert',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });
    }
  }

  // Cột cuối bán phần (vẫn bám đáy Y = 0)
  if (remInLastCol > 0 && placed < totalToPlace) {
    const partialX = getNextBlockX(b, ctx, true);
    if (partialX + tpl90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
      let curY = ctx.margin;
      let partialTopY = ctx.margin;
      let partialCount = 0;
      const itemIds = new Set<string>();

      for (let t = 0; t < remInLastCol && placed < totalToPlace; t++) {
        const rp = parts[placed];
        addPartToBuilder(b, ctx, rp, tpl90, partialX, curY);
        itemIds.add(rp.sourceItemId);
        placed++;
        partialCount++;
        partialTopY = Math.max(partialTopY, cleanCoord(curY + tpl90.h));
        curY = cleanCoord(curY + tpl90.h + g);
      }

      if (partialCount > 0) {
        commitBlock(b, {
          x: partialX,
          width: tpl90.w,
          topY: partialTopY,
          baseKind: 'vert',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
      }
    }
  }

  return placed;
}

/**
 * Đặt nhóm thanh chữ nhật theo hướng ngang `0°` thành các khối cột sạch bám sát đáy `Y = 0`.
 * Nếu `fullColsOnly = true`, chỉ đóng các cột đầy để phần dư xử lý gọn sau.
 */
function placeRectPartsHorizontalClean(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  parts: RawNestPart[],
  fullColsOnly = false,
): number {
  if (parts.length === 0) return 0;
  const sample = parts[0];
  const tpl0 = getRotatedTemplate(sample, 0, ctx.tplCache);
  if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) return 0;

  const g = ctx.rectGap;
  const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
  const fullCols = Math.floor(parts.length / perCol);
  const remCount = fullColsOnly ? 0 : parts.length % perCol;

  let placed = 0;

  for (let c = 0; c < fullCols; c++) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
    let curY = ctx.margin;
    let colTopY = ctx.margin;
    let colCount = 0;
    const itemIds = new Set<string>();

    for (let r = 0; r < perCol && placed < parts.length; r++) {
      const rp = parts[placed];
      addPartToBuilder(b, ctx, rp, tpl0, colX, curY);
      itemIds.add(rp.sourceItemId);
      placed++;
      colCount++;
      colTopY = Math.max(colTopY, cleanCoord(curY + tpl0.h));
      curY = cleanCoord(curY + tpl0.h + g);
    }

    if (colCount > 0) {
      commitBlock(b, {
        x: colX,
        width: tpl0.w,
        topY: colTopY,
        baseKind: 'horiz',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });
    } else {
      break;
    }
  }

  if (remCount > 0 && placed < parts.length) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + tpl0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
      let curY = ctx.margin;
      let colTopY = ctx.margin;
      let colCount = 0;
      const itemIds = new Set<string>();

      for (let r = 0; r < remCount && placed < parts.length; r++) {
        const rp = parts[placed];
        addPartToBuilder(b, ctx, rp, tpl0, colX, curY);
        itemIds.add(rp.sourceItemId);
        placed++;
        colCount++;
        colTopY = Math.max(colTopY, cleanCoord(curY + tpl0.h));
        curY = cleanCoord(curY + tpl0.h + g);
      }

      if (colCount > 0) {
        commitBlock(b, {
          x: colX,
          width: tpl0.w,
          topY: colTopY,
          baseKind: 'horiz',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
      }
    }
  }

  return placed;
}

/**
 * Thử đặt nhóm thanh ngang `0°` lên dải trống phẳng phía trên các khối cột đã đóng.
 * Khóa cứng 3 rào chắn:
 *  1) Chỉ đặt ngang `0°` lên đỉnh (cấm tuyệt đối đặt đứng lên lưng ngang).
 *  2) Không thò đuôi vượt quá vách phải khối cột (`x + w <= blk.x + blk.width`).
 *  3) Không xé đôi mục tụt tầng giữa tấm: chỉ nhận nếu cùng bề rộng khối (`|w - blk.width| <= 10`),
 *     HOẶC 100% số thanh còn lại của nhóm lọt trọn vào dải trống trên đỉnh khối,
 *     HOẶC cuối tấm không còn chỗ mở cột mới cho nhóm đó.
 */
function tryFillTopStripHorizClean(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  parts: RawNestPart[],
  allowStandFallbackOnSheet: boolean,
): number {
  if (parts.length === 0) return 0;
  const sample = parts[0];
  const tpl0 = getRotatedTemplate(sample, 0, ctx.tplCache);
  if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) return 0;

  const g = ctx.rectGap;
  const nextX = getNextBlockX(b, ctx, true);
  const canOpenHorizCol = nextX + tpl0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS;
  const tpl90 = getRotatedTemplate(sample, 90, ctx.tplCache);
  const canOpenVertCol =
    allowStandFallbackOnSheet &&
    canFitAtAngle(tpl90, ctx.usableL, ctx.usableW) &&
    nextX + tpl90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS;
  const isAtSheetEnd = !canOpenHorizCol && !canOpenVertCol;

  let placed = 0;

  // Thử đặt lên các khối cột có sẵn (ưu tiên khối cùng bề rộng / khối đứng bám đáy có dải đỉnh rộng)
  // Đồng thời hỗ trợ gộp dải đỉnh phẳng liên tiếp của các khối đứng cùng cao độ topY!
  interface TopStripSpan {
    x: number;
    width: number;
    topY: number;
    baseKind: ColumnBlock['baseKind'];
    blocksRef: ColumnBlock[];
  }

  const spans: TopStripSpan[] = [];
  for (let i = 0; i < b.blocks.length; i++) {
    const blk = b.blocks[i];
    if (blk.baseKind !== 'horiz' && blk.baseKind !== 'vert') continue;
    // Nếu nhiều khối đứng liên tiếp có cùng topY (sai số <= 0.5 mm), hoặc đơn điệu giảm nhẹ <= 25 mm
    // mà thanh ngang vẫn đặt lọt gọn ở cao độ prev.topY, gộp mặt phẳng đỉnh liền mạch (không tạo bậc dâng giữa tấm)
    const prev = spans[spans.length - 1];
    const sameRoofLevel = prev && Math.abs(prev.topY - blk.topY) <= 0.5;
    const smoothStepDownRoof =
      prev &&
      prev.topY > blk.topY + 0.5 &&
      prev.topY - blk.topY <= 25 &&
      prev.topY + g + tpl0.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS;
    if (
      prev &&
      prev.baseKind === 'vert' &&
      blk.baseKind === 'vert' &&
      (sameRoofLevel || smoothStepDownRoof) &&
      Math.abs(blk.x - (prev.x + prev.width) - g) <= 0.5
    ) {
      prev.width = cleanCoord(blk.x + blk.width - prev.x);
      prev.blocksRef.push(blk);
    } else {
      spans.push({
        x: blk.x,
        width: blk.baseKind === 'horiz' ? (blk.topWidth ?? blk.width) : blk.width,
        topY: blk.topY,
        baseKind: blk.baseKind,
        blocksRef: [blk],
      });
    }
  }

  // Sắp xếp ưu tiên khối đứng bám đáy theo thứ tự Trái → Phải (tránh phủ dải trần bên phải cao vọt hơn bên trái),
  // sau đó mới tới khối ngang có bề rộng khớp sát nhất
  spans.sort((a, bSpan) => {
    const aVert = a.baseKind === 'vert' ? 0 : 1;
    const bVert = bSpan.baseKind === 'vert' ? 0 : 1;
    if (aVert !== bVert) return aVert - bVert;
    if (aVert === 0) return a.x - bSpan.x;
    return Math.abs(a.width - tpl0.w) - Math.abs(bSpan.width - tpl0.w) || a.x - bSpan.x;
  });

  for (const sp of spans) {
    const remain = parts.length - placed;
    if (remain <= 0) break;
    if (tpl0.w > sp.width + SHEET_BOUND_EPS) continue;

    const startY = cleanCoord(sp.topY + g);
    const availH = cleanCoord(ctx.sheetW - ctx.margin - startY);
    if (availH + SHEET_BOUND_EPS < tpl0.h) continue;

    // Khối cột ngang: khóa perRow = 1 (bám sát mép trái sp.x) để giữ 1 trục minX đồng bộ Cắt Trùng Đường & gom tôn thừa vuông vắn góc Trên-Phải
    const perRow =
      sp.baseKind === 'horiz'
        ? 1
        : Math.max(1, Math.floor((sp.width + g + SHEET_BOUND_EPS) / (tpl0.w + g)));
    const rowsFit = Math.max(0, Math.floor((availH + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
    const capacity = perRow * rowsFit;
    if (capacity <= 0) continue;

    const sameWidth = sp.baseKind === 'horiz' && Math.abs(sp.width - tpl0.w) <= 10;
    const fitsAllRemaining = remain <= capacity;
    const onFlatVertRoof = sp.baseKind === 'vert' && fitsAllRemaining;

    if (!sameWidth && !fitsAllRemaining && !onFlatVertRoof && !isAtSheetEnd) {
      continue;
    }

    let curY = startY;
    let newTopY = sp.topY;
    let placedOnSpan = 0;
    for (let r = 0; r < rowsFit && placed < parts.length; r++) {
      let curX = sp.x;
      let rowPlaced = 0;
      for (let c = 0; c < perRow && placed < parts.length; c++) {
        const rp = parts[placed];
        if (!canPlaceWithoutCollision(b.ws, tpl0, curX, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          break;
        }
        addPartToBuilder(b, ctx, rp, tpl0, curX, curY);
        placed++;
        rowPlaced++;
        placedOnSpan++;
        newTopY = Math.max(newTopY, cleanCoord(curY + tpl0.h));
        curX = cleanCoord(curX + tpl0.w + g);
      }
      if (rowPlaced === 0) break;
      curY = cleanCoord(curY + tpl0.h + g);
    }

    for (const blk of sp.blocksRef) {
      blk.topY = Math.max(blk.topY, newTopY);
      if (placedOnSpan > 0 && blk.baseKind === 'horiz') {
        blk.topWidth = Math.min(blk.topWidth ?? blk.width, tpl0.w);
      }
    }
  }

  return placed;
}

/**
 * [KHÓA CHỐNG HỒI QUY LỒNG NGÀM — TRỤC NGANG]:
 * Ghép chuỗi liên hoàn cả hàng (`0° → 180° → 0° → 180° → ...`) cho các thanh có ngàm khuyết
 * (Bích V trong chữ T, vát 45° Bích V ngoài, V8, V5 EI...) VÀ cho phép lồng chéo giữa 2 mục khác nhau
 * khi CÙNG BỀ RỘNG (`|normH_1 - normH_2| <= 0.5 mm`) trên cùng hàng Y bằng đa giác thật.
 * Tuyệt đối KHÔNG đóng hộp cặp rời `[0°+180°]` gây khe hở chữ Z giữa các cặp!
 */
function placeNotchChainHorizBlocks(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  notchParts: RawNestPart[],
  maxBarsPerRow = Infinity,
): Set<string> {
  const placedUids = new Set<string>();
  if (notchParts.length === 0) return placedUids;

  const effGap = ctx.rectGap;

  // Gom các thanh khuyết ngàm theo CÙNG BỀ RỘNG cánh `normH` (sai số <= 0.5 mm)
  const stripBuckets = new Map<number, RawNestPart[]>();
  for (const rp of notchParts) {
    const hKey = Math.round(rp.normH * 2) / 2;
    const list = stripBuckets.get(hKey);
    if (list) list.push(rp);
    else stripBuckets.set(hKey, [rp]);
  }

  // Xếp băng rộng lớn trước
  const sortedStrips = Array.from(stripBuckets.entries()).sort((a, bS) => bS[0] - a[0]);

  for (const [, stripParts] of sortedStrips) {
    // Nhóm theo templateKey bên trong băng cùng bề rộng (sắp dài nhất trước để các hàng đầy đều nhau)
    const pool = [...stripParts].sort(
      (a, bP) => bP.normW - a.normW || a.templateKey.localeCompare(bP.templateKey),
    );
    const used = new Set<string>();

    const sample0 = getRotatedTemplate(pool[0], 0, ctx.tplCache);
    const sample180 = getRotatedTemplate(pool[0], 180, ctx.tplCache);
    if (!canFitAtAngle(sample0, ctx.usableL, ctx.usableW)) continue;

    // Chọn độ lệch dọc stagger tối ưu (0 khi coEdge/gap=0; khi gap>0 thử cả 2 chiều: 180° dịch lên +stag HOẶC 0° dịch lên +stag)
    let yOff0 = 0;
    let yOff180 = 0;
    const baseDx = getCachedNotchPitchX(
      sample0,
      pool[0].templateKey,
      sample180,
      pool[0].templateKey,
      0,
      effGap,
      ctx.smartCache,
    );
    if (effGap > 0 && sample0.h + effGap + 0.05 <= ctx.usableW + SHEET_BOUND_EPS) {
      const candStagger = cleanCoord(effGap + 0.05);
      const stagPosDx = getCachedNotchPitchX(
        sample0,
        pool[0].templateKey,
        sample180,
        pool[0].templateKey,
        candStagger,
        effGap,
        ctx.smartCache,
      );
      const stagNegDx = getCachedNotchPitchX(
        sample0,
        pool[0].templateKey,
        sample180,
        pool[0].templateKey,
        -candStagger,
        effGap,
        ctx.smartCache,
      );
      if (stagPosDx <= stagNegDx && stagPosDx < baseDx - 3) {
        yOff180 = candStagger;
      } else if (stagNegDx < baseDx - 3) {
        yOff0 = candStagger;
      }
    }

    const rowHeight = cleanCoord(sample0.h + Math.max(yOff0, yOff180));
    const partGeomKey = (p: RawNestPart) => `${Math.round(p.normW * 2)}x${Math.round(p.normH * 2)}`;

    // Đóng từng Khối cột chuỗi liên hoàn bám đáy Y = 0
    while (used.size < pool.length) {
      const startX = getNextBlockX(b, ctx, true);
      const maxRowX = cleanCoord(ctx.sheetL - ctx.margin);
      if (maxRowX - startX + SHEET_BOUND_EPS < Math.min(...pool.filter((p) => !used.has(p.uid)).map((p) => p.normW))) {
        break;
      }

      let curY = ctx.margin;
      let blockMaxRightX = startX;
      let blockTopY = ctx.margin;
      let blockCount = 0;
      const itemIds = new Set<string>();

      const rowsAvail = Math.max(
        1,
        Math.floor((ctx.usableW + effGap + SHEET_BOUND_EPS) / (rowHeight + effGap)),
      );
      const countByGeom = new Map<string, number>();
      for (const p of pool) {
        if (!used.has(p.uid)) {
          const gk = partGeomKey(p);
          countByGeom.set(gk, (countByGeom.get(gk) ?? 0) + 1);
        }
      }
      const multiKeyStrip = countByGeom.size > 1;
      const quotaByGeom = new Map<string, number>();
      if (multiKeyStrip) {
        for (const [k, cnt] of countByGeom.entries()) {
          quotaByGeom.set(k, Math.max(1, Math.ceil(cnt / rowsAvail)));
        }
      }

      while (used.size < pool.length && curY + rowHeight <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
        // Chọn thanh mở đầu hàng: ưu tiên thanh dài nhất còn lại vừa với [startX..maxRowX]
        const firstPart = pool.find(
          (p) => !used.has(p.uid) && startX + p.normW <= maxRowX + SHEET_BOUND_EPS,
        );
        if (!firstPart) break;

        const firstTpl = getRotatedTemplate(firstPart, 0, ctx.tplCache);
        const firstY = cleanCoord(curY + yOff0);
        if (!canPlaceWithoutCollision(b.ws, firstTpl, startX, firstY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          break;
        }

        addPartToBuilder(b, ctx, firstPart, firstTpl, startX, firstY);
        used.add(firstPart.uid);
        placedUids.add(firstPart.uid);
        itemIds.add(firstPart.sourceItemId);
        blockCount++;

        const firstGeom = partGeomKey(firstPart);
        const usedInRowByGeom = new Map<string, number>();
        usedInRowByGeom.set(firstGeom, 1);

        let prevPart = firstPart;
        let prevGeom = firstGeom;
        let prevTpl = firstTpl;
        let prevX = startX;
        let prevY = firstY;
        let prevAng: 0 | 180 = 0;
        let rowRightX = cleanCoord(startX + firstTpl.w);
        let rowTopY = cleanCoord(firstY + firstTpl.h);
        let barsInRow = 1;

        // Nối chuỗi liên hoàn cả hàng: 0° → 180° → 0° → 180° → ... (cho phép lồng chéo mục khác cùng bề rộng!)
        while (barsInRow < maxBarsPerRow && used.size < pool.length) {
          const nextAng: 0 | 180 = prevAng === 0 ? 180 : 0;
          const nextY: number = cleanCoord(curY + (nextAng === 180 ? yOff180 : yOff0));
          const dyRel = cleanCoord(nextY - prevY);

          const seenGeoms = new Set<string>();
          let bestNext: {
            part: RawNestPart;
            geomKey: string;
            tpl: RotatedTemplateCache;
            x: number;
            y: number;
            ang: 0 | 180;
            savingMm: number;
            sameKey: boolean;
            withinQuota: boolean;
          } | null = null;

          for (const cand of pool) {
            if (used.has(cand.uid)) continue;
            const candGeom = partGeomKey(cand);
            if (seenGeoms.has(candGeom)) continue;
            seenGeoms.add(candGeom);

            const sameKey = candGeom === prevGeom;
            const quota = quotaByGeom.get(candGeom) ?? Infinity;
            const usedThisRow = usedInRowByGeom.get(candGeom) ?? 0;
            const withinQuota = !multiKeyStrip || usedThisRow < quota;

            const candTpl = getRotatedTemplate(cand, nextAng, ctx.tplCache);
            const pitchX = getCachedNotchPitchX(
              prevTpl,
              prevPart.templateKey,
              candTpl,
              cand.templateKey,
              dyRel,
              effGap,
              ctx.smartCache,
            );
            const candX = cleanCoord(prevX + pitchX);
            if (candX + candTpl.w > maxRowX + SHEET_BOUND_EPS) continue;

            const savingMm = cleanCoord(prevTpl.w + effGap - pitchX);
            if (
              !sameKey &&
              savingMm <= 2 &&
              !(blockMaxRightX > startX && candX + candTpl.w <= blockMaxRightX + SHEET_BOUND_EPS)
            ) {
              continue;
            }

            if (
              canPlaceWithoutCollision(
                b.ws,
                candTpl,
                candX,
                nextY,
                ctx.margin,
                ctx.gap,
                ctx.coEdge,
                true,
              )
            ) {
              const isBetter =
                !bestNext ||
                (withinQuota && !bestNext.withinQuota) ||
                (withinQuota === bestNext.withinQuota &&
                  ((sameKey && !bestNext.sameKey) ||
                    (sameKey === bestNext.sameKey &&
                      (savingMm > bestNext.savingMm + 0.5 ||
                        (Math.abs(savingMm - bestNext.savingMm) <= 0.5 && candTpl.w > bestNext.tpl.w)))));
              if (isBetter) {
                bestNext = {
                  part: cand,
                  geomKey: candGeom,
                  tpl: candTpl,
                  x: candX,
                  y: nextY,
                  ang: nextAng,
                  savingMm,
                  sameKey,
                  withinQuota,
                };
              }
            }
          }

          if (!bestNext) break;
          // Khi đang chia đều nhiều mục trên hàng và không còn ứng viên trong quota, dừng hàng để sang hàng kế tiếp cân bằng đều!
          if (multiKeyStrip && !bestNext.withinQuota) break;

          addPartToBuilder(b, ctx, bestNext.part, bestNext.tpl, bestNext.x, bestNext.y);
          used.add(bestNext.part.uid);
          placedUids.add(bestNext.part.uid);
          itemIds.add(bestNext.part.sourceItemId);
          usedInRowByGeom.set(
            bestNext.geomKey,
            (usedInRowByGeom.get(bestNext.geomKey) ?? 0) + 1,
          );
          blockCount++;
          barsInRow++;

          prevPart = bestNext.part;
          prevGeom = bestNext.geomKey;
          prevTpl = bestNext.tpl;
          prevX = bestNext.x;
          prevY = bestNext.y;
          prevAng = bestNext.ang;
          rowRightX = Math.max(rowRightX, cleanCoord(bestNext.x + bestNext.tpl.w));
          rowTopY = Math.max(rowTopY, cleanCoord(bestNext.y + bestNext.tpl.h));
        }

        blockMaxRightX = Math.max(blockMaxRightX, rowRightX);
        blockTopY = Math.max(blockTopY, rowTopY);
        curY = cleanCoord(rowTopY + effGap);
      }

      if (blockCount > 0) {
        commitBlock(b, {
          x: startX,
          width: cleanCoord(blockMaxRightX - startX),
          topY: blockTopY,
          baseKind: 'horiz',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
      } else {
        break;
      }
    }
  }

  return placedUids;
}

/**
 * [KHÓA CHỐNG HỒI QUY LỒNG NGÀM — TRỤC ĐỨNG]:
 * Ghép chuỗi liên hoàn cả cột đứng (`90° → 270° → 90° → 270° → ...`) bám sát đáy `Y = 0`
 * (cho phép lồng chéo giữa 2 mục khác nhau khi CÙNG BỀ RỘNG `normH` trên cùng cột đứng).
 */
function placeNotchChainVertBlocks(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  notchParts: RawNestPart[],
): Set<string> {
  const placedUids = new Set<string>();
  const standable = notchParts.filter((p) => {
    const t90 = getRotatedTemplate(p, 90, ctx.tplCache);
    return canFitAtAngle(t90, ctx.usableL, ctx.usableW);
  });
  if (standable.length === 0) return placedUids;

  const effGap = ctx.rectGap;
  const stripBuckets = new Map<number, RawNestPart[]>();
  for (const rp of standable) {
    const hKey = Math.round(rp.normH * 2) / 2;
    const list = stripBuckets.get(hKey);
    if (list) list.push(rp);
    else stripBuckets.set(hKey, [rp]);
  }

  const sortedStrips = Array.from(stripBuckets.entries()).sort((a, bS) => bS[0] - a[0]);
  const plannedCols: MixedVertColumnPlan[] = [];

  for (const [, stripParts] of sortedStrips) {
    const pool = [...stripParts].sort(
      (a, bP) => bP.normW - a.normW || a.templateKey.localeCompare(bP.templateKey),
    );
    const used = new Set<string>();

    const sample90 = getRotatedTemplate(pool[0], 90, ctx.tplCache);
    const sample270 = getRotatedTemplate(pool[0], 270, ctx.tplCache);

    let dxStagger = 0;
    const baseDy = getCachedNotchPitchY(
      sample90,
      pool[0].templateKey,
      sample270,
      pool[0].templateKey,
      0,
      effGap,
      ctx.smartCache,
    );
    if (effGap > 0) {
      const candStagger = cleanCoord(effGap + 0.2);
      const stagDy = getCachedNotchPitchY(
        sample90,
        pool[0].templateKey,
        sample270,
        pool[0].templateKey,
        candStagger,
        effGap,
        ctx.smartCache,
      );
      if (stagDy < baseDy - 3) {
        dxStagger = candStagger;
      }
    }

    const estColW = Math.max(20, cleanCoord(sample90.w + dxStagger));
    const maxColsThisStrip = Math.ceil((ctx.usableL + effGap) / (estColW + effGap)) + 2;
    let builtInStrip = 0;

    while (used.size < pool.length && builtInStrip < maxColsThisStrip) {
      builtInStrip++;
      const firstPart = pool.find((p) => !used.has(p.uid));
      if (!firstPart) break;

      const firstTpl = getRotatedTemplate(firstPart, 90, ctx.tplCache);
      const col = createMixedVertColumn(firstPart, firstTpl, true);
      used.add(firstPart.uid);

      let prevPart = firstPart;
      let prevTpl = firstTpl;
      let prevDx = 0;
      let prevYRel = 0;
      let prevAng: 90 | 270 = 90;

      while (used.size < pool.length) {
        const nextAng: 90 | 270 = prevAng === 90 ? 270 : 90;
        const nextDx: number = nextAng === 270 ? dxStagger : 0;
        const dxRel = cleanCoord(nextDx - prevDx);
        const prev2Top =
          col.items.length >= 2
            ? cleanCoord(col.items[col.items.length - 2].yRel + col.items[col.items.length - 2].h + effGap)
            : 0;

        const seenKeys = new Set<string>();
        let bestNext: {
          part: RawNestPart;
          tpl: RotatedTemplateCache;
          dx: number;
          yRel: number;
          ang: 90 | 270;
          savingMm: number;
          sameKey: boolean;
        } | null = null;

        for (const cand of pool) {
          if (used.has(cand.uid) || seenKeys.has(cand.templateKey)) continue;
          seenKeys.add(cand.templateKey);

          const sameKey = cand.templateKey === prevPart.templateKey;
          const candTpl = getRotatedTemplate(cand, nextAng, ctx.tplCache);
          const pitchY = getCachedNotchPitchY(
            prevTpl,
            prevPart.templateKey,
            candTpl,
            cand.templateKey,
            dxRel,
            effGap,
            ctx.smartCache,
          );
          const candYRel = cleanCoord(prevYRel + pitchY);
          if (candYRel < prev2Top - 0.05) continue;
          if (candYRel + candTpl.h > ctx.usableW + SHEET_BOUND_EPS) continue;

          const savingMm = cleanCoord(prevTpl.h + effGap - pitchY);
          if (!sameKey && savingMm <= 2) continue;

          const isBetter =
            !bestNext ||
            (sameKey && !bestNext.sameKey) ||
            (sameKey === bestNext.sameKey && savingMm > bestNext.savingMm + 0.5);
          if (isBetter) {
            bestNext = {
              part: cand,
              tpl: candTpl,
              dx: nextDx,
              yRel: candYRel,
              ang: nextAng,
              savingMm,
              sameKey,
            };
          }
        }

        if (!bestNext) break;

        commitAppendToMixedVertColumn(col, bestNext.part, true, {
          tpl: bestNext.tpl,
          ang: bestNext.ang,
          dxRel: bestNext.dx,
          yRel: bestNext.yRel,
          newWidth: Math.max(col.width, cleanCoord(bestNext.dx + bestNext.tpl.w)),
          newHeight: Math.max(col.height, cleanCoord(bestNext.yRel + bestNext.tpl.h)),
        });
        used.add(bestNext.part.uid);

        prevPart = bestNext.part;
        prevTpl = bestNext.tpl;
        prevDx = bestNext.dx;
        prevYRel = bestNext.yRel;
        prevAng = bestNext.ang;
      }

      plannedCols.push(col);
    }
  }

  // Khóa đơn điệu chiều cao cột từ Trái → Phải để đẩy cột lẻ/thấp ra sát mép phải X_end (0 khe ống khói giữa tấm)
  const beforeUids = new Set(b.placedUids);
  const sortedCols = sortVerticalColumnsMonotone(plannedCols);
  materializeVerticalColumnsOnBuilder(b, ctx, sortedCols);
  for (const uid of b.placedUids) {
    if (!beforeUids.has(uid)) placedUids.add(uid);
  }

  return placedUids;
}

/**
 * Tìm kế hoạch xoay tối ưu cho 1 nhóm mảnh cung tròn (Vành V tròn chia mảnh) ở chế độ `smart`.
 */
function resolveSmartArcPlan(
  sample: RawNestPart,
  geomKey: string,
  bucketCount: number,
  ctx: SingleSheetBuildCtx,
): ArcSinglePlan | ArcPairPlan | null {
  const cacheKey = `${geomKey}|${bucketCount >= 2 ? 'pair' : 'one'}|${ctx.gap}|${ctx.usableL}x${ctx.usableW}`;
  const cached = ctx.smartCache.arcPlans.get(cacheKey);
  if (cached !== undefined) return cached;

  let bestPlan: ArcSinglePlan | ArcPairPlan | null = null;
  const singleAngleScores: Array<{ ang: number; tplA: RotatedTemplateCache; roughArea: number }> = [];
  const pairAngleScores: Array<{
    ang: number;
    tplA: RotatedTemplateCache;
    tplB: RotatedTemplateCache;
    roughArea: number;
  }> = [];

  for (const ang of SMART_ANGLES_15) {
    const tplA = getRotatedTemplate(sample, ang, ctx.tplCache);
    const cA = getCoarseOuterPoly(tplA);
    if (canFitAtAngle(tplA, ctx.usableL, ctx.usableW)) {
      const coarsePitchY = findMinVerticalPitch(cA.pts, cA.bbox, cA.pts, cA.bbox, 0, ctx.gap, 4);
      singleAngleScores.push({
        ang,
        tplA,
        roughArea: (tplA.w + ctx.gap) * Math.max(1, coarsePitchY),
      });
    }

    if (bucketCount >= 2) {
      const tplB = getRotatedTemplate(sample, (ang + 180) % 360, ctx.tplCache);
      const cB = getCoarseOuterPoly(tplB);
      const dx0 = findMinHorizontalPitch(cA.pts, cA.bbox, cB.pts, cB.bbox, 0, ctx.gap, 4);
      const dy0 = findMinVerticalPitch(cA.pts, cA.bbox, cB.pts, cB.bbox, 0, ctx.gap, 4);
      const aH = Math.max(tplA.w, dx0 + tplB.w) * Math.max(tplA.h, tplB.h);
      const aV = Math.max(tplA.w, tplB.w) * Math.max(tplA.h, dy0 + tplB.h);
      pairAngleScores.push({ ang, tplA, tplB, roughArea: Math.min(aH, aV) });
    }
  }

  singleAngleScores.sort((a, b) => a.roughArea - b.roughArea);
  for (const cand of singleAngleScores.slice(0, 1)) {
    const { ang, tplA } = cand;
    const pitchY = findMinVerticalPitch(
      tplA.outerPts,
      tplA.outerBBox,
      tplA.outerPts,
      tplA.outerBBox,
      0,
      ctx.gap,
      8,
    );
    const effArea = (tplA.w + ctx.gap) * Math.max(1, pitchY);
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

  pairAngleScores.sort((a, b) => a.roughArea - b.roughArea);
  for (const cand of pairAngleScores.slice(0, 1)) {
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

    for (const dyRatio of [0, 0.25]) {
      const dy = cleanCoord(tplA.h * dyRatio);
      const dx = findMinHorizontalPitch(
        tplA.outerPts,
        tplA.outerBBox,
        tplB.outerPts,
        tplB.outerBBox,
        dy,
        ctx.gap,
        8,
      );
      const minY = Math.min(0, dy);
      const dyA = cleanCoord(-minY);
      const dxB = cleanCoord(dx);
      const dyB = cleanCoord(dy - minY);
      const pairW = cleanCoord(Math.max(tplA.w, dxB + tplB.w));
      const pairH = cleanCoord(Math.max(dyA + tplA.h, dyB + tplB.h));
      if (pairW <= ctx.usableL + SHEET_BOUND_EPS && pairH <= ctx.usableW + SHEET_BOUND_EPS) {
        const area = pairW * pairH;
        if (!bestLocalPair || area < bestLocalPair.area - 1) {
          bestLocalPair = { dxA: 0, dyA, dxB, dyB, pairW, pairH, area };
        }
      }
    }

    for (const dxRatio of [0, 0.25]) {
      const dx = cleanCoord(tplA.w * dxRatio);
      const dy = findMinVerticalPitch(
        tplA.outerPts,
        tplA.outerBBox,
        tplB.outerPts,
        tplB.outerBBox,
        dx,
        ctx.gap,
        8,
      );
      const minX = Math.min(0, dx);
      const dxA = cleanCoord(-minX);
      const dxB = cleanCoord(dx - minX);
      const dyB = cleanCoord(dy);
      const pairW = cleanCoord(Math.max(dxA + tplA.w, dxB + tplB.w));
      const pairH = cleanCoord(Math.max(tplA.h, dyB + tplB.h));
      if (pairW <= ctx.usableL + SHEET_BOUND_EPS && pairH <= ctx.usableW + SHEET_BOUND_EPS) {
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
        ctx.gap,
        8,
      );
      const effAreaPerPart = ((bestLocalPair.pairW + ctx.gap) * Math.max(1, pairPitchY)) / 2;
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

  ctx.smartCache.arcPlans.set(cacheKey, bestPlan);
  return bestPlan;
}

/**
 * Đặt các nhóm Vành tròn chia mảnh (`circular-arc`) lên tấm hiện tại (dải trống đỉnh khối cột hoặc mở khối cột sạch bám đáy Y=0).
 */
function placeArcPartsOnSheet(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  arcParts: RawNestPart[],
): void {
  if (arcParts.length === 0) return;

  const arcBuckets = new Map<string, RawNestPart[]>();
  for (const ap of arcParts) {
    const geomKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}:${ap.normContours[0]?.vertices.length ?? 0}`;
    const list = arcBuckets.get(geomKey);
    if (list) list.push(ap);
    else arcBuckets.set(geomKey, [ap]);
  }

  for (const [geomKey, bucket] of arcBuckets.entries()) {
    const sample = bucket[0];
    let idx = 0;

    if (ctx.effectiveMode === 'smart') {
      const plan = resolveSmartArcPlan(sample, geomKey, bucket.length, ctx);
      if (plan && plan.mode === 'pair180') {
        // Thử đặt các cặp vào dải trống trên đỉnh khối cột hiện có trước (nếu vừa)
        for (const blk of b.blocks) {
          if (idx + 1 >= bucket.length) break;
          const startY = cleanCoord(blk.topY + ctx.gap);
          const availH = cleanCoord(ctx.sheetW - ctx.margin - startY);
          if (plan.pairW > blk.width + SHEET_BOUND_EPS || plan.pairH > availH + SHEET_BOUND_EPS) {
            continue;
          }
          let curX = blk.x;
          let maxTop = blk.topY;
          while (idx + 1 < bucket.length && curX + plan.pairW <= blk.x + blk.width + SHEET_BOUND_EPS) {
            let curY = startY;
            let placedCol = 0;
            while (idx + 1 < bucket.length && curY + plan.pairH <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
              const pA = bucket[idx];
              const pB = bucket[idx + 1];
              const tA = getRotatedTemplate(pA, plan.angleA, ctx.tplCache);
              const tB = getRotatedTemplate(pB, plan.angleB, ctx.tplCache);
              const ax = cleanCoord(curX + plan.dxA);
              const ay = cleanCoord(curY + plan.dyA);
              const bx = cleanCoord(curX + plan.dxB);
              const by = cleanCoord(curY + plan.dyB);
              if (
                !canPlaceWithoutCollision(b.ws, tA, ax, ay, ctx.margin, ctx.gap, ctx.coEdge, false) ||
                !canPlaceWithoutCollision(b.ws, tB, bx, by, ctx.margin, ctx.gap, ctx.coEdge, false)
              ) {
                break;
              }
              addPartToBuilder(b, ctx, pA, tA, ax, ay);
              addPartToBuilder(b, ctx, pB, tB, bx, by);
              idx += 2;
              placedCol++;
              maxTop = Math.max(maxTop, cleanCoord(curY + plan.pairH));
              curY = cleanCoord(curY + plan.pairPitchY);
            }
            if (placedCol === 0) break;
            curX = cleanCoord(curX + plan.pairW + ctx.gap);
          }
          blk.topY = maxTop;
        }

        // Mở Khối cột sạch bám đáy Y = 0 cho các cặp còn lại (colX >= curX + gap & pairPitchY đã tính đa giác 10 đoạn thật; validateWorkingSheets kiểm định 100%)
        while (idx + 1 < bucket.length) {
          const colX = getNextBlockX(b, ctx, false);
          if (colX + plan.pairW > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
          let curY = ctx.margin;
          let topY = ctx.margin;
          let placedPairs = 0;
          const itemIds = new Set<string>();
          while (idx + 1 < bucket.length && curY + plan.pairH <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
            const pA = bucket[idx];
            const pB = bucket[idx + 1];
            const tA = getRotatedTemplate(pA, plan.angleA, ctx.tplCache);
            const tB = getRotatedTemplate(pB, plan.angleB, ctx.tplCache);
            const ax = cleanCoord(colX + plan.dxA);
            const ay = cleanCoord(curY + plan.dyA);
            const bx = cleanCoord(colX + plan.dxB);
            const by = cleanCoord(curY + plan.dyB);
            addPartToBuilder(b, ctx, pA, tA, ax, ay);
            addPartToBuilder(b, ctx, pB, tB, bx, by);
            itemIds.add(pA.sourceItemId);
            itemIds.add(pB.sourceItemId);
            idx += 2;
            placedPairs++;
            topY = Math.max(topY, cleanCoord(curY + plan.pairH));
            curY = cleanCoord(curY + plan.pairPitchY);
          }
          if (placedPairs > 0) {
            commitBlock(b, {
              x: colX,
              width: plan.pairW,
              topY,
              baseKind: 'arc',
              isRectBlock: false,
              baseSourceItemIds: itemIds,
            });
          } else {
            break;
          }
        }

        // Mảnh lẻ cuối (nếu số lượng lẻ)
        if (idx < bucket.length) {
          const remPart = bucket[idx];
          const tryAngles = [plan.angleA, 0, 90];
          let placedRem = false;
          for (const blk of b.blocks) {
            for (const ang of tryAngles) {
              const t = getRotatedTemplate(remPart, ang, ctx.tplCache);
              const sy = cleanCoord(blk.topY + ctx.gap);
              if (
                t.w <= blk.width + SHEET_BOUND_EPS &&
                sy + t.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS &&
                canPlaceWithoutCollision(b.ws, t, blk.x, sy, ctx.margin, ctx.gap, ctx.coEdge, false)
              ) {
                addPartToBuilder(b, ctx, remPart, t, blk.x, sy);
                blk.topY = cleanCoord(sy + t.h);
                idx++;
                placedRem = true;
                break;
              }
            }
            if (placedRem) break;
          }
          if (!placedRem) {
            const colX = getNextBlockX(b, ctx, false);
            for (const ang of tryAngles) {
              const t = getRotatedTemplate(remPart, ang, ctx.tplCache);
              if (
                colX + t.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS &&
                ctx.margin + t.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS &&
                canPlaceWithoutCollision(b.ws, t, colX, ctx.margin, ctx.margin, ctx.gap, ctx.coEdge, false)
              ) {
                addPartToBuilder(b, ctx, remPart, t, colX, ctx.margin);
                commitBlock(b, {
                  x: colX,
                  width: t.w,
                  topY: cleanCoord(ctx.margin + t.h),
                  baseKind: 'arc',
                  isRectBlock: false,
                  baseSourceItemIds: new Set([remPart.sourceItemId]),
                });
                idx++;
                break;
              }
            }
          }
        }
        continue;
      }

      // Chế độ smart - lồng cùng chiều ở góc tối ưu
      const chosenAng = plan && plan.mode === 'single' ? plan.angleDeg : 0;
      const sampleTpl = getRotatedTemplate(sample, chosenAng, ctx.tplCache);
      const pitchY =
        plan && plan.mode === 'single'
          ? plan.pitchY
          : computeArcStackPitchY(sample.normContours[0], ctx.gap);

      for (const blk of b.blocks) {
        if (idx >= bucket.length) break;
        const startY = cleanCoord(blk.topY + ctx.gap);
        if (
          sampleTpl.w > blk.width + SHEET_BOUND_EPS ||
          startY + sampleTpl.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
        ) {
          continue;
        }
        let curX = blk.x;
        let maxTop = blk.topY;
        while (idx < bucket.length && curX + sampleTpl.w <= blk.x + blk.width + SHEET_BOUND_EPS) {
          let curY = startY;
          let colPlaced = 0;
          while (idx < bucket.length && curY + sampleTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
            const ap = bucket[idx];
            const t = getRotatedTemplate(ap, chosenAng, ctx.tplCache);
            if (!canPlaceWithoutCollision(b.ws, t, curX, curY, ctx.margin, ctx.gap, ctx.coEdge, false)) {
              break;
            }
            addPartToBuilder(b, ctx, ap, t, curX, curY);
            idx++;
            colPlaced++;
            maxTop = Math.max(maxTop, cleanCoord(curY + t.h));
            curY = cleanCoord(curY + pitchY);
          }
          if (colPlaced === 0) break;
          curX = cleanCoord(curX + sampleTpl.w + ctx.gap);
        }
        blk.topY = maxTop;
      }

      while (idx < bucket.length) {
        const colX = getNextBlockX(b, ctx, false);
        if (colX + sampleTpl.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
        let curY = ctx.margin;
        let topY = ctx.margin;
        let colCount = 0;
        const itemIds = new Set<string>();
        while (idx < bucket.length && curY + sampleTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
          const ap = bucket[idx];
          const t = getRotatedTemplate(ap, chosenAng, ctx.tplCache);
          addPartToBuilder(b, ctx, ap, t, colX, curY);
          itemIds.add(ap.sourceItemId);
          idx++;
          colCount++;
          topY = Math.max(topY, cleanCoord(curY + t.h));
          curY = cleanCoord(curY + pitchY);
        }
        if (colCount > 0) {
          commitBlock(b, {
            x: colX,
            width: sampleTpl.w,
            topY,
            baseKind: 'arc',
            isRectBlock: false,
            baseSourceItemIds: itemIds,
          });
        } else {
          break;
        }
      }
      continue;
    }

    // Các chế độ 0° / 90° / 0°-90°
    const t0 = getRotatedTemplate(sample, 0, ctx.tplCache);
    const t90 = getRotatedTemplate(sample, 90, ctx.tplCache);
    const use90 = ctx.effectiveMode === '90' && canFitAtAngle(t90, ctx.usableL, ctx.usableW);
    const effTpl = use90 ? t90 : t0;
    if (!canFitAtAngle(effTpl, ctx.usableL, ctx.usableW)) continue;
    const pitchY = use90
      ? findMinVerticalPitch(effTpl.outerPts, effTpl.outerBBox, effTpl.outerPts, effTpl.outerBBox, 0, ctx.gap)
      : computeArcStackPitchY(sample.normContours[0], ctx.gap);

    // Thử dải trống đỉnh khối cột hiện có trước
    for (const blk of b.blocks) {
      if (idx >= bucket.length) break;
      const startY = cleanCoord(blk.topY + ctx.gap);
      if (
        effTpl.w > blk.width + SHEET_BOUND_EPS ||
        startY + effTpl.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
      ) {
        continue;
      }
      let curX = blk.x;
      let maxTop = blk.topY;
      while (idx < bucket.length && curX + effTpl.w <= blk.x + blk.width + SHEET_BOUND_EPS) {
        let curY = startY;
        let placedCol = 0;
        while (idx < bucket.length && curY + effTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
          const ap = bucket[idx];
          const t = getRotatedTemplate(ap, effTpl.angleDeg, ctx.tplCache);
          if (!canPlaceWithoutCollision(b.ws, t, curX, curY, ctx.margin, ctx.gap, ctx.coEdge, false)) {
            break;
          }
          addPartToBuilder(b, ctx, ap, t, curX, curY);
          idx++;
          placedCol++;
          maxTop = Math.max(maxTop, cleanCoord(curY + t.h));
          curY = cleanCoord(curY + pitchY);
        }
        if (placedCol === 0) break;
        curX = cleanCoord(curX + effTpl.w + ctx.gap);
      }
      blk.topY = maxTop;
    }

    // Mở Khối cột sạch bám đáy Y = 0
    while (idx < bucket.length) {
      const colX = getNextBlockX(b, ctx, false);
      if (colX + effTpl.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      let curY = ctx.margin;
      let topY = ctx.margin;
      let countInCol = 0;
      const itemIds = new Set<string>();
      while (idx < bucket.length && curY + effTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
        const ap = bucket[idx];
        const t = getRotatedTemplate(ap, effTpl.angleDeg, ctx.tplCache);
        if (!canPlaceWithoutCollision(b.ws, t, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, false)) {
          break;
        }
        addPartToBuilder(b, ctx, ap, t, colX, curY);
        itemIds.add(ap.sourceItemId);
        idx++;
        countInCol++;
        topY = Math.max(topY, cleanCoord(curY + t.h));
        curY = cleanCoord(curY + pitchY);
      }
      if (countInCol > 0) {
        commitBlock(b, {
          x: colX,
          width: effTpl.w,
          topY,
          baseKind: 'arc',
          isRectBlock: false,
          baseSourceItemIds: itemIds,
        });
      } else {
        break;
      }
    }
  }
}

/**
 * Đặt Vành tròn nguyên (`circular-full`) & các phần còn lại vào dải trống đỉnh khối cột hoặc mở Khối cột sạch bám đáy Y=0.
 */
function placeOtherPartsOnSheet(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  otherParts: RawNestPart[],
): void {
  if (otherParts.length === 0) return;
  const sorted = [...otherParts].sort((a, bP) => bP.areaMm2 - a.areaMm2 || bP.normW - a.normW);

  for (const op of sorted) {
    const t0 = getRotatedTemplate(op, 0, ctx.tplCache);
    const t90 = getRotatedTemplate(op, 90, ctx.tplCache);
    const tryTpls: RotatedTemplateCache[] =
      ctx.effectiveMode === '90'
        ? [t90, t0]
        : ctx.effectiveMode === '0'
          ? [t0]
          : [t0, t90];
    const validTpls = tryTpls.filter((t) => canFitAtAngle(t, ctx.usableL, ctx.usableW));
    if (validTpls.length === 0) continue;

    let placed = false;
    // 1) Thử đặt lên dải trống đỉnh các khối cột hiện có
    for (const blk of b.blocks) {
      const startY = cleanCoord(blk.topY + ctx.gap);
      for (const tpl of validTpls) {
        if (
          tpl.w <= blk.width + SHEET_BOUND_EPS &&
          startY + tpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS &&
          canPlaceWithoutCollision(b.ws, tpl, blk.x, startY, ctx.margin, ctx.gap, ctx.coEdge, false)
        ) {
          addPartToBuilder(b, ctx, op, tpl, blk.x, startY);
          blk.topY = cleanCoord(startY + tpl.h);
          placed = true;
          break;
        }
      }
      if (placed) break;
    }

    if (placed) continue;

    // 2) Mở Khối cột sạch bám đáy Y = 0
    const colX = getNextBlockX(b, ctx, false);
    for (const tpl of validTpls) {
      if (
        colX + tpl.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS &&
        ctx.margin + tpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS &&
        canPlaceWithoutCollision(b.ws, tpl, colX, ctx.margin, ctx.margin, ctx.gap, ctx.coEdge, false)
      ) {
        addPartToBuilder(b, ctx, op, tpl, colX, ctx.margin);
        commitBlock(b, {
          x: colX,
          width: tpl.w,
          topY: cleanCoord(ctx.margin + tpl.h),
          baseKind: 'other',
          isRectBlock: false,
          baseSourceItemIds: new Set([op.sourceItemId]),
        });
        break;
      }
    }
  }
}

/**
 * Đặt Tai Treo (`accessory-rect`):
 * - Chế độ `smart`:
 *   (a) Lấp khe đa giác thật bên trong `curX` hiện tại (lòng Vành tròn nguyên, bụng lõm cung tròn / góc vát 45° — 0 tăng X_end).
 *   (b) Ghép cặp đảo đầu 180° đặt gọn lên dải trống đỉnh khối cột hiện có rồi mở Khối cột sạch bám đáy Y = 0.
 *   (c) Đặt nốt Tai Treo lẻ lên dải trống đỉnh khối cột hoặc mở Khối cột sạch bám đáy Y = 0.
 * - Chế độ `0°` / `90°` / `0-90`: đặt sạch lên dải trống đỉnh khối cột rồi mở Khối cột sạch bám đáy Y = 0.
 */
function placeAccessoryPartsOnSheet(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  accessoryParts: RawNestPart[],
): void {
  if (accessoryParts.length === 0) return;

  const remaining: RawNestPart[] = [];

  if (ctx.effectiveMode === 'smart') {
    const gapFillAngles = [0, 90, 45, 135];
    const hasConcaveOcc = b.ws.occupied.some((occ) => {
      if (occ.innerHolePts) return true;
      const bb = occ.outerBBox;
      const bbArea = (bb.maxX - bb.minX) * (bb.maxY - bb.minY);
      return bbArea >= 100 && occ.polyAreaMm2 < bbArea * 0.85;
    });

    // Pha A: Lấp khe đa giác thật bên trong X_end hiện tại (không làm phình X_end)
    const failedConcaveKeys = new Set<string>();
    for (const acc of [...accessoryParts].sort((a, bP) => bP.areaMm2 - a.areaMm2)) {
      let placed = false;

      if (hasConcaveOcc && b.ws.occupied.length > 0 && !failedConcaveKeys.has(acc.templateKey)) {
        let sheetMaxX = 0;
        for (const occ of b.ws.occupied) {
          if (occ.outerBBox.maxX > sheetMaxX) sheetMaxX = occ.outerBBox.maxX;
        }

        // (i) Lòng trống Vành tròn nguyên
        for (const occ of b.ws.occupied) {
          if (!occ.innerHolePts) continue;
          const hb = computePolygonPointsBBox(occ.innerHolePts);
          const cx = (hb.minX + hb.maxX) * 0.5;
          const cy = (hb.minY + hb.maxY) * 0.5;
          for (const ang of [0, 90, 45, 135]) {
            const tpl = getRotatedTemplate(acc, ang, ctx.tplCache);
            const px = cleanCoord(cx - tpl.w * 0.5);
            const py = cleanCoord(cy - tpl.h * 0.5);
            if (canPlaceWithoutCollision(b.ws, tpl, px, py, ctx.margin, ctx.gap, ctx.coEdge, false)) {
              addPartToBuilder(b, ctx, acc, tpl, px, py);
              placed = true;
              break;
            }
          }
          if (placed) break;
        }

        // (ii) Bụng lõm cung tròn / khoảng trống góc vát 45° bên trong sheetMaxX
        if (!placed) {
          let checks = 0;
          const MAX_CHECKS = 10;
          for (const occ of b.ws.occupied) {
            if (checks >= MAX_CHECKS) break;
            const bb = occ.outerBBox;
            const bbArea = (bb.maxX - bb.minX) * (bb.maxY - bb.minY);
            if (bbArea < 100 || occ.polyAreaMm2 >= bbArea * 0.85) continue;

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
                const tpl = getRotatedTemplate(acc, ang, ctx.tplCache);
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
                if (px < ctx.margin - 1e-3 || py < ctx.margin - 1e-3) continue;
                if (px + tpl.w > sheetMaxX + 1) continue;
                checks++;
                if (canPlaceWithoutCollision(b.ws, tpl, px, py, ctx.margin, ctx.gap, ctx.coEdge, false)) {
                  addPartToBuilder(b, ctx, acc, tpl, px, py);
                  placed = true;
                  break;
                }
              }
              if (placed) break;
            }
            if (placed) break;
          }
        }
      }

      if (!placed) {
        failedConcaveKeys.add(acc.templateKey);
        remaining.push(acc);
      }
    }

    // Pha B: Ghép cặp đảo đầu 180° cho Tai Treo còn lại
    const usedAccIdx = new Set<number>();
    const accBuckets = new Map<string, number[]>();
    remaining.forEach((acc, i) => {
      const list = accBuckets.get(acc.templateKey) ?? [];
      list.push(i);
      accBuckets.set(acc.templateKey, list);
    });

    for (const idxs of accBuckets.values()) {
      if (idxs.length < 2) continue;
      const sample = remaining[idxs[0]];
      const t0 = getRotatedTemplate(sample, 0, ctx.tplCache);
      if (t0.polyAreaMm2 >= t0.w * t0.h * 0.94) continue;

      const accCacheKey = `${sample.templateKey}|${ctx.gap}|${ctx.usableL}x${ctx.usableW}`;
      let bestPair = ctx.smartCache.accPairs.get(accCacheKey);
      if (bestPair === undefined) {
        bestPair = null;
        const baseArea = t0.w * t0.h * 2;
        for (const ang of [0, 30, 45, 60, 90, 135]) {
          const tplA = getRotatedTemplate(sample, ang, ctx.tplCache);
          const tplB = getRotatedTemplate(sample, (ang + 180) % 360, ctx.tplCache);
          const minDx = findMinHorizontalPitch(
            tplA.outerPts,
            tplA.outerBBox,
            tplB.outerPts,
            tplB.outerBBox,
            0,
            ctx.gap,
            8,
          );
          const pwH = cleanCoord(Math.max(tplA.w, minDx + tplB.w));
          const phH = cleanCoord(Math.max(tplA.h, tplB.h));
          if (
            pwH <= ctx.usableL + SHEET_BOUND_EPS &&
            phH <= ctx.usableW + SHEET_BOUND_EPS &&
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
            ctx.gap,
            8,
          );
          const pwV = cleanCoord(Math.max(tplA.w, tplB.w));
          const phV = cleanCoord(Math.max(tplA.h, minDy + tplB.h));
          if (
            pwV <= ctx.usableL + SHEET_BOUND_EPS &&
            phV <= ctx.usableW + SHEET_BOUND_EPS &&
            pwV * phV < baseArea * 0.92 &&
            (!bestPair || pwV * phV < bestPair.area - 1)
          ) {
            bestPair = { tplA, tplB, dxB: 0, dyB: minDy, pairW: pwV, pairH: phV, area: pwV * phV };
          }
        }
        ctx.smartCache.accPairs.set(accCacheKey, bestPair);
      }

      if (bestPair) {
        let pairCursor = 0;
        // (i) Đặt cặp lên dải trống đỉnh khối cột hiện có trước
        for (const blk of b.blocks) {
          if (pairCursor + 1 >= idxs.length) break;
          const startY = cleanCoord(blk.topY + ctx.gap);
          const availH = cleanCoord(ctx.sheetW - ctx.margin - startY);
          if (bestPair.pairW > blk.width + SHEET_BOUND_EPS || bestPair.pairH > availH + SHEET_BOUND_EPS) {
            continue;
          }
          let curY = startY;
          let maxTop = blk.topY;
          while (
            pairCursor + 1 < idxs.length &&
            curY + bestPair.pairH <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
          ) {
            let curX = blk.x;
            let rowCount = 0;
            while (
              pairCursor + 1 < idxs.length &&
              curX + bestPair.pairW <= blk.x + blk.width + SHEET_BOUND_EPS
            ) {
              const aPart = remaining[idxs[pairCursor]];
              const bPart = remaining[idxs[pairCursor + 1]];
              const xB = cleanCoord(curX + bestPair.dxB);
              const yB = cleanCoord(curY + bestPair.dyB);
              if (
                canPlaceWithoutCollision(b.ws, bestPair.tplA, curX, curY, ctx.margin, ctx.gap, ctx.coEdge, false) &&
                canPlaceWithoutCollision(b.ws, bestPair.tplB, xB, yB, ctx.margin, ctx.gap, ctx.coEdge, false)
              ) {
                addPartToBuilder(b, ctx, aPart, bestPair.tplA, curX, curY);
                addPartToBuilder(b, ctx, bPart, bestPair.tplB, xB, yB);
                usedAccIdx.add(idxs[pairCursor]);
                usedAccIdx.add(idxs[pairCursor + 1]);
                pairCursor += 2;
                rowCount++;
                maxTop = Math.max(maxTop, cleanCoord(curY + bestPair.pairH));
              }
              curX = cleanCoord(curX + bestPair.pairW + ctx.gap);
            }
            if (rowCount === 0) break;
            curY = cleanCoord(curY + bestPair.pairH + ctx.gap);
          }
          blk.topY = maxTop;
        }

        // (ii) Mở Khối cột sạch bám đáy Y = 0 cho các cặp còn lại
        while (pairCursor + 1 < idxs.length) {
          const colX = getNextBlockX(b, ctx, false);
          if (colX + bestPair.pairW > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
          let curY = ctx.margin;
          let topY = ctx.margin;
          let colCount = 0;
          const itemIds = new Set<string>();
          while (
            pairCursor + 1 < idxs.length &&
            curY + bestPair.pairH <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
          ) {
            const aPart = remaining[idxs[pairCursor]];
            const bPart = remaining[idxs[pairCursor + 1]];
            const xB = cleanCoord(colX + bestPair.dxB);
            const yB = cleanCoord(curY + bestPair.dyB);
            if (
              !canPlaceWithoutCollision(b.ws, bestPair.tplA, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, false) ||
              !canPlaceWithoutCollision(b.ws, bestPair.tplB, xB, yB, ctx.margin, ctx.gap, ctx.coEdge, false)
            ) {
              break;
            }
            addPartToBuilder(b, ctx, aPart, bestPair.tplA, colX, curY);
            addPartToBuilder(b, ctx, bPart, bestPair.tplB, xB, yB);
            itemIds.add(aPart.sourceItemId);
            itemIds.add(bPart.sourceItemId);
            usedAccIdx.add(idxs[pairCursor]);
            usedAccIdx.add(idxs[pairCursor + 1]);
            pairCursor += 2;
            colCount++;
            topY = Math.max(topY, cleanCoord(curY + bestPair.pairH));
            curY = cleanCoord(curY + bestPair.pairH + ctx.gap);
          }
          if (colCount > 0) {
            commitBlock(b, {
              x: colX,
              width: bestPair.pairW,
              topY,
              baseKind: 'acc',
              isRectBlock: false,
              baseSourceItemIds: itemIds,
            });
          } else {
            break;
          }
        }
      }
    }

    const leftovers = remaining.filter((_, i) => !usedAccIdx.has(i));
    remaining.length = 0;
    remaining.push(...leftovers);
  } else {
    remaining.push(...accessoryParts);
  }

  if (remaining.length === 0) return;

  // Nhóm Tai Treo còn lại theo templateKey và xếp gọn lên đỉnh khối cột hiện có -> mở Khối cột sạch bám đáy Y = 0
  const accGroups = new Map<string, RawNestPart[]>();
  for (const acc of remaining) {
    const list = accGroups.get(acc.templateKey);
    if (list) list.push(acc);
    else accGroups.set(acc.templateKey, [acc]);
  }

  for (const groupParts of accGroups.values()) {
    const sample = groupParts[0];
    const t0 = getRotatedTemplate(sample, 0, ctx.tplCache);
    const t90 = getRotatedTemplate(sample, 90, ctx.tplCache);
    const prefRot: 0 | 90 =
      ctx.effectiveMode === '90'
        ? 90
        : ctx.effectiveMode === '0'
          ? sample.normH > sample.normW && canFitAtAngle(t90, ctx.usableL, ctx.usableW)
            ? 90
            : 0
          : t90.w < t0.w
            ? 90
            : 0;
    const tplPref = prefRot === 90 ? t90 : t0;
    const tplAlt = prefRot === 90 ? t0 : t90;
    const tryTpls = [tplPref, tplAlt].filter((t) => canFitAtAngle(t, ctx.usableL, ctx.usableW));
    if (tryTpls.length === 0) continue;

    let idx = 0;

    // 1) Lấp dải trống phẳng trên đỉnh khối cột hiện có (ưu tiên không tăng X_end)
    for (const blk of b.blocks) {
      if (idx >= groupParts.length) break;
      const startY = cleanCoord(blk.topY + ctx.gap);
      const availH = cleanCoord(ctx.sheetW - ctx.margin - startY);
      if (availH <= 1) continue;

      let chosenTpl: RotatedTemplateCache | null = null;
      let bestCap = 0;
      for (const t of tryTpls) {
        if (t.w <= blk.width + SHEET_BOUND_EPS && t.h <= availH + SHEET_BOUND_EPS) {
          const cap =
            Math.floor((blk.width + ctx.gap + SHEET_BOUND_EPS) / (t.w + ctx.gap)) *
            Math.floor((availH + ctx.gap + SHEET_BOUND_EPS) / (t.h + ctx.gap));
          if (cap > bestCap) {
            bestCap = cap;
            chosenTpl = t;
          }
        }
      }
      if (!chosenTpl) continue;

      let curY = startY;
      let maxTop = blk.topY;
      while (idx < groupParts.length && curY + chosenTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
        let curX = blk.x;
        let rowPlaced = 0;
        while (idx < groupParts.length && curX + chosenTpl.w <= blk.x + blk.width + SHEET_BOUND_EPS) {
          const acc = groupParts[idx];
          if (canPlaceWithoutCollision(b.ws, chosenTpl, curX, curY, ctx.margin, ctx.gap, ctx.coEdge, false)) {
            addPartToBuilder(b, ctx, acc, chosenTpl, curX, curY);
            idx++;
            rowPlaced++;
            maxTop = Math.max(maxTop, cleanCoord(curY + chosenTpl.h));
          }
          curX = cleanCoord(curX + chosenTpl.w + ctx.gap);
        }
        if (rowPlaced === 0) break;
        curY = cleanCoord(curY + chosenTpl.h + ctx.gap);
      }
      blk.topY = maxTop;
    }

    // 2) Mở Khối cột sạch bám đáy Y = 0 cho phần Tai Treo còn lại
    const colTpl = tryTpls[0];
    while (idx < groupParts.length) {
      const colX = getNextBlockX(b, ctx, false);
      if (colX + colTpl.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      let curY = ctx.margin;
      let topY = ctx.margin;
      let colCount = 0;
      const itemIds = new Set<string>();
      while (idx < groupParts.length && curY + colTpl.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
        const acc = groupParts[idx];
        if (!canPlaceWithoutCollision(b.ws, colTpl, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, false)) {
          break;
        }
        addPartToBuilder(b, ctx, acc, colTpl, colX, curY);
        itemIds.add(acc.sourceItemId);
        idx++;
        colCount++;
        topY = Math.max(topY, cleanCoord(curY + colTpl.h));
        curY = cleanCoord(curY + colTpl.h + ctx.gap);
      }
      if (colCount > 0) {
        commitBlock(b, {
          x: colX,
          width: colTpl.w,
          topY,
          baseKind: 'acc',
          isRectBlock: false,
          baseSourceItemIds: itemIds,
        });
      } else {
        break;
      }
    }
  }
}

/**
 * Hoàn thiện phần phôi phi chữ nhật (Vành tròn chia mảnh → Vành tròn nguyên → Tai Treo) lên 1 tấm ứng viên.
 */
function placeNonRectPartsOnSheet(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
): void {
  placeArcPartsOnSheet(b, ctx, arcParts);
  placeOtherPartsOnSheet(b, ctx, otherParts);
  placeAccessoryPartsOnSheet(b, ctx, accessoryParts);
}

interface RowFirstBarEntry {
  raw: RawNestPart;
  tpl0: RotatedTemplateCache;
  w: number;
  h: number;
}

interface RowFirstRowPlan {
  h: number;
  width: number;
  items: RowFirstBarEntry[];
}

/**
 * Chuẩn hóa tập hàng ngang thành Biểu đồ Young đơn điệu 2 chiều:
 * - Hàng dưới luôn dài hơn hoặc bằng hàng trên (`width[0] >= width[1] >= ...`), bám sát `x = margin` từ đáy `Y = 0` lên trên.
 * - Sắp vị trí trong hàng tránh lỗi xé mục tụt tầng giữa tấm (`droppedRight`) mà vẫn giữ nguyên 100% chiều dài từng hàng.
 */
function materializeRowFirstBuilder(
  rowsInput: RowFirstRowPlan[],
  ctx: SingleSheetBuildCtx,
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
): SingleSheetBuilder {
  const b = createSingleSheetBuilder(ctx);
  const g = ctx.rectGap;

  // Sắp thanh trong mỗi hàng: cao hơn sang trái (khi hàng ghép đuôi hẹp hơn), cùng h thì dài -> ngắn
  const rows: RowFirstRowPlan[] = rowsInput
    .filter((r) => r.items.length > 0)
    .map((r) => {
      const items = [...r.items].sort(
        (a, pB) =>
          (Math.abs(pB.h - a.h) > 0.5 ? pB.h - a.h : 0) ||
          pB.w - a.w ||
          a.raw.sourceItemId.localeCompare(pB.raw.sourceItemId),
      );
      const width = cleanCoord(items.reduce((s, it) => s + it.w, 0) + Math.max(0, items.length - 1) * g);
      const h = Math.max(...items.map((it) => it.h));
      return { h, width, items };
    });

  // Sắp toàn bộ các hàng từ đáy Y = 0 lên trên theo chiều dài GIẢM DẦN (đơn điệu tuyệt đối 2 chiều!)
  rows.sort((a, rB) => rB.width - a.width || rB.h - a.h);

  // Post-pass nhẹ chống `droppedRight`: mục nào xuất hiện cả ở hàng đáy lẫn hàng trên thì ưu tiên đẩy thanh ở đáy sang trái,
  // và thanh ở hàng trên sang phải để không có thanh nào ở đáy nằm bên phải thanh cùng mục trên lưng mục khác.
  if (rows.length >= 2) {
    const upperItemIds = new Set<string>();
    for (let r = 1; r < rows.length; r++) {
      for (const it of rows[r].items) upperItemIds.add(it.raw.sourceItemId);
    }
    const bottomItemIds = new Set<string>(rows[0].items.map((it) => it.raw.sourceItemId));
    const sharedItemIds = new Set<string>();
    for (const id of bottomItemIds) {
      if (upperItemIds.has(id)) sharedItemIds.add(id);
    }
    if (sharedItemIds.size > 0) {
      // Hàng đáy: thanh thuộc mục dùng chung lên trái trước
      rows[0].items.sort((a, pB) => {
        const aShared = sharedItemIds.has(a.raw.sourceItemId) ? 0 : 1;
        const bShared = sharedItemIds.has(pB.raw.sourceItemId) ? 0 : 1;
        if (aShared !== bShared) return aShared - bShared;
        return pB.w - a.w;
      });
      // Các hàng trên: thanh thuộc mục dùng chung sang phải (chỉ khi thanh ở hàng đáy nằm tại x > 0)
      const bottomMaxXByItem = new Map<string, number>();
      let bx = ctx.margin;
      for (const it of rows[0].items) {
        const curMax = bottomMaxXByItem.get(it.raw.sourceItemId) ?? -1;
        if (bx > curMax) bottomMaxXByItem.set(it.raw.sourceItemId, bx);
        bx = cleanCoord(bx + it.w + g);
      }
      for (let r = 1; r < rows.length; r++) {
        rows[r].items.sort((a, pB) => {
          const aBotX = bottomMaxXByItem.get(a.raw.sourceItemId) ?? -1;
          const bBotX = bottomMaxXByItem.get(pB.raw.sourceItemId) ?? -1;
          const aPushRight = aBotX > ctx.margin + 0.5 ? 1 : 0;
          const bPushRight = bBotX > ctx.margin + 0.5 ? 1 : 0;
          if (aPushRight !== bPushRight) return aPushRight - bPushRight;
          return pB.w - a.w;
        });
      }
    }
  }

  let curY = ctx.margin;
  let maxRightX = ctx.margin;
  let lastRowWidth = 0;
  let topY = ctx.margin;
  const itemIds = new Set<string>();
  let placedCount = 0;

  for (const row of rows) {
    if (curY + row.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) break;
    let curX = ctx.margin;
    let rowRightX = ctx.margin;
    let rowTopY = curY;
    let rowPlaced = 0;

    for (const entry of row.items) {
      if (curX + entry.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      addPartToBuilder(b, ctx, entry.raw, entry.tpl0, curX, curY);
      itemIds.add(entry.raw.sourceItemId);
      rowPlaced++;
      placedCount++;
      rowRightX = Math.max(rowRightX, cleanCoord(curX + entry.w));
      rowTopY = Math.max(rowTopY, cleanCoord(curY + entry.h));
      curX = cleanCoord(curX + entry.w + g);
    }

    if (rowPlaced > 0) {
      maxRightX = Math.max(maxRightX, rowRightX);
      lastRowWidth = cleanCoord(rowRightX - ctx.margin);
      topY = Math.max(topY, rowTopY);
      curY = cleanCoord(rowTopY + g);
    }
  }

  if (placedCount > 0) {
    commitBlock(b, {
      x: ctx.margin,
      width: cleanCoord(maxRightX - ctx.margin),
      topWidth: lastRowWidth,
      topY,
      baseKind: 'horiz',
      isRectBlock: true,
      baseSourceItemIds: itemIds,
    });
  }

  placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
  return b;
}

/**
 * Chiến lược **Row-First Bottom-Up** (xếp kín từng hàng ngang từ đáy `Y = 0` lên trên):
 * - Gom chung cả thanh phủ có khấu (`hasNotch`) lẫn thanh lọt phẳng cùng bề rộng `H` (sai số <= 0.5 mm).
 * - Dồn thanh dài sang trái, nối đuôi thanh ngắn lấp kín hàng dưới trước khi mở hàng trên.
 * - Khóa đơn điệu 2 chiều (Young Diagram) để loại hoàn toàn hốc lõm giữa tấm và gom tôn thừa về tối đa 2 mảng lớn: Phải & Trên.
 */
function buildRowFirstCandidates(
  rectParts: RawNestPart[],
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  if (ctx.effectiveMode === '90' || rectParts.length < 2) return [];

  const g = ctx.rectGap;
  const entries: RowFirstBarEntry[] = [];
  for (const raw of rectParts) {
    const tpl0 = getRotatedTemplate(raw, 0, ctx.tplCache);
    if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) continue;
    entries.push({ raw, tpl0, w: tpl0.w, h: tpl0.h });
  }
  if (entries.length < 2) return [];

  // Gom băng theo bề rộng `H` (sai số <= 0.5 mm)
  const bandMap = new Map<number, RowFirstBarEntry[]>();
  for (const e of entries) {
    const hKey = Math.round(e.h * 2) / 2;
    const list = bandMap.get(hKey);
    if (list) list.push(e);
    else bandMap.set(hKey, [e]);
  }

  const bands = Array.from(bandMap.entries())
    .map(([hKey, items]) => ({
      hKey,
      maxH: Math.max(...items.map((it) => it.h)),
      items: [...items].sort((a, pB) => pB.w - a.w || a.raw.sourceItemId.localeCompare(pB.raw.sourceItemId)),
    }))
    .sort((a, bBand) => bBand.maxH - a.maxH || bBand.items.length - a.items.length);

  // Chỉ kích hoạt khi có ít nhất 1 băng có >= 2 chiều dài phân biệt (tấm hỗn hợp / tấm cuối)
  const hasMixedLengthsInAnyBand = bands.some((band) => {
    const firstW = band.items[0].w;
    return band.items.some((it) => Math.abs(it.w - firstW) > 1);
  });
  if (!hasMixedLengthsInAnyBand && bands.length === 1) {
    return [];
  }

  // Khi có nhiều băng H khác nhau kèm phôi cung tròn (Vành V tròn), các chiến lược Khối cột / Dải sạch
  // đã tối ưu phần cung tròn + Tai Treo mà không tốn thêm lượt đa giác thật (giữ hiệu năng < 300 ms)
  if (bands.length > 1 && (arcParts.length > 0 || otherParts.length > 0)) {
    return [];
  }

  // Helper BFD (Best-Fit Decreasing) cho 1 băng với trần chiều dài `targetX`
  const packBandBFD = (
    bandItems: RowFirstBarEntry[],
    bandH: number,
    targetX: number,
  ): RowFirstRowPlan[] => {
    const rows: RowFirstRowPlan[] = [];
    for (const item of bandItems) {
      let bestIdx = -1;
      let bestRem = Infinity;
      let bestSameItem = false;
      for (let i = 0; i < rows.length; i++) {
        const nextW = cleanCoord(rows[i].width + g + item.w);
        if (nextW > targetX + SHEET_BOUND_EPS) continue;
        const rem = targetX - nextW;
        const sameItem = rows[i].items.some((it) => it.raw.sourceItemId === item.raw.sourceItemId);
        if (
          bestIdx < 0 ||
          rem < bestRem - 1 ||
          (Math.abs(rem - bestRem) <= 1 && sameItem && !bestSameItem)
        ) {
          bestIdx = i;
          bestRem = rem;
          bestSameItem = sameItem;
        }
      }
      if (bestIdx >= 0) {
        rows[bestIdx].items.push(item);
        rows[bestIdx].width = cleanCoord(rows[bestIdx].width + g + item.w);
      } else if (item.w <= targetX + SHEET_BOUND_EPS) {
        rows.push({ h: bandH, width: item.w, items: [item] });
      }
    }
    return rows;
  };

  // Helper gom toàn bộ các băng với `targetX`
  const packAllBandsBFD = (targetX: number): { rows: RowFirstRowPlan[]; totalH: number; allFit: boolean } => {
    const allRows: RowFirstRowPlan[] = [];
    for (const band of bands) {
      allRows.push(...packBandBFD(band.items, band.maxH, targetX));
    }
    const totalH = cleanCoord(
      allRows.reduce((s, r) => s + r.h, 0) + Math.max(0, allRows.length - 1) * g,
    );
    const placedTotal = allRows.reduce((s, r) => s + r.items.length, 0);
    return {
      rows: allRows,
      totalH,
      allFit: placedTotal === entries.length && totalH <= ctx.usableW + SHEET_BOUND_EPS,
    };
  };

  // Helper ghép xen kẽ đa băng H cho nhánh hàng ngang:
  // Ưu tiên ghép CÙNG H trước để giữ thẳng hàng, sau đó cho phép thanh hẹp hơn (`h_thanh <= row.h + 0.5`)
  // lấp đuôi hàng khuyết rộng hơn (tuyệt đối cấm `h_thanh > row.h`), giúp giảm số hàng và rút gọn X_end.
  const packMultiBandWithNarrowerTailFill = (
    targetX: number,
  ): { rows: RowFirstRowPlan[]; totalH: number; allFit: boolean } => {
    const allSorted: RowFirstBarEntry[] = [];
    for (const band of bands) {
      allSorted.push(...band.items);
    }
    const rows: RowFirstRowPlan[] = [];
    for (const item of allSorted) {
      let bestIdx = -1;
      let bestEffRem = Infinity;
      let bestSameItem = false;
      for (let i = 0; i < rows.length; i++) {
        // Cấm tuyệt đối thanh cao hơn nhét vào hàng thấp hơn
        if (item.h > rows[i].h + 0.5) continue;
        const nextW = cleanCoord(rows[i].width + g + item.w);
        if (nextW > targetX + SHEET_BOUND_EPS) continue;
        const rawRem = targetX - nextW;
        const sameH = Math.abs(rows[i].h - item.h) <= 0.5;
        // Ưu tiên mạnh hàng cùng H trước; chỉ lấp đuôi hàng rộng hơn khi khít hơn đáng kể
        const effRem = sameH ? rawRem : rawRem + 45;
        const sameItem = rows[i].items.some((it) => it.raw.sourceItemId === item.raw.sourceItemId);
        if (
          bestIdx < 0 ||
          effRem < bestEffRem - 1 ||
          (Math.abs(effRem - bestEffRem) <= 1 && sameItem && !bestSameItem)
        ) {
          bestIdx = i;
          bestEffRem = effRem;
          bestSameItem = sameItem;
        }
      }
      if (bestIdx >= 0) {
        rows[bestIdx].items.push(item);
        rows[bestIdx].width = cleanCoord(rows[bestIdx].width + g + item.w);
      } else if (item.w <= targetX + SHEET_BOUND_EPS) {
        rows.push({ h: item.h, width: item.w, items: [item] });
      }
    }
    const totalH = cleanCoord(
      rows.reduce((s, r) => s + r.h, 0) + Math.max(0, rows.length - 1) * g,
    );
    const placedTotal = rows.reduce((s, r) => s + r.items.length, 0);
    return {
      rows,
      totalH,
      allFit: placedTotal === entries.length && totalH <= ctx.usableW + SHEET_BOUND_EPS,
    };
  };

  // Kiểm tra xem kế hoạch có tạo cột lơ lửng (minX > 0 ở hàng trên trong khi hàng đáy chỉ có 1 thanh ôm trọn X_end)
  // hay không — khi xếp 1 cột đơn đã vừa 1 tấm thì không tạo cột lơ lửng để giữ thứ tự Co-Edge cắt main-y ở cuối cùng!
  const singleColTotalH = cleanCoord(
    entries.reduce((s, e) => s + e.h, 0) + Math.max(0, entries.length - 1) * g,
  );
  const fitsSingleColumn = singleColTotalH <= ctx.usableW + SHEET_BOUND_EPS;
  const hasSuspendedCoEdgeCol = (plan: RowFirstRowPlan[]): boolean => {
    if (!ctx.coEdge || !fitsSingleColumn || plan.length < 2) return false;
    const sorted = [...plan].sort((a, rB) => rB.width - a.width || rB.h - a.h);
    return (
      sorted[0].items.length === 1 &&
      sorted.slice(1).some((r) => r.items.length >= 2)
    );
  };

  const rawPlans: RowFirstRowPlan[][] = [];

  // 1) Biến thể LPT cân bằng `R` hàng phẳng mép phải (tối ưu nhất cho 1 băng cùng H như Tấm #17/17 & tấm rời hỗn hợp)
  if (bands.length === 1) {
    const band = bands[0];
    const maxRows = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (band.maxH + g)));
    const sumLen = band.items.reduce((s, it) => s + it.w, 0);
    const minRows = Math.max(1, Math.min(maxRows, Math.ceil(sumLen / Math.max(1, ctx.usableL))));

    interface LptPlanPick {
      rows: RowFirstRowPlan[];
      placed: number;
      maxW: number;
      spread: number;
      rowCount: number;
    }

    let bestLptMinX: LptPlanPick | null = null;
    let bestLptFlat: LptPlanPick | null = null;

    const runLptForRows = (
      pool: RowFirstBarEntry[],
      rCount: number,
      maxAllowedW: number,
    ): { rows: RowFirstRowPlan[]; placed: number } => {
      const lptRows: RowFirstRowPlan[] = Array.from({ length: rCount }, () => ({
        h: band.maxH,
        width: 0,
        items: [],
      }));
      let placed = 0;
      for (const item of pool) {
        let bestIdx = -1;
        let bestCurW = Infinity;
        let bestSameItem = false;
        for (let i = 0; i < rCount; i++) {
          const nextW = lptRows[i].items.length === 0 ? item.w : cleanCoord(lptRows[i].width + g + item.w);
          if (nextW > maxAllowedW + SHEET_BOUND_EPS) continue;
          const sameItem = lptRows[i].items.some((it) => it.raw.sourceItemId === item.raw.sourceItemId);
          if (
            bestIdx < 0 ||
            lptRows[i].width < bestCurW - 0.5 ||
            (Math.abs(lptRows[i].width - bestCurW) <= 0.5 && sameItem && !bestSameItem)
          ) {
            bestIdx = i;
            bestCurW = lptRows[i].width;
            bestSameItem = sameItem;
          }
        }
        if (bestIdx >= 0) {
          lptRows[bestIdx].width =
            lptRows[bestIdx].items.length === 0
              ? item.w
              : cleanCoord(lptRows[bestIdx].width + g + item.w);
          lptRows[bestIdx].items.push(item);
          placed++;
        }
      }
      return { rows: lptRows.filter((r) => r.items.length > 0), placed };
    };

    const isNoThirdRemnant = (planRows: RowFirstRowPlan[], maxW: number): boolean => {
      const shortRows = planRows.filter((r) => maxW - r.width >= 95);
      if (shortRows.length === 0) return true;
      const shortH = cleanCoord(
        shortRows.reduce((s, r) => s + r.h, 0) + Math.max(0, shortRows.length - 1) * g,
      );
      return shortH < 95;
    };

    for (let rCount = maxRows; rCount >= minRows; rCount--) {
      const { rows: nonEmpty, placed } = runLptForRows(band.items, rCount, ctx.usableL);
      if (nonEmpty.length === 0) continue;
      if (hasSuspendedCoEdgeCol(nonEmpty)) continue;
      const maxW = Math.max(...nonEmpty.map((r) => r.width));
      const minW = Math.min(...nonEmpty.map((r) => r.width));
      const spread = cleanCoord(maxW - minW);

      const isBetterMinX =
        !bestLptMinX ||
        placed > bestLptMinX.placed ||
        (placed === bestLptMinX.placed &&
          (maxW < bestLptMinX.maxW - 1 ||
            (Math.abs(maxW - bestLptMinX.maxW) <= 1 &&
              (spread < bestLptMinX.spread - 1 ||
                (Math.abs(spread - bestLptMinX.spread) <= 1 && nonEmpty.length < bestLptMinX.rowCount)))));
      if (isBetterMinX) {
        bestLptMinX = { rows: nonEmpty, placed, maxW, spread, rowCount: nonEmpty.length };
      }

      // Phương án không sinh mảnh tôn thừa bậc thứ 3 (mép phải phẳng < 95 mm hoặc bậc thụt cao < 95 mm)
      if (placed === band.items.length && isNoThirdRemnant(nonEmpty, maxW)) {
        const isBetterFlat =
          !bestLptFlat ||
          maxW < bestLptFlat.maxW - 1 ||
          (Math.abs(maxW - bestLptFlat.maxW) <= 1 && spread < bestLptFlat.spread - 1);
        if (isBetterFlat) {
          bestLptFlat = { rows: nonEmpty, placed, maxW, spread, rowCount: nonEmpty.length };
        }
      }
    }

    if (bestLptMinX) {
      rawPlans.push(bestLptMinX.rows);
    }
    if (bestLptFlat) {
      rawPlans.push(bestLptFlat.rows);
    }

    // 1b) Biến thể Seed hàng đáy đồng mục sạch (0 droppedRight):
    // Khóa 1 hoặc 2 hàng đáy chỉ chứa toàn bộ thanh của 1 mục (VD cặp [L_M, W_M] hoặc [L_M, L_M]),
    // các thanh còn lại chạy LPT lên các hàng trên với độ dài <= hàng đáy -> đơn điệu 100% và 0 tụt tầng giữa tấm!
    const byItem = new Map<string, RowFirstBarEntry[]>();
    for (const it of band.items) {
      const list = byItem.get(it.raw.sourceItemId);
      if (list) list.push(it);
      else byItem.set(it.raw.sourceItemId, [it]);
    }

    if (byItem.size >= 2) {
      let bestSeedMinX: LptPlanPick | null = null;
      let bestSeedFlat: LptPlanPick | null = null;

      for (const [seedId, seedParts] of byItem.entries()) {
        const sortedSeed = [...seedParts].sort((a, bS) => bS.w - a.w);
        const seedCandidates: Array<{ seedRows: RowFirstRowPlan[]; usedUids: Set<string> }> = [];

        if (sortedSeed.length === 4) {
          const wPair = cleanCoord(sortedSeed[0].w + g + sortedSeed[3].w);
          const wPair2 = cleanCoord(sortedSeed[1].w + g + sortedSeed[2].w);
          if (wPair <= ctx.usableL + SHEET_BOUND_EPS && wPair2 <= ctx.usableL + SHEET_BOUND_EPS) {
            seedCandidates.push({
              seedRows: [
                { h: band.maxH, width: wPair, items: [sortedSeed[0], sortedSeed[3]] },
                { h: band.maxH, width: wPair2, items: [sortedSeed[1], sortedSeed[2]] },
              ],
              usedUids: new Set(sortedSeed.map((s) => s.raw.uid)),
            });
          }
        }
        if (sortedSeed.length >= 2) {
          const wTop2 = cleanCoord(sortedSeed[0].w + g + sortedSeed[1].w);
          if (wTop2 <= ctx.usableL + SHEET_BOUND_EPS) {
            seedCandidates.push({
              seedRows: [{ h: band.maxH, width: wTop2, items: [sortedSeed[0], sortedSeed[1]] }],
              usedUids: new Set([sortedSeed[0].raw.uid, sortedSeed[1].raw.uid]),
            });
          }
        }
        if (sortedSeed.length === 1 || sortedSeed.length === 2) {
          const singleRows: RowFirstRowPlan[] = sortedSeed.map((s) => ({
            h: band.maxH,
            width: s.w,
            items: [s],
          }));
          seedCandidates.push({
            seedRows: singleRows,
            usedUids: new Set(sortedSeed.map((s) => s.raw.uid)),
          });
        }

        for (const sc of seedCandidates) {
          const seedMaxW = Math.max(...sc.seedRows.map((r) => r.width));
          const restPool = band.items.filter((it) => !sc.usedUids.has(it.raw.uid));
          const maxUpperRows = maxRows - sc.seedRows.length;
          if (maxUpperRows <= 0 && restPool.length > 0) continue;

          const restSumLen = restPool.reduce((s, it) => s + it.w, 0);
          const minUpperRows =
            restPool.length === 0
              ? 0
              : Math.max(1, Math.min(maxUpperRows, Math.ceil(restSumLen / Math.max(1, seedMaxW))));

          for (let ur = maxUpperRows; ur >= Math.max(1, minUpperRows); ur--) {
            const { rows: upperRows, placed: upPlaced } = runLptForRows(restPool, ur, seedMaxW);
            if (upPlaced !== restPool.length) continue;

            const bottomSecondX = sc.seedRows[0].items.length >= 2 ? sc.seedRows[0].items[0].w : 0;
            let seedSafe = true;
            if (bottomSecondX > 0 && restPool.some((p) => p.raw.sourceItemId === seedId)) {
              for (const uRow of upperRows) {
                const hasSeedInUpper = uRow.items.some((p) => p.raw.sourceItemId === seedId);
                if (!hasSeedInUpper) continue;
                const nonSeedW = uRow.items
                  .filter((p) => p.raw.sourceItemId !== seedId)
                  .reduce((s, p) => s + p.w + g, 0);
                if (nonSeedW < bottomSecondX - 1) {
                  seedSafe = false;
                  break;
                }
              }
            }
            if (!seedSafe) continue;

            const allRows = [...sc.seedRows, ...upperRows];
            if (hasSuspendedCoEdgeCol(allRows)) continue;
            const maxW = Math.max(...allRows.map((r) => r.width));
            const minW = Math.min(...allRows.map((r) => r.width));
            const spread = cleanCoord(maxW - minW);

            const isBetterMin =
              !bestSeedMinX ||
              maxW < bestSeedMinX.maxW - 1 ||
              (Math.abs(maxW - bestSeedMinX.maxW) <= 1 && spread < bestSeedMinX.spread - 1);
            if (isBetterMin) {
              bestSeedMinX = {
                rows: allRows,
                placed: band.items.length,
                maxW,
                spread,
                rowCount: allRows.length,
              };
            }

            if (isNoThirdRemnant(allRows, maxW)) {
              const isBetterFl =
                !bestSeedFlat ||
                maxW < bestSeedFlat.maxW - 1 ||
                (Math.abs(maxW - bestSeedFlat.maxW) <= 1 && spread < bestSeedFlat.spread - 1);
              if (isBetterFl) {
                bestSeedFlat = {
                  rows: allRows,
                  placed: band.items.length,
                  maxW,
                  spread,
                  rowCount: allRows.length,
                };
              }
            }
          }
        }
      }

      if (bestSeedMinX) rawPlans.push(bestSeedMinX.rows);
      if (bestSeedFlat) rawPlans.push(bestSeedFlat.rows);
    }
  }

  // 2) Biến thể BFD + Binary Search `targetX` nhỏ nhất (hỗ trợ cả 1 băng lẫn nhiều băng H)
  const maxBarW = Math.max(...entries.map((e) => e.w));
  const fullCheck = packAllBandsBFD(ctx.usableL);
  if (fullCheck.allFit) {
    let lo = maxBarW;
    let hi = ctx.usableL;
    let bestRows = fullCheck.rows;
    const bsIters = arcParts.length > 0 ? 6 : 9;
    for (let iter = 0; iter < bsIters; iter++) {
      const mid = cleanCoord((lo + hi) * 0.5);
      const trial = packAllBandsBFD(mid);
      if (trial.allFit) {
        bestRows = trial.rows;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    if (!hasSuspendedCoEdgeCol(bestRows)) {
      rawPlans.push(bestRows);
    }

    // 3) Riêng Tôn tấm rời không kèm cung tròn: thêm phương án dồn ít hàng ở đáy (chừa mảng tôn thừa Trên lớn liền khối)
    if (
      !ctx.isCoilMode &&
      arcParts.length === 0 &&
      fullCheck.rows.length < bestRows.length &&
      !hasSuspendedCoEdgeCol(fullCheck.rows)
    ) {
      rawPlans.push(fullCheck.rows);
    }
  } else {
    // Không vừa hết 1 tấm: chọn các hàng đầy nhất từ đáy lên tới khi đầy `usableW`
    const sortedRows = [...fullCheck.rows].sort((a, rB) => rB.width - a.width || rB.h - a.h);
    const partialRows: RowFirstRowPlan[] = [];
    let usedH = 0;
    for (const r of sortedRows) {
      const addH = partialRows.length === 0 ? r.h : g + r.h;
      if (usedH + addH <= ctx.usableW + SHEET_BOUND_EPS) {
        partialRows.push(r);
        usedH = cleanCoord(usedH + addH);
      }
    }
    if (partialRows.length > 0 && !hasSuspendedCoEdgeCol(partialRows)) {
      rawPlans.push(partialRows);
    }

    // Biến thể Row-First Neo Phôi Lớn (chọn các hàng chứa thanh dài nhất trước, sau đó mới bổ sung hàng nhỏ lấp kín chiều rộng)
    const rowMaxPartW = (r: RowFirstRowPlan) =>
      r.items.reduce((mx, it) => (it.w > mx ? it.w : mx), 0);
    const largeFirstRows = [...fullCheck.rows].sort(
      (a, rB) => rowMaxPartW(rB) - rowMaxPartW(a) || rB.width - a.width || rB.h - a.h,
    );
    const partialLargeRows: RowFirstRowPlan[] = [];
    let usedHLarge = 0;
    for (const r of largeFirstRows) {
      const addH = partialLargeRows.length === 0 ? r.h : g + r.h;
      if (usedHLarge + addH <= ctx.usableW + SHEET_BOUND_EPS) {
        partialLargeRows.push(r);
        usedHLarge = cleanCoord(usedHLarge + addH);
      }
    }
    if (partialLargeRows.length > 0 && !hasSuspendedCoEdgeCol(partialLargeRows)) {
      rawPlans.push(partialLargeRows);
    }
  }

  // 2b) Khi có >= 2 băng bề rộng H (rổ hỗn hợp / tấm cuối): thêm biến thể ghép đuôi hàng ngang bằng thanh hẹp hơn (`h_thanh <= row.h`)
  if (bands.length >= 2 && entries.length <= 220) {
    const tailFull = packMultiBandWithNarrowerTailFill(ctx.usableL);
    if (tailFull.allFit) {
      if (!hasSuspendedCoEdgeCol(tailFull.rows)) {
        rawPlans.push(tailFull.rows);
      }
      let loT = maxBarW;
      let hiT = ctx.usableL;
      let bestTailRows = tailFull.rows;
      for (let iter = 0; iter < 7; iter++) {
        const midT = cleanCoord((loT + hiT) * 0.5);
        const trialT = packMultiBandWithNarrowerTailFill(midT);
        if (trialT.allFit) {
          bestTailRows = trialT.rows;
          hiT = midT;
        } else {
          loT = midT;
        }
      }
      if (!hasSuspendedCoEdgeCol(bestTailRows)) {
        rawPlans.push(bestTailRows);
      }
    } else {
      const sortedTailRows = [...tailFull.rows].sort((a, rB) => rB.width - a.width || rB.h - a.h);
      const partialTail: RowFirstRowPlan[] = [];
      let usedHT = 0;
      for (const r of sortedTailRows) {
        const addH = partialTail.length === 0 ? r.h : g + r.h;
        if (usedHT + addH <= ctx.usableW + SHEET_BOUND_EPS) {
          partialTail.push(r);
          usedHT = cleanCoord(usedHT + addH);
        }
      }
      if (partialTail.length > 0 && !hasSuspendedCoEdgeCol(partialTail)) {
        rawPlans.push(partialTail);
      }
    }
  }

  // Khử trùng kế hoạch hàng (kèm chữ ký hàng đáy để không bỏ sót biến thể Seed hàng đáy sạch!)
  const seenSig = new Set<string>();
  const out: SingleSheetBuilder[] = [];
  for (const plan of rawPlans) {
    const sortedByW = [...plan].sort((a, rB) => rB.width - a.width || rB.h - a.h);
    const bottomSig = sortedByW[0]?.items.map((it) => it.raw.sourceItemId).join('+') ?? '';
    const widths = sortedByW.map((r) => Math.round(r.width)).join(',');
    const sig = `${widths}|${bottomSig}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    const built = materializeRowFirstBuilder(plan, ctx, arcParts, otherParts, accessoryParts);
    if (built.placedUids.size > 0) {
      out.push(built);
    }
  }

  return out;
}

interface RoofPlacedRecord {
  raw: RawNestPart;
  tpl0: RotatedTemplateCache;
  dxFromStart: number;
  y: number;
}

/**
 * Lõi Tầng 2 — **Lấp dải trần phẳng nối đuôi liên tục (`Skyline / Free-Fill`)**:
 * - Phủ từng hàng ngang từ `curY = roofStartY` lên tới `sheetW - margin` trong dải `[startX .. endX]`.
 * - Không chia ranh giới cứng theo số Mục: khi nhóm chính trên hàng hết phôi hoặc không còn vừa phần đuôi `[curX .. endX]`,
 *   tự động nối đuôi liên tục bằng thanh nhóm khác thỏa `h_thanh <= rowH + 0.5` và lọt khít phần dư chiều dài (ưu tiên cùng `h` trước).
 * - Tôn trọng tuyệt đối kỷ luật Tôn cuộn (`isCoilMode`: không xé lẻ 1..3 thanh sang đoạn sau) và kiểm định đa giác thật 100%.
 */
function fillRoofStripContinuousSkyline(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  startX: number,
  endX: number,
  roofStartY: number,
  geomGroups: RectPartGroup[],
  unusedByKey: Map<string, RawNestPart[]>,
  excludeTemplateKeys: Set<string>,
  usedSourceIdsOut: Set<string>,
  minCoverageRatio = 0.65,
  allowCrossItemTail = true,
  maxYLimitOverride?: number,
): {
  placedCount: number;
  roofEndX: number;
  roofTopY: number;
  records: RoofPlacedRecord[];
} {
  const g = ctx.rectGap;
  const spanW = cleanCoord(endX - startX);
  const maxYLimit = cleanCoord(
    maxYLimitOverride !== undefined
      ? Math.min(ctx.sheetW - ctx.margin, maxYLimitOverride)
      : ctx.sheetW - ctx.margin,
  );
  const records: RoofPlacedRecord[] = [];
  if (spanW <= 10 || roofStartY >= maxYLimit - 10) {
    return { placedCount: 0, roofEndX: startX, roofTopY: roofStartY, records };
  }

  let curY = roofStartY;
  let roofEndX = startX;
  let roofTopY = roofStartY;
  let totalPlaced = 0;

  while (curY < maxYLimit - 10) {
    const availH = cleanCoord(maxYLimit - curY);
    // Chọn nhóm dẫn đầu tốt nhất cho hàng trần hiện tại (tính đủ số hàng phủ được trong availH)
    let leadGroup: RectPartGroup | null = null;
    let leadTpl0: RotatedTemplateCache | null = null;
    let leadScore = -1;

    for (const gr of geomGroups) {
      if (excludeTemplateKeys.has(gr.templateKey)) continue;
      if (!allowCrossItemTail && usedSourceIdsOut.size > 0 && !usedSourceIdsOut.has(gr.sourceItemId)) {
        continue;
      }
      const pool = unusedByKey.get(gr.templateKey) ?? [];
      if (pool.length === 0) continue;
      const tpl0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
      if (tpl0.h > availH + SHEET_BOUND_EPS || tpl0.w > spanW + SHEET_BOUND_EPS) continue;

      const perRow = Math.floor((spanW + g + SHEET_BOUND_EPS) / (tpl0.w + g));
      const rowsFit = Math.floor((availH + g + SHEET_BOUND_EPS) / (tpl0.h + g));
      if (perRow <= 0 || rowsFit <= 0) continue;
      const takeRow = Math.min(pool.length, perRow);
      const takeMulti = Math.min(pool.length, rowsFit * perRow);
      const coveredW = cleanCoord(takeRow * tpl0.w + Math.max(0, takeRow - 1) * g);
      const fullExhausted = takeMulti === pool.length;
      if (ctx.isCoilMode && !fullExhausted && pool.length - takeMulti <= 3) continue;

      const effArea = takeMulti * gr.sample.areaMm2;
      const score = effArea + (coveredW >= spanW * minCoverageRatio ? 50000 : 0) + gr.w0 * 10;
      if (score > leadScore) {
        leadScore = score;
        leadGroup = gr;
        leadTpl0 = tpl0;
      }
    }

    if (!leadGroup || !leadTpl0) break;

    const rowH = leadTpl0.h;
    let curX = startX;
    let rowPlaced = 0;
    const rowTrialRecords: Array<{
      grKey: string;
      raw: RawNestPart;
      tpl0: RotatedTemplateCache;
      x: number;
    }> = [];
    const consumedInRow = new Map<string, number>();

    const peekNextFrom = (grKey: string): RawNestPart | null => {
      const pool = unusedByKey.get(grKey) ?? [];
      const usedCount = consumedInRow.get(grKey) ?? 0;
      return usedCount < pool.length ? pool[usedCount] : null;
    };

    // 1) Đặt liên tiếp nhóm dẫn đầu từ startX sang phải
    while (curX + leadTpl0.w <= endX + SHEET_BOUND_EPS) {
      const rp = peekNextFrom(leadGroup.templateKey);
      if (!rp) break;
      const pool = unusedByKey.get(leadGroup.templateKey) ?? [];
      const usedCount = consumedInRow.get(leadGroup.templateKey) ?? 0;
      if (ctx.isCoilMode && pool.length - (usedCount + 1) > 0 && pool.length - (usedCount + 1) <= 3 && totalPlaced === 0) {
        break;
      }
      rowTrialRecords.push({ grKey: leadGroup.templateKey, raw: rp, tpl0: leadTpl0, x: curX });
      consumedInRow.set(leadGroup.templateKey, usedCount + 1);
      curX = cleanCoord(curX + leadTpl0.w + g);
      rowPlaced++;
    }

    // 2) Nối đuôi liên tục phần dư `[curX .. endX]` (chỉ vượt sang mục khác khi allowCrossItemTail = true)
    while (curX < endX - 20) {
      const remSpan = cleanCoord(endX - curX);
      let bestTail: { gr: RectPartGroup; tpl0: RotatedTemplateCache; raw: RawNestPart; score: number } | null = null;
      for (const gr of geomGroups) {
        if (excludeTemplateKeys.has(gr.templateKey)) continue;
        if (!allowCrossItemTail && gr.sourceItemId !== leadGroup.sourceItemId) continue;
        const rp = peekNextFrom(gr.templateKey);
        if (!rp) continue;
        const tpl0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
        if (tpl0.h > rowH + 0.5 || tpl0.w > remSpan + SHEET_BOUND_EPS) continue;
        const pool = unusedByKey.get(gr.templateKey) ?? [];
        const usedCount = consumedInRow.get(gr.templateKey) ?? 0;
        const leftAfter = pool.length - (usedCount + 1);
        if (ctx.isCoilMode && leftAfter > 0 && leftAfter <= 3) continue;

        const sameH = Math.abs(tpl0.h - rowH) <= 0.5 ? 1 : 0;
        const sameItem = gr.sourceItemId === leadGroup.sourceItemId ? 1 : 0;
        const score = sameH * 100000 + sameItem * 10000 + tpl0.w * 10 + (leftAfter === 0 ? 500 : 0);
        if (!bestTail || score > bestTail.score) {
          bestTail = { gr, tpl0, raw: rp, score };
        }
      }
      if (!bestTail) break;
      const usedCount = consumedInRow.get(bestTail.gr.templateKey) ?? 0;
      rowTrialRecords.push({
        grKey: bestTail.gr.templateKey,
        raw: bestTail.raw,
        tpl0: bestTail.tpl0,
        x: curX,
      });
      consumedInRow.set(bestTail.gr.templateKey, usedCount + 1);
      curX = cleanCoord(curX + bestTail.tpl0.w + g);
      rowPlaced++;
    }

    if (rowPlaced === 0) break;

    const rowEndActual =
      rowTrialRecords.length > 0
        ? cleanCoord(rowTrialRecords[rowTrialRecords.length - 1].x + rowTrialRecords[rowTrialRecords.length - 1].tpl0.w)
        : startX;
    const rowCoveredW = cleanCoord(rowEndActual - startX);
    const allGroupsInRowExhausted = Array.from(consumedInRow.entries()).every(([k, cnt]) => {
      const pool = unusedByKey.get(k) ?? [];
      return cnt >= pool.length;
    });
    // Chặn phủ hàng đầu quá ngắn (< minCoverageRatio) nếu không vét cạn nhóm
    if (totalPlaced === 0 && !allGroupsInRowExhausted && rowCoveredW < spanW * minCoverageRatio) {
      break;
    }

    // Hiện thực hóa hàng trần với kiểm định đa giác thật 100%
    let actualRowPlaced = 0;
    let actualRowTopY = curY;
    for (const rec of rowTrialRecords) {
      if (
        !canPlaceWithoutCollision(
          b.ws,
          rec.tpl0,
          rec.x,
          curY,
          ctx.margin,
          ctx.gap,
          ctx.coEdge,
          true,
        )
      ) {
        continue;
      }
      addPartToBuilder(b, ctx, rec.raw, rec.tpl0, rec.x, curY);
      usedSourceIdsOut.add(rec.raw.sourceItemId);
      const pool = unusedByKey.get(rec.grKey) ?? [];
      const idxInPool = pool.findIndex((p) => p.uid === rec.raw.uid);
      if (idxInPool >= 0) {
        pool.splice(idxInPool, 1);
        unusedByKey.set(rec.grKey, pool);
      }
      records.push({
        raw: rec.raw,
        tpl0: rec.tpl0,
        dxFromStart: cleanCoord(rec.x - startX),
        y: curY,
      });
      roofEndX = Math.max(roofEndX, cleanCoord(rec.x + rec.tpl0.w));
      actualRowTopY = Math.max(actualRowTopY, cleanCoord(curY + rec.tpl0.h));
      actualRowPlaced++;
      totalPlaced++;
    }

    if (actualRowPlaced === 0) break;
    roofTopY = Math.max(roofTopY, actualRowTopY);
    curY = cleanCoord(actualRowTopY + g);
  }

  return { placedCount: totalPlaced, roofEndX, roofTopY, records };
}

/**
 * Tầng 1 — Sinh ứng viên toàn lô "Lớn trước – Nhỏ sau" cho bài toán nhiều tấm có phân tầng kích thước rõ rệt:
 *  - Bước 1: Neo khối cột lớn bám đáy `Y = 0` từ `X = 0` (độc lập số Mục).
 *  - Bước 2: Lấp dải trần phẳng liền mạch phía trên khối neo (thử cả biến thể 1 nhóm đồng nhất lẫn nối đuôi liên tục Skyline/Free-Fill).
 *  - Bước 3: Lấp dải trống bên phải sạch (tôn trọng tuyệt đối luật khóa đuôi Tôn cuộn và chế độ xoay hiệu lực).
 */
function buildLargeFirstAnchorCandidates(
  rectParts: RawNestPart[],
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  if (rectParts.length < 4 || ctx.effectiveMode === '90') return [];

  const geomGroups = groupRectPartsByGeom(rectParts, ctx.tplCache).sort(compareRectGroupLargeFirst);
  if (geomGroups.length < 2) return [];

  const maxW = geomGroups[0].w0;
  const minW = geomGroups[geomGroups.length - 1].w0;
  if (maxW < minW * 1.25 || maxW - minW < 150) return [];

  const usableArea = ctx.usableL * ctx.usableW;
  const totalRectArea = rectParts.reduce((s, p) => s + p.areaMm2, 0);
  // Bảo vệ hiệu năng cho tấm đơn hỗn hợp kèm cung tròn (VD Test #4 < 300 ms)
  if (totalRectArea <= usableArea * 0.92 && (arcParts.length > 0 || otherParts.length > 0)) {
    return [];
  }

  const g = ctx.rectGap;
  // Chọn nhóm lớn nhất theo thứ tự Lớn → Nhỏ có đủ diện tích mở khối neo (>= 15% tấm), tránh kẹt khi nhóm dài nhất chỉ còn 1–2 thanh lẻ
  const anchorGroup =
    geomGroups.find((gr) => gr.totalArea >= usableArea * 0.15) ?? geomGroups[0];
  const tplAnchor0 = getRotatedTemplate(anchorGroup.sample, 0, ctx.tplCache);
  if (!canFitAtAngle(tplAnchor0, ctx.usableL, ctx.usableW)) return [];

  const maxRows = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tplAnchor0.h + g)));
  const maxCols = Math.max(1, Math.floor((ctx.usableL + g + SHEET_BOUND_EPS) / (tplAnchor0.w + g)));
  const minOtherH = Math.min(...geomGroups.slice(1).map((gr) => gr.h0));

  const rowLimitSet = new Set<number>();
  rowLimitSet.add(maxRows);

  // Thử hạ 1..2 hàng khối neo khi hạ hàng giúp dải trần phẳng lấp thêm tầng nhỏ và tổng chiều cao phủ kín hơn hẳn (> 15 mm)
  const topAtMax = cleanCoord(maxRows * tplAnchor0.h + (maxRows - 1) * g);
  const remAtMax = cleanCoord(ctx.usableW - topAtMax - g);
  const rowsAtMax =
    remAtMax >= minOtherH - SHEET_BOUND_EPS
      ? Math.floor((remAtMax + g + SHEET_BOUND_EPS) / (minOtherH + g))
      : 0;
  const coverAtMax =
    rowsAtMax > 0
      ? cleanCoord(topAtMax + g + rowsAtMax * minOtherH + (rowsAtMax - 1) * g)
      : topAtMax;

  let prevRows = rowsAtMax;
  for (let drop = 1; drop <= 2; drop++) {
    const candRows = maxRows - drop;
    if (candRows < 2) break;
    const topCand = cleanCoord(candRows * tplAnchor0.h + (candRows - 1) * g);
    const remCand = cleanCoord(ctx.usableW - topCand - g);
    const rowsCand =
      remCand >= minOtherH - SHEET_BOUND_EPS
        ? Math.floor((remCand + g + SHEET_BOUND_EPS) / (minOtherH + g))
        : 0;
    const coverCand =
      rowsCand > 0
        ? cleanCoord(topCand + g + rowsCand * minOtherH + (rowsCand - 1) * g)
        : topCand;
    if (rowsCand > prevRows && coverCand > coverAtMax + 15) {
      rowLimitSet.add(candRows);
    }
    prevRows = rowsCand;
  }

  // Khi nhóm lớn nhất chỉ còn số thanh vừa đủ < maxRows hàng (tấm chuyển giao cuối của nhóm lớn):
  // đóng thành băng ngang phẳng bám đáy Y = 0 rồi phủ phẳng toàn bộ dải trên bằng nhóm lớn kế tiếp!
  const fullAnchorRowsAvail = Math.floor(anchorGroup.parts.length / maxCols);
  if (fullAnchorRowsAvail >= 1 && fullAnchorRowsAvail < maxRows) {
    rowLimitSet.add(fullAnchorRowsAvail);
  }

  const allow90 = ctx.effectiveMode === '0-90' || ctx.effectiveMode === 'smart';
  const out: SingleSheetBuilder[] = [];

  for (const rowLimit of rowLimitSet) {
    const buildAnchorWithRoofMode = (allowCrossItemTail: boolean): { builder: SingleSheetBuilder; roofTailGapMm: number } | null => {
      const b = createSingleSheetBuilder(ctx);
      const unusedByKey = new Map<string, RawNestPart[]>();
      for (const gr of geomGroups) {
        unusedByKey.set(gr.templateKey, [...gr.parts]);
      }

      // Bước 1: Đóng khối neo ngang `anchorGroup` với chiều cao `rowLimit` hàng bám đáy Y = 0
      const anchorPool = unusedByKey.get(anchorGroup.templateKey) ?? [];
      const colsToPlace = Math.min(maxCols, Math.floor(anchorPool.length / rowLimit));
      if (colsToPlace <= 0) return null;

      let anchorUsed = 0;
      let anchorEndX = ctx.margin;
      let anchorTopY = ctx.margin;

      for (let c = 0; c < colsToPlace; c++) {
        const colX = getNextBlockX(b, ctx, true);
        if (colX + tplAnchor0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
        let curY = ctx.margin;
        let colTopY = ctx.margin;
        const itemIds = new Set<string>();
        let placedInCol = 0;

        for (let r = 0; r < rowLimit && anchorUsed < anchorPool.length; r++) {
          const rp = anchorPool[anchorUsed];
          if (!canPlaceWithoutCollision(b.ws, tplAnchor0, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
            break;
          }
          addPartToBuilder(b, ctx, rp, tplAnchor0, colX, curY);
          itemIds.add(rp.sourceItemId);
          anchorUsed++;
          placedInCol++;
          colTopY = Math.max(colTopY, cleanCoord(curY + tplAnchor0.h));
          curY = cleanCoord(curY + tplAnchor0.h + g);
        }

        if (placedInCol === 0) break;
        commitBlock(b, {
          x: colX,
          width: tplAnchor0.w,
          topY: colTopY,
          baseKind: 'horiz',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
        anchorEndX = Math.max(anchorEndX, cleanCoord(colX + tplAnchor0.w));
        anchorTopY = Math.max(anchorTopY, colTopY);
      }

      if (anchorUsed === 0) return null;
      unusedByKey.set(anchorGroup.templateKey, anchorPool.slice(anchorUsed));

      const anchorSourceIds = new Set(anchorGroup.parts.map((p) => p.sourceItemId));
      const roofSourceIds = new Set<string>();

      // Bước 2: Lấp dải trần phẳng `[margin .. anchorEndX] × [anchorTopY + g .. sheetW - margin]`
      const roofStartY = cleanCoord(anchorTopY + g);
      const availRoofH = cleanCoord(ctx.sheetW - ctx.margin - roofStartY);
      const roofSpanW = cleanCoord(anchorEndX - ctx.margin);

      let roofEndX = 0;
      let roofTopY = anchorTopY;
      let roofRecords: RoofPlacedRecord[] = [];

      if (availRoofH >= minOtherH - SHEET_BOUND_EPS && roofSpanW > 10) {
        const roofRes = fillRoofStripContinuousSkyline(
          b,
          ctx,
          ctx.margin,
          anchorEndX,
          roofStartY,
          geomGroups,
          unusedByKey,
          new Set([anchorGroup.templateKey]),
          roofSourceIds,
          0.65,
          allowCrossItemTail,
        );
        if (roofRes.placedCount > 0) {
          roofEndX = roofRes.roofEndX;
          roofTopY = roofRes.roofTopY;
          roofRecords = roofRes.records;
          for (const blk of b.blocks) {
            blk.topY = Math.max(blk.topY, roofTopY);
          }
        }
      }

      // Bước 3: Lấp dải trống bên phải `[rightStartX .. sheetL - margin]` bằng ĐÚNG 1 nhóm sạch (chặn chắp vá nhiều mục)
      const rightStartX = getNextBlockX(b, ctx, true);
      const availRightW = cleanCoord(ctx.sheetL - ctx.margin - rightStartX);
      let finalBuilder = b;

    if (availRightW > 20) {
      interface RightPick {
        group: RectPartGroup;
        orient: 0 | 90;
        tpl: RotatedTemplateCache;
        cols: number;
        rows: number;
        placeCount: number;
        areaMm2: number;
        sameItemAsAnchor: boolean;
        leavesTallCornerGap: boolean;
      }

      const evalRightOptions = (excludeRoofItems: boolean): RightPick | null => {
        let bestRight: RightPick | null = null;
        for (const gr of geomGroups) {
          const pool = unusedByKey.get(gr.templateKey) ?? [];
          if (pool.length === 0) continue;
          if (excludeRoofItems && roofSourceIds.has(gr.sourceItemId)) continue;

          const orientations: Array<0 | 90> = allow90 ? [0, 90] : [0];
          for (const orient of orientations) {
            // Khóa tuyệt đối luật Tôn cuộn: sau khối ngang chính CẤM nhét thanh xoay đứng 90° khi loại còn >= 2 thanh!
            if (ctx.isCoilMode && orient === 90 && pool.length >= 2) continue;

            const tpl = getRotatedTemplate(gr.sample, orient, ctx.tplCache);
            if (tpl.w > availRightW + SHEET_BOUND_EPS || tpl.h > ctx.usableW + SHEET_BOUND_EPS) {
              continue;
            }
            const colsFit = Math.floor((availRightW + g + SHEET_BOUND_EPS) / (tpl.w + g));
            const rowsFit = Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl.h + g));
            if (colsFit <= 0 || rowsFit <= 0) continue;

            // Trên Tôn cuộn: chỉ nhận cột ngang ĐẦY (hoặc ngoại lệ đúng 1 thanh cuối)
            if (ctx.isCoilMode && orient === 0 && pool.length < rowsFit && pool.length > 1) {
              continue;
            }

            const maxPlace = ctx.isCoilMode && orient === 0
              ? Math.min(pool.length, Math.floor(pool.length / rowsFit) * rowsFit) || (pool.length === 1 ? 1 : 0)
              : Math.min(pool.length, colsFit * rowsFit);
            if (maxPlace <= 0) continue;

            const usedCols = Math.ceil(maxPlace / rowsFit);
            const lastColBars = maxPlace - (usedCols - 1) * rowsFit;
            const lastColH = cleanCoord(lastColBars * tpl.h + Math.max(0, lastColBars - 1) * g);
            const leavesTallCornerGap =
              ctx.usableW - lastColH >= 500 && tpl.w >= 100 && maxPlace < pool.length;

            const areaMm2 = maxPlace * gr.sample.areaMm2;
            const sameItemAsAnchor = anchorSourceIds.has(gr.sourceItemId);

            const isBetter =
              !bestRight ||
              (leavesTallCornerGap !== bestRight.leavesTallCornerGap && !leavesTallCornerGap) ||
              (leavesTallCornerGap === bestRight.leavesTallCornerGap &&
                (areaMm2 > bestRight.areaMm2 + 15000 ||
                  (Math.abs(areaMm2 - bestRight.areaMm2) <= 15000 &&
                    ((sameItemAsAnchor && !bestRight.sameItemAsAnchor) ||
                      (sameItemAsAnchor === bestRight.sameItemAsAnchor && gr.w0 > bestRight.group.w0)))));

            if (isBetter) {
              bestRight = {
                group: gr,
                orient,
                tpl,
                cols: usedCols,
                rows: rowsFit,
                placeCount: maxPlace,
                areaMm2,
                sameItemAsAnchor,
                leavesTallCornerGap,
              };
            }
          }
        }
        return bestRight;
      };

      // Ưu tiên tuyệt đối chọn nhóm khác `roofSourceIds` để bảo toàn `floorPenalty = 0` (không xé mục từ dải trần xuống đáy phải)
      const pickedRight = evalRightOptions(true);
      if (pickedRight) {
        const pool = unusedByKey.get(pickedRight.group.templateKey) ?? [];
        const sliceToPlace = pool.slice(0, pickedRight.placeCount);
        const actuallyPlaced =
          pickedRight.orient === 90
            ? placeRectPartsVerticalClean(b, ctx, sliceToPlace, pickedRight.cols)
            : placeRectPartsHorizontalClean(b, ctx, sliceToPlace, ctx.isCoilMode && sliceToPlace.length > 1);
        if (actuallyPlaced > 0) {
          unusedByKey.set(pickedRight.group.templateKey, pool.slice(actuallyPlaced));

          // Chống kẹp khe giữa tấm: nếu dải trần Bước 2 chừa đuôi hở >= 40 mm ở cao độ anchorTopY
          // và khối Bước 3 cao hơn hẳn đỉnh neo (rightColH > anchorTopY + 100 && >= roofTopY - 5),
          // dựng bản sắp đơn điệu đặt khối Bước 3 tại X = 0 rồi dời khối Neo + Trần sang phải để đuôi hở dạt sạch ra X_end!
          const uncoveredRoofTail = roofEndX > 0 ? cleanCoord(anchorEndX - roofEndX) : 0;
          const rightColH = cleanCoord(
            pickedRight.rows * pickedRight.tpl.h + Math.max(0, pickedRight.rows - 1) * g,
          );
          if (
            !ctx.isCoilMode &&
            roofRecords.length > 0 &&
            uncoveredRoofTail >= 40 &&
            rightColH > anchorTopY + 100 &&
            actuallyPlaced === pickedRight.cols * pickedRight.rows
          ) {
            const bMono = createSingleSheetBuilder(ctx);
            const rightPlacedMono =
              pickedRight.orient === 90
                ? placeRectPartsVerticalClean(bMono, ctx, sliceToPlace.slice(0, actuallyPlaced), pickedRight.cols)
                : placeRectPartsHorizontalClean(bMono, ctx, sliceToPlace.slice(0, actuallyPlaced), false);

            if (rightPlacedMono === actuallyPlaced) {
              const anchorStartX = getNextBlockX(bMono, ctx, true);
              let anchorMonoUsed = 0;
              for (let c = 0; c < colsToPlace && anchorMonoUsed < anchorUsed; c++) {
                const colX = c === 0 ? anchorStartX : getNextBlockX(bMono, ctx, true);
                if (colX + tplAnchor0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
                let curY = ctx.margin;
                let colTopY = ctx.margin;
                let placedInCol = 0;
                const itemIds = new Set<string>();
                for (let r = 0; r < rowLimit && anchorMonoUsed < anchorUsed; r++) {
                  const rp = anchorPool[anchorMonoUsed];
                  if (
                    !canPlaceWithoutCollision(
                      bMono.ws,
                      tplAnchor0,
                      colX,
                      curY,
                      ctx.margin,
                      ctx.gap,
                      ctx.coEdge,
                      true,
                    )
                  ) {
                    break;
                  }
                  addPartToBuilder(bMono, ctx, rp, tplAnchor0, colX, curY);
                  itemIds.add(rp.sourceItemId);
                  anchorMonoUsed++;
                  placedInCol++;
                  colTopY = Math.max(colTopY, cleanCoord(curY + tplAnchor0.h));
                  curY = cleanCoord(curY + tplAnchor0.h + g);
                }
                if (placedInCol === 0) break;
                commitBlock(bMono, {
                  x: colX,
                  width: tplAnchor0.w,
                  topY: colTopY,
                  baseKind: 'horiz',
                  isRectBlock: true,
                  baseSourceItemIds: itemIds,
                });
              }

              if (anchorMonoUsed === anchorUsed) {
                let roofMonoUsed = 0;
                let newMonoTopY = anchorTopY;
                for (const rec of roofRecords) {
                  const px = cleanCoord(anchorStartX + rec.dxFromStart);
                  if (
                    !canPlaceWithoutCollision(
                      bMono.ws,
                      rec.tpl0,
                      px,
                      rec.y,
                      ctx.margin,
                      ctx.gap,
                      ctx.coEdge,
                      true,
                    )
                  ) {
                    break;
                  }
                  addPartToBuilder(bMono, ctx, rec.raw, rec.tpl0, px, rec.y);
                  roofMonoUsed++;
                  newMonoTopY = Math.max(newMonoTopY, cleanCoord(rec.y + rec.tpl0.h));
                }
                if (roofMonoUsed === roofRecords.length) {
                  for (const blk of bMono.blocks) {
                    if (blk.x >= anchorStartX - 0.5) blk.topY = Math.max(blk.topY, newMonoTopY);
                  }
                  finalBuilder = bMono;
                }
              }
            }
          }
        }
      }
    }

      placeNonRectPartsOnSheet(finalBuilder, ctx, arcParts, otherParts, accessoryParts);
      const roofTailGapMm =
        roofEndX > 0
          ? cleanCoord(anchorEndX - roofEndX)
          : availRoofH >= minOtherH - SHEET_BOUND_EPS
            ? roofSpanW
            : 0;
      return finalBuilder.placedUids.size > 0
        ? { builder: finalBuilder, roofTailGapMm }
        : null;
    };

    const pureRes = buildAnchorWithRoofMode(false);
    if (pureRes) {
      out.push(pureRes.builder);
      if (totalRectArea > usableArea * 1.1 && pureRes.roofTailGapMm >= 250) {
        const mixedRes = buildAnchorWithRoofMode(true);
        if (mixedRes) out.push(mixedRes.builder);
      }
    }
  }

  // Biến thể neo ĐỨNG 90° cho nhóm phôi lớn nhất trên Tôn tấm rời (VD thanh 705×100 đứng 1 tầng cao 705 mm + 5 hàng ngang 397×90 trên đỉnh phẳng = 94%+, 0 hốc lõm)
  if (!ctx.isCoilMode && allow90) {
    const tplAnchor90 = getRotatedTemplate(anchorGroup.sample, 90, ctx.tplCache);
    if (canFitAtAngle(tplAnchor90, ctx.usableL, ctx.usableW)) {
      const tiers = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tplAnchor90.h + g)));
      const anchorTopY = cleanCoord(tiers * tplAnchor90.h + Math.max(0, tiers - 1) * g);
      const availRoofH = cleanCoord(ctx.usableW - anchorTopY - g);
      if (availRoofH >= minOtherH - SHEET_BOUND_EPS) {
        const bVert = createSingleSheetBuilder(ctx);
        const unusedByKey = new Map<string, RawNestPart[]>();
        for (const gr of geomGroups) {
          unusedByKey.set(gr.templateKey, [...gr.parts]);
        }
        const anchorPool = unusedByKey.get(anchorGroup.templateKey) ?? [];
        const placedV = placeRectPartsVerticalClean(bVert, ctx, anchorPool);
        if (placedV > 0) {
          unusedByKey.set(anchorGroup.templateKey, anchorPool.slice(placedV));
          const vertSpanW = cleanCoord(bVert.curX - ctx.margin);
          const roofStartY = cleanCoord(anchorTopY + g);

          let bestRoof: {
            group: RectPartGroup;
            tpl0: RotatedTemplateCache;
            perRow: number;
            rowsFit: number;
            placeCount: number;
            areaMm2: number;
          } | null = null;

          for (const gr of geomGroups) {
            if (gr.templateKey === anchorGroup.templateKey) continue;
            const pool = unusedByKey.get(gr.templateKey) ?? [];
            if (pool.length === 0) continue;
            const tpl0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
            if (tpl0.h > availRoofH + SHEET_BOUND_EPS || tpl0.w > vertSpanW + SHEET_BOUND_EPS) continue;
            const perRow = Math.floor((vertSpanW + g + SHEET_BOUND_EPS) / (tpl0.w + g));
            const rowsFit = Math.floor((availRoofH + g + SHEET_BOUND_EPS) / (tpl0.h + g));
            if (perRow <= 0 || rowsFit <= 0) continue;
            const placeCount = Math.min(pool.length, perRow * rowsFit);
            const areaMm2 = placeCount * gr.sample.areaMm2;
            if (!bestRoof || areaMm2 > bestRoof.areaMm2 + 15000) {
              bestRoof = { group: gr, tpl0, perRow, rowsFit, placeCount, areaMm2 };
            }
          }

          if (bestRoof) {
            const pool = unusedByKey.get(bestRoof.group.templateKey) ?? [];
            let placedRoof = 0;
            let curY = roofStartY;
            for (let r = 0; r < bestRoof.rowsFit && placedRoof < bestRoof.placeCount; r++) {
              let curX = ctx.margin;
              let rowPlaced = 0;
              for (let c = 0; c < bestRoof.perRow && placedRoof < bestRoof.placeCount; c++) {
                const rp = pool[placedRoof];
                if (
                  !canPlaceWithoutCollision(
                    bVert.ws,
                    bestRoof.tpl0,
                    curX,
                    curY,
                    ctx.margin,
                    ctx.gap,
                    ctx.coEdge,
                    true,
                  )
                ) {
                  break;
                }
                addPartToBuilder(bVert, ctx, rp, bestRoof.tpl0, curX, curY);
                placedRoof++;
                rowPlaced++;
                curX = cleanCoord(curX + bestRoof.tpl0.w + g);
              }
              if (rowPlaced === 0) break;
              curY = cleanCoord(curY + bestRoof.tpl0.h + g);
            }
          }

          placeNonRectPartsOnSheet(bVert, ctx, arcParts, otherParts, accessoryParts);
          if (bVert.placedUids.size > 0) {
            out.push(bVert);
          }
        }
      }
    }
  }

  return out;
}

interface MixedVertColumnItem {
  raw: RawNestPart;
  tpl: RotatedTemplateCache;
  ang: 90 | 270;
  dxRel: number;
  yRel: number;
  w: number;
  h: number;
  hasNotch: boolean;
}

interface MixedVertColumnPlan {
  width: number;
  height: number;
  bottomW: number;
  topW: number;
  isMixedWidth: boolean;
  isMixedItem: boolean;
  primaryKey: string;
  bottomItemId: string;
  upperItemIds: Set<string>;
  items: MixedVertColumnItem[];
}

interface VertAppendPlacement {
  tpl: RotatedTemplateCache;
  ang: 90 | 270;
  dxRel: number;
  yRel: number;
  newWidth: number;
  newHeight: number;
}

function createMixedVertColumn(raw: RawNestPart, tpl90: RotatedTemplateCache, hasNotch: boolean): MixedVertColumnPlan {
  return {
    width: tpl90.w,
    height: tpl90.h,
    bottomW: tpl90.w,
    topW: tpl90.w,
    isMixedWidth: false,
    isMixedItem: false,
    primaryKey: makeRectGeomKey(tpl90.h, tpl90.w, hasNotch),
    bottomItemId: raw.sourceItemId,
    upperItemIds: new Set<string>(),
    items: [
      {
        raw,
        tpl: tpl90,
        ang: 90,
        dxRel: 0,
        yRel: 0,
        w: tpl90.w,
        h: tpl90.h,
        hasNotch,
      },
    ],
  };
}

/**
 * Thử chồng 1 thanh đứng (`90°` hoặc lồng ngàm `270°`) lên đỉnh 1 cột dọc:
 * - Khóa cứng bất biến `w_trên <= w_dưới` (và không vượt bề rộng thanh ngay dưới `col.topW`).
 * - Căn sát mép trái cột `dxRel = 0` để giữ thẳng đường cắt đứng `X = colX`.
 * - Khi `allowNotchInterlock = true` và 2 thanh kề nhau đều có khấu ngàm cùng bề rộng, thử đảo `90° ↔ 270°`
 *   nếu tiết kiệm chiều cao Y thực tế (>= 1.5 mm) mà không chạm thanh cách 2 tầng bên dưới.
 */
function tryAppendToMixedVertColumn(
  col: MixedVertColumnPlan,
  raw: RawNestPart,
  tpl90: RotatedTemplateCache,
  hasNotch: boolean,
  ctx: SingleSheetBuildCtx,
  allowNotchInterlock: boolean,
): VertAppendPlacement | null {
  if (tpl90.w > col.bottomW + 0.5 || tpl90.w > col.topW + 0.5) {
    return null;
  }

  const g = ctx.rectGap;
  let bestAng: 90 | 270 = 90;
  let bestTpl = tpl90;
  let bestYRel = cleanCoord(col.height + g);
  let bestHeight = cleanCoord(bestYRel + tpl90.h);

  if (allowNotchInterlock && hasNotch && col.items.length > 0) {
    const prev = col.items[col.items.length - 1];
    if (prev.hasNotch && Math.abs(tpl90.w - prev.w) <= 0.5) {
      const nextAng: 90 | 270 = prev.ang === 90 ? 270 : 90;
      const candTpl = getRotatedTemplate(raw, nextAng, ctx.tplCache);
      if (candTpl.w <= col.bottomW + 0.5 && candTpl.w <= col.topW + 0.5) {
        const pitchY = getCachedNotchPitchY(
          prev.tpl,
          prev.raw.templateKey,
          candTpl,
          raw.templateKey,
          0,
          g,
          ctx.smartCache,
        );
        const interlockY = cleanCoord(prev.yRel + pitchY);
        const prev2Top =
          col.items.length >= 2
            ? cleanCoord(col.items[col.items.length - 2].yRel + col.items[col.items.length - 2].h + g)
            : 0;
        const interlockH = Math.max(col.height, cleanCoord(interlockY + candTpl.h));
        if (interlockY >= prev2Top - 0.05 && interlockH < bestHeight - 1.5) {
          bestAng = nextAng;
          bestTpl = candTpl;
          bestYRel = interlockY;
          bestHeight = interlockH;
        }
      }
    }
  }

  if (bestHeight > ctx.usableW + SHEET_BOUND_EPS) {
    return null;
  }

  return {
    tpl: bestTpl,
    ang: bestAng,
    dxRel: 0,
    yRel: bestYRel,
    newWidth: Math.max(col.width, bestTpl.w),
    newHeight: bestHeight,
  };
}

function commitAppendToMixedVertColumn(
  col: MixedVertColumnPlan,
  raw: RawNestPart,
  hasNotch: boolean,
  ap: VertAppendPlacement,
): void {
  if (Math.abs(ap.tpl.w - col.bottomW) > 0.5) {
    col.isMixedWidth = true;
  }
  if (raw.sourceItemId !== col.bottomItemId) {
    col.isMixedItem = true;
    col.upperItemIds.add(raw.sourceItemId);
  }
  col.items.push({
    raw,
    tpl: ap.tpl,
    ang: ap.ang,
    dxRel: ap.dxRel,
    yRel: ap.yRel,
    w: ap.tpl.w,
    h: ap.tpl.h,
    hasNotch,
  });
  col.width = ap.newWidth;
  col.height = ap.newHeight;
  col.topW = ap.tpl.w;
}

/**
 * Khóa đơn điệu chiều cao cột dọc từ Trái → Phải (`colHeight[0] >= colHeight[1] >= ...`):
 * - Triệt tiêu hoàn toàn khe ống khói giữa tấm và hốc góc trên-trái.
 * - Trong cùng dải chiều cao sát trần (chênh <= 5 mm), ưu tiên đẩy cột thuần của mục tầng trên
 *   ra bên TRÁI cột ghép để triệt tiêu `droppedRight` mà không vi phạm `colRiseViolationMm <= 5 mm`.
 * - Gom cột cùng bề rộng & cùng hình học đứng liền kề để tối ưu `Cắt Trùng Đường`.
 */
function sortVerticalColumnsMonotone(colsInput: MixedVertColumnPlan[]): MixedVertColumnPlan[] {
  const cols = [...colsInput];
  if (cols.length <= 1) return cols;

  cols.sort((a, b) => {
    const hDiff = b.height - a.height;
    if (Math.abs(hDiff) > 0.5) return hDiff;
    if (a.isMixedItem !== b.isMixedItem) return a.isMixedItem ? 1 : -1;
    if (Math.abs(b.width - a.width) > 0.5) return b.width - a.width;
    return a.primaryKey.localeCompare(b.primaryKey);
  });

  // Post-pass nhẹ chống `droppedRight` trong biên đơn điệu <= 5 mm:
  // nếu cột ghép i có mục M ở tầng trên, và phía phải có cột thuần j của mục M với chiều cao chênh <= 5 mm,
  // dịch cột thuần j lên ngay trước i (giữ mọi bước nhảy chiều cao <= 5 mm).
  for (let pass = 0; pass < 2; pass++) {
    let moved = false;
    for (let i = 0; i < cols.length; i++) {
      const mixedCol = cols[i];
      if (!mixedCol.isMixedItem || mixedCol.upperItemIds.size === 0) continue;
      for (let j = i + 1; j < cols.length; j++) {
        const cand = cols[j];
        if (cand.isMixedItem) continue;
        if (!mixedCol.upperItemIds.has(cand.bottomItemId)) continue;
        if (mixedCol.height - cand.height > 5) break; // đã sắp height DESC nên các cột sau còn thấp hơn
        cols.splice(j, 1);
        cols.splice(i, 0, cand);
        i++;
        moved = true;
      }
    }
    if (!moved) break;
  }

  return cols;
}

/**
 * Hiện thực hóa danh sách cột dọc đã sắp đơn điệu lên 1 tấm tôn với kiểm định đa giác thật 100%.
 */
function materializeVerticalColumnsOnBuilder(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  cols: MixedVertColumnPlan[],
): void {
  const g = ctx.rectGap;
  for (const col of cols) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + col.width > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) continue;

    let colPlaced = 0;
    let colRightX = colX;
    let colTopY = ctx.margin;
    const itemIds = new Set<string>();

    for (const entry of col.items) {
      const px = cleanCoord(colX + entry.dxRel);
      const py = cleanCoord(ctx.margin + entry.yRel);
      if (
        px + entry.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS ||
        py + entry.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
      ) {
        continue;
      }
      if (!canPlaceWithoutCollision(b.ws, entry.tpl, px, py, ctx.margin, ctx.gap, ctx.coEdge, true)) {
        continue;
      }
      addPartToBuilder(b, ctx, entry.raw, entry.tpl, px, py);
      itemIds.add(entry.raw.sourceItemId);
      colPlaced++;
      colRightX = Math.max(colRightX, cleanCoord(px + entry.w));
      colTopY = Math.max(colTopY, cleanCoord(py + entry.h));
    }

    if (colPlaced > 0) {
      const wActual = cleanCoord(colRightX - colX);
      commitBlock(b, {
        x: colX,
        width: wActual,
        topWidth: wActual,
        topY: colTopY,
        baseKind: 'vert',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });
    }
    if (ctx.sheetL - ctx.margin - (colRightX + g) < 15) break;
  }
}

/**
 * Thử dồn trọn vẹn các cột lẻ/khuyết hẹp hơn lên đầu cột khuyết rộng hơn (`w_trên <= w_dưới`)
 * để giảm số cột tổng và xóa sạch khe ống khói / đuôi vụn.
 */
function mergePartialNarrowerVertColumns(
  cols: MixedVertColumnPlan[],
  ctx: SingleSheetBuildCtx,
  allowNotchInterlock: boolean,
): MixedVertColumnPlan[] {
  if (cols.length < 2) return cols;
  const result = cols.map((c) => ({
    ...c,
    upperItemIds: new Set(c.upperItemIds),
    items: [...c.items],
  }));

  // Duyệt các cột khuyết theo thứ tự bề rộng hẹp nhất trước (bottomW ASC) -> thấp nhất trước (height ASC)
  // để cột hẹp hơn (VD 90×391) luôn được thử dồn lên cột khuyết rộng hơn (VD 100×391) trước khi bỏ qua
  let changed = true;
  while (changed) {
    changed = false;
    const partialIndices: number[] = [];
    for (let i = 0; i < result.length; i++) {
      if (result[i].height < ctx.usableW - 120) {
        partialIndices.push(i);
      }
    }
    if (partialIndices.length < 2) break;

    partialIndices.sort(
      (ia, ib) =>
        result[ia].bottomW - result[ib].bottomW ||
        result[ia].height - result[ib].height ||
        result[ia].items.length - result[ib].items.length,
    );

    for (const srcIdx of partialIndices) {
      const src = result[srcIdx];
      const trialTargets = result.map((c) => ({
        ...c,
        upperItemIds: new Set(c.upperItemIds),
        items: [...c.items],
      }));
      const srcItemsSorted = [...src.items].sort((a, b) => b.w - a.w || b.h - a.h);
      let allMoved = true;

      for (const it of srcItemsSorted) {
        const tpl90 = getRotatedTemplate(it.raw, 90, ctx.tplCache);
        let pickIdx = -1;
        let pickAp: VertAppendPlacement | null = null;
        let pickRem = Infinity;
        let pickSameWidth = false;

        for (let j = 0; j < trialTargets.length; j++) {
          if (j === srcIdx) continue;
          const dst = trialTargets[j];
          const ap = tryAppendToMixedVertColumn(dst, it.raw, tpl90, it.hasNotch, ctx, allowNotchInterlock);
          if (!ap) continue;
          const rem = ctx.usableW - ap.newHeight;
          const sameW = Math.abs(dst.bottomW - tpl90.w) <= 0.5;
          if (
            pickIdx < 0 ||
            (sameW && !pickSameWidth && rem <= pickRem + 60) ||
            (sameW === pickSameWidth && rem < pickRem - 0.5)
          ) {
            pickIdx = j;
            pickAp = ap;
            pickRem = rem;
            pickSameWidth = sameW;
          }
        }

        if (pickIdx >= 0 && pickAp) {
          commitAppendToMixedVertColumn(trialTargets[pickIdx], it.raw, it.hasNotch, pickAp);
        } else {
          allMoved = false;
          break;
        }
      }

      if (allMoved) {
        trialTargets.splice(srcIdx, 1);
        result.length = 0;
        result.push(...trialTargets);
        changed = true;
        break;
      }
    }
  }

  return result;
}

/**
 * Bộ sinh ứng viên **Ghép xen kẽ cột dọc (Mixed-Item Vertical Column Packing)**:
 * - Gom toàn bộ thanh đứng được (`t90` vừa `usableL × usableW`) theo hình học (không xé `inner-1` / `inner-2`).
 * - Vòng 1: Đóng gói 1D BFD **cùng bề rộng trước** (ưu tiên thẳng 2 mép cho `Cắt Trùng Đường` + lồng ngàm `90° ↔ 270°` không làm phình bề rộng cột).
 * - Vòng 2: Lấp cột lẻ/khuyết cho phép **`w_trên ≤ w_dưới`** (tuyệt đối cấm `w_trên > w_dưới`, căn sát mép trái `colX`).
 * - Vòng 3 (chế độ `0-90` / `smart`): Lai cột ngang đầy kín trần (`>= 92% usableW`, gọn X vượt trội `>= 15%` so với dựng đứng) tại `X = 0` rồi ghép xen kẽ cột dọc đơn điệu phần còn lại.
 * - Khóa đơn điệu chiều cao cột Trái → Phải (`colHeight[0] >= colHeight[1] >= ...`), triệt tiêu khe ống khói giữa tấm & hốc góc trên-trái.
 */
function buildMixedVerticalColumnCandidates(
  rectParts: RawNestPart[],
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  if (ctx.effectiveMode === '0' || rectParts.length < 2) return [];

  interface StandEntry {
    raw: RawNestPart;
    tpl90: RotatedTemplateCache;
    wKey: number;
    hasNotch: boolean;
  }

  const standEntries: StandEntry[] = [];
  const mustHorizParts: RawNestPart[] = [];
  for (const raw of rectParts) {
    const t90 = getRotatedTemplate(raw, 90, ctx.tplCache);
    if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) {
      const hasNotch = t90.polyAreaMm2 < t90.w * t90.h - 200;
      standEntries.push({
        raw,
        tpl90: t90,
        wKey: Math.round(t90.w * 2) / 2,
        hasNotch,
      });
    } else {
      mustHorizParts.push(raw);
    }
  }
  if (standEntries.length < 2) return [];

  // Chỉ kích hoạt khi có >= 2 chiều cao đứng phân biệt hoặc >= 2 bề rộng đứng phân biệt
  const distinctWKeys = new Set(standEntries.map((e) => e.wKey));
  const distinctHeights = new Set(standEntries.map((e) => Math.round(e.tpl90.h)));
  if (distinctWKeys.size <= 1 && distinctHeights.size <= 1) {
    return [];
  }

  // Bảo vệ hiệu năng cho các tấm đầu/giữa lô lớn (khi diện tích rổ đứng vượt xa 1.45 lần diện tích tấm và không ép 90°):
  // trên các tấm đầu đầy, khối đồng nhất / Neo Lớn trước đã kín 97–100%, chỉ kích hoạt ghép cột hỗn hợp ở 1–2 tấm cuối hoặc khi ép 90°
  const totalStandArea = standEntries.reduce((s, e) => s + e.raw.areaMm2, 0);
  if (ctx.effectiveMode !== '90' && totalStandArea > ctx.usableL * ctx.usableW * 1.45) {
    return [];
  }

  // Bảo vệ hiệu năng khi có cung tròn kèm nhiều phôi (VD Test #4 < 300 ms)
  if (arcParts.length > 0 && distinctWKeys.size > 1 && standEntries.length > 40) {
    return [];
  }

  // Khi bật Cắt Trùng Đường (coEdge = true), khóa bbox không chồng lấn để giữ đường cắt thẳng 0 mm sạch sẽ
  const allowNotchInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;

  // Vòng 1: Đóng gói 1D BFD CÙNG BỀ RỘNG trước (giữ 2 mép cột thẳng tuyệt đối cho Cắt Trùng Đường)
  const buildSameWidthFirstCols = (pool: StandEntry[]): MixedVertColumnPlan[] => {
    const bucketMap = new Map<number, StandEntry[]>();
    for (const e of pool) {
      const list = bucketMap.get(e.wKey);
      if (list) list.push(e);
      else bucketMap.set(e.wKey, [e]);
    }
    const sortedBuckets = Array.from(bucketMap.entries()).sort((a, b) => b[0] - a[0]);
    const allCols: MixedVertColumnPlan[] = [];

    for (const [, items] of sortedBuckets) {
      const sorted = [...items].sort(
        (a, b) =>
          b.tpl90.h - a.tpl90.h ||
          (a.hasNotch === b.hasNotch ? 0 : a.hasNotch ? -1 : 1) ||
          a.raw.sourceItemId.localeCompare(b.raw.sourceItemId),
      );
      const bucketCols: MixedVertColumnPlan[] = [];
      for (const e of sorted) {
        let bestIdx = -1;
        let bestAp: VertAppendPlacement | null = null;
        let bestRem = Infinity;
        let bestSameItem = false;

        for (let i = 0; i < bucketCols.length; i++) {
          const ap = tryAppendToMixedVertColumn(
            bucketCols[i],
            e.raw,
            e.tpl90,
            e.hasNotch,
            ctx,
            allowNotchInterlock,
          );
          if (!ap) continue;
          const rem = ctx.usableW - ap.newHeight;
          const sameItem = bucketCols[i].bottomItemId === e.raw.sourceItemId;
          if (
            bestIdx < 0 ||
            rem < bestRem - 1 ||
            (Math.abs(rem - bestRem) <= 1 && sameItem && !bestSameItem)
          ) {
            bestIdx = i;
            bestAp = ap;
            bestRem = rem;
            bestSameItem = sameItem;
          }
        }

        if (bestIdx >= 0 && bestAp) {
          commitAppendToMixedVertColumn(bucketCols[bestIdx], e.raw, e.hasNotch, bestAp);
        } else {
          bucketCols.push(createMixedVertColumn(e.raw, e.tpl90, e.hasNotch));
        }
      }
      allCols.push(...bucketCols);
    }
    return allCols;
  };

  // Vòng 2: Biến thể ghép đa bề rộng toàn cục (ưu tiên cùng bề rộng trước, sau đó cho phép w_trên <= w_dưới vào cột khuyết)
  const buildGlobalMixedWidthCols = (pool: StandEntry[]): MixedVertColumnPlan[] => {
    const sorted = [...pool].sort(
      (a, b) =>
        b.wKey - a.wKey ||
        b.tpl90.h - a.tpl90.h ||
        (a.hasNotch === b.hasNotch ? 0 : a.hasNotch ? -1 : 1) ||
        a.raw.sourceItemId.localeCompare(b.raw.sourceItemId),
    );
    const cols: MixedVertColumnPlan[] = [];
    for (const e of sorted) {
      let bestIdx = -1;
      let bestAp: VertAppendPlacement | null = null;
      let bestEffectiveRem = Infinity;
      let bestSameItem = false;

      for (let i = 0; i < cols.length; i++) {
        const col = cols[i];
        const ap = tryAppendToMixedVertColumn(col, e.raw, e.tpl90, e.hasNotch, ctx, allowNotchInterlock);
        if (!ap) continue;
        const rawRem = ctx.usableW - ap.newHeight;
        const sameW = Math.abs(col.bottomW - e.tpl90.w) <= 0.5;
        // Ưu tiên mạnh cột cùng bề rộng trước (tránh trộn bề rộng sớm khi cùng bề rộng vẫn khớp sát)
        const effRem = sameW ? rawRem : rawRem + 35;
        const sameItem = col.bottomItemId === e.raw.sourceItemId;
        if (
          bestIdx < 0 ||
          effRem < bestEffectiveRem - 1 ||
          (Math.abs(effRem - bestEffectiveRem) <= 1 && sameItem && !bestSameItem)
        ) {
          bestIdx = i;
          bestAp = ap;
          bestEffectiveRem = effRem;
          bestSameItem = sameItem;
        }
      }

      if (bestIdx >= 0 && bestAp) {
        commitAppendToMixedVertColumn(cols[bestIdx], e.raw, e.hasNotch, bestAp);
      } else {
        cols.push(createMixedVertColumn(e.raw, e.tpl90, e.hasNotch));
      }
    }
    return mergePartialNarrowerVertColumns(cols, ctx, allowNotchInterlock);
  };

  const planVariants: MixedVertColumnPlan[][] = [];
  const baseSameW = buildSameWidthFirstCols(standEntries);
  planVariants.push(sortVerticalColumnsMonotone(baseSameW));

  if (distinctWKeys.size >= 2) {
    const mergedPartial = mergePartialNarrowerVertColumns(baseSameW, ctx, allowNotchInterlock);
    if (mergedPartial.length < baseSameW.length) {
      planVariants.push(sortVerticalColumnsMonotone(mergedPartial));
    }
    const globalMixed = buildGlobalMixedWidthCols(standEntries);
    planVariants.push(sortVerticalColumnsMonotone(globalMixed));
  }

  const mustHorizGroups = mustHorizParts.length > 0
    ? groupRectParts(mustHorizParts, ctx.tplCache).sort(compareRectGroupLargeFirst)
    : [];

  const seenSig = new Set<string>();
  const out: SingleSheetBuilder[] = [];
  for (const plan of planVariants) {
    const sig = plan
      .map((c) => `${Math.round(c.width)}x${Math.round(c.height)}:${c.items.length}`)
      .join('|');
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);

    const b = createSingleSheetBuilder(ctx);
    materializeVerticalColumnsOnBuilder(b, ctx, plan);

    for (const g of mustHorizGroups) {
      let rem = g.parts;
      if (ctx.effectiveMode !== '90') {
        const onTop = tryFillTopStripHorizClean(b, ctx, rem, false);
        if (onTop > 0) rem = rem.slice(onTop);
      }
      if (rem.length > 0) {
        placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    if (b.placedUids.size > 0) {
      out.push(b);
    }
  }

  // Vòng 3 (chế độ 0-90 / smart): nếu có nhóm đứng được nhưng xếp cột NGANG ĐẦY kín sát trần (`>= 92% usableW`)
  // tiết kiệm bề rộng X >= 15% so với dựng đứng (VD 12×405×100@0 cao 1200 mm thay vì 2×100×405@90 cao 810 mm),
  // đóng các cột ngang đầy tại X = 0 trước rồi ghép xen kẽ cột dọc đơn điệu phần dư ở bên phải (giữ đơn điệu 1200 → ...).
  if (ctx.effectiveMode !== '90' && mustHorizParts.length === 0 && arcParts.length === 0) {
    const gGap = ctx.rectGap;
    const geomGroups = groupRectPartsByGeom(
      standEntries.map((e) => e.raw),
      ctx.tplCache,
    );
    const fullHorizChunks: Array<{ parts: RawNestPart[]; colHeight: number }> = [];
    const usedForHoriz = new Set<string>();

    for (const gg of geomGroups) {
      const t0 = getRotatedTemplate(gg.sample, 0, ctx.tplCache);
      const t90 = getRotatedTemplate(gg.sample, 90, ctx.tplCache);
      if (!canFitAtAngle(t0, ctx.usableL, ctx.usableW)) continue;
      const perHorizCol = Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t0.h + gGap));
      const perVertCol = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t90.h + gGap)));
      if (perHorizCol < 2 || gg.parts.length < perHorizCol) continue;
      const horizColH = cleanCoord(perHorizCol * t0.h + (perHorizCol - 1) * gGap);
      if (horizColH < ctx.usableW * 0.92) continue;
      const horizXPerBar = (t0.w + gGap) / perHorizCol;
      const vertXPerBar = (t90.w + gGap) / perVertCol;
      if (horizXPerBar <= vertXPerBar + 0.05) {
        const fullCount = Math.floor(gg.parts.length / perHorizCol) * perHorizCol;
        const take = gg.parts.slice(0, fullCount);
        for (const p of take) usedForHoriz.add(p.uid);
        fullHorizChunks.push({ parts: take, colHeight: horizColH });
      }
    }

    if (fullHorizChunks.length > 0) {
      fullHorizChunks.sort((a, b) => b.colHeight - a.colHeight);
      const remStand = standEntries.filter((e) => !usedForHoriz.has(e.raw.uid));
      const remSameW = remStand.length > 0 ? buildSameWidthFirstCols(remStand) : [];
      const remMerged =
        remStand.length > 0
          ? mergePartialNarrowerVertColumns(remSameW, ctx, allowNotchInterlock)
          : [];

      const hybridPlans =
        remMerged.length < remSameW.length ? [remMerged, remSameW] : [remSameW];
      let bHybridBestPlaced = 0;

      for (const hPlan of hybridPlans) {
        const bHybrid = createSingleSheetBuilder(ctx);
        for (const ch of fullHorizChunks) {
          placeRectPartsHorizontalClean(bHybrid, ctx, ch.parts, true);
        }
        if (hPlan.length > 0) {
          materializeVerticalColumnsOnBuilder(bHybrid, ctx, sortVerticalColumnsMonotone(hPlan));
        }
        placeNonRectPartsOnSheet(bHybrid, ctx, arcParts, otherParts, accessoryParts);
        if (bHybrid.placedUids.size > 0) {
          if (bHybrid.placedUids.size > bHybridBestPlaced) {
            bHybridBestPlaced = bHybrid.placedUids.size;
          }
          out.push(bHybrid);
        }
      }

      // Nếu phần dư có thanh khuyết ngàm mà xếp đứng phẳng không vừa hết tấm (VD Tấm #8 inward gap=2),
      // thử ghép cột lồng ngàm đứng 90°↔270° + phủ dải trần ngang phẳng (giữ đơn điệu 1194 → 1185 → 1083)
      if (
        allowNotchInterlock &&
        !ctx.coEdge &&
        remStand.length > 0 &&
        bHybridBestPlaced < rectParts.length &&
        remStand.some((e) => e.hasNotch)
      ) {
        const bHybridNotch = createSingleSheetBuilder(ctx);
        for (const ch of fullHorizChunks) {
          placeRectPartsHorizontalClean(bHybridNotch, ctx, ch.parts, true);
        }
        const remNotchRaw = remStand.filter((e) => e.hasNotch).map((e) => e.raw);
        const remPlainRaw = remStand.filter((e) => !e.hasNotch).map((e) => e.raw);
        const placedNotchSet = placeNotchChainVertBlocks(bHybridNotch, ctx, remNotchRaw);
        const leftoverAll = [
          ...remNotchRaw.filter((p) => !placedNotchSet.has(p.uid)),
          ...remPlainRaw,
        ];
        if (leftoverAll.length > 0) {
          const leftGroups = groupRectPartsByGeom(leftoverAll, ctx.tplCache).sort(
            compareRectGroupLargeFirst,
          );
          for (const lg of leftGroups) {
            let rem = lg.parts;
            const onTop = tryFillTopStripHorizClean(bHybridNotch, ctx, rem, true);
            if (onTop > 0) rem = rem.slice(onTop);
            if (rem.length > 0) {
              placeRectPartsVerticalClean(bHybridNotch, ctx, rem);
            }
          }
        }
        placeNonRectPartsOnSheet(bHybridNotch, ctx, arcParts, otherParts, accessoryParts);
        if (bHybridNotch.placedUids.size > 0) {
          out.push(bHybridNotch);
        }
      }
    }
  }

  return out;
}

/**
 * Tầng 2 — **Skyline / Free-Fill cho tấm cuối hỗn hợp** (có đồng thời thanh dài bắt buộc ngang như `V8 1357×110` và thanh đứng được):
 * - Đóng các cột ngang bắt buộc (`mustHoriz`) và lấp nối đuôi liên tục dải trần phía trên chúng bằng `fillRoofStripContinuousSkyline`
 *   (nâng khối thấp `~770..782` lên sát trần `~1180..1196`, xóa sạch hố kẹp `1357 × 434` & rút ngắn mạnh `X_end`).
 * - Phần thanh đứng được còn lại ghép cột dọc đơn điệu (cùng bề rộng trước + `w_trên <= w_dưới`), sau đó chuẩn hóa toàn cục
 *   chiều cao giảm dần từ Trái → Phải.
 */
function buildLastSheetSkylineFreeFill(
  rectParts: RawNestPart[],
  arcParts: RawNestPart[],
  otherParts: RawNestPart[],
  accessoryParts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  if (
    ctx.effectiveMode === '0' ||
    ctx.effectiveMode === '90' ||
    arcParts.length > 0 ||
    otherParts.length > 0 ||
    rectParts.length < 3
  ) {
    return [];
  }

  const totalRectArea = rectParts.reduce((s, p) => s + p.areaMm2, 0);
  if (totalRectArea > ctx.usableL * ctx.usableW * 1.15) {
    return [];
  }

  const mustHorizParts: RawNestPart[] = [];
  const standableParts: RawNestPart[] = [];
  for (const raw of rectParts) {
    const t90 = getRotatedTemplate(raw, 90, ctx.tplCache);
    if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) standableParts.push(raw);
    else mustHorizParts.push(raw);
  }
  if (mustHorizParts.length === 0 || standableParts.length === 0) {
    return [];
  }
  // Bảo toàn khóa đuôi Tôn cuộn khi không phải tấm cuối gọn 1 tấm
  if (ctx.isCoilMode && totalRectArea > ctx.usableL * ctx.usableW * 0.92) {
    return [];
  }

  const g = ctx.rectGap;
  const mustHorizGroups = groupRectPartsByGeom(mustHorizParts, ctx.tplCache).sort(
    compareRectGroupLargeFirst,
  );
  const standGroups = groupRectPartsByGeom(standableParts, ctx.tplCache).sort(
    compareRectGroupLargeFirst,
  );

  const packStandableToMonotoneVertCols = (parts: RawNestPart[]): MixedVertColumnPlan[] => {
    if (parts.length === 0) return [];
    const allowInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;
    const wBuckets = new Map<number, RawNestPart[]>();
    for (const rp of parts) {
      const t90 = getRotatedTemplate(rp, 90, ctx.tplCache);
      const wk = Math.round(t90.w * 2) / 2;
      const list = wBuckets.get(wk);
      if (list) list.push(rp);
      else wBuckets.set(wk, [rp]);
    }
    const cols: MixedVertColumnPlan[] = [];
    for (const [, items] of Array.from(wBuckets.entries()).sort((a, bW) => bW[0] - a[0])) {
      const sorted = [...items].sort(
        (a, bP) => bP.normW - a.normW || a.sourceItemId.localeCompare(bP.sourceItemId),
      );
      const bCols: MixedVertColumnPlan[] = [];
      for (const rp of sorted) {
        const t90 = getRotatedTemplate(rp, 90, ctx.tplCache);
        const hasNotch = t90.polyAreaMm2 < t90.w * t90.h - 200;
        let pickIdx = -1;
        let pickAp: VertAppendPlacement | null = null;
        let pickRem = Infinity;
        for (let i = 0; i < bCols.length; i++) {
          const ap = tryAppendToMixedVertColumn(bCols[i], rp, t90, hasNotch, ctx, allowInterlock);
          if (!ap) continue;
          const rem = ctx.usableW - ap.newHeight;
          if (pickIdx < 0 || rem < pickRem - 0.5) {
            pickIdx = i;
            pickAp = ap;
            pickRem = rem;
          }
        }
        if (pickIdx >= 0 && pickAp) {
          commitAppendToMixedVertColumn(bCols[pickIdx], rp, hasNotch, pickAp);
        } else {
          bCols.push(createMixedVertColumn(rp, t90, hasNotch));
        }
      }
      cols.push(...bCols);
    }
    const merged = mergePartialNarrowerVertColumns(cols, ctx, allowInterlock);
    return sortVerticalColumnsMonotone(merged);
  };

  interface PlannedHorizWithRoofCol {
    tpl0: RotatedTemplateCache;
    baseParts: Array<{ raw: RawNestPart; y: number }>;
    roofRecords: RoofPlacedRecord[];
    finalColTopY: number;
  }

  const buildVariant = (
    excludeRoofItemIds: Set<string>,
    roofMaxY: number,
  ): {
    builder: SingleSheetBuilder;
    usedRoofIds: Set<string>;
    shortFloorItemIds: Set<string>;
  } => {
    const bScratch = createSingleSheetBuilder(ctx);
    const unusedByKey = new Map<string, RawNestPart[]>();
    const excludeKeys = new Set<string>();
    for (const sg of standGroups) {
      unusedByKey.set(sg.templateKey, [...sg.parts]);
      if (excludeRoofItemIds.has(sg.sourceItemId)) {
        excludeKeys.add(sg.templateKey);
      }
    }
    const usedRoofIds = new Set<string>();
    const plannedHorizCols: PlannedHorizWithRoofCol[] = [];

    // 1) Lập kế hoạch từng cột bắt buộc ngang (`mustHoriz`, VD 7 thanh V8 1357×110) + lấp nối đuôi dải trần trên mỗi cột khuyết
    for (const mh of mustHorizGroups) {
      const tpl0 = getRotatedTemplate(mh.sample, 0, ctx.tplCache);
      if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) continue;
      const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
      let idx = 0;

      while (idx < mh.parts.length) {
        const colX = getNextBlockX(bScratch, ctx, true);
        if (colX + tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
        const take = Math.min(perCol, mh.parts.length - idx);
        let curY = ctx.margin;
        let colTopY = ctx.margin;
        const baseParts: Array<{ raw: RawNestPart; y: number }> = [];
        const itemIds = new Set<string>();

        for (let r = 0; r < take; r++) {
          const rp = mh.parts[idx];
          if (!canPlaceWithoutCollision(bScratch.ws, tpl0, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
            break;
          }
          addPartToBuilder(bScratch, ctx, rp, tpl0, colX, curY);
          baseParts.push({ raw: rp, y: curY });
          itemIds.add(rp.sourceItemId);
          idx++;
          colTopY = Math.max(colTopY, cleanCoord(curY + tpl0.h));
          curY = cleanCoord(curY + tpl0.h + g);
        }
        if (baseParts.length === 0) break;

        const colEndX = cleanCoord(colX + tpl0.w);
        let finalColTopY = colTopY;
        let roofRecords: RoofPlacedRecord[] = [];
        const roofStartY = cleanCoord(colTopY + g);
        if (roofMaxY - roofStartY >= 55) {
          const roofRes = fillRoofStripContinuousSkyline(
            bScratch,
            ctx,
            colX,
            colEndX,
            roofStartY,
            standGroups,
            unusedByKey,
            excludeKeys,
            usedRoofIds,
            0.4,
            true,
            roofMaxY,
          );
          if (roofRes.placedCount > 0) {
            finalColTopY = Math.max(finalColTopY, roofRes.roofTopY);
            roofRecords = roofRes.records;
          }
        }

        commitBlock(bScratch, {
          x: colX,
          width: tpl0.w,
          topY: finalColTopY,
          baseKind: 'horiz',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
        plannedHorizCols.push({ tpl0, baseParts, roofRecords, finalColTopY });
      }
    }

    // 2) Gom toàn bộ thanh đứng được còn lại sau khi trích lấp trần -> đóng cột dọc đơn điệu
    const remStandParts: RawNestPart[] = [];
    for (const sg of standGroups) {
      const pool = unusedByKey.get(sg.templateKey) ?? [];
      remStandParts.push(...pool);
    }
    const sortedVertCols = packStandableToMonotoneVertCols(remStandParts);
    const orderedHorizCols = [...plannedHorizCols].sort((a, colB) => colB.finalColTopY - a.finalColTopY);
    const refHorizTopY = orderedHorizCols.length > 0 ? orderedHorizCols[0].finalColTopY : 0;

    // 3) Chia cột đứng theo chiều cao so với `V8 + trần`:
    //    - `tallVertCols` (`colHeight >= finalColTopY - 5`) đặt bên TRÁI
    //    - `orderedHorizCols` (`V8 + dải trần`) đặt ở GIỮA
    //    - `shortVertCols` (`colHeight < finalColTopY - 5`) đặt sang PHẢI
    const tallVertCols: MixedVertColumnPlan[] = [];
    const shortVertCols: MixedVertColumnPlan[] = [];
    for (const col of sortedVertCols) {
      if (col.height >= refHorizTopY - 5) tallVertCols.push(col);
      else shortVertCols.push(col);
    }
    const shortFloorItemIds = new Set<string>();
    for (const col of shortVertCols) {
      if (col.bottomItemId) shortFloorItemIds.add(col.bottomItemId);
    }

    const b = createSingleSheetBuilder(ctx);
    if (tallVertCols.length > 0) {
      materializeVerticalColumnsOnBuilder(b, ctx, tallVertCols);
    }
    for (const hcol of orderedHorizCols) {
      const colX = getNextBlockX(b, ctx, true);
      if (colX + hcol.tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) continue;
      let placedBase = 0;
      let topY = ctx.margin;
      const itemIds = new Set<string>();
      for (const bp of hcol.baseParts) {
        if (!canPlaceWithoutCollision(b.ws, hcol.tpl0, colX, bp.y, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          break;
        }
        addPartToBuilder(b, ctx, bp.raw, hcol.tpl0, colX, bp.y);
        itemIds.add(bp.raw.sourceItemId);
        topY = Math.max(topY, cleanCoord(bp.y + hcol.tpl0.h));
        placedBase++;
      }
      if (placedBase === 0) continue;
      for (const rec of hcol.roofRecords) {
        const rx = cleanCoord(colX + rec.dxFromStart);
        if (!canPlaceWithoutCollision(b.ws, rec.tpl0, rx, rec.y, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          continue;
        }
        addPartToBuilder(b, ctx, rec.raw, rec.tpl0, rx, rec.y);
        topY = Math.max(topY, cleanCoord(rec.y + rec.tpl0.h));
      }
      commitBlock(b, {
        x: colX,
        width: hcol.tpl0.w,
        topY,
        baseKind: 'horiz',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });
    }
    if (shortVertCols.length > 0) {
      materializeVerticalColumnsOnBuilder(b, ctx, shortVertCols);
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return { builder: b, usedRoofIds, shortFloorItemIds };
  };

  const out: SingleSheetBuilder[] = [];
  const v1 = buildVariant(new Set<string>(), ctx.sheetW - ctx.margin);
  if (v1.builder.placedUids.size > 0) out.push(v1.builder);

  // Biến thể tối ưu cuối tấm: đóng cột đứng cân bằng dài+ngắn (nâng minColHeight và giảm số cột)
  // rồi đặt khối bắt buộc ngang (`mustHoriz`) + dải trần rút từ cột cuối ở mép PHẢI `X_end` với trần <= `minVertColH + 4`
  // → đảm bảo 100% `floorPenalty = 0` (không có phôi nào bên phải khối trần), `trappedPitCount = 0`, `colRise <= 5` và `<= 2` mảng tôn thừa!
  const packStandableBalancedVertCols = (parts: RawNestPart[]): MixedVertColumnPlan[] => {
    if (parts.length === 0) return [];
    const allowInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;
    const wBuckets = new Map<number, RawNestPart[]>();
    for (const rp of parts) {
      const t90 = getRotatedTemplate(rp, 90, ctx.tplCache);
      const wk = Math.round(t90.w * 2) / 2;
      const list = wBuckets.get(wk);
      if (list) list.push(rp);
      else wBuckets.set(wk, [rp]);
    }
    const cols: MixedVertColumnPlan[] = [];
    for (const [, items] of Array.from(wBuckets.entries()).sort((a, bW) => bW[0] - a[0])) {
      const pool = [...items].sort(
        (a, bP) => bP.normW - a.normW || a.sourceItemId.localeCompare(bP.sourceItemId),
      );
      const bCols: MixedVertColumnPlan[] = [];
      // Mở cột từ thanh dài nhất còn lại rồi ghép tối ưu bằng thanh ngắn nhất còn lại khi ghép dài+ngắn cao hơn ghép dài+dài
      while (pool.length > 0) {
        const first = pool.shift()!;
        const tFirst = getRotatedTemplate(first, 90, ctx.tplCache);
        const firstNotch = tFirst.polyAreaMm2 < tFirst.w * tFirst.h - 200;
        const col = createMixedVertColumn(first, tFirst, firstNotch);

        // Thử ghép liên tiếp từ cuối pool (ngắn nhất) nếu ghép được >= 2 thanh ngắn đạt cao hơn 1 thanh dài kế tiếp
        let appendedShort = false;
        if (pool.length >= 2) {
          const shortLast = pool[pool.length - 1];
          const tShort = getRotatedTemplate(shortLast, 90, ctx.tplCache);
          const longNext = pool[0];
          const tLong = getRotatedTemplate(longNext, 90, ctx.tplCache);
          if (tShort.h < tLong.h - 20) {
            const fitShortCount = Math.floor(
              (ctx.usableW - col.height + SHEET_BOUND_EPS) / (tShort.h + g),
            );
            const shortTotalAdd = fitShortCount * (tShort.h + g);
            const longAdd = col.height + g + tLong.h <= ctx.usableW + SHEET_BOUND_EPS ? tLong.h + g : 0;
            if (fitShortCount >= 2 && shortTotalAdd > longAdd + 20) {
              for (let k = 0; k < fitShortCount && pool.length > 0; k++) {
                const cand = pool[pool.length - 1];
                const tCand = getRotatedTemplate(cand, 90, ctx.tplCache);
                const cNotch = tCand.polyAreaMm2 < tCand.w * tCand.h - 200;
                const ap = tryAppendToMixedVertColumn(col, cand, tCand, cNotch, ctx, allowInterlock);
                if (!ap) break;
                commitAppendToMixedVertColumn(col, cand, cNotch, ap);
                pool.pop();
                appendedShort = true;
              }
            }
          }
        }
        if (!appendedShort) {
          // Ghép tiếp best-fit từ dài xuống ngắn cho tới khi đầy cột
          let progressed = true;
          while (progressed && pool.length > 0) {
            progressed = false;
            let bestIdx = -1;
            let bestAp: VertAppendPlacement | null = null;
            let bestRem = Infinity;
            for (let i = 0; i < pool.length; i++) {
              const cand = pool[i];
              const tCand = getRotatedTemplate(cand, 90, ctx.tplCache);
              const cNotch = tCand.polyAreaMm2 < tCand.w * tCand.h - 200;
              const ap = tryAppendToMixedVertColumn(col, cand, tCand, cNotch, ctx, allowInterlock);
              if (!ap) continue;
              const rem = ctx.usableW - ap.newHeight;
              if (bestIdx < 0 || rem < bestRem - 0.5) {
                bestIdx = i;
                bestAp = ap;
                bestRem = rem;
              }
            }
            if (bestIdx >= 0 && bestAp) {
              const cand = pool.splice(bestIdx, 1)[0];
              const tCand = getRotatedTemplate(cand, 90, ctx.tplCache);
              const cNotch = tCand.polyAreaMm2 < tCand.w * tCand.h - 200;
              commitAppendToMixedVertColumn(col, cand, cNotch, bestAp);
              progressed = true;
            }
          }
        }
        bCols.push(col);
      }
      cols.push(...bCols);
    }
    const merged = mergePartialNarrowerVertColumns(cols, ctx, allowInterlock);
    return sortVerticalColumnsMonotone(merged);
  };

  const buildBalancedSheetWithFarRightHoriz = (
    fullHorizCols: Array<{ tpl0: RotatedTemplateCache; parts: RawNestPart[] }>,
    standPartsInput: RawNestPart[],
  ): SingleSheetBuilder | null => {
    const balVertCols = packStandableBalancedVertCols(standPartsInput);
    const stolenIdxSet = new Set<number>();
    const plannedCols: PlannedHorizWithRoofCol[] = [];
    let nextStealIdx = balVertCols.length - 1;

    for (const mh of mustHorizGroups) {
      const tpl0 = getRotatedTemplate(mh.sample, 0, ctx.tplCache);
      if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) continue;
      const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
      let idx = 0;
      while (idx < mh.parts.length) {
        const take = Math.min(perCol, mh.parts.length - idx);
        const baseParts: Array<{ raw: RawNestPart; y: number }> = [];
        let curY = ctx.margin;
        let colTopY = ctx.margin;
        for (let r = 0; r < take; r++) {
          baseParts.push({ raw: mh.parts[idx], y: curY });
          idx++;
          colTopY = cleanCoord(curY + tpl0.h);
          curY = cleanCoord(curY + tpl0.h + g);
        }

        const roofRecords: RoofPlacedRecord[] = [];
        let roofY = cleanCoord(colTopY + g);
        let finalColTopY = colTopY;

        // Rút các cột đứng ngắn nhất ở đuôi đặt ngang lên trần khối mustHoriz, giữ trần <= chiều cao cột đứng kế trái + 4 mm
        while (nextStealIdx >= 0) {
          const leftNeighborH =
            nextStealIdx > 0 ? balVertCols[nextStealIdx - 1].height : ctx.sheetW - ctx.margin;
          const col = balVertCols[nextStealIdx];
          const rowTpls = col.items.map((it) => ({
            raw: it.raw,
            tpl0: getRotatedTemplate(it.raw, 0, ctx.tplCache),
          }));
          const rowW = cleanCoord(
            rowTpls.reduce((s, r) => s + r.tpl0.w, 0) + Math.max(0, rowTpls.length - 1) * g,
          );
          const rowH = Math.max(...rowTpls.map((r) => r.tpl0.h));
          if (rowW > tpl0.w + SHEET_BOUND_EPS) break;
          if (roofY + rowH > Math.min(ctx.sheetW - ctx.margin, leftNeighborH + 4) + SHEET_BOUND_EPS) {
            break;
          }
          let dx = 0;
          for (const rt of rowTpls) {
            roofRecords.push({ raw: rt.raw, tpl0: rt.tpl0, dxFromStart: dx, y: roofY });
            dx = cleanCoord(dx + rt.tpl0.w + g);
          }
          finalColTopY = cleanCoord(roofY + rowH);
          roofY = cleanCoord(finalColTopY + g);
          stolenIdxSet.add(nextStealIdx);
          nextStealIdx--;
        }

        plannedCols.push({ tpl0, baseParts, roofRecords, finalColTopY });
      }
    }

    if (plannedCols.length === 0) return null;

    const leftVertCols = balVertCols.filter((_, ci) => !stolenIdxSet.has(ci));
    const orderedHorizCols = [...plannedCols].sort((a, colB) => colB.finalColTopY - a.finalColTopY);
    const bBal = createSingleSheetBuilder(ctx);

    // Đặt trước các cột ngang đầy sát trần (VD 15 × 80 = 1200 mm) ở mép trái X = 0 (đỉnh cao nhất, 0 hở đỉnh)
    for (const fh of fullHorizCols) {
      const colX = getNextBlockX(bBal, ctx, true);
      if (colX + fh.tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      let curY = ctx.margin;
      let topY = ctx.margin;
      const itemIds = new Set<string>();
      for (const rp of fh.parts) {
        if (!canPlaceWithoutCollision(bBal.ws, fh.tpl0, colX, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          break;
        }
        addPartToBuilder(bBal, ctx, rp, fh.tpl0, colX, curY);
        itemIds.add(rp.sourceItemId);
        topY = cleanCoord(curY + fh.tpl0.h);
        curY = cleanCoord(curY + fh.tpl0.h + g);
      }
      if (itemIds.size > 0) {
        commitBlock(bBal, {
          x: colX,
          width: fh.tpl0.w,
          topY,
          baseKind: 'horiz',
          isRectBlock: true,
          baseSourceItemIds: itemIds,
        });
      }
    }

    if (leftVertCols.length > 0) materializeVerticalColumnsOnBuilder(bBal, ctx, leftVertCols);

    for (const hcol of orderedHorizCols) {
      const colX = getNextBlockX(bBal, ctx, true);
      if (colX + hcol.tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) continue;
      let placedBase = 0;
      let topY = ctx.margin;
      const itemIds = new Set<string>();
      for (const bp of hcol.baseParts) {
        if (!canPlaceWithoutCollision(bBal.ws, hcol.tpl0, colX, bp.y, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          break;
        }
        addPartToBuilder(bBal, ctx, bp.raw, hcol.tpl0, colX, bp.y);
        itemIds.add(bp.raw.sourceItemId);
        topY = Math.max(topY, cleanCoord(bp.y + hcol.tpl0.h));
        placedBase++;
      }
      if (placedBase === 0) continue;
      for (const rec of hcol.roofRecords) {
        const rx = cleanCoord(colX + rec.dxFromStart);
        if (!canPlaceWithoutCollision(bBal.ws, rec.tpl0, rx, rec.y, ctx.margin, ctx.gap, ctx.coEdge, true)) {
          continue;
        }
        addPartToBuilder(bBal, ctx, rec.raw, rec.tpl0, rx, rec.y);
        topY = Math.max(topY, cleanCoord(rec.y + rec.tpl0.h));
      }
      commitBlock(bBal, {
        x: colX,
        width: hcol.tpl0.w,
        topY,
        baseKind: 'horiz',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });
    }
    placeNonRectPartsOnSheet(bBal, ctx, arcParts, otherParts, accessoryParts);
    return bBal.placedUids.size > 0 ? bBal : null;
  };

  if (mustHorizGroups.length > 0) {
    const bBalPure = buildBalancedSheetWithFarRightHoriz([], standableParts);
    if (bBalPure) out.push(bBalPure);

    // Nếu nhóm thanh đứng được có khổ ngang chia kín sát trần (dư đỉnh <= 40 mm, VD 15×80 = 1200 mm)
    // để khử dải tôn thừa mỏng 100..150 mm trên đầu cột đứng và rút ngắn thêm X_end: trích cột ngang đầy trước!
    const fullHorizCols: Array<{ tpl0: RotatedTemplateCache; parts: RawNestPart[] }> = [];
    const remStandAfterFullHoriz: RawNestPart[] = [];
    for (const sg of standGroups) {
      const tpl0 = getRotatedTemplate(sg.sample, 0, ctx.tplCache);
      const perFullCol = Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g));
      const fullColH = perFullCol > 0 ? cleanCoord(perFullCol * tpl0.h + (perFullCol - 1) * g) : 0;
      const topGap = cleanCoord(ctx.usableW - fullColH);
      const numFullCols = perFullCol > 0 ? Math.floor(sg.parts.length / perFullCol) : 0;
      if (numFullCols >= 1 && topGap <= 40 && tpl0.w < ctx.usableW) {
        let idx = 0;
        for (let c = 0; c < numFullCols; c++) {
          fullHorizCols.push({ tpl0, parts: sg.parts.slice(idx, idx + perFullCol) });
          idx += perFullCol;
        }
        if (idx < sg.parts.length) {
          remStandAfterFullHoriz.push(...sg.parts.slice(idx));
        }
      } else {
        remStandAfterFullHoriz.push(...sg.parts);
      }
    }
    if (fullHorizCols.length > 0) {
      const bBalFullHoriz = buildBalancedSheetWithFarRightHoriz(fullHorizCols, remStandAfterFullHoriz);
      if (bBalFullHoriz) out.push(bBalFullHoriz);
    }
  }

  return out;
}

/**
 * Tầng 3 — **Chuẩn hóa đơn điệu toàn cục theo khối độc lập (`Đứng/cao sang Trái → Ngang/thấp sang Phải`)**:
 * - Gom các phôi đã đặt thành từng siêu-khối độc lập theo hình chiếu trục X (khối neo + trần đi chung 1 siêu-khối, không tách rời).
 * - Tuyệt đối không chạm tấm chứa `arcParts` / chi tiết phi chữ nhật (`!coEdgeEligible`) và không phá khóa đuôi Tôn cuộn.
 * - Khi phát hiện siêu-khối thấp đứng trước siêu-khối cao hơn (`> 5 mm`), tự dịch siêu-khối theo `maxY DESC`,
 *   ưu tiên khối đứng trước khối ngang cùng chiều cao, kiểm định đa giác thật 100% và đảm bảo không tăng `floorPenalty`.
 */
function normalizeSheetBlocksMonotone(
  b: SingleSheetBuilder,
  rawByUid: Map<string, RawNestPart>,
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder {
  const pls = b.ws.placements;
  if (pls.length < 2) return b;
  // Khóa biên: chỉ xử lý tấm thuần thanh chữ nhật (tuyệt đối không chạm arcParts / accessory / chi tiết phi chữ nhật)
  if (pls.some((p) => !p.coEdgeEligible)) return b;

  // Trên Tôn cuộn, không đảo vị trí khối ngang và khối đứng nếu cùng tồn tại cả 2 hướng
  if (ctx.isCoilMode) {
    const hasHoriz = pls.some((p) => Math.abs(p.rotationDeg % 180) < 1e-3);
    const hasVert = pls.some((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
    if (hasHoriz && hasVert) return b;
  }

  // Gom siêu-khối theo hình chiếu trục X giao nhau (dung sai nhỏ hơn khe cắt để tách đúng các cột độc lập)
  const sortedByX = [...pls].sort((a, pB) => a.x - pB.x || a.y - pB.y);
  interface SuperBlock {
    minX: number;
    maxX: number;
    maxY: number;
    width: number;
    isVertBase: boolean;
    parts: NestedPartPlacement[];
  }
  const superBlocks: SuperBlock[] = [];
  for (const p of sortedByX) {
    const pMinX = p.x;
    const pMaxX = cleanCoord(p.x + p.placedWidth);
    const pMaxY = cleanCoord(p.y + p.placedHeight);
    const last = superBlocks[superBlocks.length - 1];
    if (last && pMinX < last.maxX - 0.1) {
      last.parts.push(p);
      if (pMaxX > last.maxX) last.maxX = pMaxX;
      if (pMaxY > last.maxY) last.maxY = pMaxY;
      last.width = cleanCoord(last.maxX - last.minX);
    } else {
      superBlocks.push({
        minX: pMinX,
        maxX: pMaxX,
        maxY: pMaxY,
        width: cleanCoord(pMaxX - pMinX),
        isVertBase: Math.abs((p.rotationDeg % 180) - 90) < 1e-3,
        parts: [p],
      });
    }
  }

  if (superBlocks.length < 2) return b;

  // Kiểm tra nhanh: nếu đã đơn điệu (mọi siêu-khối sau <= siêu-khối trước + 5 mm), trả về ngay O(N)
  let alreadyMonotone = true;
  let minPrevY = superBlocks[0].maxY;
  for (let i = 1; i < superBlocks.length; i++) {
    if (superBlocks[i].maxY > minPrevY + 5) {
      alreadyMonotone = false;
      break;
    }
    if (superBlocks[i].maxY < minPrevY) minPrevY = superBlocks[i].maxY;
  }
  if (alreadyMonotone) return b;

  // Gắn cờ isVertBase chính xác theo phôi bám đáy Y = 0 của siêu-khối
  for (const sb of superBlocks) {
    const floorParts = sb.parts.filter((p) => p.y <= 0.5);
    sb.isVertBase =
      floorParts.length > 0 &&
      floorParts.every((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
  }

  // Sắp xếp toàn cục: chiều cao maxY GIẢM DẦN → khối đứng trước khối ngang (Đứng/cao Trái → Ngang/thấp Phải) → rộng lớn hơn trước
  const ordered = [...superBlocks].sort((a, sbB) => {
    const dy = sbB.maxY - a.maxY;
    if (Math.abs(dy) > 2) return dy;
    if (a.isVertBase !== sbB.isVertBase) return a.isVertBase ? -1 : 1;
    if (Math.abs(sbB.width - a.width) > 0.5) return sbB.width - a.width;
    return a.minX - sbB.minX;
  });

  const g = ctx.rectGap;
  const bNorm = createSingleSheetBuilder(ctx);
  let curX = ctx.margin;

  for (const sb of ordered) {
    const dx = cleanCoord(curX - sb.minX);
    if (curX + sb.width > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
      return b;
    }
    const itemIds = new Set<string>();
    for (const p of sb.parts) {
      const raw = rawByUid.get(p.uid);
      if (!raw) return b;
      const ang = ((((Math.round(p.rotationDeg) % 360) + 360) % 360) as 0 | 90 | 180 | 270);
      const tpl = getRotatedTemplate(raw, ang, ctx.tplCache);
      const nx = cleanCoord(p.x + dx);
      const ny = cleanCoord(p.y);
      if (
        nx < ctx.margin - 0.05 ||
        nx + tpl.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS ||
        ny < ctx.margin - 0.05 ||
        ny + tpl.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
      ) {
        return b;
      }
      if (!canPlaceWithoutCollision(bNorm.ws, tpl, nx, ny, ctx.margin, ctx.gap, ctx.coEdge, true)) {
        return b;
      }
      addPartToBuilder(bNorm, ctx, raw, tpl, nx, ny);
      itemIds.add(raw.sourceItemId);
    }
    commitBlock(bNorm, {
      x: curX,
      width: sb.width,
      topWidth: sb.width,
      topY: sb.maxY,
      baseKind: sb.isVertBase ? 'vert' : 'horiz',
      isRectBlock: true,
      baseSourceItemIds: itemIds,
    });
    curX = cleanCoord(curX + sb.width + g);
  }

  if (bNorm.placedUids.size !== b.placedUids.size) return b;

  // Khóa an toàn nhanh O(N): dịch ngang siêu-khối không đổi xếp chồng dọc bên trong, chỉ cần kiểm tra không làm tăng lỗi tụt tầng (hasDroppedRight)
  const countDroppedRight = (sheetPls: NestedPartPlacement[]): number => {
    let cnt = 0;
    const byItem = new Map<string, NestedPartPlacement[]>();
    for (const p of sheetPls) {
      if (!p.coEdgeEligible) continue;
      const list = byItem.get(p.sourceItemId);
      if (list) list.push(p);
      else byItem.set(p.sourceItemId, [p]);
    }
    for (const [itemId, list] of byItem.entries()) {
      let minElevX = Infinity;
      let maxFloorX = -Infinity;
      for (const p of list) {
        if (p.y <= 0.5) {
          if (p.x > maxFloorX) maxFloorX = p.x;
        } else {
          // Chỉ tính phôi gác lên mục khác
          const pIsVert = Math.abs((p.rotationDeg % 180) - 90) < 1e-3;
          let onOther = false;
          for (const other of sheetPls) {
            if (other.sourceItemId === itemId || !other.coEdgeEligible) continue;
            if (other.y + other.placedHeight > p.y + 0.5) continue;
            const ov = Math.min(p.x + p.placedWidth, other.x + other.placedWidth) - Math.max(p.x, other.x);
            if (ov > 1) {
              const oIsVert = Math.abs((other.rotationDeg % 180) - 90) < 1e-3;
              if (pIsVert && oIsVert && p.placedWidth <= other.placedWidth + 0.5 && p.x >= other.x - 0.5 && p.x + p.placedWidth <= other.x + other.placedWidth + 0.5) {
                continue;
              }
              onOther = true;
              break;
            }
          }
          if (onOther && p.x < minElevX) minElevX = p.x;
        }
      }
      if (maxFloorX > minElevX + 1) cnt++;
    }
    return cnt;
  };
  if (countDroppedRight(bNorm.ws.placements) > countDroppedRight(b.ws.placements)) return b;

  return bNorm;
}

/**
 * Sinh các tấm ứng viên theo kiến trúc 3 tầng sạch cho 1 tấm tôn từ rổ phôi còn lại `remaining`
 * theo đúng chế độ xoay hiệu lực `effectiveMode`.
 */
function buildSingleSheetCleanCandidates(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  const rectParts = remaining.filter(
    (p) => p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked,
  );
  const arcParts = remaining.filter((p) => p.part.nestingKind === 'circular-arc');
  const accessoryParts = remaining.filter((p) => p.part.nestingKind === 'accessory-rect');
  const otherParts = remaining.filter(
    (p) =>
      !(p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked) &&
      p.part.nestingKind !== 'circular-arc' &&
      p.part.nestingKind !== 'accessory-rect',
  );

  const groups = groupRectParts(rectParts, ctx.tplCache);
  const candidates: SingleSheetBuilder[] = [];
  const mode = ctx.effectiveMode;

  const runPure0 = (sortBy: 'width' | 'area'): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const ordered = [...groups].sort((a, gB) => {
      if (sortBy === 'area') return gB.totalArea - a.totalArea || compareRectGroupLargeFirst(a, gB);
      return compareRectGroupLargeFirst(a, gB);
    });

    const leftovers: RectPartGroup[] = [];
    // Pha 1: Đóng các cột đầy trước bám đáy Y = 0
    for (const g of ordered) {
      const placed = placeRectPartsHorizontalClean(b, ctx, g.parts, true);
      if (placed < g.parts.length) {
        leftovers.push({ ...g, parts: g.parts.slice(placed) });
      }
    }
    // Pha 2: Phần dư — xếp các nhóm cao nhiều trước, ưu tiên lấp dải trống đỉnh phẳng thỏa 3 rào chắn rồi mở khối cột sạch bám đáy Y = 0
    leftovers.sort((a, gB) => gB.parts.length * gB.h0 - a.parts.length * a.h0 || gB.w0 - a.w0);
    for (const g of leftovers) {
      let rem = g.parts;
      const onTop = tryFillTopStripHorizClean(b, ctx, rem, false);
      if (onTop > 0) rem = rem.slice(onTop);
      if (rem.length > 0) {
        placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  const runPure90 = (sortBy: 'height' | 'area'): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const standable: RectPartGroup[] = [];
    const mustHoriz: RectPartGroup[] = [];

    for (const g of groups) {
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) standable.push(g);
      else mustHoriz.push(g);
    }

    const cmp = (a: RectPartGroup, gB: RectPartGroup) =>
      sortBy === 'area'
        ? gB.totalArea - a.totalArea || compareRectGroupLargeFirst(a, gB)
        : compareRectGroupLargeFirst(a, gB);

    standable.sort(cmp);
    mustHoriz.sort(cmp);

    // Dựng cột đứng theo từng nhóm (gom hình học không xé inner-1/inner-2), rồi khóa đơn điệu chiều cao Trái → Phải
    // để cột lẻ/thấp luôn dạt sát mép phải X_end (triệt tiêu khe ống khói giữa tấm & hốc góc trên-trái)
    const pureCols: MixedVertColumnPlan[] = [];
    const standableRaw = standable.flatMap((g) => g.parts);
    const standGeomGroups = groupRectPartsByGeom(standableRaw, ctx.tplCache).sort(cmp);
    for (const sg of standGeomGroups) {
      const t90Sample = getRotatedTemplate(sg.sample, 90, ctx.tplCache);
      const hasNotch = t90Sample.polyAreaMm2 < t90Sample.w * t90Sample.h - 200;
      const perCol = Math.max(
        1,
        Math.floor((ctx.usableW + ctx.rectGap + SHEET_BOUND_EPS) / (t90Sample.h + ctx.rectGap)),
      );
      for (let i = 0; i < sg.parts.length; i += perCol) {
        const chunk = sg.parts.slice(i, i + perCol);
        const first = chunk[0];
        const firstTpl = getRotatedTemplate(first, 90, ctx.tplCache);
        const col = createMixedVertColumn(first, firstTpl, hasNotch);
        for (let k = 1; k < chunk.length; k++) {
          const rp = chunk[k];
          const rpTpl = getRotatedTemplate(rp, 90, ctx.tplCache);
          const ap = tryAppendToMixedVertColumn(col, rp, rpTpl, hasNotch, ctx, false);
          if (ap) commitAppendToMixedVertColumn(col, rp, hasNotch, ap);
        }
        pureCols.push(col);
      }
    }
    materializeVerticalColumnsOnBuilder(b, ctx, sortVerticalColumnsMonotone(pureCols));

    // Các thanh quá dài không đứng được (> sheetW): thử đặt lên đỉnh phẳng khối đứng nếu lọt gọn, còn lại đóng khối cột ngang sạch bên phải bám đáy Y = 0
    for (const g of mustHoriz) {
      let rem = g.parts;
      const onTop = tryFillTopStripHorizClean(b, ctx, rem, false);
      if (onTop > 0) rem = rem.slice(onTop);
      if (rem.length > 0) {
        placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  // Chiến lược hỗn hợp sạch (0-90 & smart): Đóng cột đầy theo hướng gọn X nhất từng nhóm, rồi xử lý đuôi sạch (ưu tiên đứng 90° bám đáy Y = 0 hoặc lấp đỉnh phẳng)
  const runFullBlocksThenCleanTail = (horizFirstForLong: boolean): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const mustHoriz: RectPartGroup[] = [];
    const flexible: RectPartGroup[] = [];

    for (const g of groups) {
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) flexible.push(g);
      else mustHoriz.push(g);
    }

    mustHoriz.sort(compareRectGroupLargeFirst);
    flexible.sort(compareRectGroupLargeFirst);

    const remMustHoriz: RectPartGroup[] = [];
    const remFlexible: RectPartGroup[] = [];

    if (horizFirstForLong) {
      // Đóng cột ngang đầy cho nhóm bắt buộc ngang trước (VD 12×2300×100)
      for (const g of mustHoriz) {
        const placed = placeRectPartsHorizontalClean(b, ctx, g.parts, true);
        if (placed < g.parts.length) {
          remMustHoriz.push({ ...g, parts: g.parts.slice(placed) });
        }
      }
    }

    // Với mỗi nhóm linh hoạt (đứng được <= sheetW): so sánh độ gọn X giữa cột đứng 90° vs cột ngang 0°
    for (const g of flexible) {
      const gGap = ctx.rectGap;
      const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      const perHorizCol = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t0.h + gGap)));
      const vertTiers = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t90.h + gGap)));

      const horizColsAll = Math.ceil(g.parts.length / perHorizCol);
      const horizNeedXAll = horizColsAll * t0.w + Math.max(0, horizColsAll - 1) * gGap;
      const vertColsAll = Math.ceil(g.parts.length / vertTiers);
      const vertNeedXAll = vertColsAll * t90.w + Math.max(0, vertColsAll - 1) * gGap;

      if (vertNeedXAll <= horizNeedXAll + 0.5) {
        // Đứng 90° thuần gọn X nhất -> xếp đứng bám đáy Y = 0
        const placed = placeRectPartsVerticalClean(b, ctx, g.parts);
        if (placed < g.parts.length) {
          remFlexible.push({ ...g, parts: g.parts.slice(placed) });
        }
      } else {
        // Cột ngang 0° thuần gọn X nhất -> đóng trọn nhóm theo ngang bám đáy Y = 0 (không trộn ngang + đứng trên cùng đáy Y = 0)
        const placed = placeRectPartsHorizontalClean(b, ctx, g.parts, false);
        if (placed < g.parts.length) {
          remFlexible.push({ ...g, parts: g.parts.slice(placed) });
        }
      }
    }

    if (!horizFirstForLong) {
      for (const g of mustHoriz) {
        const placed = placeRectPartsHorizontalClean(b, ctx, g.parts, true);
        if (placed < g.parts.length) {
          remMustHoriz.push({ ...g, parts: g.parts.slice(placed) });
        }
      }
    }

    // Xử lý phần dư nhóm linh hoạt: chọn hướng gọn X nhất giữa đứng 90° bám đáy vs ngang 0° (hoặc lấp đỉnh phẳng thỏa 3 rào chắn)
    for (const g of remFlexible) {
      let rem = g.parts;
      const onTop = tryFillTopStripHorizClean(b, ctx, rem, true);
      if (onTop > 0) rem = rem.slice(onTop);
      if (rem.length === 0) continue;

      const gGap = ctx.rectGap;
      const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      const vertTiers = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t90.h + gGap)));
      const vertCols = Math.ceil(rem.length / vertTiers);
      const vertNeedX = vertCols * t90.w + Math.max(0, vertCols - 1) * gGap;
      const perHorizCol = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t0.h + gGap)));
      const horizCols = Math.ceil(rem.length / perHorizCol);
      const horizNeedX = horizCols * t0.w + Math.max(0, horizCols - 1) * gGap;

      const nextX = getNextBlockX(b, ctx, true);
      const availX = cleanCoord(ctx.sheetL - ctx.margin - nextX);
      const hasHorizBase = b.blocks.some((blk) => blk.baseKind === 'horiz');

      if (ctx.isCoilMode && hasHorizBase) {
        if (rem.length === 1) {
          if (t90.w < t0.w && nextX + t90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            placeRectPartsVerticalClean(b, ctx, rem);
          } else {
            placeRectPartsHorizontalClean(b, ctx, rem, false);
          }
        } else {
          // Tôn cuộn: sau các khối ngang chính, chỉ đóng tiếp cột ngang đầy (hoặc ngang vừa đủ); CẤM nhét đứng lẻ khi còn >= 2 thanh
          placeRectPartsHorizontalClean(b, ctx, rem, true);
        }
        continue;
      }

      if (vertNeedX <= horizNeedX + 0.5 || horizNeedX > availX + SHEET_BOUND_EPS) {
        const placedV = placeRectPartsVerticalClean(b, ctx, rem);
        if (placedV < rem.length) {
          placeRectPartsHorizontalClean(b, ctx, rem.slice(placedV), false);
        }
      } else {
        const placedH = placeRectPartsHorizontalClean(b, ctx, rem, false);
        if (placedH < rem.length) {
          placeRectPartsVerticalClean(b, ctx, rem.slice(placedH));
        }
      }
    }

    // Xử lý phần dư nhóm bắt buộc ngang: thử lấp đỉnh phẳng khối đứng / khối cùng rộng trước, còn lại mở khối cột ngang bám đáy Y = 0
    for (const g of remMustHoriz) {
      let rem = g.parts;
      const onTop = tryFillTopStripHorizClean(b, ctx, rem, false);
      if (onTop > 0) rem = rem.slice(onTop);
      if (rem.length > 0) {
        placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  // Chiến lược Đáy Đứng + Đỉnh Ngang đồng nhất cho cụm thanh đứng 1 tầng cùng bề rộng & chiều dài gần nhau (dư đỉnh đủ chứa thanh ngang -> rút gọn tối đa X_end)
  const runHomogeneousBandPacking = (): SingleSheetBuilder | null => {
    const gRect = ctx.rectGap;
    const singleTierGroups = groups.filter((g) => {
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      if (!canFitAtAngle(t90, ctx.usableL, ctx.usableW)) return false;
      const tiers = Math.floor((ctx.usableW + gRect + SHEET_BOUND_EPS) / (t90.h + gRect));
      return tiers === 1 && ctx.usableW - t90.h - gRect >= t90.w - SHEET_BOUND_EPS;
    });
    if (singleTierGroups.length === 0) return null;

    // Gom các nhóm cùng bề rộng (|h - h0| <= 1 mm) và chiều dài xấp xỉ nhau (|w - w0| <= 10 mm) thành 1 cụm dải đồng nhất (VD: outer-1/2 + inner-1/2 của bộ Bích V8 1000×1000)
    const clusters: Array<{
      groups: RectPartGroup[];
      parts: RawNestPart[];
      maxW0: number;
      h0: number;
      totalArea: number;
    }> = [];
    for (const g of [...singleTierGroups].sort((a, gB) => gB.w0 - a.w0 || gB.totalArea - a.totalArea)) {
      const existing = clusters.find(
        (c) => Math.abs(c.h0 - g.h0) <= 1 && Math.abs(c.maxW0 - g.w0) <= 10,
      );
      if (existing) {
        existing.groups.push(g);
        existing.parts.push(...g.parts);
        existing.maxW0 = Math.max(existing.maxW0, g.w0);
        existing.totalArea += g.totalArea;
      } else {
        clusters.push({
          groups: [g],
          parts: [...g.parts],
          maxW0: g.w0,
          h0: g.h0,
          totalArea: g.totalArea,
        });
      }
    }

    const validClusters = clusters.filter((c) => c.parts.length >= 4);
    if (validClusters.length === 0) return null;

    const b = createSingleSheetBuilder(ctx);
    const handledKeys = new Set<string>();

    for (const cl of validClusters.sort((a, cB) => cB.totalArea - a.totalArea)) {
      const topAvailH = cleanCoord(ctx.usableW - cl.maxW0 - gRect);
      const topRows = Math.floor((topAvailH + gRect + SHEET_BOUND_EPS) / (cl.h0 + gRect));
      if (topRows <= 0) continue;

      const startX = getNextBlockX(b, ctx, true);
      const availX = cleanCoord(ctx.sheetL - ctx.margin - startX);
      const maxVertCols = Math.floor((availX + gRect + SHEET_BOUND_EPS) / (cl.h0 + gRect));
      if (maxVertCols <= 0) continue;

      // Tìm số cột đứng tối thiểu `bestK` sao cho `bestK` đứng + `(n - bestK)` ngang lọt gọn trên dải đỉnh trong bề rộng `bestK` cột đứng!
      const totalN = cl.parts.length;
      let bestK = Math.min(totalN, maxVertCols);
      let bestSpanX = bestK * cl.h0 + Math.max(0, bestK - 1) * gRect;
      let foundBand = false;

      for (let k = 1; k <= Math.min(totalN, maxVertCols); k++) {
        const bandW = cleanCoord(k * cl.h0 + (k - 1) * gRect);
        const perTopRow = Math.floor((bandW + gRect + SHEET_BOUND_EPS) / (cl.maxW0 + gRect));
        const topCap = perTopRow * topRows;
        if (k + topCap >= totalN && bandW < bestSpanX - 0.5) {
          bestK = k;
          bestSpanX = bandW;
          foundBand = true;
          break;
        }
      }

      if (!foundBand) continue;

      // Đặt `bestK` thanh đứng bám đáy Y = 0 (thanh dài nhất trước để tạo dải đứng đồng đều), còn lại đặt ngang lên dải đỉnh `y = maxVertTopY + gRect`
      const orderedParts = [...cl.parts].sort(
        (a, pB) => pB.normW - a.normW || a.templateKey.localeCompare(pB.templateKey),
      );
      const vertParts = orderedParts.slice(0, bestK);
      const topHorizParts = orderedParts.slice(bestK);

      let colX = startX;
      let bandMaxRight = startX;
      let bandMaxTopY = ctx.margin;
      const itemIds = new Set<string>();

      for (const rp of vertParts) {
        const t90 = getRotatedTemplate(rp, 90, ctx.tplCache);
        addPartToBuilder(b, ctx, rp, t90, colX, ctx.margin);
        itemIds.add(rp.sourceItemId);
        bandMaxRight = Math.max(bandMaxRight, cleanCoord(colX + t90.w));
        bandMaxTopY = Math.max(bandMaxTopY, cleanCoord(ctx.margin + t90.h));
        colX = cleanCoord(colX + t90.w + gRect);
      }

      const bandWidth = cleanCoord(bandMaxRight - startX);
      let topYCursor = cleanCoord(bandMaxTopY + gRect);
      let finalTopY = bandMaxTopY;
      let hIdx = 0;

      while (
        hIdx < topHorizParts.length &&
        topYCursor + cl.h0 <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS
      ) {
        let curX = startX;
        let rowPlaced = 0;
        while (hIdx < topHorizParts.length) {
          const rp = topHorizParts[hIdx];
          const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
          if (curX + t0.w > startX + bandWidth + SHEET_BOUND_EPS) break;
          if (!canPlaceWithoutCollision(b.ws, t0, curX, topYCursor, ctx.margin, ctx.gap, ctx.coEdge, true)) {
            break;
          }
          addPartToBuilder(b, ctx, rp, t0, curX, topYCursor);
          itemIds.add(rp.sourceItemId);
          hIdx++;
          rowPlaced++;
          finalTopY = Math.max(finalTopY, cleanCoord(topYCursor + t0.h));
          curX = cleanCoord(curX + t0.w + gRect);
        }
        if (rowPlaced === 0) break;
        topYCursor = cleanCoord(topYCursor + cl.h0 + gRect);
      }

      commitBlock(b, {
        x: startX,
        width: bandWidth,
        topY: finalTopY,
        baseKind: 'vert',
        isRectBlock: true,
        baseSourceItemIds: itemIds,
      });

      if (hIdx < topHorizParts.length) {
        for (const remPart of topHorizParts.slice(hIdx)) {
          placeRectPartsVerticalClean(b, ctx, [remPart]);
        }
      }

      for (const g of cl.groups) handledKeys.add(g.templateKey);
    }

    if (handledKeys.size === 0) return null;

    for (const g of groups) {
      if (handledKeys.has(g.templateKey)) continue;
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) {
        placeRectPartsVerticalClean(b, ctx, g.parts);
      } else {
        const onTop = tryFillTopStripHorizClean(b, ctx, g.parts, false);
        const rem = g.parts.slice(onTop);
        if (rem.length > 0) placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  // Chiến lược chuỗi liên hoàn lồng ngàm (chỉ dùng cho chế độ `smart` khi có thanh khuyết ngàm)
  const runSmartNotchChain = (axis: 'horiz-full' | 'horiz-pair' | 'vert'): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const notchParts: RawNestPart[] = [];
    const plainGroups: RectPartGroup[] = [];

    for (const g of groups) {
      if (g.hasNotch) notchParts.push(...g.parts);
      else plainGroups.push(g);
    }

    let placedNotch = new Set<string>();
    if (axis === 'horiz-full') {
      placedNotch = placeNotchChainHorizBlocks(b, ctx, notchParts, Infinity);
    } else if (axis === 'horiz-pair') {
      placedNotch = placeNotchChainHorizBlocks(b, ctx, notchParts, 2);
    } else {
      placedNotch = placeNotchChainVertBlocks(b, ctx, notchParts);
    }

    // Các thanh khuyết chưa đặt được (VD thanh quá dài không đứng được trong nhánh `vert`)
    const remNotchParts = notchParts.filter((p) => !placedNotch.has(p.uid));
    const remRawParts = [...plainGroups.flatMap((g) => g.parts), ...remNotchParts];
    const remGroups = (
      ctx.isCoilMode
        ? groupRectPartsByGeom(remRawParts, ctx.tplCache)
        : [...plainGroups, ...groupRectParts(remNotchParts, ctx.tplCache)]
    ).sort(compareRectGroupLargeFirst);

    for (const g of remGroups) {
      let rem = g.parts;
      const onTop = tryFillTopStripHorizClean(b, ctx, rem, !ctx.isCoilMode);
      if (onTop > 0) rem = rem.slice(onTop);
      if (rem.length === 0) continue;

      const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      const canStand = canFitAtAngle(t90, ctx.usableL, ctx.usableW);
      const hasHorizBase = b.blocks.some((blk) => blk.baseKind === 'horiz');

      if (ctx.isCoilMode && hasHorizBase) {
        // Trên Tôn cuộn sau các khối ngang chính: đóng các cột ngang ĐẦY trước
        const phFull = placeRectPartsHorizontalClean(b, ctx, rem, true);
        const remAfterFull = rem.slice(phFull);
        if (remAfterFull.length === 1) {
          const nextX = getNextBlockX(b, ctx, true);
          if (canStand && t90.w < t0.w && nextX + t90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            placeRectPartsVerticalClean(b, ctx, remAfterFull);
          } else if (nextX + t0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            placeRectPartsHorizontalClean(b, ctx, remAfterFull, false);
          }
        }
        // Nếu vẫn còn >= 2 thanh cùng loại: NGẮT SẠCH tại X_end, CẤM nhét thanh xoay đứng lẻ vào đuôi!
        continue;
      }

      if (canStand) {
        const gGap = ctx.rectGap;
        const vertTiers = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t90.h + gGap)));
        const vertNeedX =
          Math.ceil(rem.length / vertTiers) * t90.w +
          Math.max(0, Math.ceil(rem.length / vertTiers) - 1) * gGap;
        const perHoriz = Math.max(1, Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t0.h + gGap)));
        const horizNeedX =
          Math.ceil(rem.length / perHoriz) * t0.w +
          Math.max(0, Math.ceil(rem.length / perHoriz) - 1) * gGap;
        if (vertNeedX <= horizNeedX + 0.5) {
          const pv = placeRectPartsVerticalClean(b, ctx, rem);
          if (pv < rem.length) placeRectPartsHorizontalClean(b, ctx, rem.slice(pv), false);
          continue;
        }
      }
      const ph = placeRectPartsHorizontalClean(b, ctx, rem, false);
      if (ph < rem.length && canStand && (!ctx.isCoilMode || rem.length - ph === 1)) {
        placeRectPartsVerticalClean(b, ctx, rem.slice(ph));
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  // Xếp dải Band Packing (khóa cứng đáy Y = 0 phẳng cho mọi dải đứng, thanh bắt buộc ngang đặt gọn trên dải trên y >= vertCeiling + rectGap)
  const runVertBaseHorizTop = (): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const standable: RectPartGroup[] = [];
    const mustHoriz: RectPartGroup[] = [];
    for (const g of groups) {
      const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
      if (canFitAtAngle(t90, ctx.usableL, ctx.usableW)) standable.push(g);
      else mustHoriz.push(g);
    }
    standable.sort((a, gB) => gB.w0 - a.w0 || gB.totalArea - a.totalArea);
    mustHoriz.sort((a, gB) => gB.w0 - a.w0 || gB.totalArea - a.totalArea);

    for (const g of standable) {
      placeRectPartsVerticalClean(b, ctx, g.parts);
    }

    const gRect = ctx.rectGap;
    const vertCeiling = b.blocks.reduce((mx, blk) => Math.max(mx, blk.topY), ctx.margin);
    let topBandY = vertCeiling > ctx.margin ? cleanCoord(vertCeiling + gRect) : ctx.margin;

    for (const g of mustHoriz) {
      let rem = g.parts;
      if (vertCeiling > ctx.margin) {
        const tpl0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
        let idx = 0;
        while (idx < rem.length && topBandY + tpl0.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
          let curX = ctx.margin;
          let rowPlaced = 0;
          while (idx < rem.length && curX + tpl0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            const rp = rem[idx];
            if (canPlaceWithoutCollision(b.ws, tpl0, curX, topBandY, ctx.margin, ctx.gap, ctx.coEdge, true)) {
              addPartToBuilder(b, ctx, rp, tpl0, curX, topBandY);
              idx++;
              rowPlaced++;
              const rightX = cleanCoord(curX + tpl0.w);
              if (rightX > b.curX) b.curX = rightX;
            }
            curX = cleanCoord(curX + tpl0.w + gRect);
          }
          if (rowPlaced === 0) break;
          topBandY = cleanCoord(topBandY + tpl0.h + gRect);
        }
        rem = rem.slice(idx);
      }
      if (rem.length > 0) {
        placeRectPartsHorizontalClean(b, ctx, rem, false);
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  // Khi rổ còn lại không có thanh chữ nhật (chỉ có Vành tròn / Tai Treo), chỉ cần sinh đúng 1 tấm sạch
  if (groups.length === 0) {
    const b = createSingleSheetBuilder(ctx);
    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    candidates.push(b);
    return candidates;
  }

  const hasMustHoriz = groups.some((g) => {
    const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
    return !canFitAtAngle(t90, ctx.usableL, ctx.usableW);
  });
  const hasStandable = groups.some((g) => {
    const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
    return canFitAtAngle(t90, ctx.usableL, ctx.usableW);
  });

  // Kiểm tra xem thứ tự theo diện tích có thực sự khác thứ tự Lớn → Nhỏ hay không để khử trùng sớm
  const hasDistinctAreaOrder = (() => {
    if (groups.length <= 1) return false;
    const byLarge = [...groups].sort(compareRectGroupLargeFirst);
    const byArea = [...groups].sort((a, gB) => gB.totalArea - a.totalArea || compareRectGroupLargeFirst(a, gB));
    return byLarge.some((g, idx) => g.templateKey !== byArea[idx].templateKey);
  })();

  if (mode === '0') {
    candidates.push(runPure0('width'));
    if (hasDistinctAreaOrder) {
      candidates.push(runPure0('area'));
    }
  } else if (mode === '90') {
    candidates.push(runPure90('height'));
    if (hasDistinctAreaOrder) {
      candidates.push(runPure90('area'));
    }
  } else if (mode === '0-90') {
    candidates.push(runPure0('width'));
    if (hasStandable) {
      candidates.push(runPure90('height'));
      candidates.push(runFullBlocksThenCleanTail(true));
      if (hasMustHoriz) candidates.push(runVertBaseHorizTop());
      const bandCand = runHomogeneousBandPacking();
      if (bandCand) candidates.push(bandCand);
    }
  } else {
    // 'smart'
    const hasAnyNotch = groups.some((g) => g.hasNotch);
    if (!hasAnyNotch) {
      candidates.push(runPure0('width'));
    }
    if (hasStandable) {
      candidates.push(runPure90('height'));
      candidates.push(runFullBlocksThenCleanTail(true));
      if (hasMustHoriz) candidates.push(runVertBaseHorizTop());
      const bandCand = runHomogeneousBandPacking();
      if (bandCand) candidates.push(bandCand);
    }
    if (hasAnyNotch) {
      candidates.push(runSmartNotchChain('horiz-full'));
      if (hasStandable) {
        candidates.push(runSmartNotchChain('vert'));
      }
    }
  }

  // Tầng 1: Neo Khối Lớn + Dải Trần nối đuôi liên tục (Skyline/Free-Fill) + Dải Phải sạch cho lô nhiều tấm đa cỡ
  if (mode !== '90') {
    const largeFirstCands = buildLargeFirstAnchorCandidates(
      rectParts,
      arcParts,
      otherParts,
      accessoryParts,
      ctx,
    );
    if (largeFirstCands.length > 0) {
      candidates.push(...largeFirstCands);
    }
  }

  // Tầng 2a: Ghép xen kẽ cột dọc đơn điệu (cùng bề rộng trước + lấp cột lẻ w_trên <= w_dưới + lai ngang đầy)
  if (mode !== '0' && hasStandable) {
    const mixedVertCands = buildMixedVerticalColumnCandidates(
      rectParts,
      arcParts,
      otherParts,
      accessoryParts,
      ctx,
    );
    if (mixedVertCands.length > 0) {
      candidates.push(...mixedVertCands);
    }
  }

  // Tầng 2b: Skyline / Free-Fill cho tấm cuối hỗn hợp (thanh dài bắt buộc ngang + lấp trần liên tục + cột đứng đơn điệu)
  if (mode !== '0' && mode !== '90' && hasMustHoriz && hasStandable) {
    const lastSkyCands = buildLastSheetSkylineFreeFill(
      rectParts,
      arcParts,
      otherParts,
      accessoryParts,
      ctx,
    );
    if (lastSkyCands.length > 0) {
      candidates.push(...lastSkyCands);
    }
  }

  // Tầng 2c: Row-First Bottom-Up đơn điệu cho tấm hỗn hợp / tấm cuối cùng & đa băng bề rộng H (chế độ 0°, 0-90, smart)
  if (mode !== '90') {
    const rowFirstCands = buildRowFirstCandidates(
      rectParts,
      arcParts,
      otherParts,
      accessoryParts,
      ctx,
    );
    if (rowFirstCands.length > 0) {
      candidates.push(...rowFirstCands);
    }
  }

  // Tầng 3: Chuẩn hóa đơn điệu toàn cục lười (chỉ chạy khi phát hiện khối sau cao hơn khối trước > 30 mm)
  if (arcParts.length === 0 && otherParts.length === 0 && accessoryParts.length === 0 && candidates.length > 0) {
    let rawByUid: Map<string, RawNestPart> | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const blks = candidates[i].blocks;
      if (blks.length < 2) continue;
      let hasRise = false;
      let minPrevTop = blks[0].topY;
      for (let k = 1; k < blks.length; k++) {
        if (blks[k].topY > minPrevTop + 30) {
          hasRise = true;
          break;
        }
        if (blks[k].topY < minPrevTop) minPrevTop = blks[k].topY;
      }
      if (!hasRise) continue;
      if (!rawByUid) {
        rawByUid = new Map<string, RawNestPart>();
        for (const rp of remaining) rawByUid.set(rp.uid, rp);
      }
      candidates[i] = normalizeSheetBlocksMonotone(candidates[i], rawByUid, ctx);
    }
  }

  return candidates;
}

/**
 * Sinh các ứng viên tối ưu riêng cho Tôn cuộn (`t <= 1.5 mm`, dài tối đa 6000 mm):
 * - Gom đồng nhất các thanh cùng hình học biên ngoài (VD outer-1 + outer-2, inner-1 + inner-2).
 * - Đóng các khối/hàng đồng nhất đầy bám đáy `Y = 0` và ngắt sạch tại `X_end` (dồn phần dư về các tấm sau/tấm cuối).
 * - Tại khoảng dư đuôi `[X_end .. 6000]` sau các khối ngang chính: CẤM nhét thanh xoay đứng lẻ nếu loại thanh còn `>= 2` thanh;
 *   chỉ cho phép nhét gọn vào đuôi khi loại thanh đó còn duy nhất `1` thanh cuối cùng và lọt gọn trong `6000 mm`.
 * - Khi là tấm cuối chỉ còn các thanh thừa ít: tự chọn ngang/đứng cho tổng chiều dài cắt thực `X_end` ngắn nhất.
 */
function buildCoilSheetCandidates(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder[] {
  const candidates = buildSingleSheetCleanCandidates(remaining, ctx);
  const mode = ctx.effectiveMode;
  if (mode === '90') {
    return candidates;
  }

  const rectParts = remaining.filter(
    (p) => p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked,
  );
  if (rectParts.length === 0) {
    return candidates;
  }

  const arcParts = remaining.filter((p) => p.part.nestingKind === 'circular-arc');
  const accessoryParts = remaining.filter((p) => p.part.nestingKind === 'accessory-rect');
  const otherParts = remaining.filter(
    (p) =>
      !(p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked) &&
      p.part.nestingKind !== 'circular-arc' &&
      p.part.nestingKind !== 'accessory-rect',
  );

  const geomGroups = groupRectPartsByGeom(rectParts, ctx.tplCache);
  const allow90 = mode === '0-90' || mode === 'smart';

  const runCoilCleanCut = (opts: {
    sortBy: 'width' | 'area';
    useNotchChain: boolean;
    stopAfterPrimary: boolean;
    allowPartialHorizIfFitsAll: boolean;
  }): SingleSheetBuilder => {
    const b = createSingleSheetBuilder(ctx);
    const ordered = [...geomGroups].sort((a, gB) =>
      opts.sortBy === 'area'
        ? gB.totalArea - a.totalArea || compareRectGroupLargeFirst(a, gB)
        : compareRectGroupLargeFirst(a, gB),
    );

    const notchParts: RawNestPart[] = [];
    const nonNotchGroups: RectPartGroup[] = [];
    for (const g of ordered) {
      if (opts.useNotchChain && mode === 'smart' && g.hasNotch) {
        notchParts.push(...g.parts);
      } else {
        nonNotchGroups.push(g);
      }
    }

    const leftovers: RectPartGroup[] = [];

    // Pha 1a: Chuỗi lồng ngàm liên hoàn (khi smart + có thanh khuyết ngàm)
    if (notchParts.length > 0) {
      const placedNotch = placeNotchChainHorizBlocks(b, ctx, notchParts, Infinity);
      const remNotch = notchParts.filter((p) => !placedNotch.has(p.uid));
      if (remNotch.length > 0) {
        leftovers.push(...groupRectPartsByGeom(remNotch, ctx.tplCache));
      }
    }

    // Pha 1b: Đóng các cột ngang ĐẦY (đủ hàng theo sheetWidth) bám đáy Y = 0
    for (const g of nonNotchGroups) {
      if (opts.stopAfterPrimary && b.blocks.length > 0) {
        leftovers.push(g);
        continue;
      }
      const placedFull = placeRectPartsHorizontalClean(b, ctx, g.parts, true);
      if (placedFull < g.parts.length) {
        leftovers.push({ ...g, parts: g.parts.slice(placedFull) });
      }
    }

    // Pha 2: Thử lấp dải trống đỉnh phẳng (không làm tăng X_end)
    const afterTop: RectPartGroup[] = [];
    for (const g of leftovers) {
      let rem = g.parts;
      if (b.blocks.length > 0) {
        const onTop = tryFillTopStripHorizClean(b, ctx, rem, false);
        if (onTop > 0) rem = rem.slice(onTop);
      }
      if (rem.length > 0) {
        afterTop.push({ ...g, parts: rem });
      }
    }

    // Pha 3: Xử lý phần dư còn lại
    const hasBaseBlocks = b.blocks.length > 0;
    if (!hasBaseBlocks) {
      // Tấm cuối chuyên gom thanh thừa (chưa có khối ngang lớn nào ở trước): chọn ngang/đứng ngắn X_end nhất
      for (const g of afterTop) {
        const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
        const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
        const canStand = allow90 && canFitAtAngle(t90, ctx.usableL, ctx.usableW);
        if (canStand) {
          const gGap = ctx.rectGap;
          const vertTiers = Math.max(
            1,
            Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t90.h + gGap)),
          );
          const vertCols = Math.ceil(g.parts.length / vertTiers);
          const vertNeedX = vertCols * t90.w + Math.max(0, vertCols - 1) * gGap;
          const perHoriz = Math.max(
            1,
            Math.floor((ctx.usableW + gGap + SHEET_BOUND_EPS) / (t0.h + gGap)),
          );
          const horizCols = Math.ceil(g.parts.length / perHoriz);
          const horizNeedX = horizCols * t0.w + Math.max(0, horizCols - 1) * gGap;
          if (vertNeedX < horizNeedX - 0.5) {
            const pv = placeRectPartsVerticalClean(b, ctx, g.parts);
            if (pv < g.parts.length) {
              placeRectPartsHorizontalClean(b, ctx, g.parts.slice(pv), false);
            }
            continue;
          }
        }
        placeRectPartsHorizontalClean(b, ctx, g.parts, false);
      }
    } else {
      // Đã có khối đồng nhất ở phía trước dừng tại X_end:
      // 1) Ngoại lệ duy nhất: nhóm chỉ còn ĐÚNG 1 thanh cuối cùng và lọt gọn trong 6000 mm -> cho phép nhét gọn vào đuôi
      const multiRem: RectPartGroup[] = [];
      for (const g of afterTop) {
        if (g.parts.length === 1) {
          const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
          const t90 = getRotatedTemplate(g.sample, 90, ctx.tplCache);
          const nextX = getNextBlockX(b, ctx, true);
          const canStand = allow90 && canFitAtAngle(t90, ctx.usableL, ctx.usableW);
          if (canStand && t90.w < t0.w && nextX + t90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            placeRectPartsVerticalClean(b, ctx, g.parts);
            continue;
          }
          if (
            opts.allowPartialHorizIfFitsAll &&
            nextX + t0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS
          ) {
            placeRectPartsHorizontalClean(b, ctx, g.parts, false);
            continue;
          }
          multiRem.push(g);
        } else {
          multiRem.push(g);
        }
      }

      // 2) Nếu allowPartialHorizIfFitsAll và TOÀN BỘ nhóm >= 2 còn lại đều lọt gọn theo chiều NGANG (0°):
      //    đóng ngang nốt để kết thúc đơn (TUYỆT ĐỐI không xoay đứng lẻ vào đuôi!)
      if (opts.allowPartialHorizIfFitsAll && multiRem.length > 0) {
        let simX = getNextBlockX(b, ctx, true);
        let allFitHoriz = true;
        for (const g of multiRem) {
          const t0 = getRotatedTemplate(g.sample, 0, ctx.tplCache);
          const perHoriz = Math.max(
            1,
            Math.floor((ctx.usableW + ctx.rectGap + SHEET_BOUND_EPS) / (t0.h + ctx.rectGap)),
          );
          const cols = Math.ceil(g.parts.length / perHoriz);
          const needW = cols * t0.w + Math.max(0, cols - 1) * ctx.rectGap;
          if (simX + needW > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
            allFitHoriz = false;
            break;
          }
          simX = cleanCoord(simX + needW + ctx.rectGap);
        }
        if (allFitHoriz) {
          for (const g of multiRem) {
            placeRectPartsHorizontalClean(b, ctx, g.parts, false);
          }
        }
      }
    }

    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b;
  };

  const hasAnyNotch = geomGroups.some((g) => g.hasNotch);
  candidates.push(
    runCoilCleanCut({
      sortBy: 'width',
      useNotchChain: false,
      stopAfterPrimary: false,
      allowPartialHorizIfFitsAll: false,
    }),
    runCoilCleanCut({
      sortBy: 'width',
      useNotchChain: false,
      stopAfterPrimary: false,
      allowPartialHorizIfFitsAll: true,
    }),
    runCoilCleanCut({
      sortBy: 'area',
      useNotchChain: false,
      stopAfterPrimary: false,
      allowPartialHorizIfFitsAll: false,
    }),
  );
  if (geomGroups.length > 1) {
    candidates.push(
      runCoilCleanCut({
        sortBy: 'width',
        useNotchChain: false,
        stopAfterPrimary: true,
        allowPartialHorizIfFitsAll: false,
      }),
    );
  }
  if (mode === 'smart' && hasAnyNotch) {
    candidates.push(
      runCoilCleanCut({
        sortBy: 'width',
        useNotchChain: true,
        stopAfterPrimary: false,
        allowPartialHorizIfFitsAll: false,
      }),
      runCoilCleanCut({
        sortBy: 'width',
        useNotchChain: true,
        stopAfterPrimary: false,
        allowPartialHorizIfFitsAll: true,
      }),
      runCoilCleanCut({
        sortBy: 'width',
        useNotchChain: true,
        stopAfterPrimary: true,
        allowPartialHorizIfFitsAll: false,
      }),
    );
  }

  return candidates;
}

/**
 * Fallback an toàn đảm bảo luôn đặt được ít nhất 1 phôi hợp lệ lên tấm mới để vòng lặp tuần tự luôn kết thúc.
 */
function buildSinglePartFallback(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
): SingleSheetBuilder {
  const b = createSingleSheetBuilder(ctx);
  const angles =
    ctx.effectiveMode === '0'
      ? [0, 90]
      : ctx.effectiveMode === '90'
        ? [90, 0]
        : ctx.effectiveMode === 'smart'
          ? [0, 90, 15, 30, 45, 60, 75]
          : [0, 90];

  for (const rp of remaining) {
    for (const ang of angles) {
      const tpl = getRotatedTemplate(rp, ang, ctx.tplCache);
      if (
        canFitAtAngle(tpl, ctx.usableL, ctx.usableW) &&
        canPlaceWithoutCollision(
          b.ws,
          tpl,
          ctx.margin,
          ctx.margin,
          ctx.margin,
          ctx.gap,
          ctx.coEdge,
          rp.part.nestingKind === 'rect-bar' && !rp.part.coEdgeBlocked,
        )
      ) {
        addPartToBuilder(b, ctx, rp, tpl, ctx.margin, ctx.margin);
        return b;
      }
    }
  }
  return b;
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

/**
 * Đo biên dạng lõm & vi phạm đơn điệu 2 chiều của phương án xếp phôi:
 * - `colRiseViolationMm`: tổng mức cột sau cao hơn cột trước (bỏ qua khe cắt <= 5 mm)
 * - `rowOverhangViolationMm`: tổng mức hàng trên dài hơn hàng dưới (bỏ qua khe cắt <= 5 mm)
 * - `concavityAreaMm2`: diện tích hốc rỗng dưới trần đơn điệu trong `[0 .. X_end]` (đã trừ khe cắt hợp lệ)
 */
function computeLayoutConcavityMetrics(
  occupied: OccupiedPolyRecord[],
  effGap: number,
): LayoutConcavityMetrics {
  if (occupied.length === 0) {
    return {
      concavityAreaMm2: 0,
      concavityRatio: 0,
      colRiseViolationMm: 0,
      rowOverhangViolationMm: 0,
      trappedPitCount: 0,
      trappedPitAreaMm2: 0,
    };
  }

  let xEnd = 0;
  let yEnd = 0;
  const rawXs: number[] = [0];
  const rawYs: number[] = [0];
  for (const o of occupied) {
    const b = o.outerBBox;
    if (b.maxX > xEnd) xEnd = b.maxX;
    if (b.maxY > yEnd) yEnd = b.maxY;
    rawXs.push(b.minX, b.maxX);
    rawYs.push(b.minY, b.maxY);
  }
  rawXs.push(xEnd);
  rawYs.push(yEnd);

  const dedup = (vals: number[]): number[] => {
    vals.sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of vals) {
      if (out.length === 0 || v - out[out.length - 1] > 0.25) out.push(v);
    }
    return out;
  };

  const xCoords = dedup(rawXs);
  const yCoords = dedup(rawYs);

  const colStrips: Array<{ w: number; skyY: number; coveredY: number; partCount: number }> = [];
  for (let i = 0; i < xCoords.length - 1; i++) {
    const w = xCoords[i + 1] - xCoords[i];
    if (w <= 0.5) continue;
    const cx = (xCoords[i] + xCoords[i + 1]) * 0.5;
    let skyY = 0;
    let coveredY = 0;
    let partCount = 0;
    for (const o of occupied) {
      const b = o.outerBBox;
      if (cx >= b.minX - 0.05 && cx <= b.maxX + 0.05) {
        if (b.maxY > skyY) skyY = b.maxY;
        coveredY += b.maxY - b.minY;
        partCount++;
      }
    }
    colStrips.push({ w, skyY, coveredY, partCount });
  }

  let colRiseViolationMm = 0;
  let minPrevSkyY = Infinity;
  for (const st of colStrips) {
    if (st.w <= 5) continue;
    if (st.skyY > minPrevSkyY + 5) {
      colRiseViolationMm += st.skyY - minPrevSkyY;
    }
    if (st.skyY < minPrevSkyY) minPrevSkyY = st.skyY;
  }

  const monoSky = new Array<number>(colStrips.length).fill(0);
  let runMax = 0;
  for (let i = colStrips.length - 1; i >= 0; i--) {
    if (colStrips[i].skyY > runMax) runMax = colStrips[i].skyY;
    monoSky[i] = runMax;
  }

  const minStripW = Math.max(5, effGap + 1);
  let concavityAreaMm2 = 0;
  for (let i = 0; i < colStrips.length; i++) {
    const st = colStrips[i];
    if (st.w <= minStripW) continue;
    const allowedGapH = Math.max(0, st.partCount) * (effGap + 0.5);
    const emptyH = Math.max(0, monoSky[i] - st.coveredY - allowedGapH);
    concavityAreaMm2 += emptyH * st.w;
  }

  // Phát hiện hố kẹp giữa 2 tường cao hơn >= 100 mm trên đường chân trời (bỏ qua khe cắt mỏng <= minStripW)
  const skyRuns: Array<{ w: number; skyY: number }> = [];
  for (const st of colStrips) {
    if (st.w <= minStripW) continue;
    const prev = skyRuns[skyRuns.length - 1];
    if (prev && Math.abs(prev.skyY - st.skyY) <= 2) {
      prev.w += st.w;
    } else {
      skyRuns.push({ w: st.w, skyY: st.skyY });
    }
  }
  let trappedPitCount = 0;
  let trappedPitAreaMm2 = 0;
  for (let i = 1; i < skyRuns.length - 1; i++) {
    const run = skyRuns[i];
    if (run.w < 40) continue;
    let leftMax = 0;
    for (let l = 0; l < i; l++) {
      if (skyRuns[l].skyY > leftMax) leftMax = skyRuns[l].skyY;
    }
    let rightMax = 0;
    for (let r = i + 1; r < skyRuns.length; r++) {
      if (skyRuns[r].skyY > rightMax) rightMax = skyRuns[r].skyY;
    }
    if (leftMax > run.skyY + 100 && rightMax > run.skyY + 100) {
      trappedPitCount++;
      trappedPitAreaMm2 += run.w * (Math.min(leftMax, rightMax) - run.skyY);
    }
  }

  let rowOverhangViolationMm = 0;
  let minPrevRightX = Infinity;
  for (let j = 0; j < yCoords.length - 1; j++) {
    const h = yCoords[j + 1] - yCoords[j];
    if (h <= 5) continue;
    const cy = (yCoords[j] + yCoords[j + 1]) * 0.5;
    let rightX = 0;
    for (const o of occupied) {
      const b = o.outerBBox;
      if (cy >= b.minY - 0.05 && cy <= b.maxY + 0.05) {
        if (b.maxX > rightX) rightX = b.maxX;
      }
    }
    if (rightX > minPrevRightX + 5) {
      rowOverhangViolationMm += rightX - minPrevRightX;
    }
    if (rightX < minPrevRightX) minPrevRightX = rightX;
  }

  const boundArea = Math.max(1, xEnd * yEnd);
  return {
    concavityAreaMm2: cleanCoord(concavityAreaMm2),
    concavityRatio: concavityAreaMm2 / boundArea,
    colRiseViolationMm: cleanCoord(colRiseViolationMm),
    rowOverhangViolationMm: cleanCoord(rowOverhangViolationMm),
    trappedPitCount,
    trappedPitAreaMm2: cleanCoord(trappedPitAreaMm2),
  };
}

/**
 * Đánh giá điểm 4 tầng cho 1 tấm ứng viên:
 *  - Tầng 1: Ít tôn thừa nhất (ưu tiên xếp hết rổ còn lại trên 1 tấm, sau đó diện tích lãng phí nhỏ nhất)
 *  - Tầng 2: `X_end` nhỏ nhất kết hợp phạt tôn thừa phân mảnh / hốc lõm / hố kẹp
 *  - Tầng 3: Bám đáy `Y = 0` (khóa đáy phẳng, cấm đứng trên ngang & tụt tầng giữa tấm, dồn trống lên trên)
 *  - Tầng 4: Số mảnh tôn thừa ít nhất (tối đa Phải + Trên) & mảng tôn thừa vuông vắn nhất
 */
function evaluateSingleSheetCandidate(
  b: SingleSheetBuilder,
  totalRemainingCount: number,
  sheetL: number,
  sheetW: number,
  effGap: number,
): SingleSheetScore {
  const ws = b.ws;
  const sheetArea = sheetL * sheetW;
  const fitsAllRemaining = b.placedUids.size >= totalRemainingCount;
  const wasteAreaMm2 = Math.max(0, sheetArea - ws.usedAreaMm2);

  if (ws.occupied.length === 0) {
    return {
      fitsAllRemaining: false,
      wasteAreaMm2: sheetArea,
      xEndMm: sheetL,
      floorPenalty: 99999,
      avgCenterYRatio: 1,
      concavityAreaMm2: sheetArea,
      concavityRatio: 1,
      colRiseViolationMm: sheetW,
      rowOverhangViolationMm: sheetL,
      trappedPitCount: 99,
      trappedPitAreaMm2: sheetArea,
      remnantCount: 99,
      stepPocketCount: 99,
      bestRemnantShortSideMm: 0,
      remnantSquareQuality: 0,
      anchorAreaPlacedMm2: 0,
      patchworkPenalty: 0,
    };
  }

  let maxRight = 0;
  let sumCy = 0;
  let minYAll = Infinity;
  for (const o of ws.occupied) {
    if (o.outerBBox.maxX > maxRight) maxRight = o.outerBBox.maxX;
    if (o.outerBBox.minY < minYAll) minYAll = o.outerBBox.minY;
    sumCy += (o.outerBBox.minY + o.outerBBox.maxY) * 0.5;
  }

  // Đo floorPenalty trực tiếp trên hình học đặt thực tế
  let floorPenalty = 0;
  if (minYAll > 0.5) floorPenalty += 500;

  const rectPls = ws.placements.filter((p) => p.coEdgeEligible);
  const horizRects = rectPls.filter((p) => Math.abs(p.rotationDeg % 180) < 1e-3);
  const vertRects = rectPls.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);

  // Phạt nếu thanh đứng leo lên lưng thanh ngang
  for (const vp of vertRects) {
    if (vp.y <= 0.5) continue;
    for (const hp of horizRects) {
      if (hp.y + hp.placedHeight <= vp.y + 0.5) {
        const overlapX =
          Math.min(vp.x + vp.placedWidth, hp.x + hp.placedWidth) - Math.max(vp.x, hp.x);
        if (overlapX > 1) {
          floorPenalty += 1000;
          break;
        }
      }
    }
  }

  // Phạt nếu cùng 1 mục bị xé từ lưng mục khác rơi tụt xuống đáy Y = 0 ở cột bên phải
  const rectByItem = new Map<string, NestedPartPlacement[]>();
  for (const p of rectPls) {
    const list = rectByItem.get(p.sourceItemId);
    if (list) list.push(p);
    else rectByItem.set(p.sourceItemId, [p]);
  }
  for (const [itemId, list] of rectByItem.entries()) {
    const onOtherBack = list.filter((p) => {
      if (p.y <= 0.5) return false;
      const othersBelow = rectPls.filter(
        (other) =>
          other.sourceItemId !== itemId &&
          other.y + other.placedHeight <= p.y + 0.5 &&
          Math.min(p.x + p.placedWidth, other.x + other.placedWidth) - Math.max(p.x, other.x) > 1,
      );
      if (othersBelow.length === 0) return false;

      // Miễn trừ cột dọc ghép phẳng kín (w_trên <= w_dưới): cả p lẫn mọi thanh đỡ bên dưới đều đặt đứng (90°/270°)
      // và p nằm gọn trong bề rộng 1 cột của thanh đỡ bên dưới (không bắc cầu qua cột khác, không phải ngang-trên-ngang)
      const pIsVert = Math.abs((p.rotationDeg % 180) - 90) < 1e-3;
      if (
        pIsVert &&
        othersBelow.every(
          (other) =>
            Math.abs((other.rotationDeg % 180) - 90) < 1e-3 &&
            p.placedWidth <= other.placedWidth + 0.5 &&
            p.x >= other.x - 0.5 &&
            p.x + p.placedWidth <= other.x + other.placedWidth + 0.5,
        )
      ) {
        return false;
      }

      // Bất kỳ thanh mục khác bên dưới chồng quá 15% bề rộng p -> chắc chắn là gác lên lưng mục khác!
      const hasHeavyOtherBelow = othersBelow.some(
        (other) =>
          Math.min(p.x + p.placedWidth, other.x + other.placedWidth) - Math.max(p.x, other.x) >
          p.placedWidth * 0.15,
      );
      if (hasHeavyOtherBelow) return true;

      // Chỉ miễn trừ khi mọi thanh mục khác bên dưới chỉ lấn mép ngàm <= 15% VÀ p có thanh cùng itemId đỡ bên dưới
      const supportedBySameItem = list.some(
        (same) =>
          same !== p &&
          same.y + same.placedHeight <= p.y + 0.5 &&
          Math.min(p.x + p.placedWidth, same.x + same.placedWidth) - Math.max(p.x, same.x) >=
            p.placedWidth * 0.5,
      );
      return !supportedBySameItem;
    });
    if (onOtherBack.length === 0) continue;
    const minElevatedX = Math.min(...onOtherBack.map((p) => p.x));
    const hasDroppedRight = list.some((p) => p.y <= 0.5 && p.x > minElevatedX + 1);
    if (hasDroppedRight) {
      floorPenalty += 1000;
    }
  }

  const avgCenterYRatio = sumCy / ws.occupied.length / Math.max(1, sheetW);
  const conc = computeLayoutConcavityMetrics(ws.occupied, effGap);

  return {
    fitsAllRemaining,
    wasteAreaMm2,
    xEndMm: cleanCoord(maxRight),
    floorPenalty,
    avgCenterYRatio,
    concavityAreaMm2: conc.concavityAreaMm2,
    concavityRatio: conc.concavityRatio,
    colRiseViolationMm: conc.colRiseViolationMm,
    rowOverhangViolationMm: conc.rowOverhangViolationMm,
    trappedPitCount: conc.trappedPitCount,
    trappedPitAreaMm2: conc.trappedPitAreaMm2,
    remnantCount: -1,
    stepPocketCount: -1,
    bestRemnantShortSideMm: -1,
    remnantSquareQuality: -1,
    anchorAreaPlacedMm2: 0,
    patchworkPenalty: 0,
  };
}

function hydrateTier4RemnantScore(
  b: SingleSheetBuilder,
  score: SingleSheetScore,
  sheetL: number,
  sheetW: number,
  coEdge: boolean,
  gap: number,
  minShortMm: number,
  minLongMm: number,
): void {
  if (score.bestRemnantShortSideMm >= 0) return;
  const remPlan = computeSheetRemnantPlan({
    sheetLength: sheetL,
    sheetWidth: sheetW,
    placements: b.ws.placements,
    enabled: true,
    coEdge,
    gap,
    minShortMm,
    minLongMm,
  });

  let bestRemnantShortSideMm = 0;
  let remnantSquareQuality = 0;
  let stepPocketCount = 0;
  for (const rem of remPlan.remnants) {
    if (rem.kind === 'step-pocket') stepPocketCount++;
    const shortSide = Math.min(rem.width, rem.height);
    if (shortSide > bestRemnantShortSideMm) bestRemnantShortSideMm = shortSide;
    remnantSquareQuality += rem.areaMm2 * shortSide;
  }
  score.remnantCount = remPlan.remnants.length;
  score.stepPocketCount = stepPocketCount;
  score.bestRemnantShortSideMm = bestRemnantShortSideMm;
  score.remnantSquareQuality = remnantSquareQuality;
}

function isFlatScoreCleanMonotone(s: SingleSheetScore): boolean {
  const remOk = s.remnantCount < 0 || s.remnantCount <= 2;
  const pocketOk = s.stepPocketCount <= 0;
  return (
    remOk &&
    pocketOk &&
    s.trappedPitCount === 0 &&
    s.concavityRatio <= 0.05 &&
    s.colRiseViolationMm <= 5 &&
    s.rowOverhangViolationMm <= 5
  );
}

function isFlatScoreFragmented(s: SingleSheetScore): boolean {
  return (
    s.remnantCount > 2 ||
    s.stepPocketCount > 0 ||
    s.trappedPitCount > 0 ||
    s.concavityRatio > 0.12 ||
    s.colRiseViolationMm > 30 ||
    s.rowOverhangViolationMm > 30
  );
}

/** Bộ so sánh từ điển đủ 4 tầng + neo phôi lớn toàn lô & chống chắp vá (100% bắc cầu) */
function compareSheetScoresWithFrag(
  a: SingleSheetScore,
  aAnchorRank: number,
  aPatchRank: number,
  aFragRank: number,
  b: SingleSheetScore,
  bAnchorRank: number,
  bPatchRank: number,
  bFragRank: number,
): number {
  if (a.fitsAllRemaining !== b.fitsAllRemaining) {
    return a.fitsAllRemaining ? -1 : 1;
  }
  if (aAnchorRank !== bAnchorRank) {
    return aAnchorRank - bAnchorRank;
  }
  if (aPatchRank !== bPatchRank) {
    return aPatchRank - bPatchRank;
  }
  if (Math.abs(a.wasteAreaMm2 - b.wasteAreaMm2) > 1) {
    return a.wasteAreaMm2 - b.wasteAreaMm2;
  }
  if (a.floorPenalty !== b.floorPenalty) {
    return a.floorPenalty - b.floorPenalty;
  }
  if (aFragRank !== bFragRank) {
    return aFragRank - bFragRank;
  }
  if (a.trappedPitCount !== b.trappedPitCount) {
    return a.trappedPitCount - b.trappedPitCount;
  }
  if (Math.abs(a.xEndMm - b.xEndMm) > 10) {
    return a.xEndMm - b.xEndMm;
  }
  if (a.stepPocketCount >= 0 && b.stepPocketCount >= 0 && a.stepPocketCount !== b.stepPocketCount) {
    return a.stepPocketCount - b.stepPocketCount;
  }
  if (a.remnantCount >= 0 && b.remnantCount >= 0 && a.remnantCount !== b.remnantCount) {
    return a.remnantCount - b.remnantCount;
  }
  if (Math.abs(a.concavityAreaMm2 - b.concavityAreaMm2) > 500) {
    return a.concavityAreaMm2 - b.concavityAreaMm2;
  }
  if (Math.abs(a.xEndMm - b.xEndMm) > 0.5) {
    return a.xEndMm - b.xEndMm;
  }
  if (Math.abs(a.avgCenterYRatio - b.avgCenterYRatio) > 1e-3) {
    return a.avgCenterYRatio - b.avgCenterYRatio;
  }

  // Tầng 4: Mảng tôn thừa vuông vắn nhất (cạnh ngắn lớn nhất -> chất lượng diện tích × cạnh ngắn lớn nhất)
  if (Math.abs(a.bestRemnantShortSideMm - b.bestRemnantShortSideMm) > 1) {
    return b.bestRemnantShortSideMm - a.bestRemnantShortSideMm;
  }
  return b.remnantSquareQuality - a.remnantSquareQuality;
}

/**
 * Xếp tối ưu 1 tấm tôn trên rổ phôi còn lại `remaining` với chế độ xoay `effectiveMode`:
 * sinh các ứng viên Khối cột / Neo Lớn trước – Nhỏ sau / Skyline Free-Fill → chuẩn hóa đơn điệu → chấm điểm 1 bộ gọn → kiểm định đa giác thật 100%.
 */
function packBestSingleSheet(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
  minShortMm: number,
  minLongMm: number,
): SingleSheetBuilder {
  const rawCandidates = buildSingleSheetCleanCandidates(remaining, ctx).filter(
    (c) => c.placedUids.size > 0,
  );

  const anchorCtx = extractLargeAnchorContext(remaining, ctx);
  const sheetArea = ctx.sheetL * ctx.sheetW;

  const scored = rawCandidates.map((cand) => {
    const score = evaluateSingleSheetCandidate(
      cand,
      remaining.length,
      ctx.sheetL,
      ctx.sheetW,
      ctx.rectGap,
    );
    const batchMetrics = computeBatchSheetMetrics(cand, anchorCtx, score.fitsAllRemaining, ctx);
    score.anchorAreaPlacedMm2 = batchMetrics.anchorAreaPlacedMm2;
    score.patchworkPenalty = batchMetrics.patchworkPenalty;
    return {
      cand,
      score,
      anchorRank: 0,
      patchRank: 0,
      fragRank: 0,
    };
  });

  if (scored.length > 0) {
    const anyFitsAll = scored.some((e) => e.score.fitsAllRemaining);

    // Kỷ luật toàn lô "Lớn trước – Nhỏ sau": chỉ kích hoạt trên bài toán nhiều tấm có phân tầng kích thước rõ rệt.
    // Chỉ tính maxAnchorArea trên các ứng viên hợp lệ (floorPenalty tối ưu) của chế độ xoay hiện tại để không xung đột sheetOrientationOverrides!
    if (!anyFitsAll && anchorCtx.hasStratifiedSizes && anchorCtx.anchorUids.size > 0) {
      const minFloorAll = Math.min(...scored.map((e) => e.score.floorPenalty));
      const eligibleForAnchor = scored.filter((e) => e.score.floorPenalty === minFloorAll);
      const maxAnchorArea = Math.max(
        0,
        ...eligibleForAnchor.map((e) => e.score.anchorAreaPlacedMm2),
      );
      if (maxAnchorArea >= sheetArea * 0.25) {
        const minAcceptAnchor = Math.max(maxAnchorArea * 0.45, Math.min(maxAnchorArea * 0.72, sheetArea * 0.25));
        for (const entry of scored) {
          entry.anchorRank =
            entry.score.floorPenalty === minFloorAll &&
            entry.score.anchorAreaPlacedMm2 >= minAcceptAnchor
              ? 0
              : 1;
        }
        const anchorTop = scored.filter((e) => e.anchorRank === 0);
        if (anchorTop.length > 1) {
          const minWasteInAnchor = Math.min(...anchorTop.map((e) => e.score.wasteAreaMm2));
          const hasCleanNonPatch = anchorTop.some(
            (e) =>
              e.score.patchworkPenalty === 0 &&
              e.score.wasteAreaMm2 <= minWasteInAnchor + sheetArea * 0.018,
          );
          if (hasCleanNonPatch) {
            for (const entry of anchorTop) {
              if (entry.score.patchworkPenalty > 0) {
                entry.patchRank = 1;
              }
            }
          }
        }
      }
    }

    scored.sort((a, b) =>
      compareSheetScoresWithFrag(
        a.score,
        a.anchorRank,
        a.patchRank,
        0,
        b.score,
        b.anchorRank,
        b.patchRank,
        0,
      ),
    );

    // Chặn hố kẹp trên tấm đầu/giữa: nếu ứng viên dẫn đầu có trappedPitCount > 0 nhưng có phương án sạch không hố kẹp
    // nằm trong biên 2.5% diện tích tấm (cùng fitsAllRemaining, anchorRank, patchRank, floorPenalty), đẩy phương án hố kẹp xuống sau
    const lead = scored[0];
    if (lead.score.trappedPitCount > 0) {
      const hasZeroPitNearBest = scored.some(
        (e) =>
          e.score.fitsAllRemaining === lead.score.fitsAllRemaining &&
          e.anchorRank === lead.anchorRank &&
          e.patchRank === lead.patchRank &&
          e.score.floorPenalty <= lead.score.floorPenalty &&
          e.score.trappedPitCount === 0 &&
          e.score.wasteAreaMm2 <= lead.score.wasteAreaMm2 + sheetArea * 0.025,
      );
      if (hasZeroPitNearBest) {
        for (const entry of scored) {
          if (
            entry.score.fitsAllRemaining === lead.score.fitsAllRemaining &&
            entry.anchorRank === lead.anchorRank &&
            entry.patchRank === lead.patchRank &&
            entry.score.trappedPitCount > 0
          ) {
            entry.patchRank += 1;
          }
        }
        scored.sort((a, b) =>
          compareSheetScoresWithFrag(
            a.score,
            a.anchorRank,
            a.patchRank,
            0,
            b.score,
            b.anchorRank,
            b.patchRank,
            0,
          ),
        );
      }
    }

    const bestFits = scored[0].score.fitsAllRemaining;
    const bestAnchorRank = scored[0].anchorRank;
    const bestPatchRank = scored[0].patchRank;
    const bestWaste = scored[0].score.wasteAreaMm2;
    const topGroup = scored.filter(
      (e) =>
        e.score.fitsAllRemaining === bestFits &&
        e.anchorRank === bestAnchorRank &&
        e.patchRank === bestPatchRank &&
        Math.abs(e.score.wasteAreaMm2 - bestWaste) <= 1,
    );
    const minFloorPenalty = Math.min(...topGroup.map((e) => e.score.floorPenalty));
    const cleanFloorGroup = topGroup.filter((e) => e.score.floorPenalty === minFloorPenalty);
    const minTopX = Math.min(...cleanFloorGroup.map((e) => e.score.xEndMm));

    // Chỉ tính mảng tôn thừa thực tế khi có >= 2 ứng viên cùng số tấm & floorPenalty tối ưu
    if (cleanFloorGroup.length > 1) {
      for (const entry of cleanFloorGroup) {
        hydrateTier4RemnantScore(
          entry.cand,
          entry.score,
          ctx.sheetL,
          ctx.sheetW,
          ctx.coEdge,
          ctx.gap,
          minShortMm,
          minLongMm,
        );
      }

      // 0) Luôn chặn hố kẹp giữa 2 tường cao kể cả khi remnantCount === 2 & stepPocketCount === 0
      const hasZeroPit = cleanFloorGroup.some((e) => e.score.trappedPitCount === 0);
      // 1) Nếu có ứng viên sạch đơn điệu <= 2 mảng tôn thừa (Phải + Trên): phạt mọi ứng viên phân mảnh > 2 mảng hoặc có hốc step-pocket
      const hasCleanTwoRemnant = cleanFloorGroup.some((e) => isFlatScoreCleanMonotone(e.score));
      // 2) Với lỗi lõm / cột dâng khi vẫn <= 2 mảng, chỉ ưu tiên sạch khi X_end trong biên +8%
      const hasCleanInRange = cleanFloorGroup.some(
        (e) =>
          e.score.xEndMm <= minTopX * 1.08 + 15 &&
          isFlatScoreCleanMonotone(e.score),
      );
      for (const entry of cleanFloorGroup) {
        if (hasZeroPit && entry.score.trappedPitCount > 0) {
          entry.fragRank = 2;
        } else if (
          hasCleanTwoRemnant &&
          (entry.score.remnantCount > 2 || entry.score.stepPocketCount > 0)
        ) {
          entry.fragRank = 2;
        } else if (hasCleanInRange && isFlatScoreFragmented(entry.score)) {
          entry.fragRank = 1;
        }
      }
    }

    scored.sort((a, b) =>
      compareSheetScoresWithFrag(
        a.score,
        a.anchorRank,
        a.patchRank,
        a.fragRank,
        b.score,
        b.anchorRank,
        b.patchRank,
        b.fragRank,
      ),
    );
  }

  for (const entry of scored) {
    if (validateWorkingSheets([entry.cand.ws], ctx.margin, ctx.gap, ctx.coEdge)) {
      return entry.cand;
    }
  }

  return buildSinglePartFallback(remaining, ctx);
}

interface CoilSheetScore {
  tailVertSplitPenalty: number;
  vertOnHorizPenalty: number;
  fitsAllRemaining: boolean;
  xEndMm: number;
  coilEffectiveUtil: number;
  usedAreaMm2: number;
  floorPenalty: number;
  avgCenterYRatio: number;
  concavityAreaMm2: number;
  concavityRatio: number;
  colRiseViolationMm: number;
  rowOverhangViolationMm: number;
  trappedPitCount: number;
  trappedPitAreaMm2: number;
  innerRemnantCount: number;
  stepPocketCount: number;
  bestInnerRemnantShortSideMm: number;
  anchorAreaPlacedMm2: number;
  patchworkPenalty: number;
}

/**
 * Đánh giá ứng viên 1 tấm Tôn cuộn (`t <= 1.5 mm`):
 * - Khóa cứng `tailVertSplitPenalty`: cấm nhét thanh xoay đứng `90°` vào khoảng dư đuôi `[X_end .. 6000]`
 *   sau các khối ngang chính khi loại thanh đó còn `>= 2` thanh (chỉ cho phép ngoại lệ còn duy nhất `1` thanh cuối cùng).
 * - Tối ưu mật độ thực trong vùng cắt `usedAreaMm2 / (X_end × sheetW)`, tổng chiều dài cuộn `sum(X_end)` và chống hốc lõm / hố kẹp / tôn thừa phân mảnh.
 */
function evaluateCoilSheetCandidate(
  b: SingleSheetBuilder,
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
  remainingGeomCount: Map<string, number>,
): CoilSheetScore {
  const ws = b.ws;
  const fitsAllRemaining = b.placedUids.size >= remaining.length;

  if (ws.occupied.length === 0) {
    return {
      tailVertSplitPenalty: 99999,
      vertOnHorizPenalty: 99999,
      fitsAllRemaining: false,
      xEndMm: ctx.sheetL,
      coilEffectiveUtil: 0,
      usedAreaMm2: 0,
      floorPenalty: 99999,
      avgCenterYRatio: 1,
      concavityAreaMm2: ctx.sheetL * ctx.sheetW,
      concavityRatio: 1,
      colRiseViolationMm: ctx.sheetW,
      rowOverhangViolationMm: ctx.sheetL,
      trappedPitCount: 99,
      trappedPitAreaMm2: ctx.sheetL * ctx.sheetW,
      innerRemnantCount: 99,
      stepPocketCount: 99,
      bestInnerRemnantShortSideMm: 0,
      anchorAreaPlacedMm2: 0,
      patchworkPenalty: 0,
    };
  }

  const baseScore = evaluateSingleSheetCandidate(
    b,
    remaining.length,
    ctx.sheetL,
    ctx.sheetW,
    ctx.rectGap,
  );
  const xEndMm = Math.max(1, baseScore.xEndMm);
  const coilEffectiveUtil = Math.min(1.05, ws.usedAreaMm2 / Math.max(1, xEndMm * ctx.sheetW));

  // Kiểm tra riêng lỗi đứng leo lên lưng ngang (luôn cấm tuyệt đối, tách khỏi lỗi lồng chéo 2 mục cùng hàng)
  let vertOnHorizPenalty = 0;
  const rectPls = ws.placements.filter((p) => p.coEdgeEligible);
  const horizRects = rectPls.filter((p) => Math.abs(p.rotationDeg % 180) < 1e-3);
  const vertRects = rectPls.filter((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
  for (const vp of vertRects) {
    if (vp.y <= 0.5) continue;
    for (const hp of horizRects) {
      if (hp.y + hp.placedHeight <= vp.y + 0.5) {
        const overlapX =
          Math.min(vp.x + vp.placedWidth, hp.x + hp.placedWidth) - Math.max(vp.x, hp.x);
        if (overlapX > 1) {
          vertOnHorizPenalty += 1000;
          break;
        }
      }
    }
  }

  // Kiểm tra vi phạm nhét thanh xoay đứng lẻ ở đuôi sau các khối ngang bám đáy Y = 0
  let tailVertSplitPenalty = 0;
  const rectSpecs = ws.placementSpecs.filter((_, idx) => ws.placements[idx]?.coEdgeEligible);
  const horizFloorSpecs = rectSpecs.filter(
    (sp) => Math.abs(sp.tpl.angleDeg % 180) < 1e-3 && sp.y <= 0.5,
  );

  if (horizFloorSpecs.length > 0) {
    let minHorizFloorRightX = Infinity;
    for (const sp of horizFloorSpecs) {
      const rx = sp.x + sp.tpl.w;
      if (rx < minHorizFloorRightX) minHorizFloorRightX = rx;
    }

    const placedGeomCount = new Map<string, number>();
    const vertTailGeomCount = new Map<string, number>();

    for (const sp of rectSpecs) {
      const t0 = getRotatedTemplate(sp.raw, 0, ctx.tplCache);
      const hasNotch = t0.polyAreaMm2 < t0.w * t0.h - 200;
      const gk = makeRectGeomKey(t0.w, t0.h, hasNotch);
      placedGeomCount.set(gk, (placedGeomCount.get(gk) ?? 0) + 1);

      const isVert = Math.abs((sp.tpl.angleDeg % 180) - 90) < 1e-3;
      if (isVert && sp.x >= minHorizFloorRightX - 1) {
        vertTailGeomCount.set(gk, (vertTailGeomCount.get(gk) ?? 0) + 1);
      }
    }

    for (const [gk, placedVertTail] of vertTailGeomCount.entries()) {
      const totalRem = remainingGeomCount.get(gk) ?? placedVertTail;
      const placedTotal = placedGeomCount.get(gk) ?? placedVertTail;
      const unplaced = Math.max(0, totalRem - placedTotal);
      // Nếu trước khi nhét đứng vào đuôi, loại thanh này còn >= 2 thanh -> CẤM nhét đứng vào đuôi!
      if (placedVertTail + unplaced >= 2) {
        tailVertSplitPenalty += 10000 * (placedVertTail + unplaced);
      }
    }
  }

  return {
    tailVertSplitPenalty,
    vertOnHorizPenalty,
    fitsAllRemaining,
    xEndMm: baseScore.xEndMm,
    coilEffectiveUtil,
    usedAreaMm2: ws.usedAreaMm2,
    floorPenalty: baseScore.floorPenalty,
    avgCenterYRatio: baseScore.avgCenterYRatio,
    concavityAreaMm2: baseScore.concavityAreaMm2,
    concavityRatio: baseScore.concavityRatio,
    colRiseViolationMm: baseScore.colRiseViolationMm,
    rowOverhangViolationMm: baseScore.rowOverhangViolationMm,
    trappedPitCount: baseScore.trappedPitCount,
    trappedPitAreaMm2: baseScore.trappedPitAreaMm2,
    innerRemnantCount: -1,
    stepPocketCount: -1,
    bestInnerRemnantShortSideMm: 0,
    anchorAreaPlacedMm2: 0,
    patchworkPenalty: 0,
  };
}

function hydrateCoilRemnantMetrics(
  b: SingleSheetBuilder,
  score: CoilSheetScore,
  ctx: SingleSheetBuildCtx,
  minShortMm: number,
  minLongMm: number,
): void {
  if (score.innerRemnantCount >= 0) return;
  const remPlan = computeSheetRemnantPlan({
    sheetLength: ctx.sheetL,
    sheetWidth: ctx.sheetW,
    placements: b.ws.placements,
    enabled: true,
    coEdge: ctx.coEdge,
    gap: ctx.gap,
    minShortMm,
    minLongMm,
  });
  const inner = remPlan.remnants.filter((r) => r.kind !== 'right-main');
  let stepPockets = 0;
  let bestShort = 0;
  for (const r of inner) {
    if (r.kind === 'step-pocket') stepPockets++;
    const sh = Math.min(r.width, r.height);
    if (sh > bestShort) bestShort = sh;
  }
  score.innerRemnantCount = inner.length;
  score.stepPocketCount = stepPockets;
  score.bestInnerRemnantShortSideMm = bestShort;
}

function isCoilScoreCleanMonotone(s: CoilSheetScore): boolean {
  const remOk = s.innerRemnantCount < 0 || s.innerRemnantCount <= 1;
  const pocketOk = s.stepPocketCount <= 0;
  return (
    remOk &&
    pocketOk &&
    s.trappedPitCount === 0 &&
    s.concavityRatio <= 0.05 &&
    s.colRiseViolationMm <= 5 &&
    s.rowOverhangViolationMm <= 5
  );
}

function isCoilScoreFragmented(s: CoilSheetScore): boolean {
  return (
    s.innerRemnantCount > 1 ||
    s.stepPocketCount > 0 ||
    s.trappedPitCount > 0 ||
    s.concavityRatio > 0.12 ||
    s.colRiseViolationMm > 30 ||
    s.rowOverhangViolationMm > 30
  );
}

/** So sánh 2 ứng viên Tôn cuộn (trả < 0 nếu a tốt hơn b — 100% bắc cầu) */
function compareCoilSheetScores(
  a: CoilSheetScore,
  aAnchorRank: number,
  aPatchRank: number,
  aFragRank: number,
  b: CoilSheetScore,
  bAnchorRank: number,
  bPatchRank: number,
  bFragRank: number,
): number {
  if (a.tailVertSplitPenalty !== b.tailVertSplitPenalty) {
    return a.tailVertSplitPenalty - b.tailVertSplitPenalty;
  }
  if (a.vertOnHorizPenalty !== b.vertOnHorizPenalty) {
    return a.vertOnHorizPenalty - b.vertOnHorizPenalty;
  }

  // Khi cả 2 đều sạch khóa đuôi: ưu tiên gom trọn trong 1 tấm duy nhất (tấm cuối), không cắt đôi đơn ngắn vô ích
  if (a.fitsAllRemaining !== b.fitsAllRemaining) {
    return a.fitsAllRemaining ? -1 : 1;
  }

  if (a.fitsAllRemaining && b.fitsAllRemaining) {
    if (a.floorPenalty !== b.floorPenalty) {
      return a.floorPenalty - b.floorPenalty;
    }
    if (aFragRank !== bFragRank) {
      return aFragRank - bFragRank;
    }
    if (a.trappedPitCount !== b.trappedPitCount) {
      return a.trappedPitCount - b.trappedPitCount;
    }
    if (Math.abs(a.xEndMm - b.xEndMm) > 15) {
      return a.xEndMm - b.xEndMm;
    }
    if (a.stepPocketCount >= 0 && b.stepPocketCount >= 0 && a.stepPocketCount !== b.stepPocketCount) {
      return a.stepPocketCount - b.stepPocketCount;
    }
    if (
      a.innerRemnantCount >= 0 &&
      b.innerRemnantCount >= 0 &&
      a.innerRemnantCount !== b.innerRemnantCount
    ) {
      return a.innerRemnantCount - b.innerRemnantCount;
    }
    if (Math.abs(a.concavityAreaMm2 - b.concavityAreaMm2) > 500) {
      return a.concavityAreaMm2 - b.concavityAreaMm2;
    }
    if (Math.abs(a.xEndMm - b.xEndMm) > 0.5) {
      return a.xEndMm - b.xEndMm;
    }
    if (Math.abs(a.avgCenterYRatio - b.avgCenterYRatio) > 1e-3) {
      return a.avgCenterYRatio - b.avgCenterYRatio;
    }
    return b.bestInnerRemnantShortSideMm - a.bestInnerRemnantShortSideMm;
  }

  // Cả 2 đều là tấm cuộn giữa: neo nhóm phôi lớn nhất trước → chống chắp vá / hố kẹp → mật độ vùng cắt 0..X_end cao nhất
  if (aAnchorRank !== bAnchorRank) {
    return aAnchorRank - bAnchorRank;
  }
  if (aPatchRank !== bPatchRank) {
    return aPatchRank - bPatchRank;
  }
  if (Math.abs(a.coilEffectiveUtil - b.coilEffectiveUtil) > 0.005) {
    return b.coilEffectiveUtil - a.coilEffectiveUtil;
  }
  if (Math.abs(a.usedAreaMm2 - b.usedAreaMm2) > 100) {
    return b.usedAreaMm2 - a.usedAreaMm2;
  }
  if (a.trappedPitCount !== b.trappedPitCount) {
    return a.trappedPitCount - b.trappedPitCount;
  }
  if (a.stepPocketCount >= 0 && b.stepPocketCount >= 0 && a.stepPocketCount !== b.stepPocketCount) {
    return a.stepPocketCount - b.stepPocketCount;
  }
  if (
    a.innerRemnantCount >= 0 &&
    b.innerRemnantCount >= 0 &&
    a.innerRemnantCount !== b.innerRemnantCount
  ) {
    return a.innerRemnantCount - b.innerRemnantCount;
  }
  if (Math.abs(a.concavityAreaMm2 - b.concavityAreaMm2) > 500) {
    return a.concavityAreaMm2 - b.concavityAreaMm2;
  }
  if (Math.abs(a.xEndMm - b.xEndMm) > 0.5) {
    return a.xEndMm - b.xEndMm;
  }
  if (a.floorPenalty !== b.floorPenalty) {
    return a.floorPenalty - b.floorPenalty;
  }
  return a.avgCenterYRatio - b.avgCenterYRatio;
}

/**
 * Xếp tối ưu 1 đoạn/tấm Tôn cuộn (`t <= 1.5 mm`) trên rổ phôi còn lại `remaining`:
 * sinh các ứng viên Tôn cuộn + Neo Lớn trước – Nhỏ sau + Skyline Free-Fill → chuẩn hóa đơn điệu → chấm điểm tối ưu `sum(X_end)` → kiểm định đa giác thật 100%.
 */
function packBestCoilSheet(
  remaining: RawNestPart[],
  ctx: SingleSheetBuildCtx,
  minShortMm: number,
  minLongMm: number,
): SingleSheetBuilder {
  const rawCandidates = buildCoilSheetCandidates(remaining, ctx).filter(
    (c) => c.placedUids.size > 0,
  );

  const remainingGeomCount = new Map<string, number>();
  for (const rp of remaining) {
    if (rp.part.nestingKind === 'rect-bar' && !rp.part.coEdgeBlocked) {
      const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
      const hasNotch = t0.polyAreaMm2 < t0.w * t0.h - 200;
      const gk = makeRectGeomKey(t0.w, t0.h, hasNotch);
      remainingGeomCount.set(gk, (remainingGeomCount.get(gk) ?? 0) + 1);
    }
  }

  const anchorCtx = extractLargeAnchorContext(remaining, ctx);
  const sheetArea = ctx.sheetL * ctx.sheetW;

  const scored = rawCandidates.map((cand) => {
    const score = evaluateCoilSheetCandidate(cand, remaining, ctx, remainingGeomCount);
    const batchMetrics = computeBatchSheetMetrics(cand, anchorCtx, score.fitsAllRemaining, ctx);
    score.anchorAreaPlacedMm2 = batchMetrics.anchorAreaPlacedMm2;
    score.patchworkPenalty = batchMetrics.patchworkPenalty;
    return {
      cand,
      score,
      anchorRank: 0,
      patchRank: 0,
      fragRank: 0,
    };
  });

  // Đánh giá chi tiết mảng tôn thừa nội bộ cho các ứng viên sạch khóa đuôi thuộc nhóm tấm cuối (fitsAllRemaining)
  const cleanFinalGroup = scored.filter(
    (e) =>
      e.score.tailVertSplitPenalty === 0 &&
      e.score.vertOnHorizPenalty === 0 &&
      e.score.fitsAllRemaining,
  );
  if (cleanFinalGroup.length > 0) {
    const minFloor = Math.min(...cleanFinalGroup.map((e) => e.score.floorPenalty));
    const cleanFloorFinal = cleanFinalGroup.filter((e) => e.score.floorPenalty === minFloor);
    const minFinalX = Math.min(...cleanFloorFinal.map((e) => e.score.xEndMm));
    for (const entry of cleanFloorFinal) {
      hydrateCoilRemnantMetrics(entry.cand, entry.score, ctx, minShortMm, minLongMm);
    }
    const hasZeroPitFinal = cleanFloorFinal.some((e) => e.score.trappedPitCount === 0);
    const hasCleanFinalInRange = cleanFloorFinal.some(
      (e) =>
        e.score.xEndMm <= minFinalX * 1.12 + 20 &&
        isCoilScoreCleanMonotone(e.score),
    );
    for (const entry of cleanFloorFinal) {
      if (hasZeroPitFinal && entry.score.trappedPitCount > 0) {
        entry.fragRank = 2;
      } else if (
        hasCleanFinalInRange &&
        (entry.score.innerRemnantCount > 1 || entry.score.stepPocketCount > 0)
      ) {
        entry.fragRank = 2;
      } else if (hasCleanFinalInRange && isCoilScoreFragmented(entry.score)) {
        entry.fragRank = 1;
      }
    }
  } else if (anchorCtx.hasStratifiedSizes && anchorCtx.anchorUids.size > 0) {
    // Tôn cuộn nhiều đoạn đa cỡ: chỉ tính maxAnchorArea trên các ứng viên sạch khóa đuôi của chế độ xoay hiện tại!
    const eligibleCoil = scored.filter(
      (e) =>
        e.score.tailVertSplitPenalty === 0 &&
        e.score.vertOnHorizPenalty === 0 &&
        !e.score.fitsAllRemaining,
    );
    if (eligibleCoil.length > 0) {
      const minFloorCoil = Math.min(...eligibleCoil.map((e) => e.score.floorPenalty));
      const cleanFloorCoil = eligibleCoil.filter((e) => e.score.floorPenalty === minFloorCoil);
      const maxAnchorArea = Math.max(
        0,
        ...cleanFloorCoil.map((e) => e.score.anchorAreaPlacedMm2),
      );
      if (maxAnchorArea >= sheetArea * 0.22) {
        for (const entry of eligibleCoil) {
          entry.anchorRank =
            entry.score.floorPenalty === minFloorCoil &&
            entry.score.anchorAreaPlacedMm2 >= maxAnchorArea * 0.7
              ? 0
              : 1;
        }
        const coilAnchorTop = eligibleCoil.filter((e) => e.anchorRank === 0);
        if (coilAnchorTop.length > 1) {
          const maxUtilInAnchor = Math.max(...coilAnchorTop.map((e) => e.score.coilEffectiveUtil));
          const hasCleanNonPatch = coilAnchorTop.some(
            (e) =>
              e.score.patchworkPenalty === 0 &&
              e.score.coilEffectiveUtil >= maxUtilInAnchor - 0.018,
          );
          if (hasCleanNonPatch) {
            for (const entry of coilAnchorTop) {
              if (entry.score.patchworkPenalty > 0) {
                entry.patchRank = 1;
              }
            }
          }
          const hasZeroPitCoil = coilAnchorTop.some(
            (e) =>
              e.score.trappedPitCount === 0 &&
              e.score.coilEffectiveUtil >= maxUtilInAnchor - 0.025,
          );
          if (hasZeroPitCoil) {
            for (const entry of coilAnchorTop) {
              if (entry.score.trappedPitCount > 0) {
                entry.patchRank += 1;
              }
            }
          }
        }
      }
    }
  }

  scored.sort((a, b) =>
    compareCoilSheetScores(
      a.score,
      a.anchorRank,
      a.patchRank,
      a.fragRank,
      b.score,
      b.anchorRank,
      b.patchRank,
      b.fragRank,
    ),
  );

  for (const entry of scored) {
    if (validateWorkingSheets([entry.cand.ws], ctx.margin, ctx.gap, ctx.coEdge)) {
      return entry.cand;
    }
  }

  return buildSinglePartFallback(remaining, ctx);
}

/**
 * Thuật toán Trải tấm (Nesting) cho toàn bộ danh sách đa LSX:
 * 1) Gom nhóm chặt chẽ theo Độ dày tôn (`t`) và tự động gán khổ theo độ dày:
 *    - `t <= 1.5 mm`: chế độ Tôn cuộn (`1200 × 6000 mm` hoặc khổ rộng cuộn đang cài đặt, dài tối đa `6000 mm`).
 *    - `t > 1.5 mm`: chế độ Tôn tấm rời (`1250 × 3200` / `830 × 3200` đang chọn).
 * 2) Nhân bản theo `Số lượng` từng mục (gồm cả Tai treo V/U/Tùy chọn xếp chung cùng độ dày t).
 * 3) Phát hiện phôi vượt khổ tôn theo đúng khổ từng nhóm độ dày & gợi ý số đoạn chia `k` theo chiều L.
 * 4) Xếp tuần tự từng tấm trên rổ phôi còn lại:
 *    - Tôn cuộn (`t <= 1.5 mm`): tối ưu `sum(X_end)` & mật độ thực vùng cắt `0..X_end`, ngắt sạch tại `X_end`,
 *      cấm nhét đứng lẻ ở đuôi khi còn `>= 2` thanh cùng loại.
 *    - Tôn tấm rời (`t > 1.5 mm`): giữ nguyên kiến trúc Khối cột / Dải sạch + chấm điểm 4 tầng.
 *    Cả 2 chế độ đều hỗ trợ ghi đè chế độ xoay riêng từng tấm (`sheetOrientationOverrides`).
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

  const overrideValues = Object.values(config.sheetOrientationOverrides ?? {});
  const anyModeAllows90 =
    rotationMode !== '0' || overrideValues.some((m) => m !== '0');
  const anyModeAllowsSmart =
    rotationMode === 'smart' || overrideValues.some((m) => m === 'smart');

  const tagMap = resolveNestingTagMap(items);
  const tplCache = new Map<string, RotatedTemplateCache>();

  const groups = new Map<
    string,
    { thickness: number; spec: GroupSheetSpec; parts: RawNestPart[] }
  >();
  const oversizeMap = new Map<string, OversizePartAlert>();

  const usedPartUids = new Set<string>();
  items.forEach((item, itemIdx) => {
    const thk = Number(item.thickness.toFixed(2));
    const key = String(thk);
    if (!groups.has(key)) {
      groups.set(key, {
        thickness: thk,
        spec: resolveGroupSheetSpec(thk, config),
        parts: [],
      });
    }
    const group = groups.get(key)!;
    const grpUsableL = Math.max(10, group.spec.sheetLength - 2 * margin);
    const grpUsableW = Math.max(10, group.spec.sheetWidth - 2 * margin);
    const itemQty = Math.max(1, Math.round(item.quantity));
    const fallbackTag = tagMap.get(item.id) ?? (item.itemNo.trim() || String(itemIdx + 1));

    for (const part of item.computed.cncParts) {
      const norm = normalizePartToOrigin(part, fallbackTag);
      const isAccessory = part.nestingKind === 'accessory-rect';
      const allowAny90 = anyModeAllows90 || isAccessory;

      const fits0 = norm.w <= grpUsableL + SHEET_BOUND_EPS && norm.h <= grpUsableW + SHEET_BOUND_EPS;
      const fits90 =
        allowAny90 &&
        norm.h <= grpUsableL + SHEET_BOUND_EPS &&
        norm.w <= grpUsableW + SHEET_BOUND_EPS;
      let fitsDiagonal = false;
      if (!fits0 && !fits90 && anyModeAllowsSmart) {
        for (const ang of [15, 30, 45, 60, 75]) {
          const rotC = norm.contours.map((c) => rotatePolylineDeg(c, ang));
          const rb = computePolylinesBBox(rotC);
          if (
            rb.maxX - rb.minX <= grpUsableL + SHEET_BOUND_EPS &&
            rb.maxY - rb.minY <= grpUsableW + SHEET_BOUND_EPS
          ) {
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
            usableSheetLength: grpUsableL,
            recommendedSplits: Math.max(2, Math.ceil(totalLen / grpUsableL)),
          });
        }
        continue;
      }

      const repeat = itemQty * Math.max(1, part.quantity);
      const area = estimatePartAreaMm2(part, norm.w, norm.h);
      const tplKey = `${item.id}:${part.id}:${norm.w.toFixed(2)}x${norm.h.toFixed(2)}:${norm.contours[0]?.vertices.length ?? 0}`;
      for (let q = 0; q < repeat; q++) {
        let uid = `${item.id}::${part.id}::${q + 1}`;
        if (usedPartUids.has(uid)) {
          let dupSeq = 2;
          while (usedPartUids.has(`${uid}#${dupSeq}`)) dupSeq++;
          uid = `${uid}#${dupSeq}`;
        }
        usedPartUids.add(uid);
        group.parts.push({
          uid,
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
  const smartCache: SmartPlanCache = {
    arcPlans: new Map(),
    accPairs: new Map(),
    notchStepX: new Map(),
    notchStepY: new Map(),
  };

  for (const grp of sortedGroups) {
    if (grp.parts.length === 0) continue;

    const grpSheetW = grp.spec.sheetWidth;
    const grpSheetL = grp.spec.sheetLength;
    const grpIsCoil = grp.spec.isCoil;
    const grpUsableL = Math.max(10, grpSheetL - 2 * margin);
    const grpUsableW = Math.max(10, grpSheetW - 2 * margin);

    // Kiểm định an toàn các tấm khóa bố trí tay cho nhóm độ dày này:
    // chỉ giữ tấm thỏa khớp khổ tôn, khớp partSignature, không mất/trùng phôi và không vi phạm khe cắt hiện tại (gap / coEdge).
    const thkKey = makeThicknessSizeKey(grp.thickness);
    const manualGroupOv = config.manualSheetLayouts?.[thkKey];
    const lockedByGroupIdx = new Map<
      number,
      { placements: NestedPartPlacement[]; usedAreaMm2: number }
    >();
    const claimedManualUids = new Set<string>();

    if (
      manualGroupOv &&
      Math.abs(manualGroupOv.sheetWidth - grpSheetW) <= 0.5 &&
      Math.abs(manualGroupOv.sheetLength - grpSheetL) <= 0.5 &&
      manualGroupOv.sheets.length > 0
    ) {
      const partByUid = new Map<string, RawNestPart>(grp.parts.map((p) => [p.uid, p]));
      const sortedLocked = [...manualGroupOv.sheets].sort((a, b) => a.groupIndex - b.groupIndex);

      for (const ms of sortedLocked) {
        if (
          ms.placements.length === 0 ||
          Math.abs(ms.sheetWidth - grpSheetW) > 0.5 ||
          Math.abs(ms.sheetLength - grpSheetL) > 0.5
        ) {
          continue;
        }
        const sheetUids = new Set<string>();
        const wsManual = createWorkingSheet(grp.thickness, grpSheetL, grpSheetW);
        let sheetValid = true;

        for (const mp of ms.placements) {
          const raw = partByUid.get(mp.uid);
          if (!raw || claimedManualUids.has(mp.uid) || sheetUids.has(mp.uid)) {
            sheetValid = false;
            break;
          }
          if (mp.partSignature) {
            const expectedSig = makeManualPartSignature(
              raw.normW,
              raw.normH,
              raw.normContours[0]?.vertices.length ?? 0,
            );
            if (mp.partSignature !== expectedSig) {
              sheetValid = false;
              break;
            }
          }
          if (!Number.isFinite(mp.x) || !Number.isFinite(mp.y) || !Number.isFinite(mp.rotationDeg)) {
            sheetValid = false;
            break;
          }

          const tpl = getRotatedTemplate(raw, mp.rotationDeg, tplCache);
          if (
            mp.x < -SHEET_BOUND_EPS ||
            mp.y < -SHEET_BOUND_EPS ||
            mp.x + tpl.w > grpSheetL + SHEET_BOUND_EPS ||
            mp.y + tpl.h > grpSheetW + SHEET_BOUND_EPS
          ) {
            sheetValid = false;
            break;
          }
          sheetUids.add(mp.uid);
          recordPlacement(wsManual, raw, tpl, mp.x, mp.y, laserMarkEnabled);
        }

        if (!sheetValid || wsManual.placements.length === 0) {
          continue;
        }

        finalizeSheetPlacements(wsManual, laserMarkEnabled);
        // Rào chắn khe cắt: nếu đổi gap / coEdge khiến tấm khóa tay vi phạm va chạm → tự rơi về xếp tự động (0 mất phôi)
        const noCollision = validatePartsNoCollisionOnSheet(
          grpSheetL,
          grpSheetW,
          wsManual.placements,
          grp.thickness,
          { gap, coEdge: config.coEdge },
        );
        if (!noCollision) {
          continue;
        }

        for (const uid of sheetUids) claimedManualUids.add(uid);
        lockedByGroupIdx.set(ms.groupIndex, {
          placements: wsManual.placements,
          usedAreaMm2: wsManual.usedAreaMm2,
        });
      }
    }

    let remaining = grp.parts.filter((p) => !claimedManualUids.has(p.uid));
    let groupIndex = 1;
    let groupUsedArea = 0;
    let groupTotalDenomArea = 0;
    let groupTotalCoilLengthMm = 0;
    let groupPartsCount = 0;
    const fullSheetArea = grpSheetL * grpSheetW;
    const maxSheetsGuard = grp.parts.length + lockedByGroupIdx.size + 2;

    const pushFinalizedSheet = (
      placements: NestedPartPlacement[],
      usedAreaMm2: number,
      sheetRot: { mode: NestingRotationMode; hasOverride: boolean; key: string },
      isManualEdited: boolean,
    ) => {
      const rawRemnantPlan = computeSheetRemnantPlan({
        sheetLength: grpSheetL,
        sheetWidth: grpSheetW,
        placements,
        enabled: remnantCutEnabled,
        coEdge: config.coEdge,
        gap,
        minShortMm: remnantMinShortMm,
        minLongMm: remnantMinLongMm,
      });

      let maxPlacedRightX = 0;
      for (const pl of placements) {
        const rx = pl.x + pl.placedWidth;
        if (rx > maxPlacedRightX) maxPlacedRightX = rx;
      }
      const effectiveCutLengthMm = cleanCoord(
        Math.min(
          grpSheetL,
          rawRemnantPlan.mainCutX !== null ? rawRemnantPlan.mainCutX : maxPlacedRightX,
        ),
      );

      // Với Tôn cuộn: vùng ngoài X_end là phần cuộn chưa cắt, KHÔNG tính là tôn thừa (nhưng vẫn giữ mainCutX & đường cắt đứt main-y)
      const remnantPlan = grpIsCoil
        ? (() => {
            const innerRemnants = rawRemnantPlan.remnants.filter((r) => r.kind !== 'right-main');
            const innerArea = innerRemnants.reduce((s, r) => s + r.areaMm2, 0);
            return {
              ...rawRemnantPlan,
              remnants: innerRemnants,
              totalRemnantAreaMm2: cleanCoord(innerArea),
            };
          })()
        : rawRemnantPlan;

      const effectiveCutArea = Math.max(1, effectiveCutLengthMm * grpSheetW);
      const effectiveUtil = Math.min(100, (usedAreaMm2 / effectiveCutArea) * 100);
      const sheetDenomArea = grpIsCoil ? effectiveCutArea : fullSheetArea;
      const util = grpIsCoil
        ? effectiveUtil
        : Math.min(100, (usedAreaMm2 / Math.max(1, fullSheetArea)) * 100);

      groupUsedArea += usedAreaMm2;
      groupTotalDenomArea += sheetDenomArea;
      if (grpIsCoil) {
        groupTotalCoilLengthMm += effectiveCutLengthMm;
      }
      groupPartsCount += placements.length;
      totalPartsPlaced += placements.length;

      allSheets.push({
        sheetIndex: globalSheetNumber++,
        groupIndex,
        thickness: grp.thickness,
        sheetLength: grpSheetL,
        sheetWidth: grpSheetW,
        isCoilMode: grpIsCoil,
        effectiveCutLengthMm,
        effectiveUtilizationPct: Number(effectiveUtil.toFixed(1)),
        placements,
        utilizationPct: Number(util.toFixed(1)),
        usedAreaMm2: Math.round(usedAreaMm2),
        totalAreaMm2: Math.round(sheetDenomArea),
        remnantPlan,
        orientationKey: sheetRot.key,
        effectiveRotationMode: sheetRot.mode,
        hasOrientationOverride: isManualEdited ? false : sheetRot.hasOverride,
        ...(isManualEdited ? { isManualEdited: true } : {}),
      });
    };

    while ((remaining.length > 0 || lockedByGroupIdx.size > 0) && groupIndex <= maxSheetsGuard) {
      const sheetRot = resolveSheetRotationMode(config, grp.thickness, groupIndex);

      if (lockedByGroupIdx.has(groupIndex)) {
        const locked = lockedByGroupIdx.get(groupIndex)!;
        lockedByGroupIdx.delete(groupIndex);
        pushFinalizedSheet(locked.placements, locked.usedAreaMm2, sheetRot, true);
        groupIndex++;
        continue;
      }

      if (remaining.length === 0 && lockedByGroupIdx.size > 0) {
        // Xả nốt tấm khóa tay có chỉ số gốc cao hơn khi phần phôi tự do đã xếp xong
        const nextLockedKey = Math.min(...lockedByGroupIdx.keys());
        const locked = lockedByGroupIdx.get(nextLockedKey)!;
        lockedByGroupIdx.delete(nextLockedKey);
        pushFinalizedSheet(locked.placements, locked.usedAreaMm2, sheetRot, true);
        groupIndex++;
        continue;
      }

      const ctx: SingleSheetBuildCtx = {
        thickness: grp.thickness,
        sheetL: grpSheetL,
        sheetW: grpSheetW,
        isCoilMode: grpIsCoil,
        margin,
        gap,
        rectGap,
        usableL: grpUsableL,
        usableW: grpUsableW,
        coEdge: config.coEdge,
        laserMarkEnabled,
        effectiveMode: sheetRot.mode,
        tplCache,
        smartCache,
      };

      const bestSheet = grpIsCoil
        ? packBestCoilSheet(remaining, ctx, remnantMinShortMm, remnantMinLongMm)
        : packBestSingleSheet(remaining, ctx, remnantMinShortMm, remnantMinLongMm);

      if (bestSheet.placedUids.size === 0) {
        break;
      }

      const ws = bestSheet.ws;
      // Gắn lỗ đột & nét khắc MARK 1 lần duy nhất cho tấm đã chốt
      finalizeSheetPlacements(ws, laserMarkEnabled);
      pushFinalizedSheet(ws.placements, ws.usedAreaMm2, sheetRot, false);

      remaining = remaining.filter((p) => !bestSheet.placedUids.has(p.uid));
      groupIndex++;
    }

    const sheetsInGroup = groupIndex - 1;
    const avgUtil =
      sheetsInGroup > 0 && groupTotalDenomArea > 0
        ? Math.min(100, (groupUsedArea / groupTotalDenomArea) * 100)
        : 0;

    groupSummaries.push({
      thickness: grp.thickness,
      sheetCount: sheetsInGroup,
      partCount: groupPartsCount,
      avgUtilizationPct: Number(avgUtil.toFixed(1)),
      isCoilMode: grpIsCoil,
      sheetWidth: grpSheetW,
      sheetLength: grpSheetL,
      ...(grpIsCoil ? { totalCoilLengthMm: cleanCoord(groupTotalCoilLengthMm) } : {}),
    });
  }

  const clonedManualLayouts: ManualSheetLayoutsByThicknessMap | undefined =
    config.manualSheetLayouts
      ? Object.fromEntries(
          Object.entries(config.manualSheetLayouts).map(([k, v]) => [
            k,
            {
              sheetWidth: v.sheetWidth,
              sheetLength: v.sheetLength,
              sheets: v.sheets.map((ms) => ({
                groupIndex: ms.groupIndex,
                sheetWidth: ms.sheetWidth,
                sheetLength: ms.sheetLength,
                placements: ms.placements.map((mp) => ({ ...mp })),
              })),
            },
          ]),
        )
      : undefined;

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
      ...(config.sheetOrientationOverrides
        ? { sheetOrientationOverrides: { ...config.sheetOrientationOverrides } }
        : {}),
      ...(config.sheetSizeOverridesByThickness
        ? {
            sheetSizeOverridesByThickness: Object.fromEntries(
              Object.entries(config.sheetSizeOverridesByThickness).map(([k, v]) => [k, { ...v }]),
            ),
          }
        : {}),
      ...(clonedManualLayouts ? { manualSheetLayouts: clonedManualLayouts } : {}),
    },
    sheets: allSheets,
    groupSummaries,
    oversizeAlerts: Array.from(oversizeMap.values()),
    totalPartsPlaced,
  };
}

// Re-export helpers nếu cần kiểm thử hoặc tái sử dụng
export { distancePointToPolygonEdges };
