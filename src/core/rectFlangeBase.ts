import {
  applyVBendNotches,
  cleanCoord,
  createHolePolylineFromSpec,
} from './geometry2d';
import { getDynamicOvalPresets } from './globalSettings';
import {
  areHoleSpecsEqual,
  computeEdgeHoleDistribution,
  computeRivetPositions,
  formatCleanNumber,
  formatHoleBoltTag,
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
  resolveEffectiveOuterBarAxis,
  resolveModuleSplitPlan,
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
  RectFlangeId,
  RectGeometryMode,
  RectPunchDrawing,
  ValidationMessage,
  Vertex2D,
} from './types';
import { getVMaterialPdfValue, V_MATERIAL_PDF_LABEL } from './vMaterial';

/** Lỗ Oval trên Bích V/U luôn nằm dọc theo chiều dài thanh phôi */
function holeHalfExtentAlongBar(spec: HoleSpec): number {
  if (spec.shape === 'round') return spec.diameter / 2;
  return spec.ovalLength / 2;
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

/** Dựng biên CCW cho 1 đoạn thanh phủ bì (nguyên thanh hoặc 1 mảnh khi chia module chiều L ở chế độ L phủ bì) */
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

  const notchGInwardU = isU && lipG > 0 && mode === 'inward';
  if (notchGInwardU) {
    const gL = hasLeftEnd ? Math.min(B, segLen / 2) : 0;
    const gR = hasRightEnd ? Math.max(segLen - B, segLen / 2) : segLen;
    if (hasLeftEnd && gL > 0.5) {
      verts.push({ x: 0, y: cleanCoord(lipG) }, { x: cleanCoord(gL), y: cleanCoord(lipG) });
    }
    verts.push({ x: cleanCoord(gL), y: 0 }, { x: cleanCoord(gR), y: 0 });
    if (hasRightEnd && segLen - gR > 0.5) {
      verts.push(
        { x: cleanCoord(gR), y: cleanCoord(lipG) },
        { x: cleanCoord(segLen), y: cleanCoord(lipG) },
      );
    }
  } else {
    verts.push({ x: 0, y: 0 }, { x: cleanCoord(segLen), y: 0 });
  }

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
    verts.push({ x: cleanCoord(segLen), y: cleanCoord(yA1) }, { x: 0, y: cleanCoord(yA1) });
  }

  const rawContour: Polyline2D = {
    vertices: verts,
    closed: true,
    kind: 'outer',
  };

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

/** Dựng biên CCW cho 1 đoạn thanh lọt lòng (nguyên thanh hoặc 1 mảnh khi chia module chiều L ở chế độ L lọt lòng) */
function buildInnerBarSegmentContour(args: {
  segBoltLen: number;
  hasLeftEnd: boolean;
  hasRightEnd: boolean;
  mode: RectGeometryMode;
  isU: boolean;
  lipG: number;
  closedCorners: boolean;
  wingB: number;
  wingA: number;
  thickness: number;
  bendNotch: BendNotchConfig;
}): {
  contour: Polyline2D;
  totalWidth: number;
  boltStartLocalX: number;
  wingALeftX: number;
  wingARightX: number;
  rivetSafeStart: number;
  rivetSafeEnd: number;
  bendGuides: NonNullable<FlatPart2D['bendGuides']>;
  notchLeft: number;
  notchRight: number;
} {
  const {
    segBoltLen,
    hasLeftEnd,
    hasRightEnd,
    mode,
    isU,
    lipG,
    closedCorners,
    wingB: B,
    wingA: A,
    thickness: t,
    bendNotch,
  } = args;

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = lipG + B + A;
  const rawVerts: Vertex2D[] = [];
  const bendGuides: NonNullable<FlatPart2D['bendGuides']> = [];

  let totalWidth = segBoltLen;
  let boltStartLocalX = 0;
  let wingALeftX = 0;
  let wingARightX = segBoltLen;
  let rivetSafeStart = 0;
  let rivetSafeEnd = segBoltLen;
  let notchLeft = 0;
  let notchRight = 0;

  if (mode === 'inward') {
    const notch = Math.max(0, B - t);
    notchLeft = hasLeftEnd ? notch : 0;
    notchRight = hasRightEnd ? notch : 0;
    totalWidth = cleanCoord(notchLeft + segBoltLen + notchRight);
    boltStartLocalX = notchLeft;
    wingALeftX = 0;
    wingARightX = totalWidth;
    rivetSafeStart = notchLeft;
    rivetSafeEnd = cleanCoord(notchLeft + segBoltLen);

    const lipInsetL = isU && lipG > 0 && closedCorners && hasLeftEnd && segBoltLen > 2 * t ? t : 0;
    const lipInsetR = isU && lipG > 0 && closedCorners && hasRightEnd && segBoltLen > 2 * t ? t : 0;

    if (lipInsetL > 0) {
      rawVerts.push({ x: cleanCoord(notchLeft + lipInsetL), y: 0 });
    } else {
      rawVerts.push({ x: cleanCoord(notchLeft), y: 0 });
    }

    if (lipInsetR > 0) {
      rawVerts.push(
        { x: cleanCoord(notchLeft + segBoltLen - lipInsetR), y: 0 },
        { x: cleanCoord(notchLeft + segBoltLen - lipInsetR), y: cleanCoord(lipG) },
        { x: cleanCoord(notchLeft + segBoltLen), y: cleanCoord(lipG) },
      );
    } else {
      rawVerts.push({ x: cleanCoord(notchLeft + segBoltLen), y: 0 });
    }

    if (notchRight > 0.2) {
      rawVerts.push(
        { x: cleanCoord(notchLeft + segBoltLen), y: cleanCoord(yB1) },
        { x: totalWidth, y: cleanCoord(yB1) },
        { x: totalWidth, y: cleanCoord(yA1) },
      );
    } else {
      rawVerts.push({ x: totalWidth, y: cleanCoord(yA1) });
    }

    if (notchLeft > 0.2) {
      rawVerts.push(
        { x: 0, y: cleanCoord(yA1) },
        { x: 0, y: cleanCoord(yB1) },
        { x: cleanCoord(notchLeft), y: cleanCoord(yB1) },
      );
    } else {
      rawVerts.push({ x: 0, y: cleanCoord(yA1) });
    }

    if (lipInsetL > 0) {
      rawVerts.push(
        { x: cleanCoord(notchLeft), y: cleanCoord(lipG) },
        { x: cleanCoord(notchLeft + lipInsetL), y: cleanCoord(lipG) },
      );
    }

    bendGuides.push({ x1: notchLeft, y1: yB1, x2: notchLeft + segBoltLen, y2: yB1 });
    if (isU && lipG > 0) {
      bendGuides.push({ x1: notchLeft, y1: yB0, x2: notchLeft + segBoltLen, y2: yB0 });
    }
  } else if (mode === 'outward-insert' && isU && lipG > t && closedCorners && (hasLeftEnd || hasRightEnd)) {
    const ear = Math.max(0, B - t);
    const earL = hasLeftEnd ? ear : 0;
    const earR = hasRightEnd ? ear : 0;
    const earH = Math.max(1, lipG - t);
    notchLeft = earL;
    notchRight = earR;
    totalWidth = cleanCoord(earL + segBoltLen + earR);
    boltStartLocalX = earL;
    wingALeftX = earL;
    wingARightX = cleanCoord(earL + segBoltLen);
    rivetSafeStart = earL;
    rivetSafeEnd = cleanCoord(earL + segBoltLen);

    rawVerts.push({ x: 0, y: 0 }, { x: totalWidth, y: 0 });
    if (earR > 0.2) {
      rawVerts.push(
        { x: totalWidth, y: cleanCoord(earH) },
        { x: cleanCoord(earL + segBoltLen), y: cleanCoord(earH) },
      );
    }
    rawVerts.push(
      { x: cleanCoord(earL + segBoltLen), y: cleanCoord(yA1) },
      { x: cleanCoord(earL), y: cleanCoord(yA1) },
    );
    if (earL > 0.2) {
      rawVerts.push(
        { x: cleanCoord(earL), y: cleanCoord(earH) },
        { x: 0, y: cleanCoord(earH) },
      );
    }

    bendGuides.push(
      { x1: earL, y1: yB1, x2: earL + segBoltLen, y2: yB1 },
      { x1: earL, y1: yB0, x2: earL + segBoltLen, y2: yB0 },
    );
  } else {
    // Tấm vuông trơn hoàn toàn (outward-wrap, outward-insert V8/EI/Bích U Hở 4 góc, hoặc đoạn giữa module)
    rawVerts.push(
      { x: 0, y: 0 },
      { x: cleanCoord(segBoltLen), y: 0 },
      { x: cleanCoord(segBoltLen), y: cleanCoord(yA1) },
      { x: 0, y: cleanCoord(yA1) },
    );
    bendGuides.push({ x1: 0, y1: yB1, x2: segBoltLen, y2: yB1 });
    if (isU && lipG > 0) {
      bendGuides.push({ x1: 0, y1: yB0, x2: segBoltLen, y2: yB0 });
    }
  }

  const bendYs: number[] = [yB1];
  if (isU && lipG > 0) bendYs.push(yB0);
  const contour = applyVBendNotches(
    { vertices: rawVerts, closed: true, kind: 'outer' },
    bendYs,
    bendNotch,
  );

  return {
    contour,
    totalWidth,
    boltStartLocalX,
    wingALeftX,
    wingARightX,
    rivetSafeStart,
    rivetSafeEnd,
    bendGuides,
    notchLeft,
    notchRight,
  };
}

/** Tính vị trí đặt nhãn PDF trên cánh ôm A (luôn tránh xa 100% lỗ đột bulong & né đinh tán) */
function computeSafePdfLabelPosOnWingA(
  wingALeftX: number,
  wingARightX: number,
  yB1: number,
  wingA: number,
  rivetXs: number[],
  rivetDia: number,
): { x: number; y: number } {
  const centerX = (wingALeftX + wingARightX) / 2;
  const centerY = yB1 + wingA / 2;
  if (rivetXs.length === 0) {
    return { x: cleanCoord(centerX), y: cleanCoord(centerY) };
  }
  const safeX = computeSafeMarkXOnWingA({
    wingALeftX,
    wingARightX,
    markWidth: 20,
    rivetXs,
    rivetDiameter: rivetDia,
    preferredOffset: Math.max(20, (wingARightX - wingALeftX) / 2 - 10),
    minHoleGap: 5,
  });
  return {
    x: cleanCoord(safeX !== null ? safeX + 10 : centerX),
    y: cleanCoord(centerY),
  };
}

/**
 * Dựng phôi 2D CNC (dồn 2*t, Khấu Chấn, khắc số 1 nét MARK, chia Module chiều L cả 2 chế độ phủ bì/lọt lòng, Dim phân tầng)
 * & bản vẽ đột 2D/PDF dùng chung cho V Chuẩn, V8, Bích U và V Tùy chọn.
 */
export function computeRectangularFlange(
  flangeType: RectFlangeId,
  params: BichVParams | BichUParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const isU = flangeType === 'bich-u-vuong';
  const isV8 = flangeType === 'bich-v8';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, thickness: t, orientation } = params;
  const A = isV8 ? 30 : params.wingA;
  const B = isV8 ? 80 : params.wingB;
  const ductType = isV8 || isU ? 'normal' : params.ductType;
  const isV80x30 = isV8 || (!isU && isV80x30Spec(A, B));

  const splitCountL = Math.max(1, Math.round(params.moduleSplit?.count ?? 1));
  const splitCountW =
    flangeType === 'bich-v-tuy-chon' ? Math.max(1, Math.round(params.moduleSplit?.countW ?? 1)) : 1;

  const outerAxis = resolveEffectiveOuterBarAxis({
    L,
    W,
    outerBarMode: params.outerBarMode,
    swapOuterBars: params.swapOuterBars,
    splitCountL,
    splitCountW,
    longThreshold: ctx?.settings?.geometry.autoShortOuterLongThreshold ?? 2000,
    shortThreshold: ctx?.settings?.geometry.autoShortOuterShortThreshold ?? 500,
  });
  const effectiveSwap = outerAxis.swapOuterBars;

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
    swapOuterBars: effectiveSwap,
    settingsOffsets: ctx?.settings
      ? {
          outwardWrapOffset: ctx.settings.geometry.outwardWrapOffset,
          inwardInsertOffset: ctx.settings.geometry.inwardInsertOffset,
          ei120HoleEdgeV4: ctx.settings.geometry.ei120HoleEdgeV4,
          ei120HoleEdgeV5: ctx.settings.geometry.ei120HoleEdgeV5,
        }
      : undefined,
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
  // 1. PHƯƠNG ÁN CHIA MODULE THEO CHIỀU L & W (W mở cho V Tự Chọn)
  // =========================================================================
  const splitPlanL = resolveModuleSplitPlan({
    L,
    L_in: dims.L_in,
    L_CAD: dims.L_CAD,
    wingB: B,
    offsetUsed: dims.offsetUsed,
    geometryMode: mode,
    split: {
      count: splitCountL,
      customLengths: params.moduleSplit?.customLengths ?? [],
    },
  });
  const splitPlanW = resolveModuleSplitPlan({
    L: W,
    L_in: dims.W_in,
    L_CAD: dims.W_CAD,
    wingB: B,
    offsetUsed: dims.offsetUsed,
    geometryMode: mode,
    split: {
      count: splitCountW,
      customLengths: params.moduleSplit?.customLengthsW ?? [],
    },
  });
  const isSplitL = splitPlanL.isSplit;
  const isSplitW = splitPlanW.isSplit;
  const isAnySplit = isSplitL || isSplitW;
  const moduleCutXs = splitPlanL.cutXsOnFrame;
  const moduleCutYs = splitPlanW.cutXsOnFrame;
  const activeSplitLengthsL = effectiveSwap ? splitPlanL.innerLengths : splitPlanL.outerLengths;
  const activeSplitLengthsW = effectiveSwap ? splitPlanW.outerLengths : splitPlanW.innerLengths;

  // Tách bạch nhãn hiển thị PDF (`basePdfTag`) với cờ khắc laser DXF `MARK` (`markEnabled`)
  const rawBaseTag =
    ctx?.markTagOverride && ctx.markTagOverride.trim().length > 0
      ? ctx.markTagOverride.trim()
      : ctx?.itemNo && ctx.itemNo.trim().length > 0
        ? ctx.itemNo.trim()
        : String(ctx?.autoIndex ?? 1);

  const markCfg = params.mark ?? DEFAULT_MARK_CONFIG;
  const markEnabled =
    ctx?.forceMark !== undefined
      ? ctx.forceMark
      : markCfg.enabled !== null
        ? markCfg.enabled
        : isAnySplit;
  const markHeight = Math.max(5, Math.min(10, markCfg.height ?? getAutoMarkHeight(A)));
  const markPreferredOffset = ctx?.settings?.output.markEdgeOffset ?? 25;
  const standardMaxStep = ctx?.settings?.holes.standardMaxStep ?? 150;

  // =========================================================================
  // 2. PHÂN BỐ LỖ ĐỘT (tự động bỏ lỗ cách vết cắt chia module < 5 mm ở cả L & W)
  // =========================================================================
  const rawDistL = computeEdgeHoleDistribution({
    K_CAD: dims.L_CAD,
    wingB: B,
    holeEdgeOffset: dims.holeEdgeOffset,
    config: params.holes,
    axisLabel: 'L',
    standardMaxStep,
  });
  const rawDistW = computeEdgeHoleDistribution({
    K_CAD: dims.W_CAD,
    wingB: B,
    holeEdgeOffset: dims.holeEdgeOffset,
    config: params.holes,
    axisLabel: 'W',
    standardMaxStep,
  });
  messages.push(...rawDistL.warnings, ...rawDistW.warnings);

  const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
  const bodySpec = params.holes.bodyHole;
  const cornerHalfX = holeHalfExtentAlongBar(cornerSpec);
  const bodyHalfX = holeHalfExtentAlongBar(bodySpec);

  const isCornerHolesOnly = params.holes.cornerHolesOnly === true;

  let droppedBoltHolesPerEdgeL = 0;
  const filteredCornerL =
    isSplitL && !effectiveSwap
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
  if (!isCornerHolesOnly) {
    for (let i = 0; i < filteredAllL.length - 1; i++) {
      filteredStepsL.push(filteredAllL[i + 1] - filteredAllL[i]);
    }
  }

  let droppedBoltHolesPerEdgeW = 0;
  const filteredCornerW =
    isSplitW && effectiveSwap
      ? rawDistW.cornerPositions.filter((cy) => {
          if (isNearModuleCut(cy, cornerHalfX, moduleCutYs, 5)) {
            droppedBoltHolesPerEdgeW++;
            return false;
          }
          return true;
        })
      : rawDistW.cornerPositions;

  const filteredBodyW = isSplitW
    ? rawDistW.bodyPositions.filter((cy) => {
        if (isNearModuleCut(cy, bodyHalfX, moduleCutYs, 5)) {
          droppedBoltHolesPerEdgeW++;
          return false;
        }
        return true;
      })
    : rawDistW.bodyPositions;

  const filteredAllW = [...filteredCornerW, ...filteredBodyW].sort((a, b) => a - b);
  const filteredStepsW: number[] = [];
  if (!isCornerHolesOnly) {
    for (let i = 0; i < filteredAllW.length - 1; i++) {
      filteredStepsW.push(filteredAllW[i + 1] - filteredAllW[i]);
    }
  }

  if (droppedBoltHolesPerEdgeL > 0) {
    messages.push({
      severity: 'info',
      code: 'MODULE_HOLES_DROPPED',
      message: `Chia ${splitPlanL.count} đoạn chiều L: tự bỏ ${droppedBoltHolesPerEdgeL * 2} lỗ nằm cách vết cắt < 5 mm.`,
    });
  }
  if (droppedBoltHolesPerEdgeW > 0) {
    messages.push({
      severity: 'info',
      code: 'MODULE_W_HOLES_DROPPED',
      message: `Chia ${splitPlanW.count} đoạn chiều W: tự bỏ ${droppedBoltHolesPerEdgeW * 2} lỗ nằm cách vết cắt < 5 mm.`,
    });
  }

  const distL = {
    ...rawDistL,
    cornerPositions: filteredCornerL,
    bodyPositions: filteredBodyL,
    allPositions: filteredAllL,
    steps: filteredStepsL,
  };
  const distW = {
    ...rawDistW,
    cornerPositions: filteredCornerW,
    bodyPositions: filteredBodyW,
    allPositions: filteredAllW,
    steps: filteredStepsW,
  };

  const outerDist = effectiveSwap ? distW : distL;
  const innerDist = effectiveSwap ? distL : distW;
  const outerSplitPlan = effectiveSwap ? splitPlanW : splitPlanL;
  const innerSplitPlan = effectiveSwap ? splitPlanL : splitPlanW;
  const outerCutXs = outerSplitPlan.cutXsOnFrame;
  const innerCutXs = innerSplitPlan.cutXsOnFrame;

  const P = dims.outerBarSpan;
  const Q_in = dims.innerBarBoltSpan;
  const blankH = lipG + B + A;

  const yB0 = lipG;
  const yB1 = lipG + B;
  const yA1 = blankH;
  const yBolt = mode === 'inward' ? yB1 - dims.holeEdgeOffset : yB0 + dims.holeEdgeOffset;
  const yRivet = yB1 + A / 2;

  // Trên phôi phẳng 2D CNC, mọi thanh đều đặt nằm ngang -> lỗ Oval LUÔN xoay 0° dọc chiều dài thanh!
  const flatHoleRot = 0;

  // =========================================================================
  // 3. DỰNG 2 CẠNH PHỦ (nguyên thanh hoặc chia k đoạn theo kế hoạch chia của trục phủ)
  // =========================================================================
  const splitOuter = outerSplitPlan.isSplit;
  const splitInner = innerSplitPlan.isSplit;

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
    outerRivetPositions = splitOuter
      ? r.positions.filter((rx) => !isNearModuleCut(rx, params.rivet.diameter / 2, outerCutXs, 5))
      : r.positions;
  }

  const outerSegBounds: Array<{ x0: number; x1: number }> = [];
  if (splitOuter) {
    let cursor = 0;
    for (const segL of outerSplitPlan.outerLengths) {
      outerSegBounds.push({ x0: cleanCoord(cursor), x1: cleanCoord(cursor + segL) });
      cursor += segL;
    }
  } else {
    outerSegBounds.push({ x0: 0, x1: P });
  }

  interface BuiltBarSeg {
    segIdx: number;
    segLen: number;
    contour: Polyline2D;
    holes: Polyline2D[];
    marks: Polyline2D[];
    markText?: string;
    pdfLabel: string;
    pdfLabelPos: { x: number; y: number };
    bendGuides: NonNullable<FlatPart2D['bendGuides']>;
    dimensions: Dimension2D[];
  }

  const outerTemplateSegments: BuiltBarSeg[] = [];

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
            createHolePolylineFromSpec(cx - seg.x0, yBolt, cornerSpec, flatHoleRot, 'hole-corner'),
          );
        }
      }
      for (const cx of outerDist.bodyPositions) {
        if (cx > seg.x0 + 1e-4 && cx < seg.x1 - 1e-4) {
          segHoles.push(
            createHolePolylineFromSpec(cx - seg.x0, yBolt, bodySpec, flatHoleRot, 'hole-body'),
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

    const segTag = outerSegBounds.length > 1 ? `${rawBaseTag}-${segIdx + 1}` : rawBaseTag;
    const pdfLabelPos = computeSafePdfLabelPosOnWingA(
      built.wingALeftX,
      built.wingARightX,
      yB1,
      A,
      localRivetXs,
      params.rivet.diameter,
    );

    let marks: Polyline2D[] = [];
    let markText: string | undefined;
    if (markEnabled) {
      markText = segTag;
      const mW = measureTxtMarkWidth(markText, markHeight);
      const safeX = computeSafeMarkXOnWingA({
        wingALeftX: built.wingALeftX,
        wingARightX: built.wingARightX,
        markWidth: mW,
        rivetXs: localRivetXs,
        rivetDiameter: params.rivet.diameter,
        preferredOffset: markPreferredOffset,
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
      pdfLabel: segTag,
      pdfLabelPos,
      bendGuides: built.bendGuides,
      dimensions: segDims,
    });
  });

  // =========================================================================
  // 4. DỰNG 2 CẠNH LỌT LÒNG (nguyên thanh hoặc chia k đoạn theo trục lọt lòng)
  // =========================================================================
  const innerSegBoltLengths = splitInner ? innerSplitPlan.innerLengths : [Q_in];

  // Đinh tán tổng trên thanh lọt lòng (hệ tọa độ frame Q_CAD = [0, Q], vùng lỗ ở [B, B + Q_in])
  let innerRivetFullPositions: number[] = [];
  let innerRivetStep = 0;
  if (params.rivet.mode === 'rivet') {
    const r = computeRivetPositions({
      safeStart: B,
      safeEnd: B + Q_in,
      maxStep: params.rivet.maxStep,
    });
    innerRivetStep = r.step;
    innerRivetFullPositions = splitInner
      ? r.positions.filter((rx) => !isNearModuleCut(rx, params.rivet.diameter / 2, innerCutXs, 5))
      : r.positions;
  }

  const innerTemplateSegments: BuiltBarSeg[] = [];
  let accInnerBolt = 0;

  innerSegBoltLengths.forEach((segBoltLen, segIdx) => {
    const frameBoltX0 = cleanCoord(B + accInnerBolt);
    const frameBoltX1 = cleanCoord(frameBoltX0 + segBoltLen);
    accInnerBolt += segBoltLen;

    const hasLeftEnd = segIdx === 0;
    const hasRightEnd = segIdx === innerSegBoltLengths.length - 1;

    const built = buildInnerBarSegmentContour({
      segBoltLen,
      hasLeftEnd,
      hasRightEnd,
      mode,
      isU,
      lipG,
      closedCorners,
      wingB: B,
      wingA: A,
      thickness: t,
      bendNotch,
    });

    const segHoles: Polyline2D[] = [];
    if (params.holes.enabled) {
      for (const xFull of innerDist.bodyPositions) {
        if (xFull > frameBoltX0 + 1e-4 && xFull < frameBoltX1 - 1e-4) {
          const lx = cleanCoord(built.boltStartLocalX + (xFull - frameBoltX0));
          segHoles.push(
            createHolePolylineFromSpec(lx, yBolt, bodySpec, flatHoleRot, 'hole-body'),
          );
        }
      }
    }

    const localRivetXs: number[] = [];
    for (const rxFull of innerRivetFullPositions) {
      if (rxFull > frameBoltX0 + 1e-4 && rxFull < frameBoltX1 - 1e-4) {
        const lx = cleanCoord(built.boltStartLocalX + (rxFull - frameBoltX0));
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

    const segTag = innerSegBoltLengths.length > 1 ? `${rawBaseTag}-${segIdx + 1}` : rawBaseTag;
    const pdfLabelPos = computeSafePdfLabelPosOnWingA(
      built.wingALeftX,
      built.wingARightX,
      yB1,
      A,
      localRivetXs,
      params.rivet.diameter,
    );

    let marks: Polyline2D[] = [];
    let markText: string | undefined;
    if (markEnabled) {
      markText = segTag;
      const mW = measureTxtMarkWidth(markText, markHeight);
      const safeX = computeSafeMarkXOnWingA({
        wingALeftX: built.wingALeftX,
        wingARightX: built.wingARightX,
        markWidth: mW,
        rivetXs: localRivetXs,
        rivetDiameter: params.rivet.diameter,
        preferredOffset: markPreferredOffset,
        minHoleGap: 5,
      });
      if (safeX !== null) {
        const markY = yB1 + (A - markHeight) / 2;
        marks = buildTxtMarkPolylines(markText, safeX, markY, markHeight);
      }
    }

    // Dim cho thanh lọt lòng #2 (dưới cùng)
    const segDims: Dimension2D[] = [];
    if (innerSegBoltLengths.length === 1) {
      if (mode === 'inward') {
        const notch = Math.max(0, B - t);
        const Q_A = built.totalWidth;
        segDims.push(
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
        const ear = built.notchLeft;
        const totalG = built.totalWidth;
        segDims.push(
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
        segDims.push(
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
    } else {
      // Thanh lọt lòng chia nhiều đoạn (L lọt lòng)
      segDims.push({
        kind: 'linear',
        p1: { x: 0, y: 0 },
        p2: { x: built.totalWidth, y: 0 },
        angle: 0,
        offset: -26,
        label: formatCleanNumber(built.totalWidth),
      });
      if (hasRightEnd) {
        segDims.push({
          kind: 'linear',
          p1: { x: built.totalWidth, y: 0 },
          p2: { x: built.totalWidth, y: yA1 },
          angle: 90,
          offset: 24,
          label: formatCleanNumber(blankH),
        });
      }
    }

    innerTemplateSegments.push({
      segIdx,
      segLen: built.totalWidth,
      contour: built.contour,
      holes: segHoles,
      marks,
      markText,
      pdfLabel: segTag,
      pdfLabelPos,
      bendGuides: built.bendGuides,
      dimensions: segDims,
    });
  });

  // Tập hợp danh sách chi tiết phôi CNC: 2 hàng Cạnh phủ + 2 hàng Cạnh lọt lòng
  const cncParts: FlatPart2D[] = [];
  for (let barCopy = 1; barCopy <= 2; barCopy++) {
    for (const seg of outerTemplateSegments) {
      const segSuffix = outerTemplateSegments.length > 1 ? ` · Đ${seg.segIdx + 1}` : '';
      cncParts.push({
        id: `outer-${barCopy}-seg-${seg.segIdx + 1}`,
        label: `Cạnh phủ #${barCopy}${segSuffix}`,
        quantity: 1,
        width: seg.segLen,
        height: blankH,
        contours: [seg.contour],
        holes: seg.holes,
        marks: seg.marks,
        markText: seg.markText,
        pdfLabel: seg.pdfLabel,
        pdfLabelPos: seg.pdfLabelPos,
        nestingKind: 'rect-bar',
        bendGuides: seg.bendGuides,
        dimensions: barCopy === 1 ? seg.dimensions : [],
      });
    }
  }

  for (let barCopy = 1; barCopy <= 2; barCopy++) {
    for (const seg of innerTemplateSegments) {
      const segSuffix = innerTemplateSegments.length > 1 ? ` · Đ${seg.segIdx + 1}` : '';
      cncParts.push({
        id: `inner-${barCopy}-seg-${seg.segIdx + 1}`,
        label: `Cạnh lọt lòng #${barCopy}${segSuffix}`,
        quantity: 1,
        width: seg.segLen,
        height: blankH,
        contours: [seg.contour],
        holes: seg.holes,
        marks: seg.marks,
        markText: seg.markText,
        pdfLabel: seg.pdfLabel,
        pdfLabelPos: seg.pdfLabelPos,
        nestingKind: 'rect-bar',
        bendGuides: seg.bendGuides,
        dimensions: barCopy === 2 ? seg.dimensions : [],
      });
    }
  }

  // =========================================================================
  // 5. DỰNG BẢN VẼ ĐỘT 2D / PDF (xoay 4 lỗ góc ĐÚNG theo thanh cạnh phủ!)
  // =========================================================================
  const placedHoles: PlacedHole2D[] = [];
  const dLo = dims.holeEdgeOffset;

  if (params.holes.enabled) {
    // 4 lỗ góc luôn xoay dọc theo Cạnh phủ:
    // - !effectiveSwap (L cạnh phủ): nằm trên thanh ngang L -> rotationRad = 0
    // - effectiveSwap (W cạnh phủ): nằm trên thanh đứng W -> rotationRad = Math.PI / 2
    if (isCornerHolesOnly || !params.holes.skipCornerHoles) {
      const cornerRot = effectiveSwap ? Math.PI / 2 : 0;
      const cornerXs = effectiveSwap ? [dLo, dims.L_CAD - dLo] : distL.cornerPositions;
      const cornerYs = effectiveSwap ? distW.cornerPositions : [dLo, dims.W_CAD - dLo];
      for (const cx of cornerXs) {
        for (const cy of cornerYs) {
          placedHoles.push({ cx, cy, spec: cornerSpec, rotationRad: cornerRot, role: 'corner' });
        }
      }
    }

    // Lỗ thân cạnh ngang L (luôn nằm ngang 0 rad)
    for (const bx of distL.bodyPositions) {
      placedHoles.push({ cx: bx, cy: dLo, spec: bodySpec, rotationRad: 0, role: 'body' });
      placedHoles.push({
        cx: bx,
        cy: dims.W_CAD - dLo,
        spec: bodySpec,
        rotationRad: 0,
        role: 'body',
      });
    }

    // Lỗ thân cạnh đứng W (luôn nằm dọc Math.PI / 2 rad)
    for (const by of distW.bodyPositions) {
      placedHoles.push({ cx: dLo, cy: by, spec: bodySpec, rotationRad: Math.PI / 2, role: 'body' });
      placedHoles.push({
        cx: dims.L_CAD - dLo,
        cy: by,
        spec: bodySpec,
        rotationRad: Math.PI / 2,
        role: 'body',
      });
    }
  }

  const totalBoltHoles = placedHoles.length;
  const totalRivetHoles = 2 * outerRivetPositions.length + 2 * innerRivetFullPositions.length;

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
    outerBarAxis: outerAxis.outerIsL ? 'L' : 'W',
    holesEnabled: params.holes.enabled,
    ...(isCornerHolesOnly ? { cornerHolesOnly: true } : {}),
    holes: placedHoles,
    topHoleXs: distL.allPositions,
    leftHoleYs: distW.allPositions,
    topSteps: distL.steps,
    leftSteps: distW.steps,
    moduleLengths: isSplitL ? activeSplitLengthsL : undefined,
    moduleCutXs: isSplitL ? moduleCutXs : undefined,
    moduleLengthsW: isSplitW ? activeSplitLengthsW : undefined,
    moduleCutYs: isSplitW ? moduleCutYs : undefined,
    isUFlange: isU,
    lipG,
    closedCorners,
    rivetSummary,
  };

  // =========================================================================
  // 6. THỐNG KÊ LỖ THEO TỪNG THANH (CÁCH B) CHO BẢN VẼ PDF ĐỘT
  // =========================================================================
  const barLCornerCount =
    params.holes.enabled && !effectiveSwap && (isCornerHolesOnly || !params.holes.skipCornerHoles)
      ? distL.cornerPositions.length
      : 0;
  const barLBodyCount = params.holes.enabled ? distL.bodyPositions.length : 0;
  const barWCornerCount =
    params.holes.enabled && effectiveSwap && (isCornerHolesOnly || !params.holes.skipCornerHoles)
      ? distW.cornerPositions.length
      : 0;
  const barWBodyCount = params.holes.enabled ? distW.bodyPositions.length : 0;
  const outerCornerCount = effectiveSwap ? barWCornerCount : barLCornerCount;

  const longIsL = L >= W;
  const longCorner = longIsL ? barLCornerCount : barWCornerCount;
  const longBody = longIsL ? barLBodyCount : barWBodyCount;
  const shortCorner = longIsL ? barWCornerCount : barLCornerCount;
  const shortBody = longIsL ? barWBodyCount : barLBodyCount;

  const cornerDiffers =
    !isCornerHolesOnly &&
    params.holes.independentCornerHoles &&
    !areHoleSpecsEqual(cornerSpec, bodySpec);
  const ovalPresets = ctx?.settings ? getDynamicOvalPresets(ctx.settings) : undefined;
  const bodyBoltTag = formatHoleBoltTag(bodySpec, ovalPresets);
  const cornerBoltTag = formatHoleBoltTag(cornerSpec, ovalPresets);

  const formatBarHoleCount = (bodyCnt: number, cornerCnt: number): string => {
    if (bodyCnt + cornerCnt === 0) return '0 lỗ';
    if (cornerDiffers && cornerCnt > 0) {
      if (bodyCnt === 0) return `${cornerCnt} lỗ góc ${cornerBoltTag}`;
      return `${bodyCnt} lỗ ${bodyBoltTag} + ${cornerCnt} lỗ góc ${cornerBoltTag}`;
    }
    return `${bodyCnt + cornerCnt} lỗ ${bodyBoltTag}`;
  };

  const ductLipMm = getSimulatedDuctLipMm(flangeType, ductType, orientation, A, B);
  const specCode = isU
    ? `U${A}×${B}×${lipG}`
    : isV80x30
      ? 'V80×30'
      : `V${A}×${B}`;

  const titlePrefix = isU
    ? 'Bích U'
    : isV8
      ? 'Bích V8'
      : flangeType === 'bich-v-tuy-chon'
        ? 'Bích V Tự Chọn'
        : 'Bích V';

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
      { label: 'KT:', value: `${formatCleanNumber(L)} × ${formatCleanNumber(W)}`, bold: true, tier: 'primary' },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      {
        label: isU ? 'Loại U:' : 'Loại V:',
        value: `${specCode} dày ${formatCleanNumber(t)}mm`,
        bold: true,
        tier: 'primary',
      },
    );

    if (!isU) {
      const vMatPdf = getVMaterialPdfValue(meta);
      if (vMatPdf) {
        lines.push({ label: V_MATERIAL_PDF_LABEL, value: vMatPdf, bold: true, tier: 'primary' });
      }
    }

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
        value: `${splitPlanL.count} đoạn (${activeSplitLengthsL.map((l) => formatCleanNumber(l, 1)).join(' + ')})`,
        tier: 'normal',
      });
    }

    if (isSplitW) {
      lines.push({
        label: 'Chia W:',
        value: `${splitPlanW.count} đoạn (${activeSplitLengthsW.map((w) => formatCleanNumber(w, 1)).join(' + ')})`,
        tier: 'normal',
      });
    }

    if (!params.holes.enabled) {
      lines.push({ label: 'Lỗ:', value: 'Không đột lỗ', bold: true, tier: 'normal' });
    } else if (isCornerHolesOnly) {
      const outerHoleTxt =
        outerCornerCount > 0 ? `${formatBarHoleCount(0, outerCornerCount)}/thanh` : '0 lỗ';
      lines.push(
        { label: 'Cạnh phủ:', value: outerHoleTxt, bold: true, tier: 'normal' },
        { label: 'Cạnh lọt lòng:', value: '0 lỗ', tier: 'normal' },
        { label: 'Ghi chú lỗ:', value: '(Chỉ có lỗ góc)', bold: true, tier: 'normal' },
      );
    } else {
      lines.push(
        { label: 'Thanh dài:', value: formatBarHoleCount(longBody, longCorner), bold: true, tier: 'normal' },
        { label: 'Thanh ngắn:', value: formatBarHoleCount(shortBody, shortCorner), tier: 'normal' },
      );
      if (params.holes.mode === 'center-one') {
        lines.push({ label: 'Chia lỗ:', value: '1 lỗ giữa mỗi cạnh', tier: 'normal' });
      }
      if (params.holes.skipCornerHoles) {
        lines.push({ label: 'Ghi chú lỗ:', value: 'Bỏ 4 lỗ góc', tier: 'normal' });
      }
    }

    lines.push({
      label: 'Gia Công:',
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
      title: `${titlePrefix} ${specCode} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `Cạnh phủ ${formatCleanNumber(dims.L_CAD)} × ${formatCleanNumber(dims.W_CAD)} · Cạnh lọt lòng ${formatCleanNumber(dims.L_in)} × ${formatCleanNumber(dims.W_in)} mm`,
      blankSizeText:
        isSplitL && isSplitW
          ? `Phôi rộng ${formatCleanNumber(blankH)} mm · Chia ${splitPlanL.count}L × ${splitPlanW.count}W`
          : isSplitL
            ? `Phôi rộng ${formatCleanNumber(blankH)} mm · Chia ${splitPlanL.count} đoạn L`
            : isSplitW
              ? `Phôi rộng ${formatCleanNumber(blankH)} mm · Chia ${splitPlanW.count} đoạn W`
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
        outerBarSpan: P,
        outerBarLength: P,
        innerBarLength: Q_in,
        effectiveSwapOuterBars: effectiveSwap,
        outerBarAxis: outerAxis.outerIsL ? 'L' : 'W',
        resolvedOuterSide: outerAxis.resolvedSide,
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
        longBarHoleCount: longBody + longCorner,
        shortBarHoleCount: shortBody + shortCorner,
        lipG,
        closedCorners,
        holesEnabled: params.holes.enabled,
        moduleCount: splitPlanL.count,
        moduleCountW: splitPlanW.count,
        moduleOffsetNote: splitPlanL.offsetNote ?? '',
        moduleWOffsetNote: splitPlanW.offsetNote ?? '',
        droppedBoltHolesCount: (droppedBoltHolesPerEdgeL + droppedBoltHolesPerEdgeW) * 2,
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

// ============================================================================
// HELPER TÍNH CHUỖI DIM LỖ ĐỘNG THEO CẠNH PHỦ / CẠNH LỌT LÒNG (2D & PDF ĐỘT)
// ============================================================================

export type HoleDimAnchorKind = 'outer-edge' | 'inner-seam' | 'hole';

export interface AxisHoleDimSegment {
  from: number;
  to: number;
  value: number;
  kind: 'start-edge' | 'step' | 'end-edge';
  fromAnchor: HoleDimAnchorKind;
  toAnchor: HoleDimAnchorKind;
}

export interface AxisHoleDimChain {
  axis: 'L' | 'W';
  role: 'outer' | 'inner';
  holePositions: number[];
  startEdge: AxisHoleDimSegment | null;
  endEdge: AxisHoleDimSegment | null;
  steps: AxisHoleDimSegment[];
  hasDims: boolean;
}

export interface RectHoleDimPlan {
  outerAxis: 'L' | 'W';
  top: AxisHoleDimChain;
  left: AxisHoleDimChain;
}

function uniqueSortedCoords(values: number[], eps = 1e-3): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - out[out.length - 1] > eps) {
      out.push(sorted[i]);
    }
  }
  return out;
}

function buildAxisHoleDimChain(args: {
  axis: 'L' | 'W';
  role: 'outer' | 'inner';
  barStart: number;
  barEnd: number;
  holePositions: number[];
  cornerHolesOnly: boolean;
}): AxisHoleDimChain {
  const { axis, role, barStart, barEnd, holePositions, cornerHolesOnly } = args;
  const sorted = uniqueSortedCoords(holePositions);
  if (sorted.length === 0) {
    return {
      axis,
      role,
      holePositions: [],
      startEdge: null,
      endEdge: null,
      steps: [],
      hasDims: false,
    };
  }

  const edgeAnchor: HoleDimAnchorKind = role === 'outer' ? 'outer-edge' : 'inner-seam';
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const startEdge: AxisHoleDimSegment | null =
    first - barStart > 0.1
      ? {
          from: barStart,
          to: first,
          value: cleanCoord(first - barStart),
          kind: 'start-edge',
          fromAnchor: edgeAnchor,
          toAnchor: 'hole',
        }
      : null;

  const endEdge: AxisHoleDimSegment | null =
    barEnd - last > 0.1
      ? {
          from: last,
          to: barEnd,
          value: cleanCoord(barEnd - last),
          kind: 'end-edge',
          fromAnchor: 'hole',
          toAnchor: edgeAnchor,
        }
      : null;

  const steps: AxisHoleDimSegment[] = [];
  if (!cornerHolesOnly) {
    for (let i = 0; i < sorted.length - 1; i++) {
      const val = cleanCoord(sorted[i + 1] - sorted[i]);
      if (val > 0.1) {
        steps.push({
          from: sorted[i],
          to: sorted[i + 1],
          value: val,
          kind: 'step',
          fromAnchor: 'hole',
          toAnchor: 'hole',
        });
      }
    }
  }

  return {
    axis,
    role,
    holePositions: sorted,
    startEdge,
    endEdge,
    steps,
    hasDims: Boolean(startEdge || endEdge || steps.length > 0),
  };
}

/**
 * Tính chuỗi DIM lỗ đồng bộ cho Bản Vẽ 2D & PDF Đột theo đúng vai trò từng thanh:
 * - Cạnh phủ: gióng từ mép ngoài [0, outerSpan] -> tâm lỗ góc (hoặc lỗ đầu khi Bỏ 4 lỗ góc) + các bước lỗ ở giữa.
 * - Cạnh lọt lòng: chỉ tính lỗ thuộc chính thanh lọt lòng (bỏ hoàn toàn lỗ góc), gióng từ 2 mép đầu thanh [wingB, outerSpan - wingB] -> lỗ đầu/cuối + các bước giữa.
 */
export function buildRectHoleDimPlan(drawing: RectPunchDrawing): RectHoleDimPlan {
  const outerAxis: 'L' | 'W' = drawing.outerBarAxis ?? 'L';
  const cornerHolesOnly = Boolean(drawing.cornerHolesOnly);
  const B = drawing.wingB;

  if (!drawing.holesEnabled || drawing.holes.length === 0) {
    return {
      outerAxis,
      top: buildAxisHoleDimChain({
        axis: 'L',
        role: outerAxis === 'L' ? 'outer' : 'inner',
        barStart: outerAxis === 'L' ? 0 : B,
        barEnd: outerAxis === 'L' ? drawing.outerW : drawing.outerW - B,
        holePositions: [],
        cornerHolesOnly,
      }),
      left: buildAxisHoleDimChain({
        axis: 'W',
        role: outerAxis === 'W' ? 'outer' : 'inner',
        barStart: outerAxis === 'W' ? 0 : B,
        barEnd: outerAxis === 'W' ? drawing.outerH : drawing.outerH - B,
        holePositions: [],
        cornerHolesOnly,
      }),
    };
  }

  const cornerXs: number[] = [];
  const cornerYs: number[] = [];
  const bodyXs: number[] = [];
  const bodyYs: number[] = [];

  for (const h of drawing.holes) {
    if (h.role === 'corner') {
      cornerXs.push(h.cx);
      cornerYs.push(h.cy);
    } else if (h.role === 'body') {
      // Lỗ thân cạnh ngang L đặt ở rotationRad = 0; cạnh đứng W đặt ở rotationRad = Math.PI / 2
      if (Math.abs(h.rotationRad) < 0.2) {
        bodyXs.push(h.cx);
      } else {
        bodyYs.push(h.cy);
      }
    }
  }

  const topIsOuter = outerAxis === 'L';
  const topHolePositions = topIsOuter ? [...cornerXs, ...bodyXs] : bodyXs;
  const leftHolePositions = topIsOuter ? bodyYs : [...cornerYs, ...bodyYs];

  return {
    outerAxis,
    top: buildAxisHoleDimChain({
      axis: 'L',
      role: topIsOuter ? 'outer' : 'inner',
      barStart: topIsOuter ? 0 : B,
      barEnd: topIsOuter ? drawing.outerW : drawing.outerW - B,
      holePositions: topHolePositions,
      cornerHolesOnly,
    }),
    left: buildAxisHoleDimChain({
      axis: 'W',
      role: topIsOuter ? 'inner' : 'outer',
      barStart: topIsOuter ? B : 0,
      barEnd: topIsOuter ? drawing.outerH - B : drawing.outerH,
      holePositions: leftHolePositions,
      cornerHolesOnly,
    }),
  };
}

