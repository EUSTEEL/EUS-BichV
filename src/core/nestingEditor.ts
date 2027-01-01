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

/** Dung sai kẹp biên khổ tôn (mm) */
const EDITOR_BOUND_EPS = 1e-3;
/** Số bước lịch sử Hoàn tác tối đa trong 1 phiên Chỉnh sửa 2D */
const MAX_UNDO_STEPS = 60;

export interface EditorPartState {
  placement: NestedPartPlacement;
  /** Diện tích hình học của phôi (mm²) */
  areaMm2: number;
  /** Đa giác biên ngoài mẫu hóa sẵn (hệ tọa độ tấm tôn) cho kiểm tra va chạm 60 FPS */
  outerPts: Array<{ x: number; y: number }>;
  /** Đa giác lỗ trong (chỉ có cho Vành tròn nguyên 1 mảnh dạng donut) */
  innerHolePts: Array<{ x: number; y: number }> | null;
  /** Hộp bao AABB tính sẵn */
  bbox: PolygonBBox;
  /** true nếu biên ngoài là hình chữ nhật trực giao 4 đỉnh chuẩn (tối ưu va chạm O(1)) */
  isAxisRect: boolean;
  /** Chữ ký hình học gốc (W×H:số đỉnh) dùng đối chiếu khi áp lại khóa tay */
  partSignature: string;
  /** Độ dày tôn của phôi (mm) — ràng buộc Khay tạm chỉ thả vào tấm cùng độ dày */
  thickness: number;
  /** Phôi có vốn đủ điều kiện Cắt Trùng Đường khi xoay góc trực giao 0/90/180/270 hay không */
  baseCoEdgeCapable: boolean;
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
  /** Đánh dấu tấm có thay đổi trong phiên sửa hiện tại */
  dirty: boolean;
  parts: EditorPartState[];
  remnantPlan: SheetRemnantPlan;
  effectiveCutLengthMm: number;
  utilizationPct: number;
  usedAreaMm2: number;
  totalAreaMm2: number;
}

export interface EditorTrayItem {
  uid: string;
  thickness: number;
  sourceSheetDraftId: string;
  part: EditorPartState;
}

export interface NestingEditSnapshot {
  sheets: EditorSheetDraft[];
  tray: EditorTrayItem[];
  activeSheetIdx: number;
  selectedUids: string[];
}

export interface NestingEditSession {
  original: NestingEditSnapshot;
  current: NestingEditSnapshot;
  undoStack: NestingEditSnapshot[];
  redoStack: NestingEditSnapshot[];
  config: NestingSheetConfig;
  /** Lưu thông tin ban đầu theo độ dày để nhận diện tấm nào thực sự đổi khi Lưu */
  originalSheetCountByThickness: Record<string, number>;
  originalDraftIdsByThickness: Record<string, string[]>;
}

export interface HardTranslateResult {
  dx: number;
  dy: number;
  collided: boolean;
  clampedToBounds: boolean;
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

export function normalizeEditorAngleDeg(angleDeg: number): number {
  const norm = ((angleDeg % 360) + 360) % 360;
  const rounded = cleanCoord(norm);
  return Math.abs(rounded - 360) < 1e-4 ? 0 : rounded;
}

export function isOrthogonalEditorAngle(angleDeg: number): boolean {
  const norm = normalizeEditorAngleDeg(angleDeg);
  return (
    Math.abs(norm) < 1e-4 ||
    Math.abs(norm - 90) < 1e-4 ||
    Math.abs(norm - 180) < 1e-4 ||
    Math.abs(norm - 270) < 1e-4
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

function rotatePolylineAround(
  poly: Polyline2D,
  cx: number,
  cy: number,
  angleDeg: number,
): Polyline2D {
  const shifted = translatePolyline(poly, -cx, -cy);
  const rotated = rotatePolylineDeg(shifted, angleDeg);
  return translatePolyline(rotated, cx, cy);
}

function computeSignatureFromPlacement(pl: NestedPartPlacement): string {
  const outer = pl.contours[0];
  const vCount = outer?.vertices.length ?? 0;
  if (!outer || vCount === 0) {
    return makeManualPartSignature(pl.placedWidth, pl.placedHeight, 0);
  }
  const normAng = normalizeEditorAngleDeg(pl.rotationDeg);
  if (Math.abs(normAng) <= 1e-4) {
    return makeManualPartSignature(pl.placedWidth, pl.placedHeight, vCount);
  }
  const unrot = pl.contours.map((c) => rotatePolylineDeg(c, -normAng));
  const bb = computePolylinesBBox(unrot);
  return makeManualPartSignature(
    cleanCoord(bb.maxX - bb.minX),
    cleanCoord(bb.maxY - bb.minY),
    vCount,
  );
}

function createEditorPartStateFromPlacement(
  pl: NestedPartPlacement,
  thickness: number,
  baseCoEdgeCapable?: boolean,
  partSignature?: string,
  cachedAreaMm2?: number,
): EditorPartState {
  const outerPoly = pl.contours[0];
  const outerPts = outerPoly ? samplePolylinePoints(outerPoly, 10) : [];
  const innerHolePts =
    pl.contours.length >= 2 ? samplePolylinePoints(pl.contours[1], 10) : null;
  const bbox =
    outerPts.length >= 3
      ? computePolygonPointsBBox(outerPts)
      : {
          minX: pl.x,
          minY: pl.y,
          maxX: pl.x + pl.placedWidth,
          maxY: pl.y + pl.placedHeight,
        };
  const outerArea = outerPts.length >= 3 ? computePolygonSignedArea(outerPts) : pl.placedWidth * pl.placedHeight;
  const innerArea = innerHolePts && innerHolePts.length >= 3 ? computePolygonSignedArea(innerHolePts) : 0;
  const areaMm2 = cachedAreaMm2 ?? Math.max(1, outerArea - innerArea);
  const isAxisRect = detectAxisAlignedRect(outerPts, bbox, outerArea);
  const sig = partSignature ?? computeSignatureFromPlacement(pl);
  const capable =
    baseCoEdgeCapable !== undefined
      ? baseCoEdgeCapable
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

function rotateEditorPartStateAround(
  part: EditorPartState,
  cx: number,
  cy: number,
  deltaDeg: number,
): EditorPartState {
  const normDelta = normalizeEditorAngleDeg(deltaDeg);
  if (Math.abs(normDelta) < 1e-5) return part;
  const pl = part.placement;
  const rotContours = pl.contours.map((c) => rotatePolylineAround(c, cx, cy, normDelta));
  const rotHoles = pl.holes.map((h) => rotatePolylineAround(h, cx, cy, normDelta));
  const rotMarks = pl.marks.map((m) => rotatePolylineAround(m, cx, cy, normDelta));
  const rotLabelPos = rotatePointAround(pl.pdfLabelPos, cx, cy, normDelta);
  const bb = computePolylinesBBox(rotContours);
  const nextAngle = normalizeEditorAngleDeg(pl.rotationDeg + normDelta);
  const nextCoEdge = part.baseCoEdgeCapable && isOrthogonalEditorAngle(nextAngle);

  const nextPlacement: NestedPartPlacement = {
    ...pl,
    x: cleanCoord(bb.minX),
    y: cleanCoord(bb.minY),
    rotationDeg: nextAngle,
    placedWidth: cleanCoord(bb.maxX - bb.minX),
    placedHeight: cleanCoord(bb.maxY - bb.minY),
    pdfLabelPos: rotLabelPos,
    contours: rotContours,
    holes: rotHoles,
    marks: rotMarks,
    coEdgeEligible: nextCoEdge,
  };

  return createEditorPartStateFromPlacement(
    nextPlacement,
    part.thickness,
    part.baseCoEdgeCapable,
    part.partSignature,
    part.areaMm2,
  );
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

/** Khởi tạo phiên Chỉnh sửa 2D từ kết quả Trải tấm hiện hành */
export function createNestingEditSession(
  nesting: NestingResult,
  initialActiveSheetIdx = 0,
): NestingEditSession {
  const draftSheets: EditorSheetDraft[] = nesting.sheets.map((sh) => {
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

  const safeIdx = Math.max(0, Math.min(Math.max(0, draftSheets.length - 1), initialActiveSheetIdx));
  const snapshot: NestingEditSnapshot = {
    sheets: draftSheets,
    tray: [],
    activeSheetIdx: safeIdx,
    selectedUids: [],
  };

  const originalSheetCountByThickness: Record<string, number> = {};
  const originalDraftIdsByThickness: Record<string, string[]> = {};
  for (const sh of draftSheets) {
    const key = makeEditorThicknessKey(sh.thickness);
    originalSheetCountByThickness[key] = (originalSheetCountByThickness[key] ?? 0) + 1;
    if (!originalDraftIdsByThickness[key]) originalDraftIdsByThickness[key] = [];
    originalDraftIdsByThickness[key].push(sh.draftId);
  }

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
      a.bbox.minX < -EDITOR_BOUND_EPS ||
      a.bbox.minY < -EDITOR_BOUND_EPS ||
      a.bbox.maxX > sheetLength + EDITOR_BOUND_EPS ||
      a.bbox.maxY > sheetWidth + EDITOR_BOUND_EPS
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

/** Tính tâm nhóm phôi đang chọn để làm tâm xoay 90° / 180° / tự do */
export function computeSelectionGroupCenter(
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

/**
 * Khử trùng va chạm cứng 60 FPS khi kéo chuột trái hoặc dịch phím mũi tên:
 * - Kẹp tuyệt đối trong khổ tôn `[0..sheetLength] × [0..sheetWidth]`.
 * - Nếu vị trí đích trống: đặt ngay (cho phép nhấc phôi băng qua tường phôi khác vào ô trống xa).
 * - Nếu chạm phôi tĩnh: tìm kiếm nhị phân + trượt mượt dọc trục X/Y để áp sát đúng khe `config.gap`
 *   (hoặc `0 mm` khi `coEdge` trên 2 thanh thẳng) mà không bao giờ đè phôi.
 */
export function resolveHardCollisionTranslate(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  desiredDx: number,
  desiredDy: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): HardTranslateResult {
  if (selectedUids.length === 0) {
    return { dx: 0, dy: 0, collided: false, clampedToBounds: false };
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
    return { dx: 0, dy: 0, collided: false, clampedToBounds: false };
  }

  const minDx = -gMinX;
  const maxDx = sheet.sheetLength - gMaxX;
  const minDy = -gMinY;
  const maxDy = sheet.sheetWidth - gMaxY;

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

  // Pha 1: Đích hoàn toàn trống → chốt tức thì O(N)
  if (isValid(targetDx, targetDy)) {
    const cx = cleanCoord(targetDx);
    const cy = cleanCoord(targetDy);
    if (isValid(cx, cy)) {
      return { dx: cx, dy: cy, collided: clampedToBounds, clampedToBounds };
    }
    return { dx: targetDx, dy: targetDy, collided: clampedToBounds, clampedToBounds };
  }

  // Nếu vị trí ban đầu vốn đã không hợp lệ (hiếm), giữ nguyên 0,0
  if (!isValid(0, 0)) {
    return { dx: 0, dy: 0, collided: true, clampedToBounds };
  }

  // Pha 2: Tìm kiếm nhị phân 14 vòng + trượt mượt dọc 2 trục
  const bisectMove = (
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    iters = 14,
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

  const p0 = bisectMove(0, 0, targetDx, targetDy);
  const p1 = bisectMove(p0.x, p0.y, targetDx, p0.y);
  const p2 = bisectMove(p1.x, p1.y, p1.x, targetDy);

  const q1 = bisectMove(p0.x, p0.y, p0.x, targetDy);
  const q2 = bisectMove(q1.x, q1.y, targetDx, q1.y);

  const r1 = bisectMove(0, 0, targetDx, 0);
  const r2 = bisectMove(r1.x, r1.y, r1.x, targetDy);

  const s1 = bisectMove(0, 0, 0, targetDy);
  const s2 = bisectMove(s1.x, s1.y, targetDx, s1.y);

  const candidates = [p2, q2, r2, s2, p0];
  let best = { x: 0, y: 0 };
  let bestDist = Math.hypot(targetDx, targetDy);

  for (const c of candidates) {
    const d = Math.hypot(targetDx - c.x, targetDy - c.y);
    if (d < bestDist - 1e-4) {
      bestDist = d;
      best = c;
    }
  }

  const finalX = cleanCoord(best.x);
  const finalY = cleanCoord(best.y);
  if (isValid(finalX, finalY)) {
    return { dx: finalX, dy: finalY, collided: true, clampedToBounds };
  }
  return { dx: best.x, dy: best.y, collided: true, clampedToBounds };
}

/** Chốt dịch chuyển vào phiên Chỉnh sửa 2D, đẩy lịch sử Hoàn tác và tự cập nhật X_end & tôn thừa */
export function commitTranslateInSession(
  session: NestingEditSession,
  selectedUids: string[],
  desiredDx: number,
  desiredDy: number,
): EditorActionResult {
  const sheet = session.current.sheets[session.current.activeSheetIdx];
  if (!sheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Chưa chọn phôi nào để dịch chuyển.' };
  }

  const resolved = resolveHardCollisionTranslate(
    sheet,
    selectedUids,
    desiredDx,
    desiredDy,
    session.config,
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
 * Xem trước phép xoay nhóm phôi quanh tâm nhóm (`90°`, `180°`, góc tự do):
 * - Tự kẹp vào trong khổ tôn nếu xoay gần mép.
 * - Thử đẩy nhẹ cục bộ nếu vừa xoay chạm góc phôi kế bên; chặn cứng nếu không còn chỗ trống.
 */
export function previewRotateSelectionInSheet(
  sheet: EditorSheetDraft,
  selectedUids: string[],
  deltaAngleDeg: number,
  config: Pick<NestingSheetConfig, 'gap' | 'coEdge'>,
): RotatePreviewResult {
  const center = computeSelectionGroupCenter(sheet, selectedUids);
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

  // Kẹp tối thiểu về bên trong khổ tôn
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

  // Thử đẩy vi sai gần tâm nhất (8 hướng theo các bán kính nhỏ tăng dần)
  const radii = [
    Math.max(1, config.gap),
    5,
    12,
    25,
    45,
    75,
    110,
  ];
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
      const sx = cleanCoord(
        Math.max(minShiftX, Math.min(maxShiftX, baseShiftX + ux * r)),
      );
      const sy = cleanCoord(
        Math.max(minShiftY, Math.min(maxShiftY, baseShiftY + uy * r)),
      );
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

/** Chốt xoay nhóm phôi quanh tâm nhóm (90° / 180° / góc tự do), lưu lịch sử & cập nhật X_end */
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

/** Đổi tấm đang xem trong phiên Chỉnh sửa 2D (giữ nguyên Khay tạm để chuyển phôi liên tấm) */
export function setEditorActiveSheetIdx(
  session: NestingEditSession,
  nextIdx: number,
): NestingEditSession {
  const total = session.current.sheets.length;
  const clamped = total > 0 ? Math.max(0, Math.min(total - 1, nextIdx)) : 0;
  return {
    ...session,
    current: {
      ...session.current,
      activeSheetIdx: clamped,
      selectedUids: [],
    },
  };
}

/**
 * Gỡ các phôi đang chọn ra Khay tạm liên tấm:
 * - Rào chắn độ dày: chỉ tự xóa tấm rỗng khi nhóm độ dày đó còn `>= 2` tấm (`sameThicknessSheets.length >= 2`),
 *   tuyệt đối không xóa tấm cuối cùng còn lại của một độ dày để người dùng luôn có chỗ thả phôi về.
 */
export function moveSelectionToTray(session: NestingEditSession): EditorActionResult {
  const { sheets, activeSheetIdx, selectedUids, tray } = session.current;
  const activeSheet = sheets[activeSheetIdx];
  if (!activeSheet || selectedUids.length === 0) {
    return { ok: false, session, reason: 'Hãy chọn ít nhất 1 phôi để gỡ ra Khay tạm.' };
  }

  const selSet = new Set(selectedUids);
  const removedParts: EditorPartState[] = [];
  const remainingParts: EditorPartState[] = [];
  for (const p of activeSheet.parts) {
    if (selSet.has(p.placement.uid)) {
      removedParts.push(p);
    } else {
      remainingParts.push(p);
    }
  }
  if (removedParts.length === 0) {
    return { ok: false, session, reason: 'Không tìm thấy phôi đang chọn trên tấm hiện tại.' };
  }

  const newTrayItems: EditorTrayItem[] = removedParts.map((part) => ({
    uid: part.placement.uid,
    thickness: activeSheet.thickness,
    sourceSheetDraftId: activeSheet.draftId,
    part,
  }));

  const sameThicknessSheets = sheets.filter(
    (s) => Math.abs(s.thickness - activeSheet.thickness) <= 1e-4,
  );
  const shouldDeleteEmptySheet =
    remainingParts.length === 0 && sameThicknessSheets.length >= 2;

  let nextSheetsRaw: EditorSheetDraft[];
  let nextActiveIdx = activeSheetIdx;

  if (shouldDeleteEmptySheet) {
    nextSheetsRaw = sheets.filter((_, idx) => idx !== activeSheetIdx);
    // Ưu tiên chuyển về tấm liền trước cùng độ dày để người dùng thả phôi ngay
    let preferredIdx = -1;
    for (let i = activeSheetIdx - 1; i >= 0; i--) {
      if (Math.abs(nextSheetsRaw[i].thickness - activeSheet.thickness) <= 1e-4) {
        preferredIdx = i;
        break;
      }
    }
    if (preferredIdx === -1) {
      preferredIdx = nextSheetsRaw.findIndex(
        (s) => Math.abs(s.thickness - activeSheet.thickness) <= 1e-4,
      );
    }
    nextActiveIdx =
      preferredIdx >= 0
        ? preferredIdx
        : Math.max(0, Math.min(nextSheetsRaw.length - 1, activeSheetIdx - 1));
  } else {
    const updatedActive = recomputeEditorSheetMetrics(
      {
        ...activeSheet,
        parts: remainingParts,
        dirty: true,
        isManualEdited: true,
      },
      session.config,
    );
    nextSheetsRaw = sheets.map((s, idx) => (idx === activeSheetIdx ? updatedActive : s));
  }

  const nextSheets = reindexDraftSheets(nextSheetsRaw);
  const nextSession = pushUndoSnapshot(session, {
    sheets: nextSheets,
    tray: [...tray, ...newTrayItems],
    activeSheetIdx: nextActiveIdx,
    selectedUids: [],
  });
  return { ok: true, session: nextSession };
}

/**
 * Tìm vị trí thả hợp lệ trên `targetSheet` cho 1 phôi trong Khay tạm:
 * - Chặn tuyệt đối thả khác độ dày tôn.
 * - Nếu có `preferredPos` (người dùng bấm trực tiếp lên tấm): thử đặt tại tâm đó (xoay 0°/90° + đẩy vi sai gần nhất).
 * - Nếu không có `preferredPos` (bấm `Thả tự động`): quét mảng tôn thừa, các góc kề phôi tĩnh và lưới thô.
 */
export function findAutoDropSpotForTrayPart(
  targetSheet: EditorSheetDraft,
  trayItem: EditorTrayItem,
  config: NestingSheetConfig,
  preferredPos?: { x: number; y: number },
): { ok: true; placedPart: EditorPartState } | { ok: false; reason: string } {
  if (Math.abs(trayItem.thickness - targetSheet.thickness) > 1e-4) {
    return {
      ok: false,
      reason: `Phôi dày ${Number(trayItem.thickness.toFixed(2))} mm chỉ có thể thả vào tấm dày ${Number(trayItem.thickness.toFixed(2))} mm.`,
    };
  }

  const staticParts = targetSheet.parts;
  const basePart = trayItem.part;
  const deltaRotations = [0, 90, 180, 270];

  const makeNormalizedRotated = (deltaDeg: number): EditorPartState => {
    const cx = (basePart.bbox.minX + basePart.bbox.maxX) / 2;
    const cy = (basePart.bbox.minY + basePart.bbox.maxY) / 2;
    const rot = deltaDeg === 0 ? basePart : rotateEditorPartStateAround(basePart, cx, cy, deltaDeg);
    return translateEditorPartState(rot, -rot.bbox.minX, -rot.bbox.minY);
  };

  if (preferredPos) {
    for (const deltaDeg of deltaRotations) {
      const norm = makeNormalizedRotated(deltaDeg);
      const pw = norm.bbox.maxX - norm.bbox.minX;
      const ph = norm.bbox.maxY - norm.bbox.minY;
      if (pw > targetSheet.sheetLength + EDITOR_BOUND_EPS || ph > targetSheet.sheetWidth + EDITOR_BOUND_EPS) {
        continue;
      }
      const rawX = Math.max(0, Math.min(targetSheet.sheetLength - pw, preferredPos.x - pw / 2));
      const rawY = Math.max(0, Math.min(targetSheet.sheetWidth - ph, preferredPos.y - ph / 2));

      const tryAt = (candX: number, candY: number): EditorPartState | null => {
        const cx = cleanCoord(Math.max(0, Math.min(targetSheet.sheetLength - pw, candX)));
        const cy = cleanCoord(Math.max(0, Math.min(targetSheet.sheetWidth - ph, candY)));
        if (
          isEditorGroupPositionValid(
            targetSheet.sheetLength,
            targetSheet.sheetWidth,
            [norm],
            staticParts,
            cx,
            cy,
            config,
          )
        ) {
          return translateEditorPartState(norm, cx, cy);
        }
        return null;
      };

      const direct = tryAt(rawX, rawY);
      if (direct) return { ok: true, placedPart: direct };

      const spiralRadii = [Math.max(2, config.gap), 10, 25, 50, 90, 140];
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
      for (const r of spiralRadii) {
        for (const [ux, uy] of dirs) {
          const hit = tryAt(rawX + ux * r, rawY + uy * r);
          if (hit) return { ok: true, placedPart: hit };
        }
      }
    }
    return {
      ok: false,
      reason: 'Vị trí vừa chọn không đủ chỗ trống để thả phôi này.',
    };
  }

  // Quét tự động toàn tấm: thu thập danh sách điểm neo ứng viên theo góc tôn thừa + góc phôi tĩnh + lưới thô
  const existingMaxX = staticParts.reduce((m, p) => Math.max(m, p.bbox.maxX), 0);
  let bestCandidate: { part: EditorPartState; score: number } | null = null;
  const gapVal = Math.max(0, config.gap);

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

    // Lưới thô dự phòng cho các khe trống bất quy tắc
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
          // Ưu tiên không kéo dài thêm X_end, sau đó dồn sát dưới-trái
          const score = nextMaxX * 10000 + clampedX * 10 + clampedY;
          if (!bestCandidate || score < bestCandidate.score) {
            bestCandidate = {
              part: translateEditorPartState(norm, clampedX, clampedY),
              score,
            };
          }
          // Đã có điểm đặt ngay tại X này mà không làm tăng X_end thì dừng sớm vòng Y
          if (nextMaxX <= existingMaxX + 0.5) break;
        }
      }
      if (bestCandidate && bestCandidate.part.bbox.maxX <= existingMaxX + 0.5) {
        break;
      }
    }
  }

  if (bestCandidate) {
    return { ok: true, placedPart: bestCandidate.part };
  }

  return {
    ok: false,
    reason: 'Tấm này không còn đủ chỗ trống để thả phôi (hãy chuyển sang tấm khác cùng độ dày).',
  };
}

/** Thả 1 phôi từ Khay tạm vào tấm đang mở */
export function placeTrayPartOnSheet(
  session: NestingEditSession,
  trayUid: string,
  preferredPos?: { x: number; y: number },
): EditorActionResult {
  const { sheets, activeSheetIdx, tray } = session.current;
  const activeSheet = sheets[activeSheetIdx];
  if (!activeSheet) {
    return { ok: false, session, reason: 'Không có tấm tôn đích hợp lệ.' };
  }
  const trayItem = tray.find((t) => t.uid === trayUid);
  if (!trayItem) {
    return { ok: false, session, reason: 'Không tìm thấy phôi trong Khay tạm.' };
  }

  const drop = findAutoDropSpotForTrayPart(activeSheet, trayItem, session.config, preferredPos);
  if (!drop.ok) {
    return { ok: false, session, reason: drop.reason };
  }

  const updatedSheet = recomputeEditorSheetMetrics(
    {
      ...activeSheet,
      parts: [...activeSheet.parts, drop.placedPart],
      dirty: true,
      isManualEdited: true,
    },
    session.config,
  );
  const nextSheets = sheets.map((s, idx) => (idx === activeSheetIdx ? updatedSheet : s));
  const nextTray = tray.filter((t) => t.uid !== trayUid);
  const nextSession = pushUndoSnapshot(session, {
    sheets: nextSheets,
    tray: nextTray,
    activeSheetIdx,
    selectedUids: [drop.placedPart.placement.uid],
  });
  return { ok: true, session: nextSession };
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

/** Kiểm tra phiên Chỉnh sửa 2D có sẵn sàng Lưu hay đang bị chặn bởi Khay tạm còn phôi */
export function canSaveEditSession(
  session: NestingEditSession,
): { ok: true } | { ok: false; reason: string } {
  if (session.current.tray.length > 0) {
    return {
      ok: false,
      reason: `Còn ${session.current.tray.length} phôi trong Khay tạm. Hãy thả hết phôi vào tấm tôn cùng độ dày hoặc hoàn tác trước khi lưu.`,
    };
  }
  const hasAnyNonEmpty = session.current.sheets.some((s) => s.parts.length > 0);
  if (!hasAnyNonEmpty && session.original.sheets.some((s) => s.parts.length > 0)) {
    return { ok: false, reason: 'Không thể lưu bản nháp khi chưa có phôi nào trên tấm tôn.' };
  }
  return { ok: true };
}

/**
 * Kết xuất bản đồ `ManualSheetLayoutsByThicknessMap` để lưu vào `config.manualSheetLayouts`:
 * - Khóa độc lập từng tấm đã chỉnh sửa (`dirty` hoặc đã sửa tay trước đó), không đụng các tấm khác.
 * - Khi có tấm rỗng bị xóa (VD dồn phôi từ tấm cuối lên tấm trước), các tấm sửa đổi giữ đúng tập phôi mới
 *   để `computeNestingLayout` tự loại bỏ tấm thừa và không làm nhảy domino các tấm đã khóa.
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
      if (sh.dirty || sh.isManualEdited || orderShifted) {
        const placements: ManualPartPlacementOverride[] = sh.parts.map((p) => ({
          uid: p.placement.uid,
          partSignature: p.partSignature,
          x: cleanCoord(p.placement.x),
          y: cleanCoord(p.placement.y),
          rotationDeg: normalizeEditorAngleDeg(p.placement.rotationDeg),
        }));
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

/** Dựng nhanh `NestingResult` từ trạng thái bản nháp để đồng bộ giao diện (cột trái, thanh đáy) trong lúc đang chỉnh sửa 2D */
export function buildEditedNestingResultPreview(
  session: NestingEditSession,
  baseNesting: NestingResult,
): NestingResult {
  const sheets: NestedSheet[] = session.current.sheets.map((sh) => ({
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
    cur.sheetCount += 1;
    cur.partCount += sh.placements.length;
    cur.usedArea += sh.usedAreaMm2;
    cur.denomArea += sh.totalAreaMm2;
    if (sh.isCoilMode) {
      cur.totalCoilLengthMm += sh.effectiveCutLengthMm ?? 0;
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
