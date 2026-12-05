import {
  cleanCoord,
  createHolePolylineFromSpec,
  createRectPolyline,
} from './geometry2d';
import {
  computeEdgeHoleDistribution,
  computeRivetPositions,
  formatCleanNumber,
  formatHoleSpecShort,
} from './holeDistribution';
import {
  computeRectAssemblyDimensions,
  DUCT_TYPE_LABELS,
  getSimulatedDuctLipMm,
  ORIENTATION_LABELS,
} from './thicknessGeometry';
import type {
  BichUParams,
  BichVParams,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  RectPunchDrawing,
  ValidationMessage,
  Vertex2D,
} from './types';

function holeRotationRad(spec: HoleSpec, axis: 'horizontal' | 'vertical'): number {
  const along = (spec.ovalOrientation ?? 'along') === 'along';
  if (axis === 'horizontal') {
    return along ? 0 : Math.PI / 2;
  }
  return along ? Math.PI / 2 : 0;
}

/** Tạo danh sách các chiều dài/ngàm/vát và dựng 4 thanh CNC + bản vẽ đột 2D dùng chung cho Bích V & Bích U */
export function computeRectangularFlange(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  params: BichVParams | BichUParams,
): ComputedFlangeResult {
  const isU = flangeType === 'bich-u-vuong';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, wingA: A, wingB: B, thickness: t, ductType, orientation, swapOuterBars } = params;

  const dims = computeRectAssemblyDimensions({
    L,
    W,
    wingA: A,
    wingB: B,
    thickness: t,
    ductType,
    orientation,
    customOffset: params.customOffset,
    holeEdgeOffset: params.holeEdgeOffset,
    swapOuterBars,
  });

  const messages: ValidationMessage[] = [...dims.messages];
  if (isU && lipG < 4) {
    messages.push({
      severity: 'warning',
      code: 'U_LIP_SMALL',
      message: `Gờ bẻ ngoài G = ${lipG} mm quá nhỏ để chấn gờ Bích U (khuyến nghị ≥ 8 mm).`,
    });
  }

  // Phân bố lỗ trên cạnh L (ngang) và cạnh W (dọc)
  const distL = computeEdgeHoleDistribution({
    K_CAD: dims.L_CAD,
    wingB: B,
    holeEdgeOffset: dims.holeEdgeOffset,
    config: params.holes,
    axisLabel: 'L',
  });
  const distW = computeEdgeHoleDistribution({
    K_CAD: dims.W_CAD,
    wingB: B,
    holeEdgeOffset: dims.holeEdgeOffset,
    config: params.holes,
    axisLabel: 'W',
  });
  messages.push(...distL.warnings, ...distW.warnings);

  // Xác định phân bố tương ứng với thanh phủ bì (P) và thanh lọt lòng (Q)
  const outerDist = swapOuterBars ? distW : distL;
  const innerDist = swapOuterBars ? distL : distW;

  const P = dims.outerBarSpan;
  const Q = dims.innerBarFullSpan;
  const Q_in = dims.innerBarBoltSpan;
  const blankH = lipG + B + A; // KHÔNG trừ chấn!

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = blankH;

  // Tọa độ Y của tim lỗ bulong trên phôi phẳng:
  // - Quay Ngoài: mép ngoài của cánh B là yB0 -> y_bolt = yB0 + d_lo
  // - Quay Trong: mép ngoài của bích là đường chấn yB1 -> y_bolt = yB1 - d_lo
  const yBolt = orientation === 'outward' ? yB0 + dims.holeEdgeOffset : yB1 - dims.holeEdgeOffset;
  const yRivet = yB1 + A / 2;

  // =========================================================================
  // 1. DỰNG BIÊN PHÔI THANH PHỦ BÌ (x ∈ [0, P])
  // =========================================================================
  const outerVerts: Vertex2D[] = [];
  const hasNotchedLipOnOuter = isU && lipG > 0 && (!closedCorners || orientation === 'inward');

  if (hasNotchedLipOnOuter) {
    const gStart = Math.min(B, P / 2);
    const gEnd = Math.max(P - B, P / 2);
    outerVerts.push({ x: 0, y: cleanCoord(lipG) });
    if (gEnd > gStart + 0.5) {
      outerVerts.push(
        { x: cleanCoord(gStart), y: cleanCoord(lipG) },
        { x: cleanCoord(gStart), y: 0 },
        { x: cleanCoord(gEnd), y: 0 },
        { x: cleanCoord(gEnd), y: cleanCoord(lipG) },
      );
    }
    outerVerts.push({ x: cleanCoord(P), y: cleanCoord(lipG) });
  } else {
    outerVerts.push({ x: 0, y: 0 }, { x: cleanCoord(P), y: 0 });
  }

  if (orientation === 'outward') {
    // V / U Quay Ngoài: cánh ôm A vát chéo 45° phần thừa ở 2 đầu phía đối diện hàng lỗ
    const bevel = Math.min(A, B);
    outerVerts.push({ x: cleanCoord(P), y: cleanCoord(yB1) });
    outerVerts.push({ x: cleanCoord(P - bevel), y: cleanCoord(yB1 + bevel) });
    if (A > B + 1e-6) {
      outerVerts.push({ x: cleanCoord(P - B), y: cleanCoord(yA1) });
      outerVerts.push({ x: cleanCoord(B), y: cleanCoord(yA1) });
      outerVerts.push({ x: cleanCoord(B), y: cleanCoord(yB1 + B) });
    } else {
      outerVerts.push({ x: cleanCoord(bevel), y: cleanCoord(yA1) });
    }
    outerVerts.push({ x: 0, y: cleanCoord(yB1) });
  } else {
    // V / U Quay Trong: cánh ôm hình chữ nhật kín hết chiều dài P
    outerVerts.push({ x: cleanCoord(P), y: cleanCoord(yA1) });
    outerVerts.push({ x: 0, y: cleanCoord(yA1) });
  }

  const outerContour: Polyline2D = {
    vertices: outerVerts,
    closed: true,
    kind: 'outer',
  };

  // Lỗ trên thanh phủ bì (gồm 2 lỗ góc nếu không bỏ + tất cả lỗ thân)
  const outerHoles: Polyline2D[] = [];
  const cornerRotOuter = holeRotationRad(params.holes.cornerHole, 'horizontal');
  const bodyRotOuter = holeRotationRad(params.holes.bodyHole, 'horizontal');

  for (const cx of outerDist.cornerPositions) {
    outerHoles.push(
      createHolePolylineFromSpec(cx, yBolt, params.holes.cornerHole, cornerRotOuter, 'hole-corner'),
    );
  }
  for (const cx of outerDist.bodyPositions) {
    outerHoles.push(
      createHolePolylineFromSpec(cx, yBolt, params.holes.bodyHole, bodyRotOuter, 'hole-body'),
    );
  }

  // Lỗ đinh tán cánh ôm A trên thanh phủ bì
  let outerRivetPositions: number[] = [];
  let outerRivetStep = 0;
  if (params.rivet.mode === 'rivet') {
    const safeStart = orientation === 'outward' ? B : Math.max(t, B * 0.5);
    const safeEnd = orientation === 'outward' ? P - B : P - Math.max(t, B * 0.5);
    const r = computeRivetPositions({
      safeStart,
      safeEnd,
      maxStep: params.rivet.maxStep,
    });
    outerRivetPositions = r.positions;
    outerRivetStep = r.step;
    for (const rx of outerRivetPositions) {
      outerHoles.push(
        createHolePolylineFromSpec(
          rx,
          yRivet,
          { shape: 'round', diameter: params.rivet.diameter, ovalWidth: params.rivet.diameter, ovalLength: params.rivet.diameter },
          0,
          'hole-rivet',
        ),
      );
    }
  }

  const outerBendGuides: FlatPart2D['bendGuides'] = [
    { x1: 0, y1: yB1, x2: P, y2: yB1, label: 'Đường chấn B-A' },
  ];
  if (isU && lipG > 0) {
    const gx1 = hasNotchedLipOnOuter ? Math.min(B, P / 2) : 0;
    const gx2 = hasNotchedLipOnOuter ? Math.max(P - B, P / 2) : P;
    outerBendGuides.push({ x1: gx1, y1: yB0, x2: gx2, y2: yB0, label: 'Đường chấn G-B' });
  }

  const outerDims: Dimension2D[] = [
    {
      kind: 'linear',
      p1: { x: 0, y: yA1 },
      p2: { x: P, y: yA1 },
      angle: 0,
      offset: 18,
      label: formatCleanNumber(P),
    },
    {
      kind: 'linear',
      p1: { x: P, y: 0 },
      p2: { x: P, y: yA1 },
      angle: 90,
      offset: 18,
      label: formatCleanNumber(blankH),
    },
  ];
  if (orientation === 'outward') {
    const bevel = Math.min(A, B);
    outerDims.push({
      kind: 'linear',
      p1: { x: bevel, y: yA1 },
      p2: { x: P - bevel, y: yA1 },
      angle: 0,
      offset: 8,
      label: formatCleanNumber(P - 2 * bevel),
    });
  }

  // =========================================================================
  // 2. DỰNG BIÊN PHÔI THANH LỌT LÒNG
  // =========================================================================
  let innerContour: Polyline2D;
  let innerBarWidth: number;
  let innerHoleXShift: number; // x_local = x_full - innerHoleXShift
  let innerRivetSafeStart: number;
  let innerRivetSafeEnd: number;
  const innerBendGuides: FlatPart2D['bendGuides'] = [];
  const innerDims: Dimension2D[] = [];

  if (orientation === 'inward') {
    // V / U Quay Trong: cánh ôm dài Q - 2*t, cánh lỗ dài Q - 2*B, 2 ngàm vuông mỗi đầu rộng B - t
    const Q_A = Q - 2 * t;
    const notch = Math.max(0, B - t);
    innerBarWidth = Q_A;
    innerHoleXShift = t;
    innerRivetSafeStart = notch;
    innerRivetSafeEnd = Q_A - notch;

    const verts: Vertex2D[] = [];
    if (isU && lipG > 0 && closedCorners && Q_in > 2 * t) {
      // U Quay Trong kín 4 góc trong: gờ G thụt vào t mỗi đầu so với cánh lỗ
      verts.push(
        { x: cleanCoord(notch + t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: cleanCoord(lipG) },
        { x: cleanCoord(Q_A - notch), y: cleanCoord(lipG) },
      );
    } else {
      verts.push(
        { x: cleanCoord(notch), y: 0 },
        { x: cleanCoord(Q_A - notch), y: 0 },
      );
    }

    verts.push(
      { x: cleanCoord(Q_A - notch), y: cleanCoord(yB1) },
      { x: cleanCoord(Q_A), y: cleanCoord(yB1) },
      { x: cleanCoord(Q_A), y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yB1) },
      { x: cleanCoord(notch), y: cleanCoord(yB1) },
    );

    if (isU && lipG > 0 && closedCorners && Q_in > 2 * t) {
      verts.push(
        { x: cleanCoord(notch), y: cleanCoord(lipG) },
        { x: cleanCoord(notch + t), y: cleanCoord(lipG) },
      );
    }

    innerContour = { vertices: verts, closed: true, kind: 'outer' };
    innerBendGuides.push({ x1: notch, y1: yB1, x2: Q_A - notch, y2: yB1, label: 'Đường chấn B-A' });
    if (isU && lipG > 0) {
      innerBendGuides.push({ x1: notch, y1: yB0, x2: Q_A - notch, y2: yB0, label: 'Đường chấn G-B' });
    }

    innerDims.push(
      {
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: Q_A, y: yA1 },
        angle: 0,
        offset: 18,
        label: formatCleanNumber(Q_A),
      },
      {
        kind: 'linear',
        p1: { x: notch, y: 0 },
        p2: { x: Q_A - notch, y: 0 },
        angle: 0,
        offset: -14,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: Q_A, y: 0 },
        p2: { x: Q_A, y: yA1 },
        angle: 90,
        offset: 18,
        label: formatCleanNumber(blankH),
      },
    );
  } else if (isU && lipG > t && closedCorners) {
    // Bích U Quay Ngoài + Kín 4 góc ngoài: gờ G kéo dài thêm B - t mỗi đầu (rãnh thoát dày t tại y = G - t)
    const ear = Math.max(0, B - t);
    const totalG = Q_in + 2 * ear; // = Q - 2*t
    const earH = Math.max(1, lipG - t);
    innerBarWidth = totalG;
    innerHoleXShift = t;
    innerRivetSafeStart = ear;
    innerRivetSafeEnd = ear + Q_in;

    innerContour = {
      closed: true,
      kind: 'outer',
      vertices: [
        { x: 0, y: 0 },
        { x: cleanCoord(totalG), y: 0 },
        { x: cleanCoord(totalG), y: cleanCoord(earH) },
        { x: cleanCoord(ear + Q_in), y: cleanCoord(earH) },
        { x: cleanCoord(ear + Q_in), y: cleanCoord(yA1) },
        { x: cleanCoord(ear), y: cleanCoord(yA1) },
        { x: cleanCoord(ear), y: cleanCoord(earH) },
        { x: 0, y: cleanCoord(earH) },
      ],
    };

    innerBendGuides.push(
      { x1: ear, y1: yB1, x2: ear + Q_in, y2: yB1, label: 'Đường chấn B-A' },
      { x1: ear, y1: yB0, x2: ear + Q_in, y2: yB0, label: 'Đường chấn G-B' },
    );

    innerDims.push(
      {
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: totalG, y: 0 },
        angle: 0,
        offset: -14,
        label: formatCleanNumber(totalG),
      },
      {
        kind: 'linear',
        p1: { x: ear, y: yA1 },
        p2: { x: ear + Q_in, y: yA1 },
        angle: 0,
        offset: 18,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: totalG, y: 0 },
        p2: { x: totalG, y: yA1 },
        angle: 90,
        offset: 18,
        label: formatCleanNumber(blankH),
      },
    );
  } else {
    // Bích V Quay Ngoài HOẶC Bích U Quay Ngoài Hở 4 góc ngoài: thanh lọt lòng hình chữ nhật Q_in x blankH
    innerBarWidth = Q_in;
    innerHoleXShift = B;
    innerRivetSafeStart = 0;
    innerRivetSafeEnd = Q_in;

    innerContour = createRectPolyline(0, 0, Q_in, blankH, 'outer');
    innerBendGuides.push({ x1: 0, y1: yB1, x2: Q_in, y2: yB1, label: 'Đường chấn B-A' });
    if (isU && lipG > 0) {
      innerBendGuides.push({ x1: 0, y1: yB0, x2: Q_in, y2: yB0, label: 'Đường chấn G-B' });
    }
    innerDims.push(
      {
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: Q_in, y: yA1 },
        angle: 0,
        offset: 18,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: Q_in, y: 0 },
        p2: { x: Q_in, y: yA1 },
        angle: 90,
        offset: 18,
        label: formatCleanNumber(blankH),
      },
    );
  }

  // Lỗ trên thanh lọt lòng (chỉ các lỗ thân, đã quy đổi về tọa độ cục bộ thanh)
  const innerHoles: Polyline2D[] = [];
  const bodyRotInner = holeRotationRad(params.holes.bodyHole, 'horizontal');
  for (const xFull of innerDist.bodyPositions) {
    const cx = xFull - innerHoleXShift;
    innerHoles.push(
      createHolePolylineFromSpec(cx, yBolt, params.holes.bodyHole, bodyRotInner, 'hole-body'),
    );
  }

  let innerRivetPositions: number[] = [];
  let innerRivetStep = 0;
  if (params.rivet.mode === 'rivet') {
    const r = computeRivetPositions({
      safeStart: innerRivetSafeStart,
      safeEnd: innerRivetSafeEnd,
      maxStep: params.rivet.maxStep,
    });
    innerRivetPositions = r.positions;
    innerRivetStep = r.step;
    for (const rx of innerRivetPositions) {
      innerHoles.push(
        createHolePolylineFromSpec(
          rx,
          yRivet,
          { shape: 'round', diameter: params.rivet.diameter, ovalWidth: params.rivet.diameter, ovalLength: params.rivet.diameter },
          0,
          'hole-rivet',
        ),
      );
    }
  }

  const outerLabelBase = swapOuterBars ? 'Thanh phủ bì (cạnh W)' : 'Thanh phủ bì (cạnh L)';
  const innerLabelBase = swapOuterBars ? 'Thanh lọt lòng (cạnh L)' : 'Thanh lọt lòng (cạnh W)';

  const cncParts: FlatPart2D[] = [
    {
      id: 'outer-1',
      label: `${outerLabelBase} #1`,
      quantity: 1,
      width: P,
      height: blankH,
      contours: [outerContour],
      holes: outerHoles,
      bendGuides: outerBendGuides,
      dimensions: outerDims,
    },
    {
      id: 'outer-2',
      label: `${outerLabelBase} #2`,
      quantity: 1,
      width: P,
      height: blankH,
      contours: [outerContour],
      holes: outerHoles,
      bendGuides: outerBendGuides,
      dimensions: [],
    },
    {
      id: 'inner-1',
      label: `${innerLabelBase} #1`,
      quantity: 1,
      width: innerBarWidth,
      height: blankH,
      contours: [innerContour],
      holes: innerHoles,
      bendGuides: innerBendGuides,
      dimensions: innerDims,
    },
    {
      id: 'inner-2',
      label: `${innerLabelBase} #2`,
      quantity: 1,
      width: innerBarWidth,
      height: blankH,
      contours: [innerContour],
      holes: innerHoles,
      bendGuides: innerBendGuides,
      dimensions: [],
    },
  ];

  // =========================================================================
  // 3. DỰNG BẢN VẼ ĐỘT 2D / PDF (khung bích nhìn chính diện, trục X=0..L_CAD, Y=0..W_CAD hướng xuống hoặc lên)
  // Ở đây dùng hệ tọa độ khung (0,0) = góc trên-trái, X sang phải (0..L_CAD), Y xuống dưới (0..W_CAD)
  // =========================================================================
  const placedHoles: PlacedHole2D[] = [];
  const dLo = dims.holeEdgeOffset;

  // 4 lỗ góc (nếu không bỏ)
  if (!params.holes.skipCornerHoles) {
    const cRot = holeRotationRad(params.holes.cornerHole, 'horizontal');
    const corners: Array<[number, number]> = [
      [dLo, dLo],
      [dims.L_CAD - dLo, dLo],
      [dLo, dims.W_CAD - dLo],
      [dims.L_CAD - dLo, dims.W_CAD - dLo],
    ];
    for (const [cx, cy] of corners) {
      placedHoles.push({
        cx,
        cy,
        spec: params.holes.cornerHole,
        rotationRad: cRot,
        role: 'corner',
      });
    }
  }

  // Lỗ thân cạnh trên & cạnh dưới (theo distL.bodyPositions)
  const hBodyRot = holeRotationRad(params.holes.bodyHole, 'horizontal');
  for (const bx of distL.bodyPositions) {
    placedHoles.push({ cx: bx, cy: dLo, spec: params.holes.bodyHole, rotationRad: hBodyRot, role: 'body' });
    placedHoles.push({
      cx: bx,
      cy: dims.W_CAD - dLo,
      spec: params.holes.bodyHole,
      rotationRad: hBodyRot,
      role: 'body',
    });
  }

  // Lỗ thân cạnh trái & cạnh phải (theo distW.bodyPositions)
  const vBodyRot = holeRotationRad(params.holes.bodyHole, 'vertical');
  for (const by of distW.bodyPositions) {
    placedHoles.push({ cx: dLo, cy: by, spec: params.holes.bodyHole, rotationRad: vBodyRot, role: 'body' });
    placedHoles.push({
      cx: dims.L_CAD - dLo,
      cy: by,
      spec: params.holes.bodyHole,
      rotationRad: vBodyRot,
      role: 'body',
    });
  }

  const totalBoltHoles = placedHoles.length;
  const totalRivetHoles = 2 * outerRivetPositions.length + 2 * innerRivetPositions.length;

  const rivetSummary =
    params.rivet.mode === 'rivet'
      ? `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)} (${totalRivetHoles} lỗ, bước ${formatCleanNumber(Math.max(outerRivetStep, innerRivetStep), 1)} mm ≤ ${params.rivet.maxStep})`
      : undefined;

  const punchDrawing: RectPunchDrawing = {
    kind: 'rect',
    outerW: dims.L_CAD,
    outerH: dims.W_CAD,
    innerW: dims.L_in,
    innerH: dims.W_in,
    wingB: B,
    holeEdgeOffset: dLo,
    holes: placedHoles,
    topHoleXs: distL.allPositions,
    leftHoleYs: distW.allPositions,
    topSteps: distL.steps,
    leftSteps: distW.steps,
    isUFlange: isU,
    lipG,
    closedCorners,
    rivetSummary,
  };

  const ductLipMm = getSimulatedDuctLipMm(flangeType, ductType, orientation, A, B);
  const specCode = isU ? `U${A}×${B}×${lipG}` : `V${A}×${B}`;

  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => {
    const lines: InfoBlockLine[] = [
      { label: 'LSX:', value: lsx || '—', bold: true },
      { label: 'Mục Số:', value: meta.itemNo || '1', bold: true },
      { label: 'KT:', value: `${formatCleanNumber(L)} × ${formatCleanNumber(W)}`, bold: true },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true },
      {
        label: isU ? 'Loại U:' : 'Loại V:',
        value: `${specCode} dày ${formatCleanNumber(t)}mm`,
        bold: true,
      },
      { label: 'Hệ ống:', value: DUCT_TYPE_LABELS[ductType], bold: true },
      { label: 'Chiều:', value: ORIENTATION_LABELS[orientation], bold: true },
    ];

    if (isU) {
      lines.push({
        label: 'Góc U:',
        value: closedCorners ? 'Kín 4 góc ngoài' : 'Hở 4 góc ngoài',
      });
    }

    lines.push({
      label: 'Lỗ góc:',
      value: params.holes.skipCornerHoles
        ? 'Bỏ 4 lỗ góc'
        : `${formatHoleSpecShort(params.holes.cornerHole)} (tim ${formatCleanNumber(dLo)}mm)`,
    });
    lines.push({
      label: 'Lỗ thân:',
      value: `${formatHoleSpecShort(params.holes.bodyHole)} (${totalBoltHoles} lỗ)`,
    });
    lines.push({
      label: 'Chia lỗ:',
      value:
        params.holes.mode === 'standard'
          ? 'Tiêu chuẩn (<150mm)'
          : `Custom bước ${formatCleanNumber(params.holes.customStep)} (${params.holes.edgeMin}–${params.holes.edgeMax})`,
    });
    lines.push({
      label: 'Liên kết:',
      value:
        params.rivet.mode === 'weld'
          ? 'Hàn cánh ôm'
          : `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)} (${totalRivetHoles} lỗ)`,
    });
    return lines;
  };

  return {
    flangeType,
    summary: {
      title: `${isU ? 'Bích U vuông' : 'Bích V vuông'} ${specCode} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `Phủ bì ${formatCleanNumber(dims.L_CAD)} × ${formatCleanNumber(dims.W_CAD)} · Lọt lòng ${formatCleanNumber(dims.L_in)} × ${formatCleanNumber(dims.W_in)} mm`,
      blankSizeText: `Phôi rộng ${formatCleanNumber(blankH)} mm (không trừ chấn)`,
      totalBoltHoles,
      totalRivetHoles,
      ductLipMm,
      metrics: {
        L_CAD: dims.L_CAD,
        W_CAD: dims.W_CAD,
        L_in: dims.L_in,
        W_in: dims.W_in,
        blankHeight: blankH,
        holeEdgeOffset: dLo,
        outerBarLength: P,
        innerBarWingALength: dims.innerBarWingASpan,
        innerBarBoltLength: Q_in,
        inwardNotchWidth: dims.inwardNotchWidth,
        firstStepL: distL.firstStepFromCorner ?? 0,
        firstStepW: distW.firstStepFromCorner ?? 0,
        topStepCount: distL.steps.length,
        leftStepCount: distW.steps.length,
        edgeFromInnerL: distL.edgeFromInner ?? 0,
        edgeFromInnerW: distW.edgeFromInner ?? 0,
        lipG,
        closedCorners,
      },
    },
    messages,
    cncParts,
    punchDrawing,
    infoLines,
  };
}
