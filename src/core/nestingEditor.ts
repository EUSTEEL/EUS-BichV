import {
  cleanCoord,
  computePolygonPointsBBox,
  computePolylinesBBox,
  computeSheetRemnantPlan,
  pointInPolygon,
  polygonsIntersectOrCloserThan,
  rotatePointDeg,
  rotatePolylineDeg,
  samplePolylinePoints,
  translatePolyline,
  type PolygonBBox,
} from './geometry2d';
import type {
  ManualLockedSheetOverride,
  ManualPartPlacementOverride,
  ManualSheetLayoutsByThicknessMap,
  NestedPartPlacement,
  NestedSheet,
  NestingGroupSummary,
  NestingResult,
  NestingRotationMode,
  NestingSheetConfig,
  Polyline2D,
  SheetRemnantPlan,
} from './types';

/** Dung sai kẹp biên khổ tôn (chặt hơn SHEET_BOUND_EPS = 1e-3 của lõi xếp tấm để đảm bảo 100% lưu sạch) */
export const EDITOR_BOUND_EPS = 5e-4;
/** Số bước lịch sử Hoàn tác tối đa trong 1 phiên Chỉnh sửa 2D */
const MAX_UNDO_STEPS = 60;
/** Các mốc góc tự động hít chuẩn Rebuild CNC (bội 45°) */
export const SNAP_ANGLES_45 = [0, 45, 90, 135, 180, 225, 270, 315] as const;
/** Vùng hít góc bội 45° (±5°) khi xoay bằng chuột phải (trừ khi giữ Alt) */
export const SNAP_TOLERANCE_DEG = 5;
/** Bước chặn va chạm cứng khi xoay mượt (0.1°) */
export const ROTATE_COLLISION_STEP_DEG = 0.1;

let stagingDraftCounter = 0;

export interface EditorPartState {
  placement: NestedPartPlacement;
  /** Diện tích hình học của phôi (mm²) */
  areaMm2: number;
  /** Đa giác biên ngoài mẫu hóa sẵn (hệ tọa độ tấm tôn) cho kiểm tra va chạm 60 FPS */
  outerPts: Array<{ x: number; y: number }>;
  /** Đa giác lỗ trong (chỉ có cho Vành tròn nguyên 1 mảnh dạng donut) */
  innerHolePts: Array<{ x: number; y: number }> | null;
  /** Hộp bao AABB tính sẵn (khớp computePolylinesBBox của lõi xếp tấm) */
  bbox: PolygonBBox;
  /** true nếu biên ngoài là hình chữ nhật trực giao 4 đỉnh chuẩn (tối ưu va chạm O(1)) */
  isAxisRect: boolean;
  /** Chữ ký hình học gốc (W×H:số đỉnh) dùng đối chiếu khi áp lại khóa tay */
  partSignature: string;
  /** Độ dày tôn của phôi (mm) — khóa chuyển phôi chỉ trong cùng độ dày */
  thickness: number;
  /** Phôi có vốn đủ điều kiện Cắt Trùng Đường khi xoay góc trực giao 0/90/180/270 hay không */
  baseCoEdgeCapable: boolean;
  /** Hình học gốc ở góc 0° đã căn về (0, 0) để mọi phép xoay chỉ quay 1 lần duy nhất, 0 sai số tích lũy */
  baseContours: Polyline2D[];
  baseHoles: Polyline2D[];
  baseMarks: Polyline2D[];
  basePdfLabelPos: { x: number; y: number };
}

export interface EditorSheetDraft {
  draftId: string;
  sheetIndex: number;
  groupIndex: number;
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  isCoilMode: boolean;
  orientationKey?: string;
  effectiveRotationMode?: NestingRotationMode;
  hasOrientationOverride?: boolean;
  isManualEdited: boolean;
  /** true nếu đây là Tấm chờ ở cuối nhóm độ dày đang xem (giữ thành tấm chính thức nếu có phôi, tự xóa nếu 0 phôi) */
  isStagingSheet: boolean;
  /** Đánh dấu tấm có thay đổi trong phiên sửa hiện tại */
  dirty: boolean;
  parts: EditorPartState[];
  remnantPlan: SheetRemnantPlan;
  effectiveCutLengthMm: number;
  utilizationPct: number;
  usedAreaMm2: number;
  totalAreaMm2: number;
}

export interface NestingEditSnapshot {
  sheets: EditorSheetDraft[];
  activeSheetIdx: number;
  selectedUids: string[];
}

export interface NestingEditSession {
  original: NestingEditSnapshot;
  current: NestingEditSnapshot;
  undoStack: NestingEditSnapshot[];
  redoStack: NestingEditSnapshot[];
  config: NestingSheetConfig;
  /** Lưu thông tin ban đầu theo độ dày (chỉ tính tấm chính thức, không tính Tấm chờ rỗng) */
  originalSheetCountByThickness: Record<string, number>;
  originalDraftIdsByThickness: Record<string, string[]>;
}

export interface ConstrainedTranslateResult {
  dx: number;
  dy: number;
  collided: boolean;
  clampedToBounds: boolean;
  snappedEdgeX: boolean;
  snappedEdgeY: boolean;
}

/** Bí danh giữ tương thích kiểu cũ */
export type HardTranslateResult = ConstrainedTranslateResult;

export interface AngleSnapResult {
  deltaDeg: number;
  targetAbsDeg: number;
  snapped: boolean;
  snappedMarkDeg: number | null;
}

export interface ConstrainedRotateResult {
  appliedDeltaDeg: number;
  targetAbsDeg: number;
  pivot: { x: number; y: number };
  collided: boolean;
  clampedToBounds: boolean;
}

/** Kết quả đánh giá kéo thả bóng mờ chuẩn CAMduct (xanh = hợp lệ chốt 100%, đỏ = đè phôi hoặc vượt khổ) */
export interface CamductTranslateEval {
  dx: number;
  dy: number;
  valid: boolean;
  outOfBounds: boolean;
  collidingPartUids: string[];
  snappedEdgeX: boolean;
  snappedEdgeY: boolean;
}

/** Kết quả đánh giá xoay mượt bóng mờ chuẩn CAMduct (xoay qua vật cản, 1 nguồn chân lý với commit) */
export interface CamductRotateEval {
  deltaDeg: number;
  targetAbsDeg: number;
  snapped: boolean;
  snappedMarkDeg: number | null;
  pivot: { x: number; y: number };
  valid: boolean;
  outOfBounds: boolean;
  collidingPartUids: string[];
  microDx: number;
  microDy: number;
}

export interface RotatePreviewResult {
  ok: boolean;
  deltaDeg: number;
  center: { x: number; y: number };
  rotatedParts: EditorPartState[];
  shiftX: number;
  shiftY: number;
  reason?: string;
}

export interface EditorActionResult {
  ok: boolean;
  session: NestingEditSession;
  reason?: string;
}

/** Làm tròn góc tới 0.1° không phát sinh -0 */
export function roundAngle01(angleDeg: number): number {
  const r = Math.round(angleDeg * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

/** Chuẩn hóa góc xoay về [0, 360), khóa chính xác số nguyên tại các mốc bội 90° */
export function normalizeEditorAngleDeg(angleDeg: number): number {
  const norm = ((angleDeg % 360) + 360) % 360;
  const rounded = cleanCoord(norm);
  if (Math.abs(rounded) < 1e-3 || Math.abs(rounded - 360) < 1e-3) return 0;
  if (Math.abs(rounded - 90) < 1e-3) return 90;
  if (Math.abs(rounded - 180) < 1e-3) return 180;
  if (Math.abs(rounded - 270) < 1e-3) return 270;
  return rounded;
}

export function isOrthogonalEditorAngle(angleDeg: number): boolean {
  const norm = normalizeEditorAngleDeg(angleDeg);
  return (
    Math.abs(norm) < 1e-3 ||
    Math.abs(norm - 90) < 1e-3 ||
    Math.abs(norm - 180) < 1e-3 ||
    Math.abs(norm - 270) < 1e-3
  );
}

/** Khóa chuỗi độ dày đồng nhất với `makeThicknessSizeKey` (VD "1.5", "2") */
export function makeEditorThicknessKey(thickness: number): string {
  return String(Number(thickness.toFixed(2)));
}

/** Tạo chữ ký kích thước gốc của phôi (`W×H:số đỉnh biên ngoài`) để kiểm định an toàn khóa tay */
export function makeManualPartSignature(
  normWidth: number,
  normHeight: number,
  outerVertexCount: number,
): string {
  const w = Math.round(normWidth * 10) / 10;
  const h = Math.round(normHeight * 10) / 10;
  return `${w.toFixed(1)}x${h.toFixed(1)}:${outerVertexCount}`;
}

/** Khoảng khe hở tối thiểu giữa 2 phôi theo cấu hình Trải tấm hiện tại */
export function resolveEditorPartGap(
  partA: Pick<NestedPartPlacement, 'coEdgeEligible'>,
  partB: Pick<NestedPartPlacement, 'coEdgeEligible'>,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): number {
  if (config.coEdge && partA.coEdgeEligible && partB.coEdgeEligible) {
    return 0;
  }
  return Math.max(0, config.gap);
}

function computePolygonSignedArea(pts: Array<{ x: number; y: number }>): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function detectAxisAlignedRect(
  pts: Array<{ x: number; y: number }>,
  bbox: PolygonBBox,
  areaMm2: number,
): boolean {
  if (pts.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const isH = Math.abs(a.y - b.y) <= 1e-3;
    const isV = Math.abs(a.x - b.x) <= 1e-3;
    if (!isH && !isV) return false;
  }
  const bboxArea = Math.max(0, bbox.maxX - bbox.minX) * Math.max(0, bbox.maxY - bbox.minY);
  return Math.abs(areaMm2 - bboxArea) <= Math.max(0.5, bboxArea * 1e-4);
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

function rotatePointAround(
  pt: { x: number; y: number },
  cx: number,
  cy: number,
  angleDeg: number,
): { x: number; y: number } {
  const rel = rotatePointDeg({ x: pt.x - cx, y: pt.y - cy }, angleDeg);
  return { x: cleanCoord(rel.x + cx), y: cleanCoord(rel.y + cy) };
}

function rotatePtsAround(
  pts: Array<{ x: number; y: number }>,
  cx: number,
  cy: number,
  angleDeg: number,
): Array<{ x: number; y: number }> {
  const norm = ((angleDeg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-6 || Math.abs(norm - 360) < 1e-6) {
    return pts;
  }
  const rad = (norm * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return pts.map((p) => {
    const rx = p.x - cx;
    const ry = p.y - cy;
    return {
      x: cx + rx * cos - ry * sin,
      y: cy + rx * sin + ry * cos,
    };
  });
}

function hasAnyBulge(poly: Polyline2D | undefined): boolean {
  if (!poly) return false;
  return poly.vertices.some((v) => Math.abs(v.bulge ?? 0) > 1e-6);
}

function extractBaseGeometryFromPlacement(pl: NestedPartPlacement): {
  baseContours: Polyline2D[];
  baseHoles: Polyline2D[];
  baseMarks: Polyline2D[];
  basePdfLabelPos: { x: number; y: number };
  baseWidth: number;
  baseHeight: number;
} {
  const normAng = normalizeEditorAngleDeg(pl.rotationDeg);
  const isZero = Math.abs(normAng) <= 1e-4;
  const unrotContours = isZero
    ? pl.contours
    : pl.contours.map((c) => rotatePolylineDeg(c, -normAng));
  const unrotHoles = isZero ? pl.holes : pl.holes.map((h) => rotatePolylineDeg(h, -normAng));
  const unrotMarks = isZero ? pl.marks : pl.marks.map((m) => rotatePolylineDeg(m, -normAng));
  const unrotLabel = isZero ? pl.pdfLabelPos : rotatePointDeg(pl.pdfLabelPos, -normAng);

  const bb =
    unrotContours.length > 0
      ? computePolylinesBBox(unrotContours)
      : { minX: 0, minY: 0, maxX: pl.placedWidth, maxY: pl.placedHeight };
  const dx = -bb.minX;
  const dy = -bb.minY;

  return {
    baseContours: unrotContours.map((c) => translatePolyline(c, dx, dy)),
    baseHoles: unrotHoles.map((h) => translatePolyline(h, dx, dy)),
    baseMarks: unrotMarks.map((m) => translatePolyline(m, dx, dy)),
    basePdfLabelPos: { x: cleanCoord(unrotLabel.x + dx), y: cleanCoord(unrotLabel.y + dy) },
    baseWidth: cleanCoord(bb.maxX - bb.minX),
    baseHeight: cleanCoord(bb.maxY - bb.minY),
  };
}

interface PreservedPartBase {
  baseCoEdgeCapable: boolean;
  partSignature: string;
  areaMm2: number;
  baseContours: Polyline2D[];
  baseHoles: Polyline2D[];
  baseMarks: Polyline2D[];
  basePdfLabelPos: { x: number; y: number };
}

function createEditorPartStateFromPlacement(
  pl: NestedPartPlacement,
  thickness: number,
  preserved?: PreservedPartBase,
): EditorPartState {
  const outerPoly = pl.contours[0];
  const outerArcSegs = hasAnyBulge(outerPoly) ? 16 : 10;
  const outerPts = outerPoly ? samplePolylinePoints(outerPoly, outerArcSegs) : [];
  const innerPoly = pl.contours.length >= 2 ? pl.contours[1] : undefined;
  const innerHolePts = innerPoly
    ? samplePolylinePoints(innerPoly, hasAnyBulge(innerPoly) ? 16 : 10)
    : null;
  const bbox =
    pl.contours.length > 0
      ? computePolylinesBBox(pl.contours)
      : {
          minX: pl.x,
          minY: pl.y,
          maxX: pl.x + pl.placedWidth,
          maxY: pl.y + pl.placedHeight,
        };
  const outerArea =
    outerPts.length >= 3 ? computePolygonSignedArea(outerPts) : pl.placedWidth * pl.placedHeight;
  const innerArea =
    innerHolePts && innerHolePts.length >= 3 ? computePolygonSignedArea(innerHolePts) : 0;
  const areaMm2 = preserved?.areaMm2 ?? Math.max(1, outerArea - innerArea);
  const isAxisRect = detectAxisAlignedRect(outerPts, bbox, outerArea);

  const baseGeom = preserved
    ? {
        baseContours: preserved.baseContours,
        baseHoles: preserved.baseHoles,
        baseMarks: preserved.baseMarks,
        basePdfLabelPos: preserved.basePdfLabelPos,
        baseWidth: 0,
        baseHeight: 0,
      }
    : extractBaseGeometryFromPlacement(pl);

  const vCount = outerPoly?.vertices.length ?? 0;
  const sig =
    preserved?.partSignature ??
    makeManualPartSignature(baseGeom.baseWidth, baseGeom.baseHeight, vCount);

  const capable =
    preserved !== undefined
      ? preserved.baseCoEdgeCapable
      : pl.coEdgeEligible ||
        (!isOrthogonalEditorAngle(pl.rotationDeg) &&
          pl.flangeType !== 'vanh-v-tron' &&
          pl.flangeType !== 'tai-treo-v' &&
          pl.flangeType !== 'tai-treo-u' &&
          pl.flangeType !== 'tai-treo-tuy-chon');

  return {
    placement: pl,
    areaMm2,
    outerPts,
    innerHolePts,
    bbox,
    isAxisRect,
    partSignature: sig,
    thickness,
    baseCoEdgeCapable: capable,
    baseContours: baseGeom.baseContours,
    baseHoles: baseGeom.baseHoles,
    baseMarks: baseGeom.baseMarks,
    basePdfLabelPos: baseGeom.basePdfLabelPos,
  };
}

function translateEditorPartState(part: EditorPartState, dx: number, dy: number): EditorPartState {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return part;
  const pl = part.placement;
  const movedContours = pl.contours.map((c) => translatePolyline(c, dx, dy));
  const movedHoles = pl.holes.map((h) => translatePolyline(h, dx, dy));
  const movedMarks = pl.marks.map((m) => translatePolyline(m, dx, dy));
  const movedPlacement: NestedPartPlacement = {
    ...pl,
    x: cleanCoord(pl.x + dx),
    y: cleanCoord(pl.y + dy),
    pdfLabelPos: {
      x: cleanCoord(pl.pdfLabelPos.x + dx),
      y: cleanCoord(pl.pdfLabelPos.y + dy),
    },
    contours: movedContours,
    holes: movedHoles,
    marks: movedMarks,
  };

  return {
    ...part,
    placement: movedPlacement,
    outerPts: translatePts(part.outerPts, dx, dy),
    innerHolePts: part.innerHolePts ? translatePts(part.innerHolePts, dx, dy) : null,
    bbox: translateBBox(part.bbox, dx, dy),
  };
}

/**
 * Dựng lại trạng thái phôi ở góc mới `curAngle + deltaDeg` quanh tâm `pivot`:
 * - Quay đúng 1 bước duy nhất từ hình học chuẩn gốc `0°` (`baseContours` / `baseHoles` / `baseMarks`)
 *   để khớp 100% `getRotatedTemplate` của `nestingEngine.ts` và không tích lũy sai số dấu phẩy động.
 * - Neo đỉnh 0 trùng khớp tuyệt đối với vị trí ảnh SVG `rotate(-deltaDeg pivotSvg)` -> 0 nhảy góc khi thả chuột.
 */
function rotateEditorPartStateAround(
  part: EditorPartState,
  cx: number,
  cy: number,
  deltaDeg: number,
): EditorPartState {
  const normDelta = normalizeEditorAngleDeg(deltaDeg);
  if (Math.abs(normDelta) < 1e-5) return part;

  const pl = part.placement;
  const nextAngle = normalizeEditorAngleDeg(pl.rotationDeg + normDelta);
  const isZero = Math.abs(nextAngle) <= 1e-4;

  const rotBaseContours = isZero
    ? part.baseContours
    : part.baseContours.map((c) => rotatePolylineDeg(c, nextAngle));
  const bbRot = computePolylinesBBox(rotBaseContours);
  const alignDx = -bbRot.minX;
  const alignDy = -bbRot.minY;

  const alignedContours = isZero
    ? rotBaseContours
    : rotBaseContours.map((c) => translatePolyline(c, alignDx, alignDy));

  const rotBaseHoles = isZero
    ? part.baseHoles
    : part.baseHoles.map((h) => rotatePolylineDeg(h, nextAngle));
  const alignedHoles = isZero
    ? rotBaseHoles
    : rotBaseHoles.map((h) => translatePolyline(h, alignDx, alignDy));

  const rotBaseMarks = isZero
    ? part.baseMarks
    : part.baseMarks.map((m) => rotatePolylineDeg(m, nextAngle));
  const alignedMarks = isZero
    ? rotBaseMarks
    : rotBaseMarks.map((m) => translatePolyline(m, alignDx, alignDy));

  const rotBaseLbl = isZero
    ? part.basePdfLabelPos
    : rotatePointDeg(part.basePdfLabelPos, nextAngle);
  const alignedLbl = {
    x: cleanCoord(rotBaseLbl.x + alignDx),
    y: cleanCoord(rotBaseLbl.y + alignDy),
  };

  const curAnchor = pl.contours[0]?.vertices[0];
  const alignedAnchor = alignedContours[0]?.vertices[0];
  let placeX: number;
  let placeY: number;

  if (curAnchor && alignedAnchor) {
    const expectedAnchor = rotatePointAround(curAnchor, cx, cy, normDelta);
    placeX = cleanCoord(expectedAnchor.x - alignedAnchor.x);
    placeY = cleanCoord(expectedAnchor.y - alignedAnchor.y);
  } else {
    const curCenter = {
      x: (part.bbox.minX + part.bbox.maxX) / 2,
      y: (part.bbox.minY + part.bbox.maxY) / 2,
    };
    const nextCenter = rotatePointAround(curCenter, cx, cy, normDelta);
    placeX = cleanCoord(nextCenter.x - (bbRot.maxX - bbRot.minX) / 2);
    placeY = cleanCoord(nextCenter.y - (bbRot.maxY - bbRot.minY) / 2);
  }

  const finalContours = alignedContours.map((c) => translatePolyline(c, placeX, placeY));
  const finalHoles = alignedHoles.map((h) => translatePolyline(h, placeX, placeY));
  const finalMarks = alignedMarks.map((m) => translatePolyline(m, placeX, placeY));
  const finalLabelPos = {
    x: cleanCoord(alignedLbl.x + placeX),
    y: cleanCoord(alignedLbl.y + placeY),
  };

  const nextCoEdge = part.baseCoEdgeCapable && isOrthogonalEditorAngle(nextAngle);
  const nextPlacement: NestedPartPlacement = {
    ...pl,
    x: placeX,
    y: placeY,
    rotationDeg: nextAngle,
    placedWidth: cleanCoord(bbRot.maxX - bbRot.minX),
    placedHeight: cleanCoord(bbRot.maxY - bbRot.minY),
    pdfLabelPos: finalLabelPos,
    contours: finalContours,
    holes: finalHoles,
    marks: finalMarks,
    coEdgeEligible: nextCoEdge,
  };

  return createEditorPartStateFromPlacement(nextPlacement, part.thickness, {
    baseCoEdgeCapable: part.baseCoEdgeCapable,
    partSignature: part.partSignature,
    areaMm2: part.areaMm2,
    baseContours: part.baseContours,
    baseHoles: part.baseHoles,
    baseMarks: part.baseMarks,
    basePdfLabelPos: part.basePdfLabelPos,
  });
}

/** Tính lại X_end, kế hoạch tôn thừa & tỷ lệ tận dụng cho 1 tấm nháp */
export function recomputeEditorSheetMetrics(
  sheet: EditorSheetDraft,
  config: NestingSheetConfig,
): EditorSheetDraft {
  const placements = sheet.parts.map((p) => p.placement);
  const remnantEnabled = config.remnantCutEnabled !== false;
  const minShortMm = Math.max(20, config.remnantMinShortMm ?? 100);
  const minLongMm = Math.max(minShortMm, config.remnantMinLongMm ?? 500);

  if (placements.length === 0) {
    return {
      ...sheet,
      remnantPlan: {
        enabled: remnantEnabled,
        mainCutX: null,
        remnants: [],
        cutLines: [],
        totalRemnantAreaMm2: 0,
      },
      effectiveCutLengthMm: 0,
      usedAreaMm2: 0,
      totalAreaMm2: Math.round(sheet.sheetLength * sheet.sheetWidth),
      utilizationPct: 0,
    };
  }

  const rawRemnantPlan = computeSheetRemnantPlan({
    sheetLength: sheet.sheetLength,
    sheetWidth: sheet.sheetWidth,
    placements,
    enabled: remnantEnabled,
    coEdge: config.coEdge,
    gap: Math.max(0, config.gap),
    minShortMm,
    minLongMm,
  });

  let maxPlacedRightX = 0;
  let usedArea = 0;
  for (const p of sheet.parts) {
    const rx = p.bbox.maxX;
    if (rx > maxPlacedRightX) maxPlacedRightX = rx;
    usedArea += p.areaMm2;
  }

  const effectiveCutLengthMm = cleanCoord(
    Math.min(
      sheet.sheetLength,
      rawRemnantPlan.mainCutX !== null ? rawRemnantPlan.mainCutX : maxPlacedRightX,
    ),
  );

  const remnantPlan: SheetRemnantPlan = sheet.isCoilMode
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

  const fullSheetArea = Math.max(1, sheet.sheetLength * sheet.sheetWidth);
  const effectiveCutArea = Math.max(1, effectiveCutLengthMm * sheet.sheetWidth);
  const denomArea = sheet.isCoilMode ? effectiveCutArea : fullSheetArea;
  const util = Math.min(100, (usedArea / denomArea) * 100);

  return {
    ...sheet,
    remnantPlan,
    effectiveCutLengthMm,
    usedAreaMm2: Math.round(usedArea),
    totalAreaMm2: Math.round(denomArea),
    utilizationPct: Number(util.toFixed(1)),
  };
}

function reindexDraftSheets(sheets: EditorSheetDraft[]): EditorSheetDraft[] {
  const groupCountByThk = new Map<string, number>();
  return sheets.map((sh, idx) => {
    const thkKey = makeEditorThicknessKey(sh.thickness);
    const nextGroupIdx = (groupCountByThk.get(thkKey) ?? 0) + 1;
    groupCountByThk.set(thkKey, nextGroupIdx);
    return {
      ...sh,
      sheetIndex: idx + 1,
      groupIndex: nextGroupIdx,
      orientationKey: `${Number(sh.thickness.toFixed(2))}:${nextGroupIdx}`,
    };
  });
}

function createEmptyStagingSheet(
  template: Pick<EditorSheetDraft, 'thickness' | 'sheetLength' | 'sheetWidth' | 'isCoilMode'>,
  config: NestingSheetConfig,
): EditorSheetDraft {
  stagingDraftCounter += 1;
  const thkKey = makeEditorThicknessKey(template.thickness);
  return recomputeEditorSheetMetrics(
    {
      draftId: `staging-${thkKey}-${stagingDraftCounter}`,
      sheetIndex: 0,
      groupIndex: 0,
      thickness: template.thickness,
      sheetLength: template.sheetLength,
      sheetWidth: template.sheetWidth,
      isCoilMode: template.isCoilMode,
      isManualEdited: false,
      isStagingSheet: true,
      dirty: false,
      parts: [],
      remnantPlan: {
        enabled: config.remnantCutEnabled !== false,
        mainCutX: null,
        remnants: [],
        cutLines: [],
        totalRemnantAreaMm2: 0,
      },
      effectiveCutLengthMm: 0,
      utilizationPct: 0,
      usedAreaMm2: 0,
      totalAreaMm2: Math.round(template.sheetLength * template.sheetWidth),
    },
    config,
  );
}

/**
 * Đảm bảo nhóm độ dày `targetThickness` luôn có sẵn đúng 1 `Tấm chờ` ở cuối nhóm đó,
 * đồng thời dọn sạch các `Tấm chờ` rỗng (`0` phôi) của các nhóm độ dày khác không còn đang xem.
 */
function ensureStagingSheetForThickness(
  sheets: EditorSheetDraft[],
  targetThickness: number,
  config: NestingSheetConfig,
): EditorSheetDraft[] {
  const cleaned = sheets.filter(
    (sh) =>
      !sh.isStagingSheet ||
      sh.parts.length > 0 ||
      Math.abs(sh.thickness - targetThickness) <= 1e-4,
  );

  let lastSameThkIdx = -1;
  let hasStagingInGroup = false;
  for (let i = 0; i < cleaned.length; i++) {
    if (Math.abs(cleaned[i].thickness - targetThickness) <= 1e-4) {
      lastSameThkIdx = i;
      if (cleaned[i].isStagingSheet) {
        hasStagingInGroup = true;
      }
    }
  }

  if (lastSameThkIdx < 0) {
    return reindexDraftSheets(cleaned);
  }
  if (hasStagingInGroup) {
    return reindexDraftSheets(cleaned);
  }

  const template = cleaned[lastSameThkIdx];
  const staging = createEmptyStagingSheet(template, config);
  const next = [
    ...cleaned.slice(0, lastSameThkIdx + 1),
    staging,
    ...cleaned.slice(lastSameThkIdx + 1),
  ];
  return reindexDraftSheets(next);
}

/** Khởi tạo phiên Chỉnh sửa 2D từ kết quả Trải tấm hiện hành (tự tạo sẵn 1 Tấm chờ trống cuối nhóm độ dày đang xem) */
export function createNestingEditSession(
  nesting: NestingResult,
  initialActiveSheetIdx = 0,
): NestingEditSession {
  const baseDraftSheets: EditorSheetDraft[] = nesting.sheets.map((sh) => {
    const parts = sh.placements.map((pl) => createEditorPartStateFromPlacement(pl, sh.thickness));
    const draft: EditorSheetDraft = {
      draftId: `draft-${makeEditorThicknessKey(sh.thickness)}-${sh.groupIndex}-${sh.sheetIndex}`,
      sheetIndex: sh.sheetIndex,
      groupIndex: sh.groupIndex,
      thickness: sh.thickness,
      sheetLength: sh.sheetLength,
      sheetWidth: sh.sheetWidth,
      isCoilMode: Boolean(sh.isCoilMode),
      orientationKey: sh.orientationKey,
      effectiveRotationMode: sh.effectiveRotationMode,
      hasOrientationOverride: sh.hasOrientationOverride,
      isManualEdited: Boolean(sh.isManualEdited),
      isStagingSheet: false,
      dirty: false,
      parts,
      remnantPlan: sh.remnantPlan ?? {
        enabled: nesting.config.remnantCutEnabled !== false,
        mainCutX: null,
        remnants: [],
        cutLines: [],
        totalRemnantAreaMm2: 0,
      },
      effectiveCutLengthMm: sh.effectiveCutLengthMm ?? 0,
      utilizationPct: sh.utilizationPct,
      usedAreaMm2: sh.usedAreaMm2,
      totalAreaMm2: sh.totalAreaMm2,
    };
    return recomputeEditorSheetMetrics(draft, nesting.config);
  });

  // Lưu thông tin tấm chính thức ban đầu (không đếm Tấm chờ trống)
  const originalSheetCountByThickness: Record<string, number> = {};
  const originalDraftIdsByThickness: Record<string, string[]> = {};
  for (const sh of baseDraftSheets) {
    const key = makeEditorThicknessKey(sh.thickness);
    originalSheetCountByThickness[key] = (originalSheetCountByThickness[key] ?? 0) + 1;
    if (!originalDraftIdsByThickness[key]) originalDraftIdsByThickness[key] = [];
    originalDraftIdsByThickness[key].push(sh.draftId);
  }

  const safeBaseIdx = Math.max(
    0,
    Math.min(Math.max(0, baseDraftSheets.length - 1), initialActiveSheetIdx),
  );
  const initialDraftId = baseDraftSheets[safeBaseIdx]?.draftId ?? null;
  const activeThickness = baseDraftSheets[safeBaseIdx]?.thickness;

  const draftSheets =
    activeThickness !== undefined
      ? ensureStagingSheetForThickness(baseDraftSheets, activeThickness, nesting.config)
      : baseDraftSheets;

  const resolvedActiveIdx =
    initialDraftId !== null
      ? Math.max(
          0,
          draftSheets.findIndex((s) => s.draftId === initialDraftId),
        )
      : 0;

  const snapshot: NestingEditSnapshot = {
    sheets: draftSheets,
    activeSheetIdx: resolvedActiveIdx,
    selectedUids: [],
  };

  return {
    original: snapshot,
    current: snapshot,
    undoStack: [],
    redoStack: [],
    config: { ...nesting.config },
    originalSheetCountByThickness,
    originalDraftIdsByThickness,
  };
}

function pushUndoSnapshot(
  session: NestingEditSession,
  nextCurrent: NestingEditSnapshot,
): NestingEditSession {
  const nextUndo = [...session.undoStack, session.current];
  if (nextUndo.length > MAX_UNDO_STEPS) {
    nextUndo.splice(0, nextUndo.length - MAX_UNDO_STEPS);
  }
  return {
    ...session,
    current: nextCurrent,
    undoStack: nextUndo,
    redoStack: [],
  };
}

/** Kiểm tra va chạm cứng giữa 1 phôi di chuyển (tại độ lệch dx, dy) với 1 phôi tĩnh */
function pairCollidesWithGap(
  mp: EditorPartState,
  dx: number,
  dy: number,
  mBox: PolygonBBox,
  sp: EditorPartState,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): boolean {
  const reqGap = resolveEditorPartGap(mp.placement, sp.placement, config);
  const gTol = Math.max(0, reqGap) - 1e-3;

  // Lọc nhanh AABB O(1)
  if (
    mBox.maxX + gTol <= sp.bbox.minX ||
    sp.bbox.maxX + gTol <= mBox.minX ||
    mBox.maxY + gTol <= sp.bbox.minY ||
    sp.bbox.maxY + gTol <= mBox.minY
  ) {
    return false;
  }

  // Nhánh nhanh cho 2 hình chữ nhật trực giao 4 đỉnh: AABB chạm + khe chính là va chạm chính xác
  if (mp.isAxisRect && sp.isAxisRect && !mp.innerHolePts && !sp.innerHolePts) {
    return true;
  }

  const candOuter =
    Math.abs(dx) < 1e-7 && Math.abs(dy) < 1e-7 ? mp.outerPts : translatePts(mp.outerPts, dx, dy);

  // Hỗ trợ đặt phôi nhỏ lọt gọn trong lòng trống của Vành tròn nguyên 1 mảnh (donut)
  if (sp.innerHolePts && sp.innerHolePts.length >= 3) {
    if (
      !polygonsIntersectOrCloserThan(candOuter, sp.innerHolePts, reqGap) &&
      candOuter.every((pt) => pointInPolygon(pt.x, pt.y, sp.innerHolePts!))
    ) {
      return false;
    }
  }
  if (mp.innerHolePts && mp.innerHolePts.length >= 3) {
    const candInner =
      Math.abs(dx) < 1e-7 && Math.abs(dy) < 1e-7
        ? mp.innerHolePts
        : translatePts(mp.innerHolePts, dx, dy);
    if (
      !polygonsIntersectOrCloserThan(sp.outerPts, candInner, reqGap) &&
      sp.outerPts.every((pt) => pointInPolygon(pt.x, pt.y, candInner))
    ) {
      return false;
    }
  }

  return polygonsIntersectOrCloserThan(candOuter, sp.outerPts, reqGap, mBox, sp.bbox);
}

/** Kiểm tra va chạm cứng giữa đa giác ứng viên (đã xoay) với 1 phôi tĩnh */
function rotatedPairCollidesWithGap(
  candOuter: Array<{ x: number; y: number }>,
  candInner: Array<{ x: number; y: number }> | null,
  candBox: PolygonBBox,
  candCoEdgeEligible: boolean,
  sp: EditorPartState,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): boolean {
  const reqGap =
    config.coEdge && candCoEdgeEligible && sp.placement.coEdgeEligible ? 0 : Math.max(0, config.gap);
  const gTol = Math.max(0, reqGap) - 1e-3;

  if (
    candBox.maxX + gTol <= sp.bbox.minX ||
    sp.bbox.maxX + gTol <= candBox.minX ||
    candBox.maxY + gTol <= sp.bbox.minY ||
    sp.bbox.maxY + gTol <= candBox.minY
  ) {
    return false;
  }

  if (sp.innerHolePts && sp.innerHolePts.length >= 3) {
    if (
      !polygonsIntersectOrCloserThan(candOuter, sp.innerHolePts, reqGap) &&
      candOuter.every((pt) => pointInPolygon(pt.x, pt.y, sp.innerHolePts!))
    ) {
      return false;
    }
  }
  if (candInner && candInner.length >= 3) {
    if (
      !polygonsIntersectOrCloserThan(sp.outerPts, candInner, reqGap) &&
      sp.outerPts.every((pt) => pointInPolygon(pt.x, pt.y, candInner))
    ) {
      return false;
    }
  }

  return polygonsIntersectOrCloserThan(candOuter, sp.outerPts, reqGap, candBox, sp.bbox);
}

/** Kiểm tra nhóm phôi `movingParts` dịch thêm `(dx, dy)` có vi phạm khổ tôn hay va chạm `staticParts` không */
export function isEditorGroupPositionValid(
  sheetLength: number,
  sheetWidth: number,
  movingParts: EditorPartState[],
  staticParts: EditorPartState[],
  dx: number,
  dy: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): boolean {
  for (const mp of movingParts) {
    const mBox = translateBBox(mp.bbox, dx, dy);
    if (
      mBox.minX < -EDITOR_BOUND_EPS ||
      mBox.minY < -EDITOR_BOUND_EPS ||
      mBox.maxX > sheetLength + EDITOR_BOUND_EPS ||
      mBox.maxY > sheetWidth + EDITOR_BOUND_EPS
    ) {
      return false;
    }
    for (const sp of staticParts) {
      if (pairCollidesWithGap(mp, dx, dy, mBox, sp, config)) {
        return false;
      }
    }
  }
  return true;
}

/** Kiểm tra toàn bộ 1 tấm tôn có hợp lệ khổ tôn và không va chạm nhau theo đúng khe `config.gap` / `config.coEdge` */
export function validatePartsNoCollisionOnSheet(
  sheetLength: number,
  sheetWidth: number,
  placements: NestedPartPlacement[],
  thickness: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): boolean {
  const states = placements.map((pl) => createEditorPartStateFromPlacement(pl, thickness));
  for (let i = 0; i < states.length; i++) {
    const a = states[i];
    if (
      a.bbox.minX < -1e-3 ||
      a.bbox.minY < -1e-3 ||
      a.bbox.maxX > sheetLength + 1e-3 ||
      a.bbox.maxY > sheetWidth + 1e-3
    ) {
      return false;
    }
    for (let j = i + 1; j < states.length; j++) {
      const b = states[j];
      if (pairCollidesWithGap(a, 0, 0, a.bbox, b, config)) {
        return false;
      }
    }
  }
  return true;
}

/** Tính hộp bao nhóm phôi đang chọn */
export function computeSelectionGroupBBox(
  sheet: EditorSheetDraft,
  selectedUids: string[],
): PolygonBBox | null {
  const selSet = new Set(selectedUids);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of sheet.parts) {
    if (!selSet.has(p.placement.uid)) continue;
    if (p.bbox.minX < minX) minX = p.bbox.minX;
    if (p.bbox.minY < minY) minY = p.bbox.minY;
    if (p.bbox.maxX > maxX) maxX = p.bbox.maxX;
    if (p.bbox.maxY > maxY) maxY = p.bbox.maxY;
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/** Tính tâm hình học của 1 phôi hoặc cụm nhiều phôi đang chọn làm tâm xoay mượt */
export function computeSelectionPivot(
  sheet: EditorSheetDraft,
  selectedUids: string[],
): { x: number; y: number } | null {
  const box = computeSelectionGroupBBox(sheet, selectedUids);
  if (!box) return null;
  return {
    x: cleanCoord((box.minX + box.maxX) / 2),
    y: cleanCoord((box.minY + box.maxY) / 2),
  };
}

/** Bí danh tương thích ngược */
export const computeSelectionGroupCenter = computeSelectionPivot;

/**
 * Khử va chạm cứng 60 FPS kiểu Rebuild CNC:
 * - Kẹp tuyệt đối trong khổ tôn `[0..sheetLength] × [0..sheetWidth]`.
 * - Nếu đích trống: đặt tức thì (cho phép kéo phôi nhảy qua phôi khác sang vùng trống xa).
 * - Nếu chạm phôi tĩnh: nhị phân 20 vòng + trượt mượt dọc trục X/Y (hỗ trợ xuất phát cả từ `(0,0)` lẫn `fromValid`)
 *   + áp sát tiếp xúc chính xác về đúng `0.000 mm` (Cắt Trùng Đường) hoặc đúng `gap` mm (cắt thường) và 4 mép tấm.
 */
export function resolveConstrainedTranslation(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  desiredDx: number,
  desiredDy: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
  fromValid?: { dx: number; dy: number },
): ConstrainedTranslateResult {
  if (selectedUids.length === 0) {
    return {
      dx: 0,
      dy: 0,
      collided: false,
      clampedToBounds: false,
      snappedEdgeX: false,
      snappedEdgeY: false,
    };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;

  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) {
      movingParts.push(p);
      if (p.bbox.minX < gMinX) gMinX = p.bbox.minX;
      if (p.bbox.minY < gMinY) gMinY = p.bbox.minY;
      if (p.bbox.maxX > gMaxX) gMaxX = p.bbox.maxX;
      if (p.bbox.maxY > gMaxY) gMaxY = p.bbox.maxY;
    } else {
      staticParts.push(p);
    }
  }

  if (movingParts.length === 0) {
    return {
      dx: 0,
      dy: 0,
      collided: false,
      clampedToBounds: false,
      snappedEdgeX: false,
      snappedEdgeY: false,
    };
  }

  const minDx = cleanCoord(-gMinX);
  const maxDx = cleanCoord(sheet.sheetLength - gMaxX);
  const minDy = cleanCoord(-gMinY);
  const maxDy = cleanCoord(sheet.sheetWidth - gMaxY);

  const targetDx = Math.max(minDx, Math.min(maxDx, desiredDx));
  const targetDy = Math.max(minDy, Math.min(maxDy, desiredDy));
  const clampedToBounds =
    Math.abs(targetDx - desiredDx) > 1e-3 || Math.abs(targetDy - desiredDy) > 1e-3;

  const isValid = (dx: number, dy: number) =>
    isEditorGroupPositionValid(
      sheet.sheetLength,
      sheet.sheetWidth,
      movingParts,
      staticParts,
      dx,
      dy,
      config,
    );

  const exactSnapAxis = (
    curX: number,
    curY: number,
    snapTol: number,
  ): { x: number; y: number; snappedX: boolean; snappedY: boolean } => {
    let bx = curX;
    let by = curY;
    let snappedX = false;
    let snappedY = false;

    const xCands = new Set<number>([minDx, maxDx]);
    const yCands = new Set<number>([minDy, maxDy]);

    for (const mp of movingParts) {
      for (const sp of staticParts) {
        const reqGap = resolveEditorPartGap(mp.placement, sp.placement, config);
        // Ứng viên tiếp xúc trục X nếu chiếu Y đang chồng lấn hoặc sát nhau
        if (mp.bbox.maxY + by + reqGap + 1 >= sp.bbox.minY && sp.bbox.maxY + reqGap + 1 >= mp.bbox.minY + by) {
          xCands.add(cleanCoord(sp.bbox.maxX + reqGap - mp.bbox.minX));
          xCands.add(cleanCoord(sp.bbox.minX - reqGap - mp.bbox.maxX));
        }
        // Ứng viên tiếp xúc trục Y nếu chiếu X đang chồng lấn hoặc sát nhau
        if (mp.bbox.maxX + bx + reqGap + 1 >= sp.bbox.minX && sp.bbox.maxX + reqGap + 1 >= mp.bbox.minX + bx) {
          yCands.add(cleanCoord(sp.bbox.maxY + reqGap - mp.bbox.minY));
          yCands.add(cleanCoord(sp.bbox.minY - reqGap - mp.bbox.maxY));
        }
      }
    }

    let bestSnapX = bx;
    let bestSnapXDist = Math.abs(targetDx - bx);
    for (const cx of xCands) {
      if (cx < minDx - EDITOR_BOUND_EPS || cx > maxDx + EDITOR_BOUND_EPS) continue;
      if (Math.abs(cx - bx) > snapTol) continue;
      const d = Math.abs(targetDx - cx);
      const improves = snappedX ? d < bestSnapXDist - 1e-5 : d <= bestSnapXDist + 0.005;
      if (improves && isValid(cx, by)) {
        bestSnapX = cx;
        bestSnapXDist = d;
        snappedX = true;
      }
    }
    bx = bestSnapX;

    let bestSnapY = by;
    let bestSnapYDist = Math.abs(targetDy - by);
    for (const cy of yCands) {
      if (cy < minDy - EDITOR_BOUND_EPS || cy > maxDy + EDITOR_BOUND_EPS) continue;
      if (Math.abs(cy - by) > snapTol) continue;
      const d = Math.abs(targetDy - cy);
      const improves = snappedY ? d < bestSnapYDist - 1e-5 : d <= bestSnapYDist + 0.005;
      if (improves && isValid(bx, cy)) {
        bestSnapY = cy;
        bestSnapYDist = d;
        snappedY = true;
      }
    }
    by = bestSnapY;

    return { x: bx, y: by, snappedX, snappedY };
  };

  // Pha 1: Đích hoàn toàn trống → chốt tức thì O(N)
  if (isValid(targetDx, targetDy)) {
    const cx = cleanCoord(targetDx);
    const cy = cleanCoord(targetDy);
    const base = isValid(cx, cy) ? { x: cx, y: cy } : { x: targetDx, y: targetDy };
    // Hít nhẹ nếu sát mép tấm hoặc khe phôi < 0.15 mm (không ảnh hưởng bước đẩy tinh 1 mm)
    const snapped = exactSnapAxis(base.x, base.y, 0.15);
    return {
      dx: cleanCoord(snapped.x),
      dy: cleanCoord(snapped.y),
      collided: clampedToBounds,
      clampedToBounds,
      snappedEdgeX: snapped.snappedX || Math.abs(snapped.x - minDx) < 1e-3 || Math.abs(snapped.x - maxDx) < 1e-3,
      snappedEdgeY: snapped.snappedY || Math.abs(snapped.y - minDy) < 1e-3 || Math.abs(snapped.y - maxDy) < 1e-3,
    };
  }

  // Nếu cả vị trí xuất phát lẫn (0,0) đều không hợp lệ thì giữ yên
  const hasValidFrom = Boolean(fromValid && isValid(fromValid.dx, fromValid.dy));
  if (!hasValidFrom && !isValid(0, 0)) {
    return {
      dx: 0,
      dy: 0,
      collided: true,
      clampedToBounds,
      snappedEdgeX: false,
      snappedEdgeY: false,
    };
  }

  // Pha 2: Nhị phân tinh 20 vòng + trượt mượt dọc 2 trục
  const bisectMove = (
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    iters = 20,
  ): { x: number; y: number } => {
    if (Math.hypot(toX - fromX, toY - fromY) < 1e-4) {
      return { x: fromX, y: fromY };
    }
    if (isValid(toX, toY)) {
      return { x: toX, y: toY };
    }
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < iters; i++) {
      const mid = (lo + hi) * 0.5;
      const mx = fromX + (toX - fromX) * mid;
      const my = fromY + (toY - fromY) * mid;
      if (isValid(mx, my)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return {
      x: fromX + (toX - fromX) * lo,
      y: fromY + (toY - fromY) * lo,
    };
  };

  const origins: Array<{ x: number; y: number }> = [];
  if (hasValidFrom && fromValid) {
    origins.push({ x: fromValid.dx, y: fromValid.dy });
  }
  if (isValid(0, 0)) {
    origins.push({ x: 0, y: 0 });
  }

  let best = origins[0];
  let bestDist = Math.hypot(targetDx - best.x, targetDy - best.y);

  const consider = (pt: { x: number; y: number }) => {
    const d = Math.hypot(targetDx - pt.x, targetDy - pt.y);
    if (d < bestDist - 1e-5) {
      bestDist = d;
      best = pt;
    }
  };

  for (const orig of origins) {
    const p0 = bisectMove(orig.x, orig.y, targetDx, targetDy);
    const p1 = bisectMove(p0.x, p0.y, targetDx, p0.y);
    const p2 = bisectMove(p1.x, p1.y, p1.x, targetDy);

    const q1 = bisectMove(p0.x, p0.y, p0.x, targetDy);
    const q2 = bisectMove(q1.x, q1.y, targetDx, q1.y);

    const r1 = bisectMove(orig.x, orig.y, targetDx, orig.y);
    const r2 = bisectMove(r1.x, r1.y, r1.x, targetDy);

    const s1 = bisectMove(orig.x, orig.y, orig.x, targetDy);
    const s2 = bisectMove(s1.x, s1.y, targetDx, s1.y);

    for (const c of [p2, q2, r2, s2, p0]) {
      consider(c);
    }
  }

  // Pha 3: Áp sát tiếp xúc chính xác tới khe `0 mm` (Cắt Trùng Đường) / `gap` mm / mép tấm
  const snapped = exactSnapAxis(best.x, best.y, 0.5);
  const finalX = cleanCoord(snapped.x);
  const finalY = cleanCoord(snapped.y);

  if (isValid(finalX, finalY)) {
    return {
      dx: finalX,
      dy: finalY,
      collided: true,
      clampedToBounds,
      snappedEdgeX: snapped.snappedX || Math.abs(finalX - minDx) < 1e-3 || Math.abs(finalX - maxDx) < 1e-3,
      snappedEdgeY: snapped.snappedY || Math.abs(finalY - minDy) < 1e-3 || Math.abs(finalY - maxDy) < 1e-3,
    };
  }
  return {
    dx: best.x,
    dy: best.y,
    collided: true,
    clampedToBounds,
    snappedEdgeX: false,
    snappedEdgeY: false,
  };
}

/** Bí danh tương thích ngược */
export const resolveHardCollisionTranslate = resolveConstrainedTranslation;

/** Chốt dịch chuyển vào phiên Chỉnh sửa 2D, đẩy lịch sử Hoàn tác và tự cập nhật X_end & tôn thừa */
export function commitTranslateInSession(
  session: NestingEditSession,
  selectedUids: string[],
  desiredDx: number,
  desiredDy: number,
  fromValid?: { dx: number; dy: number },
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để dịch chuyển.' };
  }

  const resolved = resolveConstrainedTranslation(
    sheet,
    selectedUids,
    desiredDx,
    desiredDy,
    session.config,
    fromValid,
  );
  if (Math.hypot(resolved.dx, resolved.dy) < 1e-4) {
    return {
      ok: false,
      session,
      reason: resolved.clampedToBounds
        ? 'Phôi đã chạm mép khổ tôn.'
        : 'Phôi đã chạm khe an toàn với phôi kế bên.',
    };
  }

  const selSet = new Set(selectedUids);
  const movedParts = sheet.parts.map((p) =>
    selSet.has(p.placement.uid) ? translateEditorPartState(p, resolved.dx, resolved.dy) : p,
  );
  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...sheet,
      parts: movedParts,
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );

  const nextSheets = session.current.sheets.map((s, idx) =>
    idx === session.current.activeSheetIdx ? updatedSheet : s,
  );
  const nextSession = pushUndoSnapshot(session, {
    ...session.current,
    sheets: nextSheets,
  });
  return { ok: true, session: nextSession };
}

/**
 * Tự động hít góc về các mốc chuẩn bội 45° (`0° / 45° / 90° / 135° / 180° / 225° / 270° / 315°`)
 * khi góc tuyệt đối nằm trong vùng `±5°`; giữ phím `Alt` (`disableSnap = true`) để xoay tự do không hít.
 */
export function snapEditorAngle45(
  rawDeltaDeg: number,
  baseAngleDeg: number,
  disableSnap = false,
): AngleSnapResult {
  const rawAbs = normalizeEditorAngleDeg(baseAngleDeg + rawDeltaDeg);
  if (!disableSnap) {
    let bestMark: number | null = null;
    let bestSignedDiff = 0;
    let bestAbsDiff = Infinity;
    for (const mark of SNAP_ANGLES_45) {
      const diff = ((mark - rawAbs + 540) % 360) - 180;
      const absDiff = Math.abs(diff);
      if (absDiff <= SNAP_TOLERANCE_DEG + 1e-6 && absDiff < bestAbsDiff) {
        bestAbsDiff = absDiff;
        bestSignedDiff = diff;
        bestMark = mark;
      }
    }
    if (bestMark !== null) {
      return {
        deltaDeg: roundAngle01(rawDeltaDeg + bestSignedDiff),
        targetAbsDeg: bestMark,
        snapped: true,
        snappedMarkDeg: bestMark,
      };
    }
  }

  const roundedDelta = roundAngle01(rawDeltaDeg);
  const targetAbsDeg = normalizeEditorAngleDeg(roundAngle01(baseAngleDeg + roundedDelta));
  return {
    deltaDeg: roundedDelta,
    targetAbsDeg,
    snapped: false,
    snappedMarkDeg: null,
  };
}

/**
 * Giải va chạm cứng 60 FPS khi xoay mượt giữ chuột phải quanh `pivot`:
 * - Quét liên tục bước thô 1.5° từ `prevValidDeltaDeg` để chống nhảy xuyên phôi tĩnh khi vung chuột nhanh.
 * - Khi gặp cản (mép tấm tôn hoặc phôi tĩnh theo đúng khe `0 mm` / `gap` mm), tinh chỉnh nhị phân về đúng bước `0.1°`
 *   sao cho góc trả về luôn hợp lệ và bước tiếp theo `+0.1°` chạm cản.
 */
export function resolveConstrainedRotation(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  desiredDeltaDeg: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
  options?: {
    pivot?: { x: number; y: number };
    prevValidDeltaDeg?: number;
    stepDeg?: number;
  },
): ConstrainedRotateResult {
  const pivot = options?.pivot ?? computeSelectionPivot(sheet, selectedUids) ?? { x: 0, y: 0 };
  if (selectedUids.length === 0) {
    return {
      appliedDeltaDeg: 0,
      targetAbsDeg: 0,
      pivot,
      collided: false,
      clampedToBounds: false,
    };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) movingParts.push(p);
    else staticParts.push(p);
  }
  if (movingParts.length === 0) {
    return {
      appliedDeltaDeg: 0,
      targetAbsDeg: 0,
      pivot,
      collided: false,
      clampedToBounds: false,
    };
  }

  const baseAngle = movingParts[0].placement.rotationDeg;
  const stepDeg = Math.max(0.05, options?.stepDeg ?? ROTATE_COLLISION_STEP_DEG);

  const checkAngle = (deltaDeg: number): { valid: boolean; outOfBounds: boolean } => {
    for (const mp of movingParts) {
      const rotOuter = rotatePtsAround(mp.outerPts, pivot.x, pivot.y, deltaDeg);
      const rotBox = computePolygonPointsBBox(rotOuter);
      if (
        rotBox.minX < -EDITOR_BOUND_EPS ||
        rotBox.minY < -EDITOR_BOUND_EPS ||
        rotBox.maxX > sheet.sheetLength + EDITOR_BOUND_EPS ||
        rotBox.maxY > sheet.sheetWidth + EDITOR_BOUND_EPS
      ) {
        return { valid: false, outOfBounds: true };
      }
      const rotInner = mp.innerHolePts
        ? rotatePtsAround(mp.innerHolePts, pivot.x, pivot.y, deltaDeg)
        : null;
      const nextAng = normalizeEditorAngleDeg(mp.placement.rotationDeg + deltaDeg);
      const nextCoEdge = mp.baseCoEdgeCapable && isOrthogonalEditorAngle(nextAng);

      for (const sp of staticParts) {
        if (rotatedPairCollidesWithGap(rotOuter, rotInner, rotBox, nextCoEdge, sp, config)) {
          return { valid: false, outOfBounds: false };
        }
      }
    }
    return { valid: true, outOfBounds: false };
  };

  let startDelta = options?.prevValidDeltaDeg ?? 0;
  if (!checkAngle(startDelta).valid) {
    startDelta = 0;
    if (!checkAngle(0).valid) {
      return {
        appliedDeltaDeg: 0,
        targetAbsDeg: normalizeEditorAngleDeg(baseAngle),
        pivot,
        collided: true,
        clampedToBounds: false,
      };
    }
  }

  const span = desiredDeltaDeg - startDelta;
  if (Math.abs(span) < 1e-4) {
    const clean = roundAngle01(startDelta);
    return {
      appliedDeltaDeg: clean,
      targetAbsDeg: normalizeEditorAngleDeg(baseAngle + clean),
      pivot,
      collided: false,
      clampedToBounds: false,
    };
  }

  const dir = span >= 0 ? 1 : -1;
  const coarseStep = 1.5;
  const numSteps = Math.max(1, Math.ceil(Math.abs(span) / coarseStep));
  let lastGood = startDelta;
  let firstBad: number | null = null;
  let badOutOfBounds = false;

  for (let i = 1; i <= numSteps; i++) {
    const cand = i === numSteps ? desiredDeltaDeg : startDelta + (span * i) / numSteps;
    const chk = checkAngle(cand);
    if (chk.valid) {
      lastGood = cand;
    } else {
      firstBad = cand;
      badOutOfBounds = chk.outOfBounds;
      break;
    }
  }

  if (firstBad === null) {
    const quantized = Math.round(desiredDeltaDeg / stepDeg) * stepDeg;
    const clean = roundAngle01(quantized);
    const applied = checkAngle(clean).valid ? clean : roundAngle01(lastGood);
    return {
      appliedDeltaDeg: applied,
      targetAbsDeg: normalizeEditorAngleDeg(baseAngle + applied),
      pivot,
      collided: false,
      clampedToBounds: false,
    };
  }

  // Tinh chỉnh nhị phân về đúng bước `stepDeg` (0.1°)
  let lo = lastGood;
  let hi = firstBad;
  for (let iter = 0; iter < 8; iter++) {
    const mid = (lo + hi) * 0.5;
    const chk = checkAngle(mid);
    if (chk.valid) {
      lo = mid;
    } else {
      hi = mid;
      badOutOfBounds = chk.outOfBounds;
    }
    if (Math.abs(hi - lo) <= stepDeg * 0.2) break;
  }

  let quantized =
    dir > 0
      ? Math.floor(lo / stepDeg + 1e-6) * stepDeg
      : Math.ceil(lo / stepDeg - 1e-6) * stepDeg;
  quantized = roundAngle01(quantized);

  // Bảo đảm bước đã chọn hợp lệ và sát cản đúng trong phạm vi 0.1°
  if (!checkAngle(quantized).valid) {
    quantized = roundAngle01(quantized - dir * stepDeg);
    if (!checkAngle(quantized).valid) {
      quantized = roundAngle01(startDelta);
    }
  } else {
    const oneMore = roundAngle01(quantized + dir * stepDeg);
    if (
      (dir > 0 ? oneMore <= desiredDeltaDeg + 1e-6 : oneMore >= desiredDeltaDeg - 1e-6) &&
      checkAngle(oneMore).valid
    ) {
      quantized = oneMore;
    }
  }

  return {
    appliedDeltaDeg: quantized,
    targetAbsDeg: normalizeEditorAngleDeg(baseAngle + quantized),
    pivot,
    collided: true,
    clampedToBounds: badOutOfBounds,
  };
}

/**
 * Chốt phép xoay mượt giữ chuột phải quanh `pivot` vào phiên Chỉnh sửa 2D:
 * - Dựng hình học từ gốc `0°` khớp tuyệt đối SVG transform tạm (0 nhảy lệch).
 * - Kẹp vi sai dấu phẩy động (<= 0.01 mm) nếu sát 4 mép tấm để 100% qua kiểm định `nestingEngine.ts`.
 */
export function commitConstrainedRotationInSession(
  session: NestingEditSession,
  selectedUids: string[],
  desiredDeltaDeg: number,
  pivotOverride?: { x: number; y: number },
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }

  const pivot = pivotOverride ?? computeSelectionPivot(sheet, selectedUids);
  if (!pivot) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }

  const resolved = resolveConstrainedRotation(sheet, selectedUids, desiredDeltaDeg, session.config, {
    pivot,
    stepDeg: ROTATE_COLLISION_STEP_DEG,
  });

  if (Math.abs(resolved.appliedDeltaDeg) < 0.05) {
    return {
      ok: false,
      session,
      reason: resolved.clampedToBounds
        ? 'Phôi đã chạm mép khổ tôn, không thể xoay thêm.'
        : 'Phôi đã chạm khe an toàn với phôi kế bên.',
    };
  }

  const selSet = new Set(selectedUids);
  const staticParts: EditorPartState[] = [];
  const rawRotated: EditorPartState[] = [];
  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) {
      rawRotated.push(rotateEditorPartStateAround(p, pivot.x, pivot.y, resolved.appliedDeltaDeg));
    } else {
      staticParts.push(p);
    }
  }

  // Kẹp vi sai siêu nhỏ (<= 0.05 mm) nếu 1 đỉnh xoay chạm đúng ranh giới 0 / sheetLength / sheetWidth
  let microDx = 0;
  let microDy = 0;
  for (const rp of rawRotated) {
    if (rp.bbox.minX < 0 && -rp.bbox.minX <= 0.05) microDx = Math.max(microDx, -rp.bbox.minX);
    if (rp.bbox.maxX > sheet.sheetLength && rp.bbox.maxX - sheet.sheetLength <= 0.05) {
      microDx = Math.min(microDx, sheet.sheetLength - rp.bbox.maxX);
    }
    if (rp.bbox.minY < 0 && -rp.bbox.minY <= 0.05) microDy = Math.max(microDy, -rp.bbox.minY);
    if (rp.bbox.maxY > sheet.sheetWidth && rp.bbox.maxY - sheet.sheetWidth <= 0.05) {
      microDy = Math.min(microDy, sheet.sheetWidth - rp.bbox.maxY);
    }
  }

  const finalRotated =
    Math.abs(microDx) > 1e-6 || Math.abs(microDy) > 1e-6
      ? rawRotated.map((rp) => translateEditorPartState(rp, cleanCoord(microDx), cleanCoord(microDy)))
      : rawRotated;

  if (
    !isEditorGroupPositionValid(
      sheet.sheetLength,
      sheet.sheetWidth,
      finalRotated,
      staticParts,
      0,
      0,
      session.config,
    )
  ) {
    return {
      ok: false,
      session,
      reason: 'Vị trí sau khi xoay chạm biên hoặc phôi kế bên.',
    };
  }

  const rotMap = new Map(finalRotated.map((rp) => [rp.placement.uid, rp]));
  const nextParts = sheet.parts.map((p) => rotMap.get(p.placement.uid) ?? p);
  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...sheet,
      parts: nextParts,
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );

  const nextSheets = session.current.sheets.map((s, idx) =>
    idx === session.current.activeSheetIdx ? updatedSheet : s,
  );
  const nextSession = pushUndoSnapshot(session, {
    ...session.current,
    sheets: nextSheets,
  });
  return { ok: true, session: nextSession };
}

/** Kiểm tra chi tiết 1 nhóm phôi đã đặt tại (dx, dy) có vượt khổ hay đè phôi tĩnh nào không (dùng đúng 1 nguồn chân lý EDITOR_BOUND_EPS) */
function inspectGroupPlacementValidity(
  sheetLength: number,
  sheetWidth: number,
  movingParts: EditorPartState[],
  staticParts: EditorPartState[],
  dx: number,
  dy: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): { valid: boolean; outOfBounds: boolean; collidingPartUids: string[] } {
  let outOfBounds = false;
  const collidingSet = new Set<string>();
  for (const mp of movingParts) {
    const mBox = translateBBox(mp.bbox, dx, dy);
    if (
      mBox.minX < -EDITOR_BOUND_EPS ||
      mBox.minY < -EDITOR_BOUND_EPS ||
      mBox.maxX > sheetLength + EDITOR_BOUND_EPS ||
      mBox.maxY > sheetWidth + EDITOR_BOUND_EPS
    ) {
      outOfBounds = true;
    }
    for (const sp of staticParts) {
      if (pairCollidesWithGap(mp, dx, dy, mBox, sp, config)) {
        collidingSet.add(sp.placement.uid);
      }
    }
  }
  return {
    valid: !outOfBounds && collidingSet.size === 0,
    outOfBounds,
    collidingPartUids: Array.from(collidingSet),
  };
}

/**
 * Đánh giá kéo thả bóng mờ chuẩn CAMduct (60 FPS):
 * - Cho phép kéo tự do qua vật cản để đi tới vùng trống đích (không khựng cứng giữa đường).
 * - Tự hít nhẹ (`snapToleranceMm`, mặc định `10 mm`) vào 4 mép tấm và mép các phôi tĩnh lân cận đúng khe (`0 mm` hoặc `gap`).
 * - Dùng đúng 1 phép làm tròn `cleanCoord` và 1 nguồn chân lý `EDITOR_BOUND_EPS` với `commitCamductTranslationInSession`
 *   nên hễ `valid === true` (viền xanh) thì thả chuột chốt thành công 100%, không bao giờ bật mất.
 */
export function evaluateCamductTranslation(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  desiredDx: number,
  desiredDy: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
  options?: { snapToleranceMm?: number; disableSnap?: boolean },
): CamductTranslateEval {
  if (selectedUids.length === 0) {
    return {
      dx: 0,
      dy: 0,
      valid: true,
      outOfBounds: false,
      collidingPartUids: [],
      snappedEdgeX: false,
      snappedEdgeY: false,
    };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;

  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) {
      movingParts.push(p);
      if (p.bbox.minX < gMinX) gMinX = p.bbox.minX;
      if (p.bbox.minY < gMinY) gMinY = p.bbox.minY;
      if (p.bbox.maxX > gMaxX) gMaxX = p.bbox.maxX;
      if (p.bbox.maxY > gMaxY) gMaxY = p.bbox.maxY;
    } else {
      staticParts.push(p);
    }
  }

  if (movingParts.length === 0) {
    return {
      dx: 0,
      dy: 0,
      valid: true,
      outOfBounds: false,
      collidingPartUids: [],
      snappedEdgeX: false,
      snappedEdgeY: false,
    };
  }

  let curDx = cleanCoord(desiredDx);
  let curDy = cleanCoord(desiredDy);
  let snappedEdgeX = false;
  let snappedEdgeY = false;

  const snapTol = options?.disableSnap ? 0 : Math.max(0, options?.snapToleranceMm ?? 10);
  if (snapTol > 1e-4) {
    const minDx = cleanCoord(-gMinX);
    const maxDx = cleanCoord(sheet.sheetLength - gMaxX);
    const minDy = cleanCoord(-gMinY);
    const maxDy = cleanCoord(sheet.sheetWidth - gMaxY);

    const xCands = new Set<number>([minDx, maxDx]);
    const yCands = new Set<number>([minDy, maxDy]);
    for (const mp of movingParts) {
      for (const sp of staticParts) {
        const reqGap = resolveEditorPartGap(mp.placement, sp.placement, config);
        // Ứng viên hít trục X khi dải Y sát nhau hoặc trùng chiếu
        if (
          mp.bbox.maxY + curDy + reqGap + snapTol + 2 >= sp.bbox.minY &&
          sp.bbox.maxY + reqGap + snapTol + 2 >= mp.bbox.minY + curDy
        ) {
          xCands.add(cleanCoord(sp.bbox.maxX + reqGap - mp.bbox.minX));
          xCands.add(cleanCoord(sp.bbox.minX - reqGap - mp.bbox.maxX));
          xCands.add(cleanCoord(sp.bbox.minX - mp.bbox.minX));
          xCands.add(cleanCoord(sp.bbox.maxX - mp.bbox.maxX));
        }
        // Ứng viên hít trục Y khi dải X sát nhau hoặc trùng chiếu
        if (
          mp.bbox.maxX + curDx + reqGap + snapTol + 2 >= sp.bbox.minX &&
          sp.bbox.maxX + reqGap + snapTol + 2 >= mp.bbox.minX + curDx
        ) {
          yCands.add(cleanCoord(sp.bbox.maxY + reqGap - mp.bbox.minY));
          yCands.add(cleanCoord(sp.bbox.minY - reqGap - mp.bbox.maxY));
          yCands.add(cleanCoord(sp.bbox.minY - mp.bbox.minY));
          yCands.add(cleanCoord(sp.bbox.maxY - mp.bbox.maxY));
        }
      }
    }

    const nearXs = Array.from(xCands)
      .filter((cx) => Math.abs(cx - curDx) <= snapTol)
      .sort((a, b) => Math.abs(a - curDx) - Math.abs(b - curDx))
      .slice(0, 6);
    const nearYs = Array.from(yCands)
      .filter((cy) => Math.abs(cy - curDy) <= snapTol)
      .sort((a, b) => Math.abs(a - curDy) - Math.abs(b - curDy))
      .slice(0, 6);

    // Ưu tiên hít đồng thời cả 2 trục (X, Y) hợp lệ trước khi xét hít 1 trục (tránh đã sát X=0 làm bỏ qua hít mép Y)
    let bestValid: { x: number; y: number; sx: boolean; sy: boolean; rank: number; dist: number } | null = null;
    const xOpts = [{ val: curDx, sn: false }, ...nearXs.map((val) => ({ val, sn: true }))];
    const yOpts = [{ val: curDy, sn: false }, ...nearYs.map((val) => ({ val, sn: true }))];
    for (const xo of xOpts) {
      for (const yo of yOpts) {
        if (!xo.sn && !yo.sn) continue;
        if (
          isEditorGroupPositionValid(
            sheet.sheetLength,
            sheet.sheetWidth,
            movingParts,
            staticParts,
            xo.val,
            yo.val,
            config,
          )
        ) {
          const rank = xo.sn && yo.sn ? 0 : 1;
          const dist = Math.hypot(xo.val - curDx, yo.val - curDy);
          if (
            !bestValid ||
            rank < bestValid.rank ||
            (rank === bestValid.rank && dist < bestValid.dist - 1e-4)
          ) {
            bestValid = { x: xo.val, y: yo.val, sx: xo.sn, sy: yo.sn, rank, dist };
          }
        }
      }
    }

    if (bestValid) {
      curDx = cleanCoord(bestValid.x);
      curDy = cleanCoord(bestValid.y);
      snappedEdgeX = bestValid.sx;
      snappedEdgeY = bestValid.sy;
    } else {
      if (nearXs.length > 0 && Math.abs(nearXs[0] - curDx) <= Math.min(3, snapTol)) {
        curDx = cleanCoord(nearXs[0]);
        snappedEdgeX = true;
      }
      if (nearYs.length > 0 && Math.abs(nearYs[0] - curDy) <= Math.min(3, snapTol)) {
        curDy = cleanCoord(nearYs[0]);
        snappedEdgeY = true;
      }
    }
  }

  const check = inspectGroupPlacementValidity(
    sheet.sheetLength,
    sheet.sheetWidth,
    movingParts,
    staticParts,
    curDx,
    curDy,
    config,
  );
  return {
    dx: curDx,
    dy: curDy,
    valid: check.valid,
    outOfBounds: check.outOfBounds,
    collidingPartUids: check.collidingPartUids,
    snappedEdgeX,
    snappedEdgeY,
  };
}

/**
 * Chốt phép kéo thả bóng mờ chuẩn CAMduct theo đúng tọa độ `(dx, dy)` đã đánh giá:
 * - Dùng chung 1 nguồn kiểm định với `evaluateCamductTranslation` → viền xanh chốt thành công 100%, viền đỏ trả về gốc.
 */
export function commitCamductTranslationInSession(
  session: NestingEditSession,
  selectedUids: string[],
  dx: number,
  dy: number,
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để dịch chuyển.' };
  }

  const cleanDx = cleanCoord(dx);
  const cleanDy = cleanCoord(dy);
  if (Math.hypot(cleanDx, cleanDy) < 1e-4) {
    return { ok: false, session };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) movingParts.push(p);
    else staticParts.push(p);
  }
  if (movingParts.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để dịch chuyển.' };
  }

  const check = inspectGroupPlacementValidity(
    sheet.sheetLength,
    sheet.sheetWidth,
    movingParts,
    staticParts,
    cleanDx,
    cleanDy,
    session.config,
  );
  if (!check.valid) {
    return {
      ok: false,
      session,
      reason: check.outOfBounds
        ? 'Vị trí thả vượt khổ tôn, đã trả phôi về vị trí gốc.'
        : 'Vị trí thả đè phôi hoặc chưa đủ khe cắt, đã trả phôi về vị trí gốc.',
    };
  }

  const movedParts = sheet.parts.map((p) =>
    selSet.has(p.placement.uid) ? translateEditorPartState(p, cleanDx, cleanDy) : p,
  );
  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...sheet,
      parts: movedParts,
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );
  const nextSheets = session.current.sheets.map((s, idx) =>
    idx === session.current.activeSheetIdx ? updatedSheet : s,
  );
  const nextSession = pushUndoSnapshot(session, {
    ...session.current,
    sheets: nextSheets,
  });
  return { ok: true, session: nextSession };
}

/** Dựng trực tiếp nhóm phôi xoay ở góc `deltaDeg` quanh `pivot` kèm kẹp vi sai `<= 0.05 mm` (1 nguồn chân lý cho preview & commit CAMduct) */
function buildCamductRotatedGroup(
  sheet: EditorSheetDraft,
  movingParts: EditorPartState[],
  pivot: { x: number; y: number },
  deltaDeg: number,
): { finalRotated: EditorPartState[]; microDx: number; microDy: number } {
  const rawRotated = movingParts.map((p) =>
    rotateEditorPartStateAround(p, pivot.x, pivot.y, deltaDeg),
  );
  let microDx = 0;
  let microDy = 0;
  for (const rp of rawRotated) {
    if (rp.bbox.minX < 0 && -rp.bbox.minX <= 0.05) microDx = Math.max(microDx, -rp.bbox.minX);
    if (rp.bbox.maxX > sheet.sheetLength && rp.bbox.maxX - sheet.sheetLength <= 0.05) {
      microDx = Math.min(microDx, sheet.sheetLength - rp.bbox.maxX);
    }
    if (rp.bbox.minY < 0 && -rp.bbox.minY <= 0.05) microDy = Math.max(microDy, -rp.bbox.minY);
    if (rp.bbox.maxY > sheet.sheetWidth && rp.bbox.maxY - sheet.sheetWidth <= 0.05) {
      microDy = Math.min(microDy, sheet.sheetWidth - rp.bbox.maxY);
    }
  }
  const cMicroDx = Math.abs(microDx) > 1e-6 ? cleanCoord(microDx) : 0;
  const cMicroDy = Math.abs(microDy) > 1e-6 ? cleanCoord(microDy) : 0;
  const finalRotated =
    cMicroDx !== 0 || cMicroDy !== 0
      ? rawRotated.map((rp) => translateEditorPartState(rp, cMicroDx, cMicroDy))
      : rawRotated;
  return { finalRotated, microDx: cMicroDx, microDy: cMicroDy };
}

/**
 * Đánh giá xoay mượt bóng mờ chuẩn CAMduct (60 FPS):
 * - Tự hít các mốc bội `45°` trong vùng `±5°` (tắt khi giữ `Alt` sống).
 * - Cho phép xoay mượt xuyên qua vật cản tới góc đích hợp lệ (không khựng giữa đường).
 * - Dựng trực tiếp bằng đúng hàm `buildCamductRotatedGroup` và kiểm bằng `EDITOR_BOUND_EPS` → đồng bộ tuyệt đối với `commitCamductRotationInSession`.
 */
export function evaluateCamductRotation(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  rawDeltaDeg: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
  options?: {
    pivot?: { x: number; y: number };
    disableSnap?: boolean;
  },
): CamductRotateEval {
  const pivot = options?.pivot ?? computeSelectionPivot(sheet, selectedUids) ?? { x: 0, y: 0 };
  if (selectedUids.length === 0) {
    return {
      deltaDeg: 0,
      targetAbsDeg: 0,
      snapped: false,
      snappedMarkDeg: null,
      pivot,
      valid: true,
      outOfBounds: false,
      collidingPartUids: [],
      microDx: 0,
      microDy: 0,
    };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) movingParts.push(p);
    else staticParts.push(p);
  }
  if (movingParts.length === 0) {
    return {
      deltaDeg: 0,
      targetAbsDeg: 0,
      snapped: false,
      snappedMarkDeg: null,
      pivot,
      valid: true,
      outOfBounds: false,
      collidingPartUids: [],
      microDx: 0,
      microDy: 0,
    };
  }

  const baseAngle = movingParts[0].placement.rotationDeg;
  const snap = snapEditorAngle45(rawDeltaDeg, baseAngle, Boolean(options?.disableSnap));
  const { finalRotated, microDx, microDy } = buildCamductRotatedGroup(
    sheet,
    movingParts,
    pivot,
    snap.deltaDeg,
  );
  const check = inspectGroupPlacementValidity(
    sheet.sheetLength,
    sheet.sheetWidth,
    finalRotated,
    staticParts,
    0,
    0,
    config,
  );

  return {
    deltaDeg: snap.deltaDeg,
    targetAbsDeg: snap.targetAbsDeg,
    snapped: snap.snapped,
    snappedMarkDeg: snap.snappedMarkDeg,
    pivot,
    valid: check.valid,
    outOfBounds: check.outOfBounds,
    collidingPartUids: check.collidingPartUids,
    microDx,
    microDy,
  };
}

/**
 * Chốt phép xoay mượt bóng mờ chuẩn CAMduct tại góc `deltaDeg` quanh `pivot`:
 * - Dùng CHUNG `buildCamductRotatedGroup` + `inspectGroupPlacementValidity` với `evaluateCamductRotation`
 *   nên viền xanh cam kết chốt thành công 100% (0 nhảy góc, 0 bật mất), viền đỏ trả êm về vị trí gốc.
 */
export function commitCamductRotationInSession(
  session: NestingEditSession,
  selectedUids: string[],
  deltaDeg: number,
  pivotOverride?: { x: number; y: number },
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }
  const pivot = pivotOverride ?? computeSelectionPivot(sheet, selectedUids);
  if (!pivot) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }
  const cleanDelta = roundAngle01(deltaDeg);
  if (Math.abs(cleanDelta) < 0.05) {
    return { ok: false, session };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const staticParts: EditorPartState[] = [];
  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) movingParts.push(p);
    else staticParts.push(p);
  }
  if (movingParts.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }

  const { finalRotated } = buildCamductRotatedGroup(sheet, movingParts, pivot, cleanDelta);
  const check = inspectGroupPlacementValidity(
    sheet.sheetLength,
    sheet.sheetWidth,
    finalRotated,
    staticParts,
    0,
    0,
    session.config,
  );
  if (!check.valid) {
    return {
      ok: false,
      session,
      reason: check.outOfBounds
        ? 'Góc xoay vượt khổ tôn, đã trả phôi về vị trí gốc.'
        : 'Góc xoay đè phôi hoặc chưa đủ khe cắt, đã trả phôi về vị trí gốc.',
    };
  }

  const rotMap = new Map(finalRotated.map((rp) => [rp.placement.uid, rp]));
  const nextParts = sheet.parts.map((p) => rotMap.get(p.placement.uid) ?? p);
  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...sheet,
      parts: nextParts,
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );
  const nextSheets = session.current.sheets.map((s, idx) =>
    idx === session.current.activeSheetIdx ? updatedSheet : s,
  );
  const nextSession = pushUndoSnapshot(session, {
    ...session.current,
    sheets: nextSheets,
  });
  return { ok: true, session: nextSession };
}

/**
 * Xem trước phép xoay nhanh theo nút (`90°`, `180°`, góc nhập tay) quanh tâm nhóm:
 * - Tự kẹp vào trong khổ tôn nếu xoay gần mép.
 * - Thử đẩy nhẹ cục bộ nếu vừa xoay chạm góc phôi kế bên; chặn cứng nếu không còn chỗ trống.
 */
export function previewRotateSelectionInSheet(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  deltaAngleDeg: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): RotatePreviewResult {
  const center = computeSelectionPivot(sheet, selectedUids);
  if (!center || selectedUids.length === 0) {
    return {
      ok: false,
      deltaDeg: deltaAngleDeg,
      center: { x: 0, y: 0 },
      rotatedParts: [],
      shiftX: 0,
      shiftY: 0,
      reason: 'Chưa chọn phôi nào để xoay.',
    };
  }

  const selSet = new Set(selectedUids);
  const staticParts: EditorPartState[] = [];
  const rawRotated: EditorPartState[] = [];
  let rMinX = Infinity;
  let rMinY = Infinity;
  let rMaxX = -Infinity;
  let rMaxY = -Infinity;

  for (const p of sheet.parts) {
    if (selSet.has(p.placement.uid)) {
      const rp = rotateEditorPartStateAround(p, center.x, center.y, deltaAngleDeg);
      rawRotated.push(rp);
      if (rp.bbox.minX < rMinX) rMinX = rp.bbox.minX;
      if (rp.bbox.minY < rMinY) rMinY = rp.bbox.minY;
      if (rp.bbox.maxX > rMaxX) rMaxX = rp.bbox.maxX;
      if (rp.bbox.maxY > rMaxY) rMaxY = rp.bbox.maxY;
    } else {
      staticParts.push(p);
    }
  }

  const rotW = rMaxX - rMinX;
  const rotH = rMaxY - rMinY;
  if (rotW > sheet.sheetLength + EDITOR_BOUND_EPS || rotH > sheet.sheetWidth + EDITOR_BOUND_EPS) {
    return {
      ok: false,
      deltaDeg: deltaAngleDeg,
      center,
      rotatedParts: [],
      shiftX: 0,
      shiftY: 0,
      reason: 'Phôi sau khi xoay vượt quá khổ tôn hiện tại.',
    };
  }

  let baseShiftX = 0;
  let baseShiftY = 0;
  if (rMinX < 0) baseShiftX = -rMinX;
  else if (rMaxX > sheet.sheetLength) baseShiftX = sheet.sheetLength - rMaxX;
  if (rMinY < 0) baseShiftY = -rMinY;
  else if (rMaxY > sheet.sheetWidth) baseShiftY = sheet.sheetWidth - rMaxY;

  const minShiftX = -rMinX;
  const maxShiftX = sheet.sheetLength - rMaxX;
  const minShiftY = -rMinY;
  const maxShiftY = sheet.sheetWidth - rMaxY;

  const tryShift = (sx: number, sy: number): boolean => {
    if (sx < minShiftX - EDITOR_BOUND_EPS || sx > maxShiftX + EDITOR_BOUND_EPS) return false;
    if (sy < minShiftY - EDITOR_BOUND_EPS || sy > maxShiftY + EDITOR_BOUND_EPS) return false;
    return isEditorGroupPositionValid(
      sheet.sheetLength,
      sheet.sheetWidth,
      rawRotated,
      staticParts,
      sx,
      sy,
      config,
    );
  };

  if (tryShift(baseShiftX, baseShiftY)) {
    const sx = cleanCoord(baseShiftX);
    const sy = cleanCoord(baseShiftY);
    const finalRotated = rawRotated.map((rp) => translateEditorPartState(rp, sx, sy));
    return {
      ok: true,
      deltaDeg: deltaAngleDeg,
      center,
      rotatedParts: finalRotated,
      shiftX: sx,
      shiftY: sy,
    };
  }

  const radii = [Math.max(1, config.gap), 5, 12, 25, 45, 75, 110];
  const dirs: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];

  for (const r of radii) {
    for (const [ux, uy] of dirs) {
      const sx = cleanCoord(Math.max(minShiftX, Math.min(maxShiftX, baseShiftX + ux * r)));
      const sy = cleanCoord(Math.max(minShiftY, Math.min(maxShiftY, baseShiftY + uy * r)));
      if (tryShift(sx, sy)) {
        const finalRotated = rawRotated.map((rp) => translateEditorPartState(rp, sx, sy));
        return {
          ok: true,
          deltaDeg: deltaAngleDeg,
          center,
          rotatedParts: finalRotated,
          shiftX: sx,
          shiftY: sy,
        };
      }
    }
  }

  return {
    ok: false,
    deltaDeg: deltaAngleDeg,
    center,
    rotatedParts: [],
    shiftX: 0,
    shiftY: 0,
    reason: 'Không đủ chỗ trống để xoay mà không đè phôi khác.',
  };
}

/** Chốt xoay nhanh theo nút (`90°` / `180°` / góc nhập) quanh tâm nhóm, lưu lịch sử & cập nhật X_end */
export function commitRotateInSession(
  session: NestingEditSession,
  selectedUids: string[],
  deltaAngleDeg: number,
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để xoay.' };
  }

  const preview = previewRotateSelectionInSheet(sheet, selectedUids, deltaAngleDeg, session.config);
  if (!preview.ok) {
    return { ok: false, session, reason: preview.reason };
  }

  const rotMap = new Map(preview.rotatedParts.map((rp) => [rp.placement.uid, rp]));
  const nextParts = sheet.parts.map((p) => rotMap.get(p.placement.uid) ?? p);
  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...sheet,
      parts: nextParts,
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );

  const nextSheets = session.current.sheets.map((s, idx) =>
    idx === session.current.activeSheetIdx ? updatedSheet : s,
  );
  const nextSession = pushUndoSnapshot(session, {
    ...session.current,
    sheets: nextSheets,
  });
  return { ok: true, session: nextSession };
}

/** Chọn các phôi có hộp bao giao với vùng quét chữ nhật (hệ tọa độ CAD mm) */
export function selectPartsInMarquee(
  sheet: EditorSheetDraft,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string[] {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const out: string[] = [];
  for (const p of sheet.parts) {
    if (
      p.bbox.maxX >= minX &&
      p.bbox.minX <= maxX &&
      p.bbox.maxY >= minY &&
      p.bbox.minY <= maxY
    ) {
      out.push(p.placement.uid);
    }
  }
  return out;
}

/** Đổi danh sách phôi đang chọn (không ghi vào undoStack) */
export function setEditorSelection(
  session: NestingEditSession,
  selectedUids: string[],
): NestingEditSession {
  return {
    ...session,
    current: {
      ...session.current,
      selectedUids,
    },
  };
}

/**
 * Đổi tấm đang xem trong phiên Chỉnh sửa 2D:
 * - Tự đảm bảo nhóm độ dày của tấm vừa mở luôn có sẵn đúng 1 `Tấm chờ` ở cuối nhóm,
 *   và dọn gọn `Tấm chờ` rỗng thuộc nhóm độ dày khác.
 */
export function setEditorActiveSheetIdx(
  session: NestingEditSession,
  nextIdx: number,
): NestingEditSession {
  const sheets = session.current.sheets;
  if (sheets.length === 0) return session;
  const clamped = Math.max(0, Math.min(sheets.length - 1, nextIdx));
  const target = sheets[clamped];
  const updatedSheets = ensureStagingSheetForThickness(sheets, target.thickness, session.config);
  const resolvedIdx = Math.max(
    0,
    updatedSheets.findIndex((s) => s.draftId === target.draftId),
  );
  return {
    ...session,
    current: {
      ...session.current,
      sheets: updatedSheets,
      activeSheetIdx: resolvedIdx,
      selectedUids: [],
    },
  };
}

/** Tìm vị trí hợp lệ trên `targetSheet` để thả 1 phôi đơn lẻ (quét góc tôn thừa + góc phôi tĩnh + lưới thô) */
function findSpotForSinglePartOnSheet(
  targetSheet: EditorSheetDraft,
  staticParts: EditorPartState[],
  basePart: EditorPartState,
  config: NestingSheetConfig,
): EditorPartState | null {
  const makeNormalizedRotated = (deltaDeg: number): EditorPartState => {
    const cx = (basePart.bbox.minX + basePart.bbox.maxX) / 2;
    const cy = (basePart.bbox.minY + basePart.bbox.maxY) / 2;
    const rot = deltaDeg === 0 ? basePart : rotateEditorPartStateAround(basePart, cx, cy, deltaDeg);
    return translateEditorPartState(rot, -rot.bbox.minX, -rot.bbox.minY);
  };

  const existingMaxX = staticParts.reduce((m, p) => Math.max(m, p.bbox.maxX), 0);
  const gapVal = Math.max(0, config.gap);
  let bestCandidate: { part: EditorPartState; score: number } | null = null;

  for (const deltaDeg of [0, 90]) {
    const norm = makeNormalizedRotated(deltaDeg);
    const pw = norm.bbox.maxX - norm.bbox.minX;
    const ph = norm.bbox.maxY - norm.bbox.minY;
    if (pw > targetSheet.sheetLength + EDITOR_BOUND_EPS || ph > targetSheet.sheetWidth + EDITOR_BOUND_EPS) {
      continue;
    }

    const xs = new Set<number>([0, cleanCoord(Math.max(0, targetSheet.sheetLength - pw))]);
    const ys = new Set<number>([0, cleanCoord(Math.max(0, targetSheet.sheetWidth - ph))]);

    for (const rem of targetSheet.remnantPlan.remnants) {
      xs.add(cleanCoord(rem.x));
      ys.add(cleanCoord(rem.y));
    }

    const gapOffsets = config.coEdge && norm.placement.coEdgeEligible ? [0, gapVal] : [gapVal];
    for (const sp of staticParts) {
      xs.add(cleanCoord(sp.bbox.minX));
      ys.add(cleanCoord(sp.bbox.minY));
      for (const g of gapOffsets) {
        xs.add(cleanCoord(sp.bbox.maxX + g));
        ys.add(cleanCoord(sp.bbox.maxY + g));
        const leftX = sp.bbox.minX - g - pw;
        if (leftX >= 0) xs.add(cleanCoord(leftX));
        const botY = sp.bbox.minY - g - ph;
        if (botY >= 0) ys.add(cleanCoord(botY));
      }
    }

    const stepX = Math.max(40, Math.min(120, Math.floor(targetSheet.sheetLength / 24)));
    const stepY = Math.max(30, Math.min(80, Math.floor(targetSheet.sheetWidth / 16)));
    for (let gx = 0; gx <= targetSheet.sheetLength - pw; gx += stepX) xs.add(gx);
    for (let gy = 0; gy <= targetSheet.sheetWidth - ph; gy += stepY) ys.add(gy);

    const sortedXs = Array.from(xs)
      .filter((x) => x >= -EDITOR_BOUND_EPS && x + pw <= targetSheet.sheetLength + EDITOR_BOUND_EPS)
      .sort((a, b) => a - b);
    const sortedYs = Array.from(ys)
      .filter((y) => y >= -EDITOR_BOUND_EPS && y + ph <= targetSheet.sheetWidth + EDITOR_BOUND_EPS)
      .sort((a, b) => a - b);

    for (const cx of sortedXs) {
      const clampedX = Math.max(0, Math.min(targetSheet.sheetLength - pw, cx));
      for (const cy of sortedYs) {
        const clampedY = Math.max(0, Math.min(targetSheet.sheetWidth - ph, cy));
        if (
          isEditorGroupPositionValid(
            targetSheet.sheetLength,
            targetSheet.sheetWidth,
            [norm],
            staticParts,
            clampedX,
            clampedY,
            config,
          )
        ) {
          const nextMaxX = Math.max(existingMaxX, clampedX + pw);
          const score = nextMaxX * 10000 + clampedX * 10 + clampedY;
          if (!bestCandidate || score < bestCandidate.score) {
            bestCandidate = {
              part: translateEditorPartState(norm, clampedX, clampedY),
              score,
            };
          }
          if (nextMaxX <= existingMaxX + 0.5) break;
        }
      }
      if (bestCandidate && bestCandidate.part.bbox.maxX <= existingMaxX + 0.5) {
        break;
      }
    }
  }

  return bestCandidate ? bestCandidate.part : null;
}

/**
 * Chuyển 1 hoặc nhiều phôi đang chọn từ tấm đang mở sang một tấm đích cùng độ dày
 * (có thể là `Tấm chờ` ở cuối nhóm hoặc bất kỳ tấm chính thức nào cùng độ dày):
 * - Chặn tuyệt đối chuyển khác độ dày tôn.
 * - Khi tấm đích trống: giữ nguyên khoảng cách tương đối của cụm phôi và dồn gọn về góc `(0, 0)`.
 * - Khi tấm đích đã có phôi: thử đặt nguyên đội hình trước, nếu không lọt thì xếp gọn từng phôi giao dịch nguyên tử.
 */
export function transferSelectionToSheet(
  session: NestingEditSession,
  targetSheetIdx: number,
): EditorActionResult {
  const { sheets, activeSheetIdx, selectedUids } = session.current;
  const sourceSheet = sheets[activeSheetIdx];
  const targetSheet = sheets[targetSheetIdx];

  if (!sourceSheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Hãy chọn ít nhất 1 phôi để chuyển tấm.' };
  }
  if (!targetSheet) {
    return { ok: false, session, reason: 'Không tìm thấy tấm tôn đích hợp lệ.' };
  }
  if (targetSheetIdx === activeSheetIdx) {
    return {
      ok: false,
      session,
      reason: sourceSheet.isStagingSheet
        ? 'Phôi đang nằm sẵn trên Tấm chờ.'
        : 'Phôi đang nằm sẵn trên tấm này.',
    };
  }
  if (Math.abs(sourceSheet.thickness - targetSheet.thickness) > 1e-4) {
    return {
      ok: false,
      session,
      reason: `Phôi dày ${Number(sourceSheet.thickness.toFixed(2))} mm chỉ có thể chuyển sang tấm cùng độ dày.`,
    };
  }

  const selSet = new Set(selectedUids);
  const movingParts: EditorPartState[] = [];
  const remainingSourceParts: EditorPartState[] = [];
  for (const p of sourceSheet.parts) {
    if (selSet.has(p.placement.uid)) movingParts.push(p);
    else remainingSourceParts.push(p);
  }
  if (movingParts.length === 0) {
    return { ok: false, session, reason: 'Không tìm thấy phôi đang chọn trên tấm hiện tại.' };
  }

  let placedOnTarget: EditorPartState[] | null = null;

  // Nhánh 1: Giữ nguyên đội hình cụm nếu tấm đích trống (hoặc cụm lọt gọn ở gốc 0,0 / bên phải phôi hiện có)
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  for (const p of movingParts) {
    if (p.bbox.minX < gMinX) gMinX = p.bbox.minX;
    if (p.bbox.minY < gMinY) gMinY = p.bbox.minY;
    if (p.bbox.maxX > gMaxX) gMaxX = p.bbox.maxX;
    if (p.bbox.maxY > gMaxY) gMaxY = p.bbox.maxY;
  }
  const groupW = gMaxX - gMinX;
  const groupH = gMaxY - gMinY;

  if (
    groupW <= targetSheet.sheetLength + EDITOR_BOUND_EPS &&
    groupH <= targetSheet.sheetWidth + EDITOR_BOUND_EPS
  ) {
    const normalizedGroup = movingParts.map((p) =>
      translateEditorPartState(p, cleanCoord(-gMinX), cleanCoord(-gMinY)),
    );
    if (targetSheet.parts.length === 0) {
      if (
        isEditorGroupPositionValid(
          targetSheet.sheetLength,
          targetSheet.sheetWidth,
          normalizedGroup,
          [],
          0,
          0,
          session.config,
        )
      ) {
        placedOnTarget = normalizedGroup;
      }
    } else {
      const gapVal = Math.max(0, session.config.gap);
      const maxExistingX = targetSheet.parts.reduce((m, p) => Math.max(m, p.bbox.maxX), 0);
      const maxExistingY = targetSheet.parts.reduce((m, p) => Math.max(m, p.bbox.maxY), 0);
      const groupAnchors: Array<{ x: number; y: number }> = [
        { x: 0, y: 0 },
        { x: cleanCoord(maxExistingX + gapVal), y: 0 },
        { x: 0, y: cleanCoord(maxExistingY + gapVal) },
      ];
      for (const anc of groupAnchors) {
        if (
          anc.x + groupW <= targetSheet.sheetLength + EDITOR_BOUND_EPS &&
          anc.y + groupH <= targetSheet.sheetWidth + EDITOR_BOUND_EPS &&
          isEditorGroupPositionValid(
            targetSheet.sheetLength,
            targetSheet.sheetWidth,
            normalizedGroup,
            targetSheet.parts,
            anc.x,
            anc.y,
            session.config,
          )
        ) {
          placedOnTarget = normalizedGroup.map((p) => translateEditorPartState(p, anc.x, anc.y));
          break;
        }
      }
    }
  }

  // Nhánh 2: Đặt tuần tự từng phôi (lớn trước nhỏ sau) theo giao dịch nguyên tử
  if (!placedOnTarget) {
    const workingParts = [...targetSheet.parts];
    const added: EditorPartState[] = [];
    const sortedMoving = [...movingParts].sort((a, b) => b.areaMm2 - a.areaMm2);
    let allFit = true;
    for (const part of sortedMoving) {
      const spot = findSpotForSinglePartOnSheet(targetSheet, workingParts, part, session.config);
      if (!spot) {
        allFit = false;
        break;
      }
      workingParts.push(spot);
      added.push(spot);
    }
    if (allFit) {
      placedOnTarget = added;
    }
  }

  if (!placedOnTarget) {
    return {
      ok: false,
      session,
      reason: targetSheet.isStagingSheet
        ? 'Tấm chờ không còn đủ chỗ trống cho cụm phôi đang chọn.'
        : 'Tấm đích không còn đủ chỗ trống cho cụm phôi đang chọn.',
    };
  }

  const updatedSource = recomputeEditorSheetMetrics(
    {
      ...sourceSheet,
      parts: remainingSourceParts,
      dirty: true,
      isManualEdited: remainingSourceParts.length > 0,
    },
    session.config,
  );
  const updatedTarget = recomputeEditorSheetMetrics(
    {
      ...targetSheet,
      parts: [...targetSheet.parts, ...placedOnTarget],
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );

  const nextSheets = reindexDraftSheets(
    sheets.map((s, idx) =>
      idx === activeSheetIdx ? updatedSource : idx === targetSheetIdx ? updatedTarget : s,
    ),
  );
  const nextSession = pushUndoSnapshot(session, {
    sheets: nextSheets,
    activeSheetIdx,
    selectedUids: [],
  });
  return { ok: true, session: nextSession };
}

/** Tìm chỉ số `Tấm chờ` thuộc cùng nhóm độ dày với tấm đang xem */
export function findStagingSheetIndexForActive(session: NestingEditSession): number {
  const active = session.current.sheets[session.current.activeSheetIdx];
  if (!active) return -1;
  return session.current.sheets.findIndex(
    (s) => s.isStagingSheet && Math.abs(s.thickness - active.thickness) <= 1e-4,
  );
}

/** Đẩy 1 hoặc nhiều phôi đang chọn sang `Tấm chờ` ở cuối nhóm độ dày đang xem */
export function pushSelectionToStagingSheet(session: NestingEditSession): EditorActionResult {
  const active = session.current.sheets[session.current.activeSheetIdx];
  if (!active || session.current.selectedUids.length === 0) {
    return { ok: false, session, reason: 'Hãy chọn ít nhất 1 phôi để đẩy sang Tấm chờ.' };
  }
  if (active.isStagingSheet) {
    return { ok: false, session, reason: 'Phôi đang nằm sẵn trên Tấm chờ.' };
  }
  const stagingIdx = findStagingSheetIndexForActive(session);
  if (stagingIdx < 0) {
    return { ok: false, session, reason: 'Không tìm thấy Tấm chờ của nhóm độ dày hiện tại.' };
  }
  return transferSelectionToSheet(session, stagingIdx);
}

/** Hoàn tác 1 bước chỉnh sửa 2D */
export function undoEditSession(session: NestingEditSession): NestingEditSession {
  if (session.undoStack.length === 0) return session;
  const prev = session.undoStack[session.undoStack.length - 1];
  return {
    ...session,
    current: prev,
    undoStack: session.undoStack.slice(0, -1),
    redoStack: [...session.redoStack, session.current],
  };
}

/** Làm lại 1 bước chỉnh sửa 2D */
export function redoEditSession(session: NestingEditSession): NestingEditSession {
  if (session.redoStack.length === 0) return session;
  const next = session.redoStack[session.redoStack.length - 1];
  return {
    ...session,
    current: next,
    undoStack: [...session.undoStack, session.current],
    redoStack: session.redoStack.slice(0, -1),
  };
}

/** Khôi phục toàn bộ bản nháp về trạng thái ban đầu lúc mới mở Chỉnh sửa 2D */
export function restoreOriginalEditSession(session: NestingEditSession): NestingEditSession {
  if (session.current === session.original) return session;
  return pushUndoSnapshot(session, session.original);
}

/** Kiểm tra phiên Chỉnh sửa 2D có sẵn sàng Lưu hay không */
export function canSaveEditSession(
  session: NestingEditSession,
): { ok: true } | { ok: false; reason: string } {
  const hasAnyNonEmpty = session.current.sheets.some((s) => s.parts.length > 0);
  if (!hasAnyNonEmpty && session.original.sheets.some((s) => s.parts.length > 0)) {
    return { ok: false, reason: 'Không thể lưu bản nháp khi chưa có phôi nào trên tấm tôn.' };
  }
  return { ok: true };
}

/**
 * Kết xuất bản đồ `ManualSheetLayoutsByThicknessMap` để lưu vào `config.manualSheetLayouts`:
 * - Mọi tấm còn `0` phôi (kể cả `Tấm chờ` rỗng) tự động bị loại bỏ gọn gàng.
 * - `Tấm chờ` có `>= 1` phôi trở thành tấm chính thức mới, khóa bố trí tay độc lập không nhảy domino.
 */
export function buildManualOverridesFromSession(
  session: NestingEditSession,
  existingOverrides?: ManualSheetLayoutsByThicknessMap,
): { ok: true; overrides: ManualSheetLayoutsByThicknessMap | undefined } | { ok: false; reason: string } {
  const check = canSaveEditSession(session);
  if (!check.ok) return check;

  const nonEmptySheets = reindexDraftSheets(
    session.current.sheets.filter((sh) => sh.parts.length > 0),
  );

  const byThk = new Map<string, EditorSheetDraft[]>();
  for (const sh of nonEmptySheets) {
    const key = makeEditorThicknessKey(sh.thickness);
    const list = byThk.get(key) ?? [];
    list.push(sh);
    byThk.set(key, list);
  }

  const nextOverrides: ManualSheetLayoutsByThicknessMap = { ...(existingOverrides ?? {}) };

  for (const [thkKey, grpSheets] of byThk.entries()) {
    const origCount = session.originalSheetCountByThickness[thkKey] ?? grpSheets.length;
    const origIds = session.originalDraftIdsByThickness[thkKey] ?? [];
    const sheetCountChanged = grpSheets.length !== origCount;
    const anyDirty = grpSheets.some((s) => s.dirty) || sheetCountChanged;

    if (!anyDirty) {
      continue;
    }

    const lockedSheets: ManualLockedSheetOverride[] = [];
    for (let i = 0; i < grpSheets.length; i++) {
      const sh = grpSheets[i];
      const orderShifted = origIds[i] !== sh.draftId;
      if (sh.dirty || sh.isManualEdited || sh.isStagingSheet || orderShifted) {
        const placements: ManualPartPlacementOverride[] = sh.parts.map((p) => {
          const safeX = cleanCoord(
            Math.max(0, Math.min(sh.sheetLength - p.placement.placedWidth, p.placement.x)),
          );
          const safeY = cleanCoord(
            Math.max(0, Math.min(sh.sheetWidth - p.placement.placedHeight, p.placement.y)),
          );
          return {
            uid: p.placement.uid,
            partSignature: p.partSignature,
            x: safeX,
            y: safeY,
            rotationDeg: normalizeEditorAngleDeg(p.placement.rotationDeg),
          };
        });
        lockedSheets.push({
          groupIndex: sh.groupIndex,
          sheetWidth: sh.sheetWidth,
          sheetLength: sh.sheetLength,
          placements,
        });
      }
    }

    if (lockedSheets.length > 0) {
      nextOverrides[thkKey] = {
        sheetWidth: grpSheets[0].sheetWidth,
        sheetLength: grpSheets[0].sheetLength,
        sheets: lockedSheets,
      };
    } else {
      delete nextOverrides[thkKey];
    }
  }

  const hasEntries = Object.keys(nextOverrides).length > 0;
  return {
    ok: true,
    overrides: hasEntries ? nextOverrides : undefined,
  };
}

/** Dựng nhanh `NestingResult` từ danh sách tấm nháp để đồng bộ giao diện (cột trái, thanh đáy) trong lúc Chỉnh sửa 2D */
export function buildEditedNestingResultPreviewFromSheets(
  draftSheets: EditorSheetDraft[],
  baseNesting: NestingResult,
): NestingResult {
  const sheets: NestedSheet[] = draftSheets.map((sh) => ({
    sheetIndex: sh.sheetIndex,
    groupIndex: sh.groupIndex,
    thickness: sh.thickness,
    sheetLength: sh.sheetLength,
    sheetWidth: sh.sheetWidth,
    isCoilMode: sh.isCoilMode,
    effectiveCutLengthMm: sh.effectiveCutLengthMm,
    effectiveUtilizationPct: sh.utilizationPct,
    placements: sh.parts.map((p) => p.placement),
    utilizationPct: sh.utilizationPct,
    usedAreaMm2: sh.usedAreaMm2,
    totalAreaMm2: sh.totalAreaMm2,
    remnantPlan: sh.remnantPlan,
    orientationKey: sh.orientationKey,
    effectiveRotationMode: sh.effectiveRotationMode,
    hasOrientationOverride: sh.hasOrientationOverride,
    isManualEdited: sh.isManualEdited || sh.dirty,
    ...(sh.isStagingSheet ? { isStagingSheet: true } : {}),
  }));

  const grpMap = new Map<
    string,
    {
      thickness: number;
      sheetCount: number;
      partCount: number;
      usedArea: number;
      denomArea: number;
      isCoilMode: boolean;
      sheetWidth: number;
      sheetLength: number;
      totalCoilLengthMm: number;
    }
  >();

  for (const sh of sheets) {
    // Tấm chờ đang trống (0 phôi) không tính vào tổng số tấm & mẫu số hiệu suất
    const isEmptyStaging = Boolean(sh.isStagingSheet) && sh.placements.length === 0;
    const key = makeEditorThicknessKey(sh.thickness);
    const cur = grpMap.get(key) ?? {
      thickness: sh.thickness,
      sheetCount: 0,
      partCount: 0,
      usedArea: 0,
      denomArea: 0,
      isCoilMode: Boolean(sh.isCoilMode),
      sheetWidth: sh.sheetWidth,
      sheetLength: sh.sheetLength,
      totalCoilLengthMm: 0,
    };
    if (!isEmptyStaging) {
      cur.sheetCount += 1;
      cur.partCount += sh.placements.length;
      cur.usedArea += sh.usedAreaMm2;
      cur.denomArea += sh.totalAreaMm2;
      if (sh.isCoilMode) {
        cur.totalCoilLengthMm += sh.effectiveCutLengthMm ?? 0;
      }
    }
    grpMap.set(key, cur);
  }

  const groupSummaries: NestingGroupSummary[] = Array.from(grpMap.values())
    .sort((a, b) => a.thickness - b.thickness)
    .map((g) => ({
      thickness: g.thickness,
      sheetCount: g.sheetCount,
      partCount: g.partCount,
      avgUtilizationPct:
        g.denomArea > 0 ? Number(Math.min(100, (g.usedArea / g.denomArea) * 100).toFixed(1)) : 0,
      isCoilMode: g.isCoilMode,
      sheetWidth: g.sheetWidth,
      sheetLength: g.sheetLength,
      ...(g.isCoilMode ? { totalCoilLengthMm: cleanCoord(g.totalCoilLengthMm) } : {}),
    }));

  const totalPartsPlaced = sheets.reduce((sum, s) => sum + s.placements.length, 0);

  return {
    ...baseNesting,
    sheets,
    groupSummaries,
    totalPartsPlaced,
  };
}

/** Dựng nhanh `NestingResult` từ `NestingEditSession` */
export function buildEditedNestingResultPreview(
  session: NestingEditSession,
  baseNesting: NestingResult,
): NestingResult {
  return buildEditedNestingResultPreviewFromSheets(session.current.sheets, baseNesting);
}
