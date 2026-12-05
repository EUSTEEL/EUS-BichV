import {
  cleanCoord,
  computePolylinesBBox,
  createCircleHolePolyline,
  createHolePolylineFromSpec,
} from '../../core/geometry2d';
import {
  DEFAULT_ROUND_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
} from '../../core/holeDistribution';
import type {
  CircularPunchDrawing,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  ValidationMessage,
  VanhVTronParams,
  Vertex2D,
} from '../../core/types';

const TWO_PI = Math.PI * 2;

export function createDefaultVanhVTronParams(): VanhVTronParams {
  return {
    dIn: 500,
    rimWidth: 40,
    bcd: null, // Tự động chính giữa vành = D_in + W_rim = 540
    thickness: 2,
    holeCount: null, // Tự động gợi ý theo bước < 150 mm
    holeSpec: { ...DEFAULT_ROUND_HOLE },
    segments: 3,
    legoTabWidth: null, // Mặc định W_rim / 3
    legoTabDepth: null, // Mặc định W_rim / 3
    legoClearance: 0.2,
  };
}

/** Gợi ý số lỗ mặc định sao cho bước cung trên vòng chia BCD luôn < 150 mm */
export function suggestCircularHoleCount(bcd: number): number {
  if (bcd <= 0) return 4;
  const circ = Math.PI * bcd;
  return Math.max(4, Math.floor(circ / 150) + 1);
}

function normalizeAngle(rad: number): number {
  let a = rad % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/**
 * Tính khoảng cách tối thiểu (mm) từ biên lỗ bulong (r_bcd, phi) tới biên cắt khớp Lego tại góc mối nối `seamAngle`.
 */
function holeToSeamClearanceMm(
  rBcd: number,
  holeAngle: number,
  holeHalfMax: number,
  seamAngle: number,
  rIn: number,
  rOut: number,
  socketW: number,
  socketD: number,
): number {
  const rel = holeAngle - seamAngle;
  const r = rBcd * Math.cos(rel);
  const t = rBcd * Math.sin(rel);
  const rMid = (rIn + rOut) / 2;
  const r1 = rMid - socketW / 2;
  const r2 = rMid + socketW / 2;

  const segs: Array<[number, number, number, number]> = [
    [rIn, 0, r1, 0],
    [r1, 0, r1, socketD],
    [r1, socketD, r2, socketD],
    [r2, socketD, r2, 0],
    [r2, 0, rOut, 0],
  ];

  let minDist = Infinity;
  for (const [ax, ay, bx, by] of segs) {
    const d = distPointToSegment(r, t, ax, ay, bx, by);
    if (d < minDist) minDist = d;
  }

  // Nếu tâm lỗ rơi vào bên trong vùng chữ nhật ngàm âm -> trả về giá trị âm (va chạm!)
  if (r >= r1 && r <= r2 && t >= 0 && t <= socketD) {
    return -minDist - holeHalfMax;
  }
  return minDist - holeHalfMax;
}

/**
 * Tối ưu góc xoay bắt đầu `psi0` của các mối nối Lego sao cho khoảng cách tối thiểu từ
 * mọi lỗ bulong tới mọi khớp nối Lego là LỚN NHẤT (luôn né lỗ bulong).
 */
function optimizeLegoSeamStartAngle(params: {
  segments: 2 | 3 | 4;
  holeAngles: number[];
  rBcd: number;
  holeHalfMax: number;
  rIn: number;
  rOut: number;
  socketW: number;
  socketD: number;
}): { seamStartRad: number; minClearanceMm: number } {
  const { segments, holeAngles, rBcd, holeHalfMax, rIn, rOut, socketW, socketD } = params;
  if (holeAngles.length === 0) {
    return { seamStartRad: 0, minClearanceMm: Infinity };
  }

  const segStep = TWO_PI / segments;
  const searchSpan = TWO_PI / holeAngles.length;

  const evaluate = (psi0: number): number => {
    let worst = Infinity;
    for (let m = 0; m < segments; m++) {
      const seamAngle = psi0 + m * segStep;
      for (const phi of holeAngles) {
        const c = holeToSeamClearanceMm(
          rBcd,
          phi,
          holeHalfMax,
          seamAngle,
          rIn,
          rOut,
          socketW,
          socketD,
        );
        if (c < worst) worst = c;
      }
    }
    return worst;
  };

  let bestPsi = 0;
  let bestScore = -Infinity;
  const coarseSteps = 360;
  for (let i = 0; i < coarseSteps; i++) {
    const candidate = (i / coarseSteps) * searchSpan;
    const score = evaluate(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestPsi = candidate;
    }
  }

  // Tinh chỉnh cục bộ quanh góc tối ưu
  const halfStep = searchSpan / coarseSteps;
  for (let i = -20; i <= 20; i++) {
    const candidate = bestPsi + (i / 20) * halfStep;
    const score = evaluate(candidate);
    if (score > bestScore) {
      bestScore = score;
      bestPsi = candidate;
    }
  }

  return {
    seamStartRad: normalizeAngle(bestPsi),
    minClearanceMm: bestScore,
  };
}

/**
 * Dựng biên LWPOLYLINE khép kín cho 1 mảnh vành tròn có khớp nối Lego:
 * - Cung ngoài CCW từ `startRad` đến `endRad` (bulge = +tan(Δθ/4))
 * - Đầu `endRad`: mộng chữ nhật lồi (dương) rộng `tabW`, sâu `tabD` nhô ra hướng +u_t
 * - Cung trong CW từ `endRad` về `startRad` (bulge = -tan(Δθ/4))
 * - Đầu `startRad`: ngàm chữ nhật lõm (âm) rộng `socketW = tabW + 2*clearance`, sâu `socketD = tabD + clearance` ăn vào hướng +u_t
 */
export function createLegoArcSegmentPolyline(params: {
  rIn: number;
  rOut: number;
  startRad: number;
  endRad: number;
  tabW: number;
  tabD: number;
  clearance: number;
}): Polyline2D {
  const { rIn, rOut, startRad, endRad, tabW, tabD, clearance } = params;
  const rMid = (rIn + rOut) / 2;
  const delta = endRad - startRad;
  const arcBulge = Math.tan(delta / 4);

  const socketW = tabW + 2 * clearance;
  const socketD = tabD + clearance;

  // Hệ cơ sở tại đầu dương (endRad)
  const urE = { x: Math.cos(endRad), y: Math.sin(endRad) };
  const utE = { x: -Math.sin(endRad), y: Math.cos(endRad) };

  // Hệ cơ sở tại đầu âm (startRad)
  const urS = { x: Math.cos(startRad), y: Math.sin(startRad) };
  const utS = { x: -Math.sin(startRad), y: Math.cos(startRad) };

  const pt = (
    ur: { x: number; y: number },
    ut: { x: number; y: number },
    r: number,
    t: number,
    bulge?: number,
  ): Vertex2D => ({
    x: cleanCoord(r * ur.x + t * ut.x),
    y: cleanCoord(r * ur.y + t * ut.y),
    ...(bulge !== undefined ? { bulge } : {}),
  });

  const vertices: Vertex2D[] = [
    // 0. Điểm bắt đầu cung ngoài -> cung ngoài CCW tới endRad
    pt(urS, utS, rOut, 0, arcBulge),
    // 1..5. Đầu mộng chữ nhật lồi (dương) tại endRad, đi hướng tâm vào trong
    pt(urE, utE, rOut, 0),
    pt(urE, utE, rMid + tabW / 2, 0),
    pt(urE, utE, rMid + tabW / 2, tabD),
    pt(urE, utE, rMid - tabW / 2, tabD),
    pt(urE, utE, rMid - tabW / 2, 0),
    // 6. Điểm bắt đầu cung trong -> cung trong CW về startRad
    pt(urE, utE, rIn, 0, -arcBulge),
    // 7..11. Đầu ngàm chữ nhật lõm (âm) tại startRad, đi hướng tâm ra ngoài
    pt(urS, utS, rIn, 0),
    pt(urS, utS, rMid - socketW / 2, 0),
    pt(urS, utS, rMid - socketW / 2, socketD),
    pt(urS, utS, rMid + socketW / 2, socketD),
    pt(urS, utS, rMid + socketW / 2, 0),
  ];

  return {
    closed: true,
    kind: 'outer',
    vertices,
  };
}

function getCircularHoleRotation(spec: HoleSpec, holeAngleRad: number): number {
  const orient = spec.circularOvalOrientation ?? 'tangential';
  return orient === 'radial' ? holeAngleRad : holeAngleRad + Math.PI / 2;
}

export function computeVanhVTron(params: VanhVTronParams): ComputedFlangeResult {
  const dIn = Math.max(40, params.dIn);
  const rimWidth = Math.max(12, params.rimWidth);
  const dOut = dIn + 2 * rimWidth;
  const rIn = dIn / 2;
  const rOut = dOut / 2;
  const bcd =
    params.bcd !== null && Number.isFinite(params.bcd) ? params.bcd : dIn + rimWidth;
  const rBcd = bcd / 2;
  const t = params.thickness;

  const suggestedHoles = suggestCircularHoleCount(bcd);
  const holeCount =
    params.holeCount !== null && Number.isFinite(params.holeCount)
      ? Math.max(0, Math.round(params.holeCount))
      : suggestedHoles;

  const segments = params.segments;
  const defaultTab = rimWidth / 3;
  const rawTabW =
    params.legoTabWidth !== null && Number.isFinite(params.legoTabWidth)
      ? params.legoTabWidth
      : defaultTab;
  const rawTabD =
    params.legoTabDepth !== null && Number.isFinite(params.legoTabDepth)
      ? params.legoTabDepth
      : defaultTab;
  const clearance = Math.max(0, params.legoClearance);

  const messages: ValidationMessage[] = [];

  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${t} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  // Kiểm tra BCD nằm trong vành
  const holeMaxDia =
    params.holeSpec.shape === 'oval'
      ? Math.max(params.holeSpec.ovalWidth, params.holeSpec.ovalLength)
      : params.holeSpec.diameter;
  const holeHalfMax = holeMaxDia / 2;

  if (bcd <= dIn + holeMaxDia || bcd >= dOut - holeMaxDia) {
    messages.push({
      severity: 'error',
      code: 'BCD_OUT_OF_RIM',
      message: `Vòng chia lỗ BCD = Ø${formatCleanNumber(bcd)} quá sát biên vành (Ø${formatCleanNumber(dIn)} – Ø${formatCleanNumber(dOut)}).`,
    });
  }

  // Giới hạn an toàn mộng Lego tránh cắt thủng biên vành
  const maxSafeTabW = Math.max(4, rimWidth - 2 * clearance - 6);
  const tabW = Math.max(3, Math.min(rawTabW, maxSafeTabW));
  const rOuterSocket = (rIn + rOut) / 2 + (tabW + 2 * clearance) / 2;
  const maxSafeTabD = Math.max(
    4,
    Math.sqrt(Math.max(1, (rOut - 2) * (rOut - 2) - rOuterSocket * rOuterSocket)) - clearance,
  );
  const tabD = Math.max(3, Math.min(rawTabD, maxSafeTabD));

  if (rawTabW > maxSafeTabW + 0.1 || rawTabD > maxSafeTabD + 0.1) {
    messages.push({
      severity: 'warning',
      code: 'LEGO_CLAMPED',
      message: `Kích thước mộng Lego đã tự động giới hạn an toàn (${formatCleanNumber(tabW, 1)} × ${formatCleanNumber(tabD, 1)} mm) để không cắt thủng biên vành.`,
    });
  }

  // Tạo góc các lỗ bulong đều nhau quanh vòng tròn
  const holeAngles: number[] = [];
  const holeStepDeg = holeCount > 0 ? 360 / holeCount : 0;
  for (let k = 0; k < holeCount; k++) {
    holeAngles.push((k * TWO_PI) / holeCount);
  }

  const placedHoles: PlacedHole2D[] = holeAngles.map((phi) => ({
    cx: cleanCoord(rBcd * Math.cos(phi)),
    cy: cleanCoord(rBcd * Math.sin(phi)),
    spec: params.holeSpec,
    rotationRad: getCircularHoleRotation(params.holeSpec, phi),
    role: 'circular',
  }));

  let seamAnglesRad: number[] = [];
  let assembledContours: Polyline2D[] = [];
  let cncParts: FlatPart2D[] = [];
  let minClearanceMm = Infinity;
  let allSegmentsIdentical = true;

  if (segments === 1) {
    const outerCircle = createCircleHolePolyline(0, 0, dOut, 'outer');
    const innerCircle = createCircleHolePolyline(0, 0, dIn, 'inner-contour');
    assembledContours = [outerCircle, innerCircle];

    const cncHoles = placedHoles.map((h) =>
      createHolePolylineFromSpec(h.cx, h.cy, h.spec, h.rotationRad, 'hole-body'),
    );

    const dims: Dimension2D[] = [
      {
        kind: 'diameter',
        p1: { x: -rOut, y: 0 },
        p2: { x: rOut, y: 0 },
        label: `Ø${formatCleanNumber(dOut)}`,
      },
      {
        kind: 'diameter',
        p1: { x: 0, y: -rIn },
        p2: { x: 0, y: rIn },
        label: `Ø${formatCleanNumber(dIn)}`,
      },
    ];

    cncParts = [
      {
        id: 'ring-full',
        label: 'Vành V tròn nguyên mảnh',
        quantity: 1,
        width: dOut,
        height: dOut,
        contours: [outerCircle, innerCircle],
        holes: cncHoles,
        dimensions: dims,
      },
    ];
  } else {
    // Chia 2 / 3 / 4 mảnh khớp nối Lego — tối ưu góc mối nối né lỗ bulong
    const opt = optimizeLegoSeamStartAngle({
      segments,
      holeAngles,
      rBcd,
      holeHalfMax,
      rIn,
      rOut,
      socketW: tabW + 2 * clearance,
      socketD: tabD + clearance,
    });
    minClearanceMm = opt.minClearanceMm;
    const delta = TWO_PI / segments;

    for (let m = 0; m < segments; m++) {
      seamAnglesRad.push(normalizeAngle(opt.seamStartRad + m * delta));
    }

    allSegmentsIdentical = holeCount === 0 || holeCount % segments === 0;
    if (!allSegmentsIdentical) {
      const lower = Math.floor(holeCount / segments) * segments;
      const upper = Math.ceil(holeCount / segments) * segments;
      const suggestStr = lower >= segments ? `${lower} hoặc ${upper}` : `${upper}`;
      messages.push({
        severity: 'info',
        code: 'HOLES_NOT_DIVISIBLE',
        message: `Số lỗ (${holeCount}) không chia hết cho ${segments} mảnh — gợi ý dùng ${suggestStr} lỗ để toàn bộ ${segments} mảnh giống hệt nhau (nhân bản ×${segments} tối ưu cắt CNC).`,
      });
    }

    if (holeCount > 0 && minClearanceMm < 3) {
      messages.push({
        severity: minClearanceMm <= 0 ? 'error' : 'warning',
        code: 'LEGO_NEAR_HOLE',
        message:
          minClearanceMm <= 0
            ? `CẢNH BÁO VA CHẠM: Khớp nối Lego đang cắt sát/đè vào lỗ bulong (khoảng hở ${formatCleanNumber(minClearanceMm, 1)} mm). Hãy giảm số lỗ hoặc giảm sâu mộng.`
            : `Khớp nối Lego khá sát lỗ bulong gần nhất (cách mép lỗ ${formatCleanNumber(minClearanceMm, 1)} mm).`,
      });
    }

    // Dựng biên từng mảnh ở vị trí lắp ghép + vị trí trải CNC (xoay cung cân đối hướng lên +Y)
    for (let m = 0; m < segments; m++) {
      const startRad = opt.seamStartRad + m * delta;
      const endRad = startRad + delta;

      const assembledPoly = createLegoArcSegmentPolyline({
        rIn,
        rOut,
        startRad,
        endRad,
        tabW,
        tabD,
        clearance,
      });
      assembledContours.push(assembledPoly);

      // Xoay mảnh về vị trí chuẩn CNC (đối xứng hướng lên +Y)
      const cncStart = Math.PI / 2 - delta / 2;
      const cncEnd = Math.PI / 2 + delta / 2;
      const rotShift = cncStart - startRad;

      const cncPoly = createLegoArcSegmentPolyline({
        rIn,
        rOut,
        startRad: cncStart,
        endRad: cncEnd,
        tabW,
        tabD,
        clearance,
      });

      // Chọn các lỗ thuộc mảnh m (góc tương đối từ startRad nằm trong [0, delta))
      const segHoles: Polyline2D[] = [];
      for (const phi of holeAngles) {
        const rel = normalizeAngle(phi - startRad);
        if (rel > 1e-6 && rel < delta - 1e-6) {
          const cncPhi = startRad + rel + rotShift;
          const hx = cleanCoord(rBcd * Math.cos(cncPhi));
          const hy = cleanCoord(rBcd * Math.sin(cncPhi));
          const rot = getCircularHoleRotation(params.holeSpec, cncPhi);
          segHoles.push(createHolePolylineFromSpec(hx, hy, params.holeSpec, rot, 'hole-body'));
        }
      }

      const bbox = computePolylinesBBox([cncPoly]);
      const partW = bbox.maxX - bbox.minX;
      const partH = bbox.maxY - bbox.minY;

      const segDims: Dimension2D[] =
        m === 0
          ? [
              {
                kind: 'linear',
                p1: { x: bbox.minX, y: bbox.maxY },
                p2: { x: bbox.maxX, y: bbox.maxY },
                angle: 0,
                offset: 18,
                label: formatCleanNumber(partW, 1),
              },
              {
                kind: 'linear',
                p1: { x: bbox.maxX, y: bbox.minY },
                p2: { x: bbox.maxX, y: bbox.maxY },
                angle: 90,
                offset: 18,
                label: formatCleanNumber(partH, 1),
              },
            ]
          : [];

      cncParts.push({
        id: `ring-seg-${m + 1}`,
        label: allSegmentsIdentical
          ? `Mảnh vành Lego #${m + 1}/${segments} (giống nhau ×${segments})`
          : `Mảnh vành Lego #${m + 1}/${segments} (${segHoles.length} lỗ)`,
        quantity: 1,
        width: partW,
        height: partH,
        contours: [cncPoly],
        holes: segHoles,
        dimensions: segDims,
      });
    }
  }

  const punchDrawing: CircularPunchDrawing = {
    kind: 'circular',
    dIn,
    dOut,
    bcd,
    rimWidth,
    segments,
    seamAnglesRad,
    assembledContours,
    holes: placedHoles,
    holeCount,
    holeStepDeg,
    tabWidth: tabW,
    tabDepth: tabD,
    clearance,
    allSegmentsIdentical,
  };

  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => [
    { label: 'LSX:', value: lsx || '—', bold: true },
    { label: 'Mục Số:', value: meta.itemNo || '1', bold: true },
    { label: 'KT Vành:', value: `Ø${formatCleanNumber(dIn)} / Ø${formatCleanNumber(dOut)}`, bold: true },
    { label: 'Số lượng:', value: `${meta.quantity}`, bold: true },
    {
      label: 'Vật liệu:',
      value: `Vành V tròn dày ${formatCleanNumber(t)}mm`,
      bold: true,
    },
    { label: 'Bề rộng vành:', value: `W = ${formatCleanNumber(rimWidth)} mm` },
    { label: 'Vòng chia BCD:', value: `Ø${formatCleanNumber(bcd)} mm`, bold: true },
    {
      label: 'Lỗ bulong:',
      value: `${holeCount} lỗ ${formatHoleSpecShort(params.holeSpec)} (góc ${formatCleanNumber(holeStepDeg, 1)}°)`,
    },
    {
      label: 'Chia mảnh:',
      value:
        segments === 1
          ? 'Nguyên vành (1 mảnh)'
          : `${segments} mảnh khớp Lego${allSegmentsIdentical ? ` (×${segments} giống nhau)` : ''}`,
    },
    ...(segments > 1
      ? [
          {
            label: 'Mộng Lego:',
            value: `${formatCleanNumber(tabW, 1)}×${formatCleanNumber(tabD, 1)} mm · Khe ${formatCleanNumber(clearance, 2)} mm`,
          },
        ]
      : []),
  ];

  const arcPitch = holeCount > 0 ? (Math.PI * bcd) / holeCount : 0;

  return {
    flangeType: 'vanh-v-tron',
    summary: {
      title: `Vành V tròn Ø${formatCleanNumber(dIn)}/Ø${formatCleanNumber(dOut)} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `D_in Ø${formatCleanNumber(dIn)} · D_out Ø${formatCleanNumber(dOut)} · BCD Ø${formatCleanNumber(bcd)} mm`,
      blankSizeText:
        segments === 1
          ? `Nguyên vành 1 mảnh · Bước cung ${formatCleanNumber(arcPitch, 1)} mm`
          : `Chia ${segments} mảnh Lego (${formatCleanNumber(tabW, 1)}×${formatCleanNumber(tabD, 1)}, khe ${formatCleanNumber(clearance, 2)} mm)`,
      totalBoltHoles: holeCount,
      totalRivetHoles: 0,
      ductLipMm: 0,
      metrics: {
        dIn,
        dOut,
        rimWidth,
        bcd,
        holeCount,
        suggestedHoles,
        arcPitchMm: Number(arcPitch.toFixed(2)),
        segments,
        tabWidth: Number(tabW.toFixed(3)),
        tabDepth: Number(tabD.toFixed(3)),
        clearance,
        allSegmentsIdentical,
        minHoleClearanceMm: Number.isFinite(minClearanceMm)
          ? Number(minClearanceMm.toFixed(2))
          : 999,
      },
    },
    messages,
    cncParts,
    punchDrawing,
    infoLines,
  };
}
