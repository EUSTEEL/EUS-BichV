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
  getEffectiveCornerHoleSpec,
} from './holeDistribution';
import {
  computeRectAssemblyDimensions,
  DUCT_TYPE_LABELS,
  getSimulatedDuctLipMm,
  isV80x30Spec,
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

/**
 * Dựng 4 thanh phôi 2D CNC & bản vẽ đột 2D dùng chung cho họ bích chữ nhật (Bích V vuông & Bích U vuông)
 * theo đúng 3 nhóm hình học xưởng:
 *  1) 'inward': Quay Trong (phủ bì chữ nhật L_CAD x (A+B), lọt lòng cánh ôm W_CAD - 2*t, ngàm vuông B - t).
 *  2) 'outward-wrap': Bích V Ống thường Quay Ngoài -> phủ bì vát 45° nửa cánh ôm (A/2 × A/2), lọt lòng chữ nhật W_in.
 *  3) 'outward-insert': V EI Quay Ngoài, V80×30, và Bích U -> cánh ôm nhét trong lòng ống (L_in = L-3),
 *     phủ bì cánh ôm khấu vuông mỗi đầu B (dài L_in), lọt lòng cánh ôm thụt mỗi đầu t (dài W_in - 2*t);
 *     riêng Bích U: gờ G thanh phủ bì chạy suốt 100% L_CAD, thanh lọt lòng dài W_in (Hở 4 góc) hoặc W_CAD - 2*t (Kín 4 góc).
 */
export function computeRectangularFlange(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  params: BichVParams | BichUParams,
): ComputedFlangeResult {
  const isU = flangeType === 'bich-u-vuong';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, wingA: A, wingB: B, thickness: t, ductType, orientation, swapOuterBars } = params;
  const isV80x30 = !isU && isV80x30Spec(A, B);

  const dims = computeRectAssemblyDimensions({
    flangeType,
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

  const mode = dims.geometryMode;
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

  const outerDist = swapOuterBars ? distW : distL;
  const innerDist = swapOuterBars ? distL : distW;

  const P = dims.outerBarSpan;
  const P_in = P - 2 * B;
  const Q = dims.innerBarFullSpan;
  const Q_in = dims.innerBarBoltSpan;
  const blankH = lipG + B + A;

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = blankH;

  // Tọa độ Y của tim lỗ trên phôi phẳng:
  // - Quay Ngoài (outward-wrap / outward-insert): mép ngoài cánh B là yB0 -> y_bolt = yB0 + d_lo
  // - Quay Trong (inward): mép ngoài bích là đường chấn yB1 -> y_bolt = yB1 - d_lo
  const yBolt = mode === 'inward' ? yB1 - dims.holeEdgeOffset : yB0 + dims.holeEdgeOffset;
  const yRivet = yB1 + A / 2;

  const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
  const bodySpec = params.holes.bodyHole;

  // =========================================================================
  // 1. DỰNG BIÊN PHÔI 2 THANH PHỦ BÌ (x ∈ [0, P])
  // =========================================================================
  const outerVerts: Vertex2D[] = [];

  // Biên đáy (y = 0):
  // - V: cạnh ngoài cánh lỗ (0..P)
  // - U (outward-insert): gờ G chạy thẳng suốt 100% L_CAD (0..P), KHÔNG khấu bỏ 2 đầu!
  // - U (inward): gờ G nằm phía lọt lòng P_in (x ∈ [B, P-B])
  const notchGOnInwardU = isU && lipG > 0 && mode === 'inward';
  if (notchGOnInwardU) {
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

  // Biên trên cánh ôm A (y ∈ [yB1, yA1]):
  if (mode === 'outward-wrap') {
    // V Ống thường Quay Ngoài: CHỈ vát 45° nửa bề rộng cánh ôm (ch = min(A/2, B)) ở 2 góc ngoài cánh ôm
    const ch = dims.outwardWrapChamfer;
    outerVerts.push(
      { x: cleanCoord(P), y: cleanCoord(yA1 - ch) },
      { x: cleanCoord(P - ch), y: cleanCoord(yA1) },
      { x: cleanCoord(ch), y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yA1 - ch) },
    );
  } else if (mode === 'outward-insert') {
    // V EI Quay Ngoài, V80×30, Bích U: KHÔNG vát 45°; cánh ôm A khấu vuông bỏ 2 đầu mỗi đầu đúng bằng B (dài P_in = L_in)
    outerVerts.push(
      { x: cleanCoord(P), y: cleanCoord(yB1) },
      { x: cleanCoord(P - B), y: cleanCoord(yB1) },
      { x: cleanCoord(P - B), y: cleanCoord(yA1) },
      { x: cleanCoord(B), y: cleanCoord(yA1) },
      { x: cleanCoord(B), y: cleanCoord(yB1) },
      { x: 0, y: cleanCoord(yB1) },
    );
  } else {
    // Quay Trong: chữ nhật kín suốt P
    outerVerts.push({ x: cleanCoord(P), y: cleanCoord(yA1) }, { x: 0, y: cleanCoord(yA1) });
  }

  const outerContour: Polyline2D = {
    vertices: outerVerts,
    closed: true,
    kind: 'outer',
  };

  // Lỗ đột trên thanh phủ bì (chỉ thêm khi holes.enabled = true)
  const outerHoles: Polyline2D[] = [];
  const cornerRotOuter = holeRotationRad(cornerSpec, 'horizontal');
  const bodyRotOuter = holeRotationRad(bodySpec, 'horizontal');

  if (params.holes.enabled) {
    for (const cx of outerDist.cornerPositions) {
      outerHoles.push(
        createHolePolylineFromSpec(cx, yBolt, cornerSpec, cornerRotOuter, 'hole-corner'),
      );
    }
    for (const cx of outerDist.bodyPositions) {
      outerHoles.push(
        createHolePolylineFromSpec(cx, yBolt, bodySpec, bodyRotOuter, 'hole-body'),
      );
    }
  }

  // Lỗ đinh tán cánh ôm A trên thanh phủ bì
  let outerRivetPositions: number[] = [];
  let outerRivetStep = 0;
  if (params.rivet.mode === 'rivet') {
    const safeStart = mode === 'inward' ? Math.max(t, B * 0.5) : B;
    const safeEnd = mode === 'inward' ? P - Math.max(t, B * 0.5) : P - B;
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
          {
            shape: 'round',
            diameter: params.rivet.diameter,
            ovalWidth: params.rivet.diameter,
            ovalLength: params.rivet.diameter,
          },
          0,
          'hole-rivet',
        ),
      );
    }
  }

  const outerBendGuides: FlatPart2D['bendGuides'] = [
    {
      x1: mode === 'outward-insert' ? B : 0,
      y1: yB1,
      x2: mode === 'outward-insert' ? P - B : P,
      y2: yB1,
      label: 'Chấn B-A',
    },
  ];
  if (isU && lipG > 0) {
    const gx1 = notchGOnInwardU ? Math.min(B, P / 2) : 0;
    const gx2 = notchGOnInwardU ? Math.max(P - B, P / 2) : P;
    outerBendGuides.push({ x1: gx1, y1: yB0, x2: gx2, y2: yB0, label: 'Chấn G-B' });
  }

  // Dim cho thanh phủ bì #1 (nằm trên cùng cụm 4 thanh -> Dim ngang đẩy lên trên thoáng rõ!)
  const outerDims: Dimension2D[] = [
    {
      kind: 'linear',
      p1: { x: 0, y: yA1 },
      p2: { x: P, y: yA1 },
      angle: 0,
      offset: 26,
      label: formatCleanNumber(P),
    },
    {
      kind: 'linear',
      p1: { x: P, y: 0 },
      p2: { x: P, y: yA1 },
      angle: 90,
      offset: 24,
      label: formatCleanNumber(blankH),
    },
  ];
  if (mode === 'outward-insert' && P_in > 0) {
    outerDims.push({
      kind: 'linear',
      p1: { x: B, y: yA1 },
      p2: { x: P - B, y: yA1 },
      angle: 0,
      offset: 11,
      label: formatCleanNumber(P_in),
    });
  }

  // =========================================================================
  // 2. DỰNG BIÊN PHÔI 2 THANH LỌT LÒNG
  // =========================================================================
  let innerContour: Polyline2D;
  let innerBarWidth: number;
  let innerHoleXShift: number; // x_local = x_full - innerHoleXShift
  let innerRivetSafeStart: number;
  let innerRivetSafeEnd: number;
  const innerBendGuides: FlatPart2D['bendGuides'] = [];
  const innerDims: Dimension2D[] = [];

  if (mode === 'inward') {
    // V / U Quay Trong: cánh ôm dài Q - 2*t, cánh lỗ dài Q_in, ngàm vuông mỗi đầu rộng B - t
    const Q_A = Q - 2 * t;
    const notch = Math.max(0, B - t);
    innerBarWidth = Q_A;
    innerHoleXShift = t;
    innerRivetSafeStart = notch;
    innerRivetSafeEnd = Q_A - notch;

    const verts: Vertex2D[] = [];
    if (isU && lipG > 0 && closedCorners && Q_in > 2 * t) {
      verts.push(
        { x: cleanCoord(notch + t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: cleanCoord(lipG) },
        { x: cleanCoord(Q_A - notch), y: cleanCoord(lipG) },
      );
    } else {
      verts.push({ x: cleanCoord(notch), y: 0 }, { x: cleanCoord(Q_A - notch), y: 0 });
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
    innerBendGuides.push({ x1: notch, y1: yB1, x2: Q_A - notch, y2: yB1 });
    if (isU && lipG > 0) {
      innerBendGuides.push({ x1: notch, y1: yB0, x2: Q_A - notch, y2: yB0 });
    }

    innerDims.push(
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
        p1: { x: 0, y: 0 },
        p2: { x: Q_A, y: 0 },
        angle: 0,
        offset: -28,
        label: formatCleanNumber(Q_A),
      },
      {
        kind: 'linear',
        p1: { x: Q_A, y: 0 },
        p2: { x: Q_A, y: yA1 },
        angle: 90,
        offset: 24,
        label: formatCleanNumber(blankH),
      },
    );
  } else if (mode === 'outward-insert') {
    // Nhóm nhét trong lòng ống (V EI Quay Ngoài, V80×30, Bích U):
    // - Cánh lỗ B dài Q_in (= W_in)
    // - Cánh ôm A ngắn đi 2*t (thụt mỗi đầu t, dài Q_in - 2*t) để chui lọt mặt trong cánh ôm phủ bì
    // - Riêng Bích U:
    //   + Hở 4 góc (mặc định): gờ G dài Q_in (= W_in)
    //   + Kín 4 góc: gờ G kéo dài 2 đầu thành Q - 2*t (tai mỗi đầu B - t, rãnh thoát t tại y = G - t)
    const wingATrim = Math.min(t, Math.max(0, Q_in / 4));

    if (isU && lipG > t && closedCorners) {
      const ear = Math.max(0, B - t);
      const totalG = Q_in + 2 * ear; // = Q - 2*t
      const earH = Math.max(1, lipG - t);
      innerBarWidth = totalG;
      innerHoleXShift = t;
      innerRivetSafeStart = ear + wingATrim;
      innerRivetSafeEnd = ear + Q_in - wingATrim;

      innerContour = {
        closed: true,
        kind: 'outer',
        vertices: [
          { x: 0, y: 0 },
          { x: cleanCoord(totalG), y: 0 },
          { x: cleanCoord(totalG), y: cleanCoord(earH) },
          { x: cleanCoord(ear + Q_in), y: cleanCoord(earH) },
          { x: cleanCoord(ear + Q_in), y: cleanCoord(yB1) },
          { x: cleanCoord(ear + Q_in - wingATrim), y: cleanCoord(yB1) },
          { x: cleanCoord(ear + Q_in - wingATrim), y: cleanCoord(yA1) },
          { x: cleanCoord(ear + wingATrim), y: cleanCoord(yA1) },
          { x: cleanCoord(ear + wingATrim), y: cleanCoord(yB1) },
          { x: cleanCoord(ear), y: cleanCoord(yB1) },
          { x: cleanCoord(ear), y: cleanCoord(earH) },
          { x: 0, y: cleanCoord(earH) },
        ],
      };

      innerBendGuides.push(
        { x1: ear + wingATrim, y1: yB1, x2: ear + Q_in - wingATrim, y2: yB1 },
        { x1: ear, y1: yB0, x2: ear + Q_in, y2: yB0 },
      );

      innerDims.push(
        {
          kind: 'linear',
          p1: { x: 0, y: 0 },
          p2: { x: totalG, y: 0 },
          angle: 0,
          offset: -24,
          label: formatCleanNumber(totalG),
        },
        {
          kind: 'linear',
          p1: { x: ear + wingATrim, y: 0 },
          p2: { x: ear + Q_in - wingATrim, y: 0 },
          angle: 0,
          offset: -11,
          label: formatCleanNumber(Q_in - 2 * wingATrim),
        },
        {
          kind: 'linear',
          p1: { x: totalG, y: 0 },
          p2: { x: totalG, y: yA1 },
          angle: 90,
          offset: 24,
          label: formatCleanNumber(blankH),
        },
      );
    } else {
      // V EI / V80×30 / Bích U Hở 4 góc: cánh lỗ (và gờ G) dài Q_in, cánh ôm A thụt vào t mỗi đầu (dài Q_in - 2*t)
      innerBarWidth = Q_in;
      innerHoleXShift = B;
      innerRivetSafeStart = wingATrim;
      innerRivetSafeEnd = Q_in - wingATrim;

      innerContour = {
        closed: true,
        kind: 'outer',
        vertices: [
          { x: 0, y: 0 },
          { x: cleanCoord(Q_in), y: 0 },
          { x: cleanCoord(Q_in), y: cleanCoord(yB1) },
          { x: cleanCoord(Q_in - wingATrim), y: cleanCoord(yB1) },
          { x: cleanCoord(Q_in - wingATrim), y: cleanCoord(yA1) },
          { x: cleanCoord(wingATrim), y: cleanCoord(yA1) },
          { x: cleanCoord(wingATrim), y: cleanCoord(yB1) },
          { x: 0, y: cleanCoord(yB1) },
        ],
      };

      innerBendGuides.push({ x1: wingATrim, y1: yB1, x2: Q_in - wingATrim, y2: yB1 });
      if (isU && lipG > 0) {
        innerBendGuides.push({ x1: 0, y1: yB0, x2: Q_in, y2: yB0 });
      }

      innerDims.push(
        {
          kind: 'linear',
          p1: { x: 0, y: 0 },
          p2: { x: Q_in, y: 0 },
          angle: 0,
          offset: -24,
          label: formatCleanNumber(Q_in),
        },
        {
          kind: 'linear',
          p1: { x: wingATrim, y: 0 },
          p2: { x: Q_in - wingATrim, y: 0 },
          angle: 0,
          offset: -11,
          label: formatCleanNumber(Q_in - 2 * wingATrim),
        },
        {
          kind: 'linear',
          p1: { x: Q_in, y: 0 },
          p2: { x: Q_in, y: yA1 },
          angle: 90,
          offset: 24,
          label: formatCleanNumber(blankH),
        },
      );
    }
  } else {
    // outward-wrap (Bích V Ống thường Quay Ngoài): thanh lọt lòng chữ nhật phẳng Q_in × (A+B)
    innerBarWidth = Q_in;
    innerHoleXShift = B;
    innerRivetSafeStart = 0;
    innerRivetSafeEnd = Q_in;

    innerContour = createRectPolyline(0, 0, Q_in, blankH, 'outer');
    innerBendGuides.push({ x1: 0, y1: yB1, x2: Q_in, y2: yB1 });
    innerDims.push(
      {
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: Q_in, y: 0 },
        angle: 0,
        offset: -24,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: Q_in, y: 0 },
        p2: { x: Q_in, y: yA1 },
        angle: 90,
        offset: 24,
        label: formatCleanNumber(blankH),
      },
    );
  }

  // Lỗ đột trên thanh lọt lòng
  const innerHoles: Polyline2D[] = [];
  const bodyRotInner = holeRotationRad(bodySpec, 'horizontal');
  if (params.holes.enabled) {
    for (const xFull of innerDist.bodyPositions) {
      const cx = xFull - innerHoleXShift;
      innerHoles.push(
        createHolePolylineFromSpec(cx, yBolt, bodySpec, bodyRotInner, 'hole-body'),
      );
    }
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
          {
            shape: 'round',
            diameter: params.rivet.diameter,
            ovalWidth: params.rivet.diameter,
            ovalLength: params.rivet.diameter,
          },
          0,
          'hole-rivet',
        ),
      );
    }
  }

  // Đặt Dim trên thanh phủ bì #1 (ở trên cùng khi xếp dọc) và thanh lọt lòng #2 (ở dưới cùng khi xếp dọc)
  // để Dim nằm hoàn toàn ra biên ngoài cụm 4 thanh, không bao giờ đè lên thanh kế tiếp!
  const cncParts: FlatPart2D[] = [
    {
      id: 'outer-1',
      label: 'Phủ bì #1',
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
      label: 'Phủ bì #2',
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
      label: 'Lọt lòng #1',
      quantity: 1,
      width: innerBarWidth,
      height: blankH,
      contours: [innerContour],
      holes: innerHoles,
      bendGuides: innerBendGuides,
      dimensions: [],
    },
    {
      id: 'inner-2',
      label: 'Lọt lòng #2',
      quantity: 1,
      width: innerBarWidth,
      height: blankH,
      contours: [innerContour],
      holes: innerHoles,
      bendGuides: innerBendGuides,
      dimensions: innerDims,
    },
  ];

  // =========================================================================
  // 3. DỰNG BẢN VẼ ĐỘT 2D / PDF
  // =========================================================================
  const placedHoles: PlacedHole2D[] = [];
  const dLo = dims.holeEdgeOffset;

  if (params.holes.enabled) {
    if (!params.holes.skipCornerHoles) {
      const cRot = holeRotationRad(cornerSpec, 'horizontal');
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
          spec: cornerSpec,
          rotationRad: cRot,
          role: 'corner',
        });
      }
    }

    const hBodyRot = holeRotationRad(bodySpec, 'horizontal');
    for (const bx of distL.bodyPositions) {
      placedHoles.push({ cx: bx, cy: dLo, spec: bodySpec, rotationRad: hBodyRot, role: 'body' });
      placedHoles.push({
        cx: bx,
        cy: dims.W_CAD - dLo,
        spec: bodySpec,
        rotationRad: hBodyRot,
        role: 'body',
      });
    }

    const vBodyRot = holeRotationRad(bodySpec, 'vertical');
    for (const by of distW.bodyPositions) {
      placedHoles.push({ cx: dLo, cy: by, spec: bodySpec, rotationRad: vBodyRot, role: 'body' });
      placedHoles.push({
        cx: dims.L_CAD - dLo,
        cy: by,
        spec: bodySpec,
        rotationRad: vBodyRot,
        role: 'body',
      });
    }
  }

  const totalBoltHoles = placedHoles.length;
  const totalRivetHoles = 2 * outerRivetPositions.length + 2 * innerRivetPositions.length;

  const rivetSummary =
    params.rivet.mode === 'rivet'
      ? `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)} (${totalRivetHoles} lỗ, bước ${formatCleanNumber(Math.max(outerRivetStep, innerRivetStep), 1)} mm)`
      : undefined;

  const punchDrawing: RectPunchDrawing = {
    kind: 'rect',
    outerW: dims.L_CAD,
    outerH: dims.W_CAD,
    innerW: dims.L_in,
    innerH: dims.W_in,
    wingB: B,
    holeEdgeOffset: dLo,
    holesEnabled: params.holes.enabled,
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
  const specCode = isU
    ? `U${A}×${B}×${lipG}`
    : isV80x30
      ? 'V80×30'
      : `V${A}×${B}`;

  // Khối thông tin gọn gàng cho bản vẽ PDF (ẩn LSX / Mục Số nếu để trống, làm to LSX, bỏ chữ thừa)
  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => {
    const lines: InfoBlockLine[] = [];
    if (lsx.trim().length > 0) {
      lines.push({ label: 'LSX:', value: lsx.trim(), bold: true, tier: 'hero' });
    }
    if (meta.itemNo.trim().length > 0) {
      lines.push({ label: 'Mục Số:', value: meta.itemNo.trim(), bold: true, tier: 'primary' });
    }
    lines.push(
      { label: 'KT:', value: `${formatCleanNumber(L)} × ${formatCleanNumber(W)}`, bold: true, tier: 'primary' },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      {
        label: isU ? 'Loại U:' : 'Loại V:',
        value: `${specCode} dày ${formatCleanNumber(t)}mm`,
        bold: true,
        tier: 'primary',
      },
    );

    // Chỉ hiện Hệ ống trên Bích V (khi không phải V80×30)
    if (!isU && !isV80x30) {
      lines.push({ label: 'Hệ ống:', value: DUCT_TYPE_LABELS[ductType], bold: true, tier: 'primary' });
    }

    lines.push({ label: 'Chiều:', value: ORIENTATION_LABELS[orientation], bold: true, tier: 'primary' });

    // Bích U: chỉ ghi "Kín 4 góc" khi bật tùy chọn kín; mặc định hở 4 góc bỏ hẳn dòng này
    if (isU && closedCorners) {
      lines.push({ label: 'Góc U:', value: 'Kín 4 góc', tier: 'normal' });
    }

    // Lỗ đột: gọn 1 dòng mặc định; chỉ tách 2 dòng khi bật độc lập
    if (!params.holes.enabled) {
      lines.push({ label: 'Lỗ:', value: 'Không đột lỗ', bold: true, tier: 'normal' });
    } else if (!params.holes.independentCornerHoles) {
      const skipTag = params.holes.skipCornerHoles ? ', bỏ 4 góc' : '';
      lines.push({
        label: 'Lỗ:',
        value: `${formatHoleSpecShort(bodySpec)} (${totalBoltHoles} lỗ${skipTag})`,
        tier: 'normal',
      });
    } else {
      lines.push({
        label: 'Lỗ góc:',
        value: params.holes.skipCornerHoles
          ? 'Bỏ 4 lỗ góc'
          : `${formatHoleSpecShort(cornerSpec)} (tim ${formatCleanNumber(dLo)}mm)`,
        tier: 'normal',
      });
      lines.push({
        label: 'Lỗ thân:',
        value: `${formatHoleSpecShort(bodySpec)} (${totalBoltHoles} lỗ)`,
        tier: 'normal',
      });
    }

    // Liên kết: chỉ ghi gọn Hàn hoặc Tán đinh
    lines.push({
      label: 'Liên kết:',
      value:
        params.rivet.mode === 'weld'
          ? 'Hàn'
          : `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)}`,
      tier: 'normal',
    });

    return lines;
  };

  return {
    flangeType,
    summary: {
      title: `${isU ? 'Bích U vuông' : 'Bích V vuông'} ${specCode} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `Phủ bì ${formatCleanNumber(dims.L_CAD)} × ${formatCleanNumber(dims.W_CAD)} · Lọt lòng ${formatCleanNumber(dims.L_in)} × ${formatCleanNumber(dims.W_in)} mm`,
      blankSizeText: `Phôi rộng ${formatCleanNumber(blankH)} mm`,
      totalBoltHoles,
      totalRivetHoles,
      ductLipMm,
      metrics: {
        geometryMode: mode,
        L_CAD: dims.L_CAD,
        W_CAD: dims.W_CAD,
        L_in: dims.L_in,
        W_in: dims.W_in,
        blankHeight: blankH,
        holeEdgeOffset: dLo,
        outerBarLength: P,
        outerBarWingALength: dims.outerBarWingASpan,
        innerBarWingALength: dims.innerBarWingASpan,
        innerBarBoltLength: Q_in,
        inwardNotchWidth: dims.inwardNotchWidth,
        outwardWrapChamfer: dims.outwardWrapChamfer,
        firstStepL: distL.firstStepFromCorner ?? 0,
        firstStepW: distW.firstStepFromCorner ?? 0,
        topStepCount: distL.steps.length,
        leftStepCount: distW.steps.length,
        edgeFromInnerL: distL.edgeFromInner ?? 0,
        edgeFromInnerW: distW.edgeFromInner ?? 0,
        lipG,
        closedCorners,
        holesEnabled: params.holes.enabled,
      },
    },
    messages,
    cncParts,
    punchDrawing,
    infoLines,
  };
}
