import {
  applyVBendNotches,
  cleanCoord,
  createHolePolylineFromSpec,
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
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DUCT_TYPE_LABELS,
  getSimulatedDuctLipMm,
  isV80x30Spec,
  ORIENTATION_LABELS,
  resolveModuleSegmentLengths,
} from './thicknessGeometry';
import {
  buildTxtMarkPolylines,
  computeSafeMarkXOnWingA,
  getAutoMarkHeight,
  measureTxtMarkWidth,
} from './txtFontVector';
import type {
  BendNotchConfig,
  BichUParams,
  BichVParams,
  ComputeContext,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  RectGeometryMode,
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

function holeHalfExtentAlongBar(spec: HoleSpec): number {
  if (spec.shape === 'round') return spec.diameter / 2;
  const along = (spec.ovalOrientation ?? 'along') === 'along';
  return along ? spec.ovalLength / 2 : spec.ovalWidth / 2;
}

/** Kiểm tra lỗ tại tọa độ `pos` có bị đường cắt chia module (`cutXs`) rơi trùng hoặc cách mép lỗ < 5 mm không */
function isNearModuleCut(pos: number, halfExtent: number, cutXs: number[], minClear = 5): boolean {
  for (const cut of cutXs) {
    if (Math.abs(pos - cut) - halfExtent < minClear - 1e-6) {
      return true;
    }
  }
  return false;
}

/** Dựng biên CCW cho 1 đoạn thanh phủ bì (có thể là nguyên thanh hoặc 1 mảnh sau khi chia module chiều L) */
function buildOuterBarSegmentContour(args: {
  segLen: number;
  hasLeftEnd: boolean;
  hasRightEnd: boolean;
  mode: RectGeometryMode;
  isU: boolean;
  lipG: number;
  wingB: number;
  wingA: number;
  outerInsertNotch: number;
  outwardWrapChamfer: number;
  bendNotch: BendNotchConfig;
}): {
  contour: Polyline2D;
  bendGuides: NonNullable<FlatPart2D['bendGuides']>;
  wingALeftX: number;
  wingARightX: number;
} {
  const {
    segLen,
    hasLeftEnd,
    hasRightEnd,
    mode,
    isU,
    lipG,
    wingB: B,
    wingA: A,
    outerInsertNotch,
    outwardWrapChamfer,
    bendNotch,
  } = args;

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = lipG + B + A;
  const verts: Vertex2D[] = [];

  // 1. Biên đáy (y = 0 hoặc gờ G bị khấu ở Bích U Quay Trong)
  const notchGInwardU = isU && lipG > 0 && mode === 'inward';
  if (notchGInwardU) {
    const gL = hasLeftEnd ? Math.min(B, segLen / 2) : 0;
    const gR = hasRightEnd ? Math.max(segLen - B, segLen / 2) : segLen;
    if (hasLeftEnd && gL > 0.5) {
      verts.push({ x: 0, y: cleanCoord(lipG) }, { x: cleanCoord(gL), y: cleanCoord(lipG) });
    }
    verts.push({ x: cleanCoord(gL), y: 0 }, { x: cleanCoord(gR), y: 0 });
    if (hasRightEnd && segLen - gR > 0.5) {
      verts.push({ x: cleanCoord(gR), y: cleanCoord(lipG) }, { x: cleanCoord(segLen), y: cleanCoord(lipG) });
    }
  } else {
    verts.push({ x: 0, y: 0 }, { x: cleanCoord(segLen), y: 0 });
  }

  // 2. Biên phải & biên trên cánh ôm A & biên trái
  let wingALeftX = 0;
  let wingARightX = segLen;

  if (mode === 'outward-wrap') {
    const chR = hasRightEnd ? Math.min(outwardWrapChamfer, segLen / 2) : 0;
    const chL = hasLeftEnd ? Math.min(outwardWrapChamfer, segLen / 2) : 0;
    wingALeftX = chL;
    wingARightX = segLen - chR;

    if (chR > 0.2) {
      verts.push(
        { x: cleanCoord(segLen), y: cleanCoord(yA1 - chR) },
        { x: cleanCoord(segLen - chR), y: cleanCoord(yA1) },
      );
    } else {
      verts.push({ x: cleanCoord(segLen), y: cleanCoord(yA1) });
    }

    if (chL > 0.2) {
      verts.push(
        { x: cleanCoord(chL), y: cleanCoord(yA1) },
        { x: 0, y: cleanCoord(yA1 - chL) },
      );
    } else {
      verts.push({ x: 0, y: cleanCoord(yA1) });
    }
  } else if (mode === 'outward-insert') {
    // Khấu vuông mỗi đầu đúng bằng B + t (dồn toàn bộ phần trừ 2*t sang thanh phủ bì!)
    const nR = hasRightEnd ? Math.min(outerInsertNotch, Math.max(0, segLen - 10)) : 0;
    const nL = hasLeftEnd ? Math.min(outerInsertNotch, Math.max(0, segLen - nR - 10)) : 0;
    wingALeftX = nL;
    wingARightX = segLen - nR;

    if (nR > 0.2) {
      verts.push(
        { x: cleanCoord(segLen), y: cleanCoord(yB1) },
        { x: cleanCoord(segLen - nR), y: cleanCoord(yB1) },
        { x: cleanCoord(segLen - nR), y: cleanCoord(yA1) },
      );
    } else {
      verts.push({ x: cleanCoord(segLen), y: cleanCoord(yA1) });
    }

    if (nL > 0.2) {
      verts.push(
        { x: cleanCoord(nL), y: cleanCoord(yA1) },
        { x: cleanCoord(nL), y: cleanCoord(yB1) },
        { x: 0, y: cleanCoord(yB1) },
      );
    } else {
      verts.push({ x: 0, y: cleanCoord(yA1) });
    }
  } else {
    // Quay Trong: chữ nhật thẳng
    verts.push({ x: cleanCoord(segLen), y: cleanCoord(yA1) }, { x: 0, y: cleanCoord(yA1) });
  }

  const rawContour: Polyline2D = {
    vertices: verts,
    closed: true,
    kind: 'outer',
  };

  // Áp dụng dấu chấn chữ V 1×2 mm vào mọi cạnh đứng thẳng chạm đường chấn (tự né góc khấu vuông!)
  const bendYs: number[] = [yB1];
  if (isU && lipG > 0) bendYs.push(yB0);
  const contour = applyVBendNotches(rawContour, bendYs, bendNotch);

  const bendGuides: NonNullable<FlatPart2D['bendGuides']> = [
    {
      x1: mode === 'outward-insert' ? wingALeftX : 0,
      y1: yB1,
      x2: mode === 'outward-insert' ? wingARightX : segLen,
      y2: yB1,
      label: 'Chấn B-A',
    },
  ];
  if (isU && lipG > 0) {
    const gx1 = notchGInwardU && hasLeftEnd ? Math.min(B, segLen / 2) : 0;
    const gx2 = notchGInwardU && hasRightEnd ? Math.max(segLen - B, segLen / 2) : segLen;
    bendGuides.push({ x1: gx1, y1: yB0, x2: gx2, y2: yB0, label: 'Chấn G-B' });
  }

  return { contour, bendGuides, wingALeftX, wingARightX };
}

/**
 * Dựng phôi 2D CNC (có dấu chấn V, khắc số 1 nét MARK, chia Module chiều L, Dim phân tầng)
 * & bản vẽ đột 2D/PDF dùng chung cho Bích V vuông và Bích U vuông.
 */
export function computeRectangularFlange(
  flangeType: 'bich-v-vuong' | 'bich-u-vuong',
  params: BichVParams | BichUParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const isU = flangeType === 'bich-u-vuong';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, wingA: A, wingB: B, thickness: t, ductType, orientation, swapOuterBars } = params;
  const isV80x30 = !isU && isV80x30Spec(A, B);

  const bendNotch: BendNotchConfig = {
    enabled: params.bendNotch?.enabled ?? DEFAULT_BEND_NOTCH.enabled,
    width: params.bendNotch?.width ?? DEFAULT_BEND_NOTCH.width,
    depth: params.bendNotch?.depth ?? DEFAULT_BEND_NOTCH.depth,
  };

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

  // =========================================================================
  // 1. CHIA MODULE THEO CHIỀU DÀI L (2 thanh cạnh W luôn giữ nguyên!)
  // =========================================================================
  const moduleLengths = resolveModuleSegmentLengths(dims.L_CAD, params.moduleSplit);
  const isSplitL = moduleLengths.length > 1;
  const moduleCutXs: number[] = [];
  if (isSplitL) {
    let acc = 0;
    for (let i = 0; i < moduleLengths.length - 1; i++) {
      acc += moduleLengths[i];
      moduleCutXs.push(cleanCoord(acc));
    }
  }

  // Cấu hình khắc số 1 nét MARK (mặc định tự bật khi chia module hoặc khi forceMark = true từ Trải tấm)
  const markCfg = params.mark ?? DEFAULT_MARK_CONFIG;
  const markEnabled =
    markCfg.enabled !== null ? markCfg.enabled : Boolean(isSplitL || ctx?.forceMark);
  const markHeight = Math.max(
    5,
    Math.min(10, markCfg.height ?? getAutoMarkHeight(A)),
  );
  const baseMarkTag =
    ctx?.itemNo && ctx.itemNo.trim().length > 0
      ? ctx.itemNo.trim()
      : String(ctx?.autoIndex ?? 1);

  // =========================================================================
  // 2. PHÂN BỐ LỖ ĐỘT (tự động bỏ lỗ cách vết cắt chia module < 5 mm!)
  // =========================================================================
  const rawDistL = computeEdgeHoleDistribution({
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
  messages.push(...rawDistL.warnings, ...distW.warnings);

  const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
  const bodySpec = params.holes.bodyHole;
  const cornerHalfX = holeHalfExtentAlongBar(cornerSpec);
  const bodyHalfX = holeHalfExtentAlongBar(bodySpec);

  let droppedBoltHolesPerEdgeL = 0;
  const filteredCornerL = isSplitL
    ? rawDistL.cornerPositions.filter((cx) => {
        if (isNearModuleCut(cx, cornerHalfX, moduleCutXs, 5)) {
          droppedBoltHolesPerEdgeL++;
          return false;
        }
        return true;
      })
    : rawDistL.cornerPositions;

  const filteredBodyL = isSplitL
    ? rawDistL.bodyPositions.filter((cx) => {
        if (isNearModuleCut(cx, bodyHalfX, moduleCutXs, 5)) {
          droppedBoltHolesPerEdgeL++;
          return false;
        }
        return true;
      })
    : rawDistL.bodyPositions;

  const filteredAllL = [...filteredCornerL, ...filteredBodyL].sort((a, b) => a - b);
  const filteredStepsL: number[] = [];
  for (let i = 0; i < filteredAllL.length - 1; i++) {
    filteredStepsL.push(filteredAllL[i + 1] - filteredAllL[i]);
  }

  if (droppedBoltHolesPerEdgeL > 0) {
    messages.push({
      severity: 'info',
      code: 'MODULE_HOLES_DROPPED',
      message: `Chia ${moduleLengths.length} đoạn chiều L: tự bỏ ${droppedBoltHolesPerEdgeL * 2} lỗ nằm cách vết cắt < 5 mm.`,
    });
  }

  const distL = {
    ...rawDistL,
    cornerPositions: filteredCornerL,
    bodyPositions: filteredBodyL,
    allPositions: filteredAllL,
    steps: filteredStepsL,
  };

  const outerDist = swapOuterBars ? distW : distL;
  const innerDist = swapOuterBars ? distL : distW;

  const P = dims.outerBarSpan;
  const Q = dims.innerBarFullSpan;
  const Q_in = dims.innerBarBoltSpan;
  const blankH = lipG + B + A;

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = blankH;
  const yBolt = mode === 'inward' ? yB1 - dims.holeEdgeOffset : yB0 + dims.holeEdgeOffset;
  const yRivet = yB1 + A / 2;

  const cornerRotOuter = holeRotationRad(cornerSpec, 'horizontal');
  const bodyRotOuter = holeRotationRad(bodySpec, 'horizontal');
  const bodyRotInner = holeRotationRad(bodySpec, 'horizontal');

  // =========================================================================
  // 3. TÍNH ĐINH TÁN TRÊN 2 THANH PHỦ BÌ & 2 THANH LỌT LÒNG
  // =========================================================================
  let outerRivetPositions: number[] = [];
  let outerRivetStep = 0;
  if (params.rivet.mode === 'rivet') {
    const safeStart =
      mode === 'outward-insert'
        ? dims.outerInsertNotchLength
        : mode === 'outward-wrap'
          ? dims.outwardWrapChamfer
          : Math.max(t, B * 0.5);
    const safeEnd = P - safeStart;
    const r = computeRivetPositions({
      safeStart,
      safeEnd,
      maxStep: params.rivet.maxStep,
    });
    outerRivetStep = r.step;
    // Nếu thanh phủ bì là chiều L bị chia module -> tự bỏ lỗ đinh tán cách vết cắt < 5 mm
    outerRivetPositions =
      !swapOuterBars && isSplitL
        ? r.positions.filter(
            (rx) => !isNearModuleCut(rx, params.rivet.diameter / 2, moduleCutXs, 5),
          )
        : r.positions;
  }

  // =========================================================================
  // 4. DỰNG CÁC CHI TIẾT THANH PHỦ BÌ (1 hoặc k đoạn nếu chiều L chia module)
  // =========================================================================
  const outerSegBounds: Array<{ x0: number; x1: number }> = [];
  if (!swapOuterBars && isSplitL) {
    let cursor = 0;
    for (const segL of moduleLengths) {
      outerSegBounds.push({ x0: cleanCoord(cursor), x1: cleanCoord(cursor + segL) });
      cursor += segL;
    }
  } else {
    outerSegBounds.push({ x0: 0, x1: P });
  }

  const outerTemplateSegments: Array<{
    segIdx: number;
    segLen: number;
    contour: Polyline2D;
    holes: Polyline2D[];
    marks: Polyline2D[];
    markText?: string;
    bendGuides: NonNullable<FlatPart2D['bendGuides']>;
    dimensions: Dimension2D[];
  }> = [];

  outerSegBounds.forEach((seg, segIdx) => {
    const segLen = cleanCoord(seg.x1 - seg.x0);
    const hasLeftEnd = segIdx === 0;
    const hasRightEnd = segIdx === outerSegBounds.length - 1;

    const built = buildOuterBarSegmentContour({
      segLen,
      hasLeftEnd,
      hasRightEnd,
      mode,
      isU,
      lipG,
      wingB: B,
      wingA: A,
      outerInsertNotch: dims.outerInsertNotchLength,
      outwardWrapChamfer: dims.outwardWrapChamfer,
      bendNotch,
    });

    const segHoles: Polyline2D[] = [];
    if (params.holes.enabled) {
      for (const cx of outerDist.cornerPositions) {
        if (cx > seg.x0 + 1e-4 && cx < seg.x1 - 1e-4) {
          segHoles.push(
            createHolePolylineFromSpec(cx - seg.x0, yBolt, cornerSpec, cornerRotOuter, 'hole-corner'),
          );
        }
      }
      for (const cx of outerDist.bodyPositions) {
        if (cx > seg.x0 + 1e-4 && cx < seg.x1 - 1e-4) {
          segHoles.push(
            createHolePolylineFromSpec(cx - seg.x0, yBolt, bodySpec, bodyRotOuter, 'hole-body'),
          );
        }
      }
    }

    const localRivetXs: number[] = [];
    for (const rx of outerRivetPositions) {
      if (rx > seg.x0 + 1e-4 && rx < seg.x1 - 1e-4) {
        const lx = rx - seg.x0;
        localRivetXs.push(lx);
        segHoles.push(
          createHolePolylineFromSpec(
            lx,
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

    // Khắc số 1 nét MARK trên cánh ôm A (đầu trái phôi, cách mép trái cánh ôm thực tế 25 mm, né lỗ tán < 5 mm)
    let marks: Polyline2D[] = [];
    let markText: string | undefined;
    if (markEnabled) {
      markText = outerSegBounds.length > 1 ? `${baseMarkTag}-${segIdx + 1}` : baseMarkTag;
      const mW = measureTxtMarkWidth(markText, markHeight);
      const safeX = computeSafeMarkXOnWingA({
        wingALeftX: built.wingALeftX,
        wingARightX: built.wingARightX,
        markWidth: mW,
        rivetXs: localRivetXs,
        rivetDiameter: params.rivet.diameter,
        preferredOffset: 25,
        minHoleGap: 5,
      });
      if (safeX !== null) {
        const markY = yB1 + (A - markHeight) / 2;
        marks = buildTxtMarkPolylines(markText, safeX, markY, markHeight);
      }
    }

    // Dim phân tầng chống đè chữ + đầy đủ Dim góc khấu / vát cho Thanh phủ bì #1
    const segDims: Dimension2D[] = [];
    if (outerSegBounds.length === 1) {
      // Tầng 1 (+18 mm): Dim góc khấu / vát & chiều dài cánh ôm thực tế
      if (mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        const nL = dims.outerInsertNotchLength;
        segDims.push(
          {
            kind: 'linear',
            p1: { x: 0, y: yA1 },
            p2: { x: nL, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(nL),
          },
          {
            kind: 'linear',
            p1: { x: nL, y: yA1 },
            p2: { x: segLen - nL, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(segLen - 2 * nL),
          },
          {
            kind: 'linear',
            p1: { x: segLen - nL, y: yA1 },
            p2: { x: segLen, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(nL),
          },
        );
      } else if (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0) {
        const ch = dims.outwardWrapChamfer;
        segDims.push(
          {
            kind: 'linear',
            p1: { x: 0, y: yA1 },
            p2: { x: ch, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(ch),
          },
          {
            kind: 'linear',
            p1: { x: ch, y: yA1 },
            p2: { x: segLen - ch, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(segLen - 2 * ch),
          },
          {
            kind: 'linear',
            p1: { x: segLen - ch, y: yA1 },
            p2: { x: segLen, y: yA1 },
            angle: 0,
            offset: 18,
            label: formatCleanNumber(ch),
          },
        );
      }

      // Tầng 2 (+46 mm hoặc +22 mm nếu không có tầng 1): Dim tổng chiều dài P
      const hasDetailTier =
        (mode === 'outward-insert' && dims.outerInsertNotchLength > 0) ||
        (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0);
      segDims.push({
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: segLen, y: yA1 },
        angle: 0,
        offset: hasDetailTier ? 46 : 22,
        label: formatCleanNumber(segLen),
      });

      // Dim dọc bên phải (phân 2 tầng rõ ràng: Tầng 1 = chiều sâu khấu/vát + cánh lỗ, Tầng 2 = tổng khổ phôi)
      if (mode === 'outward-insert') {
        segDims.push(
          {
            kind: 'linear',
            p1: { x: segLen, y: yB1 },
            p2: { x: segLen, y: yA1 },
            angle: 90,
            offset: 22,
            label: formatCleanNumber(A),
          },
          {
            kind: 'linear',
            p1: { x: segLen, y: 0 },
            p2: { x: segLen, y: yB1 },
            angle: 90,
            offset: 22,
            label: formatCleanNumber(yB1),
          },
          {
            kind: 'linear',
            p1: { x: segLen, y: 0 },
            p2: { x: segLen, y: yA1 },
            angle: 90,
            offset: 54,
            label: formatCleanNumber(blankH),
          },
        );
      } else if (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0) {
        const ch = dims.outwardWrapChamfer;
        segDims.push(
          {
            kind: 'linear',
            p1: { x: segLen, y: yA1 - ch },
            p2: { x: segLen, y: yA1 },
            angle: 90,
            offset: 22,
            label: formatCleanNumber(ch),
          },
          {
            kind: 'linear',
            p1: { x: segLen, y: 0 },
            p2: { x: segLen, y: yA1 },
            angle: 90,
            offset: 54,
            label: formatCleanNumber(blankH),
          },
        );
      } else {
        segDims.push({
          kind: 'linear',
          p1: { x: segLen, y: 0 },
          p2: { x: segLen, y: yA1 },
          angle: 90,
          offset: 24,
          label: formatCleanNumber(blankH),
        });
      }
    } else {
      // Khi chia module nhiều đoạn: mỗi đoạn của hàng #1 hiện Dim chiều dài đoạn rõ ràng (tách khỏi góc khấu)
      if (hasLeftEnd && mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: 0, y: yA1 },
          p2: { x: dims.outerInsertNotchLength, y: yA1 },
          angle: 0,
          offset: 18,
          label: formatCleanNumber(dims.outerInsertNotchLength),
        });
      }
      if (hasRightEnd && mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: segLen - dims.outerInsertNotchLength, y: yA1 },
          p2: { x: segLen, y: yA1 },
          angle: 0,
          offset: 18,
          label: formatCleanNumber(dims.outerInsertNotchLength),
        });
      }
      segDims.push({
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: segLen, y: yA1 },
        angle: 0,
        offset: 44,
        label: formatCleanNumber(segLen),
      });
      if (hasRightEnd) {
        segDims.push({
          kind: 'linear',
          p1: { x: segLen, y: 0 },
          p2: { x: segLen, y: yA1 },
          angle: 90,
          offset: 24,
          label: formatCleanNumber(blankH),
        });
      }
    }

    outerTemplateSegments.push({
      segIdx,
      segLen,
      contour: built.contour,
      holes: segHoles,
      marks,
      markText,
      bendGuides: built.bendGuides,
      dimensions: segDims,
    });
  });

  // =========================================================================
  // 5. DỰNG 2 THANH LỌT LÒNG (vuông trơn cho outward-insert & outward-wrap!)
  // =========================================================================
  let rawInnerVerts: Vertex2D[];
  let innerBarWidth: number;
  let innerHoleXShift: number;
  let innerRivetSafeStart: number;
  let innerRivetSafeEnd: number;
  let innerWingALeftX = 0;
  let innerWingARightX = Q_in;
  const innerBendGuides: NonNullable<FlatPart2D['bendGuides']> = [];
  const innerDims: Dimension2D[] = [];

  if (mode === 'inward') {
    // Quay Trong: giữ trừ 2*t trên thanh lọt lòng vốn đã có ngàm vuông B - t
    const Q_A = Q - 2 * t;
    const notch = Math.max(0, B - t);
    innerBarWidth = Q_A;
    innerHoleXShift = t;
    innerRivetSafeStart = notch;
    innerRivetSafeEnd = Q_A - notch;
    innerWingALeftX = 0;
    innerWingARightX = Q_A;

    rawInnerVerts = [];
    if (isU && lipG > 0 && closedCorners && Q_in > 2 * t) {
      rawInnerVerts.push(
        { x: cleanCoord(notch + t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: 0 },
        { x: cleanCoord(Q_A - notch - t), y: cleanCoord(lipG) },
        { x: cleanCoord(Q_A - notch), y: cleanCoord(lipG) },
      );
    } else {
      rawInnerVerts.push({ x: cleanCoord(notch), y: 0 }, { x: cleanCoord(Q_A - notch), y: 0 });
    }
    rawInnerVerts.push(
      { x: cleanCoord(Q_A - notch), y: cleanCoord(yB1) },
      { x: cleanCoord(Q_A), y: cleanCoord(yB1) },
      { x: cleanCoord(Q_A), y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yB1) },
      { x: cleanCoord(notch), y: cleanCoord(yB1) },
    );
    if (isU && lipG > 0 && closedCorners && Q_in > 2 * t) {
      rawInnerVerts.push(
        { x: cleanCoord(notch), y: cleanCoord(lipG) },
        { x: cleanCoord(notch + t), y: cleanCoord(lipG) },
      );
    }

    innerBendGuides.push({ x1: notch, y1: yB1, x2: Q_A - notch, y2: yB1 });
    if (isU && lipG > 0) {
      innerBendGuides.push({ x1: notch, y1: yB0, x2: Q_A - notch, y2: yB0 });
    }

    // Dim phân tầng + Dim ngàm vuông B - t × B cho thanh lọt lòng Quay Trong
    innerDims.push(
      {
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: notch, y: 0 },
        angle: 0,
        offset: -20,
        label: formatCleanNumber(notch),
      },
      {
        kind: 'linear',
        p1: { x: notch, y: 0 },
        p2: { x: Q_A - notch, y: 0 },
        angle: 0,
        offset: -20,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: Q_A - notch, y: 0 },
        p2: { x: Q_A, y: 0 },
        angle: 0,
        offset: -20,
        label: formatCleanNumber(notch),
      },
      {
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: Q_A, y: 0 },
        angle: 0,
        offset: -48,
        label: formatCleanNumber(Q_A),
      },
      {
        kind: 'linear',
        p1: { x: Q_A, y: 0 },
        p2: { x: Q_A, y: yB1 },
        angle: 90,
        offset: 22,
        label: formatCleanNumber(yB1),
      },
      {
        kind: 'linear',
        p1: { x: Q_A, y: yB1 },
        p2: { x: Q_A, y: yA1 },
        angle: 90,
        offset: 22,
        label: formatCleanNumber(A),
      },
      {
        kind: 'linear',
        p1: { x: Q_A, y: 0 },
        p2: { x: Q_A, y: yA1 },
        angle: 90,
        offset: 54,
        label: formatCleanNumber(blankH),
      },
    );
  } else if (mode === 'outward-insert' && isU && lipG > t && closedCorners) {
    // Bích U Kín 4 góc: cánh lỗ B và cánh ôm A giữ nguyên dài W_in (KHÔNG cắt bậc nhỏ t!), chỉ kéo tai gờ G thành W_CAD - 2*t
    const ear = Math.max(0, B - t);
    const totalG = Q_in + 2 * ear; // = Q - 2*t
    const earH = Math.max(1, lipG - t);
    innerBarWidth = totalG;
    innerHoleXShift = t;
    innerRivetSafeStart = ear;
    innerRivetSafeEnd = ear + Q_in;
    innerWingALeftX = ear;
    innerWingARightX = ear + Q_in;

    rawInnerVerts = [
      { x: 0, y: 0 },
      { x: cleanCoord(totalG), y: 0 },
      { x: cleanCoord(totalG), y: cleanCoord(earH) },
      { x: cleanCoord(ear + Q_in), y: cleanCoord(earH) },
      { x: cleanCoord(ear + Q_in), y: cleanCoord(yA1) },
      { x: cleanCoord(ear), y: cleanCoord(yA1) },
      { x: cleanCoord(ear), y: cleanCoord(earH) },
      { x: 0, y: cleanCoord(earH) },
    ];

    innerBendGuides.push(
      { x1: ear, y1: yB1, x2: ear + Q_in, y2: yB1 },
      { x1: ear, y1: yB0, x2: ear + Q_in, y2: yB0 },
    );

    innerDims.push(
      {
        kind: 'linear',
        p1: { x: ear, y: 0 },
        p2: { x: ear + Q_in, y: 0 },
        angle: 0,
        offset: -20,
        label: formatCleanNumber(Q_in),
      },
      {
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: totalG, y: 0 },
        angle: 0,
        offset: -48,
        label: formatCleanNumber(totalG),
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
    // TẤM VUÔNG TRƠN HOÀN TOÀN (outward-wrap + outward-insert V80×30 / V EI / Bích U Hở 4 góc):
    // Kích thước W_in × (A + B) hoặc W_in × (A + B + G), tuyệt đối không cắt bậc nhỏ t!
    innerBarWidth = Q_in;
    innerHoleXShift = B;
    innerRivetSafeStart = 0;
    innerRivetSafeEnd = Q_in;
    innerWingALeftX = 0;
    innerWingARightX = Q_in;

    rawInnerVerts = [
      { x: 0, y: 0 },
      { x: cleanCoord(Q_in), y: 0 },
      { x: cleanCoord(Q_in), y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yA1) },
    ];

    innerBendGuides.push({ x1: 0, y1: yB1, x2: Q_in, y2: yB1 });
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
        p1: { x: Q_in, y: 0 },
        p2: { x: Q_in, y: yA1 },
        angle: 90,
        offset: 24,
        label: formatCleanNumber(blankH),
      },
    );
  }

  const innerBendYs: number[] = [yB1];
  if (isU && lipG > 0) innerBendYs.push(yB0);
  const innerContour = applyVBendNotches(
    { vertices: rawInnerVerts, closed: true, kind: 'outer' },
    innerBendYs,
    bendNotch,
  );

  // Lỗ đột & đinh tán trên thanh lọt lòng
  const innerHoles: Polyline2D[] = [];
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

  // Khắc số 1 nét MARK trên cánh ôm A của thanh lọt lòng
  let innerMarks: Polyline2D[] = [];
  let innerMarkText: string | undefined;
  if (markEnabled) {
    innerMarkText = baseMarkTag;
    const mW = measureTxtMarkWidth(innerMarkText, markHeight);
    const safeX = computeSafeMarkXOnWingA({
      wingALeftX: innerWingALeftX,
      wingARightX: innerWingARightX,
      markWidth: mW,
      rivetXs: innerRivetPositions,
      rivetDiameter: params.rivet.diameter,
      preferredOffset: 25,
      minHoleGap: 5,
    });
    if (safeX !== null) {
      const markY = yB1 + (A - markHeight) / 2;
      innerMarks = buildTxtMarkPolylines(innerMarkText, safeX, markY, markHeight);
    }
  }

  // Tập hợp danh sách chi tiết phôi CNC:
  // - Hàng trên: 2 thanh phủ bì (mỗi thanh gồm 1 hoặc k đoạn module)
  // - Hàng dưới: 2 thanh lọt lòng (cạnh W luôn nguyên thanh)
  const cncParts: FlatPart2D[] = [];
  for (let barCopy = 1; barCopy <= 2; barCopy++) {
    for (const seg of outerTemplateSegments) {
      const segSuffix = outerTemplateSegments.length > 1 ? ` · Đ${seg.segIdx + 1}` : '';
      cncParts.push({
        id: `outer-${barCopy}-seg-${seg.segIdx + 1}`,
        label: `Phủ bì #${barCopy}${segSuffix}`,
        quantity: 1,
        width: seg.segLen,
        height: blankH,
        contours: [seg.contour],
        holes: seg.holes,
        marks: seg.marks,
        markText: seg.markText,
        nestingKind: 'rect-bar',
        bendGuides: seg.bendGuides,
        dimensions: barCopy === 1 ? seg.dimensions : [],
      });
    }
  }

  cncParts.push(
    {
      id: 'inner-1',
      label: 'Lọt lòng #1',
      quantity: 1,
      width: innerBarWidth,
      height: blankH,
      contours: [innerContour],
      holes: innerHoles,
      marks: innerMarks,
      markText: innerMarkText,
      nestingKind: 'rect-bar',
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
      marks: innerMarks,
      markText: innerMarkText,
      nestingKind: 'rect-bar',
      bendGuides: innerBendGuides,
      dimensions: innerDims,
    },
  );

  // =========================================================================
  // 6. DỰNG BẢN VẼ ĐỘT 2D / PDF (kèm nét đứt & Dim từng đoạn khi chia module chiều L)
  // =========================================================================
  const placedHoles: PlacedHole2D[] = [];
  const dLo = dims.holeEdgeOffset;

  if (params.holes.enabled) {
    if (!params.holes.skipCornerHoles) {
      const cRot = holeRotationRad(cornerSpec, 'horizontal');
      for (const cx of distL.cornerPositions) {
        placedHoles.push({ cx, cy: dLo, spec: cornerSpec, rotationRad: cRot, role: 'corner' });
        placedHoles.push({
          cx,
          cy: dims.W_CAD - dLo,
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
    moduleLengths: isSplitL ? moduleLengths : undefined,
    moduleCutXs: isSplitL ? moduleCutXs : undefined,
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

    if (!isU && !isV80x30) {
      lines.push({ label: 'Hệ ống:', value: DUCT_TYPE_LABELS[ductType], bold: true, tier: 'primary' });
    }

    lines.push({ label: 'Chiều:', value: ORIENTATION_LABELS[orientation], bold: true, tier: 'primary' });

    if (isU && closedCorners) {
      lines.push({ label: 'Góc U:', value: 'Kín 4 góc', tier: 'normal' });
    }

    if (isSplitL) {
      lines.push({
        label: 'Chia L:',
        value: `${moduleLengths.length} đoạn (${moduleLengths.map((l) => formatCleanNumber(l, 0)).join(' + ')})`,
        tier: 'normal',
      });
    }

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
      blankSizeText: isSplitL
        ? `Phôi rộng ${formatCleanNumber(blankH)} mm · Chia ${moduleLengths.length} đoạn L`
        : `Phôi rộng ${formatCleanNumber(blankH)} mm`,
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
        outerInsertNotchLength: dims.outerInsertNotchLength,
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
        moduleCount: moduleLengths.length,
        droppedBoltHolesCount: droppedBoltHolesPerEdgeL * 2,
        bendNotchEnabled: bendNotch.enabled,
        markEnabled,
        markHeight,
      },
    },
    messages,
    cncParts,
    punchDrawing,
    infoLines,
  };
}
