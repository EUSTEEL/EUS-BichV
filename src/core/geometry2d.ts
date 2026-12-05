import type { HoleSpec, Polyline2D, Vertex2D } from './types';

/** Làm tròn tránh nhiễu dấu phẩy động 1e-12 trong DXF */
export function cleanCoord(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Tạo LWPOLYLINE khép kín cho lỗ tròn sử dụng 2 cung 180° (bulge = 1).
 * Đảm bảo tương thích tuyệt đối với máy cắt laser Bodor Thinker 3.0 & AutoCAD 2021.
 */
export function createCircleHolePolyline(
  cx: number,
  cy: number,
  diameter: number,
  kind: Polyline2D['kind'] = 'hole-body',
): Polyline2D {
  const r = Math.max(0.5, diameter / 2);
  return {
    closed: true,
    kind,
    vertices: [
      { x: cleanCoord(cx - r), y: cleanCoord(cy), bulge: 1 },
      { x: cleanCoord(cx + r), y: cleanCoord(cy), bulge: 1 },
    ],
  };
}

/**
 * Tạo LWPOLYLINE khép kín cho lỗ Oval (rãnh bầu dục 2 đầu bán nguyệt 180° dùng bulge = 1).
 * @param cx Tâm X
 * @param cy Tâm Y
 * @param width Bề rộng rãnh (= đường kính cung 2 đầu)
 * @param length Tổng chiều dài rãnh (length >= width)
 * @param rotationRad Góc xoay trục dài (radian, 0 = song song trục X)
 */
export function createOvalHolePolyline(
  cx: number,
  cy: number,
  width: number,
  length: number,
  rotationRad = 0,
  kind: Polyline2D['kind'] = 'hole-body',
): Polyline2D {
  const w = Math.max(1, width);
  const l = Math.max(w, length);
  const r = w / 2;
  const halfStraight = (l - w) / 2;

  if (halfStraight <= 1e-4) {
    return createCircleHolePolyline(cx, cy, w, kind);
  }

  const ux = Math.cos(rotationRad);
  const uy = Math.sin(rotationRad);
  const vx = -uy;
  const vy = ux;

  const p0: Vertex2D = {
    x: cleanCoord(cx - halfStraight * ux - r * vx),
    y: cleanCoord(cy - halfStraight * uy - r * vy),
    bulge: 0,
  };
  const p1: Vertex2D = {
    x: cleanCoord(cx + halfStraight * ux - r * vx),
    y: cleanCoord(cy + halfStraight * uy - r * vy),
    bulge: 1, // Nửa đường tròn 180° CCW tại đầu phải
  };
  const p2: Vertex2D = {
    x: cleanCoord(cx + halfStraight * ux + r * vx),
    y: cleanCoord(cy + halfStraight * uy + r * vy),
    bulge: 0,
  };
  const p3: Vertex2D = {
    x: cleanCoord(cx - halfStraight * ux + r * vx),
    y: cleanCoord(cy - halfStraight * uy + r * vy),
    bulge: 1, // Nửa đường tròn 180° CCW tại đầu trái
  };

  return {
    closed: true,
    kind,
    vertices: [p0, p1, p2, p3],
  };
}

/**
 * Tạo LWPOLYLINE lỗ từ HoleSpec bất kỳ (Tròn hoặc Oval), luôn dùng bulge = 1.
 */
export function createHolePolylineFromSpec(
  cx: number,
  cy: number,
  spec: HoleSpec,
  rotationRad: number,
  kind: Polyline2D['kind'],
): Polyline2D {
  if (spec.shape === 'oval') {
    return createOvalHolePolyline(cx, cy, spec.ovalWidth, spec.ovalLength, rotationRad, kind);
  }
  return createCircleHolePolyline(cx, cy, spec.diameter, kind);
}

/** Tạo hình chữ nhật khép kín (0,0) -> (w, h) */
export function createRectPolyline(
  x0: number,
  y0: number,
  w: number,
  h: number,
  kind: Polyline2D['kind'] = 'outer',
): Polyline2D {
  return {
    closed: true,
    kind,
    vertices: [
      { x: cleanCoord(x0), y: cleanCoord(y0) },
      { x: cleanCoord(x0 + w), y: cleanCoord(y0) },
      { x: cleanCoord(x0 + w), y: cleanCoord(y0 + h) },
      { x: cleanCoord(x0), y: cleanCoord(y0 + h) },
    ],
  };
}

/** Dịch chuyển toàn bộ đỉnh của Polyline2D theo (dx, dy) */
export function translatePolyline(poly: Polyline2D, dx: number, dy: number): Polyline2D {
  return {
    ...poly,
    vertices: poly.vertices.map((v) => ({
      x: cleanCoord(v.x + dx),
      y: cleanCoord(v.y + dy),
      ...(v.bulge !== undefined ? { bulge: v.bulge } : {}),
    })),
  };
}

/** Tính hộp bao chính xác (bao gồm cả phần lồi của cung bulge) cho 1 tập Polyline2D */
export function computePolylinesBBox(polylines: Polyline2D[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const poly of polylines) {
    const pts = samplePolylinePoints(poly, 24);
    for (const p of pts) {
      includePt(p.x, p.y);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Rời rạc hóa Polyline2D có chứa cung tròn (bulge) thành danh sách điểm mượt để vẽ SVG / Canvas / PDF / Three.js Shape.
 */
export function samplePolylinePoints(
  poly: Polyline2D,
  arcSegmentsPerQuarter = 16,
): Array<{ x: number; y: number }> {
  const verts = poly.vertices;
  const n = verts.length;
  if (n === 0) return [];
  const result: Array<{ x: number; y: number }> = [];
  const edgeCount = poly.closed ? n : n - 1;

  for (let i = 0; i < edgeCount; i++) {
    const p1 = verts[i];
    const p2 = verts[(i + 1) % n];
    const b = p1.bulge ?? 0;

    result.push({ x: p1.x, y: p1.y });

    if (Math.abs(b) > 1e-7) {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const chord = Math.hypot(dx, dy);
      if (chord > 1e-7) {
        const theta = 4 * Math.atan(b); // góc quét có dấu (+CCW, -CW)
        const halfTheta = theta / 2;
        const sinHalf = Math.sin(halfTheta);
        const radius = Math.abs(chord / (2 * sinHalf));
        // Tâm cung nằm trên trung trực dây cung, lệch d = (chord/2) * cot(theta/2) = (chord/2) * (1 - b^2) / (2*b)
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        // Vector pháp tuyến đơn vị bên trái của p1->p2
        const nx = -dy / chord;
        const ny = dx / chord;
        const sagittaOffset = (chord / 2) * ((1 - b * b) / (2 * b));
        const cx = mx + nx * sagittaOffset;
        const cy = my + ny * sagittaOffset;

        const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
        const segs = Math.max(
          4,
          Math.ceil((Math.abs(theta) / (Math.PI / 2)) * arcSegmentsPerQuarter),
        );

        for (let s = 1; s < segs; s++) {
          const a = startAngle + (theta * s) / segs;
          result.push({
            x: cx + radius * Math.cos(a),
            y: cy + radius * Math.sin(a),
          });
        }
      }
    }
  }

  if (!poly.closed && n > 0) {
    result.push({ x: verts[n - 1].x, y: verts[n - 1].y });
  }

  return result;
}

/**
 * Chuyển đổi Polyline2D (hệ tọa độ Y hướng lên) sang chuỗi SVG path `d`
 * (cho phép truyền hàm chuyển đổi tọa độ `mapPt` để lật Y khi cần).
 */
export function polylineToSvgPath(
  poly: Polyline2D,
  mapPt: (x: number, y: number) => { x: number; y: number } = (x, y) => ({ x, y }),
): string {
  const pts = samplePolylinePoints(poly, 16);
  if (pts.length === 0) return '';
  const parts: string[] = [];
  const first = mapPt(pts[0].x, pts[0].y);
  parts.push(`M ${first.x.toFixed(3)} ${first.y.toFixed(3)}`);
  for (let i = 1; i < pts.length; i++) {
    const p = mapPt(pts[i].x, pts[i].y);
    parts.push(`L ${p.x.toFixed(3)} ${p.y.toFixed(3)}`);
  }
  if (poly.closed) parts.push('Z');
  return parts.join(' ');
}
