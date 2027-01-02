import JSZip from 'jszip';
import {
  Colors,
  DxfWriter,
  LWPolylineFlags,
  Units,
  point2d,
  point3d,
} from '@tarikjabiri/dxf';
import type { LWPolylineVertex } from '@tarikjabiri/dxf';
import { buildNestingSheetDxfFilename, getSheetFlangeTypes } from './fileNaming';
import { formatDimValue } from './globalSettings';
import {
  buildAnchoredCoEdgeCutChains,
  cleanCoord,
  computePolylinesBBox,
  extractOvalSlotFromPolyline,
  translatePolyline,
  type AnchoredCoEdgeCutItem,
} from './geometry2d';
import type {
  ComputedFlangeResult,
  CutPathStep,
  Dimension2D,
  DxfExportOptions,
  DxfLayerColors,
  FlatPart2D,
  NestedPartPlacement,
  NestedSheet,
  NestingResult,
  Polyline2D,
  RemnantCutLine2D,
  SheetRemnantPlan,
} from './types';

/**
 * Lớp cắt duy nhất dùng Layer `0` để luôn đứng vị trí #1 trong bảng `LAYER`:
 * Bodor Thinker 3.0 ánh xạ màu gia công theo thứ tự lớp (#1 -> Ô 1 Big Graph - Vàng, #2 -> Ô 2 Mid Graph - Xanh dương).
 */
export const CUT_LAYER_NAME = '0';

/**
 * Tên khối `BLOCK` chuẩn ASCII bọc cụm đường cắt Trải tấm khi bật `Cắt Trùng Đường` (`coEdge = true`).
 */
export const COEDGE_BLOCK_NAME = 'EUS_COEDGE_SHEET';

export const DEFAULT_DXF_COLORS: DxfLayerColors = {
  cut: 2, // Vàng (AutoCAD ACI 2 — Bodor Thinker 3.0 Ô 1 Big Graph trên lớp 0)
  mark: 1, // Đỏ (AutoCAD ACI 1 — khắc chữ MARK 1 nét)
  sheet: 8, // Xám (chỉ dùng nội bộ UI tham khảo; không ghi layer SHEET vào file DXF)
};

export interface AciColorPreset {
  aci: number;
  label: string;
  hex: string;
}

export const ACI_COLOR_PRESETS: AciColorPreset[] = [
  { aci: 2, label: 'ACI 2 · Vàng (Bodor Ô 1 — Big Graph)', hex: '#FFE600' },
  { aci: 1, label: 'ACI 1 · Đỏ', hex: '#FF3B30' },
  { aci: 3, label: 'ACI 3 · Xanh lá', hex: '#00E676' },
  { aci: 5, label: 'ACI 5 · Xanh dương', hex: '#3B82F6' },
  { aci: 6, label: 'ACI 6 · Tím hồng (Magenta)', hex: '#FF40FF' },
  { aci: 7, label: 'ACI 7 · Trắng', hex: '#FFFFFF' },
  { aci: 8, label: 'ACI 8 · Xám', hex: '#9CA3AF' },
];

export const ACI_COLOR_MAP: Record<number, string> = Object.fromEntries(
  ACI_COLOR_PRESETS.map((p) => [p.aci, p.hex]),
);

export function aciToCssHex(aci: number, fallback = '#FFE600'): string {
  return ACI_COLOR_MAP[aci] ?? fallback;
}

export function resolveDxfColors(colors?: Partial<DxfLayerColors>): DxfLayerColors {
  const clampAci = (val: unknown, fb: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 1 || n > 255) return fb;
    const rounded = Math.round(n);
    // Chặn tuyệt đối ACI 4 (Cyan) — Bodor Thinker 3.0 yêu cầu đường cắt trên lớp 0 dùng Vàng ACI 2
    return rounded === 4 ? fb : rounded;
  };
  return {
    cut: clampAci(colors?.cut, DEFAULT_DXF_COLORS.cut),
    mark: clampAci(colors?.mark, DEFAULT_DXF_COLORS.mark),
    sheet: clampAci(colors?.sheet, DEFAULT_DXF_COLORS.sheet),
  };
}

export interface CncPreviewStatsSummary {
  pierceCount: number;
  totalCutLengthMm: number;
  totalRapidLengthMm: number;
  lineCount: number;
  maxX: number;
  maxY: number;
  hasCoilCutoff: boolean;
}

export interface DxfPreviewSheet {
  id: string;
  title: string;
  subtitle?: string;
  filename: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cutContours: Polyline2D[];
  cutHoles: Polyline2D[];
  markPolylines: Polyline2D[];
  dimensions: Dimension2D[];
  /** Khung tôn tham khảo CHỈ hiển thị trên giao diện (KHÔNG ghi vào file cắt) */
  sheetBox?: { width: number; height: number };
  removedCoEdgeOverlaps: number;
  partCount: number;
  coEdge: boolean;
  includeDim: boolean;
  includeMark: boolean;
  /** Kế hoạch tôn thừa hiển thị trên giao diện */
  remnantPlan?: SheetRemnantPlan;
  /** Các đường cắt tách tôn thừa (đã bao gồm trong file cắt) */
  remnantCutLines?: RemnantCutLine2D[];
  /** Định dạng xuất chính ('dxf' cho Bản Vẽ đơn/gộp; 'cnc' cho Trải tấm) */
  exportFormat?: 'dxf' | 'cnc';
  /** Tên file .DXF phụ khi cần mở kiểm tra trên AutoCAD 2021 */
  dxfFallbackFilename?: string;
  /** Thông số vận hành thực tế của file cắt .CNC */
  cncStats?: CncPreviewStatsSummary;
}

export interface PlacedCncPart {
  part: FlatPart2D;
  offsetX: number;
  offsetY: number;
  itemLabel?: string;
}

export interface ArrangedCncLayout {
  placedParts: PlacedCncPart[];
  totalWidth: number;
  totalHeight: number;
}

const RECT_BAR_GAP_MM = 20;
const MODULE_SEG_GAP_MM = 22;
const CIRCULAR_PART_GAP_MM = 45;
const BATCH_CLUSTER_GAP_MM = 120;

/**
 * Sắp xếp phôi CNC cho 1 mục:
 * - Bích V / Bích U: các thanh phủ bì (và các đoạn module cùng hàng) & thanh lọt lòng xếp thẳng lề trái cách đều 20 mm.
 * - Vành V tròn: xếp gọn các mảnh cách 45 mm.
 */
export function arrangeSingleItemParts(result: ComputedFlangeResult): ArrangedCncLayout {
  const placedParts: PlacedCncPart[] = [];

  if (
    result.flangeType === 'thanh-v-u' ||
    result.flangeType === 'tai-treo-v' ||
    result.flangeType === 'tai-treo-u' ||
    result.flangeType === 'tai-treo-tuy-chon'
  ) {
    let curX = 0;
    let maxH = 0;
    for (const part of result.cncParts) {
      const bbox = computePolylinesBBox(part.contours);
      const pw = bbox.maxX - bbox.minX;
      const ph = bbox.maxY - bbox.minY;
      placedParts.push({
        part,
        offsetX: curX - bbox.minX,
        offsetY: -bbox.minY,
      });
      curX += pw + CIRCULAR_PART_GAP_MM;
      if (ph > maxH) maxH = ph;
    }
    return {
      placedParts,
      totalWidth: Math.max(0, curX - CIRCULAR_PART_GAP_MM),
      totalHeight: maxH,
    };
  }

  if (result.flangeType === 'vanh-v-tron') {
    const parts = result.cncParts;
    const cols = parts.length === 4 ? 2 : parts.length;
    let curX = 0;
    let curY = 0;
    let rowMaxH = 0;
    let maxW = 0;

    parts.forEach((part, idx) => {
      const col = idx % cols;
      if (col === 0 && idx > 0) {
        curX = 0;
        curY += rowMaxH + CIRCULAR_PART_GAP_MM;
        rowMaxH = 0;
      }

      const bbox = computePolylinesBBox(part.contours);
      const pw = bbox.maxX - bbox.minX;
      const ph = bbox.maxY - bbox.minY;

      placedParts.push({
        part,
        offsetX: curX - bbox.minX,
        offsetY: curY - bbox.minY,
      });

      curX += pw + CIRCULAR_PART_GAP_MM;
      if (curX - CIRCULAR_PART_GAP_MM > maxW) maxW = curX - CIRCULAR_PART_GAP_MM;
      if (ph > rowMaxH) rowMaxH = ph;
    });

    return {
      placedParts,
      totalWidth: maxW,
      totalHeight: curY + rowMaxH,
    };
  }

  // Bích V / Bích U: gom các đoạn của cùng 1 thanh phủ bì lên cùng 1 hàng ngang (cách nhau 22 mm),
  // rồi xếp 4 hàng (Phủ bì #1 ở trên cùng -> Phủ bì #2 -> Lọt lòng #1 -> Lọt lòng #2 ở dưới cùng) cách đều 20 mm!
  const rowKeys: string[] = [];
  const rowMap = new Map<string, FlatPart2D[]>();
  for (const part of result.cncParts) {
    const m = part.id.match(/^(outer-\d+|inner-\d+)/);
    const key = m ? m[1] : part.id;
    if (!rowMap.has(key)) {
      rowKeys.push(key);
      rowMap.set(key, []);
    }
    rowMap.get(key)!.push(part);
  }

  let curY = 0;
  let maxW = 0;
  // Duyệt ngược để Phủ bì #1 nằm trên cùng (+Y cao nhất), Lọt lòng #2 nằm dưới cùng (Y = 0)
  const orderedRows = [...rowKeys].reverse();
  for (const key of orderedRows) {
    const rowParts = rowMap.get(key)!;
    let curX = 0;
    let rowH = 0;
    for (const part of rowParts) {
      const bbox = computePolylinesBBox(part.contours);
      const pw = bbox.maxX - bbox.minX;
      const ph = bbox.maxY - bbox.minY;
      placedParts.push({
        part,
        offsetX: curX - bbox.minX,
        offsetY: curY - bbox.minY,
      });
      curX += pw + MODULE_SEG_GAP_MM;
      if (ph > rowH) rowH = ph;
    }
    const rowTotalW = Math.max(0, curX - MODULE_SEG_GAP_MM);
    if (rowTotalW > maxW) maxW = rowTotalW;
    curY += rowH + RECT_BAR_GAP_MM;
  }

  return {
    placedParts,
    totalWidth: maxW,
    totalHeight: Math.max(0, curY - RECT_BAR_GAP_MM),
  };
}

export function arrangeBatchItems(
  items: Array<{ itemNo: string; result: ComputedFlangeResult }>,
): ArrangedCncLayout {
  const allPlaced: PlacedCncPart[] = [];
  let curY = 0;
  let maxW = 0;

  const ordered = [...items].reverse();
  for (const entry of ordered) {
    const single = arrangeSingleItemParts(entry.result);
    for (const pp of single.placedParts) {
      allPlaced.push({
        part: pp.part,
        offsetX: pp.offsetX,
        offsetY: pp.offsetY + curY,
        itemLabel: entry.itemNo ? `Mục ${entry.itemNo}` : undefined,
      });
    }
    if (single.totalWidth > maxW) maxW = single.totalWidth;
    curY += single.totalHeight + BATCH_CLUSTER_GAP_MM;
  }

  return {
    placedParts: allPlaced,
    totalWidth: maxW,
    totalHeight: Math.max(0, curY - BATCH_CLUSTER_GAP_MM),
  };
}

function toDxfVertices(poly: Polyline2D): LWPolylineVertex[] {
  return poly.vertices.map((v) => ({
    point: point2d(v.x, v.y),
    ...(v.bulge !== undefined && Math.abs(v.bulge) > 1e-9 ? { bulge: v.bulge } : {}),
  }));
}

export type DxfExportOptionsWithDim = DxfExportOptions & { roundDim?: boolean };

function configureStandardDxfHeader(dxf: DxfWriter, roundDim = true): void {
  dxf.setUnits(Units.Millimeters);
  dxf.setVariable('$INSUNITS', { 70: 4 });
  dxf.setVariable('$MEASUREMENT', { 70: 1 });

  const ds = dxf.document.dimStyleStandard;
  ds.DIMTXT = 8;
  ds.DIMASZ = 5;
  ds.DIMEXO = 2.5;
  ds.DIMEXE = 3.5;
  ds.DIMGAP = 2;
  ds.DIMDEC = roundDim ? 0 : 2;
  ds.DIMZIN = 8;
  ds.DIMTAD = 1;
}

/**
 * Chuẩn hóa lớp `0` làm lớp cắt chính (bản ghi #1 duy nhất khi không có MARK/DIM):
 * - Giữ nguyên cấu trúc bản ghi `LAYER` chuẩn AC1021 (đủ mã nhóm `390` cho AutoCAD 2021).
 * - Đặt màu lớp `0` là `62 = cutColorNumber` (mặc định Vàng ACI 2) và `$CLAYER = 0`.
 */
function configureCutLayerZero(dxf: DxfWriter, cutColorNumber: number): void {
  const layer0 = dxf.layer(CUT_LAYER_NAME);
  if (layer0) {
    layer0.colorNumber = cutColorNumber;
  } else {
    dxf.addLayer(CUT_LAYER_NAME, cutColorNumber, 'Continuous');
  }
  dxf.setCurrentLayerName(CUT_LAYER_NAME);
}

function addDimensionEntity(
  dxf: DxfWriter,
  dim: Dimension2D,
  dx: number,
  dy: number,
  roundDim = true,
): void {
  const p1 = point3d(dim.p1.x + dx, dim.p1.y + dy, 0);
  const p2 = point3d(dim.p2.x + dx, dim.p2.y + dy, 0);

  if (dim.kind === 'diameter') {
    const ent = dxf.addDiameterDim(p1, p2, {
      layerName: 'DIM',
      styleName: 'STANDARD',
    });
    const dist = Math.hypot(dim.p2.x - dim.p1.x, dim.p2.y - dim.p1.y);
    (ent as unknown as { text?: string }).text = dim.label ?? `%%c${formatDimValue(dist, roundDim)}`;
    return;
  }

  const angle = dim.angle ?? 0;
  const ent = dxf.addLinearDim(p1, p2, {
    angle,
    offset: dim.offset ?? 15,
    layerName: 'DIM',
    styleName: 'STANDARD',
  });
  const dist =
    Math.abs(angle) === 90
      ? Math.abs(dim.p2.y - dim.p1.y)
      : Math.abs(dim.p2.x - dim.p1.x);
  (ent as unknown as { text?: string }).text = dim.label ?? formatDimValue(dist, roundDim);
}

function emitMarkPolylines(
  dxf: DxfWriter,
  marks: Polyline2D[],
  dx = 0,
  dy = 0,
  colorNumber = DEFAULT_DXF_COLORS.mark,
): void {
  if (marks.length === 0) return;
  dxf.setCurrentLayerName('MARK');
  for (const stroke of marks) {
    const moved = dx !== 0 || dy !== 0 ? translatePolyline(stroke, dx, dy) : stroke;
    if (moved.vertices.length < 2) continue;
    // Xuất đa tuyến HỞ 1 nét (không dùng DXF TEXT) vào layer MARK cho Bodor Thinker 3.0
    dxf.addLWPolyline(toDxfVertices(moved), {
      flags: LWPolylineFlags.None,
      layerName: 'MARK',
      colorNumber,
    });
  }
}

/**
 * Nhận diện đa tuyến lỗ tròn (2 đỉnh đối kính + 2 cung 180° bulge = ±1 cùng dấu)
 * — bất biến qua mọi phép tịnh tiến và phép quay Nesting.
 */
export function extractCircleFromHolePolyline(
  poly: Polyline2D,
): { cx: number; cy: number; radius: number } | null {
  if (!poly.closed || poly.vertices.length !== 2) return null;
  const [v0, v1] = poly.vertices;
  const b0 = v0.bulge ?? 0;
  const b1 = v1.bulge ?? 0;
  if (Math.abs(Math.abs(b0) - 1) > 1e-4 || Math.abs(Math.abs(b1) - 1) > 1e-4) return null;
  if (b0 * b1 <= 0) return null;
  const radius = Math.hypot(v1.x - v0.x, v1.y - v0.y) / 2;
  if (!Number.isFinite(radius) || radius < 1e-4) return null;
  return {
    cx: cleanCoord((v0.x + v1.x) / 2),
    cy: cleanCoord((v0.y + v1.y) / 2),
    radius: cleanCoord(radius),
  };
}

/** Đích ghi entity cắt: trực tiếp `DxfWriter` (`Model_Space`) hoặc bên trong 1 `DxfBlock`. */
type CutEntityTarget = Pick<DxfWriter, 'addCircle' | 'addLine' | 'addArc' | 'addLWPolyline'>;

/**
 * Xuất 1 lỗ cắt trên lớp `0`:
 * - 100% lỗ tròn -> 1 entity `CIRCLE` duy nhất.
 * - 100% lỗ Oval -> đúng 4 entity nối tiếp CCW khép kín (`LINE → ARC → LINE → ARC`, sai số đầu mút `< 1e-6 mm`),
 *   tuyệt đối KHÔNG xuất `LWPOLYLINE` để tránh lỗi vỡ/ghép nhiều mảnh trên Bodor Thinker 3.0.
 */
function emitCutHoleEntity(target: CutEntityTarget, hole: Polyline2D, colorNumber: number): void {
  const circle = extractCircleFromHolePolyline(hole);
  if (circle) {
    target.addCircle(point3d(circle.cx, circle.cy, 0), circle.radius, {
      layerName: CUT_LAYER_NAME,
      colorNumber,
    });
    return;
  }

  const oval = extractOvalSlotFromPolyline(hole);
  if (oval) {
    target.addLine(point3d(oval.p0.x, oval.p0.y, 0), point3d(oval.p1.x, oval.p1.y, 0), {
      layerName: CUT_LAYER_NAME,
      colorNumber,
    });
    target.addArc(
      point3d(oval.c1.x, oval.c1.y, 0),
      oval.radius,
      oval.arc1StartDeg,
      oval.arc1EndDeg,
      { layerName: CUT_LAYER_NAME, colorNumber },
    );
    target.addLine(point3d(oval.p2.x, oval.p2.y, 0), point3d(oval.p3.x, oval.p3.y, 0), {
      layerName: CUT_LAYER_NAME,
      colorNumber,
    });
    target.addArc(
      point3d(oval.c2.x, oval.c2.y, 0),
      oval.radius,
      oval.arc2StartDeg,
      oval.arc2EndDeg,
      { layerName: CUT_LAYER_NAME, colorNumber },
    );
    return;
  }

  target.addLWPolyline(toDxfVertices(hole), {
    flags: LWPolylineFlags.Closed,
    layerName: CUT_LAYER_NAME,
    colorNumber,
  });
}

/**
 * Xuất biên cắt trên lớp `0`:
 * - Biên tròn kín 2 đỉnh (Vành V tròn 1 mảnh) -> `CIRCLE`.
 * - Đoạn thẳng hở 2 đỉnh (đường chia Co-Edge, đường cắt tách tôn thừa) -> `LINE`.
 * - Các biên đa tuyến còn lại (biên phôi kín hoặc chuỗi dọc có Khấu Chấn V `1×2 mm`) -> `LWPOLYLINE`.
 */
function emitCutContourEntity(target: CutEntityTarget, contour: Polyline2D, colorNumber: number): void {
  const circle = extractCircleFromHolePolyline(contour);
  if (circle) {
    target.addCircle(point3d(circle.cx, circle.cy, 0), circle.radius, {
      layerName: CUT_LAYER_NAME,
      colorNumber,
    });
    return;
  }

  if (
    !contour.closed &&
    contour.vertices.length === 2 &&
    Math.abs(contour.vertices[0].bulge ?? 0) < 1e-6 &&
    Math.abs(contour.vertices[1].bulge ?? 0) < 1e-6
  ) {
    const [a, b] = contour.vertices;
    target.addLine(point3d(a.x, a.y, 0), point3d(b.x, b.y, 0), {
      layerName: CUT_LAYER_NAME,
      colorNumber,
    });
    return;
  }

  target.addLWPolyline(toDxfVertices(contour), {
    flags: contour.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
    layerName: CUT_LAYER_NAME,
    colorNumber,
  });
}

function estimatePolylineLength(poly: Polyline2D): number {
  const circle = extractCircleFromHolePolyline(poly);
  if (circle) return 2 * Math.PI * circle.radius;
  const oval = extractOvalSlotFromPolyline(poly);
  if (oval) return 2 * oval.straightLength + 2 * Math.PI * oval.radius;
  const v = poly.vertices;
  if (v.length < 2) return 0;
  let total = 0;
  const count = poly.closed ? v.length : v.length - 1;
  for (let i = 0; i < count; i++) {
    const a = v[i];
    const b = v[(i + 1) % v.length];
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const bulge = Math.abs(a.bulge ?? 0);
    if (bulge < 1e-6) {
      total += chord;
    } else {
      const theta = 4 * Math.atan(bulge);
      const r = chord / (2 * Math.sin(theta / 2));
      total += r * theta;
    }
  }
  return total;
}

function getPolylineStartEnd(poly: Polyline2D): {
  start: { x: number; y: number };
  end: { x: number; y: number };
} {
  const circle = extractCircleFromHolePolyline(poly);
  if (circle) {
    const pt = { x: cleanCoord(circle.cx + circle.radius), y: cleanCoord(circle.cy) };
    return { start: pt, end: pt };
  }
  const oval = extractOvalSlotFromPolyline(poly);
  if (oval) {
    const pt = { x: cleanCoord(oval.p0.x), y: cleanCoord(oval.p0.y) };
    return { start: pt, end: pt };
  }
  if (poly.vertices.length === 0) {
    return { start: { x: 0, y: 0 }, end: { x: 0, y: 0 } };
  }
  const first = poly.vertices[0];
  const last = poly.closed ? first : poly.vertices[poly.vertices.length - 1];
  return {
    start: { x: cleanCoord(first.x), y: cleanCoord(first.y) },
    end: { x: cleanCoord(last.x), y: cleanCoord(last.y) },
  };
}

function isOrthogonalDxfAngle(rotationDeg: number): boolean {
  if (!Number.isFinite(rotationDeg)) return true;
  const norm = ((rotationDeg % 360) + 360) % 360;
  const rem = norm % 90;
  return rem <= 0.05 || Math.abs(rem - 90) <= 0.05;
}

/**
 * Sắp xếp trọn bộ lỗ của ĐÚNG 1 THANH theo chiều dài thanh (zíc-zắc `Trái ↔ Phải` cho thanh ngang,
 * `Dưới ↔ Lên` cho thanh đứng, hoặc dọc trục góc quay cho thanh chéo) để không nhảy xuyên thanh.
 */
function sortBarHolesZigZag(
  holes: Polyline2D[],
  reverse: boolean,
  isVerticalBar: boolean,
  rotationDeg?: number,
): Polyline2D[] {
  if (holes.length <= 1) return [...holes];
  const tagged = holes.map((poly) => {
    const b = computePolylinesBBox([poly]);
    return { poly, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2 };
  });
  if (rotationDeg !== undefined && !isOrthogonalDxfAngle(rotationDeg)) {
    const rad = (rotationDeg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    tagged.sort((a, b) => {
      const pa = a.cx * ux + a.cy * uy;
      const pb = b.cx * ux + b.cy * uy;
      if (Math.abs(pa - pb) > 1e-2) return reverse ? pb - pa : pa - pb;
      const qa = -a.cx * uy + a.cy * ux;
      const qb = -b.cx * uy + b.cy * ux;
      return qa - qb;
    });
    return tagged.map((t) => t.poly);
  }
  tagged.sort((a, b) => {
    if (isVerticalBar) {
      if (Math.abs(a.cy - b.cy) > 1e-2) return reverse ? b.cy - a.cy : a.cy - b.cy;
      return reverse ? b.cx - a.cx : a.cx - b.cx;
    }
    if (Math.abs(a.cx - b.cx) > 1e-2) return reverse ? b.cx - a.cx : a.cx - b.cx;
    return a.cy - b.cy;
  });
  return tagged.map((t) => t.poly);
}

/** Trừ các đoạn trùng cạnh biên đứng/ngang của standaloneContour khi coEdge=true để đảm bảo 0% cắt đúp */
function trimRemnantLinesAgainstStandaloneContours(
  lines: RemnantCutLine2D[],
  standaloneContours: Polyline2D[],
): RemnantCutLine2D[] {
  if (lines.length === 0 || standaloneContours.length === 0) return lines;
  const vEdges: Array<{ x: number; y1: number; y2: number }> = [];
  const hEdges: Array<{ y: number; x1: number; x2: number }> = [];
  for (const poly of standaloneContours) {
    const v = poly.vertices;
    const cnt = poly.closed ? v.length : v.length - 1;
    for (let i = 0; i < cnt; i++) {
      const a = v[i];
      const b = v[(i + 1) % v.length];
      if (Math.abs(a.bulge ?? 0) > 1e-6) continue;
      if (Math.abs(a.x - b.x) < 0.05) {
        vEdges.push({ x: (a.x + b.x) / 2, y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) });
      } else if (Math.abs(a.y - b.y) < 0.05) {
        hEdges.push({ y: (a.y + b.y) / 2, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x) });
      }
    }
  }

  const subtract1D = (base: [number, number], cuts: Array<[number, number]>): Array<[number, number]> => {
    let rem: Array<[number, number]> = [[base[0], base[1]]];
    for (const [cs, ce] of cuts) {
      const next: Array<[number, number]> = [];
      for (const [rs, re] of rem) {
        if (ce <= rs + 0.05 || cs >= re - 0.05) {
          next.push([rs, re]);
        } else {
          if (cs > rs + 0.05) next.push([rs, cs]);
          if (ce < re - 0.05) next.push([ce, re]);
        }
      }
      rem = next;
    }
    return rem.filter(([s, e]) => e - s > 0.5);
  };

  const out: RemnantCutLine2D[] = [];
  for (const ln of lines) {
    const isVert = Math.abs(ln.x1 - ln.x2) < 0.05;
    const isHoriz = Math.abs(ln.y1 - ln.y2) < 0.05;
    if (isVert) {
      const x = (ln.x1 + ln.x2) / 2;
      const cuts = vEdges.filter((e) => Math.abs(e.x - x) <= 0.08).map((e): [number, number] => [e.y1, e.y2]);
      if (cuts.length === 0) {
        out.push(ln);
        continue;
      }
      const goesDown = ln.y1 > ln.y2;
      const pieces = subtract1D([Math.min(ln.y1, ln.y2), Math.max(ln.y1, ln.y2)], cuts);
      pieces.forEach(([yLow, yHigh], idx) => {
        out.push({
          ...ln,
          id: pieces.length === 1 ? ln.id : `${ln.id}-p${idx + 1}`,
          y1: cleanCoord(goesDown ? yHigh : yLow),
          y2: cleanCoord(goesDown ? yLow : yHigh),
        });
      });
    } else if (isHoriz) {
      const y = (ln.y1 + ln.y2) / 2;
      const cuts = hEdges.filter((e) => Math.abs(e.y - y) <= 0.08).map((e): [number, number] => [e.x1, e.x2]);
      if (cuts.length === 0) {
        out.push(ln);
        continue;
      }
      const goesLeft = ln.x1 > ln.x2;
      const pieces = subtract1D([Math.min(ln.x1, ln.x2), Math.max(ln.x1, ln.x2)], cuts);
      pieces.forEach(([xLeft, xRight], idx) => {
        out.push({
          ...ln,
          id: pieces.length === 1 ? ln.id : `${ln.id}-p${idx + 1}`,
          x1: cleanCoord(goesLeft ? xRight : xLeft),
          x2: cleanCoord(goesLeft ? xLeft : xRight),
        });
      });
    } else {
      out.push(ln);
    }
  }
  return out;
}

export type OrderedSheetCutOp =
  | { kind: 'hole'; poly: Polyline2D }
  | {
      kind: 'contour';
      poly: Polyline2D;
      stage: 'part-inner' | 'part-divider' | 'y-release' | 'part-standalone';
    }
  | { kind: 'remnant'; line: RemnantCutLine2D };

export interface SheetCutPlan {
  /** Chuỗi thao tác cắt theo đúng thứ tự ghi vào file DXF (tuần tự theo từng cột -> cắt đứt cuối tấm ở cuối cùng) */
  orderedOps: OrderedSheetCutOp[];
  orderedHoles: Polyline2D[];
  orderedCoEdgeChains: AnchoredCoEdgeCutItem[];
  orderedStandaloneContours: Polyline2D[];
  remainingRemnantCuts: RemnantCutLine2D[];
  cutContours: Polyline2D[];
  cutHoles: Polyline2D[];
  remnantCutLines: RemnantCutLine2D[];
  removedCoEdgeOverlaps: number;
  cutSteps: CutPathStep[];
  pierceCount: number;
  totalCutLengthMm: number;
  totalRapidLengthMm: number;
}

/**
 * Xây dựng chu trình cắt gọn theo từng cột (`Trái → Phải`) cho file `.DXF`:
 * - Trong mỗi cột:
 *   1. Cắt trọn bộ lỗ của từng thanh một từ `Dưới → Lên` (bên trong mỗi thanh đi zíc-zắc `Trái ↔ Phải`).
 *   2. Cắt đường chia ngang & bậc chữ T trong phạm vi cột đó từ `Dưới → Lên` (giữ neo vào biên phải cột, không kéo xuyên nhiều cột)
 *      hoặc cắt biên từng thanh độc lập (`inner-contour` trước `outer`).
 *   3. Kéo dứt điểm đường đứng trục Y chốt cột (nối liền Khấu Chấn V `1×2 mm`).
 * - Sau các cột: cắt nhánh tôn thừa bên trong `[0..X_end]`, và **bước cuối cùng** là đường cắt đứng trục Y (`Y: 0 → sheetWidth`)
 *   tại `X_end` để cắt đứt rời cuối tấm / chuyển cuộn tôn vuông phẳng.
 */
export function buildSheetCutPlan(sheet: NestedSheet, coEdge: boolean): SheetCutPlan {
  // Lấy toàn bộ đường cắt từ remnantPlan (trên tôn cuộn >= 6000 mm, cutLines vẫn có main-y kể cả khi tắt tách tôn thừa)
  const activeRemnantLines =
    sheet.remnantPlan && sheet.remnantPlan.cutLines.length > 0 ? sheet.remnantPlan.cutLines : [];

  const orderedOps: OrderedSheetCutOp[] = [];
  const orderedHoles: Polyline2D[] = [];
  let orderedCoEdgeChains: AnchoredCoEdgeCutItem[] = [];
  const orderedStandaloneContours: Polyline2D[] = [];
  let removedCoEdgeOverlaps = 0;
  let consumedRemnantCutIds = new Set<string>();
  const deferredFinalMainReleaseChains: Polyline2D[] = [];

  if (coEdge) {
    const isCoEdgeReady = (pl: NestedPartPlacement) =>
      pl.coEdgeEligible && isOrthogonalDxfAngle(pl.rotationDeg);
    const coEdgePlacements = sheet.placements.filter(isCoEdgeReady);
    const regularPlacements = sheet.placements
      .filter((pl) => !isCoEdgeReady(pl))
      .sort((a, b) => a.x - b.x || a.y - b.y);

    const coEdgeContours: Polyline2D[] = [];
    for (const pl of coEdgePlacements) {
      coEdgeContours.push(...pl.contours);
    }

    const anchored = buildAnchoredCoEdgeCutChains(coEdgeContours, activeRemnantLines);
    orderedCoEdgeChains = anchored.orderedChains;
    removedCoEdgeOverlaps = anchored.removedOverlapCount;
    consumedRemnantCutIds = anchored.consumedRemnantCutIds;

    if (anchored.columns.length > 0) {
      // Gán từng thanh coEdgeEligible vào đúng cột vật lý của nó
      const barsPerCol: Array<typeof coEdgePlacements> = anchored.columns.map(() => []);
      for (const pl of coEdgePlacements) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let ci = 0; ci < anchored.columns.length; ci++) {
          const d = Math.abs(pl.x - anchored.columns[ci].minX);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = ci;
          }
        }
        barsPerCol[bestIdx].push(pl);
      }

      // Quét tuần tự từng cột Trái → Phải
      anchored.columns.forEach((col, ci) => {
        const colBars = barsPerCol[ci].sort((a, b) => a.y - b.y || a.x - b.x);
        // 1. Cắt trọn bộ lỗ của từng thanh trong cột từ Dưới → Lên (zíc-zắc Trái ↔ Phải)
        colBars.forEach((bar, barIdx) => {
          const isVertBar = bar.placedHeight > bar.placedWidth + 1;
          const barHoles = sortBarHolesZigZag(bar.holes, barIdx % 2 === 1, isVertBar, bar.rotationDeg);
          for (const h of barHoles) {
            orderedHoles.push(h);
            orderedOps.push({ kind: 'hole', poly: h });
          }
        });

        // 2. Cắt đường chia ngang & bậc chữ T trong phạm vi cột này từ Dưới → Lên (giữ neo vào biên phải cột)
        for (const div of col.dividers) {
          orderedOps.push({ kind: 'contour', poly: div, stage: 'part-divider' });
        }

        // 3. Kéo dứt điểm đường đứng trục Y chốt cột (cột cuối có hợp nhất main-y thì hoãn sang bước cuối cùng DXF)
        const isLastColMainCutoff = ci === anchored.columns.length - 1 && col.hasMainRemnant;
        if (isLastColMainCutoff) {
          deferredFinalMainReleaseChains.push(...col.releaseChains);
        } else {
          for (const rel of col.releaseChains) {
            orderedOps.push({ kind: 'contour', poly: rel, stage: 'y-release' });
          }
        }
      });

      for (const td of anchored.tailDividers) {
        orderedOps.push({ kind: 'contour', poly: td, stage: 'part-divider' });
      }
    } else if (coEdgePlacements.length > 0) {
      // Trường hợp tấm chỉ có 1 thanh thẳng độc lập (không có cạnh chung)
      const soloSorted = [...coEdgePlacements].sort((a, b) => a.x - b.x || a.y - b.y);
      soloSorted.forEach((bar, idx) => {
        const isVertBar = bar.placedHeight > bar.placedWidth + 1;
        const barHoles = sortBarHolesZigZag(bar.holes, idx % 2 === 1, isVertBar, bar.rotationDeg);
        for (const h of barHoles) {
          orderedHoles.push(h);
          orderedOps.push({ kind: 'hole', poly: h });
        }
        const innerC = bar.contours.filter((c) => c.kind === 'inner-contour');
        const outerC = bar.contours.filter((c) => c.kind !== 'inner-contour');
        for (const c of [...innerC, ...outerC]) {
          orderedStandaloneContours.push(c);
          orderedOps.push({
            kind: 'contour',
            poly: c,
            stage: c.kind === 'inner-contour' ? 'part-inner' : 'part-standalone',
          });
        }
      });
    }

    // Biên độc lập còn lại (phôi cong, thanh chéo góc bất kỳ, hoặc thanh không Co-Edge)
    regularPlacements.forEach((pl, idx) => {
      const isVertBar = pl.placedHeight > pl.placedWidth + 1;
      const barHoles = sortBarHolesZigZag(pl.holes, idx % 2 === 1, isVertBar, pl.rotationDeg);
      for (const h of barHoles) {
        orderedHoles.push(h);
        orderedOps.push({ kind: 'hole', poly: h });
      }
      const innerC = pl.contours.filter((c) => c.kind === 'inner-contour');
      const outerC = pl.contours.filter((c) => c.kind !== 'inner-contour');
      for (const c of [...innerC, ...outerC]) {
        orderedStandaloneContours.push(c);
        orderedOps.push({
          kind: 'contour',
          poly: c,
          stage: c.kind === 'inner-contour' ? 'part-inner' : 'part-standalone',
        });
      }
    });
  } else {
    // Co-Edge = TẮT: gom phôi theo cột Trái → Phải, trong mỗi cột đi từng thanh Dưới → Lên
    const sortedPls = [...sheet.placements].sort((a, b) => a.x - b.x || a.y - b.y);
    const cols: Array<{ minX: number; bars: typeof sortedPls }> = [];
    for (const pl of sortedPls) {
      let col = cols.find((c) => Math.abs(c.minX - pl.x) <= 2);
      if (!col) {
        col = { minX: pl.x, bars: [] };
        cols.push(col);
      }
      col.bars.push(pl);
    }

    for (const col of cols) {
      col.bars.sort((a, b) => a.y - b.y || a.x - b.x);
      // 1. Trọn bộ lỗ của từng thanh trong cột (zíc-zắc Dưới → Lên)
      col.bars.forEach((pl, barIdx) => {
        const isVertBar = pl.placedHeight > pl.placedWidth + 1;
        const barHoles = sortBarHolesZigZag(pl.holes, barIdx % 2 === 1, isVertBar, pl.rotationDeg);
        for (const h of barHoles) {
          orderedHoles.push(h);
          orderedOps.push({ kind: 'hole', poly: h });
        }
      });
      // 2. Biên cắt từng thanh trong cột (biên trong trước biên ngoài, Dưới → Lên)
      for (const pl of col.bars) {
        const innerC = pl.contours.filter((c) => c.kind === 'inner-contour');
        const outerC = pl.contours.filter((c) => c.kind !== 'inner-contour');
        for (const c of [...innerC, ...outerC]) {
          orderedStandaloneContours.push(c);
          orderedOps.push({
            kind: 'contour',
            poly: c,
            stage: c.kind === 'inner-contour' ? 'part-inner' : 'part-standalone',
          });
        }
      }
    }
  }

  // Các đường cắt tách tôn thừa / cắt đứt cuộn chưa hợp nhất vào trục Y Co-Edge:
  // Luôn trừ sạch mọi đoạn đã trùng cạnh phôi standalone (cả coEdge=false & coEdge=true) để 0 cắt đúp lên cạnh phôi nằm trên X_end!
  let remainingRemnantCuts = activeRemnantLines.filter((rc) => !consumedRemnantCutIds.has(rc.id));
  if (orderedStandaloneContours.length > 0 && remainingRemnantCuts.length > 0) {
    remainingRemnantCuts = trimRemnantLinesAgainstStandaloneContours(
      remainingRemnantCuts,
      orderedStandaloneContours,
    );
  }

  // Nhánh tôn thừa bên trong cắt TRƯỚC; đường đứng cắt đứt trục Y `main-y` tại X_end luôn ở BƯỚC CUỐI CÙNG!
  const branchRemnants = remainingRemnantCuts
    .filter((rc) => rc.kind !== 'main-y')
    .sort(
      (a, b) =>
        Math.min(a.x1, a.x2) - Math.min(b.x1, b.x2) ||
        Math.min(a.y1, a.y2) - Math.min(b.y1, b.y2),
    );
  const mainYRemnants = remainingRemnantCuts.filter((rc) => rc.kind === 'main-y');
  remainingRemnantCuts = [...branchRemnants, ...mainYRemnants];

  for (const rc of branchRemnants) {
    orderedOps.push({ kind: 'remnant', line: rc });
  }
  for (const rel of deferredFinalMainReleaseChains) {
    orderedOps.push({ kind: 'contour', poly: rel, stage: 'y-release' });
  }
  for (const rc of mainYRemnants) {
    orderedOps.push({ kind: 'remnant', line: rc });
  }

  // Xây dựng mảng cutSteps phục vụ kiểm định unit test
  const cutSteps: CutPathStep[] = [];
  let prevPos: { x: number; y: number } | null = null;
  let totalCutLengthMm = 0;
  let totalRapidLengthMm = 0;

  const pushStep = (
    stage: CutPathStep['stage'],
    start: { x: number; y: number },
    end: { x: number; y: number },
    lengthMm: number,
    isClosed: boolean,
    label?: string,
  ) => {
    const rapid = prevPos ? Math.hypot(start.x - prevPos.x, start.y - prevPos.y) : 0;
    totalCutLengthMm += lengthMm;
    totalRapidLengthMm += rapid;
    cutSteps.push({
      stepIndex: cutSteps.length + 1,
      stage,
      start,
      end,
      lengthMm: cleanCoord(lengthMm),
      rapidFromPrevMm: cleanCoord(rapid),
      isClosed,
      label,
    });
    prevPos = end;
  };

  for (const op of orderedOps) {
    if (op.kind === 'hole') {
      const se = getPolylineStartEnd(op.poly);
      pushStep('hole', se.start, se.end, estimatePolylineLength(op.poly), true, 'Lỗ đột');
    } else if (op.kind === 'contour') {
      const se = getPolylineStartEnd(op.poly);
      const lbl =
        op.stage === 'y-release'
          ? 'Cắt dứt trục Y'
          : op.stage === 'part-divider'
            ? 'Đường chia giữ neo'
            : op.stage === 'part-inner'
              ? 'Biên trong'
              : 'Biên ngoài';
      pushStep(op.stage, se.start, se.end, estimatePolylineLength(op.poly), op.poly.closed, lbl);
    } else {
      const rc = op.line;
      const len = Math.hypot(rc.x2 - rc.x1, rc.y2 - rc.y1);
      const stage: CutPathStep['stage'] = rc.kind === 'main-y' ? 'remnant-main' : 'remnant-branch';
      pushStep(
        stage,
        { x: rc.x1, y: rc.y1 },
        { x: rc.x2, y: rc.y2 },
        len,
        false,
        rc.kind === 'main-y' ? 'Cắt đứng cuối tấm' : 'Cắt nhánh tách tôn thừa',
      );
    }
  }

  const cutContours: Polyline2D[] = [];
  for (const op of orderedOps) {
    if (op.kind === 'contour') {
      cutContours.push(op.poly);
    } else if (op.kind === 'remnant') {
      cutContours.push({
        closed: false,
        kind: 'outer',
        vertices: [
          { x: op.line.x1, y: op.line.y1 },
          { x: op.line.x2, y: op.line.y2 },
        ],
      });
    }
  }

  return {
    orderedOps,
    orderedHoles,
    orderedCoEdgeChains,
    orderedStandaloneContours,
    remainingRemnantCuts,
    cutContours,
    cutHoles: orderedHoles,
    remnantCutLines: activeRemnantLines,
    removedCoEdgeOverlaps,
    cutSteps,
    pierceCount: cutSteps.length,
    totalCutLengthMm: Math.round(totalCutLengthMm),
    totalRapidLengthMm: Math.round(totalRapidLengthMm),
  };
}

/**
 * Tạo nội dung file `.DXF` chuẩn AC1021 (tương thích AutoCAD 2021 & Bodor Thinker 3.0) cho 1 mục hoặc gộp LSX:
 * - Giữ nguyên cấu trúc bảng `LAYER` chuẩn AC1021 (gồm mã `390`), không chèn mã `420` hay `$CECOLOR` thừa.
 * - Lớp `0` (Ô 1 Big Graph - Vàng ACI 2, không tạo thêm lớp `CUT`): ghi toàn bộ lỗ đột trước
 *   (`CIRCLE` cho lỗ tròn, `LINE→ARC→LINE→ARC` CCW cho lỗ Oval), rồi mới đến biên phôi (`CIRCLE` cho biên tròn 1 mảnh,
 *   `LWPOLYLINE` khép kín có Khấu Chấn V `1×2 mm`).
 * - `DIM`: chỉ `DIMENSION` gốc AutoCAD (màu White ACI 7, chỉ tạo khi `options.includeDim === true`).
 * - `MARK`: chỉ xuất khi phôi có nét khắc số 1 nét `txt.shx` (`LWPOLYLINE` hở, không dùng TEXT).
 */
export function buildDxfFromLayout(
  layout: ArrangedCncLayout,
  options: DxfExportOptionsWithDim = { includeDim: true, includeMark: true },
): string {
  const roundDim = options.roundDim !== false;
  const aci = resolveDxfColors(options.colors);
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf, roundDim);

  const hasMarks =
    options.includeMark !== false &&
    layout.placedParts.some((p) => (p.part.marks?.length ?? 0) > 0);

  configureCutLayerZero(dxf, aci.cut);
  if (options.includeDim) {
    dxf.addLayer('DIM', Colors.White, 'Continuous');
  }
  if (hasMarks) {
    dxf.addLayer('MARK', aci.mark, 'Continuous');
  }

  // 1. Lớp 0 — Cắt toàn bộ lỗ đột từng thanh TRƯỚC, sau đó mới cắt biên phôi (biên trong trước biên ngoài)
  dxf.setCurrentLayerName(CUT_LAYER_NAME);
  layout.placedParts.forEach((placed, idx) => {
    const { part, offsetX, offsetY } = placed;
    const movedHoles = part.holes.map((h) => translatePolyline(h, offsetX, offsetY));
    const sortedHoles = sortBarHolesZigZag(movedHoles, idx % 2 === 1, false);
    for (const hole of sortedHoles) {
      emitCutHoleEntity(dxf, hole, aci.cut);
    }
  });
  for (const placed of layout.placedParts) {
    const { part, offsetX, offsetY } = placed;
    const innerC = part.contours.filter((c) => c.kind === 'inner-contour');
    const outerC = part.contours.filter((c) => c.kind !== 'inner-contour');
    for (const contour of [...innerC, ...outerC]) {
      const moved = translatePolyline(contour, offsetX, offsetY);
      emitCutContourEntity(dxf, moved, aci.cut);
    }
  }

  // 2. Layer MARK (1 nét font txt.shx)
  if (hasMarks) {
    for (const placed of layout.placedParts) {
      if (placed.part.marks && placed.part.marks.length > 0) {
        emitMarkPolylines(dxf, placed.part.marks, placed.offsetX, placed.offsetY, aci.mark);
      }
    }
  }

  // 3. Layer DIM (DIMENSION gốc AutoCAD)
  if (options.includeDim) {
    dxf.setCurrentLayerName('DIM');
    for (const placed of layout.placedParts) {
      const { part, offsetX, offsetY } = placed;
      for (const dim of part.dimensions) {
        addDimensionEntity(dxf, dim, offsetX, offsetY, roundDim);
      }
    }
  }

  dxf.setCurrentLayerName(CUT_LAYER_NAME);
  return dxf.stringify();
}

export function exportSingleItemToDxf(
  result: ComputedFlangeResult,
  options: DxfExportOptionsWithDim = { includeDim: true, includeMark: true },
): string {
  const layout = arrangeSingleItemParts(result);
  return buildDxfFromLayout(layout, options);
}

export function exportBatchToDxf(
  items: Array<{ itemNo: string; result: ComputedFlangeResult }>,
  options: DxfExportOptionsWithDim = { includeDim: true, includeMark: true },
): string {
  const layout = arrangeBatchItems(items);
  return buildDxfFromLayout(layout, options);
}

/**
 * Tạo dữ liệu xem trước tương đồng 1:1 với nội dung DXF sẽ xuất (cho DxfPreviewModal).
 */
export function buildLayoutDxfPreviewData(
  layout: ArrangedCncLayout,
  id: string,
  title: string,
  filename: string,
  options: DxfExportOptionsWithDim = { includeDim: true, includeMark: true },
  subtitle?: string,
): DxfPreviewSheet {
  const cutContours: Polyline2D[] = [];
  const cutHoles: Polyline2D[] = [];
  const markPolylines: Polyline2D[] = [];
  const dimensions: Dimension2D[] = [];
  const includeMark = options.includeMark !== false;
  const includeDim = options.includeDim;
  const roundDim = options.roundDim !== false;

  for (const placed of layout.placedParts) {
    const { part, offsetX, offsetY } = placed;
    for (const hole of part.holes) {
      cutHoles.push(translatePolyline(hole, offsetX, offsetY));
    }
    const innerC = part.contours.filter((c) => c.kind === 'inner-contour');
    const outerC = part.contours.filter((c) => c.kind !== 'inner-contour');
    for (const contour of [...innerC, ...outerC]) {
      cutContours.push(translatePolyline(contour, offsetX, offsetY));
    }
    if (includeMark && part.marks) {
      for (const stroke of part.marks) {
        markPolylines.push(translatePolyline(stroke, offsetX, offsetY));
      }
    }
    if (includeDim) {
      for (const dim of part.dimensions) {
        const dist =
          dim.kind === 'diameter'
            ? Math.hypot(dim.p2.x - dim.p1.x, dim.p2.y - dim.p1.y)
            : Math.abs(dim.angle ?? 0) === 90
              ? Math.abs(dim.p2.y - dim.p1.y)
              : Math.abs(dim.p2.x - dim.p1.x);
        const formattedLabel =
          dim.label ??
          (dim.kind === 'diameter'
            ? `Ø${formatDimValue(dist, roundDim)}`
            : formatDimValue(dist, roundDim));
        dimensions.push({
          ...dim,
          label: formattedLabel,
          p1: { x: dim.p1.x + offsetX, y: dim.p1.y + offsetY },
          p2: { x: dim.p2.x + offsetX, y: dim.p2.y + offsetY },
        });
      }
    }
  }

  const bbox = computePolylinesBBox([...cutContours, ...cutHoles, ...markPolylines]);
  const width = Math.max(10, bbox.maxX - bbox.minX);
  const height = Math.max(10, bbox.maxY - bbox.minY);

  return {
    id,
    title,
    subtitle,
    filename,
    minX: Number.isFinite(bbox.minX) ? bbox.minX : 0,
    minY: Number.isFinite(bbox.minY) ? bbox.minY : 0,
    maxX: Number.isFinite(bbox.maxX) ? bbox.maxX : width,
    maxY: Number.isFinite(bbox.maxY) ? bbox.maxY : height,
    width,
    height,
    cutContours,
    cutHoles,
    markPolylines,
    dimensions,
    removedCoEdgeOverlaps: 0,
    partCount: layout.placedParts.length,
    coEdge: false,
    includeDim,
    includeMark,
  };
}

/**
 * Tạo dữ liệu xem trước DXF cho 1 tấm tôn Trải tấm (hiển thị khung tôn tham khảo, đường cắt, lỗ & tôn thừa).
 */
export function buildNestingSheetDxfPreviewData(
  lsx: string,
  sheet: NestedSheet,
  coEdge = false,
  date: Date = new Date(),
): DxfPreviewSheet {
  const plan = buildSheetCutPlan(sheet, coEdge);
  const filename = buildNestingSheetDxfFilename(
    lsx,
    sheet.thickness,
    sheet.sheetIndex,
    date,
    getSheetFlangeTypes(sheet),
  );

  return {
    id: `nesting-sheet-${sheet.sheetIndex}`,
    title: `Tấm #${sheet.sheetIndex} · t=${sheet.thickness}mm`,
    subtitle: `${sheet.sheetLength}×${sheet.sheetWidth} mm · ${sheet.placements.length} chi tiết · Hiệu suất ${sheet.utilizationPct}%`,
    filename,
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
    exportFormat: 'dxf',
  };
}

export function buildNestingDxfPreviewSheets(
  lsx: string,
  nesting: NestingResult,
  date: Date = new Date(),
): DxfPreviewSheet[] {
  return nesting.sheets.map((sheet) =>
    buildNestingSheetDxfPreviewData(lsx, sheet, nesting.config.coEdge, date),
  );
}

/**
 * Xuất 1 file `.DXF` chuẩn `AC1021` cho ĐÚNG 1 TẤM TÔN (mở sạch AutoCAD 2021 & nạp thẳng Bodor Thinker 3.0 Ô 1 Big Graph):
 * - Giữ nguyên mã nhóm `390` chuẩn `AC1021` trong bảng `LAYER`, không chèn `420` hay `$CECOLOR` thừa.
 * - Ghi toàn bộ đường cắt, lỗ đột, tôn thừa và đường cắt đứt cuối tấm trực tiếp lên lớp `0` (màu Vàng ACI 2, `$CLAYER = 0`,
 *   KHÔNG tạo lớp `CUT`, KHÔNG ghi khung `SHEET`). Khi tắt Khắc Số Mục, bảng `LAYER` chỉ có ĐÚNG 1 bản ghi duy nhất là lớp `0`.
 * - Khi bật `Cắt Trùng Đường` (`coEdge = true`): bọc toàn bộ đường cắt/lỗ/tôn thừa/cắt đứt cuối tấm vào ĐÚNG 1 `BLOCK`
 *   (`EUS_COEDGE_SHEET`, gốc `(0,0,0)`) giữ nguyên thứ tự cuốn chiếu, rồi chèn đúng 1 `INSERT` tại `(0,0,0)` vào `Model_Space`;
 *   nét `MARK` (nếu có) vẫn nằm ngoài block trên `Model_Space` layer `MARK`.
 * - Ghi tuần tự theo từng cột `Trái → Phải`: trọn bộ lỗ từng thanh (`Dưới → Lên`, zíc-zắc `Trái ↔ Phải`)
 *   → đường chia ngang/bậc chữ T trong cột → kéo dứt đường đứng trục Y chốt cột (nối liền Khấu Chấn V `1×2 mm`)
 *   → nhánh tôn thừa bên trong → đường cắt đứng trục Y (`Y: 0 → sheetWidth`) tại `X_end` ở bước cuối cùng.
 */
export function exportNestingSheetToDxf(
  sheet: NestedSheet,
  coEdge = false,
  colors?: Partial<DxfLayerColors>,
): { dxfText: string; removedCoEdgeOverlaps: number } {
  const aci = resolveDxfColors(colors);
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf, true);

  configureCutLayerZero(dxf, aci.cut);

  const plan = buildSheetCutPlan(sheet, coEdge);
  dxf.setCurrentLayerName(CUT_LAYER_NAME);

  let cutTarget: CutEntityTarget = dxf;
  if (coEdge) {
    const coEdgeBlock = dxf.addBlock(COEDGE_BLOCK_NAME);
    coEdgeBlock.basePoint = point3d(0, 0, 0);
    coEdgeBlock.setLayerName(CUT_LAYER_NAME);
    cutTarget = coEdgeBlock;
  }

  for (const op of plan.orderedOps) {
    if (op.kind === 'hole') {
      emitCutHoleEntity(cutTarget, op.poly, aci.cut);
    } else if (op.kind === 'contour') {
      emitCutContourEntity(cutTarget, op.poly, aci.cut);
    } else {
      const rc = op.line;
      cutTarget.addLine(point3d(rc.x1, rc.y1, 0), point3d(rc.x2, rc.y2, 0), {
        layerName: CUT_LAYER_NAME,
        colorNumber: aci.cut,
      });
    }
  }

  if (coEdge) {
    dxf.setCurrentLayerName(CUT_LAYER_NAME);
    dxf.addInsert(COEDGE_BLOCK_NAME, point3d(0, 0, 0), {
      layerName: CUT_LAYER_NAME,
      colorNumber: aci.cut,
    });
  }

  dxf.setCurrentLayerName(CUT_LAYER_NAME);
  return {
    dxfText: dxf.stringify(),
    removedCoEdgeOverlaps: plan.removedCoEdgeOverlaps,
  };
}

/**
 * Đóng gói bộ DXF Trải tấm Kiểu B thành 1 file `.ZIP` (mỗi tấm tôn là 1 file `.DXF` riêng biệt).
 */
export async function exportNestingToZip(
  lsx: string,
  nesting: NestingResult,
  date: Date = new Date(),
  colors?: Partial<DxfLayerColors>,
): Promise<{
  zipBlob: Blob;
  zipUint8Array: Uint8Array;
  fileNames: string[];
}> {
  const zip = new JSZip();
  const fileNames: string[] = [];

  for (const sheet of nesting.sheets) {
    const filename = buildNestingSheetDxfFilename(
      lsx,
      sheet.thickness,
      sheet.sheetIndex,
      date,
      getSheetFlangeTypes(sheet),
    );
    const { dxfText } = exportNestingSheetToDxf(sheet, nesting.config.coEdge, colors);
    zip.file(filename, dxfText);
    fileNames.push(filename);
  }

  const zipUint8Array = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const safeBytes = new Uint8Array(zipUint8Array);
  const zipBlob = new Blob([safeBytes], { type: 'application/zip' });
  return { zipBlob, zipUint8Array, fileNames };
}
