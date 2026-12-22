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
  const rawW = Math.max(1, width);
  const rawL = Math.max(1, length);
  const w = Math.min(rawW, rawL);
  const l = Math.max(rawW, rawL);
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
 * Khoét vết Khấu Chấn (`width × depth`, mặc định `1.0 × 2.0 mm`) liền trực tiếp vào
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
 * - Các cạnh chéo / mũi Khấu Chấn / cung tròn giữ nguyên không bị cắt sót.
 * Nhờ đó đầu cắt laser Bodor Thinker 3.0 tuyệt đối không chạy cắt lặp 2 lần trên đường biên chung!
 */
export function deduplicateCoEdgeContours(
  contours: Polyline2D[],
): {
  /** Các đoạn thẳng sau khi khử trùng hoàn toàn (xuất ra layer CUT) */
  dedupSegments: DeduplicatedEdge[];
  /** Các đa tuyến có chứa cung tròn hoặc phôi không có cạnh tiếp giáp chung (giữ nguyên LWPOLYLINE khép kín) */
  curvedContours: Polyline2D[];
  /** Số đoạn biên chung đã được gộp bỏ */
  removedOverlapCount: number;
} {
  const TOL = 0.02;
  const curvedContours: Polyline2D[] = [];
  const straightPolys: Polyline2D[] = [];

  for (const poly of contours) {
    const hasArc = poly.vertices.some((v) => Math.abs(v.bulge ?? 0) > 1e-6);
    if (hasArc || !poly.closed) {
      curvedContours.push(poly);
    } else {
      straightPolys.push(poly);
    }
  }

  interface AxisEdgeRef {
    polyIdx: number;
    coord: number;
    s: number;
    e: number;
  }

  const allHoriz: AxisEdgeRef[] = [];
  const allVert: AxisEdgeRef[] = [];
  const diagOwners = new Map<string, Set<number>>();

  const diagKeyOf = (ax: number, ay: number, bx: number, by: number): string => {
    const pA = `${Math.round(ax / TOL)},${Math.round(ay / TOL)}`;
    const pB = `${Math.round(bx / TOL)},${Math.round(by / TOL)}`;
    return pA < pB ? `${pA}|${pB}` : `${pB}|${pA}`;
  };

  straightPolys.forEach((poly, polyIdx) => {
    const verts = poly.vertices;
    const count = verts.length;
    for (let i = 0; i < count; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % count];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) continue;
      if (Math.abs(a.y - b.y) < TOL) {
        allHoriz.push({
          polyIdx,
          coord: cleanCoord((a.y + b.y) / 2),
          s: Math.min(a.x, b.x),
          e: Math.max(a.x, b.x),
        });
      } else if (Math.abs(a.x - b.x) < TOL) {
        allVert.push({
          polyIdx,
          coord: cleanCoord((a.x + b.x) / 2),
          s: Math.min(a.y, b.y),
          e: Math.max(a.y, b.y),
        });
      } else {
        const key = diagKeyOf(a.x, a.y, b.x, b.y);
        const set = diagOwners.get(key) ?? new Set<number>();
        set.add(polyIdx);
        diagOwners.set(key, set);
      }
    }
  });

  // Chỉ tách & khử trùng những phôi thực sự có ít nhất 1 đoạn biên chồng lấn với phôi khác;
  // phôi đứng độc lập giữ nguyên LWPOLYLINE kín 100% chuẩn Bodor!
  const sharedPolyIndices = new Set<number>();
  const markSharedAxis = (edges: AxisEdgeRef[]) => {
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i];
      for (let j = i + 1; j < edges.length; j++) {
        const b = edges[j];
        if (a.polyIdx === b.polyIdx) continue;
        if (Math.abs(a.coord - b.coord) <= TOL) {
          const overlap = Math.min(a.e, b.e) - Math.max(a.s, b.s);
          if (overlap > TOL) {
            sharedPolyIndices.add(a.polyIdx);
            sharedPolyIndices.add(b.polyIdx);
          }
        }
      }
    }
  };
  markSharedAxis(allHoriz);
  markSharedAxis(allVert);
  for (const owners of diagOwners.values()) {
    if (owners.size > 1) {
      for (const idx of owners) sharedPolyIndices.add(idx);
    }
  }

  interface ExactAxisBucket {
    coord: number;
    intervals: Array<[number, number]>;
  }
  const horizBuckets: ExactAxisBucket[] = [];
  const vertBuckets: ExactAxisBucket[] = [];
  const diagSegments: DeduplicatedEdge[] = [];

  const pushToBucket = (buckets: ExactAxisBucket[], exactCoord: number, s: number, e: number) => {
    let target = buckets.find((bk) => Math.abs(bk.coord - exactCoord) <= TOL);
    if (!target) {
      target = { coord: exactCoord, intervals: [] };
      buckets.push(target);
    }
    target.intervals.push([s, e]);
  };

  straightPolys.forEach((poly, polyIdx) => {
    if (!sharedPolyIndices.has(polyIdx)) {
      curvedContours.push(poly);
      return;
    }
    const verts = poly.vertices;
    const count = verts.length;
    for (let i = 0; i < count; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % count];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) continue;

      if (Math.abs(a.y - b.y) < TOL) {
        pushToBucket(horizBuckets, cleanCoord((a.y + b.y) / 2), Math.min(a.x, b.x), Math.max(a.x, b.x));
      } else if (Math.abs(a.x - b.x) < TOL) {
        pushToBucket(vertBuckets, cleanCoord((a.x + b.x) / 2), Math.min(a.y, b.y), Math.max(a.y, b.y));
      } else {
        diagSegments.push({
          x1: cleanCoord(a.x),
          y1: cleanCoord(a.y),
          x2: cleanCoord(b.x),
          y2: cleanCoord(b.y),
        });
      }
    }
  });

  let removedOverlapCount = 0;
  const dedupSegments: DeduplicatedEdge[] = [];

  // Khử trùng và hợp nhất các khoảng 1D chồng lấn trên cùng 1 đường thẳng (giữ nguyên tọa độ chính xác!)
  const mergeIntervals1D = (intervals: Array<[number, number]>): Array<[number, number]> => {
    if (intervals.length === 0) return [];
    const sorted = [...intervals].sort((u, v) => u[0] - v[0] || u[1] - v[1]);
    const merged: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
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

  for (const bk of horizBuckets) {
    for (const [x1, x2] of mergeIntervals1D(bk.intervals)) {
      if (x2 - x1 > 1e-4) {
        dedupSegments.push({
          x1: cleanCoord(x1),
          y1: bk.coord,
          x2: cleanCoord(x2),
          y2: bk.coord,
        });
      }
    }
  }

  for (const bk of vertBuckets) {
    for (const [y1, y2] of mergeIntervals1D(bk.intervals)) {
      if (y2 - y1 > 1e-4) {
        dedupSegments.push({
          x1: bk.coord,
          y1: cleanCoord(y1),
          x2: bk.coord,
          y2: cleanCoord(y2),
        });
      }
    }
  }

  // Khử trùng cạnh chéo nếu hai phôi có cùng 1 đoạn chéo trùng nhau hoàn toàn
  const seenDiag = new Set<string>();
  for (const seg of diagSegments) {
    const key = diagKeyOf(seg.x1, seg.y1, seg.x2, seg.y2);
    if (seenDiag.has(key)) {
      removedOverlapCount++;
      continue;
    }
    seenDiag.add(key);
    dedupSegments.push(seg);
  }

  return { dedupSegments, curvedContours, removedOverlapCount };
}

/** Xoay 1 điểm quanh gốc (0,0) ngược chiều kim đồng hồ một góc bất kỳ (độ) */
export function rotatePointDeg(
  pt: { x: number; y: number },
  angleDeg: number,
): { x: number; y: number } {
  const norm = ((angleDeg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-6 || Math.abs(norm - 360) < 1e-6) {
    return { x: cleanCoord(pt.x), y: cleanCoord(pt.y) };
  }
  if (Math.abs(norm - 90) < 1e-6) {
    return { x: cleanCoord(-pt.y), y: cleanCoord(pt.x) };
  }
  if (Math.abs(norm - 180) < 1e-6) {
    return { x: cleanCoord(-pt.x), y: cleanCoord(-pt.y) };
  }
  if (Math.abs(norm - 270) < 1e-6) {
    return { x: cleanCoord(pt.y), y: cleanCoord(-pt.x) };
  }
  const rad = (norm * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: cleanCoord(pt.x * c - pt.y * s),
    y: cleanCoord(pt.x * s + pt.y * c),
  };
}

/** Xoay đa tuyến quanh gốc (0,0) một góc bất kỳ (độ), giữ nguyên bulge vì phép quay bảo toàn góc cung */
export function rotatePolylineDeg(poly: Polyline2D, angleDeg: number): Polyline2D {
  const norm = ((angleDeg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-6 || Math.abs(norm - 360) < 1e-6) {
    return poly;
  }
  if (Math.abs(norm - 90) < 1e-6) {
    return rotatePolylineCCW90(poly);
  }
  return {
    ...poly,
    vertices: poly.vertices.map((v) => {
      const rp = rotatePointDeg(v, norm);
      return {
        x: rp.x,
        y: rp.y,
        ...(v.bulge !== undefined ? { bulge: v.bulge } : {}),
      };
    }),
  };
}

/** Kiểm tra điểm (px, py) nằm bên trong đa giác theo thuật toán ray-casting */
export function pointInPolygon(
  px: number,
  py: number,
  pts: Array<{ x: number; y: number }>,
): boolean {
  let inside = false;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Khoảng cách từ điểm P đến đoạn thẳng AB */
export function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Khoảng cách nhỏ nhất từ điểm P tới các cạnh của đa giác khép kín */
export function distancePointToPolygonEdges(
  px: number,
  py: number,
  pts: Array<{ x: number; y: number }>,
): number {
  let minDist = Infinity;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const d = distancePointToSegment(px, py, a.x, a.y, b.x, b.y);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function segmentsCrossOrTouch(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(cx, cy, dx, dy, ax, ay);
  const d2 = ccw(cx, cy, dx, dy, bx, by);
  const d3 = ccw(ax, ay, bx, by, cx, cy);
  const d4 = ccw(ax, ay, bx, by, dx, dy);
  if (((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) &&
      ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6))) {
    return true;
  }
  return false;
}

export interface PolygonBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function computePolygonPointsBBox(pts: Array<{ x: number; y: number }>): PolygonBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/**
 * Kiểm tra 2 đa giác khép kín có giao cắt, lồng nhau hoặc tiến gần hơn `minGap` (mm) hay không.
 */
export function polygonsIntersectOrCloserThan(
  ptsA: Array<{ x: number; y: number }>,
  ptsB: Array<{ x: number; y: number }>,
  minGap: number,
  bboxA?: PolygonBBox,
  bboxB?: PolygonBBox,
): boolean {
  if (ptsA.length < 3 || ptsB.length < 3) return false;
  const bA = bboxA ?? computePolygonPointsBBox(ptsA);
  const bB = bboxB ?? computePolygonPointsBBox(ptsB);
  const tolGap = Math.max(0, minGap) - 1e-3;

  if (
    bA.maxX + tolGap <= bB.minX ||
    bB.maxX + tolGap <= bA.minX ||
    bA.maxY + tolGap <= bB.minY ||
    bB.maxY + tolGap <= bA.minY
  ) {
    return false;
  }

  for (let i = 0; i < ptsA.length; i++) {
    const a1 = ptsA[i];
    const a2 = ptsA[(i + 1) % ptsA.length];
    for (let j = 0; j < ptsB.length; j++) {
      const b1 = ptsB[j];
      const b2 = ptsB[(j + 1) % ptsB.length];
      if (segmentsCrossOrTouch(a1.x, a1.y, a2.x, a2.y, b1.x, b1.y, b2.x, b2.y)) {
        return true;
      }
    }
  }

  for (let i = 0; i < ptsA.length; i++) {
    if (pointInPolygon(ptsA[i].x, ptsA[i].y, ptsB)) return true;
  }
  for (let j = 0; j < ptsB.length; j++) {
    if (pointInPolygon(ptsB[j].x, ptsB[j].y, ptsA)) return true;
  }

  if (tolGap > 0) {
    for (const p of ptsA) {
      if (distancePointToPolygonEdges(p.x, p.y, ptsB) < tolGap) return true;
    }
    for (const q of ptsB) {
      if (distancePointToPolygonEdges(q.x, q.y, ptsA) < tolGap) return true;
    }
  }

  return false;
}

/**
 * Tìm tọa độ tâm vùng trống an toàn lớn nhất bên trong phôi (nằm trong biên cắt, ngoài mọi lỗ đột)
 * kèm bán kính khoảng trống `clearRadiusMm` để co cỡ chữ nhãn PDF không đè nét hay lỗ đột.
 */
export function computeSafePartLabelPlacement(
  contours: Polyline2D[],
  holes: Polyline2D[],
  fallback?: { x: number; y: number },
): { pos: { x: number; y: number }; clearRadiusMm: number } {
  const contourPolys = contours
    .map((c) => samplePolylinePoints(c, 16))
    .filter((pts) => pts.length >= 3);

  if (contourPolys.length === 0) {
    return { pos: fallback ?? { x: 0, y: 0 }, clearRadiusMm: 5 };
  }

  const holePolys = holes
    .map((h) => samplePolylinePoints(h, 10))
    .filter((pts) => pts.length >= 3);

  const bbox = computePolygonPointsBBox(contourPolys.flat());
  const w = Math.max(1e-3, bbox.maxX - bbox.minX);
  const h = Math.max(1e-3, bbox.maxY - bbox.minY);
  const centerFallback = fallback ?? { x: bbox.minX + w / 2, y: bbox.minY + h / 2 };

  const isInsideMaterial = (px: number, py: number): boolean => {
    let crossings = 0;
    for (const ring of contourPolys) {
      if (pointInPolygon(px, py, ring)) crossings++;
    }
    if (crossings % 2 === 0) return false;
    for (const hp of holePolys) {
      if (pointInPolygon(px, py, hp)) return false;
    }
    return true;
  };

  const evaluatePoint = (px: number, py: number): { inside: boolean; clearance: number } => {
    const inside = isInsideMaterial(px, py);
    let minDist = Infinity;
    for (const ring of contourPolys) {
      const d = distancePointToPolygonEdges(px, py, ring);
      if (d < minDist) minDist = d;
    }
    for (const hp of holePolys) {
      const d = distancePointToPolygonEdges(px, py, hp);
      if (d < minDist) minDist = d;
    }
    return { inside, clearance: inside ? minDist : -minDist };
  };

  const candidates: Array<{ x: number; y: number }> = [centerFallback];

  // Lưới lấy mẫu thô thích ứng tỷ lệ dài/rộng phôi (giữ hiệu năng cao <0.5ms/phôi)
  const aspect = w / h;
  const cols = aspect > 3 ? 21 : aspect < 0.35 ? 9 : 13;
  const rows = aspect < 0.35 ? 21 : aspect > 3 ? 9 : 13;
  for (let ix = 1; ix <= cols; ix++) {
    const px = bbox.minX + (w * ix) / (cols + 1);
    for (let iy = 1; iy <= rows; iy++) {
      const py = bbox.minY + (h * iy) / (rows + 1);
      candidates.push({ x: px, y: py });
    }
  }

  // Trung điểm giữa các lỗ lân cận giúp dễ tìm khoảng trống trên thanh dài & vành cong
  if (holePolys.length >= 2) {
    const holeCenters = holePolys.map((hp) => {
      const hb = computePolygonPointsBBox(hp);
      return { x: (hb.minX + hb.maxX) / 2, y: (hb.minY + hb.maxY) / 2 };
    });
    for (let i = 0; i < holeCenters.length; i++) {
      for (let j = i + 1; j < Math.min(holeCenters.length, i + 4); j++) {
        candidates.push({
          x: (holeCenters[i].x + holeCenters[j].x) / 2,
          y: (holeCenters[i].y + holeCenters[j].y) / 2,
        });
      }
    }
  }

  let bestInside: { x: number; y: number; clearance: number } | null = null;
  let bestOverall: { x: number; y: number; score: number } = {
    x: centerFallback.x,
    y: centerFallback.y,
    score: -Infinity,
  };

  for (const pt of candidates) {
    const ev = evaluatePoint(pt.x, pt.y);
    if (ev.inside) {
      if (!bestInside || ev.clearance > bestInside.clearance) {
        bestInside = { x: pt.x, y: pt.y, clearance: ev.clearance };
      }
    } else if (ev.clearance > bestOverall.score) {
      bestOverall = { x: pt.x, y: pt.y, score: ev.clearance };
    }
  }

  if (bestInside) {
    // 2 vòng tinh chỉnh cục bộ tìm tâm khoảng trống thực tế lớn nhất
    let curBest: { x: number; y: number; clearance: number } = bestInside;
    let stepX = w / (cols + 1);
    let stepY = h / (rows + 1);
    for (let round = 0; round < 2; round++) {
      stepX *= 0.45;
      stepY *= 0.45;
      const cx: number = curBest.x;
      const cy: number = curBest.y;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nx: number = cx + dx * stepX;
          const ny: number = cy + dy * stepY;
          const ev = evaluatePoint(nx, ny);
          if (ev.inside && ev.clearance > curBest.clearance) {
            curBest = { x: nx, y: ny, clearance: ev.clearance };
          }
        }
      }
    }
    return {
      pos: { x: cleanCoord(curBest.x), y: cleanCoord(curBest.y) },
      clearRadiusMm: cleanCoord(Math.max(1.5, curBest.clearance)),
    };
  }

  return {
    pos: { x: cleanCoord(bestOverall.x), y: cleanCoord(bestOverall.y) },
    clearRadiusMm: cleanCoord(Math.max(1.5, Math.min(w, h) * 0.2)),
  };
}

