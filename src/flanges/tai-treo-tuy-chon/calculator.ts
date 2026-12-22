import {
  cleanCoord,
  createCircleHolePolyline,
  createHolePolylineFromSpec,
} from '../../core/geometry2d';
import {
  DEFAULT_ACCESSORY_OVAL_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
  validateOvalSpec,
} from '../../core/holeDistribution';
import type {
  AccessoryPunchDrawing,
  ComputeContext,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  InfoBlockLine,
  Polyline2D,
  TaiTreoBaseShape,
  TaiTreoTuyChonParams,
  ValidationMessage,
  Vertex2D,
} from '../../core/types';

export const BULGE_90_CCW_CUSTOM = 0.414213562373095; // tan(pi / 8)

export function createDefaultTaiTreoTuyChonParams(
  baseShape: TaiTreoBaseShape = 'v',
): TaiTreoTuyChonParams {
  return {
    baseShape,
    L1: 45,
    L2: baseShape === 'u' ? 40 : 45,
    L3: 45,
    W: 40,
    thickness: 2,
    kcDinh: null,
    holesEnabled: true,
    holeSpec: { ...DEFAULT_ACCESSORY_OVAL_HOLE },
    tailRivets: {
      diameter: 6,
      count: 2,
      symmetricWidth: true,
      edgeLeft: 10,
      edgeRight: 10,
      lengthAnchor: 'from-end',
      lengthOffset: 22.5,
    },
  };
}

/**
 * Tính hình học phôi phẳng Tai Treo tùy chọn:
 * - Kế thừa chuẩn Dáng V (`TAITREOV`, 14 đỉnh, 1 đường chấn) hoặc Dáng U (`TAITREOU`, 20 đỉnh, 2 đường chấn)
 * - Giữ nguyên bo R5, vát 5×5 mm, Khấu Chấn 1.0 × 2.0 mm, lỗ treo chính trên L1
 * - Bổ sung hàng lỗ đinh tán tròn (>= 2 lỗ) trên cánh ôm thân ống (L2 với Dáng V, L3 với Dáng U)
 * - Tuyệt đối không khắc Số Mục laser MARK (noLaserMark = true)
 */
export function computeTaiTreoTuyChon(
  params: TaiTreoTuyChonParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const baseShape: TaiTreoBaseShape = params.baseShape === 'u' ? 'u' : 'v';
  const L1 = Math.max(10, params.L1);
  const L2 = Math.max(baseShape === 'u' ? 2 : 10, params.L2);
  const L3 = Math.max(10, params.L3);
  const W = Math.max(12, params.W);
  const t = params.thickness;

  const tailLen = baseShape === 'u' ? L3 : L2;
  const totalH = cleanCoord(baseShape === 'u' ? L1 + L2 + L3 : L1 + L2);
  const bendYs = baseShape === 'u' ? [L3, cleanCoord(L3 + L2)] : [L2];
  const topBendY = bendYs[bendYs.length - 1];

  const cfgTai = baseShape === 'u' ? ctx?.settings?.geometry.taiU : ctx?.settings?.geometry.taiV;

  let R = cfgTai?.filletR ?? 5;
  if (R > W / 2.5) R = W / 4;
  if (R > L1 - 1.5) R = Math.max(0.5, L1 / 3);
  R = cleanCoord(R);

  let ch = cfgTai?.chamferC ?? 5;
  if (ch > W / 2.5) ch = W / 4;
  if (ch > tailLen - 1.5) ch = Math.max(0.5, tailLen / 3);
  ch = cleanCoord(ch);

  const kcDinh =
    params.kcDinh !== null && Number.isFinite(params.kcDinh) ? params.kcDinh : cleanCoord(L1 / 2);
  const holeCenterY = cleanCoord(totalH - kcDinh);
  const holesEnabled = params.holesEnabled !== false;

  const messages: ValidationMessage[] = [];
  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${t} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  // Validate lỗ treo chính trên L1
  const mainOvalW = Math.min(params.holeSpec.ovalWidth, params.holeSpec.ovalLength);
  const mainOvalL = Math.max(params.holeSpec.ovalWidth, params.holeSpec.ovalLength);
  const mainHoleW = params.holeSpec.shape === 'oval' ? mainOvalL : params.holeSpec.diameter;
  const mainHoleH = params.holeSpec.shape === 'oval' ? mainOvalW : params.holeSpec.diameter;

  if (holesEnabled) {
    const ovalWarn = validateOvalSpec(params.holeSpec, 'TAI_CUSTOM', 'Lỗ tai treo tùy chọn');
    if (ovalWarn) messages.push(ovalWarn);
    if (mainHoleW >= W - 4) {
      messages.push({
        severity: 'error',
        code: 'HOLE_TOO_WIDE',
        message: `Chiều dài lỗ treo (${formatCleanNumber(mainHoleW)} mm) quá sát bề rộng tai W = ${formatCleanNumber(W)} mm.`,
      });
    }
    if (kcDinh - mainHoleH / 2 < 2 || holeCenterY - mainHoleH / 2 < topBendY + 1) {
      messages.push({
        severity: 'warning',
        code: 'HOLE_NEAR_EDGE_OR_BEND',
        message: `Tâm lỗ treo cách đỉnh ${formatCleanNumber(kcDinh)} mm khá sát mép đỉnh hoặc đường chấn.`,
      });
    }
  }

  // Tính & kiểm tra nhóm lỗ đinh tán trên cánh ôm thân ống (y ∈ [0, tailLen])
  const tr = params.tailRivets;
  const rawCount = Math.round(tr.count);
  if (rawCount < 2) {
    messages.push({
      severity: 'error',
      code: 'RIVET_COUNT_MIN',
      message: `Số lượng lỗ đinh tán trên cánh ôm tối thiểu phải là 2 lỗ (đang nhập ${rawCount}).`,
    });
  }
  const N = Math.max(2, rawCount);
  const dia = Math.max(2, tr.diameter);
  const rad = dia / 2;
  const edgeLeft = Math.max(0, tr.edgeLeft);
  const edgeRight = tr.symmetricWidth ? edgeLeft : Math.max(0, tr.edgeRight);

  const xFirst = cleanCoord(edgeLeft);
  const xLast = cleanCoord(W - edgeRight);
  const yRivet =
    tr.lengthAnchor === 'from-bend'
      ? cleanCoord(tailLen - tr.lengthOffset)
      : cleanCoord(tr.lengthOffset);

  if (edgeLeft - rad <= 0.5 || edgeRight - rad <= 0.5) {
    messages.push({
      severity: 'error',
      code: 'RIVET_HIT_SIDE_EDGE',
      message: `Khoảng cách mép lỗ cánh ôm (trái ${formatCleanNumber(edgeLeft)} / phải ${formatCleanNumber(edgeRight)} mm) làm lỗ Ø${formatCleanNumber(dia)} chạm hoặc vượt mép bên W.`,
    });
  } else if (edgeLeft - rad < 2 || edgeRight - rad < 2) {
    messages.push({
      severity: 'warning',
      code: 'RIVET_NEAR_SIDE_EDGE',
      message: `Lỗ đinh tán ngoài cùng cách mép bên < 2 mm (nên chừa thêm khoảng trống theo chiều rộng W).`,
    });
  }

  if (xLast <= xFirst) {
    messages.push({
      severity: 'error',
      code: 'RIVET_OVERLAP_OR_REVERSED',
      message: `Tổng khoảng cách 2 mép (${formatCleanNumber(edgeLeft)} + ${formatCleanNumber(edgeRight)} mm) vượt quá bề rộng tai W = ${formatCleanNumber(W)} mm.`,
    });
  } else {
    const pitch = (xLast - xFirst) / (N - 1);
    if (pitch <= dia + 1) {
      messages.push({
        severity: 'error',
        code: 'RIVET_OVERLAP_OR_REVERSED',
        message: `Khoảng cách tâm giữa ${N} lỗ (${formatCleanNumber(pitch, 1)} mm) quá nhỏ, lỗ Ø${formatCleanNumber(dia)} sẽ đè hoặc chạm nhau.`,
      });
    } else if (pitch < dia + 3) {
      messages.push({
        severity: 'warning',
        code: 'RIVET_NEAR_NEIGHBOR',
        message: `Khoảng hở thịt tôn giữa các lỗ cánh ôm chỉ còn ${formatCleanNumber(pitch - dia, 1)} mm.`,
      });
    }
  }

  const distToBend = tailLen - yRivet;
  if (yRivet - rad <= 0.5) {
    messages.push({
      severity: 'error',
      code: 'RIVET_HIT_END_OR_BEND',
      message: `Hàng lỗ cánh ôm cách mép đầu cánh chỉ ${formatCleanNumber(yRivet)} mm — lỗ Ø${formatCleanNumber(dia)} chạm hoặc tràn ra ngoài mép.`,
    });
  } else if (distToBend - rad <= 1.0) {
    messages.push({
      severity: 'error',
      code: 'RIVET_HIT_END_OR_BEND',
      message: `Hàng lỗ cánh ôm cách đường chấn chỉ ${formatCleanNumber(distToBend)} mm — lỗ Ø${formatCleanNumber(dia)} chạm hoặc đè lên đường chấn.`,
    });
  } else if (yRivet - rad < 2 || distToBend - rad < 3) {
    messages.push({
      severity: 'warning',
      code: 'RIVET_NEAR_END_OR_BEND',
      message: `Hàng lỗ cánh ôm khá sát mép đầu hoặc đường chấn (độ hở mép lỗ < 2–3 mm).`,
    });
  }

  // Kiểm tra vát góc 45° ch × ch ở 2 góc đầu cánh (y = 0)
  const distLeftChamfer = (xFirst + yRivet - ch) / Math.SQRT2;
  const distRightChamfer = (W - xLast + yRivet - ch) / Math.SQRT2;
  if (distLeftChamfer <= rad + 0.5 || distRightChamfer <= rad + 0.5) {
    messages.push({
      severity: 'error',
      code: 'RIVET_HIT_CHAMFER',
      message: `Lỗ đinh tán ngoài cùng chạm vào góc vát ${formatCleanNumber(ch)}×${formatCleanNumber(ch)} mm ở đầu cánh ôm.`,
    });
  }

  const tailRivetHoles: Array<{ cx: number; cy: number; diameter: number }> = [];
  if (xLast > xFirst) {
    for (let i = 0; i < N; i++) {
      const cx = cleanCoord(xFirst + (i * (xLast - xFirst)) / (N - 1));
      tailRivetHoles.push({ cx, cy: yRivet, diameter: dia });
    }
  } else {
    for (let i = 0; i < N; i++) {
      const cx = cleanCoord(W * ((i + 1) / (N + 1)));
      tailRivetHoles.push({ cx, cy: yRivet, diameter: dia });
    }
  }

  // Tạo contour CCW chuẩn Lisp TAITREOV (14 đỉnh) hoặc TAITREOU (20 đỉnh) — clamp Khấu Chấn chống giao cắt khi L2 nhỏ
  const rawNotchHalfW = Math.max(0.1, (ctx?.settings?.geometry.bendNotchWidth ?? 1.0) / 2);
  const maxSafeNotchHalfW =
    baseShape === 'u'
      ? Math.max(0.1, Math.min(L1 - R - 0.1, L3 - ch - 0.1, L2 / 2 - 0.1))
      : Math.max(0.1, Math.min(L1 - R - 0.1, L2 - ch - 0.1));
  const notchHalfW = cleanCoord(Math.min(rawNotchHalfW, maxSafeNotchHalfW));
  const notchDepth = Math.min(ctx?.settings?.geometry.bendNotchDepth ?? 2.0, W / 4);

  const vertices: Vertex2D[] =
    baseShape === 'v'
      ? [
          { x: ch, y: 0 },
          { x: cleanCoord(W - ch), y: 0 },
          { x: W, y: ch },
          { x: W, y: cleanCoord(bendYs[0] - notchHalfW) },
          { x: cleanCoord(W - notchDepth), y: bendYs[0] },
          { x: W, y: cleanCoord(bendYs[0] + notchHalfW) },
          { x: W, y: cleanCoord(totalH - R), bulge: BULGE_90_CCW_CUSTOM },
          { x: cleanCoord(W - R), y: totalH },
          { x: R, y: totalH, bulge: BULGE_90_CCW_CUSTOM },
          { x: 0, y: cleanCoord(totalH - R) },
          { x: 0, y: cleanCoord(bendYs[0] + notchHalfW) },
          { x: cleanCoord(notchDepth), y: bendYs[0] },
          { x: 0, y: cleanCoord(bendYs[0] - notchHalfW) },
          { x: 0, y: ch },
        ]
      : [
          { x: ch, y: 0 },
          { x: cleanCoord(W - ch), y: 0 },
          { x: W, y: ch },
          { x: W, y: cleanCoord(bendYs[0] - notchHalfW) },
          { x: cleanCoord(W - notchDepth), y: bendYs[0] },
          { x: W, y: cleanCoord(bendYs[0] + notchHalfW) },
          { x: W, y: cleanCoord(bendYs[1] - notchHalfW) },
          { x: cleanCoord(W - notchDepth), y: bendYs[1] },
          { x: W, y: cleanCoord(bendYs[1] + notchHalfW) },
          { x: W, y: cleanCoord(totalH - R), bulge: BULGE_90_CCW_CUSTOM },
          { x: cleanCoord(W - R), y: totalH },
          { x: R, y: totalH, bulge: BULGE_90_CCW_CUSTOM },
          { x: 0, y: cleanCoord(totalH - R) },
          { x: 0, y: cleanCoord(bendYs[1] + notchHalfW) },
          { x: cleanCoord(notchDepth), y: bendYs[1] },
          { x: 0, y: cleanCoord(bendYs[1] - notchHalfW) },
          { x: 0, y: cleanCoord(bendYs[0] + notchHalfW) },
          { x: cleanCoord(notchDepth), y: bendYs[0] },
          { x: 0, y: cleanCoord(bendYs[0] - notchHalfW) },
          { x: 0, y: ch },
        ];

  const contour: Polyline2D = {
    vertices,
    closed: true,
    kind: 'outer',
  };

  const holes: Polyline2D[] = [];
  if (holesEnabled) {
    holes.push(
      createHolePolylineFromSpec(cleanCoord(W / 2), holeCenterY, params.holeSpec, 0, 'hole-body'),
    );
  }
  for (const rv of tailRivetHoles) {
    holes.push(createCircleHolePolyline(rv.cx, rv.cy, rv.diameter, 'hole-rivet'));
  }

  // Dùng tọa độ lỗ đinh tán thực tế cho DIM (tránh DIM đảo chiều khi edgeLeft + edgeRight >= W)
  const actualFirstX = tailRivetHoles[0]?.cx ?? xFirst;
  const actualLastX = tailRivetHoles[tailRivetHoles.length - 1]?.cx ?? xLast;
  const actualEdgeLeft = cleanCoord(actualFirstX);
  const actualEdgeRight = cleanCoord(W - actualLastX);

  const dims: Dimension2D[] = [
    {
      kind: 'linear',
      p1: { x: 0, y: totalH },
      p2: { x: W, y: totalH },
      angle: 0,
      offset: 12,
    },
    ...(baseShape === 'v'
      ? [
          {
            kind: 'linear' as const,
            p1: { x: W, y: 0 },
            p2: { x: W, y: L2 },
            angle: 90,
            offset: 10,
          },
          {
            kind: 'linear' as const,
            p1: { x: W, y: L2 },
            p2: { x: W, y: totalH },
            angle: 90,
            offset: 10,
          },
        ]
      : [
          {
            kind: 'linear' as const,
            p1: { x: W, y: 0 },
            p2: { x: W, y: bendYs[0] },
            angle: 90,
            offset: 10,
          },
          {
            kind: 'linear' as const,
            p1: { x: W, y: bendYs[0] },
            p2: { x: W, y: bendYs[1] },
            angle: 90,
            offset: 10,
          },
          {
            kind: 'linear' as const,
            p1: { x: W, y: bendYs[1] },
            p2: { x: W, y: totalH },
            angle: 90,
            offset: 10,
          },
        ]),
    {
      kind: 'linear',
      p1: { x: W, y: 0 },
      p2: { x: W, y: totalH },
      angle: 90,
      offset: 24,
    },
    {
      kind: 'linear',
      p1: { x: 0, y: 0 },
      p2: { x: actualFirstX, y: 0 },
      angle: 0,
      offset: -10,
    },
    {
      kind: 'linear',
      p1: { x: actualLastX, y: 0 },
      p2: { x: W, y: 0 },
      angle: 0,
      offset: -10,
    },
  ];

  const pdfLabel =
    ctx?.markTagOverride && ctx.markTagOverride.trim().length > 0
      ? ctx.markTagOverride.trim()
      : ctx?.itemNo && ctx.itemNo.trim().length > 0
        ? ctx.itemNo.trim()
        : String(ctx?.autoIndex ?? 1);

  let safePdfLabelY: number;
  if (baseShape === 'u') {
    safePdfLabelY = cleanCoord(L3 + L2 / 2);
  } else {
    const spaceBelow = Math.max(0, yRivet - rad);
    const spaceAbove = Math.max(0, tailLen - (yRivet + rad));
    safePdfLabelY =
      spaceBelow >= spaceAbove
        ? cleanCoord(spaceBelow / 2)
        : cleanCoord(yRivet + rad + spaceAbove / 2);
  }

  const bendGuides =
    baseShape === 'v'
      ? [{ x1: 0, y1: bendYs[0], x2: W, y2: bendYs[0], label: 'Chấn 90°' }]
      : [
          { x1: 0, y1: bendYs[0], x2: W, y2: bendYs[0], label: 'Chấn 1' },
          { x1: 0, y1: bendYs[1], x2: W, y2: bendYs[1], label: 'Chấn 2' },
        ];

  const segments =
    baseShape === 'v'
      ? [
          { label: 'L2', length: L2 },
          { label: 'L1', length: L1 },
        ]
      : [
          { label: 'L3', length: L3 },
          { label: 'L2', length: L2 },
          { label: 'L1', length: L1 },
        ];

  const shapeLabel = baseShape === 'u' ? 'Dáng U' : 'Dáng V';
  const part: FlatPart2D = {
    id: 'tai-treo-tuy-chon',
    label: `Tai Treo tùy chọn ${shapeLabel} (${formatCleanNumber(W)}×${formatCleanNumber(totalH)})`,
    quantity: 1,
    width: W,
    height: totalH,
    contours: [contour],
    holes,
    marks: [],
    noLaserMark: true, // Tuyệt đối không khắc Số Mục lên Tai Treo
    pdfLabel,
    pdfLabelPos: { x: cleanCoord(W / 2), y: safePdfLabelY },
    nestingKind: 'accessory-rect',
    bendGuides,
    dimensions: dims,
  };

  const punchDrawing: AccessoryPunchDrawing = {
    kind: 'accessory',
    accessoryType: 'tai-treo-tuy-chon',
    width: W,
    totalLength: totalH,
    segments,
    bendYs,
    contour,
    holesEnabled,
    holes: holesEnabled ? [holes[0]] : [],
    holeCenterY,
    kcDinh,
    filletR: R,
    chamferC: ch,
    baseShape,
    tailLength: tailLen,
    tailRivetHoles,
    tailRivetY: yRivet,
    tailRivetEdgeLeft: actualEdgeLeft,
    tailRivetEdgeRight: actualEdgeRight,
  };

  const widthEdgeSummary = tr.symmetricWidth
    ? `mép ${formatCleanNumber(edgeLeft, 1)} mm`
    : `trái ${formatCleanNumber(edgeLeft, 1)} / phải ${formatCleanNumber(edgeRight, 1)} mm`;
  const anchorSummary =
    tr.lengthAnchor === 'from-bend'
      ? `cách chấn ${formatCleanNumber(tr.lengthOffset, 1)} mm`
      : `cách đầu ${formatCleanNumber(yRivet, 1)} mm`;

  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => {
    const lines: InfoBlockLine[] = [];
    const effectiveLsx = (meta.lsx ?? lsx).trim();
    if (effectiveLsx.length > 0) {
      lines.push({ label: 'LSX:', value: effectiveLsx, bold: true, tier: 'hero' });
    }
    if (meta.itemNo.trim().length > 0) {
      lines.push({ label: 'Mục Số:', value: meta.itemNo.trim(), bold: true, tier: 'primary' });
    }
    lines.push(
      {
        label: 'Sản phẩm:',
        value: `Tai Treo tùy chọn (${shapeLabel}) dày ${formatCleanNumber(t)}mm`,
        bold: true,
        tier: 'primary',
      },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      {
        label: 'Phôi phẳng:',
        value: `${formatCleanNumber(W)} × ${formatCleanNumber(totalH)} mm`,
        bold: true,
        tier: 'primary',
      },
      {
        label: 'Các đoạn:',
        value:
          baseShape === 'v'
            ? `L1=${formatCleanNumber(L1)} · L2=${formatCleanNumber(L2)} mm`
            : `L1=${formatCleanNumber(L1)} · L2=${formatCleanNumber(L2)} · L3=${formatCleanNumber(L3)} mm`,
        tier: 'normal',
      },
      holesEnabled
        ? {
            label: 'Lỗ treo:',
            value: `${formatHoleSpecShort(params.holeSpec)} (đỉnh ${formatCleanNumber(kcDinh)} mm)`,
            tier: 'normal',
          }
        : { label: 'Lỗ treo:', value: 'Không đột lỗ treo', tier: 'normal' },
      {
        label: 'Lỗ cánh ôm:',
        value: `${N} × Ø${formatCleanNumber(dia)} (${widthEdgeSummary} · ${anchorSummary})`,
        bold: true,
        tier: 'normal',
      },
    );
    return lines;
  };

  return {
    flangeType: 'tai-treo-tuy-chon',
    summary: {
      title: `Tai Treo tùy chọn (${shapeLabel}) ${formatCleanNumber(W)}×${formatCleanNumber(totalH)} dày ${formatCleanNumber(t)}mm`,
      primaryDims:
        baseShape === 'v'
          ? `Rộng ${formatCleanNumber(W)} · L1=${formatCleanNumber(L1)} · Cánh ôm L2=${formatCleanNumber(L2)} · ${N}×Ø${formatCleanNumber(dia)}`
          : `Rộng ${formatCleanNumber(W)} · L1=${formatCleanNumber(L1)} · L2=${formatCleanNumber(L2)} · Cánh ôm L3=${formatCleanNumber(L3)} · ${N}×Ø${formatCleanNumber(dia)}`,
      blankSizeText: `Phôi ${formatCleanNumber(W)} × ${formatCleanNumber(totalH)} mm (${N} lỗ Ø${formatCleanNumber(dia)})`,
      totalBoltHoles: holesEnabled ? 1 : 0,
      totalRivetHoles: tailRivetHoles.length,
      ductLipMm: 0,
      metrics: {
        baseShape,
        L1,
        L2,
        L3,
        W,
        tailLength: tailLen,
        totalLength: totalH,
        kcDinh,
        filletR: R,
        chamferC: ch,
        rivetCount: tailRivetHoles.length,
        rivetDiameter: dia,
        rivetY: yRivet,
        vertexCount: vertices.length,
      },
    },
    messages,
    cncParts: [part],
    punchDrawing,
    infoLines,
  };
}
