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

const TPL_GEOM_SIG_CACHE = new WeakMap<RotatedTemplateCache, string>();

function getTplGeomSig(tpl: RotatedTemplateCache): string {
  let sig = TPL_GEOM_SIG_CACHE.get(tpl);
  if (!sig) {
    sig = `${tpl.w.toFixed(1)}x${tpl.h.toFixed(1)}:${tpl.outerPts.length}:${Math.round(tpl.polyAreaMm2)}:${tpl.angleDeg}`;
    TPL_GEOM_SIG_CACHE.set(tpl, sig);
  }
  return sig;
}

function createSingleSheetBuilder(ctx: SingleSheetBuildCtx): SingleSheetBuilder {
  return { ws: createWorkingSheet(ctx.thickness, ctx.sheetL, ctx.sheetW), blocks: [], placedUids: new Set<string>(), curX: ctx.margin, lastBlockIsRect: true };
}

function getNextBlockX(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, isRectBlock: boolean): number {
  return b.blocks.length === 0 ? ctx.margin : cleanCoord(b.curX + (b.lastBlockIsRect && isRectBlock ? ctx.rectGap : ctx.gap));
}

function commitBlock(b: SingleSheetBuilder, blk: ColumnBlock): void {
  b.blocks.push(blk);
  const rightX = cleanCoord(blk.x + blk.width);
  if (rightX > b.curX) b.curX = rightX;
  b.lastBlockIsRect = blk.isRectBlock;
}

function addPartToBuilder(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, raw: RawNestPart, tpl: RotatedTemplateCache, x: number, y: number): void {
  recordPlacement(b.ws, raw, tpl, x, y, ctx.laserMarkEnabled);
  b.placedUids.add(raw.uid);
}

function getCachedNotchPitch(
  axis: 'x' | 'y',
  prevTpl: RotatedTemplateCache,
  nextTpl: RotatedTemplateCache,
  crossOffset: number,
  reqGap: number,
  cache: SmartPlanCache,
): number {
  const map = axis === 'x' ? cache.notchStepX : cache.notchStepY;
  const k = `${getTplGeomSig(prevTpl)}|${getTplGeomSig(nextTpl)}|${crossOffset.toFixed(2)}|${reqGap.toFixed(2)}`;
  const hit = map.get(k);
  if (hit !== undefined) return hit;
  const val =
    axis === 'x'
      ? findMinHorizontalPitch(prevTpl.outerPts, prevTpl.outerBBox, nextTpl.outerPts, nextTpl.outerBBox, crossOffset, reqGap, 12)
      : findMinVerticalPitch(prevTpl.outerPts, prevTpl.outerBBox, nextTpl.outerPts, nextTpl.outerBBox, crossOffset, reqGap, 12);
  map.set(k, val);
  return val;
}

/** Khóa hình học chuẩn hóa theo (dài × rộng × khuyết ngàm) */
function makeRectGeomKey(normW: number, normH: number, hasNotch: boolean): string {
  return `${Math.round(Math.max(normW, normH) * 2)}x${Math.round(Math.min(normW, normH) * 2)}:${hasNotch ? 'N' : 'R'}`;
}

function groupByKey<T, K>(items: T[], getKey: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const it of items) {
    const k = getKey(it);
    const list = map.get(k);
    if (list) list.push(it);
    else map.set(k, [it]);
  }
  return map;
}

function groupRectPartsCore(rectParts: RawNestPart[], tplCache: Map<string, RotatedTemplateCache>, byGeom: boolean): RectPartGroup[] {
  const map = groupByKey(rectParts, (rp) => {
    if (!byGeom) return rp.templateKey;
    const t0 = getRotatedTemplate(rp, 0, tplCache);
    return makeRectGeomKey(t0.w, t0.h, t0.polyAreaMm2 < t0.w * t0.h - 200);
  });
  const groups: RectPartGroup[] = [];
  for (const [key, parts] of map.entries()) {
    const sample = parts[0];
    const t0 = getRotatedTemplate(sample, 0, tplCache);
    groups.push({
      templateKey: key,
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

function groupRectParts(rectParts: RawNestPart[], tplCache: Map<string, RotatedTemplateCache>): RectPartGroup[] {
  return groupRectPartsCore(rectParts, tplCache, false);
}

function groupRectPartsByGeom(rectParts: RawNestPart[], tplCache: Map<string, RotatedTemplateCache>): RectPartGroup[] {
  return groupRectPartsCore(rectParts, tplCache, true);
}

/** Sắp xếp nhóm thanh chữ nhật theo quy tắc toàn lô "Lớn trước – Nhỏ sau" */
function compareRectGroupLargeFirst(a: RectPartGroup, b: RectPartGroup): number {
  if (Math.abs(b.w0 - a.w0) > 15) return b.w0 - a.w0;
  if (Math.abs(b.sample.areaMm2 - a.sample.areaMm2) > 500) return b.sample.areaMm2 - a.sample.areaMm2;
  if (Math.abs(b.h0 - a.h0) > 1) return b.h0 - a.h0;
  return b.totalArea - a.totalArea;
}

interface LargeAnchorContext {
  anchorUids: Set<string>;
  maxW: number;
  minW: number;
  hasStratifiedSizes: boolean;
}

function extractLargeAnchorContext(remaining: RawNestPart[], ctx: SingleSheetBuildCtx): LargeAnchorContext {
  let maxW = 0;
  let minW = Infinity;
  const entries: Array<{ rp: RawNestPart; w0: number }> = [];
  for (const rp of remaining) {
    if (rp.part.nestingKind !== 'rect-bar' || rp.part.coEdgeBlocked) continue;
    const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
    if (t0.w > maxW) maxW = t0.w;
    if (t0.w < minW) minW = t0.w;
    entries.push({ rp, w0: t0.w });
  }
  const stratified = entries.length >= 2 && Number.isFinite(minW) && maxW >= minW * 1.25 && maxW - minW >= 150;
  const anchorUids = new Set<string>();
  if (stratified) {
    let cumArea = 0;
    let effMaxW = maxW;
    for (const e of [...entries].sort((a, b) => b.w0 - a.w0)) {
      cumArea += e.rp.areaMm2;
      effMaxW = e.w0;
      if (cumArea >= ctx.sheetL * ctx.sheetW * 0.25) break;
    }
    if (effMaxW >= minW * 1.22 && effMaxW - minW >= 120) {
      for (const e of entries) if (e.w0 >= effMaxW * 0.88) anchorUids.add(e.rp.uid);
    }
  }
  return { anchorUids, maxW, minW: Number.isFinite(minW) ? minW : 0, hasStratifiedSizes: stratified && anchorUids.size > 0 };
}

function canFitAtAngle(tpl: RotatedTemplateCache, usableL: number, usableW: number): boolean {
  return tpl.w <= usableL + SHEET_BOUND_EPS && tpl.h <= usableW + SHEET_BOUND_EPS;
}

/** Đặt nhóm thanh chữ nhật hướng đứng `90°` thành các tầng đều bám đáy `Y = 0` */
function placeRectPartsVerticalClean(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, parts: RawNestPart[], maxColsLimit?: number): number {
  if (parts.length === 0) return 0;
  const tpl90 = getRotatedTemplate(parts[0], 90, ctx.tplCache);
  if (!canFitAtAngle(tpl90, ctx.usableL, ctx.usableW)) return 0;
  const g = ctx.rectGap;
  const availW = cleanCoord(ctx.sheetL - ctx.margin - getNextBlockX(b, ctx, true));
  if (availW + SHEET_BOUND_EPS < tpl90.w) return 0;

  const tiers = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl90.h + g)));
  const colsToUse = Math.min(Math.ceil(parts.length / tiers), Math.floor((availW + g + SHEET_BOUND_EPS) / (tpl90.w + g)), maxColsLimit ?? Infinity);
  if (colsToUse <= 0) return 0;

  const totalToPlace = Math.min(parts.length, colsToUse * tiers);
  let placed = 0;
  const placeBlock = (nCols: number, rowsPerCol: number): void => {
    const startX = getNextBlockX(b, ctx, true);
    if (startX + tpl90.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) return;
    let colX = startX;
    let maxX = startX;
    let topY = ctx.margin;
    const ids = new Set<string>();
    const startPlaced = placed;
    for (let c = 0; c < nCols && placed < totalToPlace; c++) {
      let curY = ctx.margin;
      for (let t = 0; t < rowsPerCol && placed < totalToPlace; t++) {
        const rp = parts[placed++];
        addPartToBuilder(b, ctx, rp, tpl90, colX, curY);
        ids.add(rp.sourceItemId);
        topY = Math.max(topY, cleanCoord(curY + tpl90.h));
        curY = cleanCoord(curY + tpl90.h + g);
      }
      maxX = Math.max(maxX, cleanCoord(colX + tpl90.w));
      colX = cleanCoord(colX + tpl90.w + g);
    }
    if (placed > startPlaced) commitBlock(b, { x: startX, width: cleanCoord(maxX - startX), topY, baseKind: 'vert', isRectBlock: true, baseSourceItemIds: ids });
  };
  if (Math.floor(totalToPlace / tiers) > 0) placeBlock(Math.floor(totalToPlace / tiers), tiers);
  if (totalToPlace % tiers > 0 && placed < totalToPlace) placeBlock(1, totalToPlace % tiers);
  return placed;
}

/** Đặt nhóm thanh chữ nhật hướng ngang `0°` thành các cột sạch bám đáy `Y = 0` */
function placeRectPartsHorizontalClean(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, parts: RawNestPart[], fullColsOnly = false): number {
  if (parts.length === 0) return 0;
  const tpl0 = getRotatedTemplate(parts[0], 0, ctx.tplCache);
  if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) return 0;
  const g = ctx.rectGap;
  const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
  const fullCols = Math.floor(parts.length / perCol);
  const remCount = fullColsOnly ? 0 : parts.length % perCol;
  let placed = 0;
  for (let c = 0; c < fullCols + (remCount > 0 ? 1 : 0) && placed < parts.length; c++) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
    const rows = c < fullCols ? perCol : remCount;
    let curY = ctx.margin;
    let colTopY = ctx.margin;
    const ids = new Set<string>();
    for (let r = 0; r < rows && placed < parts.length; r++) {
      const rp = parts[placed++];
      addPartToBuilder(b, ctx, rp, tpl0, colX, curY);
      ids.add(rp.sourceItemId);
      colTopY = cleanCoord(curY + tpl0.h);
      curY = cleanCoord(colTopY + g);
    }
    commitBlock(b, { x: colX, width: tpl0.w, topY: colTopY, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: ids });
  }
  return placed;
}

/** [KHÓA CHỐNG HỒI QUY LỒNG NGÀM — TRỤC NGANG]: chuỗi liên hoàn `0°→180°→...` + lồng chéo cùng bề rộng */
function placeNotchChainHorizBlocks(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, notchParts: RawNestPart[], maxBarsPerRow = Infinity): Set<string> {
  const placedUids = new Set<string>();
  if (notchParts.length === 0) return placedUids;
  const effGap = ctx.rectGap;
  const stripBuckets = groupByKey(notchParts, (rp) => Math.round(rp.normH * 2) / 2);

  for (const [, stripParts] of Array.from(stripBuckets.entries()).sort((a, bS) => bS[0] - a[0])) {
    const pool = [...stripParts].sort((a, bP) => bP.normW - a.normW || a.templateKey.localeCompare(bP.templateKey));
    const sample0 = getRotatedTemplate(pool[0], 0, ctx.tplCache);
    const sample180 = getRotatedTemplate(pool[0], 180, ctx.tplCache);
    if (!canFitAtAngle(sample0, ctx.usableL, ctx.usableW)) continue;

    let yOff0 = 0;
    let yOff180 = 0;
    const baseDx = getCachedNotchPitch('x', sample0, sample180, 0, effGap, ctx.smartCache);
    let bestSampleDx = baseDx;
    if (effGap > 0 && sample0.h + effGap + 0.05 <= ctx.usableW + SHEET_BOUND_EPS) {
      const stag = cleanCoord(effGap + 0.05);
      const posDx = getCachedNotchPitch('x', sample0, sample180, stag, effGap, ctx.smartCache);
      const negDx = getCachedNotchPitch('x', sample0, sample180, -stag, effGap, ctx.smartCache);
      if (posDx <= negDx && posDx < baseDx - 3) {
        yOff180 = stag;
        bestSampleDx = posDx;
      } else if (negDx < baseDx - 3) {
        yOff0 = stag;
        bestSampleDx = negDx;
      }
    }

    const geomList = Array.from(groupByKey(pool, (rp) => `${Math.round(rp.normW * 2)}x${Math.round(rp.normH * 2)}`).entries()).map(
      ([geomKey, parts]) => ({ geomKey, normW: parts[0].normW, parts, cursor: 0 }),
    );
    if (
      sample0.w + effGap - bestSampleDx <= 2 &&
      !geomList.slice(1).some((gb) => {
        const t0 = getRotatedTemplate(gb.parts[0], 0, ctx.tplCache);
        const t180 = getRotatedTemplate(gb.parts[0], 180, ctx.tplCache);
        return t0.w + effGap - getCachedNotchPitch('x', t0, t180, 0, effGap, ctx.smartCache) > 2;
      })
    ) {
      continue;
    }

    const rowHeight = cleanCoord(sample0.h + Math.max(yOff0, yOff180));
    const rowsAvail = Math.max(1, Math.floor((ctx.usableW + effGap + SHEET_BOUND_EPS) / (rowHeight + effGap)));
    let remTotal = pool.length;

    while (remTotal > 0) {
      const startX = getNextBlockX(b, ctx, true);
      const maxRowX = cleanCoord(ctx.sheetL - ctx.margin);
      let minRemW = Infinity;
      let activeGeoms = 0;
      const quotaByGeom = new Map<string, number>();
      for (const gb of geomList) {
        const rem = gb.parts.length - gb.cursor;
        if (rem <= 0) continue;
        activeGeoms++;
        if (gb.normW < minRemW) minRemW = gb.normW;
        quotaByGeom.set(gb.geomKey, Math.max(1, Math.ceil(rem / rowsAvail)));
      }
      if (maxRowX - startX + SHEET_BOUND_EPS < minRemW) break;
      const multiKey = activeGeoms > 1;

      let curY = ctx.margin;
      let blockMaxRightX = startX;
      let blockTopY = ctx.margin;
      let blockCount = 0;
      const itemIds = new Set<string>();

      while (remTotal > 0 && curY + rowHeight <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
        const firstGb = geomList.find((gb) => gb.cursor < gb.parts.length && startX + gb.normW <= maxRowX + SHEET_BOUND_EPS);
        if (!firstGb) break;
        const firstPart = firstGb.parts[firstGb.cursor];
        const firstTpl = getRotatedTemplate(firstPart, 0, ctx.tplCache);
        const firstY = cleanCoord(curY + yOff0);
        if (!canPlaceWithoutCollision(b.ws, firstTpl, startX, firstY, ctx.margin, ctx.gap, ctx.coEdge, true)) break;

        addPartToBuilder(b, ctx, firstPart, firstTpl, startX, firstY);
        firstGb.cursor++;
        remTotal--;
        placedUids.add(firstPart.uid);
        itemIds.add(firstPart.sourceItemId);
        blockCount++;

        const usedInRow = new Map<string, number>([[firstGb.geomKey, 1]]);
        let prevGeom = firstGb.geomKey;
        let prevTpl = firstTpl;
        let prevX = startX;
        let prevY = firstY;
        let prevAng: 0 | 180 = 0;
        let rowRightX = cleanCoord(startX + firstTpl.w);
        let rowTopY = cleanCoord(firstY + firstTpl.h);

        for (let bars = 1; bars < maxBarsPerRow && remTotal > 0; bars++) {
          const nextAng: 0 | 180 = prevAng === 0 ? 180 : 0;
          const nextY = cleanCoord(curY + (nextAng === 180 ? yOff180 : yOff0));
          const dyRel = cleanCoord(nextY - prevY);
          let best: { gb: (typeof geomList)[number]; part: RawNestPart; tpl: RotatedTemplateCache; x: number; save: number; same: boolean; inQ: boolean } | null = null;
          for (const gb of geomList) {
            if (gb.cursor >= gb.parts.length) continue;
            const cand = gb.parts[gb.cursor];
            const same = gb.geomKey === prevGeom;
            const inQ = !multiKey || (usedInRow.get(gb.geomKey) ?? 0) < (quotaByGeom.get(gb.geomKey) ?? Infinity);
            const candTpl = getRotatedTemplate(cand, nextAng, ctx.tplCache);
            const pitchX = getCachedNotchPitch('x', prevTpl, candTpl, dyRel, effGap, ctx.smartCache);
            const candX = cleanCoord(prevX + pitchX);
            if (candX + candTpl.w > maxRowX + SHEET_BOUND_EPS) continue;
            const save = cleanCoord(prevTpl.w + effGap - pitchX);
            if (!same && save <= 2 && !(blockMaxRightX > startX && candX + candTpl.w <= blockMaxRightX + SHEET_BOUND_EPS)) continue;
            if (!canPlaceWithoutCollision(b.ws, candTpl, candX, nextY, ctx.margin, ctx.gap, ctx.coEdge, true)) continue;
            if (
              !best ||
              (inQ && !best.inQ) ||
              (inQ === best.inQ && ((same && !best.same) || (same === best.same && (save > best.save + 0.5 || (Math.abs(save - best.save) <= 0.5 && candTpl.w > best.tpl.w)))))
            ) {
              best = { gb, part: cand, tpl: candTpl, x: candX, save, same, inQ };
            }
          }
          if (!best || (multiKey && !best.inQ)) break;
          addPartToBuilder(b, ctx, best.part, best.tpl, best.x, nextY);
          best.gb.cursor++;
          remTotal--;
          placedUids.add(best.part.uid);
          itemIds.add(best.part.sourceItemId);
          usedInRow.set(best.gb.geomKey, (usedInRow.get(best.gb.geomKey) ?? 0) + 1);
          blockCount++;
          prevGeom = best.gb.geomKey;
          prevTpl = best.tpl;
          prevX = best.x;
          prevY = nextY;
          prevAng = nextAng;
          rowRightX = Math.max(rowRightX, cleanCoord(best.x + best.tpl.w));
          rowTopY = Math.max(rowTopY, cleanCoord(nextY + best.tpl.h));
        }
        blockMaxRightX = Math.max(blockMaxRightX, rowRightX);
        blockTopY = Math.max(blockTopY, rowTopY);
        curY = cleanCoord(rowTopY + effGap);
      }
      if (blockCount === 0) break;
      commitBlock(b, { x: startX, width: cleanCoord(blockMaxRightX - startX), topY: blockTopY, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: itemIds });
    }
  }
  return placedUids;
}

/** [KHÓA CHỐNG HỒI QUY LỒNG NGÀM — TRỤC ĐỨNG]: chuỗi liên hoàn `90°→270°→...` + sắp đơn điệu Trái → Phải */
function placeNotchChainVertBlocks(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, notchParts: RawNestPart[]): Set<string> {
  const placedUids = new Set<string>();
  const standable = notchParts.filter((p) => canFitAtAngle(getRotatedTemplate(p, 90, ctx.tplCache), ctx.usableL, ctx.usableW));
  if (standable.length === 0) return placedUids;
  const effGap = ctx.rectGap;
  const plannedCols: MixedVertColumnPlan[] = [];

  for (const [, stripParts] of Array.from(groupByKey(standable, (rp) => Math.round(rp.normH * 2) / 2).entries()).sort((a, bS) => bS[0] - a[0])) {
    const pool = [...stripParts].sort((a, bP) => bP.normW - a.normW || a.templateKey.localeCompare(bP.templateKey));
    const sample90 = getRotatedTemplate(pool[0], 90, ctx.tplCache);
    const sample270 = getRotatedTemplate(pool[0], 270, ctx.tplCache);

    let dxStagger = 0;
    const baseDy = getCachedNotchPitch('y', sample90, sample270, 0, effGap, ctx.smartCache);
    let bestDy = baseDy;
    if (effGap > 0) {
      const stag = cleanCoord(effGap + 0.2);
      const stagDy = getCachedNotchPitch('y', sample90, sample270, stag, effGap, ctx.smartCache);
      if (stagDy < baseDy - 3) {
        dxStagger = stag;
        bestDy = stagDy;
      }
    }

    const keyBuckets = Array.from(groupByKey(pool, (rp) => rp.templateKey).entries()).map(([templateKey, parts]) => ({ templateKey, parts, cursor: 0 }));
    if (
      sample90.h + effGap - bestDy <= 2 &&
      !keyBuckets.slice(1).some((kb) => {
        const t90 = getRotatedTemplate(kb.parts[0], 90, ctx.tplCache);
        const t270 = getRotatedTemplate(kb.parts[0], 270, ctx.tplCache);
        return t90.h + effGap - getCachedNotchPitch('y', t90, t270, 0, effGap, ctx.smartCache) > 2;
      })
    ) {
      continue;
    }

    const maxCols = Math.ceil((ctx.usableL + effGap) / (Math.max(20, cleanCoord(sample90.w + dxStagger)) + effGap)) + 2;
    let remTotal = pool.length;
    for (let built = 0; remTotal > 0 && built < maxCols; built++) {
      const firstKb = keyBuckets.find((kb) => kb.cursor < kb.parts.length);
      if (!firstKb) break;
      const firstPart = firstKb.parts[firstKb.cursor++];
      remTotal--;
      const firstTpl = getRotatedTemplate(firstPart, 90, ctx.tplCache);
      const col = createMixedVertColumn(firstPart, firstTpl, true);
      let prevKey = firstPart.templateKey;
      let prevTpl = firstTpl;
      let prevDx = 0;
      let prevYRel = 0;
      let prevAng: 90 | 270 = 90;

      while (remTotal > 0) {
        const nextAng: 90 | 270 = prevAng === 90 ? 270 : 90;
        const nextDx = nextAng === 270 ? dxStagger : 0;
        const dxRel = cleanCoord(nextDx - prevDx);
        const prev2Top = col.items.length >= 2 ? cleanCoord(col.items[col.items.length - 2].yRel + col.items[col.items.length - 2].h + effGap) : 0;
        let best: { kb: (typeof keyBuckets)[number]; part: RawNestPart; tpl: RotatedTemplateCache; yRel: number; save: number; same: boolean } | null = null;
        for (const kb of keyBuckets) {
          if (kb.cursor >= kb.parts.length) continue;
          const cand = kb.parts[kb.cursor];
          const same = kb.templateKey === prevKey;
          const candTpl = getRotatedTemplate(cand, nextAng, ctx.tplCache);
          const pitchY = getCachedNotchPitch('y', prevTpl, candTpl, dxRel, effGap, ctx.smartCache);
          const candYRel = cleanCoord(prevYRel + pitchY);
          if (candYRel < prev2Top - 0.05 || candYRel + candTpl.h > ctx.usableW + SHEET_BOUND_EPS) continue;
          const save = cleanCoord(prevTpl.h + effGap - pitchY);
          if (!same && save <= 2) continue;
          if (!best || (same && !best.same) || (same === best.same && save > best.save + 0.5)) best = { kb, part: cand, tpl: candTpl, yRel: candYRel, save, same };
        }
        if (!best) break;
        commitAppendToMixedVertColumn(col, best.part, true, {
          tpl: best.tpl,
          ang: nextAng,
          dxRel: nextDx,
          yRel: best.yRel,
          newWidth: Math.max(col.width, cleanCoord(nextDx + best.tpl.w)),
          newHeight: Math.max(col.height, cleanCoord(best.yRel + best.tpl.h)),
        });
        best.kb.cursor++;
        remTotal--;
        prevKey = best.part.templateKey;
        prevTpl = best.tpl;
        prevDx = nextDx;
        prevYRel = best.yRel;
        prevAng = nextAng;
      }
      plannedCols.push(col);
    }
  }

  const before = new Set(b.placedUids);
  materializeVerticalColumnsOnBuilder(b, ctx, sortVerticalColumnsMonotone(plannedCols));
  for (const uid of b.placedUids) if (!before.has(uid)) placedUids.add(uid);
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

// ============================================================================
// LÕI 1A — XẾP DẢI NGANG 1D BFD (0° & LỒNG NGÀM 0°↔180°)
// ============================================================================

interface Strip1DBarEntry {
  raw: RawNestPart;
  tpl0: RotatedTemplateCache;
  w: number;
  h: number;
}

interface Strip1DRowPlan {
  h: number;
  width: number;
  items: Strip1DBarEntry[];
  itemIds?: Set<string>;
}

/** Chuẩn hóa tập hàng ngang thành Biểu đồ Young đơn điệu 2 chiều (`rowWidth[0] >= rowWidth[1] >= ...`, 0 overhang) */
function materializeHorizontalStrip(
  rowsInput: Strip1DRowPlan[],
  ctx: SingleSheetBuildCtx,
  preserveRowOrder = false,
): SingleSheetBuilder {
  const b = createSingleSheetBuilder(ctx);
  const g = ctx.rectGap;
  const normalizedRows: Strip1DRowPlan[] = rowsInput
    .filter((r) => r.items.length > 0)
    .map((r) => {
      const items = preserveRowOrder
        ? [...r.items]
        : [...r.items].sort(
            (a, pB) =>
              (Math.abs(pB.h - a.h) > 0.5 ? pB.h - a.h : 0) ||
              pB.w - a.w ||
              a.raw.sourceItemId.localeCompare(pB.raw.sourceItemId),
          );
      return {
        h: Math.max(...items.map((it) => it.h)),
        width: cleanCoord(items.reduce((s, it) => s + it.w, 0) + Math.max(0, items.length - 1) * g),
        items,
      };
    });
  const rows: Strip1DRowPlan[] = preserveRowOrder
    ? normalizedRows
    : normalizedRows.sort((a, rB) => rB.width - a.width || rB.h - a.h);
  if (rows.length === 0) return b;

  if (!preserveRowOrder && rows.length >= 2) {
    let tied = 1;
    while (tied < rows.length && rows[0].width - rows[tied].width <= 5) tied++;
    if (tied > 1) {
      let bestIdx = 0;
      let bestD = Infinity;
      let bestS = Infinity;
      for (let i = 0; i < tied; i++) {
        const ids = new Set(rows[i].items.map((it) => it.raw.sourceItemId));
        const up = new Set<string>();
        for (let j = 0; j < rows.length; j++) if (j !== i) for (const it of rows[j].items) up.add(it.raw.sourceItemId);
        let shared = 0;
        for (const id of ids) if (up.has(id)) shared++;
        if (ids.size < bestD || (ids.size === bestD && shared < bestS)) {
          bestD = ids.size;
          bestS = shared;
          bestIdx = i;
        }
      }
      if (bestIdx > 0) rows.unshift(rows.splice(bestIdx, 1)[0]);
    }
    const upIds = new Set(rows.slice(1).flatMap((r) => r.items.map((it) => it.raw.sourceItemId)));
    const sharedIds = new Set(rows[0].items.map((it) => it.raw.sourceItemId).filter((id) => upIds.has(id)));
    if (sharedIds.size > 0) {
      if (rows[0].items.every((it) => Math.abs(it.h - rows[0].h) <= 0.5)) {
        rows[0].items.sort((a, pB) => (sharedIds.has(a.raw.sourceItemId) ? 0 : 1) - (sharedIds.has(pB.raw.sourceItemId) ? 0 : 1) || pB.w - a.w);
      }
      const botMaxX = new Map<string, number>();
      let bx = ctx.margin;
      for (const it of rows[0].items) {
        if (bx > (botMaxX.get(it.raw.sourceItemId) ?? -1)) botMaxX.set(it.raw.sourceItemId, bx);
        bx = cleanCoord(bx + it.w + g);
      }
      for (let r = 1; r < rows.length; r++) {
        if (!rows[r].items.every((it) => Math.abs(it.h - rows[r].h) <= 0.5)) continue;
        rows[r].items.sort(
          (a, pB) =>
            ((botMaxX.get(a.raw.sourceItemId) ?? -1) > ctx.margin + 0.5 ? 1 : 0) -
              ((botMaxX.get(pB.raw.sourceItemId) ?? -1) > ctx.margin + 0.5 ? 1 : 0) || pB.w - a.w,
        );
      }
    }
  }

  let curY = ctx.margin;
  let maxRightX = ctx.margin;
  let lastRowW = 0;
  let topY = ctx.margin;
  const itemIds = new Set<string>();
  let placed = 0;
  for (const row of rows) {
    if (curY + row.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) break;
    let curX = ctx.margin;
    let rowR = ctx.margin;
    let rowT = curY;
    let rowPl = 0;
    for (const e of row.items) {
      if (curX + e.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      addPartToBuilder(b, ctx, e.raw, e.tpl0, curX, curY);
      itemIds.add(e.raw.sourceItemId);
      rowPl++;
      placed++;
      rowR = Math.max(rowR, cleanCoord(curX + e.w));
      rowT = Math.max(rowT, cleanCoord(curY + e.h));
      curX = cleanCoord(curX + e.w + g);
    }
    if (rowPl > 0) {
      maxRightX = Math.max(maxRightX, rowR);
      lastRowW = cleanCoord(rowR - ctx.margin);
      topY = Math.max(topY, rowT);
      curY = cleanCoord(rowT + g);
    }
  }
  if (placed > 0) commitBlock(b, { x: ctx.margin, width: cleanCoord(maxRightX - ctx.margin), topWidth: lastRowW, topY, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: itemIds });
  return b;
}

/** Đóng cột ngang đồng nhất bám đáy Y = 0 (tôn trọng trọng lực topWidth & luật khóa đuôi Tôn cuộn) */
function placeHorizGroupsCleanColumns(
  b: SingleSheetBuilder,
  ctx: SingleSheetBuildCtx,
  orderedGroups: RectPartGroup[],
  opts: { allowPartialHorizIfFitsAll: boolean; stopAfterPrimary?: boolean },
): void {
  const g = ctx.rectGap;
  const allow90 = ctx.effectiveMode === '0-90' || ctx.effectiveMode === 'smart';
  const leftovers: RectPartGroup[] = [];
  for (const grp of orderedGroups) {
    if (opts.stopAfterPrimary && b.blocks.length > 0) leftovers.push(grp);
    else {
      const placed = placeRectPartsHorizontalClean(b, ctx, grp.parts, true);
      if (placed < grp.parts.length) leftovers.push({ ...grp, parts: grp.parts.slice(placed) });
    }
  }

  const afterTop: RectPartGroup[] = [];
  for (const grp of leftovers.sort((a, gB) => gB.parts.length * gB.h0 - a.parts.length * a.h0 || gB.w0 - a.w0)) {
    let rem = grp.parts;
    const tpl0 = getRotatedTemplate(grp.sample, 0, ctx.tplCache);
    if (canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) {
      let idx = 0;
      for (const blk of b.blocks) {
        if (idx >= rem.length || blk.baseKind !== 'horiz') continue;
        const capW = blk.topWidth ?? blk.width;
        const startY = cleanCoord(blk.topY + g);
        const availH = cleanCoord(ctx.sheetW - ctx.margin - startY);
        if (tpl0.w > capW + SHEET_BOUND_EPS || availH + SHEET_BOUND_EPS < tpl0.h) continue;
        const rowsFit = Math.floor((availH + g + SHEET_BOUND_EPS) / (tpl0.h + g));
        if (Math.abs(capW - tpl0.w) > 10 && rem.length - idx > rowsFit) continue;
        let curY = startY;
        let newTopY = blk.topY;
        let placedHere = 0;
        for (let r = 0; r < rowsFit && idx < rem.length; r++) {
          if (!canPlaceWithoutCollision(b.ws, tpl0, blk.x, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) break;
          addPartToBuilder(b, ctx, rem[idx++], tpl0, blk.x, curY);
          placedHere++;
          newTopY = cleanCoord(curY + tpl0.h);
          curY = cleanCoord(newTopY + g);
        }
        if (placedHere > 0) {
          blk.topY = newTopY;
          blk.topWidth = Math.min(capW, tpl0.w);
        }
      }
      if (idx > 0) rem = rem.slice(idx);
    }
    if (rem.length > 0) afterTop.push({ ...grp, parts: rem });
  }
  if (afterTop.length === 0) return;

  if (ctx.isCoilMode && b.blocks.length > 0) {
    const multiRem: RectPartGroup[] = [];
    for (const grp of afterTop) {
      if (grp.parts.length === 1) {
        const t0 = getRotatedTemplate(grp.sample, 0, ctx.tplCache);
        const t90 = getRotatedTemplate(grp.sample, 90, ctx.tplCache);
        const nextX = getNextBlockX(b, ctx, true);
        if (allow90 && canFitAtAngle(t90, ctx.usableL, ctx.usableW) && t90.w < t0.w && nextX + t90.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
          placeRectPartsVerticalClean(b, ctx, grp.parts);
          continue;
        }
        if (opts.allowPartialHorizIfFitsAll && nextX + t0.w <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) {
          placeRectPartsHorizontalClean(b, ctx, grp.parts, false);
          continue;
        }
      }
      multiRem.push(grp);
    }
    if (opts.allowPartialHorizIfFitsAll && multiRem.length > 0) {
      let simX = getNextBlockX(b, ctx, true);
      const allFit = multiRem.every((grp) => {
        const t0 = getRotatedTemplate(grp.sample, 0, ctx.tplCache);
        const cols = Math.ceil(grp.parts.length / Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (t0.h + g))));
        simX = cleanCoord(simX + cols * t0.w + Math.max(0, cols - 1) * g);
        const ok = simX <= ctx.sheetL - ctx.margin + SHEET_BOUND_EPS;
        simX = cleanCoord(simX + g);
        return ok;
      });
      if (allFit) for (const grp of multiRem) placeRectPartsHorizontalClean(b, ctx, grp.parts, false);
    }
    return;
  }
  for (const grp of afterTop) placeRectPartsHorizontalClean(b, ctx, grp.parts, false);
}

/** **LÕI 1A — Xếp dải ngang 1D BFD (`0°` & lồng ngàm `0°↔180°`)** */
function buildStrip1DHorizCandidates(rectParts: RawNestPart[], ctx: SingleSheetBuildCtx, hasNonRect: boolean): SingleSheetBuilder[] {
  if (ctx.effectiveMode === '90' || rectParts.length === 0) return [];
  const g = ctx.rectGap;
  const out: SingleSheetBuilder[] = [];
  const geomGroups = groupRectPartsByGeom(rectParts, ctx.tplCache);
  const tplGroups = groupRectParts(rectParts, ctx.tplCache);

  if (ctx.effectiveMode === 'smart' && geomGroups.some((gr) => gr.hasNotch)) {
    const runNotch = (allowPartial: boolean) => {
      const b = createSingleSheetBuilder(ctx);
      const notchParts = geomGroups.filter((gr) => gr.hasNotch).flatMap((gr) => gr.parts);
      const placedN = placeNotchChainHorizBlocks(b, ctx, notchParts, Infinity);
      if (placedN.size === 0) return b;
      const remAll = [...geomGroups.filter((gr) => !gr.hasNotch).flatMap((gr) => gr.parts), ...notchParts.filter((p) => !placedN.has(p.uid))];
      if (remAll.length > 0) placeHorizGroupsCleanColumns(b, ctx, groupRectPartsByGeom(remAll, ctx.tplCache).sort(compareRectGroupLargeFirst), { allowPartialHorizIfFitsAll: allowPartial });
      return b;
    };
    const bA = runNotch(false);
    if (bA.placedUids.size > 0) {
      out.push(bA);
      if (ctx.isCoilMode) {
        const bB = runNotch(true);
        if (bB.placedUids.size > 0) out.push(bB);
      }
    }
  }

  const colOrderLarge = [...(ctx.isCoilMode ? geomGroups : tplGroups)].sort(compareRectGroupLargeFirst);
  const pushCols = (grps: RectPartGroup[], opts: { allowPartialHorizIfFitsAll: boolean; stopAfterPrimary?: boolean }) => {
    const b = createSingleSheetBuilder(ctx);
    placeHorizGroupsCleanColumns(b, ctx, grps, opts);
    if (b.placedUids.size > 0) out.push(b);
  };
  pushCols(colOrderLarge, { allowPartialHorizIfFitsAll: !ctx.isCoilMode });
  if (ctx.isCoilMode) {
    pushCols(colOrderLarge, { allowPartialHorizIfFitsAll: true });
    if (geomGroups.length > 1) pushCols(colOrderLarge, { allowPartialHorizIfFitsAll: false, stopAfterPrimary: true });
  } else if (ctx.effectiveMode === '0' && tplGroups.length > 1) {
    const colOrderArea = [...tplGroups].sort((a, gB) => gB.totalArea - a.totalArea || compareRectGroupLargeFirst(a, gB));
    if (colOrderArea.some((gr, i) => gr.templateKey !== colOrderLarge[i].templateKey)) pushCols(colOrderArea, { allowPartialHorizIfFitsAll: true });
  }

  const entries: Strip1DBarEntry[] = [];
  for (const raw of rectParts) {
    const tpl0 = getRotatedTemplate(raw, 0, ctx.tplCache);
    if (canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) entries.push({ raw, tpl0, w: tpl0.w, h: tpl0.h });
  }
  if (entries.length < 2) return out;

  const bands = Array.from(groupByKey(entries, (e) => Math.round(e.h * 2) / 2).entries())
    .map(([hKey, items]) => ({ hKey, maxH: Math.max(...items.map((it) => it.h)), items: [...items].sort((a, pB) => pB.w - a.w || a.raw.sourceItemId.localeCompare(pB.raw.sourceItemId)) }))
    .sort((a, bB) => bB.maxH - a.maxH || bB.items.length - a.items.length);
  if (bands.length > 1 && hasNonRect) return out;

  const fitsSingleCol = cleanCoord(entries.reduce((s, e) => s + e.h, 0) + Math.max(0, entries.length - 1) * g) <= ctx.usableW + SHEET_BOUND_EPS;
  const hasSuspendedCoEdgeCol = (plan: Strip1DRowPlan[]): boolean => {
    if (!ctx.coEdge || !fitsSingleCol || plan.length < 2) return false;
    const s = [...plan].sort((a, rB) => rB.width - a.width || rB.h - a.h);
    return s[0].items.length === 1 && s.slice(1).some((r) => r.items.length >= 2);
  };

  const packBandsBFD = (targetX: number, allowNarrowerTail: boolean) => {
    const rows: Strip1DRowPlan[] = [];
    const runPool = (pool: Strip1DBarEntry[], fixedH: number | null) => {
      const startIdx = rows.length;
      for (const item of pool) {
        let bestIdx = -1;
        let bestScore = Infinity;
        let bestSame = false;
        for (let i = fixedH !== null ? startIdx : 0; i < rows.length; i++) {
          if (item.h > rows[i].h + 0.5) continue;
          const nw = cleanCoord(rows[i].width + g + item.w);
          if (nw > targetX + SHEET_BOUND_EPS) continue;
          const eff = targetX - nw + (fixedH !== null || Math.abs(rows[i].h - item.h) <= 0.5 ? 0 : 45);
          const same = rows[i].itemIds!.has(item.raw.sourceItemId);
          if (bestIdx < 0 || eff < bestScore - 1 || (Math.abs(eff - bestScore) <= 1 && same && !bestSame)) {
            bestIdx = i;
            bestScore = eff;
            bestSame = same;
          }
        }
        if (bestIdx >= 0) {
          rows[bestIdx].items.push(item);
          rows[bestIdx].itemIds!.add(item.raw.sourceItemId);
          rows[bestIdx].width = cleanCoord(rows[bestIdx].width + g + item.w);
        } else if (item.w <= targetX + SHEET_BOUND_EPS) {
          rows.push({ h: fixedH ?? item.h, width: item.w, items: [item], itemIds: new Set([item.raw.sourceItemId]) });
        }
      }
    };
    if (!allowNarrowerTail || bands.length === 1) for (const band of bands) runPool(band.items, band.maxH);
    else runPool(bands.flatMap((band) => band.items), null);
    const totalH = cleanCoord(rows.reduce((s, r) => s + r.h, 0) + Math.max(0, rows.length - 1) * g);
    return { rows, allFit: rows.reduce((s, r) => s + r.items.length, 0) === entries.length && totalH <= ctx.usableW + SHEET_BOUND_EPS };
  };

  const selectRowsFittingW = (orderedRows: Strip1DRowPlan[]): Strip1DRowPlan[] => {
    const picked: Strip1DRowPlan[] = [];
    let usedH = 0;
    for (const r of orderedRows) {
      const addH = picked.length === 0 ? r.h : g + r.h;
      if (usedH + addH <= ctx.usableW + SHEET_BOUND_EPS) {
        picked.push(r);
        usedH = cleanCoord(usedH + addH);
      }
    }
    return picked;
  };

  const rawPlans: Strip1DRowPlan[][] = [];
  const maxBarW = Math.max(...entries.map((e) => e.w));
  const fullSameBand = packBandsBFD(ctx.usableL, false);

  // 3a) LPT cân bằng + Seed hàng đáy sạch cho 1 băng cùng H vừa 1 tấm (Test 19, 20)
  if (bands.length === 1 && fullSameBand.allFit) {
    const band = bands[0];
    const maxRows = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (band.maxH + g)));
    const minRows = Math.max(1, Math.min(maxRows, Math.ceil(band.items.reduce((s, it) => s + it.w, 0) / Math.max(1, ctx.usableL))));
    const runLpt = (pool: Strip1DBarEntry[], rCount: number, maxWLim: number) => {
      const lptRows: Strip1DRowPlan[] = Array.from({ length: rCount }, () => ({ h: band.maxH, width: 0, items: [], itemIds: new Set<string>() }));
      let placed = 0;
      for (const item of pool) {
        let bestIdx = -1;
        let bestW = Infinity;
        let bestSame = false;
        for (let i = 0; i < rCount; i++) {
          const nw = lptRows[i].items.length === 0 ? item.w : cleanCoord(lptRows[i].width + g + item.w);
          if (nw > maxWLim + SHEET_BOUND_EPS) continue;
          const same = lptRows[i].itemIds!.has(item.raw.sourceItemId);
          if (bestIdx < 0 || lptRows[i].width < bestW - 0.5 || (Math.abs(lptRows[i].width - bestW) <= 0.5 && same && !bestSame)) {
            bestIdx = i;
            bestW = lptRows[i].width;
            bestSame = same;
          }
        }
        if (bestIdx >= 0) {
          lptRows[bestIdx].width = lptRows[bestIdx].items.length === 0 ? item.w : cleanCoord(lptRows[bestIdx].width + g + item.w);
          lptRows[bestIdx].items.push(item);
          lptRows[bestIdx].itemIds!.add(item.raw.sourceItemId);
          placed++;
        }
      }
      return { rows: lptRows.filter((r) => r.items.length > 0), placed };
    };
    type Pick = { rows: Strip1DRowPlan[]; maxW: number; spread: number; count: number };
    const trackBest = () => {
      const st: { min: Pick | null; flat: Pick | null } = { min: null, flat: null };
      const better = (cur: Pick | null, c: Pick) =>
        !cur || c.maxW < cur.maxW - 1 || (Math.abs(c.maxW - cur.maxW) <= 1 && (c.spread < cur.spread - 1 || (Math.abs(c.spread - cur.spread) <= 1 && c.count < cur.count)));
      return {
        push() {
          if (st.min) rawPlans.push(st.min.rows);
          if (st.flat) rawPlans.push(st.flat.rows);
        },
        offer(rows: Strip1DRowPlan[]) {
          if (rows.length === 0 || hasSuspendedCoEdgeCol(rows)) return;
          const maxW = Math.max(...rows.map((r) => r.width));
          const c: Pick = { rows, maxW, spread: cleanCoord(maxW - Math.min(...rows.map((r) => r.width))), count: rows.length };
          if (better(st.min, c)) st.min = c;
          const shortR = rows.filter((r) => maxW - r.width >= 95);
          if (shortR.length === 0 || cleanCoord(shortR.reduce((s, r) => s + r.h, 0) + Math.max(0, shortR.length - 1) * g) < 95) {
            if (better(st.flat, c)) st.flat = c;
          }
        },
      };
    };

    const lptBest = trackBest();
    for (let r = maxRows; r >= minRows; r--) {
      const res = runLpt(band.items, r, ctx.usableL);
      if (res.placed === band.items.length) lptBest.offer(res.rows);
    }
    lptBest.push();

    if (band.items.length <= 45) {
      const byItem = groupByKey(band.items, (it) => it.raw.sourceItemId);
      if (byItem.size >= 2) {
        const seedBest = trackBest();
        for (const [seedId, seedParts] of byItem.entries()) {
          const ss = [...seedParts].sort((a, bS) => bS.w - a.w);
          const choices: Array<{ seedRows: Strip1DRowPlan[]; used: Set<string> }> = [];
          if (ss.length === 4 && ss[0].w + g + ss[3].w <= ctx.usableL + SHEET_BOUND_EPS && ss[1].w + g + ss[2].w <= ctx.usableL + SHEET_BOUND_EPS) {
            choices.push({
              seedRows: [
                { h: band.maxH, width: cleanCoord(ss[0].w + g + ss[3].w), items: [ss[0], ss[3]] },
                { h: band.maxH, width: cleanCoord(ss[1].w + g + ss[2].w), items: [ss[1], ss[2]] },
              ],
              used: new Set(ss.map((s) => s.raw.uid)),
            });
          }
          if (ss.length >= 2 && ss[0].w + g + ss[1].w <= ctx.usableL + SHEET_BOUND_EPS) {
            choices.push({ seedRows: [{ h: band.maxH, width: cleanCoord(ss[0].w + g + ss[1].w), items: [ss[0], ss[1]] }], used: new Set([ss[0].raw.uid, ss[1].raw.uid]) });
          }
          for (const sc of choices) {
            const seedMaxW = Math.max(...sc.seedRows.map((r) => r.width));
            const rest = band.items.filter((it) => !sc.used.has(it.raw.uid));
            const maxUp = maxRows - sc.seedRows.length;
            if (maxUp <= 0 && rest.length > 0) continue;
            const minUp = rest.length === 0 ? 0 : Math.max(1, Math.min(maxUp, Math.ceil(rest.reduce((s, it) => s + it.w, 0) / Math.max(1, seedMaxW))));
            for (let ur = maxUp; ur >= Math.max(1, minUp); ur--) {
              const up = runLpt(rest, ur, seedMaxW);
              if (up.placed !== rest.length) continue;
              const bot2X = sc.seedRows[0].items.length >= 2 ? sc.seedRows[0].items[0].w : 0;
              if (
                bot2X > 0 &&
                rest.some((p) => p.raw.sourceItemId === seedId) &&
                up.rows.some((r) => r.items.some((p) => p.raw.sourceItemId === seedId) && r.items.filter((p) => p.raw.sourceItemId !== seedId).reduce((s, p) => s + p.w + g, 0) < bot2X - 1)
              ) {
                continue;
              }
              seedBest.offer([...sc.seedRows, ...up.rows]);
            }
          }
        }
        seedBest.push();
      }
    }
    // 3a.2) Gom Mục đáy liên khối từ Y = 0 lên (không giới hạn <= 45 thanh) -> toán học khóa droppedRight = 0 & đơn điệu width[i] >= width[i+1] - 0.5
    const byItemAll = groupByKey(band.items, (it) => it.raw.sourceItemId);
    if (byItemAll.size >= 2 && maxRows >= 2) {
      const itemEntries = Array.from(byItemAll.entries()).map(([id, items]) => ({
        id,
        items: [...items].sort((a, pB) => pB.w - a.w),
        totalLen: items.reduce((s, it) => s + it.w, 0),
        maxW: Math.max(...items.map((it) => it.w)),
      }));
      if (band.items.length > 30 || itemEntries.some((it) => it.items.length >= 6)) {
      const byTotalDesc = [...itemEntries].sort((a, bI) => bI.totalLen - a.totalLen || bI.maxW - a.maxW);
      const byTotalAsc = [...itemEntries].sort((a, bI) => a.totalLen - bI.totalLen || bI.maxW - a.maxW);
      const byMaxDesc = [...itemEntries].sort((a, bI) => bI.maxW - a.maxW || bI.totalLen - a.totalLen);
      const bottomSeedMap = new Map<string, (typeof itemEntries)[number]>();
      for (const list of [byTotalDesc.slice(0, 2), byTotalAsc.slice(0, 2), byMaxDesc.slice(0, 2)]) {
        for (const it of list) {
          if (bottomSeedMap.size < 6) bottomSeedMap.set(it.id, it);
        }
      }
      const bottomSeeds = Array.from(bottomSeedMap.values());

      const totalBandLen = band.items.reduce((s, it) => s + it.w, 0);
      const idealRowW = Math.max(maxBarW, totalBandLen / maxRows);
      const groupedBest = trackBest();

      for (const seed of bottomSeeds) {
        const restItems = band.items
          .filter((it) => it.raw.sourceItemId !== seed.id)
          .sort((a, pB) => pB.w - a.w || a.raw.sourceItemId.localeCompare(pB.raw.sourceItemId));
        if (restItems.length === 0) continue;

        const maxBotRows = Math.min(maxRows - 1, seed.items.length);
        const minBotRows = Math.max(
          1,
          Math.min(maxBotRows, Math.ceil(seed.totalLen / Math.max(1, ctx.usableL))),
        );
        const trialLimits = new Set<number>([ctx.usableL]);
        for (const slack of [0, 80, 180, 320, 520, 760]) {
          const candW = cleanCoord(Math.min(ctx.usableL, Math.max(maxBarW, idealRowW + slack)));
          if (candW <= ctx.usableL + SHEET_BOUND_EPS) trialLimits.add(candW);
        }

        const packSeedFfd = (pool: Strip1DBarEntry[], maxW: number): Strip1DRowPlan[] | null => {
          const rows: Strip1DRowPlan[] = [];
          for (const item of pool) {
            if (item.w > maxW + SHEET_BOUND_EPS) return null;
            let placed = false;
            for (const r of rows) {
              const nw = cleanCoord(r.width + g + item.w);
              if (nw <= maxW + SHEET_BOUND_EPS) {
                r.items.push(item);
                r.width = nw;
                placed = true;
                break;
              }
            }
            if (!placed) {
              rows.push({ h: band.maxH, width: item.w, items: [item], itemIds: new Set([seed.id]) });
            }
          }
          return rows.length <= maxBotRows ? rows : null;
        };

        const minRestW = Math.min(...restItems.map((it) => it.w));
        const packSeedWithRoom = (pool: Strip1DBarEntry[], maxW: number): Strip1DRowPlan[] | null => {
          const partialCap = cleanCoord(maxW - minRestW - g);
          if (partialCap < seed.maxW - SHEET_BOUND_EPS) return null;
          const rows: Strip1DRowPlan[] = [];
          let rem = [...pool];
          while (rem.length > 0 && rows.length < maxBotRows) {
            const rItems: Strip1DBarEntry[] = [];
            let rW = 0;
            const nextRem: Strip1DBarEntry[] = [];
            for (const it of rem) {
              const nw = rItems.length === 0 ? it.w : cleanCoord(rW + g + it.w);
              if (nw <= maxW + SHEET_BOUND_EPS) {
                rItems.push(it);
                rW = nw;
              } else {
                nextRem.push(it);
              }
            }
            if (rItems.length === 0) return null;
            // Nếu hàng >= 1 rơi vào vùng chết (partialCap < rW < maxW - 140) làm không thanh khác nào lấp đuôi được,
            // nhả bớt thanh cuối về hàng sau để chừa chỗ >= minRestW cho restItems lấp kín ngang hàng
            if (rows.length > 0 && rW < maxW - 140 && rW > partialCap + SHEET_BOUND_EPS && rItems.length >= 2) {
              while (rItems.length >= 2 && rW > partialCap + SHEET_BOUND_EPS) {
                const popped = rItems.pop()!;
                nextRem.unshift(popped);
                rW = cleanCoord(rW - g - popped.w);
              }
            }
            rows.push({ h: band.maxH, width: rW, items: rItems, itemIds: new Set([seed.id]) });
            rem = nextRem;
          }
          return rem.length === 0 && rows.length <= maxBotRows ? rows : null;
        };

        for (const wLim of trialLimits) {
          const botCandidates: Strip1DRowPlan[][] = [];
          const ffdRows = packSeedFfd(seed.items, wLim);
          if (ffdRows && ffdRows.length > 0) botCandidates.push(ffdRows);
          const roomRows = packSeedWithRoom(seed.items, wLim);
          if (roomRows && roomRows.length > 0) botCandidates.push(roomRows);
          for (let botR = minBotRows; botR <= maxBotRows; botR++) {
            const botRes = runLpt(seed.items, botR, wLim);
            if (botRes.placed === seed.items.length) botCandidates.push(botRes.rows);
          }

          for (const rawBotRows of botCandidates) {
            // Sắp các hàng đáy giảm dần theo width: hàng 0 (Y = 0) rộng nhất và 100% thuần seed.id
            const bRows: Strip1DRowPlan[] = rawBotRows
              .map((r) => ({
                h: band.maxH,
                width: r.width,
                items: [...r.items].sort((a, pB) => pB.w - a.w),
                itemIds: new Set([seed.id]),
              }))
              .sort((a, rB) => rB.width - a.width);
            if (bRows.length === 0) continue;

            const row0W = bRows[0].width;
            const remRest = [...restItems];
            // Hàng 1..botR-1 nằm ở y > 0: lấp thêm đuôi phải bằng tổ hợp 1 hoặc 2 thanh khác sát capW nhất (O(U²) theo chiều dài duy nhất, seed nằm trái từ x=0 -> 0 droppedRight)
            for (let ri = 1; ri < bRows.length; ri++) {
              const capW = Math.min(row0W, bRows[ri - 1].width);
              let pickedAny = true;
              while (pickedAny && remRest.length > 0) {
                pickedAny = false;
                const remSpace = cleanCoord(capW - bRows[ri].width - g);
                if (remSpace < 50) break;
                const uniq: Array<{ idx1: number; idx2: number; w: number }> = [];
                for (let k = 0; k < remRest.length; k++) {
                  const w = remRest[k].w;
                  if (w > remSpace + SHEET_BOUND_EPS) continue;
                  const lastU = uniq[uniq.length - 1];
                  if (lastU && Math.abs(lastU.w - w) <= 0.25) {
                    if (lastU.idx2 < 0) lastU.idx2 = k;
                  } else {
                    uniq.push({ idx1: k, idx2: -1, w });
                  }
                }
                let bestSpan = 0;
                let bestPick: number[] = [];
                for (let a = 0; a < uniq.length; a++) {
                  const ua = uniq[a];
                  if (ua.w > bestSpan + 0.25) {
                    bestSpan = ua.w;
                    bestPick = [ua.idx1];
                  }
                  if (ua.idx2 >= 0) {
                    const sp2 = cleanCoord(ua.w + g + ua.w);
                    if (sp2 <= remSpace + SHEET_BOUND_EPS && sp2 > bestSpan + 0.25) {
                      bestSpan = sp2;
                      bestPick = [ua.idx1, ua.idx2];
                    }
                  }
                  for (let bI = a + 1; bI < uniq.length; bI++) {
                    const sp2 = cleanCoord(ua.w + g + uniq[bI].w);
                    if (sp2 <= remSpace + SHEET_BOUND_EPS && sp2 > bestSpan + 0.25) {
                      bestSpan = sp2;
                      bestPick = [ua.idx1, uniq[bI].idx1];
                    }
                  }
                }
                if (bestPick.length > 0) {
                  bestPick.sort((iA, iB) => iB - iA);
                  const chosenList = bestPick.map((idx) => remRest.splice(idx, 1)[0]).reverse();
                  for (const chosen of chosenList) {
                    bRows[ri].items.push(chosen);
                    bRows[ri].itemIds!.add(chosen.raw.sourceItemId);
                    bRows[ri].width = cleanCoord(bRows[ri].width + g + chosen.w);
                  }
                  pickedAny = true;
                }
              }
            }

            const lastBotW = bRows[bRows.length - 1].width;
            const maxUpRows = maxRows - bRows.length;
            if (remRest.length === 0) {
              let mono = true;
              for (let i = 0; i < bRows.length - 1; i++) {
                if (bRows[i].width < bRows[i + 1].width - 0.5) {
                  mono = false;
                  break;
                }
              }
              if (mono) groupedBest.offer(bRows);
              continue;
            }
            if (maxUpRows <= 0) continue;

            const upperCapW = Math.min(row0W, lastBotW);
            const minUpRows = Math.max(
              1,
              Math.min(
                maxUpRows,
                Math.ceil(remRest.reduce((s, it) => s + it.w, 0) / Math.max(1, upperCapW)),
              ),
            );
            const offerUpperRows = (rawUpRows: Strip1DRowPlan[]) => {
              const upRows: Strip1DRowPlan[] = rawUpRows
                .map((r) => ({
                  h: band.maxH,
                  width: r.width,
                  items: [...r.items].sort((a, pB) => pB.w - a.w),
                }))
                .sort((a, rB) => rB.width - a.width);
              const combined = [...bRows, ...upRows];
              // Khóa chặt đơn điệu width[i] >= width[i + 1] - 0.5 trước khi đẩy vào bộ chấm điểm
              for (let i = 0; i < combined.length - 1; i++) {
                if (combined[i].width < combined[i + 1].width - 0.5) return;
              }
              groupedBest.offer(combined);
            };

            // Thử FFD (First-Fit-Decreasing) cho nhóm hàng trên trước (chặt hơn LPT khi trần upperCapW sít)
            {
              const ffdUp: Strip1DRowPlan[] = [];
              let ffdOk = true;
              for (const it of remRest) {
                if (it.w > upperCapW + SHEET_BOUND_EPS) {
                  ffdOk = false;
                  break;
                }
                let put = false;
                for (const r of ffdUp) {
                  const nw = cleanCoord(r.width + g + it.w);
                  if (nw <= upperCapW + SHEET_BOUND_EPS) {
                    r.items.push(it);
                    r.width = nw;
                    put = true;
                    break;
                  }
                }
                if (!put) {
                  if (ffdUp.length >= maxUpRows) {
                    ffdOk = false;
                    break;
                  }
                  ffdUp.push({ h: band.maxH, width: it.w, items: [it] });
                }
              }
              if (ffdOk && ffdUp.length > 0) offerUpperRows(ffdUp);
            }

            for (let ur = maxUpRows; ur >= minUpRows; ur--) {
              const upRes = runLpt(remRest, ur, upperCapW);
              if (upRes.placed !== remRest.length) continue;
              offerUpperRows(upRes.rows);
            }
          }
        }
      }

      const groupedRaw: Strip1DRowPlan[][] = [];
      const prevLen = rawPlans.length;
      groupedBest.push();
      while (rawPlans.length > prevLen) {
        groupedRaw.push(rawPlans.pop()!);
      }
      for (const gPlan of groupedRaw) {
        const builtG = materializeHorizontalStrip(gPlan, ctx, true);
        if (builtG.placedUids.size > 0) out.push(builtG);
      }
      }
    }
  }

  // 3b & 3c) BFD cùng băng & ghép đuôi thanh hẹp hơn (`h_thanh <= row.h + 0.5`)
  const runBfdPlan = (allowTail: boolean, full: { rows: Strip1DRowPlan[]; allFit: boolean }, iters: number) => {
    if (full.allFit) {
      let lo = maxBarW;
      let hi = ctx.usableL;
      let best = full.rows;
      for (let i = 0; i < iters; i++) {
        const mid = cleanCoord((lo + hi) * 0.5);
        const tr = packBandsBFD(mid, allowTail);
        if (tr.allFit) {
          best = tr.rows;
          hi = mid;
        } else lo = mid;
      }
      if (allowTail && !hasSuspendedCoEdgeCol(full.rows)) rawPlans.push(full.rows);
      if (!hasSuspendedCoEdgeCol(best)) rawPlans.push(best);
      if (!allowTail && !ctx.isCoilMode && !hasNonRect && full.rows.length < best.length && !hasSuspendedCoEdgeCol(full.rows)) rawPlans.push(full.rows);
    } else {
      const densest = selectRowsFittingW([...full.rows].sort((a, rB) => rB.width - a.width || rB.h - a.h));
      if (densest.length > 0 && !hasSuspendedCoEdgeCol(densest)) rawPlans.push(densest);
      if (!allowTail) {
        const rowMaxW = (r: Strip1DRowPlan) => r.items.reduce((mx, it) => (it.w > mx ? it.w : mx), 0);
        const hiFill = ctx.usableL * 0.9;
        const largeFull = selectRowsFittingW(
          [...full.rows].sort((a, rB) => (a.width >= hiFill ? 0 : 1) - (rB.width >= hiFill ? 0 : 1) || rowMaxW(rB) - rowMaxW(a) || rB.width - a.width || rB.h - a.h),
        );
        if (largeFull.length > 0 && !hasSuspendedCoEdgeCol(largeFull)) rawPlans.push(largeFull);
      }
    }
  };
  runBfdPlan(false, fullSameBand, hasNonRect ? 6 : 9);
  if (bands.length >= 2 && entries.length <= 260) runBfdPlan(true, packBandsBFD(ctx.usableL, true), 7);

  const seenSig = new Set<string>();
  for (const plan of rawPlans) {
    const sorted = [...plan].sort((a, rB) => rB.width - a.width || rB.h - a.h);
    const sig = `${sorted.map((r) => Math.round(r.width)).join(',')}|${sorted[0]?.items.map((it) => it.raw.sourceItemId).join('+') ?? ''}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    const built = materializeHorizontalStrip(plan, ctx);
    if (built.placedUids.size > 0) out.push(built);
  }
  return out;
}

// ============================================================================
// LÕI 1B — XẾP DẢI ĐỨNG 1D BFD (90° & LỒNG NGÀM 90°↔270°, KHÓA w_trên <= w_dưới)
// ============================================================================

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
    items: [{ raw, tpl: tpl90, ang: 90, dxRel: 0, yRel: 0, w: tpl90.w, h: tpl90.h, hasNotch }],
  };
}

function tryAppendToMixedVertColumn(
  col: MixedVertColumnPlan,
  raw: RawNestPart,
  tpl90: RotatedTemplateCache,
  hasNotch: boolean,
  ctx: SingleSheetBuildCtx,
  allowInterlock: boolean,
): VertAppendPlacement | null {
  if (tpl90.w > col.bottomW + 0.5 || tpl90.w > col.topW + 0.5) return null;
  const g = ctx.rectGap;
  let bestAng: 90 | 270 = 90;
  let bestTpl = tpl90;
  let bestYRel = cleanCoord(col.height + g);
  let bestHeight = cleanCoord(bestYRel + tpl90.h);

  if (allowInterlock && hasNotch && col.items.length > 0) {
    const prev = col.items[col.items.length - 1];
    if (prev.hasNotch && Math.abs(tpl90.w - prev.w) <= 0.5) {
      const nextAng: 90 | 270 = prev.ang === 90 ? 270 : 90;
      const candTpl = getRotatedTemplate(raw, nextAng, ctx.tplCache);
      if (candTpl.w <= col.bottomW + 0.5 && candTpl.w <= col.topW + 0.5) {
        const interlockY = cleanCoord(prev.yRel + getCachedNotchPitch('y', prev.tpl, candTpl, 0, g, ctx.smartCache));
        const prev2Top = col.items.length >= 2 ? cleanCoord(col.items[col.items.length - 2].yRel + col.items[col.items.length - 2].h + g) : 0;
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
  return bestHeight <= ctx.usableW + SHEET_BOUND_EPS
    ? { tpl: bestTpl, ang: bestAng, dxRel: 0, yRel: bestYRel, newWidth: Math.max(col.width, bestTpl.w), newHeight: bestHeight }
    : null;
}

function commitAppendToMixedVertColumn(col: MixedVertColumnPlan, raw: RawNestPart, hasNotch: boolean, ap: VertAppendPlacement): void {
  if (Math.abs(ap.tpl.w - col.bottomW) > 0.5) col.isMixedWidth = true;
  if (raw.sourceItemId !== col.bottomItemId) {
    col.isMixedItem = true;
    col.upperItemIds.add(raw.sourceItemId);
  }
  col.items.push({ raw, tpl: ap.tpl, ang: ap.ang, dxRel: ap.dxRel, yRel: ap.yRel, w: ap.tpl.w, h: ap.tpl.h, hasNotch });
  col.width = ap.newWidth;
  col.height = ap.newHeight;
  col.topW = ap.tpl.w;
}

/** Khóa đơn điệu chiều cao cột dọc Trái → Phải (`colHeight[0] >= colHeight[1] >= ...`) */
function sortVerticalColumnsMonotone(colsInput: MixedVertColumnPlan[]): MixedVertColumnPlan[] {
  const cols = [...colsInput];
  if (cols.length <= 1) return cols;
  cols.sort(
    (a, b) =>
      (Math.abs(b.height - a.height) > 0.5 ? b.height - a.height : 0) ||
      (a.isMixedItem === b.isMixedItem ? 0 : a.isMixedItem ? 1 : -1) ||
      (Math.abs(b.width - a.width) > 0.5 ? b.width - a.width : 0) ||
      a.primaryKey.localeCompare(b.primaryKey),
  );
  for (let pass = 0; pass < 2; pass++) {
    let moved = false;
    for (let i = 0; i < cols.length; i++) {
      const m = cols[i];
      if (!m.isMixedItem || m.upperItemIds.size === 0) continue;
      for (let j = i + 1; j < cols.length; j++) {
        if (cols[j].isMixedItem || !m.upperItemIds.has(cols[j].bottomItemId)) continue;
        if (m.height - cols[j].height > 5) break;
        cols.splice(i++, 0, cols.splice(j, 1)[0]);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return cols;
}

function materializeVerticalColumnsOnBuilder(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, cols: MixedVertColumnPlan[]): void {
  const g = ctx.rectGap;
  for (const col of cols) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + col.width > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) continue;
    let colPlaced = 0;
    let colRightX = colX;
    let colTopY = ctx.margin;
    const itemIds = new Set<string>();
    for (const e of col.items) {
      const px = cleanCoord(colX + e.dxRel);
      const py = cleanCoord(ctx.margin + e.yRel);
      if (px + e.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS || py + e.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS || !canPlaceWithoutCollision(b.ws, e.tpl, px, py, ctx.margin, ctx.gap, ctx.coEdge, true)) continue;
      addPartToBuilder(b, ctx, e.raw, e.tpl, px, py);
      itemIds.add(e.raw.sourceItemId);
      colPlaced++;
      colRightX = Math.max(colRightX, cleanCoord(px + e.w));
      colTopY = Math.max(colTopY, cleanCoord(py + e.h));
    }
    if (colPlaced > 0) {
      const wAct = cleanCoord(colRightX - colX);
      commitBlock(b, { x: colX, width: wAct, topWidth: wAct, topY: colTopY, baseKind: 'vert', isRectBlock: true, baseSourceItemIds: itemIds });
    }
    if (ctx.sheetL - ctx.margin - (colRightX + g) < 15) break;
  }
}

function mergePartialNarrowerVertColumns(cols: MixedVertColumnPlan[], ctx: SingleSheetBuildCtx, allowInterlock: boolean): MixedVertColumnPlan[] {
  if (cols.length < 2) return cols;
  const clone = (arr: MixedVertColumnPlan[]) => arr.map((c) => ({ ...c, upperItemIds: new Set(c.upperItemIds), items: [...c.items] }));
  const result = clone(cols);
  for (let changed = true; changed; ) {
    changed = false;
    const partials = result.map((c, i) => (c.height < ctx.usableW - 120 ? i : -1)).filter((i) => i >= 0);
    if (partials.length < 2) break;
    partials.sort((a, b) => result[a].bottomW - result[b].bottomW || result[a].height - result[b].height || result[a].items.length - result[b].items.length);
    for (const srcIdx of partials) {
      const trial = clone(result);
      let allMoved = true;
      for (const it of [...result[srcIdx].items].sort((a, b) => b.w - a.w || b.h - a.h)) {
        const tpl90 = getRotatedTemplate(it.raw, 90, ctx.tplCache);
        let best: { idx: number; ap: VertAppendPlacement; rem: number; sameW: boolean } | null = null;
        for (let j = 0; j < trial.length; j++) {
          if (j === srcIdx) continue;
          const ap = tryAppendToMixedVertColumn(trial[j], it.raw, tpl90, it.hasNotch, ctx, allowInterlock);
          if (!ap) continue;
          const rem = ctx.usableW - ap.newHeight;
          const sameW = Math.abs(trial[j].bottomW - tpl90.w) <= 0.5;
          if (!best || (sameW && !best.sameW && rem <= best.rem + 60) || (sameW === best.sameW && rem < best.rem - 0.5)) best = { idx: j, ap, rem, sameW };
        }
        if (best) commitAppendToMixedVertColumn(trial[best.idx], it.raw, it.hasNotch, best.ap);
        else {
          allMoved = false;
          break;
        }
      }
      if (allMoved) {
        trial.splice(srcIdx, 1);
        result.splice(0, result.length, ...trial);
        changed = true;
        break;
      }
    }
  }
  return result;
}

/** Bộ đóng cột dọc 1D BFD dùng chung cho Lõi 1B & Lõi 2 */
function packVertColumnsUnified(
  parts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
  strategy: 'same-width' | 'global-mixed' | 'balanced' | 'pure-uniform',
): MixedVertColumnPlan[] {
  if (parts.length === 0) return [];
  const allowInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;
  const g = ctx.rectGap;

  if (strategy === 'pure-uniform') {
    const cols: MixedVertColumnPlan[] = [];
    for (const sg of groupRectPartsByGeom(parts, ctx.tplCache).sort(compareRectGroupLargeFirst)) {
      const t90 = getRotatedTemplate(sg.sample, 90, ctx.tplCache);
      if (!canFitAtAngle(t90, ctx.usableL, ctx.usableW)) continue;
      const hasNotch = t90.polyAreaMm2 < t90.w * t90.h - 200;
      const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (t90.h + g)));
      for (let i = 0; i < sg.parts.length; i += perCol) {
        const ch = sg.parts.slice(i, i + perCol);
        const col = createMixedVertColumn(ch[0], getRotatedTemplate(ch[0], 90, ctx.tplCache), hasNotch);
        for (let k = 1; k < ch.length; k++) {
          const ap = tryAppendToMixedVertColumn(col, ch[k], getRotatedTemplate(ch[k], 90, ctx.tplCache), hasNotch, ctx, false);
          if (ap) commitAppendToMixedVertColumn(col, ch[k], hasNotch, ap);
        }
        cols.push(col);
      }
    }
    return sortVerticalColumnsMonotone(cols);
  }

  const entries: Array<{ raw: RawNestPart; tpl90: RotatedTemplateCache; wKey: number; hasNotch: boolean }> = [];
  for (const raw of parts) {
    const tpl90 = getRotatedTemplate(raw, 90, ctx.tplCache);
    if (canFitAtAngle(tpl90, ctx.usableL, ctx.usableW)) {
      entries.push({ raw, tpl90, wKey: Math.round(tpl90.w * 2) / 2, hasNotch: tpl90.polyAreaMm2 < tpl90.w * tpl90.h - 200 });
    }
  }
  if (entries.length === 0) return [];

  if (strategy === 'same-width' || strategy === 'global-mixed') {
    const sameWOnly = strategy === 'same-width';
    const sorted = [...entries].sort(
      (a, b) => b.wKey - a.wKey || b.tpl90.h - a.tpl90.h || (a.hasNotch === b.hasNotch ? 0 : a.hasNotch ? -1 : 1) || a.raw.sourceItemId.localeCompare(b.raw.sourceItemId),
    );
    const cols: MixedVertColumnPlan[] = [];
    let bandStart = 0;
    let prevWKey = -1;
    for (const e of sorted) {
      if (sameWOnly && e.wKey !== prevWKey) {
        bandStart = cols.length;
        prevWKey = e.wKey;
      }
      let best: { idx: number; eff: number; ap: VertAppendPlacement; same: boolean } | null = null;
      for (let i = sameWOnly ? bandStart : 0; i < cols.length; i++) {
        const sameW = Math.abs(cols[i].bottomW - e.tpl90.w) <= 0.5;
        if (sameWOnly && !sameW) continue;
        const ap = tryAppendToMixedVertColumn(cols[i], e.raw, e.tpl90, e.hasNotch, ctx, allowInterlock);
        if (!ap) continue;
        const eff = ctx.usableW - ap.newHeight + (sameW ? 0 : 35);
        const same = cols[i].bottomItemId === e.raw.sourceItemId;
        if (!best || eff < best.eff - 1 || (Math.abs(eff - best.eff) <= 1 && same && !best.same)) best = { idx: i, eff, ap, same };
      }
      if (best) commitAppendToMixedVertColumn(cols[best.idx], e.raw, e.hasNotch, best.ap);
      else cols.push(createMixedVertColumn(e.raw, e.tpl90, e.hasNotch));
    }
    return sortVerticalColumnsMonotone(sameWOnly ? cols : mergePartialNarrowerVertColumns(cols, ctx, allowInterlock));
  }

  // `'balanced'`: ghép dài + ngắn theo băng wKey để nâng minColHeight (dùng cho Lõi 2.4)
  const allCols: MixedVertColumnPlan[] = [];
  for (const [, items] of Array.from(groupByKey(entries, (e) => e.wKey).entries()).sort((a, b) => b[0] - a[0])) {
    const pool = [...items].sort((a, b) => b.tpl90.h - a.tpl90.h || a.raw.sourceItemId.localeCompare(b.raw.sourceItemId));
    while (pool.length > 0) {
      const first = pool.shift()!;
      const col = createMixedVertColumn(first.raw, first.tpl90, first.hasNotch);
      let didShort = false;
      if (pool.length >= 2 && pool[pool.length - 1].tpl90.h < pool[0].tpl90.h - 20) {
        const sLast = pool[pool.length - 1];
        const fitShort = Math.floor((ctx.usableW - col.height + SHEET_BOUND_EPS) / (sLast.tpl90.h + g));
        const longAdd = col.height + g + pool[0].tpl90.h <= ctx.usableW + SHEET_BOUND_EPS ? pool[0].tpl90.h + g : 0;
        if (fitShort >= 2 && fitShort * (sLast.tpl90.h + g) > longAdd + 20) {
          for (let k = 0; k < fitShort && pool.length > 0; k++) {
            const c = pool[pool.length - 1];
            const ap = tryAppendToMixedVertColumn(col, c.raw, c.tpl90, c.hasNotch, ctx, allowInterlock);
            if (!ap) break;
            commitAppendToMixedVertColumn(col, c.raw, c.hasNotch, ap);
            pool.pop();
            didShort = true;
          }
        }
      }
      if (!didShort) {
        for (let ok = true; ok && pool.length > 0; ) {
          ok = false;
          let best: { idx: number; ap: VertAppendPlacement; rem: number } | null = null;
          for (let i = 0; i < pool.length; i++) {
            const ap = tryAppendToMixedVertColumn(col, pool[i].raw, pool[i].tpl90, pool[i].hasNotch, ctx, allowInterlock);
            if (ap && (!best || ctx.usableW - ap.newHeight < best.rem - 0.5)) best = { idx: i, ap, rem: ctx.usableW - ap.newHeight };
          }
          if (best) {
            const picked = pool.splice(best.idx, 1)[0];
            commitAppendToMixedVertColumn(col, picked.raw, picked.hasNotch, best.ap);
            ok = true;
          }
        }
      }
      allCols.push(col);
    }
  }
  return sortVerticalColumnsMonotone(mergePartialNarrowerVertColumns(allCols, ctx, allowInterlock));
}

/**
 * Bổ sung ứng viên giữ nguyên khối cột đứng lồng ngàm so le `90°↔270°` từ `bBase`
 * kết hợp `fillGravityRoofStrip` (`0 mm` overhang, `floorPenalty = 0`) lấp thanh lẻ rộng `80–100 mm` nằm ngang lên trần.
 */
function appendVertNotchRoofCandidates(
  bBase: SingleSheetBuilder,
  rectParts: RawNestPart[],
  ctx: SingleSheetBuildCtx,
  out: SingleSheetBuilder[],
): void {
  const g = ctx.rectGap;
  const firstVertIdx = bBase.blocks.findIndex((blk) => blk.baseKind === 'vert');
  if (firstVertIdx < 0) return;

  const flatStartX = bBase.blocks[firstVertIdx].x;
  const flatTopY = bBase.blocks[firstVertIdx].topY;
  let flatEndX = cleanCoord(flatStartX + bBase.blocks[firstVertIdx].width);
  let lastFullIdx = firstVertIdx;
  const baseVertIds = new Set<string>(bBase.blocks[firstVertIdx].baseSourceItemIds);
  for (let i = firstVertIdx + 1; i < bBase.blocks.length; i++) {
    const blk = bBase.blocks[i];
    if (blk.baseKind === 'vert' && Math.abs(blk.topY - flatTopY) <= 1.0 && blk.x <= flatEndX + g + 0.5) {
      flatEndX = cleanCoord(blk.x + blk.width);
      lastFullIdx = i;
      for (const id of blk.baseSourceItemIds) baseVertIds.add(id);
    } else {
      break;
    }
  }
  const roofStartY = cleanCoord(flatTopY + g);
  const availRoofH = cleanCoord(ctx.sheetW - ctx.margin - roofStartY);
  if (lastFullIdx - firstVertIdx + 1 < 2 || flatEndX - flatStartX < 100 || availRoofH < 50) return;

  const rawByUid = new Map<string, RawNestPart>(rectParts.map((rp) => [rp.uid, rp]));
  const buildVariant = (excludeSrcIds: Set<string>): { builder: SingleSheetBuilder; partialRoofSrcIds: Set<string> } | null => {
    const bRoof = createSingleSheetBuilder(ctx);
    const keepEndX = flatEndX;
    for (const sp of bBase.ws.placementSpecs) {
      if (sp.x + sp.tpl.w <= keepEndX + 0.1) addPartToBuilder(bRoof, ctx, sp.raw, sp.tpl, sp.x, sp.y);
    }
    for (let i = 0; i <= lastFullIdx; i++) {
      const blk = bBase.blocks[i];
      commitBlock(bRoof, { ...blk, baseSourceItemIds: new Set(blk.baseSourceItemIds) });
    }

    const remParts = rectParts.filter((p) => !bRoof.placedUids.has(p.uid));
    if (remParts.length === 0) return null;
    const remGroups = groupRectPartsByGeom(remParts, ctx.tplCache).sort(compareRectGroupLargeFirst);
    const excludeKeys = new Set(remGroups.filter((gr) => excludeSrcIds.has(gr.sourceItemId)).map((gr) => gr.templateKey));
    const canAnyFitRoof = remGroups.some((gr) => {
      if (excludeKeys.has(gr.templateKey)) return false;
      const t0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
      return t0.h <= availRoofH + SHEET_BOUND_EPS && t0.w <= flatEndX - flatStartX + SHEET_BOUND_EPS;
    });
    if (!canAnyFitRoof) return null;

    const unused = new Map<string, RawNestPart[]>(remGroups.map((gr) => [gr.templateKey, [...gr.parts]]));
    const roofSrcIds = new Set<string>();
    const rRes = fillGravityRoofStrip(bRoof, ctx, flatStartX, flatEndX, roofStartY, remGroups, unused, excludeKeys, roofSrcIds, 0.35, true);
    if (rRes.placedCount === 0) return null;

    for (let i = firstVertIdx; i <= lastFullIdx; i++) {
      if (bRoof.blocks[i].x < rRes.roofEndX - 0.1) bRoof.blocks[i].topY = Math.max(bRoof.blocks[i].topY, rRes.roofTopY);
    }

    const leftover = remGroups.flatMap((gr) => unused.get(gr.templateKey) ?? []);
    const partialRoofSrcIds = new Set<string>();
    for (const lp of leftover) {
      if (roofSrcIds.has(lp.sourceItemId) && !(baseVertIds.size === 1 && baseVertIds.has(lp.sourceItemId))) {
        partialRoofSrcIds.add(lp.sourceItemId);
      }
    }

    const leftStand: RawNestPart[] = [];
    const leftMust: RawNestPart[] = [];
    for (const lp of leftover) (canFitAtAngle(getRotatedTemplate(lp, 90, ctx.tplCache), ctx.usableL, ctx.usableW) ? leftStand : leftMust).push(lp);
    if (leftStand.length > 0) materializeVerticalColumnsOnBuilder(bRoof, ctx, packVertColumnsUnified(leftStand, ctx, 'same-width'));
    if (leftMust.length > 0) {
      placeHorizGroupsCleanColumns(bRoof, ctx, groupRectPartsByGeom(leftMust, ctx.tplCache).sort(compareRectGroupLargeFirst), { allowPartialHorizIfFitsAll: true });
    }
    return { builder: orderSuperBlocksMonotone(bRoof, rawByUid, ctx), partialRoofSrcIds };
  };

  const v1 = buildVariant(new Set<string>());
  if (!v1 || v1.builder.placedUids.size === 0) return;
  out.push(v1.builder);
  if (countDroppedRightPenalty(v1.builder.ws.placements) > 0 && v1.partialRoofSrcIds.size > 0) {
    const v2 = buildVariant(v1.partialRoofSrcIds);
    if (v2 && v2.builder.placedUids.size > 0) out.push(v2.builder);
  }
}

/** **LÕI 1B — Xếp dải đứng 1D BFD (`90°` & lồng ngàm `90°↔270°`)** */
function buildStrip1DVertCandidates(rectParts: RawNestPart[], ctx: SingleSheetBuildCtx, hasNonRect: boolean): SingleSheetBuilder[] {
  if (ctx.effectiveMode === '0' || rectParts.length === 0) return [];
  const standParts: RawNestPart[] = [];
  const mustHorizParts: RawNestPart[] = [];
  for (const raw of rectParts) {
    if (canFitAtAngle(getRotatedTemplate(raw, 90, ctx.tplCache), ctx.usableL, ctx.usableW)) standParts.push(raw);
    else mustHorizParts.push(raw);
  }
  if (standParts.length === 0) return [];

  const out: SingleSheetBuilder[] = [];
  const allowInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;
  const mustGroups = mustHorizParts.length > 0 ? groupRectPartsByGeom(mustHorizParts, ctx.tplCache).sort(compareRectGroupLargeFirst) : [];

  if (ctx.effectiveMode === 'smart') {
    const notchStand = standParts.filter((p) => {
      const t90 = getRotatedTemplate(p, 90, ctx.tplCache);
      return t90.polyAreaMm2 < t90.w * t90.h - 200;
    });
    if (notchStand.length >= 2) {
      const bNV = createSingleSheetBuilder(ctx);
      const placedN = placeNotchChainVertBlocks(bNV, ctx, notchStand);
      if (placedN.size > 0) {
        appendVertNotchRoofCandidates(bNV, rectParts, ctx, out);
        const remS = standParts.filter((p) => !placedN.has(p.uid));
        if (remS.length > 0) materializeVerticalColumnsOnBuilder(bNV, ctx, packVertColumnsUnified(remS, ctx, 'same-width'));
        if (mustGroups.length > 0) placeHorizGroupsCleanColumns(bNV, ctx, mustGroups, { allowPartialHorizIfFitsAll: true });
        if (bNV.placedUids.size > 0) out.push(bNV);
      }
    }
  }

  const wKeys = new Set(standParts.map((p) => Math.round(getRotatedTemplate(p, 90, ctx.tplCache).w * 2) / 2));
  const skipMixed =
    (ctx.effectiveMode !== '90' && standParts.reduce((s, p) => s + p.areaMm2, 0) > ctx.usableL * ctx.usableW * 1.45) ||
    (hasNonRect && wKeys.size > 1 && standParts.length > 35);
  const plans: MixedVertColumnPlan[][] = [packVertColumnsUnified(standParts, ctx, 'pure-uniform'), packVertColumnsUnified(standParts, ctx, 'same-width')];
  if (!skipMixed && wKeys.size >= 2) {
    const merged = sortVerticalColumnsMonotone(mergePartialNarrowerVertColumns(plans[1], ctx, allowInterlock));
    if (merged.length < plans[1].length) plans.push(merged);
    plans.push(packVertColumnsUnified(standParts, ctx, 'global-mixed'));
  }

  const seenSig = new Set<string>();
  let triedPlainFlatRoof = false;
  for (const plan of plans) {
    const sig = plan.map((c) => `${Math.round(c.width)}x${Math.round(c.height)}:${c.items.length}`).join('|');
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    const b = createSingleSheetBuilder(ctx);
    materializeVerticalColumnsOnBuilder(b, ctx, plan);
    if (
      !triedPlainFlatRoof &&
      !hasNonRect &&
      ctx.effectiveMode !== '90' &&
      b.blocks.length >= 2 &&
      b.blocks[0].baseKind === 'vert' &&
      ctx.sheetW - ctx.margin - b.blocks[0].topY - ctx.rectGap >= 50
    ) {
      appendVertNotchRoofCandidates(b, rectParts, ctx, out);
      triedPlainFlatRoof = true;
    }
    if (mustGroups.length > 0) placeHorizGroupsCleanColumns(b, ctx, mustGroups, { allowPartialHorizIfFitsAll: true });
    if (b.placedUids.size > 0) out.push(b);
  }
  return out;
}

// ============================================================================
// LÕI 2 — XẾP 2D HỖN HỢP CÓ TRỌNG LỰC (0°/90° + LỚN TRƯỚC – NHỎ SAU)
// ============================================================================

interface RoofPlacedRecord {
  raw: RawNestPart;
  tpl0: RotatedTemplateCache;
  dxFromStart: number;
  y: number;
}

interface PlannedHorizWithRoof {
  tpl0: RotatedTemplateCache;
  baseParts: Array<{ raw: RawNestPart; y: number }>;
  roofRecords: RoofPlacedRecord[];
  finalColTopY: number;
}

/** Lấp trần phẳng CÓ TRỌNG LỰC TUYỆT ĐỐI (`0 mm` overhang) + khóa chống xé lẻ 1..3 thanh Tôn cuộn (Test 17c) */
function fillGravityRoofStrip(
  b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, startX: number, endX: number, roofStartY: number,
  geomGroups: RectPartGroup[], unusedByKey: Map<string, RawNestPart[]>, excludeKeys: Set<string>,
  usedSourceIdsOut: Set<string>, minCoverageRatio = 0.6, allowCrossItemTail = true,
): { placedCount: number; roofEndX: number; roofTopY: number; records: RoofPlacedRecord[] } {
  const g = ctx.rectGap;
  const maxYLimit = cleanCoord(ctx.sheetW - ctx.margin);
  const records: RoofPlacedRecord[] = [];
  let rowMaxEndX = cleanCoord(endX);
  let curY = roofStartY;
  let roofEndX = startX;
  let roofTopY = roofStartY;
  let totalPlaced = 0;

  while (curY < maxYLimit - 10 && rowMaxEndX - startX > 10) {
    const availH = cleanCoord(maxYLimit - curY);
    const spanW = cleanCoord(rowMaxEndX - startX);
    let lead: { gr: RectPartGroup; tpl0: RotatedTemplateCache; score: number } | null = null;
    for (const gr of geomGroups) {
      const pool = excludeKeys.has(gr.templateKey) || (!allowCrossItemTail && usedSourceIdsOut.size > 0 && !usedSourceIdsOut.has(gr.sourceItemId)) ? null : unusedByKey.get(gr.templateKey);
      if (!pool || pool.length === 0) continue;
      const tpl0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
      if (tpl0.h > availH + SHEET_BOUND_EPS || tpl0.w > spanW + SHEET_BOUND_EPS) continue;
      const perRow = Math.floor((spanW + g + SHEET_BOUND_EPS) / (tpl0.w + g));
      const rowsFit = Math.floor((availH + g + SHEET_BOUND_EPS) / (tpl0.h + g));
      if (perRow <= 0 || rowsFit <= 0) continue;
      const takeMulti = Math.min(pool.length, rowsFit * perRow);
      if (ctx.isCoilMode && takeMulti < pool.length && pool.length - takeMulti <= 3) continue;
      const takeRow = Math.min(pool.length, perRow);
      const score = takeMulti * gr.sample.areaMm2 + (cleanCoord(takeRow * tpl0.w + Math.max(0, takeRow - 1) * g) >= spanW * minCoverageRatio ? 50000 : 0) + gr.w0 * 10;
      if (!lead || score > lead.score) lead = { gr, tpl0, score };
    }
    if (!lead) break;

    const rowH = lead.tpl0.h;
    const rowTrial: Array<{ grKey: string; raw: RawNestPart; tpl0: RotatedTemplateCache; x: number }> = [];
    const consumed = new Map<string, number>();
    const peek = (k: string) => (unusedByKey.get(k) ?? [])[consumed.get(k) ?? 0] ?? null;
    const pushTrial = (grKey: string, raw: RawNestPart, tpl0: RotatedTemplateCache, x: number) => {
      rowTrial.push({ grKey, raw, tpl0, x });
      consumed.set(grKey, (consumed.get(grKey) ?? 0) + 1);
      return cleanCoord(x + tpl0.w + g);
    };

    let curX = startX;
    while (curX + lead.tpl0.w <= rowMaxEndX + SHEET_BOUND_EPS) {
      const rp = peek(lead.gr.templateKey);
      const leftAfter = (unusedByKey.get(lead.gr.templateKey)?.length ?? 0) - ((consumed.get(lead.gr.templateKey) ?? 0) + 1);
      if (!rp || (ctx.isCoilMode && totalPlaced === 0 && leftAfter > 0 && leftAfter <= 3)) break;
      curX = pushTrial(lead.gr.templateKey, rp, lead.tpl0, curX);
    }
    while (curX < rowMaxEndX - 20) {
      const remSpan = cleanCoord(rowMaxEndX - curX);
      let bestTail: { gr: RectPartGroup; tpl0: RotatedTemplateCache; raw: RawNestPart; score: number } | null = null;
      for (const gr of geomGroups) {
        if (excludeKeys.has(gr.templateKey) || (!allowCrossItemTail && gr.sourceItemId !== lead.gr.sourceItemId)) continue;
        const rp = peek(gr.templateKey);
        if (!rp) continue;
        const tpl0 = getRotatedTemplate(gr.sample, 0, ctx.tplCache);
        const leftAfter = (unusedByKey.get(gr.templateKey)?.length ?? 0) - ((consumed.get(gr.templateKey) ?? 0) + 1);
        if (tpl0.h > rowH + 0.5 || tpl0.w > remSpan + SHEET_BOUND_EPS || (ctx.isCoilMode && leftAfter > 0 && leftAfter <= 3)) continue;
        const score = (Math.abs(tpl0.h - rowH) <= 0.5 ? 100000 : 0) + (gr.sourceItemId === lead.gr.sourceItemId ? 10000 : 0) + tpl0.w * 10 + (leftAfter === 0 ? 500 : 0);
        if (!bestTail || score > bestTail.score) bestTail = { gr, tpl0, raw: rp, score };
      }
      if (!bestTail) break;
      curX = pushTrial(bestTail.gr.templateKey, bestTail.raw, bestTail.tpl0, curX);
    }
    if (rowTrial.length === 0) break;

    const allExh = Array.from(consumed.entries()).every(([k, cnt]) => cnt >= (unusedByKey.get(k)?.length ?? 0));
    if (totalPlaced === 0 && !allExh && cleanCoord(rowTrial[rowTrial.length - 1].x + rowTrial[rowTrial.length - 1].tpl0.w) - startX < spanW * minCoverageRatio) break;

    let actualEndX = startX;
    let actualTopY = curY;
    let actualPlaced = 0;
    for (const rec of rowTrial) {
      if (!canPlaceWithoutCollision(b.ws, rec.tpl0, rec.x, curY, ctx.margin, ctx.gap, ctx.coEdge, true)) continue;
      addPartToBuilder(b, ctx, rec.raw, rec.tpl0, rec.x, curY);
      usedSourceIdsOut.add(rec.raw.sourceItemId);
      const pool = unusedByKey.get(rec.grKey) ?? [];
      const idxP = pool.findIndex((p) => p.uid === rec.raw.uid);
      if (idxP >= 0) pool.splice(idxP, 1);
      records.push({ raw: rec.raw, tpl0: rec.tpl0, dxFromStart: cleanCoord(rec.x - startX), y: curY });
      actualEndX = Math.max(actualEndX, cleanCoord(rec.x + rec.tpl0.w));
      actualTopY = Math.max(actualTopY, cleanCoord(curY + rec.tpl0.h));
      actualPlaced++;
      totalPlaced++;
    }
    if (actualPlaced === 0) break;
    roofEndX = Math.max(roofEndX, actualEndX);
    roofTopY = Math.max(roofTopY, actualTopY);
    rowMaxEndX = actualEndX;
    curY = cleanCoord(actualTopY + g);
  }
  return { placedCount: totalPlaced, roofEndX, roofTopY, records };
}

function placePlannedHorizColsWithRoof(b: SingleSheetBuilder, ctx: SingleSheetBuildCtx, cols: PlannedHorizWithRoof[]): void {
  for (const hcol of cols) {
    const colX = getNextBlockX(b, ctx, true);
    if (colX + hcol.tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) continue;
    let topY = ctx.margin;
    const ids = new Set<string>();
    let basePl = 0;
    for (const bp of hcol.baseParts) {
      if (!canPlaceWithoutCollision(b.ws, hcol.tpl0, colX, bp.y, ctx.margin, ctx.gap, ctx.coEdge, true)) break;
      addPartToBuilder(b, ctx, bp.raw, hcol.tpl0, colX, bp.y);
      ids.add(bp.raw.sourceItemId);
      topY = Math.max(topY, cleanCoord(bp.y + hcol.tpl0.h));
      basePl++;
    }
    if (basePl === 0) continue;
    for (const rec of hcol.roofRecords) {
      const rx = cleanCoord(colX + rec.dxFromStart);
      if (canPlaceWithoutCollision(b.ws, rec.tpl0, rx, rec.y, ctx.margin, ctx.gap, ctx.coEdge, true)) {
        addPartToBuilder(b, ctx, rec.raw, rec.tpl0, rx, rec.y);
        topY = Math.max(topY, cleanCoord(rec.y + rec.tpl0.h));
      }
    }
    commitBlock(b, { x: colX, width: hcol.tpl0.w, topY, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: ids });
  }
}

/** Chuẩn hóa thứ tự siêu-khối: Đứng/cao Trái → Ngang/thấp Phải & đẩy khối đuôi tụt thấp (>100 mm) sang Phải (Test 25) */
function orderSuperBlocksMonotone(b: SingleSheetBuilder, rawByUid: Map<string, RawNestPart>, ctx: SingleSheetBuildCtx): SingleSheetBuilder {
  const pls = b.ws.placements;
  if (pls.length < 2 || pls.some((p) => !p.coEdgeEligible)) return b;
  if (ctx.isCoilMode && pls.some((p) => Math.abs(p.rotationDeg % 180) < 1e-3) && pls.some((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3)) return b;

  const sbs: Array<{ minX: number; maxX: number; maxY: number; rightTailY: number; hasLowTail: boolean; width: number; isVert: boolean; parts: NestedPartPlacement[] }> = [];
  for (const p of [...pls].sort((a, pB) => a.x - pB.x || a.y - pB.y)) {
    const pMaxX = cleanCoord(p.x + p.placedWidth);
    const pMaxY = cleanCoord(p.y + p.placedHeight);
    const last = sbs[sbs.length - 1];
    if (last && p.x < last.maxX - 0.1) {
      last.parts.push(p);
      if (pMaxX > last.maxX) last.maxX = pMaxX;
      if (pMaxY > last.maxY) last.maxY = pMaxY;
      last.width = cleanCoord(last.maxX - last.minX);
    } else {
      sbs.push({ minX: p.x, maxX: pMaxX, maxY: pMaxY, rightTailY: pMaxY, hasLowTail: false, width: cleanCoord(pMaxX - p.x), isVert: false, parts: [p] });
    }
  }
  if (sbs.length < 2) return b;

  for (const sb of sbs) {
    const floor = sb.parts.filter((p) => p.y <= 0.5);
    sb.isVert = floor.length > 0 && floor.every((p) => Math.abs((p.rotationDeg % 180) - 90) < 1e-3);
    const probeX = sb.maxX - Math.min(20, sb.width * 0.5);
    let tailY = 0;
    for (const p of sb.parts) if (p.x <= probeX + 0.1 && p.x + p.placedWidth >= probeX - 0.1 && p.y + p.placedHeight > tailY) tailY = p.y + p.placedHeight;
    sb.rightTailY = tailY || sb.maxY;
    sb.hasLowTail = sb.maxY - sb.rightTailY > 100;
  }

  let minPrevY = sbs[0].maxY;
  let needsReorder = false;
  for (let i = 1; i < sbs.length; i++) {
    if (sbs[i].maxY > minPrevY + 5 || sbs[i].maxY > sbs[i - 1].rightTailY + 100) {
      needsReorder = true;
      break;
    }
    if (sbs[i].maxY < minPrevY) minPrevY = sbs[i].maxY;
  }
  if (!needsReorder) return b;

  const ordered = [...sbs].sort(
    (a, sbB) =>
      (a.hasLowTail === sbB.hasLowTail ? 0 : a.hasLowTail ? 1 : -1) ||
      (Math.abs(sbB.maxY - a.maxY) > 2 ? sbB.maxY - a.maxY : 0) ||
      (a.isVert === sbB.isVert ? 0 : a.isVert ? -1 : 1) ||
      (Math.abs(sbB.width - a.width) > 0.5 ? sbB.width - a.width : 0) ||
      a.minX - sbB.minX,
  );
  const bNorm = createSingleSheetBuilder(ctx);
  let curX = ctx.margin;
  for (const sb of ordered) {
    if (curX + sb.width > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) return b;
    const dx = cleanCoord(curX - sb.minX);
    const ids = new Set<string>();
    for (const p of sb.parts) {
      const raw = rawByUid.get(p.uid);
      if (!raw) return b;
      const tpl = getRotatedTemplate(raw, ((((Math.round(p.rotationDeg) % 360) + 360) % 360) as 0 | 90 | 180 | 270), ctx.tplCache);
      const nx = cleanCoord(p.x + dx);
      if (nx < ctx.margin - 0.05 || nx + tpl.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS || p.y < ctx.margin - 0.05 || p.y + tpl.h > ctx.sheetW - ctx.margin + SHEET_BOUND_EPS || !canPlaceWithoutCollision(bNorm.ws, tpl, nx, p.y, ctx.margin, ctx.gap, ctx.coEdge, true)) return b;
      addPartToBuilder(bNorm, ctx, raw, tpl, nx, p.y);
      ids.add(raw.sourceItemId);
    }
    commitBlock(bNorm, { x: curX, width: sb.width, topWidth: sb.width, topY: sb.maxY, baseKind: sb.isVert ? 'vert' : 'horiz', isRectBlock: true, baseSourceItemIds: ids });
    curX = cleanCoord(curX + sb.width + ctx.rectGap);
  }
  return bNorm.placedUids.size === b.placedUids.size && countDroppedRightPenalty(bNorm.ws.placements) <= countDroppedRightPenalty(b.ws.placements) ? bNorm : b;
}

/** **LÕI 2 — Xếp 2D hỗn hợp có TRỌNG LỰC (`0°/90°` + Lớn trước – Nhỏ sau)** */
function buildMixed2DGravityCandidates(rectParts: RawNestPart[], ctx: SingleSheetBuildCtx, hasNonRect: boolean): SingleSheetBuilder[] {
  if (ctx.effectiveMode === '90' || rectParts.length < 2) return [];
  const g = ctx.rectGap;
  const allow90 = ctx.effectiveMode === '0-90' || ctx.effectiveMode === 'smart';
  const geomGroups = groupRectPartsByGeom(rectParts, ctx.tplCache).sort(compareRectGroupLargeFirst);
  const usableArea = ctx.usableL * ctx.usableW;
  const totalRectArea = rectParts.reduce((s, p) => s + p.areaMm2, 0);
  const standParts: RawNestPart[] = [];
  const mustHorizParts: RawNestPart[] = [];
  for (const raw of rectParts) (canFitAtAngle(getRotatedTemplate(raw, 90, ctx.tplCache), ctx.usableL, ctx.usableW) ? standParts : mustHorizParts).push(raw);
  const out: SingleSheetBuilder[] = [];

  // 2.1 Neo Khối Lớn + Lấp Trần Trọng Lực + Lấp Phải Sạch (Test 24, 25, 27, 29, 30)
  if (geomGroups.length >= 2 && rectParts.length >= 4 && !(hasNonRect && totalRectArea <= usableArea * 0.92)) {
    const maxW = geomGroups[0].w0;
    const minW = geomGroups[geomGroups.length - 1].w0;
    if (maxW >= minW * 1.25 && maxW - minW >= 150) {
      const anchorGroup = geomGroups.find((gr) => gr.totalArea >= usableArea * 0.15) ?? geomGroups[0];
      const tplA0 = getRotatedTemplate(anchorGroup.sample, 0, ctx.tplCache);
      const minOtherH = Math.min(...geomGroups.slice(1).map((gr) => gr.h0));

      if (canFitAtAngle(tplA0, ctx.usableL, ctx.usableW)) {
        const maxRows = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tplA0.h + g)));
        const maxCols = Math.max(1, Math.floor((ctx.usableL + g + SHEET_BOUND_EPS) / (tplA0.w + g)));
        const rowLimits = new Set<number>([maxRows]);
        const calcCov = (rLim: number) => {
          const top = cleanCoord(rLim * tplA0.h + (rLim - 1) * g);
          const rem = cleanCoord(ctx.usableW - top - g);
          const rFit = rem >= minOtherH - SHEET_BOUND_EPS ? Math.floor((rem + g + SHEET_BOUND_EPS) / (minOtherH + g)) : 0;
          return { rFit, cov: rFit > 0 ? cleanCoord(top + g + rFit * minOtherH + (rFit - 1) * g) : top };
        };
        const baseCov = calcCov(maxRows);
        for (let drop = 1, prevR = baseCov.rFit; drop <= 2 && maxRows - drop >= 2; drop++) {
          const c = calcCov(maxRows - drop);
          if (c.rFit > prevR && c.cov > baseCov.cov + 15) rowLimits.add(maxRows - drop);
          prevR = c.rFit;
        }
        const fullAvail = Math.floor(anchorGroup.parts.length / maxCols);
        if (fullAvail >= 1 && fullAvail < maxRows) rowLimits.add(fullAvail);

        const rawMap = new Map<string, RawNestPart>(rectParts.map((p) => [p.uid, p]));
        const anchorSrcIds = new Set(anchorGroup.parts.map((p) => p.sourceItemId));
        for (const rowLimit of rowLimits) {
          const buildAnchor = (allowCrossTail: boolean) => {
            const b = createSingleSheetBuilder(ctx);
            const unused = new Map<string, RawNestPart[]>(geomGroups.map((gr) => [gr.templateKey, [...gr.parts]]));
            const aPool = unused.get(anchorGroup.templateKey) ?? [];
            const colsToPlace = Math.min(maxCols, Math.floor(aPool.length / rowLimit));
            if (colsToPlace <= 0) return null;
            let aUsed = 0;
            let anchorEndX = ctx.margin;
            let anchorTopY = ctx.margin;
            for (let c = 0; c < colsToPlace; c++) {
              const colX = getNextBlockX(b, ctx, true);
              if (colX + tplA0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
              let curY = ctx.margin;
              let colTopY = ctx.margin;
              const ids = new Set<string>();
              for (let r = 0; r < rowLimit && aUsed < aPool.length; r++) {
                addPartToBuilder(b, ctx, aPool[aUsed], tplA0, colX, curY);
                ids.add(aPool[aUsed++].sourceItemId);
                colTopY = cleanCoord(curY + tplA0.h);
                curY = cleanCoord(colTopY + g);
              }
              commitBlock(b, { x: colX, width: tplA0.w, topWidth: tplA0.w, topY: colTopY, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: ids });
              anchorEndX = cleanCoord(colX + tplA0.w);
              anchorTopY = Math.max(anchorTopY, colTopY);
            }
            if (aUsed === 0) return null;
            unused.set(anchorGroup.templateKey, aPool.slice(aUsed));

            const roofSrcIds = new Set<string>();
            const roofStartY = cleanCoord(anchorTopY + g);
            let roofEndX = 0;
            if (ctx.sheetW - ctx.margin - roofStartY >= minOtherH - SHEET_BOUND_EPS && anchorEndX - ctx.margin > 10) {
              const rRes = fillGravityRoofStrip(b, ctx, ctx.margin, anchorEndX, roofStartY, geomGroups, unused, new Set([anchorGroup.templateKey]), roofSrcIds, 0.65, allowCrossTail);
              if (rRes.placedCount > 0) {
                roofEndX = rRes.roofEndX;
                for (const blk of b.blocks) blk.topY = Math.max(blk.topY, rRes.roofTopY);
              }
            }

            for (let rb = 0; rb < 2; rb++) {
              const availRightW = cleanCoord(ctx.sheetL - ctx.margin - getNextBlockX(b, ctx, true));
              if (availRightW <= 20) break;
              let bestR: { gr: RectPartGroup; orient: 0 | 90; cols: number; count: number; area: number; sameAnc: boolean; tallGap: boolean } | null = null;
              for (const gr of geomGroups) {
                const pool = unused.get(gr.templateKey) ?? [];
                if (pool.length === 0 || roofSrcIds.has(gr.sourceItemId)) continue;
                for (const orient of (allow90 ? ([0, 90] as const) : ([0] as const))) {
                  if (ctx.isCoilMode && orient === 90 && pool.length >= 2) continue;
                  const tpl = getRotatedTemplate(gr.sample, orient, ctx.tplCache);
                  if (tpl.w > availRightW + SHEET_BOUND_EPS || tpl.h > ctx.usableW + SHEET_BOUND_EPS) continue;
                  const cFit = Math.floor((availRightW + g + SHEET_BOUND_EPS) / (tpl.w + g));
                  const rFit = Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl.h + g));
                  if (cFit <= 0 || rFit <= 0 || (ctx.isCoilMode && orient === 0 && pool.length < rFit && pool.length > 1)) continue;
                  const maxP = ctx.isCoilMode && orient === 0 ? Math.min(pool.length, Math.floor(pool.length / rFit) * rFit) || (pool.length === 1 ? 1 : 0) : Math.min(pool.length, cFit * rFit);
                  if (maxP <= 0) continue;
                  const uCols = Math.ceil(maxP / rFit);
                  const lastBars = maxP - (uCols - 1) * rFit;
                  const tallGap = ctx.usableW - cleanCoord(lastBars * tpl.h + Math.max(0, lastBars - 1) * g) >= 500 && tpl.w >= 100 && maxP < pool.length;
                  const area = maxP * gr.sample.areaMm2;
                  const sameAnc = anchorSrcIds.has(gr.sourceItemId);
                  if (
                    !bestR ||
                    (tallGap !== bestR.tallGap && !tallGap) ||
                    (tallGap === bestR.tallGap && (area > bestR.area + 15000 || (Math.abs(area - bestR.area) <= 15000 && ((sameAnc && !bestR.sameAnc) || (sameAnc === bestR.sameAnc && gr.w0 > bestR.gr.w0)))))
                  ) {
                    bestR = { gr, orient, cols: uCols, count: maxP, area, sameAnc, tallGap };
                  }
                }
              }
              if (!bestR) break;
              const pool = unused.get(bestR.gr.templateKey) ?? [];
              const slice = pool.slice(0, bestR.count);
              const placed = bestR.orient === 90 ? placeRectPartsVerticalClean(b, ctx, slice, bestR.cols) : placeRectPartsHorizontalClean(b, ctx, slice, ctx.isCoilMode && slice.length > 1);
              if (placed <= 0) break;
              unused.set(bestR.gr.templateKey, pool.slice(placed));
            }
            const finalB = orderSuperBlocksMonotone(b, rawMap, ctx);
            const roofTailGap = roofEndX > 0 ? cleanCoord(anchorEndX - roofEndX) : ctx.sheetW - ctx.margin - roofStartY >= minOtherH ? cleanCoord(anchorEndX - ctx.margin) : 0;
            return finalB.placedUids.size > 0 ? { builder: finalB, roofTailGap } : null;
          };

          const pureRes = buildAnchor(false);
          if (pureRes) {
            out.push(pureRes.builder);
            if (totalRectArea > usableArea * 1.1 && pureRes.roofTailGap >= 250) {
              const mixRes = buildAnchor(true);
              if (mixRes) out.push(mixRes.builder);
            }
          }
        }
      }

      // 2.1b Neo đứng 90° CÓ TRỌNG LỰC (chỉ phủ trần trên các cột đầy tầng -> 0 mm overhang!)
      if (!ctx.isCoilMode && allow90) {
        const tplA90 = getRotatedTemplate(anchorGroup.sample, 90, ctx.tplCache);
        if (canFitAtAngle(tplA90, ctx.usableL, ctx.usableW)) {
          const tiers = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tplA90.h + g)));
          const fullCols = Math.floor(anchorGroup.parts.length / tiers);
          const aTopY = cleanCoord(tiers * tplA90.h + Math.max(0, tiers - 1) * g);
          if (fullCols > 0 && ctx.usableW - aTopY - g >= minOtherH - SHEET_BOUND_EPS) {
            const bV = createSingleSheetBuilder(ctx);
            const unused = new Map<string, RawNestPart[]>(geomGroups.map((gr) => [gr.templateKey, [...gr.parts]]));
            const aPool = unused.get(anchorGroup.templateKey) ?? [];
            const pv = placeRectPartsVerticalClean(bV, ctx, aPool, fullCols);
            if (pv > 0) {
              unused.set(anchorGroup.templateKey, aPool.slice(pv));
              const rRes = fillGravityRoofStrip(bV, ctx, ctx.margin, bV.curX, cleanCoord(aTopY + g), geomGroups, unused, new Set([anchorGroup.templateKey]), new Set<string>(), 0.5, true);
              if (rRes.placedCount > 0) for (const blk of bV.blocks) blk.topY = Math.max(blk.topY, rRes.roofTopY);
              const remA = unused.get(anchorGroup.templateKey) ?? [];
              if (remA.length > 0) placeRectPartsVerticalClean(bV, ctx, remA);
              if (bV.placedUids.size > 0) out.push(bV);
            }
          }
        }
      }
    }
  }

  // 2.2 Đáy Đứng + Trần Ngang Có Trọng Lực (Band Packing — Test 8a, 8b, 9, 11)
  if (allow90 && standParts.length > 0) {
    if (mustHorizParts.length > 0) {
      const bBand = createSingleSheetBuilder(ctx);
      for (const sg of groupRectPartsByGeom(standParts, ctx.tplCache).sort(compareRectGroupLargeFirst)) placeRectPartsVerticalClean(bBand, ctx, sg.parts);
      const flatTopY = bBand.blocks[0]?.topY ?? ctx.margin;
      let flatEndX = bBand.blocks[0] ? cleanCoord(bBand.blocks[0].x + bBand.blocks[0].width) : ctx.margin;
      for (let i = 1; i < bBand.blocks.length; i++) {
        if (Math.abs(bBand.blocks[i].topY - flatTopY) <= 0.5 && Math.abs(bBand.blocks[i].x - flatEndX - g) <= 0.5) flatEndX = cleanCoord(bBand.blocks[i].x + bBand.blocks[i].width);
        else break;
      }
      let topBandY = flatTopY > ctx.margin ? cleanCoord(flatTopY + g) : ctx.margin;
      for (const mg of groupRectPartsByGeom(mustHorizParts, ctx.tplCache).sort(compareRectGroupLargeFirst)) {
        let rem = mg.parts;
        if (flatTopY > ctx.margin && flatEndX - ctx.margin > 20) {
          const tpl0 = getRotatedTemplate(mg.sample, 0, ctx.tplCache);
          let rowLimEndX = Math.min(ctx.sheetL - ctx.margin, cleanCoord(flatEndX + (totalRectArea <= usableArea * 0.95 && rem.length <= 4 ? Math.min(150, tpl0.w * 0.15) : 0)));
          let idx = 0;
          while (idx < rem.length && topBandY + tpl0.h <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
            let curX = ctx.margin;
            let rPl = 0;
            let rEndX = ctx.margin;
            while (idx < rem.length && curX + tpl0.w <= rowLimEndX + SHEET_BOUND_EPS) {
              if ((rPl > 0 && curX + tpl0.w > flatEndX + SHEET_BOUND_EPS) || !canPlaceWithoutCollision(bBand.ws, tpl0, curX, topBandY, ctx.margin, ctx.gap, ctx.coEdge, true)) break;
              addPartToBuilder(bBand, ctx, rem[idx++], tpl0, curX, topBandY);
              rPl++;
              rEndX = cleanCoord(curX + tpl0.w);
              if (rEndX > bBand.curX) bBand.curX = rEndX;
              curX = cleanCoord(rEndX + g);
            }
            if (rPl === 0) break;
            rowLimEndX = rEndX;
            topBandY = cleanCoord(topBandY + tpl0.h + g);
          }
          rem = rem.slice(idx);
        }
        if (rem.length > 0) placeRectPartsHorizontalClean(bBand, ctx, rem, false);
      }
      if (bBand.placedUids.size > 0) out.push(bBand);
    }

    const clusters: Array<{ keys: string[]; parts: RawNestPart[]; maxW0: number; h0: number; totalArea: number }> = [];
    for (const gr of geomGroups) {
      const t90 = getRotatedTemplate(gr.sample, 90, ctx.tplCache);
      if (!canFitAtAngle(t90, ctx.usableL, ctx.usableW) || Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (t90.h + g)) !== 1 || ctx.usableW - t90.h - g < t90.w - SHEET_BOUND_EPS) continue;
      const ex = clusters.find((c) => Math.abs(c.h0 - gr.h0) <= 1 && Math.abs(c.maxW0 - gr.w0) <= 10);
      if (ex) {
        ex.keys.push(gr.templateKey);
        ex.parts.push(...gr.parts);
        ex.maxW0 = Math.max(ex.maxW0, gr.w0);
        ex.totalArea += gr.totalArea;
      } else clusters.push({ keys: [gr.templateKey], parts: [...gr.parts], maxW0: gr.w0, h0: gr.h0, totalArea: gr.totalArea });
    }
    const validCl = clusters.filter((c) => c.parts.length >= 4);
    if (validCl.length > 0) {
      const bHomo = createSingleSheetBuilder(ctx);
      const handled = new Set<string>();
      for (const cl of validCl.sort((a, cB) => cB.totalArea - a.totalArea)) {
        const topRows = Math.floor((ctx.usableW - cl.maxW0 + SHEET_BOUND_EPS) / (cl.h0 + g));
        const startX = getNextBlockX(bHomo, ctx, true);
        const maxVert = Math.floor((ctx.sheetL - ctx.margin - startX + g + SHEET_BOUND_EPS) / (cl.h0 + g));
        if (topRows <= 0 || maxVert <= 0) continue;
        const limK = Math.min(cl.parts.length, maxVert);
        const fullSpan = limK * cl.h0 + Math.max(0, limK - 1) * g;
        let bestK = -1;
        for (let k = 1; k <= limK; k++) {
          const bw = cleanCoord(k * cl.h0 + (k - 1) * g);
          if (k + Math.floor((bw + g + SHEET_BOUND_EPS) / (cl.maxW0 + g)) * topRows >= cl.parts.length && bw < fullSpan - 0.5) {
            bestK = k;
            break;
          }
        }
        if (bestK < 0) continue;
        const ord = [...cl.parts].sort((a, pB) => pB.normW - a.normW || a.templateKey.localeCompare(pB.templateKey));
        let colX = startX;
        let maxR = startX;
        let maxTop = ctx.margin;
        const ids = new Set<string>();
        for (const rp of ord.slice(0, bestK)) {
          const t90 = getRotatedTemplate(rp, 90, ctx.tplCache);
          addPartToBuilder(bHomo, ctx, rp, t90, colX, ctx.margin);
          ids.add(rp.sourceItemId);
          maxR = Math.max(maxR, cleanCoord(colX + t90.w));
          maxTop = Math.max(maxTop, cleanCoord(ctx.margin + t90.h));
          colX = cleanCoord(colX + t90.w + g);
        }
        const bandW = cleanCoord(maxR - startX);
        let ty = cleanCoord(maxTop + g);
        let finalTop = maxTop;
        let hIdx = 0;
        let rowLimW = bandW;
        const topP = ord.slice(bestK);
        while (hIdx < topP.length && ty + cl.h0 <= ctx.sheetW - ctx.margin + SHEET_BOUND_EPS) {
          let cx = startX;
          let rPl = 0;
          let rR = startX;
          while (hIdx < topP.length) {
            const t0 = getRotatedTemplate(topP[hIdx], 0, ctx.tplCache);
            if (cx + t0.w > startX + rowLimW + SHEET_BOUND_EPS || !canPlaceWithoutCollision(bHomo.ws, t0, cx, ty, ctx.margin, ctx.gap, ctx.coEdge, true)) break;
            addPartToBuilder(bHomo, ctx, topP[hIdx], t0, cx, ty);
            ids.add(topP[hIdx++].sourceItemId);
            rPl++;
            rR = cleanCoord(cx + t0.w);
            finalTop = Math.max(finalTop, cleanCoord(ty + t0.h));
            cx = cleanCoord(rR + g);
          }
          if (rPl === 0) break;
          rowLimW = cleanCoord(rR - startX);
          ty = cleanCoord(ty + cl.h0 + g);
        }
        commitBlock(bHomo, { x: startX, width: bandW, topY: finalTop, baseKind: 'vert', isRectBlock: true, baseSourceItemIds: ids });
        if (hIdx < topP.length) placeRectPartsVerticalClean(bHomo, ctx, topP.slice(hIdx));
        for (const k of cl.keys) handled.add(k);
      }
      if (handled.size > 0) {
        for (const gr of geomGroups) {
          if (handled.has(gr.templateKey)) continue;
          if (canFitAtAngle(getRotatedTemplate(gr.sample, 90, ctx.tplCache), ctx.usableL, ctx.usableW)) placeRectPartsVerticalClean(bHomo, ctx, gr.parts);
          else placeRectPartsHorizontalClean(bHomo, ctx, gr.parts, false);
        }
        if (bHomo.placedUids.size > 0) out.push(bHomo);
      }
    }
  }

  // 2.3 Hỗn hợp Cột Ngang Đầy + Cột Đứng Đơn Điệu (Test 1, 27 — cấm xé lô thuần 1 cỡ Test 8b)
  if (allow90 && standParts.length > 0 && !ctx.isCoilMode) {
    if (mustHorizParts.length > 0) {
      const bMix = createSingleSheetBuilder(ctx);
      const remM: RectPartGroup[] = [];
      for (const mg of groupRectPartsByGeom(mustHorizParts, ctx.tplCache).sort(compareRectGroupLargeFirst)) {
        const pl = placeRectPartsHorizontalClean(bMix, ctx, mg.parts, true);
        if (pl < mg.parts.length) remM.push({ ...mg, parts: mg.parts.slice(pl) });
      }
      materializeVerticalColumnsOnBuilder(bMix, ctx, packVertColumnsUnified(standParts, ctx, 'same-width'));
      for (const mg of remM) placeRectPartsHorizontalClean(bMix, ctx, mg.parts, false);
      if (bMix.placedUids.size > 0) out.push(bMix);
    }

    const standGroups = groupRectPartsByGeom(standParts, ctx.tplCache);
    if (mustHorizParts.length === 0 && !hasNonRect && standGroups.length >= 2) {
      const fullHChunks: Array<{ parts: RawNestPart[]; colHeight: number }> = [];
      const usedH = new Set<string>();
      for (const gg of standGroups) {
        const t0 = getRotatedTemplate(gg.sample, 0, ctx.tplCache);
        const t90 = getRotatedTemplate(gg.sample, 90, ctx.tplCache);
        if (!canFitAtAngle(t0, ctx.usableL, ctx.usableW)) continue;
        const perH = Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (t0.h + g));
        const perV = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (t90.h + g)));
        const hColH = perH > 0 ? cleanCoord(perH * t0.h + (perH - 1) * g) : 0;
        if (perH >= 2 && gg.parts.length >= perH && hColH >= ctx.usableW * 0.92 && (t0.w + g) / perH <= (t90.w + g) / perV + 0.05) {
          const take = gg.parts.slice(0, Math.floor(gg.parts.length / perH) * perH);
          for (const p of take) usedH.add(p.uid);
          fullHChunks.push({ parts: take, colHeight: hColH });
        }
      }
      if (fullHChunks.length > 0) {
        fullHChunks.sort((a, b) => b.colHeight - a.colHeight);
        const remS = standParts.filter((p) => !usedH.has(p.uid));
        const allowInterlock = ctx.effectiveMode === 'smart' && !ctx.coEdge;
        const remSW = packVertColumnsUnified(remS, ctx, 'same-width');
        const remMg = sortVerticalColumnsMonotone(mergePartialNarrowerVertColumns(remSW, ctx, allowInterlock));
        let bestPlaced = 0;
        for (const hPlan of remMg.length < remSW.length ? [remMg, remSW] : [remSW]) {
          const bH = createSingleSheetBuilder(ctx);
          for (const ch of fullHChunks) placeRectPartsHorizontalClean(bH, ctx, ch.parts, true);
          if (hPlan.length > 0) materializeVerticalColumnsOnBuilder(bH, ctx, hPlan);
          if (bH.placedUids.size > bestPlaced) bestPlaced = bH.placedUids.size;
          if (bH.placedUids.size > 0) out.push(bH);
        }
        if (ctx.effectiveMode === 'smart' && remS.length > 0 && (bestPlaced < rectParts.length || remS.length <= 160)) {
          const remNotch = remS.filter((p) => {
            const t90 = getRotatedTemplate(p, 90, ctx.tplCache);
            return t90.polyAreaMm2 < t90.w * t90.h - 200;
          });
          if (remNotch.length >= 2) {
            const bHN = createSingleSheetBuilder(ctx);
            for (const ch of fullHChunks) placeRectPartsHorizontalClean(bHN, ctx, ch.parts, true);
            const pN = placeNotchChainVertBlocks(bHN, ctx, remNotch);
            if (pN.size > 0) {
              appendVertNotchRoofCandidates(bHN, rectParts, ctx, out);
              const left = remS.filter((p) => !pN.has(p.uid));
              if (left.length > 0) materializeVerticalColumnsOnBuilder(bHN, ctx, packVertColumnsUnified(left, ctx, 'same-width'));
              if (bHN.placedUids.size > 0) out.push(bHN);
            }
          }
        }
      }
    }
  }

  // 2.4 Tấm cuối hỗn hợp Có Trọng Lực (Test 29)
  if (allow90 && mustHorizParts.length > 0 && standParts.length > 0 && !hasNonRect && rectParts.length >= 3 && totalRectArea <= usableArea * (ctx.isCoilMode ? 0.92 : 1.15)) {
    const mustGroups = groupRectPartsByGeom(mustHorizParts, ctx.tplCache).sort(compareRectGroupLargeFirst);
    const standGroups = groupRectPartsByGeom(standParts, ctx.tplCache).sort(compareRectGroupLargeFirst);
    const splitMustCols = () => {
      const cols: Array<{ tpl0: RotatedTemplateCache; baseParts: Array<{ raw: RawNestPart; y: number }>; colTopY: number }> = [];
      for (const mh of mustGroups) {
        const tpl0 = getRotatedTemplate(mh.sample, 0, ctx.tplCache);
        if (!canFitAtAngle(tpl0, ctx.usableL, ctx.usableW)) continue;
        const perCol = Math.max(1, Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g)));
        for (let idx = 0; idx < mh.parts.length; idx += perCol) {
          const baseParts: Array<{ raw: RawNestPart; y: number }> = [];
          let curY = ctx.margin;
          let colTopY = ctx.margin;
          for (const rp of mh.parts.slice(idx, idx + perCol)) {
            baseParts.push({ raw: rp, y: curY });
            colTopY = cleanCoord(curY + tpl0.h);
            curY = cleanCoord(colTopY + g);
          }
          cols.push({ tpl0, baseParts, colTopY });
        }
      }
      return cols;
    };
    const mustCols = splitMustCols();

    // 2.4A: Cột mustHoriz + lấp trần trọng lực [colX..colX+tpl0.w] + sắp [tallVert → horiz+roof → shortVert]
    const bScratch = createSingleSheetBuilder(ctx);
    const unused = new Map<string, RawNestPart[]>(standGroups.map((sg) => [sg.templateKey, [...sg.parts]]));
    const plannedH: PlannedHorizWithRoof[] = [];
    for (const mc of mustCols) {
      const colX = getNextBlockX(bScratch, ctx, true);
      if (colX + mc.tpl0.w > ctx.sheetL - ctx.margin + SHEET_BOUND_EPS) break;
      for (const bp of mc.baseParts) addPartToBuilder(bScratch, ctx, bp.raw, mc.tpl0, colX, bp.y);
      let finalTop = mc.colTopY;
      let roofRecs: RoofPlacedRecord[] = [];
      const rStartY = cleanCoord(mc.colTopY + g);
      if (ctx.sheetW - ctx.margin - rStartY >= 55) {
        const rRes = fillGravityRoofStrip(bScratch, ctx, colX, cleanCoord(colX + mc.tpl0.w), rStartY, standGroups, unused, new Set<string>(), new Set<string>(), 0.4, true);
        if (rRes.placedCount > 0) {
          finalTop = Math.max(finalTop, rRes.roofTopY);
          roofRecs = rRes.records;
        }
      }
      commitBlock(bScratch, { x: colX, width: mc.tpl0.w, topY: finalTop, baseKind: 'horiz', isRectBlock: true, baseSourceItemIds: new Set(mc.baseParts.map((bp) => bp.raw.sourceItemId)) });
      plannedH.push({ tpl0: mc.tpl0, baseParts: mc.baseParts, roofRecords: roofRecs, finalColTopY: finalTop });
    }
    if (plannedH.length > 0) {
      const remS = standGroups.flatMap((sg) => unused.get(sg.templateKey) ?? []);
      const vCols = sortVerticalColumnsMonotone(mergePartialNarrowerVertColumns(packVertColumnsUnified(remS, ctx, 'same-width'), ctx, ctx.effectiveMode === 'smart' && !ctx.coEdge));
      const ordH = [...plannedH].sort((a, bC) => bC.finalColTopY - a.finalColTopY);
      const bSky = createSingleSheetBuilder(ctx);
      materializeVerticalColumnsOnBuilder(bSky, ctx, vCols.filter((c) => c.height >= ordH[0].finalColTopY - 5));
      placePlannedHorizColsWithRoof(bSky, ctx, ordH);
      materializeVerticalColumnsOnBuilder(bSky, ctx, vCols.filter((c) => c.height < ordH[0].finalColTopY - 5));
      if (bSky.placedUids.size > 0) out.push(bSky);
    }

    // 2.4B: Cột đứng cân bằng bên Trái + mustHoriz rút cột ngắn đặt ngang lên trần phẳng (0 overhang)
    const buildBal = (fullHCols: RawNestPart[][], standIn: RawNestPart[]) => {
      const balV = packVertColumnsUnified(standIn, ctx, 'balanced');
      const stolen = new Set<number>();
      const pCols: PlannedHorizWithRoof[] = [];
      let sIdx = balV.length - 1;
      for (const mc of mustCols) {
        const roofRecs: RoofPlacedRecord[] = [];
        let roofY = cleanCoord(mc.colTopY + g);
        let fTop = mc.colTopY;
        let rowMaxW = mc.tpl0.w;
        while (sIdx >= 0) {
          const leftH = sIdx > 0 ? balV[sIdx - 1].height : ctx.sheetW - ctx.margin;
          const rTpls = balV[sIdx].items.map((it) => ({ raw: it.raw, tpl0: getRotatedTemplate(it.raw, 0, ctx.tplCache) }));
          const rW = cleanCoord(rTpls.reduce((s, r) => s + r.tpl0.w, 0) + Math.max(0, rTpls.length - 1) * g);
          const rH = Math.max(...rTpls.map((r) => r.tpl0.h));
          if (rW > rowMaxW + SHEET_BOUND_EPS || roofY + rH > Math.min(ctx.sheetW - ctx.margin, leftH + 4) + SHEET_BOUND_EPS) break;
          let dx = 0;
          for (const rt of rTpls) {
            roofRecs.push({ raw: rt.raw, tpl0: rt.tpl0, dxFromStart: dx, y: roofY });
            dx = cleanCoord(dx + rt.tpl0.w + g);
          }
          rowMaxW = rW;
          fTop = cleanCoord(roofY + rH);
          roofY = cleanCoord(fTop + g);
          stolen.add(sIdx--);
        }
        pCols.push({ tpl0: mc.tpl0, baseParts: mc.baseParts, roofRecords: roofRecs, finalColTopY: fTop });
      }
      if (pCols.length === 0) return null;
      const bBal = createSingleSheetBuilder(ctx);
      for (const fh of fullHCols) placeRectPartsHorizontalClean(bBal, ctx, fh, true);
      materializeVerticalColumnsOnBuilder(bBal, ctx, balV.filter((_, ci) => !stolen.has(ci)));
      placePlannedHorizColsWithRoof(bBal, ctx, [...pCols].sort((a, bC) => bC.finalColTopY - a.finalColTopY));
      return bBal.placedUids.size > 0 ? bBal : null;
    };

    const bBal1 = buildBal([], standParts);
    if (bBal1) out.push(bBal1);
    const fullHCols: RawNestPart[][] = [];
    const remSFull: RawNestPart[] = [];
    for (const sg of standGroups) {
      const tpl0 = getRotatedTemplate(sg.sample, 0, ctx.tplCache);
      const perCol = Math.floor((ctx.usableW + g + SHEET_BOUND_EPS) / (tpl0.h + g));
      const nCols = perCol > 0 ? Math.floor(sg.parts.length / perCol) : 0;
      if (nCols >= 1 && ctx.usableW - cleanCoord(perCol * tpl0.h + (perCol - 1) * g) <= 40 && tpl0.w < ctx.usableW) {
        for (let c = 0; c < nCols; c++) fullHCols.push(sg.parts.slice(c * perCol, (c + 1) * perCol));
        if (nCols * perCol < sg.parts.length) remSFull.push(...sg.parts.slice(nCols * perCol));
      } else remSFull.push(...sg.parts);
    }
    if (fullHCols.length > 0) {
      const bBal2 = buildBal(fullHCols, remSFull);
      if (bBal2) out.push(bBal2);
    }
  }
  return out;
}

// ============================================================================
// ĐIỀU PHỐI 2 LÕI + PHÔI PHI CHỮ NHẬT (DÙNG CHUNG TẤM RỜI & TÔN CUỘN)
// ============================================================================

function buildSheetCandidates(remaining: RawNestPart[], ctx: SingleSheetBuildCtx): SingleSheetBuilder[] {
  const rectParts = remaining.filter((p) => p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked);
  const arcParts = remaining.filter((p) => p.part.nestingKind === 'circular-arc');
  const accessoryParts = remaining.filter((p) => p.part.nestingKind === 'accessory-rect');
  const otherParts = remaining.filter((p) => !(p.part.nestingKind === 'rect-bar' && !p.part.coEdgeBlocked) && p.part.nestingKind !== 'circular-arc' && p.part.nestingKind !== 'accessory-rect');
  const hasNonRect = arcParts.length > 0 || otherParts.length > 0 || accessoryParts.length > 0;
  if (rectParts.length === 0) {
    const b = createSingleSheetBuilder(ctx);
    placeNonRectPartsOnSheet(b, ctx, arcParts, otherParts, accessoryParts);
    return b.placedUids.size > 0 ? [b] : [];
  }

  const rectCands = [
    ...buildStrip1DHorizCandidates(rectParts, ctx, hasNonRect),
    ...buildStrip1DVertCandidates(rectParts, ctx, hasNonRect),
    ...buildMixed2DGravityCandidates(rectParts, ctx, hasNonRect),
  ].filter((c) => c.placedUids.size > 0);

  if (hasNonRect) {
    const seen = new Set<string>();
    const unique: SingleSheetBuilder[] = [];
    for (const c of rectCands) {
      let hCnt = 0;
      let vCnt = 0;
      let flipCnt = 0;
      let maxY = 0;
      for (const pl of c.ws.placements) {
        if (Math.abs(pl.rotationDeg % 180) < 1e-3) hCnt++;
        else vCnt++;
        if (Math.abs(pl.rotationDeg - 180) < 1e-3 || Math.abs(pl.rotationDeg - 270) < 1e-3) flipCnt++;
        if (pl.y + pl.placedHeight > maxY) maxY = pl.y + pl.placedHeight;
      }
      const sig = `${c.placedUids.size}|${Math.round(c.curX)}|${Math.round(maxY)}|${hCnt}|${vCnt}|${flipCnt}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        unique.push(c);
      }
    }
    const trimmed = unique.sort((a, b) => b.ws.usedAreaMm2 - a.ws.usedAreaMm2 || a.curX - b.curX).slice(0, 5);
    for (const c of trimmed) placeNonRectPartsOnSheet(c, ctx, arcParts, otherParts, accessoryParts);
    return trimmed;
  }

  let rawByUid: Map<string, RawNestPart> | null = null;
  for (let i = 0; i < rectCands.length; i++) {
    const blks = rectCands[i].blocks;
    if (blks.length < 2) continue;
    let hasRise = false;
    for (let k = 1, minPrev = blks[0].topY; k < blks.length; k++) {
      if (blks[k].topY > minPrev + 30) {
        hasRise = true;
        break;
      }
      if (blks[k].topY < minPrev) minPrev = blks[k].topY;
    }
    if (!hasRise) continue;
    if (!rawByUid) rawByUid = new Map<string, RawNestPart>(remaining.map((rp) => [rp.uid, rp]));
    rectCands[i] = orderSuperBlocksMonotone(rectCands[i], rawByUid, ctx);
  }
  return rectCands;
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

// ============================================================================
// 1 BỘ ĐO HÌNH HỌC & 1 HÀM CHẤM ĐIỂM TRUNG THỰC BẮC CẦU DUY NHẤT
// (Dùng chung 100% cho Tôn tấm rời & Tôn cuộn)
// ============================================================================

/** Ngưỡng chiều cao khe rỗng dọc tối thiểu (mm) mới tính hang ngầm (chống báo oan bậc chênh băng <= 25 mm của Lõi 1A) */
const UNDER_ROOF_VOID_MIN_GAP_MM = 40;

interface SheetGeometryMetrics {
  concavityAreaMm2: number;
  concavityRatio: number;
  colRiseViolationMm: number;
  rowOverhangViolationMm: number;
  trappedPitCount: number;
  underRoofVoidAreaMm2: number;
  severeOverhang: boolean;
}

interface UnifiedSheetScore extends SheetGeometryMetrics {
  coilTailVertSplitPenalty: number;
  vertOnHorizPenalty: number;
  fitsAllRemaining: boolean;
  effectiveUtil: number;
  usedAreaMm2: number;
  xEndMm: number;
  floorPenalty: number;
  avgCenterYRatio: number;
  remnantCount: number;
  stepPocketCount: number;
  bestRemnantShortSideMm: number;
  remnantSquareQuality: number;
  anchorAreaPlacedMm2: number;
}

/** Đếm lỗi mục bị xé từ lưng mục khác rơi tụt xuống đáy Y = 0 ở phía phải (`droppedRight`) */
function countDroppedRightPenalty(placements: NestedPartPlacement[]): number {
  const rectPls = placements.filter((p) => p.coEdgeEligible);
  let penalty = 0;
  for (const [itemId, list] of groupByKey(rectPls, (p) => p.sourceItemId).entries()) {
    let minElevX = Infinity;
    for (const p of list) {
      if (p.y <= 0.5) continue;
      const othersBelow = rectPls.filter(
        (o) => o.sourceItemId !== itemId && o.y + o.placedHeight <= p.y + 0.5 && Math.min(p.x + p.placedWidth, o.x + o.placedWidth) - Math.max(p.x, o.x) > 1,
      );
      if (othersBelow.length === 0) continue;
      const pVert = Math.abs((p.rotationDeg % 180) - 90) < 1e-3;
      if (pVert && othersBelow.every((o) => Math.abs((o.rotationDeg % 180) - 90) < 1e-3 && p.placedWidth <= o.placedWidth + 0.5 && p.x >= o.x - 0.5 && p.x + p.placedWidth <= o.x + o.placedWidth + 0.5)) continue;
      const onBack =
        othersBelow.some((o) => Math.min(p.x + p.placedWidth, o.x + o.placedWidth) - Math.max(p.x, o.x) > p.placedWidth * 0.15) ||
        !list.some((s) => s !== p && s.y + s.placedHeight <= p.y + 0.5 && Math.min(p.x + p.placedWidth, s.x + s.placedWidth) - Math.max(p.x, s.x) >= p.placedWidth * 0.5);
      if (onBack && p.x < minElevX) minElevX = p.x;
    }
    if (minElevX < Infinity && list.some((p) => p.y <= 0.5 && p.x > minElevX + 1)) penalty += 1000;
  }
  return penalty;
}

/**
 * Quét 1 lượt lưới tọa độ đo trung thực hố kẹp (`trappedPit`), độ lõm, đơn điệu và hang ngầm dưới trần:
 * CHỈ tính hang ngầm cho thanh chữ nhật (`coEdgeEligible`, bỏ qua Vành tròn / Tai Treo) với khe dọc thật `>= 40 mm`.
 */
function measureSheetGeometryMetrics(ws: WorkingSheet, effGap: number, fitsAllRemaining: boolean, sheetW: number): SheetGeometryMetrics {
  const occupied = ws.occupied;
  if (occupied.length === 0) {
    return { concavityAreaMm2: 0, concavityRatio: 0, colRiseViolationMm: 0, rowOverhangViolationMm: 0, trappedPitCount: 0, underRoofVoidAreaMm2: 0, severeOverhang: false };
  }

  let xEnd = 0;
  let yEnd = 0;
  const rawXs: number[] = [0];
  const rawYs: number[] = [0];
  const sortedOcc = occupied
    .map((o, idx) => {
      const b = o.outerBBox;
      if (b.maxX > xEnd) xEnd = b.maxX;
      if (b.maxY > yEnd) yEnd = b.maxY;
      rawXs.push(b.minX, b.maxX);
      rawYs.push(b.minY, b.maxY);
      return { b, pl: ws.placements[idx] };
    })
    .sort((a, b) => a.b.minX - b.b.minX);
  rawXs.push(xEnd);
  rawYs.push(yEnd);

  const dedup = (vals: number[]) => {
    vals.sort((a, b) => a - b);
    const res: number[] = [];
    for (const v of vals) if (res.length === 0 || v - res[res.length - 1] > 0.25) res.push(v);
    return res;
  };
  const xCoords = dedup(rawXs);
  const yCoords = dedup(rawYs);
  const minStripW = Math.max(5, effGap + 1);

  const colStrips: Array<{ w: number; skyY: number; coveredY: number; partCount: number }> = [];
  let underRoofVoidAreaMm2 = 0;
  const unsupportedByUid = new Map<string, { w: number; barW: number }>();

  for (let i = 0; i < xCoords.length - 1; i++) {
    const w = xCoords[i + 1] - xCoords[i];
    if (w <= 0.5) continue;
    const cx = (xCoords[i] + xCoords[i + 1]) * 0.5;
    let skyY = 0;
    let coveredY = 0;
    let partCount = 0;
    const rectSegs: Array<{ uid: string; barW: number; minY: number; maxY: number }> = [];
    for (const { b, pl } of sortedOcc) {
      if (b.minX > cx + 0.05) break;
      if (cx > b.maxX + 0.05) continue;
      if (b.maxY > skyY) skyY = b.maxY;
      coveredY += b.maxY - b.minY;
      partCount++;
      if (w > minStripW && pl && pl.coEdgeEligible) rectSegs.push({ uid: pl.uid, barW: pl.placedWidth, minY: pl.y, maxY: cleanCoord(pl.y + pl.placedHeight) });
    }
    colStrips.push({ w, skyY, coveredY, partCount });
    if (rectSegs.length > 0) {
      rectSegs.sort((a, b) => a.minY - b.minY);
      let curTopY = 0;
      for (const seg of rectSegs) {
        const airGap = seg.minY - curTopY;
        if (airGap >= UNDER_ROOF_VOID_MIN_GAP_MM) {
          underRoofVoidAreaMm2 += (airGap - effGap) * w;
          const prev = unsupportedByUid.get(seg.uid);
          if (prev) prev.w += w;
          else unsupportedByUid.set(seg.uid, { w, barW: seg.barW });
        }
        if (seg.maxY > curTopY) curTopY = seg.maxY;
      }
    }
  }

  const monoSky = new Array<number>(colStrips.length).fill(0);
  for (let i = colStrips.length - 1, runMax = 0; i >= 0; i--) {
    if (colStrips[i].skyY > runMax) runMax = colStrips[i].skyY;
    monoSky[i] = runMax;
  }

  let colRiseViolationMm = 0;
  let concavityAreaMm2 = 0;
  const skyRuns: Array<{ w: number; skyY: number }> = [];
  for (let i = 0, minPrevSkyY = Infinity; i < colStrips.length; i++) {
    const st = colStrips[i];
    if (st.w > 5) {
      if (st.skyY > minPrevSkyY + 5) colRiseViolationMm += st.skyY - minPrevSkyY;
      if (st.skyY < minPrevSkyY) minPrevSkyY = st.skyY;
    }
    if (st.w <= minStripW) continue;
    concavityAreaMm2 += Math.max(0, monoSky[i] - st.coveredY - Math.max(0, st.partCount) * (effGap + 0.5)) * st.w;
    const prev = skyRuns[skyRuns.length - 1];
    if (prev && Math.abs(prev.skyY - st.skyY) <= 2) prev.w += st.w;
    else skyRuns.push({ w: st.w, skyY: st.skyY });
  }

  let trappedPitCount = 0;
  for (let i = 1; i < skyRuns.length - 1; i++) {
    if (skyRuns[i].w < 40) continue;
    let lMax = 0;
    let rMax = 0;
    for (let l = 0; l < i; l++) if (skyRuns[l].skyY > lMax) lMax = skyRuns[l].skyY;
    for (let r = i + 1; r < skyRuns.length; r++) if (skyRuns[r].skyY > rMax) rMax = skyRuns[r].skyY;
    if (lMax > skyRuns[i].skyY + 100 && rMax > skyRuns[i].skyY + 100) trappedPitCount++;
  }

  let rowOverhangViolationMm = 0;
  for (let j = 0, minPrevRightX = Infinity; j < yCoords.length - 1; j++) {
    if (yCoords[j + 1] - yCoords[j] <= 5) continue;
    const cy = (yCoords[j] + yCoords[j + 1]) * 0.5;
    let rightX = 0;
    for (const o of occupied) if (cy >= o.outerBBox.minY - 0.05 && cy <= o.outerBBox.maxY + 0.05 && o.outerBBox.maxX > rightX) rightX = o.outerBBox.maxX;
    if (rightX > minPrevRightX + 5) rowOverhangViolationMm += rightX - minPrevRightX;
    if (rightX < minPrevRightX) minPrevRightX = rightX;
  }

  let maxOverhangMm = 0;
  let minSupportRatio = 1;
  for (const rec of unsupportedByUid.values()) {
    if (rec.w > maxOverhangMm) maxOverhangMm = rec.w;
    const sup = Math.max(0, 1 - rec.w / Math.max(1, rec.barW));
    if (sup < minSupportRatio) minSupportRatio = sup;
  }
  const severeOverhang = !fitsAllRemaining
    ? maxOverhangMm > 5.0 || underRoofVoidAreaMm2 > 1500
    : maxOverhangMm > 150.0 || minSupportRatio < 0.85 || underRoofVoidAreaMm2 > 0.1 * Math.max(1, xEnd * sheetW);

  return {
    concavityAreaMm2: cleanCoord(concavityAreaMm2),
    concavityRatio: concavityAreaMm2 / Math.max(1, xEnd * yEnd),
    colRiseViolationMm: cleanCoord(colRiseViolationMm),
    rowOverhangViolationMm: cleanCoord(rowOverhangViolationMm),
    trappedPitCount,
    underRoofVoidAreaMm2: cleanCoord(underRoofVoidAreaMm2),
    severeOverhang,
  };
}

function evaluateSheetCandidate(b: SingleSheetBuilder, remaining: RawNestPart[], ctx: SingleSheetBuildCtx, remainingGeomCount: Map<string, number>, anchorCtx: LargeAnchorContext): UnifiedSheetScore {
  const ws = b.ws;
  const sheetArea = Math.max(1, ctx.sheetL * ctx.sheetW);
  const fitsAllRemaining = b.placedUids.size >= remaining.length;
  if (ws.occupied.length === 0) {
    return {
      coilTailVertSplitPenalty: 99999, vertOnHorizPenalty: 99999, severeOverhang: true, fitsAllRemaining: false,
      effectiveUtil: 0, usedAreaMm2: 0, xEndMm: ctx.sheetL, floorPenalty: 99999, avgCenterYRatio: 1,
      concavityAreaMm2: sheetArea, concavityRatio: 1, colRiseViolationMm: ctx.sheetW, rowOverhangViolationMm: ctx.sheetL,
      trappedPitCount: 99, underRoofVoidAreaMm2: sheetArea, remnantCount: 99, stepPocketCount: 99,
      bestRemnantShortSideMm: 0, remnantSquareQuality: 0, anchorAreaPlacedMm2: 0,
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
  const xEndMm = cleanCoord(Math.max(1, maxRight));
  const rectPls = ws.placements.filter((p) => p.coEdgeEligible);
  const horizRects = rectPls.filter((p) => Math.abs(p.rotationDeg % 180) < 1e-3);
  let vertOnHorizPenalty = 0;
  for (const vp of rectPls) {
    if (vp.y > 0.5 && Math.abs((vp.rotationDeg % 180) - 90) < 1e-3 && horizRects.some((hp) => hp.y + hp.placedHeight <= vp.y + 0.5 && Math.min(vp.x + vp.placedWidth, hp.x + hp.placedWidth) - Math.max(vp.x, hp.x) > 1)) {
      vertOnHorizPenalty += 1000;
    }
  }

  let coilTailVertSplitPenalty = 0;
  if (ctx.isCoilMode) {
    const rectSpecs = ws.placementSpecs.filter((_, idx) => ws.placements[idx]?.coEdgeEligible);
    const horizFloor = rectSpecs.filter((sp) => Math.abs(sp.tpl.angleDeg % 180) < 1e-3 && sp.y <= 0.5);
    if (horizFloor.length > 0) {
      const minHorizRight = Math.min(...horizFloor.map((sp) => sp.x + sp.tpl.w));
      const placedCnt = new Map<string, number>();
      const vertTailCnt = new Map<string, number>();
      for (const sp of rectSpecs) {
        const t0 = getRotatedTemplate(sp.raw, 0, ctx.tplCache);
        const gk = makeRectGeomKey(t0.w, t0.h, t0.polyAreaMm2 < t0.w * t0.h - 200);
        placedCnt.set(gk, (placedCnt.get(gk) ?? 0) + 1);
        if (Math.abs((sp.tpl.angleDeg % 180) - 90) < 1e-3 && sp.x >= minHorizRight - 1) vertTailCnt.set(gk, (vertTailCnt.get(gk) ?? 0) + 1);
      }
      for (const [gk, vt] of vertTailCnt.entries()) {
        const tot = vt + Math.max(0, (remainingGeomCount.get(gk) ?? vt) - (placedCnt.get(gk) ?? vt));
        if (tot >= 2) coilTailVertSplitPenalty += 10000 * tot;
      }
    }
  }

  let anchorAreaPlacedMm2 = 0;
  if (anchorCtx.anchorUids.size > 0) for (const sp of ws.placementSpecs) if (anchorCtx.anchorUids.has(sp.raw.uid)) anchorAreaPlacedMm2 += sp.raw.areaMm2;

  return {
    ...measureSheetGeometryMetrics(ws, ctx.rectGap, fitsAllRemaining, ctx.sheetW),
    coilTailVertSplitPenalty, vertOnHorizPenalty, fitsAllRemaining,
    effectiveUtil: Math.min(1.05, ws.usedAreaMm2 / Math.max(1, ctx.isCoilMode ? xEndMm * ctx.sheetW : sheetArea)),
    usedAreaMm2: ws.usedAreaMm2, xEndMm,
    floorPenalty: (minYAll > 0.5 ? 500 : 0) + vertOnHorizPenalty + countDroppedRightPenalty(ws.placements),
    avgCenterYRatio: sumCy / ws.occupied.length / Math.max(1, ctx.sheetW),
    remnantCount: -1, stepPocketCount: -1, bestRemnantShortSideMm: -1, remnantSquareQuality: -1,
    anchorAreaPlacedMm2,
  };
}

function hydrateRemnantMetrics(b: SingleSheetBuilder, score: UnifiedSheetScore, ctx: SingleSheetBuildCtx, minShortMm: number, minLongMm: number): void {
  if (score.remnantCount >= 0) return;
  const active = computeSheetRemnantPlan({ sheetLength: ctx.sheetL, sheetWidth: ctx.sheetW, placements: b.ws.placements, enabled: true, coEdge: ctx.coEdge, gap: ctx.gap, minShortMm, minLongMm }).remnants
    .filter((r) => !ctx.isCoilMode || r.kind !== 'right-main');
  score.remnantCount = active.length;
  score.stepPocketCount = active.filter((r) => r.kind === 'step-pocket').length;
  score.bestRemnantShortSideMm = active.reduce((mx, r) => Math.max(mx, Math.min(r.width, r.height)), 0);
  score.remnantSquareQuality = active.reduce((s, r) => s + r.areaMm2 * Math.min(r.width, r.height), 0);
}

interface ScoredCandidateEntry {
  cand: SingleSheetBuilder;
  score: UnifiedSheetScore;
  pitRank: number;
  utilTierRank: number;
  anchorRank: number;
  fragRank: number;
}

/** **1 Hàm So Sánh Trung Thực Duy Nhất — 100% Bắc Cầu (Lượng tử hóa số nguyên, không dùng `Math.abs(a - b) > eps`)** */
function compareUnifiedSheetScores(a: ScoredCandidateEntry, b: ScoredCandidateEntry, isCoilMode: boolean): number {
  const sa = a.score;
  const sb = b.score;
  const cmp =
    (sa.coilTailVertSplitPenalty - sb.coilTailVertSplitPenalty) ||
    (sa.vertOnHorizPenalty - sb.vertOnHorizPenalty) ||
    ((sa.severeOverhang ? 1 : 0) - (sb.severeOverhang ? 1 : 0)) ||
    ((sa.fitsAllRemaining ? 0 : 1) - (sb.fitsAllRemaining ? 0 : 1));
  if (cmp !== 0) return cmp;

  if (sa.fitsAllRemaining) {
    const xStep = isCoilMode ? 15 : 10;
    return (
      (sa.floorPenalty - sb.floorPenalty) ||
      (a.fragRank - b.fragRank) ||
      (sa.trappedPitCount - sb.trappedPitCount) ||
      (Math.round(sa.xEndMm / xStep) - Math.round(sb.xEndMm / xStep)) ||
      (sa.stepPocketCount >= 0 && sb.stepPocketCount >= 0 ? sa.stepPocketCount - sb.stepPocketCount : 0) ||
      (sa.remnantCount >= 0 && sb.remnantCount >= 0 ? sa.remnantCount - sb.remnantCount : 0) ||
      (Math.floor((sa.concavityAreaMm2 + sa.underRoofVoidAreaMm2) / 500) - Math.floor((sb.concavityAreaMm2 + sb.underRoofVoidAreaMm2) / 500)) ||
      (Math.round(sa.xEndMm / 0.5) - Math.round(sb.xEndMm / 0.5)) ||
      (Math.round(sa.avgCenterYRatio * 1000) - Math.round(sb.avgCenterYRatio * 1000)) ||
      (Math.round(Math.max(0, sb.bestRemnantShortSideMm)) - Math.round(Math.max(0, sa.bestRemnantShortSideMm))) ||
      (Math.floor(Math.max(0, sb.remnantSquareQuality) / 1000) - Math.floor(Math.max(0, sa.remnantSquareQuality) / 1000))
    );
  }
  return (
    (a.pitRank - b.pitRank) ||
    (a.utilTierRank - b.utilTierRank) ||
    (a.anchorRank - b.anchorRank) ||
    (Math.floor(sb.effectiveUtil / 0.005) - Math.floor(sa.effectiveUtil / 0.005)) ||
    (Math.floor(sb.usedAreaMm2 / 100) - Math.floor(sa.usedAreaMm2 / 100)) ||
    (sa.trappedPitCount - sb.trappedPitCount) ||
    (Math.floor(sa.underRoofVoidAreaMm2 / 500) - Math.floor(sb.underRoofVoidAreaMm2 / 500)) ||
    (Math.floor(sa.concavityAreaMm2 / 500) - Math.floor(sb.concavityAreaMm2 / 500)) ||
    (sa.floorPenalty - sb.floorPenalty) ||
    (Math.round(sa.xEndMm / 0.5) - Math.round(sb.xEndMm / 0.5)) ||
    (Math.round(sa.avgCenterYRatio * 1000) - Math.round(sb.avgCenterYRatio * 1000))
  );
}

/** **Điểm vào duy nhất xếp tối ưu 1 tấm tôn (dùng chung Tôn tấm rời & Tôn cuộn)** */
function packBestSheet(remaining: RawNestPart[], ctx: SingleSheetBuildCtx, minShortMm: number, minLongMm: number): SingleSheetBuilder {
  const rawCandidates = buildSheetCandidates(remaining, ctx).filter((c) => c.placedUids.size > 0);
  if (rawCandidates.length === 0) return buildSinglePartFallback(remaining, ctx);

  const remGeomCnt = new Map<string, number>();
  if (ctx.isCoilMode) {
    for (const rp of remaining) {
      if (rp.part.nestingKind !== 'rect-bar' || rp.part.coEdgeBlocked) continue;
      const t0 = getRotatedTemplate(rp, 0, ctx.tplCache);
      const gk = makeRectGeomKey(t0.w, t0.h, t0.polyAreaMm2 < t0.w * t0.h - 200);
      remGeomCnt.set(gk, (remGeomCnt.get(gk) ?? 0) + 1);
    }
  }

  const anchorCtx = extractLargeAnchorContext(remaining, ctx);
  const sheetArea = ctx.sheetL * ctx.sheetW;
  const scored: ScoredCandidateEntry[] = rawCandidates.map((cand) => ({
    cand,
    score: evaluateSheetCandidate(cand, remaining, ctx, remGeomCnt, anchorCtx),
    pitRank: 0,
    utilTierRank: 0,
    anchorRank: 0,
    fragRank: 0,
  }));

  const safe = scored.filter((e) => e.score.coilTailVertSplitPenalty === 0 && e.score.vertOnHorizPenalty === 0 && !e.score.severeOverhang);
  const finalGroup = safe.filter((e) => e.score.fitsAllRemaining);

  if (finalGroup.length > 0) {
    const minFloor = Math.min(...finalGroup.map((e) => e.score.floorPenalty));
    const cleanFinal = finalGroup.filter((e) => e.score.floorPenalty === minFloor);
    if (cleanFinal.length > 1) {
      const minX = Math.min(...cleanFinal.map((e) => e.score.xEndMm));
      for (const e of cleanFinal) hydrateRemnantMetrics(e.cand, e.score, ctx, minShortMm, minLongMm);
      const maxRems = ctx.isCoilMode ? 1 : 2;
      const isClean = (s: UnifiedSheetScore) =>
        (s.remnantCount < 0 || s.remnantCount <= maxRems) && s.stepPocketCount <= 0 && s.trappedPitCount === 0 && !s.severeOverhang && s.concavityRatio <= 0.05 && s.colRiseViolationMm <= 5 && s.rowOverhangViolationMm <= 5;
      const isFrag = (s: UnifiedSheetScore) =>
        s.remnantCount > maxRems || s.stepPocketCount > 0 || s.trappedPitCount > 0 || s.severeOverhang || s.concavityRatio > 0.12 || s.colRiseViolationMm > 30 || s.rowOverhangViolationMm > 30;
      const hasZeroPit = cleanFinal.some((e) => e.score.trappedPitCount === 0);
      const hasCleanTwo = cleanFinal.some((e) => isClean(e.score));
      const xLim = minX * (ctx.isCoilMode ? 1.12 : 1.08) + (ctx.isCoilMode ? 20 : 15);
      const hasCleanInRange = cleanFinal.some((e) => e.score.xEndMm <= xLim && isClean(e.score));
      for (const e of cleanFinal) {
        if (hasZeroPit && e.score.trappedPitCount > 0) e.fragRank = 2;
        else if ((ctx.isCoilMode ? hasCleanInRange : hasCleanTwo) && (e.score.remnantCount > maxRems || e.score.stepPocketCount > 0)) e.fragRank = 2;
        else if (hasCleanInRange && isFrag(e.score)) e.fragRank = 1;
      }
    }
  } else if (safe.length > 0) {
    const zeroPit = safe.filter((e) => e.score.trappedPitCount === 0);
    const maxUtilSafe = Math.max(...safe.map((e) => e.score.effectiveUtil));
    const maxUtilZP = zeroPit.length > 0 ? Math.max(...zeroPit.map((e) => e.score.effectiveUtil)) : -1;
    const enforceZP = maxUtilZP >= maxUtilSafe - 0.03;
    if (enforceZP) for (const e of safe) if (e.score.trappedPitCount > 0) e.pitRank = 1;

    const bestCleanUtil = enforceZP ? maxUtilZP : maxUtilSafe;
    for (const e of safe) e.utilTierRank = e.score.effectiveUtil >= bestCleanUtil - 0.035 ? 0 : 1;

    if (anchorCtx.hasStratifiedSizes && anchorCtx.anchorUids.size > 0) {
      const topDense = safe.filter((e) => e.pitRank === 0 && e.utilTierRank === 0);
      const maxAnc = Math.max(0, ...topDense.map((e) => e.score.anchorAreaPlacedMm2));
      if (maxAnc >= (ctx.isCoilMode ? sheetArea * 0.22 : sheetArea * 0.25)) {
        const minAccept = ctx.isCoilMode ? maxAnc * 0.65 : Math.max(maxAnc * 0.45, Math.min(maxAnc * 0.72, sheetArea * 0.25));
        for (const e of topDense) e.anchorRank = e.score.anchorAreaPlacedMm2 >= minAccept ? 0 : 1;
      }
    }
  }

  scored.sort((a, b) => compareUnifiedSheetScores(a, b, ctx.isCoilMode));
  for (const e of scored) if (validateWorkingSheets([e.cand.ws], ctx.margin, ctx.gap, ctx.coEdge)) return e.cand;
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

      const bestSheet = packBestSheet(remaining, ctx, remnantMinShortMm, remnantMinLongMm);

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
