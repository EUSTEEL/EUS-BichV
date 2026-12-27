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
import { cleanCoord, extractOvalSlotFromPolyline, type ExtractedOvalSlot } from './geometry2d';
import type { CutPathStep, NestedSheet, NestingResult, Polyline2D } from './types';

/** Chiều dài tấm tối thiểu để nhận diện khổ tôn cuộn (mm) */
export const COIL_MIN_SHEET_LENGTH_MM = 6000;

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
}

export interface CncSheetExportResult {
  cncText: string;
  contours: CncContour[];
  stats: CncPreviewStatsSummary;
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

  return { start: p0, segments };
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

/**
 * Xuất file `.CNC` hoàn chỉnh cho ĐÚNG 1 TẤM TÔN Trải tấm:
 * - Hệ trục Bodor: `X: 0 → X_max` dọc tấm, `Y: 0 → sheetWidth` ngang khổ tôn (riêng cắt đứt Tôn cuộn `Y: 0.0 → sheetWidth + 2.0`).
 * - Giữ trọn chu trình cuốn chiếu từng cột `Trái → Phải`: trọn bộ lỗ từng thanh (zíc-zắc, cung `G02/G03`)
 *   → đường chia ngang & bậc chữ T giữ neo → đường đứng chốt cột gom mượt Khấu Chấn V `1×2 mm`
 *   → nhánh tôn thừa Kiểu B (0 cắt đè 4 mép ngoài) → đường cắt đứt cuối tấm cuộn ở bước cuối cùng.
 * - Tuyệt đối không xuất nét khắc `MARK` vào file `.CNC`.
 */
export function exportNestingSheetToCnc(
  sheet: NestedSheet,
  coEdge = false,
): CncSheetExportResult {
  const plan = buildSheetCutPlan(sheet, coEdge);
  const maxY = roundCnc1(sheet.sheetWidth);
  const isCoil = isCoilNestingSheet(sheet);
  const mainCutX = sheet.remnantPlan?.mainCutX ?? null;
  const cutoffYHigh = isCoil ? resolveCoilCutoffYHigh(sheet.sheetWidth) : maxY;

  const contours: CncContour[] = [];
  let cursor: CncPoint2D | null = null;
  let nextId = 1;
  let hasCoilCutoff = false;

  const pushContour = (rawContour: CncContour) => {
    const safe = enforceSafePierce(rawContour, maxY);
    const prev = contours[contours.length - 1];
    if (prev) {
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
        // Đường cắt đứt cuối tấm 6m: khóa chiều cứng Y_low → cutoffYHigh (0.0 → 1202.0 khi cắt trọn khổ)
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
    removedCoEdgeOverlaps: plan.removedCoEdgeOverlaps,
    stats: {
      pierceCount: contours.length,
      totalCutLengthMm: Math.round(totalCutLengthMm),
      totalRapidLengthMm: Math.round(totalRapidLengthMm),
      lineCount,
      maxX: cleanCoord(roundCnc1(maxXSeen)),
      maxY: cleanCoord(roundCnc1(maxYSeen)),
      hasCoilCutoff,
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
 * cùng đầy đủ thông số: tên file `.cnc`, số điểm bắt đầu, hành trình và tên file `.dxf` phụ).
 */
export function buildNestingSheetCncPreviewData(
  lsx: string,
  sheet: NestedSheet,
  coEdge = false,
  date: Date = new Date(),
): DxfPreviewSheet {
  const plan = buildSheetCutPlan(sheet, coEdge);
  const cncRes = exportNestingSheetToCnc(sheet, coEdge);
  const filename = buildNestingSheetCncFilename(lsx, sheet.sheetIndex);
  const dxfFallbackFilename = buildNestingSheetDxfFilename(
    lsx,
    sheet.thickness,
    sheet.sheetIndex,
    date,
    getSheetFlangeTypes(sheet),
  );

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
    minX: 0,
    minY: 0,
    maxX: sheet.sheetLength,
    maxY: sheet.sheetWidth,
    width: sheet.sheetLength,
    height: sheet.sheetWidth,
    cutContours: plan.cutContours,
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
): DxfPreviewSheet[] {
  return nesting.sheets.map((sheet) =>
    buildNestingSheetCncPreviewData(lsx, sheet, nesting.config.coEdge, date),
  );
}
