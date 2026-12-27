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
  hasActiveCustomEdgeHoles,
  validateOvalSpec,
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
import { createDefaultEndChamfer } from './standaloneBarBase';
import type {
  BendNotchConfig,
  BichUParams,
  BichVParams,
  ComputeContext,
  ComputedFlangeResult,
  CustomFreeHole,
  Dimension2D,
  EdgeRuleHoleConfig,
  FlatPart2D,
  FlangeItemMeta,
  GlobalSettings,
  HoleSpec,
  InfoBlockLine,
  PlacedHole2D,
  Polyline2D,
  RectBoltHoleConfig,
  RectEdgeKey,
  RectFlangeId,
  RectGeometryMode,
  RectPunchDrawing,
  StandaloneBarNotch,
  ThanhVUParams,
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

export const RECT_EDGE_LABELS: Record<RectEdgeKey, string> = {
  top: 'Trên',
  bottom: 'Dưới',
  left: 'Trái',
  right: 'Phải',
};

export interface ResolvedEdgeHole {
  pos: number;
  role: 'corner' | 'body';
  spec: HoleSpec;
  edgeOffsetY: number;
}

export interface ResolvedEdgeHolesResult {
  edge: RectEdgeKey;
  axis: 'L' | 'W';
  role: 'outer' | 'inner';
  barStart: number;
  barEnd: number;
  holes: ResolvedEdgeHole[];
  cornerCount: number;
  bodyCount: number;
  allPositions: number[];
  steps: number[];
  firstStepFromCorner: number | null;
  edgeFromInner: number | null;
  droppedByModuleCount: number;
  warnings: ValidationMessage[];
  isCustom: boolean;
}

export interface ResolvedFourEdgesHoles {
  top: ResolvedEdgeHolesResult;
  bottom: ResolvedEdgeHolesResult;
  left: ResolvedEdgeHolesResult;
  right: ResolvedEdgeHolesResult;
  hasCustom: boolean;
  topBottomEqual: boolean;
  leftRightEqual: boolean;
  warnings: ValidationMessage[];
}

function areResolvedEdgesEqual(a: ResolvedEdgeHolesResult, b: ResolvedEdgeHolesResult): boolean {
  if (a.holes.length !== b.holes.length) return false;
  for (let i = 0; i < a.holes.length; i++) {
    const ha = a.holes[i];
    const hb = b.holes[i];
    if (Math.abs(ha.pos - hb.pos) > 0.05) return false;
    if (Math.abs(ha.edgeOffsetY - hb.edgeOffsetY) > 0.05) return false;
    if (ha.role !== hb.role) return false;
    if (!areHoleSpecsEqual(ha.spec, hb.spec)) return false;
  }
  return true;
}

function ruleToBoltConfig(rule: EdgeRuleHoleConfig): RectBoltHoleConfig {
  return {
    enabled: rule.enabled,
    mode: rule.mode,
    customStep: rule.customStep,
    edgeMin: rule.edgeMin,
    edgeMax: rule.edgeMax,
    skipCornerHoles: rule.skipCornerHoles,
    cornerHolesOnly: rule.cornerHolesOnly,
    independentCornerHoles: rule.independentCornerHoles,
    cornerHole: rule.cornerHole,
    bodyHole: rule.bodyHole,
  };
}

/**
 * Bộ giải lỗ thống nhất cho cả 4 cạnh (Trên / Dưới / Trái / Phải) — dùng chung cho
 * Phôi 2D CNC, Bản Vẽ 2D, 3D và PDF Đột để đảm bảo đồng bộ tuyệt đối 100%.
 */
export function resolveRectFourEdgesHoles(args: {
  L_CAD: number;
  W_CAD: number;
  wingB: number;
  defaultHoleEdgeOffset: number;
  holes: RectBoltHoleConfig;
  effectiveSwap: boolean;
  moduleCutXs: number[];
  moduleCutYs: number[];
  standardMaxStep?: number;
}): ResolvedFourEdgesHoles {
  const {
    L_CAD,
    W_CAD,
    wingB: B,
    defaultHoleEdgeOffset,
    holes,
    effectiveSwap,
    moduleCutXs,
    moduleCutYs,
    standardMaxStep = 150,
  } = args;

  const hasCustom = hasActiveCustomEdgeHoles(holes);
  const clampEdgeY = (val: number | null | undefined): number => {
    const raw = val !== null && val !== undefined && Number.isFinite(val) ? val : defaultHoleEdgeOffset;
    return cleanCoord(Math.max(2, Math.min(Math.max(2, B - 2), raw)));
  };

  const resolveFromRule = (
    edge: RectEdgeKey,
    axis: 'L' | 'W',
    role: 'outer' | 'inner',
    cfg: RectBoltHoleConfig,
    edgeOffsetY: number,
    isCustom: boolean,
    axisLabel: string,
  ): ResolvedEdgeHolesResult => {
    const K_CAD = axis === 'L' ? L_CAD : W_CAD;
    const barStart = role === 'outer' ? 0 : B;
    const barEnd = role === 'outer' ? K_CAD : K_CAD - B;
    const cuts = axis === 'L' ? moduleCutXs : moduleCutYs;
    const isSplit = cuts.length > 0;

    const rawDist = computeEdgeHoleDistribution({
      K_CAD,
      wingB: B,
      holeEdgeOffset: edgeOffsetY,
      config: cfg,
      axisLabel,
      standardMaxStep,
      barRole: role,
    });

    const cornerSpec = getEffectiveCornerHoleSpec(cfg);
    const bodySpec = cfg.bodyHole;
    const cornerHalfX = holeHalfExtentAlongBar(cornerSpec);
    const bodyHalfX = holeHalfExtentAlongBar(bodySpec);
    const isCornerOnly = cfg.cornerHolesOnly === true;

    let dropped = 0;
    const resolved: ResolvedEdgeHole[] = [];

    if (cfg.enabled) {
      if (role === 'outer') {
        for (const cx of rawDist.cornerPositions) {
          if (isSplit && isNearModuleCut(cx, cornerHalfX, cuts, 5)) {
            dropped++;
            continue;
          }
          resolved.push({
            pos: cleanCoord(cx),
            role: 'corner',
            spec: { ...cornerSpec },
            edgeOffsetY,
          });
        }
      }

      if (!isCornerOnly) {
        for (const bx of rawDist.bodyPositions) {
          if (role === 'inner' && (bx <= barStart + 1e-4 || bx >= barEnd - 1e-4)) {
            continue;
          }
          if (
            role === 'outer' &&
            resolved.some((h) => h.role === 'corner' && Math.abs(h.pos - bx) < 0.5)
          ) {
            continue;
          }
          if (isSplit && isNearModuleCut(bx, bodyHalfX, cuts, 5)) {
            dropped++;
            continue;
          }
          resolved.push({
            pos: cleanCoord(bx),
            role: 'body',
            spec: { ...bodySpec },
            edgeOffsetY,
          });
        }
      }
    }

    resolved.sort((a, b) => a.pos - b.pos);
    const cornerCount = resolved.filter((h) => h.role === 'corner').length;
    const bodyCount = resolved.length - cornerCount;
    const allPositions = resolved.map((h) => h.pos);
    const steps: number[] = [];
    if (!isCornerOnly) {
      for (let i = 0; i < allPositions.length - 1; i++) {
        steps.push(cleanCoord(allPositions[i + 1] - allPositions[i]));
      }
    }

    return {
      edge,
      axis,
      role,
      barStart,
      barEnd,
      holes: resolved,
      cornerCount,
      bodyCount,
      allPositions,
      steps,
      firstStepFromCorner: rawDist.firstStepFromCorner,
      edgeFromInner: rawDist.edgeFromInner,
      droppedByModuleCount: dropped,
      warnings: [...rawDist.warnings],
      isCustom,
    };
  };

  const resolveFreeEdge = (
    edge: RectEdgeKey,
    axis: 'L' | 'W',
    role: 'outer' | 'inner',
  ): ResolvedEdgeHolesResult => {
    const K_CAD = axis === 'L' ? L_CAD : W_CAD;
    const barStart = role === 'outer' ? 0 : B;
    const barEnd = role === 'outer' ? K_CAD : K_CAD - B;
    const cuts = axis === 'L' ? moduleCutXs : moduleCutYs;
    const isSplit = cuts.length > 0;
    const ov = holes.customEdgeHoles?.[edge];
    const freeList = ov?.freeHoles ?? [];
    const warnings: ValidationMessage[] = [];
    let dropped = 0;

    const resolved: ResolvedEdgeHole[] = [];
    if (holes.enabled) {
      for (const fh of freeList) {
        if (!Number.isFinite(fh.pos)) continue;
        const halfX = holeHalfExtentAlongBar(fh.spec);
        const yOff = clampEdgeY(fh.edgeOffsetY);
        if (fh.pos - halfX < barStart + 0.5 || fh.pos + halfX > barEnd - 0.5) {
          warnings.push({
            severity: 'warning',
            code: `FREE_HOLE_NEAR_EDGE_${edge}`,
            message: `Cạnh ${RECT_EDGE_LABELS[edge]}: lỗ tại ${formatCleanNumber(fh.pos, 1)} mm quá sát hoặc vượt biên thanh [${formatCleanNumber(barStart)}..${formatCleanNumber(barEnd)}].`,
          });
        }
        if (fh.pos <= barStart + 0.5 || fh.pos >= barEnd - 0.5) {
          continue;
        }
        if (isSplit && isNearModuleCut(fh.pos, halfX, cuts, 5)) {
          dropped++;
          continue;
        }
        resolved.push({
          pos: cleanCoord(fh.pos),
          role: role === 'outer' ? fh.role : 'body',
          spec: { ...fh.spec },
          edgeOffsetY: yOff,
        });
      }
    }

    resolved.sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < resolved.length - 1; i++) {
      const gap =
        resolved[i + 1].pos -
        resolved[i].pos -
        holeHalfExtentAlongBar(resolved[i].spec) -
        holeHalfExtentAlongBar(resolved[i + 1].spec);
      if (gap < 2) {
        warnings.push({
          severity: 'error',
          code: `FREE_HOLE_OVERLAP_${edge}`,
          message: `Cạnh ${RECT_EDGE_LABELS[edge]}: 2 lỗ tại ${formatCleanNumber(resolved[i].pos, 1)} & ${formatCleanNumber(resolved[i + 1].pos, 1)} mm bị chồng hoặc quá sát (< 2 mm).`,
        });
        break;
      }
    }

    const cornerCount = resolved.filter((h) => h.role === 'corner').length;
    const bodyCount = resolved.length - cornerCount;
    const allPositions = resolved.map((h) => h.pos);
    const steps: number[] = [];
    for (let i = 0; i < allPositions.length - 1; i++) {
      steps.push(cleanCoord(allPositions[i + 1] - allPositions[i]));
    }

    return {
      edge,
      axis,
      role,
      barStart,
      barEnd,
      holes: resolved,
      cornerCount,
      bodyCount,
      allPositions,
      steps,
      firstStepFromCorner: steps.length > 0 ? steps[0] : null,
      edgeFromInner: allPositions.length > 0 ? cleanCoord(allPositions[0] - barStart) : null,
      droppedByModuleCount: dropped,
      warnings,
      isCustom: true,
    };
  };

  // Nhánh chuẩn (không tùy chỉnh cạnh): tính đúng 1 lần mỗi trục L/W và khóa tim lỗ an toàn trong biên cánh B
  const safeDefaultEdgeY = clampEdgeY(defaultHoleEdgeOffset);
  const baseL = resolveFromRule(
    'top',
    'L',
    effectiveSwap ? 'inner' : 'outer',
    holes,
    safeDefaultEdgeY,
    false,
    'L',
  );
  const baseW = resolveFromRule(
    'left',
    'W',
    effectiveSwap ? 'outer' : 'inner',
    holes,
    safeDefaultEdgeY,
    false,
    'W',
  );

  const resolveOneEdge = (edge: RectEdgeKey): ResolvedEdgeHolesResult => {
    const axis: 'L' | 'W' = edge === 'top' || edge === 'bottom' ? 'L' : 'W';
    const role: 'outer' | 'inner' =
      (axis === 'L' && !effectiveSwap) || (axis === 'W' && effectiveSwap) ? 'outer' : 'inner';
    const ov = holes.customEdgeHoles?.[edge];
    if (!ov || ov.mode === 'inherit') {
      const base = axis === 'L' ? baseL : baseW;
      return {
        ...base,
        edge,
        holes: base.holes.map((h) => ({ ...h, spec: { ...h.spec } })),
        warnings: edge === 'top' || edge === 'left' ? [...base.warnings] : [],
      };
    }
    if (ov.mode === 'free') {
      return resolveFreeEdge(edge, axis, role);
    }
    if (ov.mode === 'rule' && ov.rule) {
      const yOff = clampEdgeY(ov.rule.holeEdgeOffset);
      const effectiveRuleCfg: RectBoltHoleConfig = {
        ...ruleToBoltConfig(ov.rule),
        enabled: holes.enabled && ov.rule.enabled,
      };
      return resolveFromRule(
        edge,
        axis,
        role,
        effectiveRuleCfg,
        yOff,
        true,
        RECT_EDGE_LABELS[edge],
      );
    }
    const base = axis === 'L' ? baseL : baseW;
    return { ...base, edge, warnings: [] };
  };

  const top = resolveOneEdge('top');
  const bottom = resolveOneEdge('bottom');
  const left = resolveOneEdge('left');
  const right = resolveOneEdge('right');

  const allWarnings: ValidationMessage[] = [
    ...top.warnings,
    ...bottom.warnings,
    ...left.warnings,
    ...right.warnings,
  ];

  return {
    top,
    bottom,
    left,
    right,
    hasCustom,
    topBottomEqual: areResolvedEdgesEqual(top, bottom),
    leftRightEqual: areResolvedEdgesEqual(left, right),
    warnings: allWarnings,
  };
}

/** Dựng biên CCW cho 1 đoạn thanh phủ bì (nguyên thanh hoặc 1 mảnh khi chia module chiều L ở chế độ L phủ bì) */
function buildOuterBarSegmentContour(args: {
  segLen: number;
  hasLeftEnd: boolean;
  hasRightEnd: boolean;
  mode: RectGeometryMode;
  isU: boolean;
  lipG: number;
  closedCorners: boolean;
  wingB: number;
  wingA: number;
  outerInsertNotch: number;
  outwardWrapChamfer: number;
  bendNotch: BendNotchConfig;
}): {
  contour: Polyline2D;
  totalWidth: number;
  boltStartLocalX: number;
  earLeft: number;
  earRight: number;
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
    closedCorners,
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

  // Bích U Quay Ngoài + Kín 4 góc ngoài: tai gờ bẻ G × B nhô ra tại 2 đầu mút ngắn vùng Cánh lỗ B
  // (chỉ ở 2 đầu mút ngoài cùng khi chia module, không có ở mối ghép giữa)
  const hasClosedOuterLipTabs = isU && mode === 'outward-insert' && closedCorners && lipG > 0;
  const earLeft = hasClosedOuterLipTabs && hasLeftEnd ? cleanCoord(lipG) : 0;
  const earRight = hasClosedOuterLipTabs && hasRightEnd ? cleanCoord(lipG) : 0;
  const x0 = earLeft;
  const x1 = cleanCoord(earLeft + segLen);
  const totalWidth = cleanCoord(earLeft + segLen + earRight);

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
    verts.push({ x: x0, y: 0 }, { x: x1, y: 0 });
  }

  let wingALeftX = x0;
  let wingARightX = x1;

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
    wingALeftX = cleanCoord(x0 + nL);
    wingARightX = cleanCoord(x1 - nR);

    const notchEnabled = Boolean(bendNotch?.enabled);
    const notchHalfW = Math.max(0.2, bendNotch?.width ?? 1.0) / 2;
    const notchDepth = Math.max(0.2, bendNotch?.depth ?? 2.0);
    const canNotchVerticalTab = (earLen: number, insetLen: number) =>
      notchEnabled &&
      earLen > notchHalfW + 0.15 &&
      insetLen > notchHalfW + 0.15 &&
      B > notchDepth + 0.2;

    // Đầu phải (đi lên từ (x1, 0) tới đỉnh phải cánh ôm A)
    if (earRight > 0) {
      // Chừa góc cắt vuông G × G giao gờ dọc (đầu dưới KHÔNG khấu) -> tai gờ G × B (yB0..yB1) -> tránh vùng khấu cánh ôm A
      verts.push(
        { x: x1, y: cleanCoord(yB0) },
        { x: cleanCoord(x1 + earRight), y: cleanCoord(yB0) },
        { x: cleanCoord(x1 + earRight), y: cleanCoord(yB1) },
      );
      if (nR > 0.2) {
        if (canNotchVerticalTab(earRight, nR)) {
          // Khấu Chấn chữ V 1.0×2.0 mm trên mép ngang trên y=yB1 dọc tim đường chấn dọc x=x1
          verts.push(
            { x: cleanCoord(x1 + notchHalfW), y: cleanCoord(yB1) },
            { x: x1, y: cleanCoord(yB1 - notchDepth) },
            { x: cleanCoord(x1 - notchHalfW), y: cleanCoord(yB1) },
          );
        }
        verts.push(
          { x: cleanCoord(x1 - nR), y: cleanCoord(yB1) },
          { x: cleanCoord(x1 - nR), y: cleanCoord(yA1) },
        );
      } else {
        verts.push(
          { x: x1, y: cleanCoord(yB1) },
          { x: x1, y: cleanCoord(yA1) },
        );
      }
    } else if (nR > 0.2) {
      verts.push(
        { x: x1, y: cleanCoord(yB1) },
        { x: cleanCoord(x1 - nR), y: cleanCoord(yB1) },
        { x: cleanCoord(x1 - nR), y: cleanCoord(yA1) },
      );
    } else {
      verts.push({ x: x1, y: cleanCoord(yA1) });
    }

    // Đầu trái (đi từ đỉnh trái cánh ôm A xuống đóng về (x0, 0))
    if (earLeft > 0) {
      if (nL > 0.2) {
        verts.push(
          { x: cleanCoord(x0 + nL), y: cleanCoord(yA1) },
          { x: cleanCoord(x0 + nL), y: cleanCoord(yB1) },
        );
        if (canNotchVerticalTab(earLeft, nL)) {
          // Khấu Chấn chữ V 1.0×2.0 mm trên mép ngang trên y=yB1 dọc tim đường chấn dọc x=x0
          verts.push(
            { x: cleanCoord(x0 + notchHalfW), y: cleanCoord(yB1) },
            { x: x0, y: cleanCoord(yB1 - notchDepth) },
            { x: cleanCoord(x0 - notchHalfW), y: cleanCoord(yB1) },
          );
        }
      } else {
        verts.push(
          { x: x0, y: cleanCoord(yA1) },
          { x: x0, y: cleanCoord(yB1) },
        );
      }
      // Tai gờ trái G × B (x: 0..x0, y: yB0..yB1) -> góc cắt vuông G × G giao gờ dọc (đầu dưới KHÔNG khấu)
      verts.push(
        { x: 0, y: cleanCoord(yB1) },
        { x: 0, y: cleanCoord(yB0) },
        { x: x0, y: cleanCoord(yB0) },
      );
    } else if (nL > 0.2) {
      verts.push(
        { x: cleanCoord(x0 + nL), y: cleanCoord(yA1) },
        { x: cleanCoord(x0 + nL), y: cleanCoord(yB1) },
        { x: x0, y: cleanCoord(yB1) },
      );
    } else {
      verts.push({ x: x0, y: cleanCoord(yA1) });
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
      x1: mode === 'outward-insert' ? wingALeftX : x0,
      y1: yB1,
      x2: mode === 'outward-insert' ? wingARightX : x1,
      y2: yB1,
      label: 'Chấn B-A',
    },
  ];
  if (isU && lipG > 0) {
    const gx1 = notchGInwardU && hasLeftEnd ? Math.min(B, segLen / 2) : x0;
    const gx2 = notchGInwardU && hasRightEnd ? Math.max(segLen - B, segLen / 2) : x1;
    bendGuides.push({ x1: gx1, y1: yB0, x2: gx2, y2: yB0, label: 'Chấn G-B' });
    if (earLeft > 0) {
      bendGuides.push({ x1: x0, y1: yB0, x2: x0, y2: yB1, label: 'Chấn G đầu trái' });
    }
    if (earRight > 0) {
      bendGuides.push({ x1: x1, y1: yB0, x2: x1, y2: yB1, label: 'Chấn G đầu phải' });
    }
  }

  return {
    contour,
    totalWidth,
    boltStartLocalX: x0,
    earLeft,
    earRight,
    bendGuides,
    wingALeftX,
    wingARightX,
  };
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
  } else {
    // Tấm vuông trơn hoàn toàn (outward-wrap, outward-insert V8/EI/Bích U cả Hở & Kín 4 góc, hoặc đoạn giữa module)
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
  // 2. PHÂN BỐ LỖ ĐỘT 4 CẠNH ĐỘC LẬP (hỗ trợ center-out & customEdgeHoles?)
  // =========================================================================
  const fourEdges = resolveRectFourEdgesHoles({
    L_CAD: dims.L_CAD,
    W_CAD: dims.W_CAD,
    wingB: B,
    defaultHoleEdgeOffset: dims.holeEdgeOffset,
    holes: params.holes,
    effectiveSwap,
    moduleCutXs,
    moduleCutYs,
    standardMaxStep,
  });
  messages.push(...fourEdges.warnings);

  const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
  const bodySpec = params.holes.bodyHole;
  if (params.holes.enabled) {
    const bodyOvalWarn = validateOvalSpec(bodySpec, 'BODY', 'Lỗ thân');
    if (bodyOvalWarn) messages.push(bodyOvalWarn);
    if (params.holes.independentCornerHoles && !params.holes.skipCornerHoles && !params.holes.cornerHolesOnly) {
      const cornerOvalWarn = validateOvalSpec(cornerSpec, 'CORNER', 'Lỗ góc');
      if (cornerOvalWarn) messages.push(cornerOvalWarn);
    }
  }
  const isCornerHolesOnly = !fourEdges.hasCustom && params.holes.cornerHolesOnly === true;

  const droppedTotalL = fourEdges.top.droppedByModuleCount + fourEdges.bottom.droppedByModuleCount;
  const droppedTotalW = fourEdges.left.droppedByModuleCount + fourEdges.right.droppedByModuleCount;
  if (droppedTotalL > 0) {
    messages.push({
      severity: 'info',
      code: 'MODULE_HOLES_DROPPED',
      message: `Chia ${splitPlanL.count} đoạn chiều L: tự bỏ ${droppedTotalL} lỗ nằm cách vết cắt < 5 mm.`,
    });
  }
  if (droppedTotalW > 0) {
    messages.push({
      severity: 'info',
      code: 'MODULE_W_HOLES_DROPPED',
      message: `Chia ${splitPlanW.count} đoạn chiều W: tự bỏ ${droppedTotalW} lỗ nằm cách vết cắt < 5 mm.`,
    });
  }

  const outerEdge1 = effectiveSwap ? fourEdges.left : fourEdges.top;
  const outerEdge2 = effectiveSwap ? fourEdges.right : fourEdges.bottom;
  const innerEdge1 = effectiveSwap ? fourEdges.top : fourEdges.left;
  const innerEdge2 = effectiveSwap ? fourEdges.bottom : fourEdges.right;
  const outerPairEqual = effectiveSwap ? fourEdges.leftRightEqual : fourEdges.topBottomEqual;
  const innerPairEqual = effectiveSwap ? fourEdges.topBottomEqual : fourEdges.leftRightEqual;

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
  const yBoltForOffset = (edgeOffY: number) => {
    const safeOff = Math.max(2, Math.min(Math.max(2, B - 2), edgeOffY));
    return cleanCoord(mode === 'inward' ? yB1 - safeOff : yB0 + safeOff);
  };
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

  const buildOuterSegmentsForEdge = (edgeRes: ResolvedEdgeHolesResult): BuiltBarSeg[] => {
    const outSegs: BuiltBarSeg[] = [];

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
        closedCorners,
        wingB: B,
        wingA: A,
        outerInsertNotch: dims.outerInsertNotchLength,
        outwardWrapChamfer: dims.outwardWrapChamfer,
        bendNotch,
      });

      const segHoles: Polyline2D[] = [];
      for (const h of edgeRes.holes) {
        if (h.pos > seg.x0 + 1e-4 && h.pos < seg.x1 - 1e-4) {
          segHoles.push(
            createHolePolylineFromSpec(
              cleanCoord(built.boltStartLocalX + (h.pos - seg.x0)),
              yBoltForOffset(h.edgeOffsetY),
              h.spec,
              flatHoleRot,
              h.role === 'corner' ? 'hole-corner' : 'hole-body',
            ),
          );
        }
      }

      const localRivetXs: number[] = [];
      for (const rx of outerRivetPositions) {
        if (rx > seg.x0 + 1e-4 && rx < seg.x1 - 1e-4) {
          const lx = cleanCoord(built.boltStartLocalX + (rx - seg.x0));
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

    // Dim phân tầng chống đè chữ + đầy đủ Dim góc khấu / vát / tai gờ G cho Thanh phủ bì #1
    const segDims: Dimension2D[] = [];
    const x0 = built.boltStartLocalX;
    const x1 = cleanCoord(x0 + segLen);
    const totalW = built.totalWidth;
    const earL = built.earLeft;
    const earR = built.earRight;

    if (outerSegBounds.length === 1) {
      if (mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        const nL = dims.outerInsertNotchLength;
        if (earL > 0) {
          segDims.push({
            kind: 'linear',
            p1: { x: 0, y: yA1 },
            p2: { x: x0, y: yA1 },
            angle: 0,
            offset: 18,
          });
        }
        segDims.push(
          {
            kind: 'linear',
            p1: { x: x0, y: yA1 },
            p2: { x: cleanCoord(x0 + nL), y: yA1 },
            angle: 0,
            offset: 18,
          },
          {
            kind: 'linear',
            p1: { x: cleanCoord(x0 + nL), y: yA1 },
            p2: { x: cleanCoord(x1 - nL), y: yA1 },
            angle: 0,
            offset: 18,
          },
          {
            kind: 'linear',
            p1: { x: cleanCoord(x1 - nL), y: yA1 },
            p2: { x: x1, y: yA1 },
            angle: 0,
            offset: 18,
          },
        );
        if (earR > 0) {
          segDims.push({
            kind: 'linear',
            p1: { x: x1, y: yA1 },
            p2: { x: totalW, y: yA1 },
            angle: 0,
            offset: 18,
          });
        }
      } else if (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0) {
        const ch = dims.outwardWrapChamfer;
        segDims.push(
          {
            kind: 'linear',
            p1: { x: 0, y: yA1 },
            p2: { x: ch, y: yA1 },
            angle: 0,
            offset: 18,
          },
          {
            kind: 'linear',
            p1: { x: ch, y: yA1 },
            p2: { x: segLen - ch, y: yA1 },
            angle: 0,
            offset: 18,
          },
          {
            kind: 'linear',
            p1: { x: segLen - ch, y: yA1 },
            p2: { x: segLen, y: yA1 },
            angle: 0,
            offset: 18,
          },
        );
      }

      const hasDetailTier =
        (mode === 'outward-insert' && dims.outerInsertNotchLength > 0) ||
        (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0) ||
        earL > 0 ||
        earR > 0;
      segDims.push({
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: totalW, y: yA1 },
        angle: 0,
        offset: hasDetailTier ? 46 : 22,
      });

      if (mode === 'outward-insert') {
        if (earR > 0 && lipG > 0) {
          segDims.push(
            {
              kind: 'linear',
              p1: { x: totalW, y: 0 },
              p2: { x: totalW, y: yB0 },
              angle: 90,
              offset: 22,
            },
            {
              kind: 'linear',
              p1: { x: totalW, y: yB0 },
              p2: { x: totalW, y: yB1 },
              angle: 90,
              offset: 22,
            },
            {
              kind: 'linear',
              p1: { x: totalW, y: yB1 },
              p2: { x: totalW, y: yA1 },
              angle: 90,
              offset: 22,
            },
            {
              kind: 'linear',
              p1: { x: totalW, y: 0 },
              p2: { x: totalW, y: yA1 },
              angle: 90,
              offset: 54,
            },
          );
        } else {
          segDims.push(
            {
              kind: 'linear',
              p1: { x: totalW, y: yB1 },
              p2: { x: totalW, y: yA1 },
              angle: 90,
              offset: 22,
            },
            {
              kind: 'linear',
              p1: { x: totalW, y: 0 },
              p2: { x: totalW, y: yB1 },
              angle: 90,
              offset: 22,
            },
            {
              kind: 'linear',
              p1: { x: totalW, y: 0 },
              p2: { x: totalW, y: yA1 },
              angle: 90,
              offset: 54,
            },
          );
        }
      } else if (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0) {
        const ch = dims.outwardWrapChamfer;
        segDims.push(
          {
            kind: 'linear',
            p1: { x: totalW, y: yA1 - ch },
            p2: { x: totalW, y: yA1 },
            angle: 90,
            offset: 22,
          },
          {
            kind: 'linear',
            p1: { x: totalW, y: 0 },
            p2: { x: totalW, y: yA1 },
            angle: 90,
            offset: 54,
          },
        );
      } else {
        segDims.push({
          kind: 'linear',
          p1: { x: totalW, y: 0 },
          p2: { x: totalW, y: yA1 },
          angle: 90,
          offset: 24,
        });
      }
    } else {
      if (earL > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: 0, y: yA1 },
          p2: { x: x0, y: yA1 },
          angle: 0,
          offset: 18,
        });
      }
      if (hasLeftEnd && mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: x0, y: yA1 },
          p2: { x: cleanCoord(x0 + dims.outerInsertNotchLength), y: yA1 },
          angle: 0,
          offset: 18,
        });
      }
      if (hasRightEnd && mode === 'outward-insert' && dims.outerInsertNotchLength > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: cleanCoord(x1 - dims.outerInsertNotchLength), y: yA1 },
          p2: { x: x1, y: yA1 },
          angle: 0,
          offset: 18,
        });
      }
      if (earR > 0) {
        segDims.push({
          kind: 'linear',
          p1: { x: x1, y: yA1 },
          p2: { x: totalW, y: yA1 },
          angle: 0,
          offset: 18,
        });
      }
      segDims.push({
        kind: 'linear',
        p1: { x: 0, y: yA1 },
        p2: { x: totalW, y: yA1 },
        angle: 0,
        offset: 44,
      });
      if (hasRightEnd) {
        segDims.push({
          kind: 'linear',
          p1: { x: totalW, y: 0 },
          p2: { x: totalW, y: yA1 },
          angle: 90,
          offset: 24,
        });
      }
    }

      outSegs.push({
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

    return outSegs;
  };

  const outerSegments1 = buildOuterSegmentsForEdge(outerEdge1);
  const outerSegments2 = outerPairEqual
    ? outerSegments1
    : buildOuterSegmentsForEdge(outerEdge2);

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

  const buildInnerSegmentsForEdge = (edgeRes: ResolvedEdgeHolesResult): BuiltBarSeg[] => {
    const inSegs: BuiltBarSeg[] = [];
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
      for (const h of edgeRes.holes) {
        if (h.pos > frameBoltX0 + 1e-4 && h.pos < frameBoltX1 - 1e-4) {
          const lx = cleanCoord(built.boltStartLocalX + (h.pos - frameBoltX0));
          segHoles.push(
            createHolePolylineFromSpec(
              lx,
              yBoltForOffset(h.edgeOffsetY),
              h.spec,
              flatHoleRot,
              h.role === 'corner' ? 'hole-corner' : 'hole-body',
            ),
          );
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
          },
          {
            kind: 'linear',
            p1: { x: notch, y: 0 },
            p2: { x: Q_A - notch, y: 0 },
            angle: 0,
            offset: -20,
          },
          {
            kind: 'linear',
            p1: { x: Q_A - notch, y: 0 },
            p2: { x: Q_A, y: 0 },
            angle: 0,
            offset: -20,
          },
          {
            kind: 'linear',
            p1: { x: 0, y: 0 },
            p2: { x: Q_A, y: 0 },
            angle: 0,
            offset: -48,
          },
          {
            kind: 'linear',
            p1: { x: Q_A, y: 0 },
            p2: { x: Q_A, y: yB1 },
            angle: 90,
            offset: 22,
          },
          {
            kind: 'linear',
            p1: { x: Q_A, y: yB1 },
            p2: { x: Q_A, y: yA1 },
            angle: 90,
            offset: 22,
          },
          {
            kind: 'linear',
            p1: { x: Q_A, y: 0 },
            p2: { x: Q_A, y: yA1 },
            angle: 90,
            offset: 54,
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
          },
          {
            kind: 'linear',
            p1: { x: Q_in, y: 0 },
            p2: { x: Q_in, y: yA1 },
            angle: 90,
            offset: 24,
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
      });
      if (hasRightEnd) {
        segDims.push({
          kind: 'linear',
          p1: { x: built.totalWidth, y: 0 },
          p2: { x: built.totalWidth, y: yA1 },
          angle: 90,
          offset: 24,
        });
      }
    }

      inSegs.push({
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

    return inSegs;
  };

  const innerSegments1 = buildInnerSegmentsForEdge(innerEdge1);
  const innerSegments2 = innerPairEqual
    ? innerSegments1
    : buildInnerSegmentsForEdge(innerEdge2);

  // Tập hợp danh sách chi tiết phôi CNC: 2 hàng Cạnh phủ + 2 hàng Cạnh lọt lòng
  const cncParts: FlatPart2D[] = [];
  const outerPairs: Array<{ copy: 1 | 2; segs: BuiltBarSeg[]; edge: RectEdgeKey }> = [
    { copy: 1, segs: outerSegments1, edge: outerEdge1.edge },
    { copy: 2, segs: outerSegments2, edge: outerEdge2.edge },
  ];
  for (const { copy, segs, edge } of outerPairs) {
    for (const seg of segs) {
      const segSuffix = segs.length > 1 ? ` · Đ${seg.segIdx + 1}` : '';
      const edgeTag = outerPairEqual ? '' : ` (${RECT_EDGE_LABELS[edge]})`;
      cncParts.push({
        id: `outer-${copy}-seg-${seg.segIdx + 1}`,
        label: `Cạnh phủ #${copy}${edgeTag}${segSuffix}`,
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
        sourceEdge: edge,
        sourceSegIndex: seg.segIdx,
        bendGuides: seg.bendGuides,
        dimensions: copy === 1 ? seg.dimensions : [],
      });
    }
  }

  const innerPairs: Array<{ copy: 1 | 2; segs: BuiltBarSeg[]; edge: RectEdgeKey }> = [
    { copy: 1, segs: innerSegments1, edge: innerEdge1.edge },
    { copy: 2, segs: innerSegments2, edge: innerEdge2.edge },
  ];
  for (const { copy, segs, edge } of innerPairs) {
    for (const seg of segs) {
      const segSuffix = segs.length > 1 ? ` · Đ${seg.segIdx + 1}` : '';
      const edgeTag = innerPairEqual ? '' : ` (${RECT_EDGE_LABELS[edge]})`;
      cncParts.push({
        id: `inner-${copy}-seg-${seg.segIdx + 1}`,
        label: `Cạnh lọt lòng #${copy}${edgeTag}${segSuffix}`,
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
        sourceEdge: edge,
        sourceSegIndex: seg.segIdx,
        bendGuides: seg.bendGuides,
        dimensions: copy === 2 ? seg.dimensions : [],
      });
    }
  }

  // =========================================================================
  // 5. DỰNG BẢN VẼ ĐỘT 2D / PDF TỪ ĐÚNG 4 CẠNH ĐỘC LẬP
  // =========================================================================
  const placedHoles: PlacedHole2D[] = [];
  const dLo = dims.holeEdgeOffset;

  for (const h of fourEdges.top.holes) {
    placedHoles.push({
      cx: h.pos,
      cy: h.edgeOffsetY,
      spec: h.spec,
      rotationRad: 0,
      role: h.role,
      edge: 'top',
    });
  }
  for (const h of fourEdges.bottom.holes) {
    placedHoles.push({
      cx: h.pos,
      cy: cleanCoord(dims.W_CAD - h.edgeOffsetY),
      spec: h.spec,
      rotationRad: 0,
      role: h.role,
      edge: 'bottom',
    });
  }
  for (const h of fourEdges.left.holes) {
    placedHoles.push({
      cx: h.edgeOffsetY,
      cy: h.pos,
      spec: h.spec,
      rotationRad: Math.PI / 2,
      role: h.role,
      edge: 'left',
    });
  }
  for (const h of fourEdges.right.holes) {
    placedHoles.push({
      cx: cleanCoord(dims.L_CAD - h.edgeOffsetY),
      cy: h.pos,
      spec: h.spec,
      rotationRad: Math.PI / 2,
      role: h.role,
      edge: 'right',
    });
  }

  const totalBoltHoles = placedHoles.length;
  const totalRivetHoles = 2 * outerRivetPositions.length + 2 * innerRivetFullPositions.length;

  const rivetSummary =
    params.rivet.mode === 'rivet'
      ? `Tán đinh Ø${formatCleanNumber(params.rivet.diameter)} (${totalRivetHoles} lỗ, bước ${formatCleanNumber(Math.max(outerRivetStep, innerRivetStep), 1)} mm)`
      : undefined;

  const buildLegacyAxisSummary = (
    edgeRes: ResolvedEdgeHolesResult,
    span: number,
  ): { allPositions: number[]; steps: number[] } => {
    if (fourEdges.hasCustom || isCornerHolesOnly || !params.holes.enabled || params.holes.skipCornerHoles) {
      return { allPositions: edgeRes.allPositions, steps: edgeRes.steps };
    }
    const corners = span > 2 * dLo ? [dLo, cleanCoord(span - dLo)] : [cleanCoord(span / 2)];
    const combined = Array.from(new Set([...corners, ...edgeRes.allPositions])).sort((a, b) => a - b);
    const steps: number[] = [];
    for (let i = 0; i < combined.length - 1; i++) {
      steps.push(cleanCoord(combined[i + 1] - combined[i]));
    }
    return { allPositions: combined, steps };
  };

  const legacyTop = buildLegacyAxisSummary(fourEdges.top, dims.L_CAD);
  const legacyLeft = buildLegacyAxisSummary(fourEdges.left, dims.W_CAD);

  const punchDrawing: RectPunchDrawing = {
    kind: 'rect',
    outerW: dims.L_CAD,
    outerH: dims.W_CAD,
    innerW: dims.L_in,
    innerH: dims.W_in,
    wingB: B,
    holeEdgeOffset: dLo,
    outerBarAxis: outerAxis.outerIsL ? 'L' : 'W',
    holesEnabled: params.holes.enabled || totalBoltHoles > 0,
    ...(isCornerHolesOnly ? { cornerHolesOnly: true } : {}),
    ...(fourEdges.hasCustom ? { hasCustomEdgeHoles: true } : {}),
    holes: placedHoles,
    topHoleXs: legacyTop.allPositions,
    leftHoleYs: legacyLeft.allPositions,
    ...(!fourEdges.topBottomEqual ? { bottomHoleXs: fourEdges.bottom.allPositions } : {}),
    ...(!fourEdges.leftRightEqual ? { rightHoleYs: fourEdges.right.allPositions } : {}),
    topSteps: legacyTop.steps,
    leftSteps: legacyLeft.steps,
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
  const barLCornerCount = fourEdges.top.cornerCount;
  const barLBodyCount = fourEdges.top.bodyCount;
  const barWCornerCount = fourEdges.left.cornerCount;
  const barWBodyCount = fourEdges.left.bodyCount;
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

  const formatCustomEdgeSummary = (edgeRes: ResolvedEdgeHolesResult): string => {
    if (edgeRes.holes.length === 0) return '0 lỗ';
    const counts = new Map<string, number>();
    for (const h of edgeRes.holes) {
      const tag = formatHoleBoltTag(h.spec, ovalPresets);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([tag, cnt]) => `${cnt} lỗ ${tag}`)
      .join(' + ');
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

    if (!params.holes.enabled && totalBoltHoles === 0) {
      lines.push({ label: 'Lỗ:', value: 'Không đột lỗ', bold: true, tier: 'normal' });
    } else if (fourEdges.hasCustom) {
      if (fourEdges.topBottomEqual) {
        lines.push({
          label: 'Cạnh Trên/Dưới:',
          value: formatCustomEdgeSummary(fourEdges.top),
          bold: true,
          tier: 'normal',
        });
      } else {
        lines.push(
          { label: 'Cạnh Trên:', value: formatCustomEdgeSummary(fourEdges.top), bold: true, tier: 'normal' },
          { label: 'Cạnh Dưới:', value: formatCustomEdgeSummary(fourEdges.bottom), tier: 'normal' },
        );
      }
      if (fourEdges.leftRightEqual) {
        lines.push({
          label: 'Cạnh Trái/Phải:',
          value: formatCustomEdgeSummary(fourEdges.left),
          tier: 'normal',
        });
      } else {
        lines.push(
          { label: 'Cạnh Trái:', value: formatCustomEdgeSummary(fourEdges.left), tier: 'normal' },
          { label: 'Cạnh Phải:', value: formatCustomEdgeSummary(fourEdges.right), tier: 'normal' },
        );
      }
      lines.push({ label: 'Ghi chú lỗ:', value: 'Tùy chỉnh từng cạnh', tier: 'normal' });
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
      } else if (params.holes.mode === 'center-out' && params.holes.customStep) {
        lines.push({
          label: 'Chia lỗ:',
          value: `Từ tâm ra biên (P=${formatCleanNumber(params.holes.customStep)})`,
          tier: 'normal',
        });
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
        firstStepL: fourEdges.top.firstStepFromCorner ?? 0,
        firstStepW: fourEdges.left.firstStepFromCorner ?? 0,
        topStepCount: fourEdges.top.steps.length,
        leftStepCount: fourEdges.left.steps.length,
        edgeFromInnerL: fourEdges.top.edgeFromInner ?? 0,
        edgeFromInnerW: fourEdges.left.edgeFromInner ?? 0,
        longBarHoleCount: longBody + longCorner,
        shortBarHoleCount: shortBody + shortCorner,
        lipG,
        closedCorners,
        holesEnabled: params.holes.enabled || totalBoltHoles > 0,
        hasCustomEdgeHoles: fourEdges.hasCustom,
        moduleCount: splitPlanL.count,
        moduleCountW: splitPlanW.count,
        moduleOffsetNote: splitPlanL.offsetNote ?? '',
        moduleWOffsetNote: splitPlanW.offsetNote ?? '',
        droppedBoltHolesCount: droppedTotalL + droppedTotalW,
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
  /** Chỉ non-null khi cạnh Dưới có phân bố lỗ khác cạnh Trên */
  bottom: AxisHoleDimChain | null;
  /** Chỉ non-null khi cạnh Phải có phân bố lỗ khác cạnh Trái */
  right: AxisHoleDimChain | null;
  hasAsymmetricTopBottom: boolean;
  hasAsymmetricLeftRight: boolean;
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

function areCoordListsEqual(a: number[], b: number[], eps = 0.05): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > eps) return false;
  }
  return true;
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
 * - Khi 2 cạnh đối diện khác nhau (customEdgeHoles), tự động trả thêm chuỗi `bottom` / `right`.
 */
export function buildRectHoleDimPlan(drawing: RectPunchDrawing): RectHoleDimPlan {
  const outerAxis: 'L' | 'W' = drawing.outerBarAxis ?? 'L';
  const cornerHolesOnly = Boolean(drawing.cornerHolesOnly);
  const B = drawing.wingB;
  const topIsOuter = outerAxis === 'L';

  if (!drawing.holesEnabled || drawing.holes.length === 0) {
    return {
      outerAxis,
      top: buildAxisHoleDimChain({
        axis: 'L',
        role: topIsOuter ? 'outer' : 'inner',
        barStart: topIsOuter ? 0 : B,
        barEnd: topIsOuter ? drawing.outerW : drawing.outerW - B,
        holePositions: [],
        cornerHolesOnly,
      }),
      left: buildAxisHoleDimChain({
        axis: 'W',
        role: topIsOuter ? 'inner' : 'outer',
        barStart: topIsOuter ? B : 0,
        barEnd: topIsOuter ? drawing.outerH - B : drawing.outerH,
        holePositions: [],
        cornerHolesOnly,
      }),
      bottom: null,
      right: null,
      hasAsymmetricTopBottom: false,
      hasAsymmetricLeftRight: false,
    };
  }

  const topPos: number[] = [];
  const bottomPos: number[] = [];
  const leftPos: number[] = [];
  const rightPos: number[] = [];

  for (const h of drawing.holes) {
    if (h.edge === 'top') {
      if (topIsOuter || h.role !== 'corner') topPos.push(h.cx);
      continue;
    }
    if (h.edge === 'bottom') {
      if (topIsOuter || h.role !== 'corner') bottomPos.push(h.cx);
      continue;
    }
    if (h.edge === 'left') {
      if (!topIsOuter || h.role !== 'corner') leftPos.push(h.cy);
      continue;
    }
    if (h.edge === 'right') {
      if (!topIsOuter || h.role !== 'corner') rightPos.push(h.cy);
      continue;
    }

    // Fallback cho dữ liệu cũ chưa có field edge
    if (h.role === 'corner') {
      if (topIsOuter) {
        if (h.cy <= drawing.outerH / 2) topPos.push(h.cx);
        else bottomPos.push(h.cx);
      } else {
        if (h.cx <= drawing.outerW / 2) leftPos.push(h.cy);
        else rightPos.push(h.cy);
      }
    } else if (h.role === 'body') {
      if (Math.abs(h.rotationRad) < 0.2) {
        if (h.cy <= drawing.outerH / 2) topPos.push(h.cx);
        else bottomPos.push(h.cx);
      } else {
        if (h.cx <= drawing.outerW / 2) leftPos.push(h.cy);
        else rightPos.push(h.cy);
      }
    }
  }

  const topChain = buildAxisHoleDimChain({
    axis: 'L',
    role: topIsOuter ? 'outer' : 'inner',
    barStart: topIsOuter ? 0 : B,
    barEnd: topIsOuter ? drawing.outerW : drawing.outerW - B,
    holePositions: topPos,
    cornerHolesOnly,
  });
  const bottomChain = buildAxisHoleDimChain({
    axis: 'L',
    role: topIsOuter ? 'outer' : 'inner',
    barStart: topIsOuter ? 0 : B,
    barEnd: topIsOuter ? drawing.outerW : drawing.outerW - B,
    holePositions: bottomPos,
    cornerHolesOnly,
  });

  const leftChain = buildAxisHoleDimChain({
    axis: 'W',
    role: topIsOuter ? 'inner' : 'outer',
    barStart: topIsOuter ? B : 0,
    barEnd: topIsOuter ? drawing.outerH - B : drawing.outerH,
    holePositions: leftPos,
    cornerHolesOnly,
  });
  const rightChain = buildAxisHoleDimChain({
    axis: 'W',
    role: topIsOuter ? 'inner' : 'outer',
    barStart: topIsOuter ? B : 0,
    barEnd: topIsOuter ? drawing.outerH - B : drawing.outerH,
    holePositions: rightPos,
    cornerHolesOnly,
  });

  const hasAsymmetricTopBottom = !areCoordListsEqual(
    topChain.holePositions,
    bottomChain.holePositions,
  );
  const hasAsymmetricLeftRight = !areCoordListsEqual(
    leftChain.holePositions,
    rightChain.holePositions,
  );

  return {
    outerAxis,
    top: topChain,
    left: leftChain,
    bottom: hasAsymmetricTopBottom ? bottomChain : null,
    right: hasAsymmetricLeftRight ? rightChain : null,
    hasAsymmetricTopBottom,
    hasAsymmetricLeftRight,
  };
}

export interface ModuleDimSpan {
  index: number;
  from: number;
  to: number;
  length: number;
}

/**
 * Tính khoảng tọa độ gióng DIM chia module theo đúng vai trò thanh ('outer' = [0..outerSpan],
 * 'inner' = [wingB..outerSpan - wingB]) để khớp 100% đường cắt đứt trên 2D, Punch Preview và PDF Đột.
 */
export function buildModuleDimSpans(args: {
  role: 'outer' | 'inner';
  outerSpan: number;
  wingB: number;
  cuts: number[];
  lengths: number[];
}): ModuleDimSpan[] {
  const { role, outerSpan, wingB, cuts, lengths } = args;
  const start = role === 'outer' ? 0 : wingB;
  const end = role === 'outer' ? outerSpan : outerSpan - wingB;
  const bounds = [start, ...cuts, end];
  const spans: ModuleDimSpan[] = [];

  for (let i = 0; i < lengths.length; i++) {
    const from = bounds[i] ?? start;
    const to = bounds[i + 1] ?? cleanCoord(from + lengths[i]);
    spans.push({
      index: i,
      from: cleanCoord(from),
      to: cleanCoord(to),
      length: lengths[i],
    });
  }
  return spans;
}

export interface Rect3DSyncOverrides {
  effectiveOffset: number | null;
  effectiveHoleEdgeOffset: number | null;
  edgeHoles: Record<RectEdgeKey, Array<{ pos: number; edgeOffsetY: number; spec: HoleSpec }>> | null;
}

/**
 * Trích xuất kích thước bù trừ và danh sách lỗ 4 cạnh trực tiếp từ `computed.punchDrawing`
 * để mô hình 3D đồng bộ 100% với 2D, Phôi 2D, PDF Đột & DXF (kể cả khi đổi Cài đặt chung).
 */
export function resolveRect3DSyncOverrides(args: {
  L: number;
  geometryMode: RectGeometryMode;
  computed?: ComputedFlangeResult;
}): Rect3DSyncOverrides {
  const { L, geometryMode, computed } = args;
  if (!computed || computed.punchDrawing.kind !== 'rect') {
    return { effectiveOffset: null, effectiveHoleEdgeOffset: null, edgeHoles: null };
  }
  const pd = computed.punchDrawing;
  const effectiveOffset =
    geometryMode === 'inward' ? cleanCoord(pd.outerW - L) : cleanCoord(pd.innerW - L);
  const effectiveHoleEdgeOffset = pd.holeEdgeOffset;

  const edgeHoles: Record<RectEdgeKey, Array<{ pos: number; edgeOffsetY: number; spec: HoleSpec }>> = {
    top: [],
    bottom: [],
    left: [],
    right: [],
  };

  for (const h of pd.holes) {
    if (h.edge === 'top') {
      edgeHoles.top.push({ pos: h.cx, edgeOffsetY: h.cy, spec: h.spec });
    } else if (h.edge === 'bottom') {
      edgeHoles.bottom.push({ pos: h.cx, edgeOffsetY: cleanCoord(pd.outerH - h.cy), spec: h.spec });
    } else if (h.edge === 'left') {
      edgeHoles.left.push({ pos: h.cy, edgeOffsetY: h.cx, spec: h.spec });
    } else if (h.edge === 'right') {
      edgeHoles.right.push({ pos: h.cy, edgeOffsetY: cleanCoord(pd.outerW - h.cx), spec: h.spec });
    }
  }

  return {
    effectiveOffset,
    effectiveHoleEdgeOffset,
    edgeHoles,
  };
}

export interface ExtractedStandaloneBar {
  params: ThanhVUParams;
  meta: FlangeItemMeta;
  edge: RectEdgeKey;
  role: 'outer' | 'inner';
  segmentIndex: number;
  segmentCount: number;
  summaryLabel: string;
}

/**
 * Tách 1 cạnh (Trên / Dưới / Trái / Phải) của Bích V / Bích U thành 1 hoặc k mục `Thanh V / Thanh U rời`
 * mang chính xác chiều dài phôi cắt thật, vát đầu / khấu góc thực tế và toàn bộ lỗ đột của đúng cạnh/đoạn đó.
 * - `segIndex !== undefined`: tách đúng 1 đoạn cụ thể (khi chuột phải trúng đoạn đó trên Phôi 2D).
 * - `segIndex === undefined`: tách đủ k đoạn Đ1..Đk của cạnh đó (khi chuột phải trên Bản Vẽ 2D).
 */
export function extractStandaloneBarsFromRectEdge(args: {
  flangeType: RectFlangeId;
  params: BichVParams | BichUParams;
  meta: FlangeItemMeta;
  edge: RectEdgeKey;
  segIndex?: number;
  settings?: GlobalSettings;
}): ExtractedStandaloneBar[] {
  const { flangeType, params, meta, edge, segIndex, settings } = args;
  const isU = flangeType === 'bich-u-vuong';
  const isV8 = flangeType === 'bich-v8';
  const A = isV8 ? 30 : params.wingA;
  const B = isV8 ? 80 : params.wingB;
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;
  const t = params.thickness;
  const ductType = isV8 || isU ? 'normal' : params.ductType;
  const orientation = params.orientation;
  const splitCountL = Math.max(1, Math.round(params.moduleSplit?.count ?? 1));
  const splitCountW =
    flangeType === 'bich-v-tuy-chon'
      ? Math.max(1, Math.round(params.moduleSplit?.countW ?? 1))
      : 1;

  const outerAxis = resolveEffectiveOuterBarAxis({
    L: params.L,
    W: params.W,
    outerBarMode: params.outerBarMode,
    swapOuterBars: params.swapOuterBars,
    splitCountL,
    splitCountW,
    longThreshold: settings?.geometry.autoShortOuterLongThreshold,
    shortThreshold: settings?.geometry.autoShortOuterShortThreshold,
  });
  const effectiveSwap = outerAxis.swapOuterBars;

  const dims = computeRectAssemblyDimensions({
    flangeType,
    L: params.L,
    W: params.W,
    wingA: A,
    wingB: B,
    thickness: t,
    ductType,
    orientation,
    customOffset: params.customOffset,
    holeEdgeOffset: params.holeEdgeOffset,
    swapOuterBars: effectiveSwap,
    settingsOffsets: settings
      ? {
          outwardWrapOffset: settings.geometry.outwardWrapOffset,
          inwardInsertOffset: settings.geometry.inwardInsertOffset,
          ei120HoleEdgeV4: settings.geometry.ei120HoleEdgeV4,
          ei120HoleEdgeV5: settings.geometry.ei120HoleEdgeV5,
        }
      : undefined,
  });

  const mode = dims.geometryMode;
  const splitPlanL = resolveModuleSplitPlan({
    L: params.L,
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
    L: params.W,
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

  const fourEdges = resolveRectFourEdgesHoles({
    L_CAD: dims.L_CAD,
    W_CAD: dims.W_CAD,
    wingB: B,
    defaultHoleEdgeOffset: dims.holeEdgeOffset,
    holes: params.holes,
    effectiveSwap,
    moduleCutXs: splitPlanL.cutXsOnFrame,
    moduleCutYs: splitPlanW.cutXsOnFrame,
    standardMaxStep: settings?.holes.standardMaxStep ?? 150,
  });

  const edgeRes = fourEdges[edge];
  const role = edgeRes.role;
  const axis = edgeRes.axis;
  const plan = axis === 'L' ? splitPlanL : splitPlanW;
  const axisCad = axis === 'L' ? dims.L_CAD : dims.W_CAD;
  const axisIn = axis === 'L' ? dims.L_in : dims.W_in;

  const bendNotch: BendNotchConfig = params.bendNotch
    ? { ...params.bendNotch }
    : settings
      ? {
          enabled: settings.geometry.bendNotchEnabled,
          width: settings.geometry.bendNotchWidth,
          depth: settings.geometry.bendNotchDepth,
        }
      : { ...DEFAULT_BEND_NOTCH };

  interface RawSegSpan {
    idx: number;
    frameStart: number;
    frameEnd: number;
    hasLeftEnd: boolean;
    hasRightEnd: boolean;
  }

  const allSpans: RawSegSpan[] = [];
  if (role === 'outer') {
    if (plan.isSplit) {
      let cur = 0;
      plan.outerLengths.forEach((len, i) => {
        const end = i === plan.outerLengths.length - 1 ? axisCad : cleanCoord(cur + len);
        allSpans.push({
          idx: i,
          frameStart: cur,
          frameEnd: end,
          hasLeftEnd: i === 0,
          hasRightEnd: i === plan.outerLengths.length - 1,
        });
        cur = end;
      });
    } else {
      allSpans.push({
        idx: 0,
        frameStart: 0,
        frameEnd: axisCad,
        hasLeftEnd: true,
        hasRightEnd: true,
      });
    }
  } else {
    const innerLens = plan.isSplit ? plan.innerLengths : [axisIn];
    let acc = 0;
    innerLens.forEach((len, i) => {
      const f0 = cleanCoord(B + acc);
      const f1 = cleanCoord(f0 + len);
      acc += len;
      allSpans.push({
        idx: i,
        frameStart: f0,
        frameEnd: f1,
        hasLeftEnd: i === 0,
        hasRightEnd: i === innerLens.length - 1,
      });
    });
  }

  const targetSpans =
    segIndex !== undefined && segIndex >= 0 && segIndex < allSpans.length
      ? [allSpans[segIndex]]
      : allSpans;

  const roleLabel = role === 'outer' ? 'Phủ bì' : 'Lọt lòng';
  const srcNoTag = meta.itemNo.trim() ? `Mục ${meta.itemNo.trim()}` : 'Bích gốc';

  return targetSpans.map((seg) => {
    const segSpanLen = cleanCoord(seg.frameEnd - seg.frameStart);
    const leftCh = createDefaultEndChamfer();
    const rightCh = createDefaultEndChamfer();
    const freeNotches: StandaloneBarNotch[] = [];
    let notchSeq = 1;
    const pushNotch = (n: Omit<StandaloneBarNotch, 'id'>) => {
      freeNotches.push({ id: `ex-nt-${seg.idx}-${notchSeq++}`, ...n });
    };

    let totalWidth = segSpanLen;
    let boltStartLocalX = 0;

    if (role === 'outer') {
      const hasClosedOuterLipTabs = isU && mode === 'outward-insert' && closedCorners && lipG > 0;
      const earLeft = hasClosedOuterLipTabs && seg.hasLeftEnd ? cleanCoord(lipG) : 0;
      const earRight = hasClosedOuterLipTabs && seg.hasRightEnd ? cleanCoord(lipG) : 0;
      totalWidth = cleanCoord(earLeft + segSpanLen + earRight);
      boltStartLocalX = earLeft;

      if (mode === 'outward-wrap' && dims.outwardWrapChamfer > 0.2) {
        const chSize = cleanCoord(Math.min(dims.outwardWrapChamfer, segSpanLen / 2));
        if (seg.hasLeftEnd) {
          leftCh.enabled = true;
          leftCh.mode = '45deg';
          leftCh.size = chSize;
          leftCh.lengthX = chSize;
          leftCh.depthY = chSize;
          leftCh.wings = ['A'];
        }
        if (seg.hasRightEnd) {
          rightCh.enabled = true;
          rightCh.mode = '45deg';
          rightCh.size = chSize;
          rightCh.lengthX = chSize;
          rightCh.depthY = chSize;
          rightCh.wings = ['A'];
        }
        // Bích U Quay Ngoài mặc định Hở 4 góc ngoài: gờ G trên 2 thanh phủ bì khấu bỏ mỗi đầu đúng B
        if (isU && !closedCorners && lipG > 0) {
          const gLen = cleanCoord(Math.min(B, segSpanLen / 2));
          if (seg.hasLeftEnd && gLen > 0.5) {
            pushNotch({ wing: 'G', anchor: 'left', length: gLen, depth: lipG });
          }
          if (seg.hasRightEnd && gLen > 0.5) {
            pushNotch({ wing: 'G', anchor: 'right', length: gLen, depth: lipG });
          }
        }
      } else if (mode === 'outward-insert') {
        const nR = seg.hasRightEnd
          ? cleanCoord(Math.min(dims.outerInsertNotchLength, Math.max(0, segSpanLen - 10)))
          : 0;
        const nL = seg.hasLeftEnd
          ? cleanCoord(Math.min(dims.outerInsertNotchLength, Math.max(0, segSpanLen - nR - 10)))
          : 0;

        if (earLeft > 0.2) {
          pushNotch({ wing: 'G', anchor: 'left', length: earLeft, depth: lipG });
        }
        if (earRight > 0.2) {
          pushNotch({ wing: 'G', anchor: 'right', length: earRight, depth: lipG });
        }
        if (earLeft + nL > 0.2) {
          pushNotch({ wing: 'A', anchor: 'left', length: cleanCoord(earLeft + nL), depth: A });
        }
        if (earRight + nR > 0.2) {
          pushNotch({ wing: 'A', anchor: 'right', length: cleanCoord(earRight + nR), depth: A });
        }
      } else if (mode === 'inward' && isU && lipG > 0) {
        const gLen = cleanCoord(Math.min(B, segSpanLen / 2));
        if (seg.hasLeftEnd && gLen > 0.5) {
          pushNotch({ wing: 'G', anchor: 'left', length: gLen, depth: lipG });
        }
        if (seg.hasRightEnd && gLen > 0.5) {
          pushNotch({ wing: 'G', anchor: 'right', length: gLen, depth: lipG });
        }
      }
    } else {
      if (mode === 'inward') {
        const notch = Math.max(0, cleanCoord(B - t));
        const notchLeft = seg.hasLeftEnd ? notch : 0;
        const notchRight = seg.hasRightEnd ? notch : 0;
        totalWidth = cleanCoord(notchLeft + segSpanLen + notchRight);
        boltStartLocalX = notchLeft;

        const lipInsetL = isU && lipG > 0 && closedCorners && seg.hasLeftEnd && segSpanLen > 2 * t ? t : 0;
        const lipInsetR = isU && lipG > 0 && closedCorners && seg.hasRightEnd && segSpanLen > 2 * t ? t : 0;

        if (notchLeft > 0.2) {
          pushNotch({ wing: 'B', anchor: 'left', length: notchLeft, depth: B });
          if (isU && lipG > 0) {
            pushNotch({ wing: 'G', anchor: 'left', length: cleanCoord(notchLeft + lipInsetL), depth: lipG });
          }
        } else if (lipInsetL > 0.2) {
          pushNotch({ wing: 'G', anchor: 'left', length: cleanCoord(lipInsetL), depth: lipG });
        }

        if (notchRight > 0.2) {
          pushNotch({ wing: 'B', anchor: 'right', length: notchRight, depth: B });
          if (isU && lipG > 0) {
            pushNotch({ wing: 'G', anchor: 'right', length: cleanCoord(notchRight + lipInsetR), depth: lipG });
          }
        } else if (lipInsetR > 0.2) {
          pushNotch({ wing: 'G', anchor: 'right', length: cleanCoord(lipInsetR), depth: lipG });
        }
      } else {
        totalWidth = segSpanLen;
        boltStartLocalX = 0;
      }
    }

    // Chuyển toàn bộ lỗ đột thực tế của đoạn/cạnh này sang hệ tọa độ cục bộ [0..totalWidth]
    const freeHoles: CustomFreeHole[] = [];
    edgeRes.holes.forEach((h, hIdx) => {
      if (h.pos > seg.frameStart + 1e-4 && h.pos < seg.frameEnd - 1e-4) {
        freeHoles.push({
          id: `ex-h-${seg.idx}-${hIdx + 1}`,
          pos: cleanCoord(boltStartLocalX + (h.pos - seg.frameStart)),
          role: h.role,
          spec: { ...h.spec },
          edgeOffsetY: cleanCoord(h.edgeOffsetY),
        });
      }
    });

    const hasHoles = freeHoles.length > 0;
    const nextHoles: RectBoltHoleConfig = {
      ...structuredClone(params.holes),
      enabled: hasHoles,
      cornerHolesOnly: false,
      customEdgeHoles: hasHoles
        ? {
            top: {
              mode: 'free',
              freeHoles,
            },
          }
        : undefined,
    };

    const barParams: ThanhVUParams = {
      barShape: isU ? 'u' : 'v',
      L: totalWidth,
      wingA: A,
      wingB: B,
      lipG: isU ? Math.max(4, lipG) : 10,
      thickness: t,
      holeEdgeOffset: dims.holeEdgeOffset,
      holes: nextHoles,
      rivet: { ...params.rivet },
      bendNotch,
      endChamfers: {
        left: leftCh,
        right: rightCh,
      },
      freeNotches,
    };

    const segNote = allSpans.length > 1 ? ` · Đ${seg.idx + 1}/${allSpans.length}` : '';
    const barMeta: FlangeItemMeta = {
      lsx: meta.lsx,
      itemNo: '',
      quantity: Math.max(1, Math.round(meta.quantity || 1)),
      note: `Tách từ ${srcNoTag} · Cạnh ${RECT_EDGE_LABELS[edge]} (${roleLabel})${segNote}`,
      ...(!isU && meta.vMaterial ? { vMaterial: meta.vMaterial } : {}),
    };

    return {
      params: barParams,
      meta: barMeta,
      edge,
      role,
      segmentIndex: seg.idx,
      segmentCount: allSpans.length,
      summaryLabel: `${isU ? 'Thanh U' : 'Thanh V'} cạnh ${RECT_EDGE_LABELS[edge]}${segNote} (L=${formatCleanNumber(totalWidth)})`,
    };
  });
}




