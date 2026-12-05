import {
  Colors,
  DxfWriter,
  LWPolylineFlags,
  Units,
  point2d,
  point3d,
} from '@tarikjabiri/dxf';
import type { LWPolylineVertex } from '@tarikjabiri/dxf';
import { computePolylinesBBox, translatePolyline } from './geometry2d';
import type {
  ComputedFlangeResult,
  Dimension2D,
  DxfExportOptions,
  FlatPart2D,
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
const CIRCULAR_PART_GAP_MM = 20;
const BATCH_CLUSTER_GAP_MM = 120;

/**
 * Sắp xếp phôi CNC cho 1 mục:
 * - Bích V / Bích U: 4 thanh thẳng lề trái (x = 0), xếp chồng theo trục Y hướng lên, cách đều 20 mm.
 * - Vành V tròn: xếp gọn các mảnh cạnh nhau cách 20 mm (hoặc lưới 2×2 gọn gàng khi 4 mảnh).
 */
export function arrangeSingleItemParts(result: ComputedFlangeResult): ArrangedCncLayout {
  const placedParts: PlacedCncPart[] = [];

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

  // Bích V vuông & Bích U vuông: xếp 4 thanh thẳng lề trái (x = 0) cách đều 20 mm
  // Thứ tự từ trên xuống dưới (trong hệ Y hướng lên: thanh #1 ở trên cùng hoặc xếp tăng dần Y)
  let curY = 0;
  let maxW = 0;
  // Xếp ngược index để Thanh phủ bì #1 nằm trên cùng, #2, Lọt lòng #1, #2 xuống dưới
  const ordered = [...result.cncParts].reverse();
  for (const part of ordered) {
    const bbox = computePolylinesBBox(part.contours);
    const pw = bbox.maxX - bbox.minX;
    const ph = bbox.maxY - bbox.minY;
    placedParts.push({
      part,
      offsetX: -bbox.minX, // thẳng lề trái x = 0
      offsetY: curY - bbox.minY,
    });
    curY += ph + RECT_BAR_GAP_MM;
    if (pw > maxW) maxW = pw;
  }

  return {
    placedParts,
    totalWidth: maxW,
    totalHeight: Math.max(0, curY - RECT_BAR_GAP_MM),
  };
}

/**
 * Sắp xếp gộp nhiều mục trong cùng 1 LSX thành các cụm tách bạch (cách nhau 120 mm theo trục Y).
 */
export function arrangeBatchItems(
  items: Array<{ itemNo: string; result: ComputedFlangeResult }>,
): ArrangedCncLayout {
  const allPlaced: PlacedCncPart[] = [];
  let curY = 0;
  let maxW = 0;

  // Đặt mục đầu tiên ở trên cùng bằng cách duyệt ngược theo trục Y dương
  const ordered = [...items].reverse();
  for (const entry of ordered) {
    const single = arrangeSingleItemParts(entry.result);
    for (const pp of single.placedParts) {
      allPlaced.push({
        part: pp.part,
        offsetX: pp.offsetX,
        offsetY: pp.offsetY + curY,
        itemLabel: `Mục ${entry.itemNo}`,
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

/**
 * Tạo nội dung file `.DXF` chuẩn AC1021 bằng @tarikjabiri/dxf:
 * - `$INSUNITS = 4` (mm), tỷ lệ 1:1, trục Y hướng lên.
 * - Đúng 2 layer:
 *   + `CUT`: CHỈ chứa `LWPOLYLINE` khép kín biên phôi và lỗ (cung 180° dùng `bulge = 1`),
 *            tuyệt đối KHÔNG lẫn đường chấn hay text.
 *   + `DIM`: CHỈ chứa `DIMENSION` gốc AutoCAD (không vẽ giả bằng LINE + TEXT), bật/tắt qua `options.includeDim`.
 */
export function buildDxfFromLayout(
  layout: ArrangedCncLayout,
  options: DxfExportOptions = { includeDim: true },
): string {
  const dxf = new DxfWriter();
  dxf.setUnits(Units.Millimeters);
  dxf.setVariable('$INSUNITS', { 70: 4 });
  dxf.setVariable('$MEASUREMENT', { 70: 1 }); // Metric

  // Tinh chỉnh DIMSTYLE chuẩn dễ đọc trong AutoCAD 2021 (tỷ lệ 1:1 mm)
  const ds = dxf.document.dimStyleStandard;
  ds.DIMTXT = 8;
  ds.DIMASZ = 5;
  ds.DIMEXO = 2.5;
  ds.DIMEXE = 3.5;
  ds.DIMGAP = 2;
  ds.DIMDEC = 1;
  ds.DIMZIN = 8; // Bỏ số 0 vô nghĩa sau dấu thập phân (100.0 -> 100, giữ 72.5)
  ds.DIMTAD = 1;

  // Khai báo đúng 2 layer kỹ thuật: CUT & DIM
  dxf.addLayer('CUT', Colors.White, 'Continuous');
  dxf.addLayer('DIM', Colors.Cyan, 'Continuous');

  // 1. Xuất toàn bộ biên phôi & lỗ lên layer CUT (chỉ LWPOLYLINE khép kín)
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

  // 2. Xuất kích thước gốc AutoCAD (DIMENSION) lên layer DIM khi bật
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
  options: DxfExportOptions = { includeDim: true },
): string {
  const layout = arrangeSingleItemParts(result);
  return buildDxfFromLayout(layout, options);
}

export function exportBatchToDxf(
  items: Array<{ itemNo: string; result: ComputedFlangeResult }>,
  options: DxfExportOptions = { includeDim: true },
): string {
  const layout = arrangeBatchItems(items);
  return buildDxfFromLayout(layout, options);
}
