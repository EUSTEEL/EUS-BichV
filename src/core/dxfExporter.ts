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
import { buildNestingSheetDxfFilename } from './fileNaming';
import {
  computePolylinesBBox,
  deduplicateCoEdgeContours,
  translatePolyline,
} from './geometry2d';
import type {
  ComputedFlangeResult,
  Dimension2D,
  DxfExportOptions,
  FlatPart2D,
  NestedSheet,
  NestingResult,
  Polyline2D,
} from './types';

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

  if (result.flangeType === 'tai-treo-v' || result.flangeType === 'tai-treo-u') {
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

function configureStandardDxfHeader(dxf: DxfWriter): void {
  dxf.setUnits(Units.Millimeters);
  dxf.setVariable('$INSUNITS', { 70: 4 });
  dxf.setVariable('$MEASUREMENT', { 70: 1 });

  const ds = dxf.document.dimStyleStandard;
  ds.DIMTXT = 8;
  ds.DIMASZ = 5;
  ds.DIMEXO = 2.5;
  ds.DIMEXE = 3.5;
  ds.DIMGAP = 2;
  ds.DIMDEC = 1;
  ds.DIMZIN = 8;
  ds.DIMTAD = 1;
}

function addDimensionEntity(
  dxf: DxfWriter,
  dim: Dimension2D,
  dx: number,
  dy: number,
): void {
  const p1 = point3d(dim.p1.x + dx, dim.p1.y + dy, 0);
  const p2 = point3d(dim.p2.x + dx, dim.p2.y + dy, 0);

  if (dim.kind === 'diameter') {
    dxf.addDiameterDim(p1, p2, {
      layerName: 'DIM',
      styleName: 'STANDARD',
    });
    return;
  }

  dxf.addLinearDim(p1, p2, {
    angle: dim.angle ?? 0,
    offset: dim.offset ?? 15,
    layerName: 'DIM',
    styleName: 'STANDARD',
  });
}

function emitMarkPolylines(dxf: DxfWriter, marks: Polyline2D[], dx = 0, dy = 0): void {
  if (marks.length === 0) return;
  dxf.setCurrentLayerName('MARK');
  for (const stroke of marks) {
    const moved = dx !== 0 || dy !== 0 ? translatePolyline(stroke, dx, dy) : stroke;
    if (moved.vertices.length < 2) continue;
    // Xuất đa tuyến HỞ 1 nét (không dùng DXF TEXT) vào layer MARK cho Bodor Thinker 3.0
    dxf.addLWPolyline(toDxfVertices(moved), {
      flags: LWPolylineFlags.None,
      layerName: 'MARK',
    });
  }
}

/**
 * Tạo nội dung file `.DXF` chuẩn AC1021 cho 1 mục hoặc gộp LSX:
 * - `CUT`: chỉ `LWPOLYLINE` khép kín biên phôi (có sẵn dấu chấn V 1×2 mm) + lỗ (`bulge = 1`).
 * - `DIM`: chỉ `DIMENSION` gốc AutoCAD (bật/tắt qua `options.includeDim`).
 * - `MARK`: chỉ xuất khi phôi có nét khắc số 1 nét `txt.shx` (`LWPOLYLINE` hở, không dùng TEXT).
 */
export function buildDxfFromLayout(
  layout: ArrangedCncLayout,
  options: DxfExportOptions = { includeDim: true, includeMark: true },
): string {
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf);

  const hasMarks =
    options.includeMark !== false &&
    layout.placedParts.some((p) => (p.part.marks?.length ?? 0) > 0);

  dxf.addLayer('CUT', Colors.White, 'Continuous');
  dxf.addLayer('DIM', Colors.Cyan, 'Continuous');
  if (hasMarks) {
    dxf.addLayer('MARK', Colors.Yellow, 'Continuous');
  }

  // 1. Layer CUT
  dxf.setCurrentLayerName('CUT');
  for (const placed of layout.placedParts) {
    const { part, offsetX, offsetY } = placed;
    for (const contour of part.contours) {
      const moved = translatePolyline(contour, offsetX, offsetY);
      dxf.addLWPolyline(toDxfVertices(moved), {
        flags: moved.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
        layerName: 'CUT',
      });
    }
    for (const hole of part.holes) {
      const moved = translatePolyline(hole, offsetX, offsetY);
      dxf.addLWPolyline(toDxfVertices(moved), {
        flags: LWPolylineFlags.Closed,
        layerName: 'CUT',
      });
    }
  }

  // 2. Layer MARK (1 nét font txt.shx)
  if (hasMarks) {
    for (const placed of layout.placedParts) {
      if (placed.part.marks && placed.part.marks.length > 0) {
        emitMarkPolylines(dxf, placed.part.marks, placed.offsetX, placed.offsetY);
      }
    }
  }

  // 3. Layer DIM (DIMENSION gốc AutoCAD)
  if (options.includeDim) {
    dxf.setCurrentLayerName('DIM');
    for (const placed of layout.placedParts) {
      const { part, offsetX, offsetY } = placed;
      for (const dim of part.dimensions) {
        addDimensionEntity(dxf, dim, offsetX, offsetY);
      }
    }
  }

  return dxf.stringify();
}

export function exportSingleItemToDxf(
  result: ComputedFlangeResult,
  options: DxfExportOptions = { includeDim: true, includeMark: true },
): string {
  const layout = arrangeSingleItemParts(result);
  return buildDxfFromLayout(layout, options);
}

export function exportBatchToDxf(
  items: Array<{ itemNo: string; result: ComputedFlangeResult }>,
  options: DxfExportOptions = { includeDim: true, includeMark: true },
): string {
  const layout = arrangeBatchItems(items);
  return buildDxfFromLayout(layout, options);
}

/**
 * Xuất 1 file `.DXF` chuẩn `AC1021` cho ĐÚNG 1 TẤM TÔN (Kiểu B — chuẩn máy cắt laser Bodor):
 * - Layer `SHEET`: khung biên tấm tôn `(0,0) -> (sheetLength, sheetWidth)` (KHÔNG nằm trong `CUT`).
 * - Layer `CUT`:
 *   + Khi `coEdge = false`: biên phôi `LWPOLYLINE` khép kín + toàn bộ lỗ `LWPOLYLINE` (`bulge = 1`).
 *   + Khi `coEdge = true`: tự động tách và khử trùng mọi đoạn biên thẳng tiếp giáp chung giữa 2 thanh kề nhau
 *     (đầu cắt laser chỉ chạy 1 lần duy nhất, tuyệt đối không cắt lặp 2 lần!), giữ nguyên lỗ `LWPOLYLINE` `bulge = 1`.
 * - Layer `MARK`: số thứ tự / mã mục 1 nét font `txt.shx` (`LWPOLYLINE` hở).
 */
export function exportNestingSheetToDxf(
  sheet: NestedSheet,
  coEdge = false,
): { dxfText: string; removedCoEdgeOverlaps: number } {
  const dxf = new DxfWriter();
  configureStandardDxfHeader(dxf);

  const hasMarks = sheet.placements.some((p) => p.marks.length > 0);
  dxf.addLayer('SHEET', Colors.Green, 'Continuous');
  dxf.addLayer('CUT', Colors.White, 'Continuous');
  if (hasMarks) {
    dxf.addLayer('MARK', Colors.Yellow, 'Continuous');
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
    { flags: LWPolylineFlags.Closed, layerName: 'SHEET' },
  );

  // 2. Biên cắt & lỗ trên layer CUT
  dxf.setCurrentLayerName('CUT');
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

    // Xuất từng đoạn thẳng đã khử trùng 100% (chỉ cắt 1 lần trên cạnh chung)
    for (const seg of dedup.dedupSegments) {
      dxf.addLWPolyline(
        [{ point: point2d(seg.x1, seg.y1) }, { point: point2d(seg.x2, seg.y2) }],
        { flags: LWPolylineFlags.None, layerName: 'CUT' },
      );
    }

    // Các đa tuyến có cung tròn (vành tròn) giữ nguyên khép kín
    for (const poly of [...dedup.curvedContours, ...regularContours]) {
      dxf.addLWPolyline(toDxfVertices(poly), {
        flags: poly.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
        layerName: 'CUT',
      });
    }
  } else {
    for (const pl of sheet.placements) {
      for (const poly of pl.contours) {
        dxf.addLWPolyline(toDxfVertices(poly), {
          flags: poly.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
          layerName: 'CUT',
        });
      }
    }
  }

  // Mọi lỗ cắt CNC trên tấm đều xuất là LWPOLYLINE khép kín (bulge = 1)
  for (const pl of sheet.placements) {
    for (const hole of pl.holes) {
      dxf.addLWPolyline(toDxfVertices(hole), {
        flags: LWPolylineFlags.Closed,
        layerName: 'CUT',
      });
    }
  }

  // 3. Khắc số 1 nét trên layer MARK
  if (hasMarks) {
    for (const pl of sheet.placements) {
      emitMarkPolylines(dxf, pl.marks);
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
): Promise<{
  zipBlob: Blob;
  zipUint8Array: Uint8Array;
  fileNames: string[];
}> {
  const zip = new JSZip();
  const fileNames: string[] = [];

  for (const sheet of nesting.sheets) {
    const filename = buildNestingSheetDxfFilename(lsx, sheet.thickness, sheet.sheetIndex, date);
    const { dxfText } = exportNestingSheetToDxf(sheet, nesting.config.coEdge);
    zip.file(filename, dxfText);
    fileNames.push(filename);
  }

  const zipUint8Array = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const safeBytes = new Uint8Array(zipUint8Array);
  const zipBlob = new Blob([safeBytes], { type: 'application/zip' });
  return { zipBlob, zipUint8Array, fileNames };
}
