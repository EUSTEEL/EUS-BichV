import type { BendNotchConfig, HoleSpec, Polyline2D, Vertex2D } from './types';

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
    bulge: 1,
  };
  const p2: Vertex2D = {
    x: cleanCoord(cx + halfStraight * ux + r * vx),
    y: cleanCoord(cy + halfStraight * uy + r * vy),
    bulge: 0,
  };
  const p3: Vertex2D = {
    x: cleanCoord(cx - halfStraight * ux + r * vx),
    y: cleanCoord(cy - halfStraight * uy + r * vy),
    bulge: 1,
  };

  return {
    closed: true,
    kind,
    vertices: [p0, p1, p2, p3],
  };
}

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

/** Xoay đa tuyến 90° ngược chiều kim đồng hồ quanh gốc (0,0): (x, y) -> (-y, x) (giữ nguyên bulge!) */
export function rotatePolylineCCW90(poly: Polyline2D): Polyline2D {
  return {
    ...poly,
    vertices: poly.vertices.map((v) => ({
      x: cleanCoord(-v.y),
      y: cleanCoord(v.x),
      ...(v.bulge !== undefined ? { bulge: v.bulge } : {}),
    })),
  };
}

/**
 * Khoét vết dấu chấn chữ V (`width × depth`, mặc định `1.0 × 2.0 mm`) liền trực tiếp vào
 * đường biên kín `LWPOLYLINE` (layer CUT) tại mọi vị trí đường chấn ngang `yBend` cắt qua
 * cạnh ngoài thẳng đứng — TỰ ĐỘNG bỏ qua góc bậc khấu vuông đã tự định vị sẵn đường chấn!
 *
 * Quy ước CCW của đa tuyến biên ngoài:
 * - Cạnh đi LÊN (p2.y > p1.y) là biên PHẢI → mũi V đâm vào TRÁI (`x - depth`)
 * - Cạnh đi XUỐNG (p2.y < p1.y) là biên TRÁI → mũi V đâm vào PHẢI (`x + depth`)
 */
export function applyVBendNotches(
  contour: Polyline2D,
  bendYs: number[],
  notch?: BendNotchConfig,
): Polyline2D {
  if (!notch?.enabled || !contour.closed || bendYs.length === 0) return contour;
  const w = Math.max(0.2, notch.width);
  const d = Math.max(0.2, notch.depth);
  const halfW = w / 2;

  const verts = contour.vertices;
  const n = verts.length;
  if (n < 3) return contour;

  const out: Vertex2D[] = [];

  for (let i = 0; i < n; i++) {
    const p1 = verts[i];
    const p2 = verts[(i + 1) % n];
    out.push({ ...p1 });

    // Chỉ khoét dấu V trên cạnh thẳng đứng (không bulge)
    if (Math.abs(p1.bulge ?? 0) > 1e-6) continue;
    if (Math.abs(p1.x - p2.x) > 1e-4) continue;

    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const goingUp = p2.y > p1.y;
    const inwardSign = goingUp ? -1 : 1; // CCW: biên phải đi lên -> vào trong là -X; biên trái đi xuống -> +X

    // Lọc các đường chấn nằm lọt hẳn bên trong đoạn thẳng đứng (loại trừ góc bậc khấu vuông!)
    const hits = bendYs
      .filter((yb) => yb > minY + halfW + 0.15 && yb < maxY - halfW - 0.15)
      .sort((a, b) => (goingUp ? a - b : b - a));

    for (const yb of hits) {
      const yEntry = goingUp ? yb - halfW : yb + halfW;
      const yExit = goingUp ? yb + halfW : yb - halfW;
      out.push(
        { x: cleanCoord(p1.x), y: cleanCoord(yEntry) },
        { x: cleanCoord(p1.x + inwardSign * d), y: cleanCoord(yb) },
        { x: cleanCoord(p1.x), y: cleanCoord(yExit) },
      );
    }
  }

  return {
    ...contour,
    vertices: out,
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
 * Rời rạc hóa Polyline2D có chứa cung tròn (bulge) thành danh sách điểm mượt để vẽ SVG / PDF / Three.js.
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
        const theta = 4 * Math.atan(b);
        const halfTheta = theta / 2;
        const sinHalf = Math.sin(halfTheta);
        const radius = Math.abs(chord / (2 * sinHalf));
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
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

export interface DeduplicatedEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Thuật toán tách và khử trùng mọi đoạn biên thẳng trùng nhau giữa các phôi tiếp giáp khi bật Co-Edge (`gap = 0 mm`).
 * - Mọi đoạn ngang (cùng Y) và đoạn dọc (cùng X) chồng lấn sẽ được chia tại mọi điểm gãy và chỉ xuất ĐÚNG 1 LẦN duy nhất.
 * - Các cạnh chéo / mũi dấu chấn V / cung tròn giữ nguyên không bị cắt sót.
 * Nhờ đó đầu cắt laser Bodor Thinker 3.0 tuyệt đối không chạy cắt lặp 2 lần trên đường biên chung!
 */
export function deduplicateCoEdgeContours(
  contours: Polyline2D[],
): {
  /** Các đoạn thẳng sau khi khử trùng hoàn toàn (xuất ra layer CUT) */
  dedupSegments: DeduplicatedEdge[];
  /** Các đa tuyến có chứa cung tròn (giữ nguyên LWPOLYLINE khép kín trên layer CUT) */
  curvedContours: Polyline2D[];
  /** Số đoạn biên chung đã được gộp bỏ */
  removedOverlapCount: number;
} {
  const TOL = 0.02;
  const curvedContours: Polyline2D[] = [];
  const horizBuckets = new Map<number, Array<[number, number]>>();
  const vertBuckets = new Map<number, Array<[number, number]>>();
  const diagSegments: DeduplicatedEdge[] = [];

  const quantizeKey = (v: number): number => Math.round(v / TOL) * TOL;

  for (const poly of contours) {
    const hasArc = poly.vertices.some((v) => Math.abs(v.bulge ?? 0) > 1e-6);
    if (hasArc) {
      curvedContours.push(poly);
      continue;
    }

    const verts = poly.vertices;
    const count = poly.closed ? verts.length : verts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) continue;

      if (Math.abs(a.y - b.y) < TOL) {
        const yKey = quantizeKey((a.y + b.y) / 2);
        const list = horizBuckets.get(yKey) ?? [];
        list.push([Math.min(a.x, b.x), Math.max(a.x, b.x)]);
        horizBuckets.set(yKey, list);
      } else if (Math.abs(a.x - b.x) < TOL) {
        const xKey = quantizeKey((a.x + b.x) / 2);
        const list = vertBuckets.get(xKey) ?? [];
        list.push([Math.min(a.y, b.y), Math.max(a.y, b.y)]);
        vertBuckets.set(xKey, list);
      } else {
        diagSegments.push({
          x1: cleanCoord(a.x),
          y1: cleanCoord(a.y),
          x2: cleanCoord(b.x),
          y2: cleanCoord(b.y),
        });
      }
    }
  }

  let removedOverlapCount = 0;
  const dedupSegments: DeduplicatedEdge[] = [];

  // Khử trùng và hợp nhất các khoảng 1D chồng lấn trên cùng 1 đường thẳng
  const mergeIntervals1D = (intervals: Array<[number, number]>): Array<[number, number]> => {
    if (intervals.length === 0) return [];
    const sorted = [...intervals].sort((u, v) => u[0] - v[0] || u[1] - v[1]);
    const merged: Array<[number, number]> = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const [s, e] = sorted[i];
      const last = merged[merged.length - 1];
      if (s <= last[1] + TOL) {
        if (s < last[1] - TOL) removedOverlapCount++;
        last[1] = Math.max(last[1], e);
      } else {
        merged.push([s, e]);
      }
    }
    return merged;
  };

  for (const [y, intervals] of horizBuckets.entries()) {
    for (const [x1, x2] of mergeIntervals1D(intervals)) {
      if (x2 - x1 > 1e-4) {
        dedupSegments.push({ x1: cleanCoord(x1), y1: cleanCoord(y), x2: cleanCoord(x2), y2: cleanCoord(y) });
      }
    }
  }

  for (const [x, intervals] of vertBuckets.entries()) {
    for (const [y1, y2] of mergeIntervals1D(intervals)) {
      if (y2 - y1 > 1e-4) {
        dedupSegments.push({ x1: cleanCoord(x), y1: cleanCoord(y1), x2: cleanCoord(x), y2: cleanCoord(y2) });
      }
    }
  }

  // Khử trùng cạnh chéo nếu hai phôi có cùng 1 đoạn chéo trùng nhau hoàn toàn
  const seenDiag = new Set<string>();
  for (const seg of diagSegments) {
    const pA = `${Math.round(seg.x1 / TOL)},${Math.round(seg.y1 / TOL)}`;
    const pB = `${Math.round(seg.x2 / TOL)},${Math.round(seg.y2 / TOL)}`;
    const key = pA < pB ? `${pA}|${pB}` : `${pB}|${pA}`;
    if (seenDiag.has(key)) {
      removedOverlapCount++;
      continue;
    }
    seenDiag.add(key);
    dedupSegments.push(seg);
  }

  return { dedupSegments, curvedContours, removedOverlapCount };
}
