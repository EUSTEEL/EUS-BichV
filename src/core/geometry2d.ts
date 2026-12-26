import type {
  BendNotchConfig,
  HoleSpec,
  NestedPartPlacement,
  Polyline2D,
  RemnantCutLine2D,
  RemnantRect2D,
  SheetRemnantPlan,
  Vertex2D,
} from './types';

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

  if (minGap <= 1e-4) {
    // Khi xếp khít gap = 0 mm: bỏ qua điểm nằm đúng trên cạnh biên tiếp xúc chung,
    // chỉ báo va chạm khi có điểm nằm hẳn bên trong đa giác kia (> 1e-3 mm).
    const isStrictlyInside = (
      px: number,
      py: number,
      poly: Array<{ x: number; y: number }>,
    ): boolean => pointInPolygon(px, py, poly) && distancePointToPolygonEdges(px, py, poly) > 1e-3;

    for (let i = 0; i < ptsA.length; i++) {
      if (isStrictlyInside(ptsA[i].x, ptsA[i].y, ptsB)) return true;
      const nxt = ptsA[(i + 1) % ptsA.length];
      if (isStrictlyInside((ptsA[i].x + nxt.x) / 2, (ptsA[i].y + nxt.y) / 2, ptsB)) return true;
    }
    for (let j = 0; j < ptsB.length; j++) {
      if (isStrictlyInside(ptsB[j].x, ptsB[j].y, ptsA)) return true;
      const nxt = ptsB[(j + 1) % ptsB.length];
      if (isStrictlyInside((ptsB[j].x + nxt.x) / 2, (ptsB[j].y + nxt.y) / 2, ptsA)) return true;
    }
    // Bắt thêm trường hợp 2 đa giác trùng khít 100% (mọi đỉnh và trung điểm đều nằm trên biên nhau)
    const cAx = ptsA.reduce((s, p) => s + p.x, 0) / ptsA.length;
    const cAy = ptsA.reduce((s, p) => s + p.y, 0) / ptsA.length;
    if (isStrictlyInside(cAx, cAy, ptsA) && isStrictlyInside(cAx, cAy, ptsB)) return true;
    const cBx = ptsB.reduce((s, p) => s + p.x, 0) / ptsB.length;
    const cBy = ptsB.reduce((s, p) => s + p.y, 0) / ptsB.length;
    if (isStrictlyInside(cBx, cBy, ptsB) && isStrictlyInside(cBx, cBy, ptsA)) return true;
  } else {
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

// ============================================================================
// TRÍCH XUẤT LỖ OVAL CHUẨN (2 LINE + 2 ARC CCW KHÍT LIỀN MẠCH < 1e-6 mm)
// ============================================================================

export interface ExtractedOvalSlot {
  /** Tâm cung bán nguyệt #1 (đầu +u) */
  c1: { x: number; y: number };
  /** Tâm cung bán nguyệt #2 (đầu -u) */
  c2: { x: number; y: number };
  /** Bán kính 2 đầu bán nguyệt (r = ovalWidth / 2) */
  radius: number;
  /** Chiều dài phần thẳng giữa 2 tâm cung (= ovalLength - ovalWidth) */
  straightLength: number;
  /** 4 điểm nối liên tiếp theo vòng CCW: LINE(p0→p1) → ARC1(p1→p2) → LINE(p2→p3) → ARC2(p3→p0) */
  p0: { x: number; y: number };
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  p3: { x: number; y: number };
  /** Góc cung #1 CCW (độ trong [0, 360)) */
  arc1StartDeg: number;
  arc1EndDeg: number;
  /** Góc cung #2 CCW (độ trong [0, 360)) */
  arc2StartDeg: number;
  arc2EndDeg: number;
}

function cleanOvalCoord(v: number): number {
  const r = Math.round(v * 1e8) / 1e8;
  return Object.is(r, -0) ? 0 : r;
}

function normalizeDeg360(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  if (Math.abs(d - 360) < 1e-7 || Math.abs(d) < 1e-7) return 0;
  return Math.round(d * 1e6) / 1e6;
}

/**
 * Nhận diện rãnh Oval (4 đỉnh khép kín gồm 2 cạnh thẳng đối diện + 2 cung bán nguyệt bulge = ±1)
 * và quy đổi sang bộ 4 entity nối tiếp CCW: `LINE(p0→p1) → ARC(c1) → LINE(p2→p3) → ARC(c2)`.
 * Tọa độ điểm nối được tái tính trực tiếp từ `(c1, c2, radius, góc)` với độ chính xác 1e-8 mm
 * để sai số khép kín `< 1e-6 mm` bất biến qua mọi phép tịnh tiến & phép quay (`0°/90°/180°/đa góc`).
 */
export function extractOvalSlotFromPolyline(poly: Polyline2D): ExtractedOvalSlot | null {
  if (!poly.closed || poly.vertices.length !== 4) return null;
  const v = poly.vertices;

  const isStraight = (idx: number) => Math.abs(v[idx].bulge ?? 0) < 1e-4;
  const isSemiArc = (idx: number) => Math.abs(Math.abs(v[idx].bulge ?? 0) - 1) < 1e-3;

  let startIdx = -1;
  if (isStraight(0) && isSemiArc(1) && isStraight(2) && isSemiArc(3)) {
    startIdx = 0;
  } else if (isStraight(1) && isSemiArc(2) && isStraight(3) && isSemiArc(0)) {
    startIdx = 1;
  } else {
    return null;
  }

  const b1 = v[(startIdx + 1) % 4].bulge ?? 0;
  const b2 = v[(startIdx + 3) % 4].bulge ?? 0;
  if (b1 * b2 <= 0) return null;

  let q0 = v[startIdx];
  let q1 = v[(startIdx + 1) % 4];
  let q2 = v[(startIdx + 2) % 4];
  let q3 = v[(startIdx + 3) % 4];

  // Nếu đang đi CW (bulge = -1), đảo ngược về chuẩn CCW (bulge = +1)
  if (b1 < 0) {
    const t0 = q1;
    const t1 = q0;
    const t2 = q3;
    const t3 = q2;
    q0 = t0;
    q1 = t1;
    q2 = t2;
    q3 = t3;
  }

  const rawC1 = { x: (q1.x + q2.x) / 2, y: (q1.y + q2.y) / 2 };
  const rawC2 = { x: (q3.x + q0.x) / 2, y: (q3.y + q0.y) / 2 };
  const r1 = Math.hypot(q2.x - q1.x, q2.y - q1.y) / 2;
  const r2 = Math.hypot(q0.x - q3.x, q0.y - q3.y) / 2;
  if (!Number.isFinite(r1) || !Number.isFinite(r2) || r1 < 1e-4 || Math.abs(r1 - r2) > 1e-2) {
    return null;
  }

  const straightLength = Math.hypot(rawC1.x - rawC2.x, rawC1.y - rawC2.y);
  if (straightLength < 1e-4) return null;

  const c1 = { x: cleanCoord(rawC1.x), y: cleanCoord(rawC1.y) };
  const c2 = { x: cleanCoord(rawC2.x), y: cleanCoord(rawC2.y) };
  const radius = cleanCoord((r1 + r2) / 2);

  // Hướng trục chính từ c2 -> c1
  const axisDeg = (Math.atan2(c1.y - c2.y, c1.x - c2.x) * 180) / Math.PI;
  const arc1StartDeg = normalizeDeg360(axisDeg - 90);
  const arc1EndDeg = normalizeDeg360(axisDeg + 90);
  const arc2StartDeg = arc1EndDeg;
  const arc2EndDeg = arc1StartDeg;

  const rad1Start = (arc1StartDeg * Math.PI) / 180;
  const rad1End = (arc1EndDeg * Math.PI) / 180;
  const rad2Start = (arc2StartDeg * Math.PI) / 180;
  const rad2End = (arc2EndDeg * Math.PI) / 180;

  // Tái tính điểm đầu/cuối đúng theo công thức ARC của DXF (8 chữ số thập phân) để đầu mút LINE & ARC trùng khít < 1e-6 mm
  const p0 = {
    x: cleanOvalCoord(c2.x + radius * Math.cos(rad2End)),
    y: cleanOvalCoord(c2.y + radius * Math.sin(rad2End)),
  };
  const p1 = {
    x: cleanOvalCoord(c1.x + radius * Math.cos(rad1Start)),
    y: cleanOvalCoord(c1.y + radius * Math.sin(rad1Start)),
  };
  const p2 = {
    x: cleanOvalCoord(c1.x + radius * Math.cos(rad1End)),
    y: cleanOvalCoord(c1.y + radius * Math.sin(rad1End)),
  };
  const p3 = {
    x: cleanOvalCoord(c2.x + radius * Math.cos(rad2Start)),
    y: cleanOvalCoord(c2.y + radius * Math.sin(rad2Start)),
  };

  return {
    c1,
    c2,
    radius,
    straightLength: cleanCoord(straightLength),
    p0,
    p1,
    p2,
    p3,
    arc1StartDeg,
    arc1EndDeg,
    arc2StartDeg,
    arc2EndDeg,
  };
}

// ============================================================================
// KHOANH TÁCH TÔN THỪA THÔNG MINH (MỤC [5]) & CO-EDGE GIỮ NEO TRỤC Y (MỤC [4])
// ============================================================================

function subtractIntervals1D(
  base: [number, number],
  cuts: Array<[number, number]>,
  tol = 0.02,
): Array<[number, number]> {
  let rem: Array<[number, number]> = [[base[0], base[1]]];
  for (const [cs, ce] of cuts) {
    if (ce - cs <= tol) continue;
    const next: Array<[number, number]> = [];
    for (const [rs, re] of rem) {
      if (ce <= rs + tol || cs >= re - tol) {
        next.push([rs, re]);
      } else {
        if (cs > rs + tol) next.push([rs, cs]);
        if (ce < re - tol) next.push([ce, re]);
      }
    }
    rem = next;
    if (rem.length === 0) break;
  }
  return rem.filter(([s, e]) => e - s > 0.5);
}

function mergeAxisIntervals1D(
  intervals: Array<[number, number]>,
  tol = 0.02,
): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const last = out[out.length - 1];
    if (s <= last[1] + tol) {
      last[1] = Math.max(last[1], e);
    } else {
      out.push([s, e]);
    }
  }
  return out;
}

/**
 * Quét phần tôn thừa đạt ngưỡng tái sử dụng (`minShortMm × minLongMm`, mặc định `100 × 500 mm`)
 * và sinh bộ đường cắt thẳng vuông góc tách tôn thừa:
 * - Tuyệt đối KHÔNG cắt đè 4 mép ngoài tấm tôn (`x = 0`, `x = sheetLength`, `y = 0`, `y = sheetWidth`).
 * - Khi `coEdge = false`: giữ khe an toàn khỏi biên phôi `>= Math.max(gap, 4) mm`.
 * - Khi `coEdge = true`: đường đứng chính trục Y `mainCutX` hợp nhất với biên phải cụm phôi thẳng
 *   (giữ khe `>= Math.max(gap, 4)` với phôi cong/không Co-Edge), 0 cắt đúp.
 * - Khóa chiều đường nhánh đi từ trong tấm ra biên ngoài / đường cắt đứng chính.
 */
export function computeSheetRemnantPlan(args: {
  sheetLength: number;
  sheetWidth: number;
  placements: NestedPartPlacement[];
  enabled: boolean;
  coEdge: boolean;
  gap: number;
  minShortMm?: number;
  minLongMm?: number;
}): SheetRemnantPlan {
  const {
    sheetLength,
    sheetWidth,
    placements,
    enabled,
    coEdge,
    gap,
    minShortMm = 100,
    minLongMm = 500,
  } = args;

  const isCoil = sheetLength >= 6000;

  if (placements.length === 0 || sheetLength < 100 || sheetWidth < 100) {
    return {
      enabled,
      mainCutX: null,
      remnants: [],
      cutLines: [],
      totalRemnantAreaMm2: 0,
    };
  }

  // Nếu tắt tách tôn thừa và không phải tôn cuộn (>= 6000 mm) thì không sinh mảng hay đường cắt
  if (!enabled && !isCoil) {
    return {
      enabled,
      mainCutX: null,
      remnants: [],
      cutLines: [],
      totalRemnantAreaMm2: 0,
    };
  }

  const minShort = Math.max(20, minShortMm);
  const minLong = Math.max(minShort, minLongMm);
  // Khi gap > 0 & không Co-Edge giữ khe an toàn >= max(gap, 4) mm; khi gap === 0 xếp khít không cộng đệm thừa
  const nonCoEdgeClearance = gap > 0 ? Math.max(gap, 4) : 0;
  const EDGE_TOL = 0.5;

  const isUsableRemnant = (w: number, h: number): boolean =>
    Math.min(w, h) >= minShort - 1e-3 && Math.max(w, h) >= minLong - 1e-3;

  // Thu thập hộp bao thực tế & biên an toàn của từng phôi
  const partBoxes = placements.map((pl) => {
    const b = computePolylinesBBox(pl.contours);
    const clr = coEdge && pl.coEdgeEligible ? 0 : nonCoEdgeClearance;
    return {
      pl,
      raw: b,
      clr,
      obs: {
        minX: Math.max(0, cleanCoord(b.minX - clr)),
        maxX: Math.min(sheetLength, cleanCoord(b.maxX + clr)),
        minY: Math.max(0, cleanCoord(b.minY - clr)),
        maxY: Math.min(sheetWidth, cleanCoord(b.maxY + clr)),
      },
    };
  });

  // 1. Xác định mép phải ngoài cùng cụm phôi `xEnd` & đường cắt đứng trục Y cắt đứt cuối tấm / tôn cuộn
  let rawMainX = 0;
  for (const pb of partBoxes) {
    if (pb.obs.maxX > rawMainX) rawMainX = pb.obs.maxX;
  }
  const xEnd = cleanCoord(Math.min(sheetLength, rawMainX));

  const remnants: RemnantRect2D[] = [];
  const cutLines: RemnantCutLine2D[] = [];
  let mainCutX: number | null = null;

  if (xEnd > EDGE_TOL) {
    const rightW = cleanCoord(Math.max(0, sheetLength - xEnd));
    const rightH = cleanCoord(sheetWidth);
    const rightUsable = enabled && xEnd < sheetLength - EDGE_TOL && isUsableRemnant(rightW, rightH);
    if (rightUsable) {
      mainCutX = xEnd;
      remnants.push({
        id: 'rem-right-main',
        x: mainCutX,
        y: 0,
        width: rightW,
        height: rightH,
        areaMm2: cleanCoord(rightW * rightH),
        kind: 'right-main',
      });
      cutLines.push({
        id: 'rcut-main-y',
        x1: mainCutX,
        y1: 0,
        x2: mainCutX,
        y2: sheetWidth,
        kind: 'main-y',
      });
    } else if (isCoil) {
      // Khổ tôn cuộn (>= 6000 mm): LUÔN cắt đứt thông suốt đường đứng X_end (Y: 0 -> sheetWidth) trên MỌI tấm
      // (cả tấm đầy sát 6m lẫn tấm dở, độc lập với điều kiện dư tôn thừa bên phải)
      mainCutX = xEnd;
      cutLines.push({
        id: 'rcut-main-y',
        x1: mainCutX,
        y1: 0,
        x2: mainCutX,
        y2: sheetWidth,
        kind: 'main-y',
      });
    }
  }

  // Nếu người dùng tắt tách tôn thừa nhưng đang ở tôn cuộn >= 6000 mm: chỉ giữ duy nhất đường cắt đứt cuộn main-y
  if (!enabled) {
    return {
      enabled: false,
      mainCutX,
      remnants: [],
      cutLines,
      totalRemnantAreaMm2: 0,
    };
  }

  // 2. Quét các mảng tôn thừa bậc phôi phía trên (Kiểu B) CHỈ trong phạm vi [0 .. xEnd] × [0 .. sheetWidth]
  // Tuyệt đối KHÔNG kéo lố sang phải vượt quá X_end tới sheetLength!
  const regionMaxX = xEnd;

  const dedupSorted = (vals: number[], tol = 0.25): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      const clamped = cleanCoord(Math.max(0, v));
      if (out.length === 0 || clamped - out[out.length - 1] > tol) {
        out.push(clamped);
      }
    }
    return out;
  };

  const xCoords = dedupSorted([
    0,
    regionMaxX,
    ...partBoxes.flatMap((pb) => [Math.min(regionMaxX, pb.obs.minX), Math.min(regionMaxX, pb.obs.maxX)]),
  ]);
  const yCoords = dedupSorted([
    0,
    sheetWidth,
    ...partBoxes.flatMap((pb) => [pb.obs.minY, pb.obs.maxY]),
  ]);

  const nx = Math.max(0, xCoords.length - 1);
  const ny = Math.max(0, yCoords.length - 1);

  if (nx > 0 && ny > 0) {
    // blocked[ix][iy] = true nếu ô bị phôi chiếm hoặc đã thuộc mảng tôn thừa trích xuất
    const blocked: boolean[][] = Array.from({ length: nx }, () => Array<boolean>(ny).fill(false));
    for (let ix = 0; ix < nx; ix++) {
      const cx = (xCoords[ix] + xCoords[ix + 1]) / 2;
      for (let iy = 0; iy < ny; iy++) {
        const cy = (yCoords[iy] + yCoords[iy + 1]) / 2;
        for (const pb of partBoxes) {
          if (
            cx >= pb.obs.minX - 1e-4 &&
            cx <= pb.obs.maxX + 1e-4 &&
            cy >= pb.obs.minY - 1e-4 &&
            cy <= pb.obs.maxY + 1e-4
          ) {
            blocked[ix][iy] = true;
            break;
          }
        }
      }
    }

    // Lặp tham lam tìm mảng chữ nhật trống đạt ngưỡng theo Kiểu B:
    // ưu tiên diện tích lớn, khi diện tích tương đương ưu tiên chạm mép cuộn Y=sheetWidth & cạnh ngắn lớn hơn (vuông vắn hơn)
    for (let pass = 0; pass < 6; pass++) {
      let best: {
        ix1: number;
        ix2: number;
        iy1: number;
        iy2: number;
        x: number;
        y: number;
        w: number;
        h: number;
        area: number;
        shortSide: number;
        touchesTop: boolean;
        touchesMainOrRight: boolean;
      } | null = null;

      for (let ix1 = 0; ix1 < nx; ix1++) {
        // Với mỗi dải cột [ix1..ix2], duy trì mảng cột liên tục không bị chặn theo Y
        const colFree = new Array<boolean>(ny).fill(true);
        for (let ix2 = ix1; ix2 < nx; ix2++) {
          for (let iy = 0; iy < ny; iy++) {
            if (blocked[ix2][iy]) colFree[iy] = false;
          }
          const rx = xCoords[ix1];
          const rw = cleanCoord(xCoords[ix2 + 1] - rx);
          if (rw < minShort - 1e-3) continue;

          let runStart = -1;
          for (let iy = 0; iy <= ny; iy++) {
            if (iy < ny && colFree[iy]) {
              if (runStart < 0) runStart = iy;
            } else if (runStart >= 0) {
              const iy1 = runStart;
              const iy2 = iy - 1;
              const ry = yCoords[iy1];
              const rh = cleanCoord(yCoords[iy2 + 1] - ry);
              if (isUsableRemnant(rw, rh)) {
                const touchesTop = Math.abs(yCoords[iy2 + 1] - sheetWidth) <= EDGE_TOL;
                const touchesBot = ry <= EDGE_TOL;
                const touchesMainOrRight = Math.abs(xCoords[ix2 + 1] - regionMaxX) <= EDGE_TOL;
                const touchesLeft = rx <= EDGE_TOL;
                if (touchesTop || touchesMainOrRight || touchesBot || touchesLeft) {
                  const area = rw * rh;
                  const shortSide = Math.min(rw, rh);
                  const isBetter =
                    !best ||
                    area > best.area + 1 ||
                    (Math.abs(area - best.area) <= 1 &&
                      ((touchesTop && !best.touchesTop) ||
                        (touchesTop === best.touchesTop && shortSide > best.shortSide + 1)));
                  if (isBetter) {
                    best = {
                      ix1,
                      ix2,
                      iy1,
                      iy2,
                      x: rx,
                      y: ry,
                      w: rw,
                      h: rh,
                      area,
                      shortSide,
                      touchesTop,
                      touchesMainOrRight,
                    };
                  }
                }
              }
              runStart = -1;
            }
          }
        }
      }

      if (!best) break;

      const kind: RemnantRect2D['kind'] = best.touchesTop ? 'top-corner' : 'step-pocket';

      remnants.push({
        id: `rem-step-${pass + 1}`,
        x: best.x,
        y: best.y,
        width: best.w,
        height: best.h,
        areaMm2: cleanCoord(best.area),
        kind,
      });

      for (let ix = best.ix1; ix <= best.ix2; ix++) {
        for (let iy = best.iy1; iy <= best.iy2; iy++) {
          blocked[ix][iy] = true;
        }
      }
    }
  }

  // 3. Sinh đường cắt nhánh Kiểu B: chỉ cắt các cạnh nội bộ CHƯA trùng bất kỳ cạnh phôi nào (cả coEdge=true & false),
  // tận dụng tuyệt đối 4 mép ngoài tấm tôn (đặc biệt mép cuộn Y=sheetWidth) và mainCutX để không cắt đúp!
  const partHorizBuckets = new Map<number, Array<[number, number]>>();
  const partVertBuckets = new Map<number, Array<[number, number]>>();
  const pushBucket = (map: Map<number, Array<[number, number]>>, coord: number, s: number, e: number) => {
    const k = Math.round(coord * 20) / 20;
    const list = map.get(k) ?? [];
    list.push([s, e]);
    map.set(k, list);
  };
  for (const pb of partBoxes) {
    for (const poly of pb.pl.contours) {
      const verts = poly.vertices;
      const cnt = verts.length;
      for (let i = 0; i < cnt; i++) {
        const a = verts[i];
        const b = verts[(i + 1) % cnt];
        if (Math.abs(a.bulge ?? 0) > 1e-6) continue;
        if (Math.abs(a.y - b.y) < 0.05) {
          pushBucket(partHorizBuckets, (a.y + b.y) / 2, Math.min(a.x, b.x), Math.max(a.x, b.x));
        } else if (Math.abs(a.x - b.x) < 0.05) {
          pushBucket(partVertBuckets, (a.x + b.x) / 2, Math.min(a.y, b.y), Math.max(a.y, b.y));
        }
      }
    }
  }

  const getExistingIntervals = (
    map: Map<number, Array<[number, number]>>,
    coord: number,
  ): Array<[number, number]> => {
    const res: Array<[number, number]> = [];
    for (const [k, ivs] of map.entries()) {
      if (Math.abs(k - coord) <= 0.1) res.push(...ivs);
    }
    return res;
  };

  const branchVertRaw: Array<{ x: number; y1: number; y2: number }> = [];
  const branchHorizRaw: Array<{ y: number; x1: number; x2: number }> = [];

  for (const rem of remnants) {
    if (rem.kind === 'right-main') continue;
    const rx1 = rem.x;
    const rx2 = cleanCoord(rem.x + rem.width);
    const ry1 = rem.y;
    const ry2 = cleanCoord(rem.y + rem.height);

    // 4 cạnh ứng viên — bỏ hoàn toàn 4 mép ngoài tấm tôn & mainCutX
    if (rx1 > EDGE_TOL && rx1 < sheetLength - EDGE_TOL && (mainCutX === null || Math.abs(rx1 - mainCutX) > EDGE_TOL)) {
      branchVertRaw.push({ x: rx1, y1: ry1, y2: ry2 });
    }
    if (rx2 > EDGE_TOL && rx2 < sheetLength - EDGE_TOL && (mainCutX === null || Math.abs(rx2 - mainCutX) > EDGE_TOL)) {
      branchVertRaw.push({ x: rx2, y1: ry1, y2: ry2 });
    }
    if (ry1 > EDGE_TOL && ry1 < sheetWidth - EDGE_TOL) {
      branchHorizRaw.push({ y: ry1, x1: rx1, x2: rx2 });
    }
    if (ry2 > EDGE_TOL && ry2 < sheetWidth - EDGE_TOL) {
      branchHorizRaw.push({ y: ry2, x1: rx1, x2: rx2 });
    }
  }

  // Gộp & trừ sạch phần đã trùng biên phôi cho đường nhánh đứng
  const vGroups = new Map<number, { coord: number; ivs: Array<[number, number]> }>();
  for (const seg of branchVertRaw) {
    let foundKey: number | null = null;
    for (const [k, g] of vGroups.entries()) {
      if (Math.abs(g.coord - seg.x) <= 0.1) {
        foundKey = k;
        break;
      }
    }
    if (foundKey === null) {
      vGroups.set(seg.x, { coord: seg.x, ivs: [[seg.y1, seg.y2]] });
    } else {
      vGroups.get(foundKey)!.ivs.push([seg.y1, seg.y2]);
    }
  }

  let branchIdx = 1;
  for (const grp of Array.from(vGroups.values()).sort((a, b) => a.coord - b.coord)) {
    const merged = mergeAxisIntervals1D(grp.ivs, 0.1);
    const existing = getExistingIntervals(partVertBuckets, grp.coord);
    for (const iv of merged) {
      const trimmed = subtractIntervals1D(iv, existing, 0.08);
      for (const [yLow, yHigh] of trimmed) {
        // Khóa chiều cắt đi từ trong tấm ra biên ngoài (kịch tới Y=sheetWidth hoặc Y=0)
        const goesDown = yLow <= EDGE_TOL && yHigh < sheetWidth - EDGE_TOL;
        cutLines.push({
          id: `rcut-bv-${branchIdx++}`,
          x1: cleanCoord(grp.coord),
          y1: cleanCoord(goesDown ? yHigh : yLow),
          x2: cleanCoord(grp.coord),
          y2: cleanCoord(goesDown ? yLow : yHigh),
          kind: 'branch-vertical',
        });
      }
    }
  }

  // Gộp & trừ sạch phần đã trùng biên phôi cho đường nhánh ngang
  const hGroups = new Map<number, { coord: number; ivs: Array<[number, number]> }>();
  for (const seg of branchHorizRaw) {
    let foundKey: number | null = null;
    for (const [k, g] of hGroups.entries()) {
      if (Math.abs(g.coord - seg.y) <= 0.1) {
        foundKey = k;
        break;
      }
    }
    if (foundKey === null) {
      hGroups.set(seg.y, { coord: seg.y, ivs: [[seg.x1, seg.x2]] });
    } else {
      hGroups.get(foundKey)!.ivs.push([seg.x1, seg.x2]);
    }
  }

  for (const grp of Array.from(hGroups.values()).sort((a, b) => a.coord - b.coord)) {
    const merged = mergeAxisIntervals1D(grp.ivs, 0.1);
    const existing = getExistingIntervals(partHorizBuckets, grp.coord);
    for (const iv of merged) {
      const trimmed = subtractIntervals1D(iv, existing, 0.08);
      for (const [xLeft, xRight] of trimmed) {
        // Khóa chiều cắt đi từ trong tấm sang biên ngoài / chạm X_end
        const goesLeft = xLeft <= EDGE_TOL && xRight < regionMaxX - EDGE_TOL;
        cutLines.push({
          id: `rcut-bh-${branchIdx++}`,
          x1: cleanCoord(goesLeft ? xRight : xLeft),
          y1: cleanCoord(grp.coord),
          x2: cleanCoord(goesLeft ? xLeft : xRight),
          y2: cleanCoord(grp.coord),
          kind: 'branch-horizontal',
        });
      }
    }
  }

  const totalRemnantAreaMm2 = cleanCoord(remnants.reduce((s, r) => s + r.areaMm2, 0));

  return {
    enabled,
    mainCutX,
    remnants,
    cutLines,
    totalRemnantAreaMm2,
  };
}

export interface AnchoredCoEdgeCutItem {
  poly: Polyline2D;
  stage: 'part-divider' | 'y-release' | 'part-standalone';
}

export interface AnchoredCoEdgeColumn {
  minX: number;
  maxX: number;
  dividers: Polyline2D[];
  releaseChains: Polyline2D[];
  hasMainRemnant: boolean;
}

export interface AnchoredCoEdgeResult {
  /** Danh sách cột sắp từ Trái → Phải (để DXF xen kẽ: lỗ từng thanh cột → chia ngang cột → chốt trục Y cột) */
  columns: AnchoredCoEdgeColumn[];
  /** Các đoạn thừa không thuộc cột nào (nếu có) */
  tailDividers: Polyline2D[];
  /** Danh sách phẳng tương thích ngược */
  orderedChains: AnchoredCoEdgeCutItem[];
  /** Các đa tuyến độc lập (không có cạnh chung) giữ nguyên LWPOLYLINE khép kín */
  standaloneContours: Polyline2D[];
  /** Số đoạn biên chung đã được khử trùng */
  removedOverlapCount: number;
  /** Các đường tách tôn thừa đã được hợp nhất trực tiếp vào đường cắt trục Y (tránh cắt đúp) */
  consumedRemnantCutIds: Set<string>;
}

/**
 * Xây dựng trình tự cắt `Cắt Trùng Đường` thông minh theo từng cột `Trái → Phải`:
 * - Khử trùng 100% cạnh thẳng chung (0 cắt đúp, giữ nguyên mũi Khấu Chấn V `1×2 mm` liền 1 nét).
 * - Tách mọi đường ngang tại ranh giới cột để tuyệt đối KHÔNG kéo đường ngang dài xuyên nhiều cột.
 * - Trong từng cột: cắt đường ngang + bậc chữ T + cạnh vát `45°` từ `Dưới → Lên` trong phạm vi cột đó
 *   (giữ neo vào biên phải cột), cuối cùng kéo dứt điểm đường đứng trục Y chốt cột (hợp nhất `mainCutX` ở cột cuối).
 */
export function buildAnchoredCoEdgeCutChains(
  coEdgeContours: Polyline2D[],
  remnantCutLines: RemnantCutLine2D[] = [],
): AnchoredCoEdgeResult {
  const TOL = 0.02;
  const dedup = deduplicateCoEdgeContours(coEdgeContours);
  const consumedRemnantCutIds = new Set<string>();

  if (dedup.dedupSegments.length === 0) {
    return {
      columns: [],
      tailDividers: [],
      orderedChains: [],
      standaloneContours: dedup.curvedContours,
      removedOverlapCount: dedup.removedOverlapCount,
      consumedRemnantCutIds,
    };
  }

  // 1. Xác định các cột vật lý thực sự theo `minX` của các phôi tham gia Co-Edge (Trái → Phải)
  const contourBoxes = coEdgeContours.map((poly) => computePolylinesBBox([poly]));
  const colClusters: Array<{ minX: number; maxX: number }> = [];
  for (const b of [...contourBoxes].sort((a, b) => a.minX - b.minX || a.minY - b.minY)) {
    let cluster = colClusters.find((c) => Math.abs(c.minX - b.minX) <= 0.5);
    if (!cluster) {
      cluster = { minX: cleanCoord(b.minX), maxX: cleanCoord(b.maxX) };
      colClusters.push(cluster);
    } else {
      cluster.minX = Math.min(cluster.minX, cleanCoord(b.minX));
      cluster.maxX = Math.max(cluster.maxX, cleanCoord(b.maxX));
    }
  }
  colClusters.sort((a, b) => a.minX - b.minX);

  const globalMinX = colClusters[0]?.minX ?? 0;
  // Ranh giới tách đường ngang giữa các cột kề nhau: chính là mép trái của cột thứ 2 trở đi (và mép phải cột trước nếu trùng)
  const splitBoundaryXs: number[] = [];
  for (let i = 1; i < colClusters.length; i++) {
    const bx = colClusters[i].minX;
    if (!splitBoundaryXs.some((x) => Math.abs(x - bx) <= 0.2)) {
      splitBoundaryXs.push(bx);
    }
  }
  splitBoundaryXs.sort((a, b) => a - b);

  // 2. Phân loại các đoạn từ dedupSegments thành: Ngang (tách theo ranh giới cột!), Dọc, Chéo
  const horizSegs: DeduplicatedEdge[] = [];
  const vertSegs: DeduplicatedEdge[] = [];
  const rawDiagSegs: DeduplicatedEdge[] = [];

  for (const seg of dedup.dedupSegments) {
    if (Math.abs(seg.y1 - seg.y2) < TOL) {
      const y = cleanCoord((seg.y1 + seg.y2) / 2);
      const xStart = Math.min(seg.x1, seg.x2);
      const xEnd = Math.max(seg.x1, seg.x2);
      // Tách đoạn ngang dài tại mọi ranh giới cột nằm thực sự bên trong (KHÔNG kéo xuyên nhiều cột!)
      const cuts = splitBoundaryXs.filter((bx) => bx > xStart + 0.1 && bx < xEnd - 0.1);
      const pts = [xStart, ...cuts, xEnd];
      for (let k = 0; k < pts.length - 1; k++) {
        if (pts[k + 1] - pts[k] > TOL) {
          horizSegs.push({
            x1: cleanCoord(pts[k]),
            y1: y,
            x2: cleanCoord(pts[k + 1]),
            y2: y,
          });
        }
      }
    } else if (Math.abs(seg.x1 - seg.x2) < TOL) {
      vertSegs.push({
        x1: cleanCoord((seg.x1 + seg.x2) / 2),
        y1: Math.min(seg.y1, seg.y2),
        x2: cleanCoord((seg.x1 + seg.x2) / 2),
        y2: Math.max(seg.y1, seg.y2),
      });
    } else {
      rawDiagSegs.push(seg);
    }
  }

  // 3. Nhận diện các vết Khấu Chấn V (2 đoạn chéo ngắn gặp nhau tại đỉnh mũi V, 2 chân cùng X)
  // để gắn trực tiếp vào đường cắt dọc tại X đó thành 1 chuỗi LWPOLYLINE liền mạch!
  interface VNotchFeature {
    baseX: number;
    yLow: number;
    yHigh: number;
    tipX: number;
    tipY: number;
  }
  const notchesByX = new Map<number, VNotchFeature[]>();
  const usedDiag = new Set<number>();
  const freeDiagSegs: DeduplicatedEdge[] = [];

  for (let i = 0; i < rawDiagSegs.length; i++) {
    if (usedDiag.has(i)) continue;
    const a = rawDiagSegs[i];
    const lenA = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
    if (lenA <= 8) {
      let matched = false;
      for (let j = i + 1; j < rawDiagSegs.length; j++) {
        if (usedDiag.has(j)) continue;
        const b = rawDiagSegs[j];
        const lenB = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
        if (lenB > 8) continue;
        const pairs: Array<[
          { x: number; y: number },
          { x: number; y: number },
          { x: number; y: number },
          { x: number; y: number },
        ]> = [
          [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }, { x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }],
          [{ x: a.x1, y: a.y1 }, { x: a.x2, y: a.y2 }, { x: b.x2, y: b.y2 }, { x: b.x1, y: b.y1 }],
          [{ x: a.x2, y: a.y2 }, { x: a.x1, y: a.y1 }, { x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }],
          [{ x: a.x2, y: a.y2 }, { x: a.x1, y: a.y1 }, { x: b.x2, y: b.y2 }, { x: b.x1, y: b.y1 }],
        ];
        for (const [tipA, footA, tipB, footB] of pairs) {
          if (
            Math.hypot(tipA.x - tipB.x, tipA.y - tipB.y) <= TOL &&
            Math.abs(footA.x - footB.x) <= TOL &&
            Math.abs(footA.x - tipA.x) > 0.15 &&
            Math.abs(footA.y - footB.y) > 0.15
          ) {
            const baseX = cleanCoord((footA.x + footB.x) / 2);
            const key = Math.round(baseX * 100) / 100;
            const list = notchesByX.get(key) ?? [];
            list.push({
              baseX,
              yLow: cleanCoord(Math.min(footA.y, footB.y)),
              yHigh: cleanCoord(Math.max(footA.y, footB.y)),
              tipX: cleanCoord((tipA.x + tipB.x) / 2),
              tipY: cleanCoord((tipA.y + tipB.y) / 2),
            });
            notchesByX.set(key, list);
            usedDiag.add(i);
            usedDiag.add(j);
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      if (matched) continue;
    }
    freeDiagSegs.push(a);
  }

  // 4. Gom nhóm các đoạn dọc theo tọa độ X & hợp nhất đường cắt đứng tách tôn thừa trùng X (0 cắt đúp!)
  interface VertColumnGroup {
    x: number;
    intervals: Array<[number, number]>;
    notches: VNotchFeature[];
    hasMainRemnant: boolean;
  }
  const vertGroups: VertColumnGroup[] = [];
  const getOrCreateVertGroup = (x: number): VertColumnGroup => {
    let grp = vertGroups.find((g) => Math.abs(g.x - x) <= TOL);
    if (!grp) {
      grp = { x: cleanCoord(x), intervals: [], notches: [], hasMainRemnant: false };
      vertGroups.push(grp);
    }
    return grp;
  };

  for (const s of vertSegs) {
    getOrCreateVertGroup(s.x1).intervals.push([s.y1, s.y2]);
  }
  for (const nList of notchesByX.values()) {
    for (const nf of nList) {
      getOrCreateVertGroup(nf.baseX).notches.push(nf);
    }
  }

  for (const rc of remnantCutLines) {
    if (rc.kind !== 'main-y' && rc.kind !== 'branch-vertical') continue;
    if (Math.abs(rc.x1 - rc.x2) > TOL) continue;
    const grp = vertGroups.find((g) => Math.abs(g.x - rc.x1) <= 0.08);
    if (grp) {
      const yMin = Math.min(rc.y1, rc.y2);
      const yMax = Math.max(rc.y1, rc.y2);
      const notchGaps: Array<[number, number]> = grp.notches.map((nf) => [nf.yLow, nf.yHigh]);
      const pieces = subtractIntervals1D([yMin, yMax], notchGaps, 0.01);
      for (const piece of pieces) {
        grp.intervals.push(piece);
      }
      if (rc.kind === 'main-y') grp.hasMainRemnant = true;
      consumedRemnantCutIds.add(rc.id);
    }
  }

  // Các trục X chốt cột (mép phải của mỗi cột vật lý)
  const colRightXs = colClusters.map((c) => c.maxX);

  interface VertChainRecord {
    x: number;
    yMin: number;
    yMax: number;
    poly: Polyline2D;
    isReleaseAxis: boolean;
    hasMainRemnant: boolean;
  }

  const allVertChains: VertChainRecord[] = [];
  for (const grp of vertGroups) {
    const merged = mergeAxisIntervals1D(grp.intervals, TOL);
    const sortedNotches = [...grp.notches].sort(
      (a, b) => a.yLow - b.yLow || (a.tipX < grp.x ? -1 : 1) - (b.tipX < grp.x ? -1 : 1),
    );

    const isReleaseAxis =
      grp.x > globalMinX + 1 &&
      (grp.hasMainRemnant || colRightXs.some((rx) => Math.abs(rx - grp.x) <= 0.15));

    // Phân loại mũi Khấu Chấn V tại cùng trục X:
    // - primaryNotches: nối liền trực tiếp vào chuỗi đứng chính (1 lần đục mồi duy nhất) khi khoảng [yLow..yHigh] chưa bị cạnh thẳng che và không chồng lấn mũi V trước.
    // - detachedNotches: mũi V đối đỉnh ở cùng [yLow..yHigh] (ranh giới 2 cột) hoặc mũi V áp cạnh thẳng liền -> cắt gọn 3 điểm (baseX,yLow)->(tip)->(baseX,yHigh), 0 sót & 0 cắt đúp.
    const primaryNotches: VNotchFeature[] = [];
    const detachedNotches: VNotchFeature[] = [];
    for (const nf of sortedNotches) {
      const coveredByStraight = merged.some(
        ([y1, y2]) => y1 <= nf.yLow + TOL && y2 >= nf.yHigh - TOL,
      );
      const overlapsPrimary = primaryNotches.some(
        (pn) => Math.min(pn.yHigh, nf.yHigh) - Math.max(pn.yLow, nf.yLow) > TOL,
      );
      if (coveredByStraight || overlapsPrimary) {
        detachedNotches.push(nf);
      } else {
        primaryNotches.push(nf);
      }
    }

    type VertPiece =
      | { kind: 'seg'; y1: number; y2: number }
      | { kind: 'notch'; nf: VNotchFeature };
    const pieces: VertPiece[] = [
      ...merged.map(([y1, y2]) => ({ kind: 'seg' as const, y1, y2 })),
      ...primaryNotches.map((nf) => ({ kind: 'notch' as const, nf })),
    ].sort((a, b) => {
      const ay = a.kind === 'seg' ? a.y1 : a.nf.yLow;
      const by = b.kind === 'seg' ? b.y1 : b.nf.yLow;
      return ay - by;
    });

    let curVerts: Vertex2D[] = [];
    let curYMin = Infinity;
    let curYMax = -Infinity;

    const flushChain = () => {
      if (curVerts.length >= 2) {
        allVertChains.push({
          x: grp.x,
          yMin: cleanCoord(curYMin),
          yMax: cleanCoord(curYMax),
          poly: { closed: false, kind: 'outer', vertices: curVerts },
          isReleaseAxis,
          hasMainRemnant: grp.hasMainRemnant,
        });
      }
      curVerts = [];
      curYMin = Infinity;
      curYMax = -Infinity;
    };

    const appendPt = (x: number, y: number) => {
      const cx = cleanCoord(x);
      const cy = cleanCoord(y);
      const last = curVerts[curVerts.length - 1];
      if (!last || Math.hypot(last.x - cx, last.y - cy) > 1e-4) {
        curVerts.push({ x: cx, y: cy });
      }
    };

    for (const pc of pieces) {
      const startY = pc.kind === 'seg' ? pc.y1 : pc.nf.yLow;
      const endY = pc.kind === 'seg' ? pc.y2 : pc.nf.yHigh;
      const last = curVerts[curVerts.length - 1];
      const connected =
        last !== undefined &&
        Math.abs(last.x - grp.x) <= TOL &&
        Math.abs(last.y - startY) <= TOL;

      if (curVerts.length > 0 && !connected) {
        flushChain();
      }
      if (startY < curYMin) curYMin = startY;
      if (endY > curYMax) curYMax = endY;

      if (pc.kind === 'seg') {
        appendPt(grp.x, pc.y1);
        appendPt(grp.x, pc.y2);
      } else {
        appendPt(grp.x, pc.nf.yLow);
        appendPt(pc.nf.tipX, pc.nf.tipY);
        appendPt(grp.x, pc.nf.yHigh);
      }
    }
    flushChain();

    // Xuất gọn các mũi V đối đỉnh (nếu có) ngay sau chuỗi đứng chính (không có hasMainRemnant để tránh kéo cắt đứt 6m)
    for (const nf of detachedNotches) {
      allVertChains.push({
        x: grp.x,
        yMin: nf.yLow,
        yMax: nf.yHigh,
        poly: {
          closed: false,
          kind: 'outer',
          vertices: [
            { x: grp.x, y: nf.yLow },
            { x: nf.tipX, y: nf.tipY },
            { x: grp.x, y: nf.yHigh },
          ],
        },
        isReleaseAxis,
        hasMainRemnant: false,
      });
    }
  }

  // 5. Gom từng cột vật lý (Trái → Phải); trong mỗi cột: Dưới → Lên giữ neo → đứt trục Y chốt cột!
  const columns: AnchoredCoEdgeColumn[] = [];
  const orderedChains: AnchoredCoEdgeCutItem[] = [];
  const emittedHoriz = new Set<number>();
  const emittedDiag = new Set<number>();
  const emittedVert = new Set<number>();

  for (let ci = 0; ci < colClusters.length; ci++) {
    const col = colClusters[ci];
    const rx = col.maxX;

    interface BandWork {
      ySort: number;
      xSort: number;
      poly: Polyline2D;
    }
    const bandWorks: BandWork[] = [];

    // Cột đầu tiên: cắt biên trái ngoài cùng (x ≈ globalMinX) mở đầu cột từ Dưới → Lên
    if (ci === 0) {
      allVertChains.forEach((vc, idx) => {
        if (emittedVert.has(idx) || vc.isReleaseAxis) return;
        if (Math.abs(vc.x - globalMinX) <= 0.15) {
          emittedVert.add(idx);
          bandWorks.push({ ySort: vc.yMin - 1e-3, xSort: vc.x, poly: vc.poly });
        }
      });
    }

    // Đường ngang thuộc phạm vi cột này (maxX <= rx + 0.15)
    horizSegs.forEach((s, idx) => {
      if (emittedHoriz.has(idx)) return;
      if (s.x2 <= rx + 0.15) {
        emittedHoriz.add(idx);
        bandWorks.push({
          ySort: s.y1,
          xSort: s.x1,
          poly: {
            closed: false,
            kind: 'outer',
            vertices: [
              { x: s.x1, y: s.y1 },
              { x: s.x2, y: s.y2 },
            ],
          },
        });
      }
    });

    // Cạnh dọc nội bộ (bậc chữ T / ngàm vuông / cạnh bậc ngắn trong cột này)
    allVertChains.forEach((vc, idx) => {
      if (emittedVert.has(idx) || vc.isReleaseAxis) return;
      if (vc.x < rx - TOL) {
        emittedVert.add(idx);
        bandWorks.push({ ySort: vc.yMin, xSort: vc.x, poly: vc.poly });
      }
    });

    // Cạnh chéo 45° thuộc cột này
    freeDiagSegs.forEach((s, idx) => {
      if (emittedDiag.has(idx)) return;
      if (Math.max(s.x1, s.x2) <= rx + 0.15) {
        emittedDiag.add(idx);
        bandWorks.push({
          ySort: Math.min(s.y1, s.y2),
          xSort: Math.min(s.x1, s.x2),
          poly: {
            closed: false,
            kind: 'outer',
            vertices: [
              { x: s.x1, y: s.y1 },
              { x: s.x2, y: s.y2 },
            ],
          },
        });
      }
    });

    // Sắp Dưới → Lên (Y tăng dần), hòa thì Trái → Phải
    bandWorks.sort((a, b) => a.ySort - b.ySort || a.xSort - b.xSort);
    const dividers = bandWorks.map((w) => w.poly);

    // Kéo dứt điểm ĐƯỜNG CẮT DỌC TRỤC Y chốt cột (Dưới → Lên, nối liền Khấu Chấn V 1×2 mm)
    const releaseMatches = allVertChains
      .map((vc, idx) => ({ vc, idx }))
      .filter(({ vc, idx }) => !emittedVert.has(idx) && vc.isReleaseAxis && Math.abs(vc.x - rx) <= 0.15)
      .sort((a, b) => a.vc.yMin - b.vc.yMin);

    const releaseChains: Polyline2D[] = [];
    let hasMainRemnant = false;
    for (const { vc, idx } of releaseMatches) {
      releaseChains.push(vc.poly);
      if (vc.hasMainRemnant) hasMainRemnant = true;
      emittedVert.add(idx);
    }

    columns.push({
      minX: col.minX,
      maxX: col.maxX,
      dividers,
      releaseChains,
      hasMainRemnant,
    });

    for (const poly of dividers) orderedChains.push({ poly, stage: 'part-divider' });
    for (const poly of releaseChains) orderedChains.push({ poly, stage: 'y-release' });
  }

  // Dọn nốt mọi đoạn còn dư (nếu có) theo Dưới → Lên
  const tailWorks: Array<{ ySort: number; xSort: number; poly: Polyline2D }> = [];
  horizSegs.forEach((s, idx) => {
    if (emittedHoriz.has(idx)) return;
    tailWorks.push({
      ySort: s.y1,
      xSort: s.x1,
      poly: { closed: false, kind: 'outer', vertices: [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }] },
    });
  });
  freeDiagSegs.forEach((s, idx) => {
    if (emittedDiag.has(idx)) return;
    tailWorks.push({
      ySort: Math.min(s.y1, s.y2),
      xSort: Math.min(s.x1, s.x2),
      poly: { closed: false, kind: 'outer', vertices: [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }] },
    });
  });
  allVertChains.forEach((vc, idx) => {
    if (emittedVert.has(idx)) return;
    tailWorks.push({ ySort: vc.yMin, xSort: vc.x, poly: vc.poly });
  });
  tailWorks.sort((a, b) => a.ySort - b.ySort || a.xSort - b.xSort);
  const tailDividers = tailWorks.map((w) => w.poly);
  for (const poly of tailDividers) {
    orderedChains.push({ poly, stage: 'part-divider' });
  }

  return {
    columns,
    tailDividers,
    orderedChains,
    standaloneContours: dedup.curvedContours,
    removedOverlapCount: dedup.removedOverlapCount,
    consumedRemnantCutIds,
  };
}


