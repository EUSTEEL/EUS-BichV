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
  cleanCoord,
  computePolylinesBBox,
  deduplicateCoEdgeContours,
  translatePolyline,
} from './geometry2d';
import type {
  ComputedFlangeResult,
  Dimension2D,
  DxfExportOptions,
  DxfLayerColors,
  FlatPart2D,
  NestedSheet,
  NestingResult,
  Polyline2D,
} from './types';

export const DEFAULT_DXF_COLORS: DxfLayerColors = {
  cut: 2, // Vàng (AutoCAD ACI 2 — Bodor Thinker 3.0 Ô 1 Big Graph)
  mark: 1, // Đỏ (AutoCAD ACI 1 — khắc chữ MARK 1 nét)
  sheet: 8, // Xám (AutoCAD ACI 8 — khung tấm tôn SHEET)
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
  { aci: 8, label: 'ACI 8 · Xám (Khung tấm)', hex: '#9CA3AF' },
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
    // Chặn tuyệt đối ACI 4 (Cyan) — Bodor Thinker 3.0 yêu cầu CUT dùng Vàng ACI 2
    return rounded === 4 ? fb : rounded;
  };
  return {
    cut: clampAci(colors?.cut, DEFAULT_DXF_COLORS.cut),
    mark: clampAci(colors?.mark, DEFAULT_DXF_COLORS.mark),
    sheet: clampAci(colors?.sheet, DEFAULT_DXF_COLORS.sheet),
  };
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
  sheetBox?: { width: number; height: number };
  removedCoEdgeOverlaps: number;
  partCount: number;
  coEdge: boolean;
  includeDim: boolean;
  includeMark: boolean;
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

function extractSheetCutPolylines(
  sheet: NestedSheet,
  coEdge: boolean,
): {
  cutContours: Polyline2D[];
  cutHoles: Polyline2D[];
  removedCoEdgeOverlaps: number;
} {
  const cutContours: Polyline2D[] = [];
  const cutHoles: Polyline2D[] = [];
  let removedCoEdgeOverlaps = 0;

  if (coEdge) {
    const coEdgeContours: Polyline2D[] = [];
    const regularContours: Polyline2D[] = [];

    for (const pl of sheet.placements) {
      if (pl.coEdgeEligible) {
        coEdgeContours.push(...pl.contours);
      } else {
        regularContours.push(...pl.contours);
      }
    }

    const dedup = deduplicateCoEdgeContours(coEdgeContours);
    removedCoEdgeOverlaps = dedup.removedOverlapCount;

    for (const seg of dedup.dedupSegments) {
      cutContours.push({
        closed: false,
        kind: 'outer',
        vertices: [
          { x: seg.x1, y: seg.y1 },
          { x: seg.x2, y: seg.y2 },
        ],
      });
    }
    cutContours.push(...dedup.curvedContours, ...regularContours);
  } else {
    for (const pl of sheet.placements) {
      cutContours.push(...pl.contours);
    }
  }

  for (const pl of sheet.placements) {
    cutHoles.push(...pl.holes);
  }

  return { cutContours, cutHoles, removedCoEdgeOverlaps };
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

function emitCutHoleEntity(dxf: DxfWriter, hole: Polyline2D, colorNumber: number): void {
  const circle = extractCircleFromHolePolyline(hole);
  if (circle) {
    dxf.addCircle(point3d(circle.cx, circle.cy, 0), circle.radius, {
      layerName: 'CUT',
      colorNumber,
    });
    return;
  }
  dxf.addLWPolyline(toDxfVertices(hole), {
    flags: LWPolylineFlags.Closed,
    layerName: 'CUT',
    colorNumber,
  });
}

/** Xuất biên cắt CUT: biên tròn kín 2 đỉnh (Vành V tròn 1 mảnh) xuất CIRCLE ACI 2, còn lại LWPOLYLINE */
function emitCutContourEntity(dxf: DxfWriter, contour: Polyline2D, colorNumber: number): void {
  const circle = extractCircleFromHolePolyline(contour);
  if (circle) {
    dxf.addCircle(point3d(circle.cx, circle.cy, 0), circle.radius, {
      layerName: 'CUT',
      colorNumber,
    });
    return;
  }
  dxf.addLWPolyline(toDxfVertices(contour), {
    flags: contour.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
    layerName: 'CUT',
    colorNumber,
  });
}

/**
 * Tạo nội dung file `.DXF` chuẩn AC1021 cho 1 mục hoặc gộp LSX:
 * - `CUT`: biên phôi `LWPOLYLINE` khép kín (có sẵn Khấu Chấn 1×2 mm) + biên/lỗ tròn `CIRCLE` + lỗ Oval `LWPOLYLINE` 4 đỉnh (`bulge = 1`),
 *   gán màu ACI mặc định 2 (Vàng — Bodor Thinker 3.0 Ô 1 Big Graph) cả ở Layer lẫn từng Entity.
 * - `DIM`: chỉ `DIMENSION` gốc AutoCAD (màu White ACI 7, chỉ tạo khi `options.includeDim === true`).
 * - `MARK`: chỉ xuất khi phôi có nét khắc số 1 nét `txt.shx` (`LWPOLYLINE` hở, không dùng TEXT).
 */
export function buildDxfFromLayout(
  layout: ArrangedCncLayout,
  options: DxfExportOptionsWithDim = { includeDim: true, includeMark: true },
): string {
  const roundDim = options.roundDim !== false;
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf, roundDim);
  const aci = resolveDxfColors(options.colors);

  const hasMarks =
    options.includeMark !== false &&
    layout.placedParts.some((p) => (p.part.marks?.length ?? 0) > 0);

  dxf.addLayer('CUT', aci.cut, 'Continuous');
  if (options.includeDim) {
    dxf.addLayer('DIM', Colors.White, 'Continuous');
  }
  if (hasMarks) {
    dxf.addLayer('MARK', aci.mark, 'Continuous');
  }

  // 1. Layer CUT (cùng màu ACI 2 trên mọi entity để Bodor Thinker nhận đúng layer)
  dxf.setCurrentLayerName('CUT');
  for (const placed of layout.placedParts) {
    const { part, offsetX, offsetY } = placed;
    for (const contour of part.contours) {
      const moved = translatePolyline(contour, offsetX, offsetY);
      emitCutContourEntity(dxf, moved, aci.cut);
    }
    for (const hole of part.holes) {
      const moved = translatePolyline(hole, offsetX, offsetY);
      emitCutHoleEntity(dxf, moved, aci.cut);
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
    for (const contour of part.contours) {
      cutContours.push(translatePolyline(contour, offsetX, offsetY));
    }
    for (const hole of part.holes) {
      cutHoles.push(translatePolyline(hole, offsetX, offsetY));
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
 * Tạo dữ liệu xem trước DXF cho 1 tấm tôn Trải tấm (hiển thị khung SHEET, cạnh Co-Edge, lỗ & MARK).
 */
export function buildNestingSheetDxfPreviewData(
  lsx: string,
  sheet: NestedSheet,
  coEdge = false,
  date: Date = new Date(),
): DxfPreviewSheet {
  const { cutContours, cutHoles, removedCoEdgeOverlaps } = extractSheetCutPolylines(sheet, coEdge);
  const markPolylines: Polyline2D[] = [];
  for (const pl of sheet.placements) {
    if (pl.marks.length > 0) {
      markPolylines.push(...pl.marks);
    }
  }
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
    cutContours,
    cutHoles,
    markPolylines,
    dimensions: [],
    sheetBox: { width: sheet.sheetLength, height: sheet.sheetWidth },
    removedCoEdgeOverlaps,
    partCount: sheet.placements.length,
    coEdge,
    includeDim: false,
    includeMark: markPolylines.length > 0,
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
 * Xuất 1 file `.DXF` chuẩn `AC1021` cho ĐÚNG 1 TẤM TÔN (Kiểu B — chuẩn máy cắt laser Bodor):
 * - Layer `SHEET`: khung biên tấm tôn `(0,0) -> (sheetLength, sheetWidth)` (KHÔNG nằm trong `CUT`).
 * - Layer `CUT`:
 *   + Màu ACI mặc định `2` (Vàng — Bodor Thinker Ô 1 Big Graph) trên cả Layer & từng Entity.
 *   + Khi `coEdge = false`: biên phôi `LWPOLYLINE` khép kín + toàn bộ lỗ `LWPOLYLINE` (`bulge = 1`).
 *   + Khi `coEdge = true`: tự động tách và khử trùng mọi đoạn biên thẳng tiếp giáp chung giữa 2 thanh kề nhau.
 * - Layer `MARK`: số thứ tự / mã mục 1 nét font `txt.shx` (`LWPOLYLINE` hở).
 */
export function exportNestingSheetToDxf(
  sheet: NestedSheet,
  coEdge = false,
  colors?: Partial<DxfLayerColors>,
): { dxfText: string; removedCoEdgeOverlaps: number } {
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf);
  const aci = resolveDxfColors(colors);

  const hasMarks = sheet.placements.some((p) => p.marks.length > 0);
  dxf.addLayer('SHEET', aci.sheet, 'Continuous');
  dxf.addLayer('CUT', aci.cut, 'Continuous');
  if (hasMarks) {
    dxf.addLayer('MARK', aci.mark, 'Continuous');
  }

  // 1. Khung tấm tôn trên layer SHEET (tuyệt đối không vào layer CUT)
  dxf.setCurrentLayerName('SHEET');
  dxf.addLWPolyline(
    [
      { point: point2d(0, 0) },
      { point: point2d(sheet.sheetLength, 0) },
      { point: point2d(sheet.sheetLength, sheet.sheetWidth) },
      { point: point2d(0, sheet.sheetWidth) },
    ],
    {
      flags: LWPolylineFlags.Closed,
      layerName: 'SHEET',
      colorNumber: aci.sheet,
    },
  );

  // 2. Biên cắt & lỗ trên layer CUT (màu ACI 2 — Vàng mặc định)
  dxf.setCurrentLayerName('CUT');
  const { cutContours, cutHoles, removedCoEdgeOverlaps } = extractSheetCutPolylines(sheet, coEdge);

  for (const poly of cutContours) {
    emitCutContourEntity(dxf, poly, aci.cut);
  }

  // Mọi lỗ cắt CNC trên tấm: lỗ tròn -> CIRCLE, lỗ Oval -> LWPOLYLINE kín 4 đỉnh (bulge = 1)
  for (const hole of cutHoles) {
    emitCutHoleEntity(dxf, hole, aci.cut);
  }

  // 3. Khắc số 1 nét trên layer MARK
  if (hasMarks) {
    for (const pl of sheet.placements) {
      emitMarkPolylines(dxf, pl.marks, 0, 0, aci.mark);
    }
  }

  return {
    dxfText: dxf.stringify(),
    removedCoEdgeOverlaps,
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
