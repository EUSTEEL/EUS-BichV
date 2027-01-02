import JSZip from 'jszip';
import {
  buildSheetCutPlan,
  extractCircleFromHolePolyline,
  type CncPreviewStatsSummary,
  type DxfPreviewSheet,
  type OrderedSheetCutOp,
} from './dxfExporter';
import {
  buildNestingSheetCncFilename,
  buildNestingSheetDxfFilename,
  getSheetFlangeTypes,
} from './fileNaming';
import {
  cleanCoord,
  computePolylinesBBox,
  extractOvalSlotFromPolyline,
  type ExtractedOvalSlot,
} from './geometry2d';
import type {
  CncGapMarker,
  CutPathStep,
  NestedPartPlacement,
  NestedSheet,
  NestingResult,
  Polyline2D,
  Vertex2D,
} from './types';

/** Chiều dài tấm tối thiểu để nhận diện khổ tôn cuộn (mm) */
export const COIL_MIN_SHEET_LENGTH_MM = 6000;
/** Bề rộng thực tối đa của thanh đặt đứng trục Y được tự động tạo Gap giữ phôi (mm) */
export const NARROW_BAR_GAP_MAX_WIDTH_MM = 80;
/** Bề rộng mối Gap giữ phôi chuẩn (dừng cắt sớm 0.8 mm, không thêm điểm đục mồi thứ 2) */
export const NARROW_BAR_GAP_WIDTH_MM = 0.8;
/** Ngưỡng lọc đoạn cắt thừa quá ngắn sau khi ngắt né mối Gap (mm) */
const MIN_PROTECTED_SUBSEGMENT_MM = 0.2;

export interface CncPoint2D {
  x: number;
  y: number;
}

export type CncSegment =
  | { type: 'G01'; from: CncPoint2D; to: CncPoint2D }
  | { type: 'G02' | 'G03'; from: CncPoint2D; to: CncPoint2D; radius: number };

export interface CncContour {
  id: number;
  stage: CutPathStep['stage'];
  startPoint: CncPoint2D;
  endPoint: CncPoint2D;
  segments: CncSegment[];
  isClosed: boolean;
  isCoilCutoff?: boolean;
  /** true nếu biên cắt ngoài đã chừa 1 điểm Gap giữ phôi 0.8 mm */
  hasMicroJoint?: boolean;
  /** Tọa độ điểm Gap giữ phôi tương ứng (nếu có) */
  gapMarker?: CncGapMarker;
}

export interface CncPreviewSheetWithGaps extends DxfPreviewSheet {
  gapMarkers?: CncGapMarker[];
  gapPartCount?: number;
}

export interface CncSheetExportResult {
  cncText: string;
  contours: CncContour[];
  stats: CncPreviewStatsSummary & { gapPartCount: number };
  gapMarkers: CncGapMarker[];
  gapPartCount: number;
  removedCoEdgeOverlaps: number;
}

/** Làm tròn 1 chữ số thập phân (không phát sinh `-0`) */
export function roundCnc1(value: number): number {
  if (!Number.isFinite(value)) {
    throw new TypeError('Tọa độ CNC phải là số hữu hạn.');
  }
  const r = Math.round(value * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

/** Định dạng tọa độ chuẩn 1 chữ số thập phân (không `-0.0`) */
export function formatCncCoord(value: number): string {
  return roundCnc1(value).toFixed(1);
}

function roundPt1(pt: CncPoint2D): CncPoint2D {
  return { x: roundCnc1(pt.x), y: roundCnc1(pt.y) };
}

function clampSafeY(y: number, maxY: number): number {
  const r = roundCnc1(y);
  if (r < 0 && r >= -0.2) return 0;
  if (r > maxY && r <= maxY + 0.2) return roundCnc1(maxY);
  return r;
}

function clampSafePtInSheet(pt: CncPoint2D, maxY: number): CncPoint2D {
  const x = roundCnc1(pt.x);
  return {
    x: x < 0 && x >= -0.2 ? 0 : x,
    y: clampSafeY(pt.y, maxY),
  };
}

/**
 * Xác định tọa độ `Y` kết thúc cho đường cắt đứt ngoài cùng tại `X_end` trên tấm tôn cuộn (`>= 6000 mm`):
 * - Khổ `1200 / 1205 mm`: khóa cứng `1202.0` (`Y: 0.0 → 1202.0`).
 * - Khổ cuộn khác (`>= 6000 mm`): `sheetWidth + 2.0`.
 */
export function resolveCoilCutoffYHigh(sheetWidth: number): number {
  if (sheetWidth >= 1199 && sheetWidth <= 1206) {
    return 1202;
  }
  return roundCnc1(sheetWidth + 2);
}

/**
 * Đảm bảo sau khi làm tròn 1 chữ số thập phân, bán kính cung `R` luôn thỏa `chord < 2 * R`
 * để bộ nội suy cung `G02/G03` không bao giờ báo lỗi hình học dây cung >= đường kính.
 */
export function ensureSafeArcRadius(
  from: CncPoint2D,
  to: CncPoint2D,
  rawRadius: number,
): number {
  const p1 = roundPt1(from);
  const p2 = roundPt1(to);
  const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  let r = Math.max(0.1, roundCnc1(rawRadius));
  if (chord >= 2 * r - 1e-4) {
    const minSafeR = Math.ceil((chord / 2 + 0.05) * 10) / 10;
    r = Math.max(r, roundCnc1(minSafeR));
  }
  return r;
}

function estimateSegmentLength(seg: CncSegment): number {
  const chord = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
  if (seg.type === 'G01') return chord;
  const r = Math.max(seg.radius, chord / 2 + 1e-6);
  const sinHalf = Math.min(1, chord / (2 * r));
  const theta = 2 * Math.asin(sinHalf);
  return r * theta;
}

/**
 * Tạo 4 cung `G03` 90° khép kín (CCW) cho lỗ tròn hoặc biên tròn (Vành V tròn 1 mảnh).
 * Tự chọn điểm cực bắt đầu (`0° / 90° / 180° / 270°`) nằm trong `[0..maxY]` và gần đầu cắt hiện tại nhất.
 */
function buildCircleSegments(
  cx: number,
  cy: number,
  radius: number,
  maxY: number,
  cursor: CncPoint2D | null,
): { start: CncPoint2D; segments: CncSegment[] } {
  const r = Math.max(0.5, roundCnc1(radius));
  const c = { x: roundCnc1(cx), y: roundCnc1(cy) };
  const quads: CncPoint2D[] = [
    clampSafePtInSheet({ x: c.x + r, y: c.y }, maxY), // 0°
    clampSafePtInSheet({ x: c.x, y: c.y + r }, maxY), // 90°
    clampSafePtInSheet({ x: c.x - r, y: c.y }, maxY), // 180°
    clampSafePtInSheet({ x: c.x, y: c.y - r }, maxY), // 270°
  ];

  let startIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < 4; i++) {
    const q = quads[i];
    if (q.y < -1e-6 || q.y > maxY + 1e-6) continue;
    const d = cursor ? Math.hypot(q.x - cursor.x, q.y - cursor.y) : i;
    if (d < bestDist) {
      bestDist = d;
      startIdx = i;
    }
  }

  const ordered = [0, 1, 2, 3].map((k) => quads[(startIdx + k) % 4]);
  const segments: CncSegment[] = [];
  for (let i = 0; i < 4; i++) {
    const from = ordered[i];
    const to = ordered[(i + 1) % 4];
    segments.push({
      type: 'G03',
      from,
      to,
      radius: ensureSafeArcRadius(from, to, r),
    });
  }
  return { start: ordered[0], segments };
}

/**
 * Tạo 1 contour kín duy nhất cho lỗ Oval (2 đoạn thẳng `G01` + 4 cung `G03` 90° CCW,
 * mỗi đầu bán nguyệt 180° tách thành 2 cung 90° để `chord < 2*R` đơn trị tuyệt đối).
 */
function buildOvalSegments(
  oval: ExtractedOvalSlot,
  maxY: number,
): { start: CncPoint2D; segments: CncSegment[] } {
  const p0 = clampSafePtInSheet(oval.p0, maxY);
  const p1 = clampSafePtInSheet(oval.p1, maxY);
  const p2 = clampSafePtInSheet(oval.p2, maxY);
  const p3 = clampSafePtInSheet(oval.p3, maxY);

  const axisRad = Math.atan2(oval.c1.y - oval.c2.y, oval.c1.x - oval.c2.x);
  const mid1 = clampSafePtInSheet(
    {
      x: oval.c1.x + oval.radius * Math.cos(axisRad),
      y: oval.c1.y + oval.radius * Math.sin(axisRad),
    },
    maxY,
  );
  const mid2 = clampSafePtInSheet(
    {
      x: oval.c2.x - oval.radius * Math.cos(axisRad),
      y: oval.c2.y - oval.radius * Math.sin(axisRad),
    },
    maxY,
  );

  const segments: CncSegment[] = [];
  const pushLine = (a: CncPoint2D, b: CncPoint2D) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) >= 0.05) {
      segments.push({ type: 'G01', from: a, to: b });
    }
  };
  const pushArc90 = (a: CncPoint2D, b: CncPoint2D) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) >= 0.05) {
      segments.push({
        type: 'G03',
        from: a,
        to: b,
        radius: ensureSafeArcRadius(a, b, oval.radius),
      });
    }
  };

  pushLine(p0, p1);
  pushArc90(p1, mid1);
  pushArc90(mid1, p2);
  pushLine(p2, p3);
  pushArc90(p3, mid2);
  pushArc90(mid2, p0);

  return { start: segments[0]?.from ?? p0, segments };
}

/**
 * Chuyển 1 `Polyline2D` tổng quát (có hoặc không có cung `bulge`) thành chuỗi `CncSegment`.
 * Các cung có góc quét > 90° tự động chia nhỏ thành nhiều cung `≤ 90°` để đảm bảo `chord < 2*R`.
 */
function buildPolylineSegments(
  poly: Polyline2D,
  maxY: number,
  cursor: CncPoint2D | null,
): { start: CncPoint2D; segments: CncSegment[]; isClosed: boolean } | null {
  const circle = extractCircleFromHolePolyline(poly);
  if (circle) {
    const res = buildCircleSegments(circle.cx, circle.cy, circle.radius, maxY, cursor);
    return { start: res.start, segments: res.segments, isClosed: true };
  }

  const oval = extractOvalSlotFromPolyline(poly);
  if (oval) {
    const res = buildOvalSegments(oval, maxY);
    return { start: res.start, segments: res.segments, isClosed: true };
  }

  const verts = poly.vertices;
  if (verts.length < 2) return null;

  const segments: CncSegment[] = [];
  const edgeCount = poly.closed ? verts.length : verts.length - 1;
  let curPt = clampSafePtInSheet(verts[0], maxY);
  const start = curPt;

  for (let i = 0; i < edgeCount; i++) {
    const v1 = verts[i];
    const v2 = verts[(i + 1) % verts.length];
    const p2 = clampSafePtInSheet(v2, maxY);
    const bulge = v1.bulge ?? 0;

    if (Math.abs(bulge) < 1e-6) {
      if (Math.hypot(p2.x - curPt.x, p2.y - curPt.y) >= 0.05) {
        segments.push({ type: 'G01', from: curPt, to: p2 });
        curPt = p2;
      }
      continue;
    }

    const dx = v2.x - v1.x;
    const dy = v2.y - v1.y;
    const chordRaw = Math.hypot(dx, dy);
    if (chordRaw < 0.05) continue;

    const theta = 4 * Math.atan(bulge);
    const sinHalf = Math.sin(theta / 2);
    const radiusRaw = Math.abs(chordRaw / (2 * sinHalf));
    if (!Number.isFinite(radiusRaw) || radiusRaw > 1e5) {
      if (Math.hypot(p2.x - curPt.x, p2.y - curPt.y) >= 0.05) {
        segments.push({ type: 'G01', from: curPt, to: p2 });
        curPt = p2;
      }
      continue;
    }
    const mx = (v1.x + v2.x) / 2;
    const my = (v1.y + v2.y) / 2;
    const nx = -dy / chordRaw;
    const ny = dx / chordRaw;
    const sagittaOffset = (chordRaw / 2) * ((1 - bulge * bulge) / (2 * bulge));
    const cx = mx + nx * sagittaOffset;
    const cy = my + ny * sagittaOffset;
    const startAngle = Math.atan2(v1.y - cy, v1.x - cx);

    const arcType: 'G02' | 'G03' = bulge > 0 ? 'G03' : 'G02';
    const subCount = Math.max(1, Math.ceil(Math.abs(theta) / (Math.PI / 2 - 1e-4)));

    for (let s = 1; s <= subCount; s++) {
      const nextPt =
        s === subCount
          ? p2
          : clampSafePtInSheet(
              {
                x: cx + radiusRaw * Math.cos(startAngle + (theta * s) / subCount),
                y: cy + radiusRaw * Math.sin(startAngle + (theta * s) / subCount),
              },
              maxY,
            );
      if (Math.hypot(nextPt.x - curPt.x, nextPt.y - curPt.y) >= 0.05) {
        segments.push({
          type: arcType,
          from: curPt,
          to: nextPt,
          radius: ensureSafeArcRadius(curPt, nextPt, radiusRaw),
        });
        curPt = nextPt;
      }
    }
  }

  if (segments.length === 0) return null;
  return { start, segments, isClosed: poly.closed };
}

function reverseSegments(segments: CncSegment[]): CncSegment[] {
  return [...segments].reverse().map((seg) => {
    if (seg.type === 'G01') {
      return { type: 'G01', from: seg.to, to: seg.from };
    }
    return {
      type: seg.type === 'G02' ? 'G03' : 'G02',
      from: seg.to,
      to: seg.from,
      radius: ensureSafeArcRadius(seg.to, seg.from, seg.radius),
    };
  });
}

function makeContour(
  id: number,
  stage: CutPathStep['stage'],
  start: CncPoint2D,
  segments: CncSegment[],
  isClosed: boolean,
  isCoilCutoff = false,
): CncContour {
  const end = segments[segments.length - 1]?.to ?? start;
  return {
    id,
    stage,
    startPoint: start,
    endPoint: end,
    segments,
    isClosed,
    ...(isCoilCutoff ? { isCoilCutoff: true } : {}),
  };
}

/**
 * Bảo đảm điểm mở cắt (`startPoint.y`) của mọi contour tuyệt đối nằm trong `[0..maxY]`.
 * Nếu là đường hở mà đầu bắt đầu vượt khỏi `[0..maxY]` còn đầu kết thúc nằm trong `[0..maxY]`, tự đảo chiều.
 */
function enforceSafePierce(contour: CncContour, maxY: number): CncContour {
  const startOk = contour.startPoint.y >= -1e-6 && contour.startPoint.y <= maxY + 1e-6;
  if (startOk) {
    const safeStart = clampSafePtInSheet(contour.startPoint, maxY);
    if (safeStart.x === contour.startPoint.x && safeStart.y === contour.startPoint.y) {
      return contour;
    }
    const segs = contour.segments.map((s, idx) =>
      idx === 0 ? { ...s, from: safeStart } : s,
    );
    return { ...contour, startPoint: safeStart, segments: segs };
  }

  const endOk = contour.endPoint.y >= -1e-6 && contour.endPoint.y <= maxY + 1e-6;
  if (!contour.isClosed && endOk) {
    const rev = reverseSegments(contour.segments);
    const safeStart = clampSafePtInSheet(rev[0].from, maxY);
    rev[0] = { ...rev[0], from: safeStart };
    return {
      ...contour,
      startPoint: safeStart,
      endPoint: rev[rev.length - 1].to,
      segments: rev,
    };
  }

  // Trường hợp biên đặc biệt: kẹp startPoint về [0..maxY] an toàn
  const clampedStart: CncPoint2D = {
    x: Math.max(0, roundCnc1(contour.startPoint.x)),
    y: Math.max(0, Math.min(roundCnc1(maxY), roundCnc1(contour.startPoint.y))),
  };
  const segs = contour.segments.map((s, idx) =>
    idx === 0 ? { ...s, from: clampedStart } : s,
  );
  return { ...contour, startPoint: clampedStart, segments: segs };
}

/**
 * Nối liên tục 2 contour hở liền kề cùng giai đoạn `part-divider` khi đầu mút chạm khít `<= 0.05 mm`
 * để giảm số lần đục mồi trên bậc chữ T / vát 45° trong cùng 1 cột.
 */
function tryMergeAdjacentDivider(prev: CncContour, next: CncContour): CncContour | null {
  if (prev.stage !== 'part-divider' || next.stage !== 'part-divider') return null;
  if (prev.isClosed || next.isClosed) return null;
  if (Math.hypot(prev.endPoint.x - next.startPoint.x, prev.endPoint.y - next.startPoint.y) <= 0.05) {
    return {
      ...prev,
      endPoint: next.endPoint,
      segments: [...prev.segments, ...next.segments],
    };
  }
  if (Math.hypot(prev.endPoint.x - next.endPoint.x, prev.endPoint.y - next.endPoint.y) <= 0.05) {
    const rev = reverseSegments(next.segments);
    return {
      ...prev,
      endPoint: rev[rev.length - 1].to,
      segments: [...prev.segments, ...rev],
    };
  }
  return null;
}

function formatLineNumber(index: number): string {
  return `N${String(index).padStart(2, '0')}`;
}

/**
 * Tuần tự hóa danh sách `CncContour` sang văn bản `.CNC` chuẩn máy cắt laser tôn cuộn Bodor Thinker 3.0:
 * - Tọa độ tuyệt đối đúng 1 chữ số thập phân (không `-0.0`).
 * - Đánh số dòng `N00..`, kết thúc dòng chuẩn `CRLF`.
 * - Lọc tuyệt đối mọi lệnh `G00` trùng tọa độ liên tiếp.
 * - Mở tia `T01` → `T10`, tắt tia `T20` → `T02`, kết thúc trực tiếp `M03` (KHÔNG có `G00 X0.0 Y0.0 Z0.0`).
 */
export function serializeCncContours(contours: CncContour[]): {
  cncText: string;
  lineCount: number;
} {
  const commands: string[] = [];
  let lastCmd = '';

  for (const contour of contours) {
    if (!contour.segments.length) continue;

    const g00Line = `G00 X${formatCncCoord(contour.startPoint.x)} Y${formatCncCoord(contour.startPoint.y)} Z0.0`;
    // Lọc G00 trùng tọa độ liên tiếp (nếu lệnh ngay trước là G00 cùng tọa độ)
    if (g00Line !== lastCmd) {
      commands.push(g00Line);
      lastCmd = g00Line;
    }

    commands.push('T01');
    commands.push('T10');
    lastCmd = 'T10';

    for (const seg of contour.segments) {
      if (seg.type === 'G01') {
        const line = `G01 X${formatCncCoord(seg.to.x)} Y${formatCncCoord(seg.to.y)} Z0.0`;
        commands.push(line);
        lastCmd = line;
      } else {
        const safeR = ensureSafeArcRadius(seg.from, seg.to, seg.radius);
        const line = `${seg.type} X${formatCncCoord(seg.to.x)} Y${formatCncCoord(seg.to.y)} R${formatCncCoord(safeR)}`;
        commands.push(line);
        lastCmd = line;
      }
    }

    commands.push('T20');
    commands.push('T02');
    lastCmd = 'T02';
  }

  commands.push('M03');

  const numbered = commands.map((cmd, idx) => `${formatLineNumber(idx)} ${cmd}`);
  return {
    cncText: `${numbered.join('\r\n')}\r\n`,
    lineCount: numbered.length,
  };
}

function isMainCutoffReleaseOp(
  op: OrderedSheetCutOp,
  mainCutX: number | null,
  sheetWidth: number,
): boolean {
  if (mainCutX === null) return false;
  if (op.kind !== 'contour' || op.stage !== 'y-release' || op.poly.closed) return false;
  const verts = op.poly.vertices;
  if (verts.length < 2) return false;
  const first = verts[0];
  const last = verts[verts.length - 1];
  if (Math.abs(first.x - mainCutX) > 0.2 || Math.abs(last.x - mainCutX) > 0.2) return false;
  const yMin = Math.min(first.y, last.y);
  const yMax = Math.max(first.y, last.y);
  return yMin <= 1.0 && yMax >= sheetWidth - 1.0;
}

/**
 * Xác định tấm có chạy chế độ cắt đứt Tôn cuộn (`Y: 0.0 → sheetWidth + 2.0`) hay không:
 * - Ưu tiên cờ tường minh `sheet.isCoilMode` do lõi Trải tấm gán theo độ dày (`t <= 1.5 mm` = true, `t > 1.5 mm` = false).
 * - Tương thích ngược với đối tượng `NestedSheet` dựng tay không gán `isCoilMode`: xét `thickness <= 1.5` & `sheetLength >= 6000`.
 */
export function isCoilNestingSheet(sheet: NestedSheet): boolean {
  if (typeof sheet.isCoilMode === 'boolean') {
    return sheet.isCoilMode;
  }
  return sheet.thickness <= 1.5 + 1e-6 && sheet.sheetLength >= COIL_MIN_SHEET_LENGTH_MM;
}

interface VerticalOuterEdge {
  edgeIdx: number;
  x: number;
  yLow: number;
  yHigh: number;
  length: number;
}

function getOuterContour(pl: NestedPartPlacement): Polyline2D | null {
  if (!pl.contours || pl.contours.length === 0) return null;
  return pl.contours.find((c) => c.kind !== 'inner-contour') ?? pl.contours[0];
}

function extractStraightVerticalEdges(poly: Polyline2D, minLength = 4.0): VerticalOuterEdge[] {
  if (!poly.closed || poly.vertices.length < 4) return [];
  const verts = poly.vertices;
  const n = verts.length;
  const edges: VerticalOuterEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    if (Math.abs(a.bulge ?? 0) > 1e-6) continue;
    if (Math.abs(a.x - b.x) > 0.1) continue;
    const len = Math.abs(b.y - a.y);
    if (len < minLength) continue;
    edges.push({
      edgeIdx: i,
      x: roundCnc1((a.x + b.x) / 2),
      yLow: Math.min(a.y, b.y),
      yHigh: Math.max(a.y, b.y),
      length: len,
    });
  }
  return edges;
}

/** Kiểm tra góc xoay có phải góc trực giao (0° / 90° / 180° / 270°) hay không */
export function isOrthogonalCncAngle(rotationDeg: number): boolean {
  if (!Number.isFinite(rotationDeg)) return true;
  const norm = ((rotationDeg % 360) + 360) % 360;
  const rem = norm % 90;
  return rem <= 0.05 || Math.abs(rem - 90) <= 0.05;
}

/**
 * Kiểm tra 1 phôi trên tấm tôn có thuộc diện tự động tạo `Gap giữ phôi 0.8 mm` hay không:
 * - Áp dụng cho mọi thanh thẳng có bề rộng thực trên tấm `<= 80 mm` (gồm cả `V40×40` khổ 80 mm & `V30×30` khổ 60 mm)
 *   khi đặt đứng trực giao song song trục Y (`90° / 270°`, `placedHeight > placedWidth`) và có cạnh dọc chính dài.
 * - Tự động TẮT với mọi thanh xoay góc chéo (không trực giao), thanh nằm ngang, `V50×50` (100 mm), `V80×30` (110 mm) hay vành tròn.
 */
export function isNarrowVerticalGapPart(pl: NestedPartPlacement): boolean {
  if (pl.flangeType === 'vanh-v-tron') return false;
  if (!isOrthogonalCncAngle(pl.rotationDeg)) return false;
  const outer = getOuterContour(pl);
  if (!outer || !outer.closed || outer.vertices.length < 4) return false;
  const bbox = computePolylinesBBox([outer]);
  const actualW = bbox.maxX - bbox.minX;
  const actualH = bbox.maxY - bbox.minY;
  if (actualW > NARROW_BAR_GAP_MAX_WIDTH_MM + 0.05) return false;
  if (pl.placedWidth > NARROW_BAR_GAP_MAX_WIDTH_MM + 0.05) return false;
  if (actualH <= actualW + 0.5) return false;
  const vertEdges = extractStraightVerticalEdges(outer, 4.0);
  if (vertEdges.length === 0) return false;
  const maxVertLen = Math.max(...vertEdges.map((e) => e.length));
  return maxVertLen >= Math.max(4.0, actualH * 0.35);
}

/**
 * Mở 1 điểm Gap giữ phôi đúng `gapMm` (`0.8 mm`) ngay tại vị trí `(xE, midY)` trên cạnh thẳng đứng `edgeIdx`:
 * - Điểm đục mồi đặt tại `midY + dirY * 0.4`, cắt trọn 1 vòng biên ngoài và dừng sớm tại `midY - dirY * 0.4`.
 * - Giữ nguyên đúng 1 điểm đục mồi duy nhất (không tạo điểm đục thứ 2), bảo toàn 100% cung `bulge`, ngàm & Khấu Chấn V.
 */
export function applyMicroJointGapToPolyline(
  poly: Polyline2D,
  edgeIdx: number,
  midY: number,
  gapMm = NARROW_BAR_GAP_WIDTH_MM,
  partUid?: string,
): { openPoly: Polyline2D; marker: CncGapMarker } {
  const verts = poly.vertices;
  const n = verts.length;
  const vA = verts[edgeIdx];
  const vB = verts[(edgeIdx + 1) % n];
  const xE = roundCnc1((vA.x + vB.x) / 2);
  const dirY = vB.y >= vA.y ? 1 : -1;
  const halfGap = roundCnc1(gapMm / 2);
  const roundedMidY = roundCnc1(midY);
  const pStart: Vertex2D = { x: xE, y: roundCnc1(roundedMidY + dirY * halfGap) };
  const pEnd: Vertex2D = { x: xE, y: roundCnc1(roundedMidY - dirY * halfGap) };

  const rawVerts: Vertex2D[] = [pStart];
  for (let step = 1; step <= n; step++) {
    const idx = (edgeIdx + step) % n;
    const v = verts[idx];
    if (step === n) {
      // Đỉnh cuối của vòng là vA; đoạn tiếp theo đi thẳng tới pEnd nên không mang bulge
      rawVerts.push({ x: v.x, y: v.y });
    } else {
      rawVerts.push(
        v.bulge !== undefined && Math.abs(v.bulge) > 1e-9
          ? { x: v.x, y: v.y, bulge: v.bulge }
          : { x: v.x, y: v.y },
      );
    }
  }
  rawVerts.push(pEnd);

  const dedupVerts: Vertex2D[] = [];
  for (const rv of rawVerts) {
    const prev = dedupVerts[dedupVerts.length - 1];
    if (prev && Math.hypot(rv.x - prev.x, rv.y - prev.y) < 1e-4) {
      if (rv.bulge !== undefined && Math.abs(rv.bulge) > 1e-9) {
        dedupVerts[dedupVerts.length - 1] = { ...prev, bulge: rv.bulge };
      }
      continue;
    }
    dedupVerts.push(rv);
  }

  return {
    openPoly: {
      closed: false,
      kind: 'outer',
      vertices: dedupVerts,
    },
    marker: {
      x: xE,
      y: roundedMidY,
      gapMm: roundCnc1(gapMm),
      axis: 'vertical',
      ...(partUid ? { partUid } : {}),
    },
  };
}

interface SheetGapPreparation {
  effectiveSheet: NestedSheet;
  gapReplacementByContour: Map<Polyline2D, { openPoly: Polyline2D; marker: CncGapMarker }>;
  gapMarkers: CncGapMarker[];
  gapPartCount: number;
}

/** Xác định hoành độ X cắt đứt cuộn hiệu lực trên tấm Tôn cuộn (`t <= 1.5 mm` & dài `>= 6000 mm`) */
function resolveCoilMainCutX(sheet: NestedSheet): number | null {
  if (sheet.remnantPlan?.mainCutX !== undefined && sheet.remnantPlan.mainCutX !== null) {
    return sheet.remnantPlan.mainCutX;
  }
  if (!isCoilNestingSheet(sheet) || sheet.placements.length === 0) return null;
  let maxX = 0;
  for (const pl of sheet.placements) {
    const rightX = pl.x + pl.placedWidth;
    if (rightX > maxX) maxX = rightX;
  }
  return maxX > 0 ? roundCnc1(maxX) : null;
}

/**
 * Chọn cạnh dài đứng tối ưu để đặt đúng 1 điểm `Gap giữ phôi 0.8 mm` cho 1 thanh hẹp (`<= 80 mm`):
 * - Khóa cứng `[GAP-3]`: trên Tôn cuộn (`isCoil`), nếu thanh nằm sát mép phải `X_end` (`mainCutX`),
 *   tuyệt đối loại cạnh chạm `mainCutX` (`edge.x >= mainCutX - 0.25`) khỏi tập ứng viên để luôn đặt Gap ở cạnh trái (`x < mainCutX`),
 *   đảm bảo đường cắt đứt cuộn `main-y` (`Y: 0 → sheetWidth + 2`) không bao giờ cắt đứt mối giữ.
 */
function selectBestGapEdgeForPart(
  pl: NestedPartPlacement,
  outer: Polyline2D,
  isCoil: boolean,
  mainCutX: number | null,
  sheetLength: number,
  overlapsAnyOtherPartAt: (selfUid: string, xE: number, midY: number) => boolean,
  existingGapMarkers: CncGapMarker[],
): { edge: VerticalOuterEdge; midY: number } | null {
  const allVerts = extractStraightVerticalEdges(outer, 4.0);
  if (allVerts.length === 0) return null;
  const maxLen = Math.max(...allVerts.map((e) => e.length));
  const longVerts = allVerts.filter((e) => e.length >= maxLen * 0.5);

  interface ScoredCandidate {
    edge: VerticalOuterEdge;
    midY: number;
    rank: number;
    isCoilCutoffEdge: boolean;
  }

  const rawCandidates: ScoredCandidate[] = [];
  for (const edge of longVerts) {
    const midY = roundCnc1((edge.yLow + edge.yHigh) / 2);
    if (midY - 0.45 <= edge.yLow || midY + 0.45 >= edge.yHigh) continue;

    const isCoilCutoffEdge =
      isCoil && mainCutX !== null && edge.x >= mainCutX - 0.25;
    const isSheetBorderEdge = edge.x <= 0.15 || edge.x >= sheetLength - 0.15;
    const overlapsOther = overlapsAnyOtherPartAt(pl.uid, edge.x, midY);
    const matchesExistingGap = existingGapMarkers.some(
      (g) => Math.abs(g.x - edge.x) <= 0.15 && Math.abs(g.y - midY) <= 0.05,
    );
    const oppositeTouchesExistingGap = longVerts.some(
      (other) =>
        other !== edge &&
        existingGapMarkers.some(
          (g) =>
            Math.abs(g.x - other.x) <= 0.15 &&
            g.y >= other.yLow - 0.6 &&
            g.y <= other.yHigh + 0.6,
        ),
    );

    let rank = 6;
    if (!isCoilCutoffEdge && !isSheetBorderEdge && !overlapsOther && !oppositeTouchesExistingGap) {
      rank = 1;
    } else if (!isCoilCutoffEdge && !isSheetBorderEdge && matchesExistingGap) {
      rank = 2;
    } else if (!isCoilCutoffEdge && !isSheetBorderEdge && !overlapsOther) {
      rank = 3;
    } else if (!isCoilCutoffEdge && !isSheetBorderEdge) {
      rank = 4;
    } else if (!isCoilCutoffEdge) {
      rank = 5;
    }

    rawCandidates.push({ edge, midY, rank, isCoilCutoffEdge });
  }

  if (rawCandidates.length === 0) return null;
  // Khóa cứng cạnh trái khi còn ít nhất 1 cạnh không chạm đường cắt đứt cuộn `mainCutX`
  const nonCutoffCandidates = rawCandidates.filter((c) => !c.isCoilCutoffEdge);
  const pool = nonCutoffCandidates.length > 0 ? nonCutoffCandidates : rawCandidates;

  pool.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.edge.length - a.edge.length ||
      b.edge.x - a.edge.x,
  );
  return { edge: pool[0].edge, midY: pool[0].midY };
}

/**
 * Chuẩn bị kế hoạch Gap giữ phôi cho 1 tấm tôn:
 * - Tách mọi thanh hẹp đứng trục Y (`<= 80 mm`) ra khỏi `Cắt Trùng Đường` (`coEdgeEligible = false`)
 *   nhưng vẫn giữ biên kín khi đưa vào `buildSheetCutPlan` để `trimRemnantLinesAgainstStandaloneContours`
 *   tự trừ sạch đường tách tôn thừa trùng cạnh.
 * - Chọn cạnh dài đứng tối ưu để đặt đúng 1 điểm Gap `0.8 mm` (tránh cắt đứt cuộn `X_end`, tránh mép ngoài,
 *   ưu tiên cạnh thoáng hoặc ghép chung điểm Gap nếu 2 thanh hẹp đứng sát nhau ở khe 0 mm).
 */
function prepareSheetGapPlan(sheet: NestedSheet): SheetGapPreparation {
  const isCoil = isCoilNestingSheet(sheet);
  const mainCutX = resolveCoilMainCutX(sheet);
  const gapReplacementByContour = new Map<
    Polyline2D,
    { openPoly: Polyline2D; marker: CncGapMarker }
  >();
  const gapMarkers: CncGapMarker[] = [];

  const gapUidSet = new Set<string>();
  const verticalSegmentsByUid = new Map<string, VerticalOuterEdge[]>();

  for (const pl of sheet.placements) {
    const outer = getOuterContour(pl);
    if (outer) {
      verticalSegmentsByUid.set(pl.uid, extractStraightVerticalEdges(outer, 1.0));
    }
    if (isNarrowVerticalGapPart(pl)) {
      gapUidSet.add(pl.uid);
    }
  }

  if (gapUidSet.size === 0) {
    return {
      effectiveSheet: sheet,
      gapReplacementByContour,
      gapMarkers,
      gapPartCount: 0,
    };
  }

  const effectivePlacements = sheet.placements.map((pl) =>
    gapUidSet.has(pl.uid) ? { ...pl, coEdgeEligible: false } : pl,
  );
  const effectiveSheet: NestedSheet = {
    ...sheet,
    placements: effectivePlacements,
  };

  const overlapsAnyOtherPartAt = (selfUid: string, xE: number, midY: number): boolean => {
    for (const [otherUid, segs] of verticalSegmentsByUid.entries()) {
      if (otherUid === selfUid) continue;
      for (const s of segs) {
        if (Math.abs(s.x - xE) <= 0.15 && midY >= s.yLow - 0.6 && midY <= s.yHigh + 0.6) {
          return true;
        }
      }
    }
    return false;
  };

  const sortedGapPlacements = effectivePlacements
    .filter((pl) => gapUidSet.has(pl.uid))
    .sort((a, b) => a.x - b.x || a.y - b.y);

  for (const pl of sortedGapPlacements) {
    const outer = getOuterContour(pl);
    if (!outer) continue;
    const chosen = selectBestGapEdgeForPart(
      pl,
      outer,
      isCoil,
      mainCutX,
      sheet.sheetLength,
      overlapsAnyOtherPartAt,
      gapMarkers,
    );
    if (!chosen) continue;

    const builtGap = applyMicroJointGapToPolyline(
      outer,
      chosen.edge.edgeIdx,
      chosen.midY,
      NARROW_BAR_GAP_WIDTH_MM,
      pl.uid,
    );
    gapReplacementByContour.set(outer, builtGap);
    gapMarkers.push(builtGap.marker);
  }

  return {
    effectiveSheet,
    gapReplacementByContour,
    gapMarkers,
    gapPartCount: gapMarkers.length,
  };
}

/**
 * Tính nhanh danh sách điểm `Gap giữ phôi 0.8 mm` & số thanh có Gap cho 1 tấm tôn (1 nguồn chân lý chung với `.CNC`).
 * Không sinh chuỗi G-code nên chạy rất nhẹ, dùng trực tiếp cho giao diện Trải tấm & thẻ danh sách tấm.
 */
export function computeSheetGapSummary(sheet: NestedSheet): {
  gapMarkers: CncGapMarker[];
  gapPartCount: number;
} {
  const prep = prepareSheetGapPlan(sheet);
  return {
    gapMarkers: prep.gapMarkers,
    gapPartCount: prep.gapPartCount,
  };
}

interface ProtectedGapSpan {
  x: number;
  yMin: number;
  yMax: number;
  ownerContourId: number;
}

function subtractVerticalSpans(
  yStart: number,
  yEnd: number,
  cuts: Array<[number, number]>,
): Array<[number, number]> {
  const goesUp = yEnd >= yStart;
  const baseLow = Math.min(yStart, yEnd);
  const baseHigh = Math.max(yStart, yEnd);
  let rem: Array<[number, number]> = [[baseLow, baseHigh]];

  for (const [cLow, cHigh] of cuts) {
    const next: Array<[number, number]> = [];
    for (const [rLow, rHigh] of rem) {
      if (cHigh <= rLow + 0.05 || cLow >= rHigh - 0.05) {
        next.push([rLow, rHigh]);
      } else {
        if (cLow > rLow + 0.05) next.push([rLow, cLow]);
        if (cHigh < rHigh - 0.05) next.push([cHigh, rHigh]);
      }
    }
    rem = next;
  }

  const ordered = goesUp ? rem : [...rem].reverse().map(([a, b]): [number, number] => [b, a]);
  return ordered.filter(([a, b]) => Math.abs(b - a) >= MIN_PROTECTED_SUBSEGMENT_MM);
}

/**
 * Hậu kiểm bảo vệ toàn bộ mối `Gap giữ phôi 0.8 mm` trên mọi contour khác:
 * - Nếu bất kỳ đoạn thẳng đứng `G01` của thanh kế bên hoặc đường `Co-Edge` nào đi đè ngang qua
 *   mối nối `[midY - 0.4, midY + 0.4]` tại `x = gap.x`, tự động ngắt né đúng `0.8 mm`.
 * - Rào chắn G-code sạch: loại bỏ mọi đoạn cắt thừa `< 0.2 mm` sau khi ngắt và bảo đảm 100%
 *   điểm đục mồi mới nằm tuyệt đối trong `[0..maxY]`.
 */
function protectGapsInOtherContours(
  contours: CncContour[],
  protectedGaps: ProtectedGapSpan[],
  maxY: number,
): CncContour[] {
  if (protectedGaps.length === 0) return contours;

  const result: CncContour[] = [];
  let nextId = 1;

  for (const contour of contours) {
    if (contour.isCoilCutoff || contour.stage === 'hole') {
      result.push({ ...contour, id: nextId++ });
      continue;
    }

    const otherGaps = protectedGaps.filter((g) => g.ownerContourId !== contour.id);
    if (otherGaps.length === 0) {
      result.push({ ...contour, id: nextId++ });
      continue;
    }

    let wasSplit = false;
    const subSegmentLists: CncSegment[][] = [];
    let currentSegs: CncSegment[] = [];

    const flushCurrent = () => {
      if (currentSegs.length > 0) {
        subSegmentLists.push(currentSegs);
        currentSegs = [];
      }
    };

    for (const seg of contour.segments) {
      if (seg.type !== 'G01' || Math.abs(seg.from.x - seg.to.x) > 0.15) {
        currentSegs.push(seg);
        continue;
      }

      const sx = roundCnc1((seg.from.x + seg.to.x) / 2);
      const sLow = Math.min(seg.from.y, seg.to.y);
      const sHigh = Math.max(seg.from.y, seg.to.y);
      const overlappingCuts: Array<[number, number]> = [];
      for (const g of otherGaps) {
        if (Math.abs(g.x - sx) <= 0.15 && g.yMax > sLow + 0.05 && g.yMin < sHigh - 0.05) {
          overlappingCuts.push([g.yMin, g.yMax]);
        }
      }

      if (overlappingCuts.length === 0) {
        currentSegs.push(seg);
        continue;
      }

      wasSplit = true;
      const pieces = subtractVerticalSpans(seg.from.y, seg.to.y, overlappingCuts);
      if (pieces.length === 0) {
        flushCurrent();
        continue;
      }

      for (let pi = 0; pi < pieces.length; pi++) {
        const [pFromY, pToY] = pieces[pi];
        const pieceSeg: CncSegment = {
          type: 'G01',
          from: clampSafePtInSheet({ x: sx, y: pFromY }, maxY),
          to: clampSafePtInSheet({ x: sx, y: pToY }, maxY),
        };
        if (Math.hypot(pieceSeg.to.x - pieceSeg.from.x, pieceSeg.to.y - pieceSeg.from.y) < MIN_PROTECTED_SUBSEGMENT_MM) {
          continue;
        }

        const connectsToStart =
          pi === 0 &&
          Math.hypot(pieceSeg.from.x - seg.from.x, pieceSeg.from.y - seg.from.y) <= 0.08;
        const connectsToEnd =
          pi === pieces.length - 1 &&
          Math.hypot(pieceSeg.to.x - seg.to.x, pieceSeg.to.y - seg.to.y) <= 0.08;

        if (connectsToStart) {
          currentSegs.push(pieceSeg);
          if (!connectsToEnd) {
            flushCurrent();
          }
        } else {
          flushCurrent();
          if (connectsToEnd) {
            currentSegs.push(pieceSeg);
          } else {
            subSegmentLists.push([pieceSeg]);
          }
        }
      }
    }
    flushCurrent();

    if (!wasSplit) {
      result.push({ ...contour, id: nextId++ });
      continue;
    }

    for (const segList of subSegmentLists) {
      const cleaned = segList.filter((s) => estimateSegmentLength(s) >= MIN_PROTECTED_SUBSEGMENT_MM);
      if (cleaned.length === 0) continue;
      const totalLen = cleaned.reduce((sum, s) => sum + estimateSegmentLength(s), 0);
      if (totalLen < MIN_PROTECTED_SUBSEGMENT_MM) continue;
      const subContour = enforceSafePierce(
        makeContour(
          nextId++,
          contour.stage,
          cleaned[0].from,
          cleaned,
          false,
          contour.isCoilCutoff,
        ),
        maxY,
      );
      if (contour.hasMicroJoint) {
        subContour.hasMicroJoint = true;
        subContour.gapMarker = contour.gapMarker;
      }
      result.push(subContour);
    }
  }

  return result;
}

/**
 * Xuất file `.CNC` hoàn chỉnh cho ĐÚNG 1 TẤM TÔN Trải tấm:
 * - Hệ trục Bodor: `X: 0 → X_max` dọc tấm, `Y: 0 → sheetWidth` ngang khổ tôn (riêng cắt đứt Tôn cuộn `Y: 0.0 → sheetWidth + 2.0`).
 * - Tự động tạo đúng 1 điểm `Gap giữ phôi 0.8 mm` ở giữa cạnh dài (không thêm điểm đục mồi thứ 2) và tự tách biên độc lập
 *   khỏi `Cắt Trùng Đường` cho mọi thanh hẹp `<= 80 mm` đặt đứng dọc trục Y (`V40×40`, `V30×30`...).
 * - Giữ trọn chu trình cuốn chiếu từng cột `Trái → Phải`: trọn bộ lỗ từng thanh (zíc-zắc, cung `G02/G03`)
 *   → đường chia ngang & bậc chữ T giữ neo → đường đứng chốt cột gom mượt Khấu Chấn V `1×2 mm`
 *   → nhánh tôn thừa Kiểu B (0 cắt đè 4 mép ngoài) → đường cắt đứt cuối tấm cuộn ở bước cuối cùng.
 * - Tuyệt đối không xuất nét khắc `MARK` vào file `.CNC`.
 */
export function exportNestingSheetToCnc(
  sheet: NestedSheet,
  coEdge = false,
): CncSheetExportResult {
  const gapPrep = prepareSheetGapPlan(sheet);
  const plan = buildSheetCutPlan(gapPrep.effectiveSheet, coEdge);
  const maxY = roundCnc1(sheet.sheetWidth);
  const isCoil = isCoilNestingSheet(sheet);
  const mainCutX = resolveCoilMainCutX(sheet);
  const cutoffYHigh = isCoil ? resolveCoilCutoffYHigh(sheet.sheetWidth) : maxY;

  let contours: CncContour[] = [];
  const protectedGaps: ProtectedGapSpan[] = [];
  let cursor: CncPoint2D | null = null;
  let nextId = 1;
  let hasCoilCutoff = false;

  const pushContour = (rawContour: CncContour) => {
    const safe = enforceSafePierce(rawContour, maxY);
    const prev = contours[contours.length - 1];
    if (prev && !prev.hasMicroJoint && !safe.hasMicroJoint) {
      const merged = tryMergeAdjacentDivider(prev, safe);
      if (merged) {
        contours[contours.length - 1] = merged;
        cursor = merged.endPoint;
        return;
      }
    }
    contours.push(safe);
    cursor = safe.endPoint;
  };

  for (const op of plan.orderedOps) {
    if (op.kind === 'hole') {
      const built = buildPolylineSegments(op.poly, maxY, cursor);
      if (built) {
        pushContour(makeContour(nextId++, 'hole', built.start, built.segments, built.isClosed));
      }
      continue;
    }

    if (op.kind === 'contour') {
      const gapRep = gapPrep.gapReplacementByContour.get(op.poly);
      if (gapRep) {
        const built = buildPolylineSegments(gapRep.openPoly, maxY, cursor);
        if (built) {
          const cid = nextId++;
          const contour = makeContour(cid, 'part-standalone', built.start, built.segments, false);
          contour.hasMicroJoint = true;
          contour.gapMarker = gapRep.marker;
          pushContour(contour);
          const halfGap = roundCnc1(gapRep.marker.gapMm / 2);
          protectedGaps.push({
            x: gapRep.marker.x,
            yMin: roundCnc1(gapRep.marker.y - halfGap),
            yMax: roundCnc1(gapRep.marker.y + halfGap),
            ownerContourId: cid,
          });
        }
        continue;
      }

      const isFinalCoilRelease = isCoil && isMainCutoffReleaseOp(op, mainCutX, sheet.sheetWidth);
      const built = buildPolylineSegments(op.poly, maxY, cursor);
      if (!built) continue;

      let segs = built.segments;
      let start = built.start;

      if (isFinalCoilRelease) {
        // Khóa cứng chiều đi lên `Y: 0.0 → cutoffYHigh` (1202.0) trong cùng 1 contour duy nhất
        const endY = segs[segs.length - 1].to.y;
        if (start.y > endY) {
          segs = reverseSegments(segs);
          start = segs[0].from;
        }
        const xEnd = roundCnc1(mainCutX ?? segs[segs.length - 1].to.x);
        // Đảm bảo điểm đầu chốt tại Y = 0.0
        if (start.y > 0.05) {
          const p0: CncPoint2D = { x: xEnd, y: 0 };
          segs = [{ type: 'G01', from: p0, to: start }, ...segs];
          start = p0;
        } else {
          start = { x: start.x, y: 0 };
          segs[0] = { ...segs[0], from: start };
        }
        // Nối thẳng đỉnh cuối từ sheetWidth lên cutoffYHigh (1202.0) mà không tạo điểm đục mồi mới
        const lastSeg = segs[segs.length - 1];
        const topTarget: CncPoint2D = { x: xEnd, y: cutoffYHigh };
        if (
          lastSeg.type === 'G01' &&
          Math.abs(lastSeg.from.x - xEnd) <= 0.05 &&
          Math.abs(lastSeg.to.x - xEnd) <= 0.05
        ) {
          segs[segs.length - 1] = { type: 'G01', from: lastSeg.from, to: topTarget };
        } else if (Math.hypot(topTarget.x - lastSeg.to.x, topTarget.y - lastSeg.to.y) >= 0.05) {
          segs.push({ type: 'G01', from: lastSeg.to, to: topTarget });
        }
        hasCoilCutoff = true;
        pushContour(makeContour(nextId++, op.stage, start, segs, false, true));
      } else {
        pushContour(makeContour(nextId++, op.stage, start, segs, built.isClosed));
      }
      continue;
    }

    // op.kind === 'remnant'
    const rc = op.line;
    if (rc.kind === 'main-y') {
      const x = roundCnc1(rc.x1);
      if (isCoil) {
        // Trên Tôn cuộn, không xuất đoạn main-y bị xén cụt (VD 705 → 1202 do thanh standalone đứng sát X_end):
        // đường cắt đứt cuộn tại mainCutX luôn được khóa chốt ở cuối thành đúng 1 nét liền mạch Y: 0.0 → cutoffYHigh (1202.0).
        if (mainCutX !== null && Math.abs(x - mainCutX) <= 0.25) {
          continue;
        }
        const yStart = clampSafeY(Math.min(rc.y1, rc.y2), maxY);
        const rawYMax = Math.max(rc.y1, rc.y2);
        const yEnd = rawYMax >= sheet.sheetWidth - 1.0 ? cutoffYHigh : roundCnc1(rawYMax);
        const p1: CncPoint2D = { x, y: yStart <= 0.2 ? 0 : yStart };
        const p2: CncPoint2D = { x, y: yEnd };
        if (Math.hypot(p2.x - p1.x, p2.y - p1.y) >= 0.05) {
          if (p2.y >= cutoffYHigh - 0.1) hasCoilCutoff = true;
          pushContour(
            makeContour(
              nextId++,
              'remnant-main',
              p1,
              [{ type: 'G01', from: p1, to: p2 }],
              false,
              p2.y >= cutoffYHigh - 0.1,
            ),
          );
        }
      } else {
        const p1 = clampSafePtInSheet({ x: rc.x1, y: rc.y1 }, maxY);
        const p2 = clampSafePtInSheet({ x: rc.x2, y: rc.y2 }, maxY);
        if (Math.hypot(p2.x - p1.x, p2.y - p1.y) >= 0.05) {
          pushContour(
            makeContour(nextId++, 'remnant-main', p1, [{ type: 'G01', from: p1, to: p2 }], false),
          );
        }
      }
    } else {
      const p1 = clampSafePtInSheet({ x: rc.x1, y: rc.y1 }, maxY);
      const p2 = clampSafePtInSheet({ x: rc.x2, y: rc.y2 }, maxY);
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) >= 0.05) {
        pushContour(
          makeContour(nextId++, 'remnant-branch', p1, [{ type: 'G01', from: p1, to: p2 }], false),
        );
      }
    }
  }

  // Bảo vệ cuối cho tấm cuộn >= 6000 mm: nếu mainCutX tồn tại mà chưa có đường cắt đứt tới cutoffYHigh (VD trường hợp standalone che hết main-y),
  // bổ sung 1 đường cắt đứt sạch cuối cùng Y: 0.0 → cutoffYHigh tại X_end.
  if (isCoil && mainCutX !== null && !hasCoilCutoff && sheet.placements.length > 0) {
    const x = roundCnc1(mainCutX);
    const p1: CncPoint2D = { x, y: 0 };
    const p2: CncPoint2D = { x, y: cutoffYHigh };
    hasCoilCutoff = true;
    pushContour(
      makeContour(nextId++, 'remnant-main', p1, [{ type: 'G01', from: p1, to: p2 }], false, true),
    );
  }

  // Hậu kiểm bảo vệ toàn bộ mối Gap 0.8 mm khỏi bị thanh kế bên / Co-Edge cắt đứt
  if (protectedGaps.length > 0) {
    contours = protectGapsInOtherContours(contours, protectedGaps, maxY);
  }

  // Tính thông số hành trình cắt & chạy không tải thực tế từ danh sách contour cuối cùng
  let totalCutLengthMm = 0;
  let totalRapidLengthMm = 0;
  let maxXSeen = 0;
  let maxYSeen = 0;
  let prevEnd: CncPoint2D | null = null;

  for (const c of contours) {
    if (prevEnd) {
      totalRapidLengthMm += Math.hypot(c.startPoint.x - prevEnd.x, c.startPoint.y - prevEnd.y);
    }
    if (c.startPoint.x > maxXSeen) maxXSeen = c.startPoint.x;
    if (c.startPoint.y > maxYSeen) maxYSeen = c.startPoint.y;
    for (const seg of c.segments) {
      totalCutLengthMm += estimateSegmentLength(seg);
      if (seg.to.x > maxXSeen) maxXSeen = seg.to.x;
      if (seg.to.y > maxYSeen) maxYSeen = seg.to.y;
    }
    prevEnd = c.endPoint;
  }

  const { cncText, lineCount } = serializeCncContours(contours);

  return {
    cncText,
    contours,
    gapMarkers: gapPrep.gapMarkers,
    gapPartCount: gapPrep.gapPartCount,
    removedCoEdgeOverlaps: plan.removedCoEdgeOverlaps,
    stats: {
      pierceCount: contours.length,
      totalCutLengthMm: Math.round(totalCutLengthMm),
      totalRapidLengthMm: Math.round(totalRapidLengthMm),
      lineCount,
      maxX: cleanCoord(roundCnc1(maxXSeen)),
      maxY: cleanCoord(roundCnc1(maxYSeen)),
      hasCoilCutoff,
      gapPartCount: gapPrep.gapPartCount,
    },
  };
}

/**
 * Đóng gói bộ Trải tấm thành 1 file `.ZIP` chứa các file `.CNC` (`<LSX>_#1.cnc`, `<LSX>_#2.cnc`, ...).
 */
export async function exportNestingToCncZip(
  lsx: string,
  nesting: NestingResult,
): Promise<{
  zipBlob: Blob;
  zipUint8Array: Uint8Array;
  fileNames: string[];
  sheetStats: CncPreviewStatsSummary[];
}> {
  const zip = new JSZip();
  const fileNames: string[] = [];
  const sheetStats: CncPreviewStatsSummary[] = [];

  for (const sheet of nesting.sheets) {
    const filename = buildNestingSheetCncFilename(lsx, sheet.sheetIndex);
    const exported = exportNestingSheetToCnc(sheet, nesting.config.coEdge);
    zip.file(filename, exported.cncText);
    fileNames.push(filename);
    sheetStats.push(exported.stats);
  }

  const zipUint8Array = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const safeBytes = new Uint8Array(zipUint8Array);
  const zipBlob = new Blob([safeBytes], { type: 'application/zip' });
  return { zipBlob, zipUint8Array, fileNames, sheetStats };
}

/**
 * Tạo dữ liệu xem trước `.CNC` 1:1 cho 1 tấm tôn (hiển thị trong cửa sổ Xem trước Trải tấm
 * cùng đầy đủ thông số: tên file `.cnc`, số điểm bắt đầu, hành trình, điểm Gap giữ phôi và tên file `.dxf` phụ).
 */
export function buildNestingSheetCncPreviewData(
  lsx: string,
  sheet: NestedSheet,
  coEdge = false,
  date: Date = new Date(),
): CncPreviewSheetWithGaps {
  const gapPrep = prepareSheetGapPlan(sheet);
  const plan = buildSheetCutPlan(gapPrep.effectiveSheet, coEdge);
  const cncRes = exportNestingSheetToCnc(sheet, coEdge);
  const filename = buildNestingSheetCncFilename(lsx, sheet.sheetIndex);
  const dxfFallbackFilename = buildNestingSheetDxfFilename(
    lsx,
    sheet.thickness,
    sheet.sheetIndex,
    date,
    getSheetFlangeTypes(sheet),
  );

  const previewCutContours = plan.cutContours.map((poly) => {
    const rep = gapPrep.gapReplacementByContour.get(poly);
    return rep ? rep.openPoly : poly;
  });

  const isCoil = isCoilNestingSheet(sheet);
  const subtitle =
    isCoil && sheet.effectiveCutLengthMm
      ? `Tôn cuộn ${sheet.sheetWidth}×${sheet.sheetLength} mm · Cắt thực ${Math.round(sheet.effectiveCutLengthMm * 10) / 10} mm · ${sheet.placements.length} chi tiết · Hiệu suất ${sheet.utilizationPct}%`
      : `${sheet.sheetLength}×${sheet.sheetWidth} mm · ${sheet.placements.length} chi tiết · Hiệu suất ${sheet.utilizationPct}%`;

  return {
    id: `nesting-sheet-${sheet.sheetIndex}`,
    title: `Tấm #${sheet.sheetIndex} · t=${sheet.thickness}mm${isCoil ? ' (Tôn cuộn)' : ''}`,
    subtitle,
    filename,
    dxfFallbackFilename,
    exportFormat: 'cnc',
    cncStats: cncRes.stats,
    gapMarkers: cncRes.gapMarkers,
    gapPartCount: cncRes.gapPartCount,
    minX: 0,
    minY: 0,
    maxX: sheet.sheetLength,
    maxY: sheet.sheetWidth,
    width: sheet.sheetLength,
    height: sheet.sheetWidth,
    cutContours: previewCutContours,
    cutHoles: plan.cutHoles,
    markPolylines: [],
    dimensions: [],
    sheetBox: { width: sheet.sheetLength, height: sheet.sheetWidth },
    removedCoEdgeOverlaps: plan.removedCoEdgeOverlaps,
    partCount: sheet.placements.length,
    coEdge,
    includeDim: false,
    includeMark: false,
    remnantPlan: sheet.remnantPlan,
    remnantCutLines: plan.remnantCutLines,
  };
}

export function buildNestingCncPreviewSheets(
  lsx: string,
  nesting: NestingResult,
  date: Date = new Date(),
): CncPreviewSheetWithGaps[] {
  return nesting.sheets.map((sheet) =>
    buildNestingSheetCncPreviewData(lsx, sheet, nesting.config.coEdge, date),
  );
}
