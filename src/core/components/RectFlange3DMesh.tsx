import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../geometry2d';
import { computeRivetPositions } from '../holeDistribution';
import { resolveRect3DSyncOverrides, resolveRectFourEdgesHoles } from '../rectFlangeBase';
import {
  computeRectAssemblyDimensions,
  getRectGeometryMode,
  getSimulatedDuctLipMm,
  resolveEffectiveOuterBarAxis,
  resolveModuleSplitPlan,
} from '../thicknessGeometry';
import type {
  BichUParams,
  BichVParams,
  ComputedFlangeResult,
  ContextTargetKind,
  HoleSpec,
  RectFlangeId,
} from '../types';

const MM_TO_SCENE = 0.01;

function isNearCut(pos: number, half: number, cuts: number[], minClear = 5): boolean {
  for (const c of cuts) {
    if (Math.abs(pos - c) - half < minClear - 1e-6) return true;
  }
  return false;
}

function addHolePathToShape(
  shape: THREE.Shape,
  cx: number,
  cy: number,
  spec: HoleSpec,
  rotationRad: number,
): void {
  const poly = createHolePolylineFromSpec(cx, cy, spec, rotationRad, 'hole-body');
  const pts = samplePolylinePoints(poly, 12);
  if (pts.length < 3) return;
  const path = new THREE.Path();
  path.moveTo(pts[0].x * MM_TO_SCENE, pts[0].y * MM_TO_SCENE);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i].x * MM_TO_SCENE, pts[i].y * MM_TO_SCENE);
  }
  path.closePath();
  shape.holes.push(path);
}

function addRoundHolePath(shape: THREE.Shape, cx: number, cy: number, diameter: number): void {
  const path = new THREE.Path();
  path.absarc(
    cx * MM_TO_SCENE,
    cy * MM_TO_SCENE,
    Math.max(0.5, diameter / 2) * MM_TO_SCENE,
    0,
    Math.PI * 2,
    false,
  );
  shape.holes.push(path);
}

function makeExtrudedRect(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  depth: number,
  holes?: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(x0 * MM_TO_SCENE, y0 * MM_TO_SCENE);
  shape.lineTo(x1 * MM_TO_SCENE, y0 * MM_TO_SCENE);
  shape.lineTo(x1 * MM_TO_SCENE, y1 * MM_TO_SCENE);
  shape.lineTo(x0 * MM_TO_SCENE, y1 * MM_TO_SCENE);
  shape.closePath();

  if (holes) {
    for (const h of holes) {
      addHolePathToShape(shape, h.cx, h.cy, h.spec, h.rot);
    }
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.5, depth) * MM_TO_SCENE,
    bevelEnabled: false,
    curveSegments: 16,
  });
}

function makeWingASegmentGeo(
  a0: number,
  a1: number,
  wingA: number,
  thickness: number,
  chamferStart: number,
  chamferEnd: number,
  rivetCoords: number[],
  rivetDia: number,
): THREE.ExtrudeGeometry {
  const zLen = Math.max(2, wingA - thickness);
  const span = Math.max(1, a1 - a0);
  const chS = Math.max(0, Math.min(chamferStart, zLen - 0.5, span / 2 - 0.5));
  const chE = Math.max(0, Math.min(chamferEnd, zLen - 0.5, span / 2 - 0.5));

  const shape = new THREE.Shape();
  shape.moveTo(a0 * MM_TO_SCENE, 0);
  shape.lineTo(a1 * MM_TO_SCENE, 0);
  if (chE > 0.5) {
    shape.lineTo(a1 * MM_TO_SCENE, (zLen - chE) * MM_TO_SCENE);
    shape.lineTo((a1 - chE) * MM_TO_SCENE, zLen * MM_TO_SCENE);
  } else {
    shape.lineTo(a1 * MM_TO_SCENE, zLen * MM_TO_SCENE);
  }
  if (chS > 0.5) {
    shape.lineTo((a0 + chS) * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.lineTo(a0 * MM_TO_SCENE, (zLen - chS) * MM_TO_SCENE);
  } else {
    shape.lineTo(a0 * MM_TO_SCENE, zLen * MM_TO_SCENE);
  }
  shape.closePath();

  const rivetZ = zLen / 2;
  for (const r of rivetCoords) {
    if (r > a0 + rivetDia && r < a1 - rivetDia) {
      addRoundHolePath(shape, r, rivetZ, rivetDia);
    }
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.5, thickness) * MM_TO_SCENE,
    bevelEnabled: false,
    curveSegments: 12,
  });
}

interface BoxTab3D {
  cx: number;
  cy: number;
  cz: number;
  sx: number;
  sy: number;
  sz: number;
}

interface HorizontalSegmentMeshData {
  segIdx: number;
  topBoltGeo: THREE.ExtrudeGeometry;
  botBoltGeo: THREE.ExtrudeGeometry;
  wingAGeo: THREE.ExtrudeGeometry | null;
  lipGeo: THREE.ExtrudeGeometry | null;
  topEndLipTabs: BoxTab3D[];
  botEndLipTabs: BoxTab3D[];
  topHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>;
  botHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>;
}

interface VerticalSegmentMeshData {
  segIdx: number;
  rightBoltGeo: THREE.ExtrudeGeometry;
  leftBoltGeo: THREE.ExtrudeGeometry;
  wingAGeo: THREE.ExtrudeGeometry | null;
  lipGeo: THREE.ExtrudeGeometry | null;
  rightEndLipTabs: BoxTab3D[];
  leftEndLipTabs: BoxTab3D[];
  rightHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>;
  leftHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>;
}

interface RectFlange3DMeshProps {
  flangeType: RectFlangeId;
  params: BichVParams | BichUParams;
  computed?: ComputedFlangeResult;
  showDuct: boolean;
  explode: number;
  onQuickInteract?: (clientX: number, clientY: number, target?: ContextTargetKind) => void;
  onMeshContextMenu?: (clientX: number, clientY: number, target: ContextTargetKind) => void;
}

/**
 * Dựng mô hình 3D trực tiếp trong hệ tọa độ thế giới cố định (L = trục X ngang, W = trục Y đứng):
 * - Đồng bộ tuyệt đối cả 2 trạng thái Cạnh phủ / Cạnh lọt lòng (`effectiveSwapOuterBars = false | true`),
 * - Xoay chính xác 4 lỗ Oval góc dọc theo Cạnh phủ,
 * - Hiển thị chia module chiều L và chiều W (cho V Tự Chọn) thành các cụm khung C & đoạn giữa,
 * - Tự động ẩn miệng ống 3D khi đang bật chế độ chia module!
 */
export const RectFlange3DMesh: React.FC<RectFlange3DMeshProps> = ({
  flangeType,
  params,
  computed,
  showDuct,
  explode,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const isU = flangeType === 'bich-u-vuong';
  const isV8 = flangeType === 'bich-v8';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const L = params.L;
  const W = params.W;
  const A = isV8 ? 30 : params.wingA;
  const B = isV8 ? 80 : params.wingB;
  const t = params.thickness;
  const ductType = isV8 || isU ? 'normal' : params.ductType;
  const orientation = params.orientation;
  const splitCountL = Math.max(1, Math.round(params.moduleSplit?.count ?? 1));
  const splitCountW =
    flangeType === 'bich-v-tuy-chon' ? Math.max(1, Math.round(params.moduleSplit?.countW ?? 1)) : 1;

  const swapOuterBars =
    typeof computed?.summary.metrics.effectiveSwapOuterBars === 'boolean'
      ? computed.summary.metrics.effectiveSwapOuterBars
      : resolveEffectiveOuterBarAxis({
          L,
          W,
          outerBarMode: params.outerBarMode,
          swapOuterBars: params.swapOuterBars,
          splitCountL,
          splitCountW,
        }).swapOuterBars;

  const sceneData = useMemo(() => {
    const baseMode = getRectGeometryMode(flangeType, ductType, orientation, A, B);
    const sync3D = resolveRect3DSyncOverrides({ L, geometryMode: baseMode, computed });

    const dims = computeRectAssemblyDimensions({
      flangeType,
      L,
      W,
      wingA: A,
      wingB: B,
      thickness: t,
      ductType,
      orientation,
      customOffset: sync3D.effectiveOffset ?? params.customOffset,
      holeEdgeOffset: sync3D.effectiveHoleEdgeOffset ?? params.holeEdgeOffset,
      swapOuterBars,
    });

    const mode = dims.geometryMode;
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
    const moduleCutXs = splitPlanL.cutXsOnFrame;
    const moduleCutYs = splitPlanW.cutXsOnFrame;

    const fallbackFourEdges = sync3D.edgeHoles
      ? null
      : resolveRectFourEdgesHoles({
          L_CAD: dims.L_CAD,
          W_CAD: dims.W_CAD,
          wingB: B,
          defaultHoleEdgeOffset: dims.holeEdgeOffset,
          holes: params.holes,
          effectiveSwap: swapOuterBars,
          moduleCutXs,
          moduleCutYs,
        });

    const resolvedTopHoles = sync3D.edgeHoles ? sync3D.edgeHoles.top : fallbackFourEdges!.top.holes;
    const resolvedBottomHoles = sync3D.edgeHoles
      ? sync3D.edgeHoles.bottom
      : fallbackFourEdges!.bottom.holes;
    const resolvedLeftHoles = sync3D.edgeHoles ? sync3D.edgeHoles.left : fallbackFourEdges!.left.holes;
    const resolvedRightHoles = sync3D.edgeHoles
      ? sync3D.edgeHoles.right
      : fallbackFourEdges!.right.holes;

    const { L_CAD, W_CAD, L_in, W_in } = dims;
    const lipDepth = Math.max(0, lipG - t);

    // 1. Đinh tán dọc chiều L (ngang) & chiều W (đứng)
    let rivetsL: number[] = [];
    let rivetsW: number[] = [];
    if (params.rivet.mode === 'rivet') {
      const safeStartL = !swapOuterBars
        ? mode === 'outward-insert'
          ? dims.outerInsertNotchLength
          : mode === 'outward-wrap'
            ? dims.outwardWrapChamfer
            : Math.max(t, B * 0.5)
        : B;
      const rL = computeRivetPositions({
        safeStart: safeStartL,
        safeEnd: L_CAD - safeStartL,
        maxStep: params.rivet.maxStep,
      });
      rivetsL = (isSplitL
        ? rL.positions.filter((rx) => !isNearCut(rx, params.rivet.diameter / 2, moduleCutXs, 5))
        : rL.positions
      ).map((x) => x - L_CAD / 2);

      const safeStartW = swapOuterBars
        ? mode === 'outward-insert'
          ? dims.outerInsertNotchLength
          : mode === 'outward-wrap'
            ? dims.outwardWrapChamfer
            : Math.max(t, B * 0.5)
        : B;
      const rW = computeRivetPositions({
        safeStart: safeStartW,
        safeEnd: W_CAD - safeStartW,
        maxStep: params.rivet.maxStep,
      });
      rivetsW = (isSplitW
        ? rW.positions.filter((ry) => !isNearCut(ry, params.rivet.diameter / 2, moduleCutYs, 5))
        : rW.positions
      ).map((y) => y - W_CAD / 2);
    }

    // 2. Dựng k đoạn thanh ngang L (Top & Bottom — độc lập theo 4 cạnh)
    const segBoundsL: Array<{ x0: number; x1: number }> = [];
    if (!swapOuterBars) {
      let cur = -L_CAD / 2;
      for (const segLen of splitPlanL.outerLengths) {
        segBoundsL.push({ x0: cur, x1: cur + segLen });
        cur += segLen;
      }
    } else {
      let cur = -L_in / 2;
      for (const segLen of splitPlanL.innerLengths) {
        segBoundsL.push({ x0: cur, x1: cur + segLen });
        cur += segLen;
      }
    }

    const horizSegments: HorizontalSegmentMeshData[] = segBoundsL.map((seg, segIdx) => {
      const hasLeft = segIdx === 0;
      const hasRight = segIdx === segBoundsL.length - 1;

      const topHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
      for (const h of resolvedTopHoles) {
        const cx = h.pos - L_CAD / 2;
        if (cx > seg.x0 + 0.5 && cx < seg.x1 - 0.5) {
          topHoles.push({ cx, cy: W_CAD / 2 - h.edgeOffsetY, spec: h.spec, rot: 0 });
        }
      }
      const botHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
      for (const h of resolvedBottomHoles) {
        const cx = h.pos - L_CAD / 2;
        if (cx > seg.x0 + 0.5 && cx < seg.x1 - 0.5) {
          botHoles.push({ cx, cy: -(W_CAD / 2 - h.edgeOffsetY), spec: h.spec, rot: 0 });
        }
      }

      const topBoltGeo = makeExtrudedRect(seg.x0, seg.x1, W_in / 2, W_CAD / 2, t, topHoles);
      const botBoltGeo = makeExtrudedRect(seg.x0, seg.x1, -W_CAD / 2, -W_in / 2, t, botHoles);

      // Cánh ôm A của thanh ngang L
      let wingAX0 = seg.x0;
      let wingAX1 = seg.x1;
      let chL = 0;
      let chR = 0;

      if (!swapOuterBars) {
        if (mode === 'outward-insert') {
          if (hasLeft) wingAX0 = Math.min(seg.x1, seg.x0 + dims.outerInsertNotchLength);
          if (hasRight) wingAX1 = Math.max(wingAX0, seg.x1 - dims.outerInsertNotchLength);
        } else if (mode === 'outward-wrap') {
          chL = hasLeft ? dims.outwardWrapChamfer : 0;
          chR = hasRight ? dims.outwardWrapChamfer : 0;
        }
      } else {
        if (mode === 'inward') {
          const notch = Math.max(0, B - t);
          if (hasLeft) wingAX0 = seg.x0 - notch;
          if (hasRight) wingAX1 = seg.x1 + notch;
        }
      }

      const wingAGeo =
        wingAX1 - wingAX0 > 1
          ? makeWingASegmentGeo(
              wingAX0,
              wingAX1,
              A,
              t,
              chL,
              chR,
              rivetsL,
              params.rivet.diameter,
            )
          : null;

      // Gờ ngoài G của thanh ngang L (chỉ Bích U)
      let lipGeo: THREE.ExtrudeGeometry | null = null;
      const topEndLipTabs: BoxTab3D[] = [];
      const botEndLipTabs: BoxTab3D[] = [];
      if (isU && lipDepth > 0.4) {
        let lx0 = seg.x0;
        let lx1 = seg.x1;
        if (!swapOuterBars) {
          if (mode === 'inward') {
            if (hasLeft) lx0 = Math.min(seg.x1, seg.x0 + B);
            if (hasRight) lx1 = Math.max(lx0, seg.x1 - B);
          } else if (mode === 'outward-insert' && closedCorners) {
            // Tai gờ đầu ngắn gập 90° về phía -Z tại 2 đầu mút ngoài cùng Cạnh phủ (kín góc ngoài, không xuyên cắt Cạnh lọt lòng)
            const endTabLen = Math.max(0.5, B - t);
            const cz = -(t + lipDepth / 2);
            const cyTop = W_in / 2 + endTabLen / 2;
            const cyBot = -cyTop;
            if (hasLeft) {
              const cx = seg.x0 + t / 2;
              topEndLipTabs.push({ cx, cy: cyTop, cz, sx: t, sy: endTabLen, sz: lipDepth });
              botEndLipTabs.push({ cx, cy: cyBot, cz, sx: t, sy: endTabLen, sz: lipDepth });
            }
            if (hasRight) {
              const cx = seg.x1 - t / 2;
              topEndLipTabs.push({ cx, cy: cyTop, cz, sx: t, sy: endTabLen, sz: lipDepth });
              botEndLipTabs.push({ cx, cy: cyBot, cz, sx: t, sy: endTabLen, sz: lipDepth });
            }
          }
        } else if (mode === 'inward' && closedCorners) {
          if (hasLeft) lx0 = seg.x0 + t;
          if (hasRight) lx1 = seg.x1 - t;
        }
        if (lx1 - lx0 > 1) {
          lipGeo = makeExtrudedRect(lx0, lx1, 0, lipDepth, t);
        }
      }

      return {
        segIdx,
        topBoltGeo,
        botBoltGeo,
        wingAGeo,
        lipGeo,
        topEndLipTabs,
        botEndLipTabs,
        topHoles,
        botHoles,
      };
    });

    // 3. Dựng k đoạn thanh đứng W (Right & Left — độc lập theo 4 cạnh, Y 3D hướng lên nên cy = W_CAD/2 - pos)
    const segBoundsW: Array<{ y0: number; y1: number }> = [];
    if (swapOuterBars) {
      let cur = -W_CAD / 2;
      for (const segLen of splitPlanW.outerLengths) {
        segBoundsW.push({ y0: cur, y1: cur + segLen });
        cur += segLen;
      }
    } else {
      let cur = -W_in / 2;
      for (const segLen of splitPlanW.innerLengths) {
        segBoundsW.push({ y0: cur, y1: cur + segLen });
        cur += segLen;
      }
    }

    const vertSegments: VerticalSegmentMeshData[] = segBoundsW.map((seg, segIdx) => {
      const hasBot = segIdx === 0;
      const hasTop = segIdx === segBoundsW.length - 1;

      const rightHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
      for (const h of resolvedRightHoles) {
        const cy = W_CAD / 2 - h.pos;
        if (cy > seg.y0 + 0.5 && cy < seg.y1 - 0.5) {
          rightHoles.push({ cx: L_CAD / 2 - h.edgeOffsetY, cy, spec: h.spec, rot: Math.PI / 2 });
        }
      }
      const leftHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
      for (const h of resolvedLeftHoles) {
        const cy = W_CAD / 2 - h.pos;
        if (cy > seg.y0 + 0.5 && cy < seg.y1 - 0.5) {
          leftHoles.push({ cx: -(L_CAD / 2 - h.edgeOffsetY), cy, spec: h.spec, rot: Math.PI / 2 });
        }
      }

      const rightBoltGeo = makeExtrudedRect(L_in / 2, L_CAD / 2, seg.y0, seg.y1, t, rightHoles);
      const leftBoltGeo = makeExtrudedRect(-L_CAD / 2, -L_in / 2, seg.y0, seg.y1, t, leftHoles);

      let wWingY0 = seg.y0;
      let wWingY1 = seg.y1;
      let chB = 0;
      let chT = 0;

      if (swapOuterBars) {
        if (mode === 'outward-insert') {
          if (hasBot) wWingY0 = Math.min(seg.y1, seg.y0 + dims.outerInsertNotchLength);
          if (hasTop) wWingY1 = Math.max(wWingY0, seg.y1 - dims.outerInsertNotchLength);
        } else if (mode === 'outward-wrap') {
          chB = hasBot ? dims.outwardWrapChamfer : 0;
          chT = hasTop ? dims.outwardWrapChamfer : 0;
        }
      } else if (mode === 'inward') {
        const notch = Math.max(0, B - t);
        if (hasBot) wWingY0 = seg.y0 - notch;
        if (hasTop) wWingY1 = seg.y1 + notch;
      }

      const wingAGeo =
        wWingY1 - wWingY0 > 1
          ? makeWingASegmentGeo(
              wWingY0,
              wWingY1,
              A,
              t,
              chB,
              chT,
              rivetsW,
              params.rivet.diameter,
            )
          : null;

      let lipGeo: THREE.ExtrudeGeometry | null = null;
      const rightEndLipTabs: BoxTab3D[] = [];
      const leftEndLipTabs: BoxTab3D[] = [];
      if (isU && lipDepth > 0.4) {
        let ly0 = seg.y0;
        let ly1 = seg.y1;
        if (swapOuterBars) {
          if (mode === 'inward') {
            if (hasBot) ly0 = Math.min(seg.y1, seg.y0 + B);
            if (hasTop) ly1 = Math.max(ly0, seg.y1 - B);
          } else if (mode === 'outward-insert' && closedCorners) {
            // Tai gờ đầu ngắn gập 90° về phía -Z tại 2 đầu mút ngoài cùng Cạnh phủ đứng
            const endTabLen = Math.max(0.5, B - t);
            const cz = -(t + lipDepth / 2);
            const cxRight = L_in / 2 + endTabLen / 2;
            const cxLeft = -cxRight;
            if (hasBot) {
              const cy = seg.y0 + t / 2;
              rightEndLipTabs.push({ cx: cxRight, cy, cz, sx: endTabLen, sy: t, sz: lipDepth });
              leftEndLipTabs.push({ cx: cxLeft, cy, cz, sx: endTabLen, sy: t, sz: lipDepth });
            }
            if (hasTop) {
              const cy = seg.y1 - t / 2;
              rightEndLipTabs.push({ cx: cxRight, cy, cz, sx: endTabLen, sy: t, sz: lipDepth });
              leftEndLipTabs.push({ cx: cxLeft, cy, cz, sx: endTabLen, sy: t, sz: lipDepth });
            }
          }
        } else if (mode === 'inward' && closedCorners) {
          if (hasBot) ly0 = seg.y0 + t;
          if (hasTop) ly1 = seg.y1 - t;
        }
        if (ly1 - ly0 > 1) {
          lipGeo = makeExtrudedRect(ly0, ly1, 0, lipDepth, t);
        }
      }

      return {
        segIdx,
        rightBoltGeo,
        leftBoltGeo,
        wingAGeo,
        lipGeo,
        rightEndLipTabs,
        leftEndLipTabs,
        rightHoles,
        leftHoles,
      };
    });

    const wingAY =
      mode === 'inward' ? W_CAD / 2 - t : mode === 'outward-insert' ? W_in / 2 - t : W_in / 2;
    const wingAX =
      mode === 'inward' ? L_CAD / 2 - t : mode === 'outward-insert' ? L_in / 2 - t : L_in / 2;
    const lipY = mode === 'inward' ? W_in / 2 : W_CAD / 2 - t;
    const lipX = mode === 'inward' ? L_in / 2 : L_CAD / 2 - t;

    const ductLipMm = getSimulatedDuctLipMm(flangeType, ductType, orientation, A, B);
    const ductLen = Math.max(240, A * 2.6);
    const maxDim = Math.max(L_CAD, W_CAD, 250);
    const fitScale = 7.2 / (maxDim * MM_TO_SCENE);

    return {
      mode,
      isSplitL,
      isSplitW,
      L_CAD,
      W_CAD,
      t,
      horizSegments,
      vertSegments,
      wingAY,
      wingAX,
      lipY,
      lipX,
      ductLipMm,
      ductLen,
      maxDim,
      fitScale,
    };
  }, [
    flangeType,
    isU,
    isV8,
    lipG,
    closedCorners,
    L,
    W,
    A,
    B,
    t,
    ductType,
    orientation,
    swapOuterBars,
    splitCountL,
    splitCountW,
    params,
    computed,
  ]);

  const {
    mode,
    isSplitL,
    isSplitW,
    t: thk,
    horizSegments,
    vertSegments,
    wingAY,
    wingAX,
    lipY,
    lipX,
    ductLipMm,
    ductLen,
    maxDim,
    fitScale,
  } = sceneData;

  const segCount = horizSegments.length;
  const vSegCount = vertSegments.length;
  const clusterStepX = isSplitL
    ? (0.016 + explode * 0.12) * maxDim * MM_TO_SCENE
    : 0;
  const clusterStepY = isSplitW
    ? (0.016 + explode * 0.12) * maxDim * MM_TO_SCENE
    : 0;
  const explodeY = isSplitL
    ? explode * maxDim * 0.04 * MM_TO_SCENE
    : isSplitW
      ? ((vSegCount - 1) / 2) * clusterStepY
      : explode * maxDim * 0.16 * MM_TO_SCENE;
  const sideExplodeX = isSplitL
    ? ((segCount - 1) / 2) * clusterStepX
    : explode * maxDim * 0.16 * MM_TO_SCENE;
  const ductShiftZ = -explode * maxDim * 0.22 * MM_TO_SCENE;

  // Tự động ẩn miệng ống 3D khi bật chế độ chia module!
  const effectiveShowDuct = showDuct && !isSplitL && !isSplitW;

  const outerMat = useMemo(
    () => ({ color: '#cbd5e1', metalness: 0.72, roughness: 0.28 }),
    [],
  );
  const midSegMat = useMemo(
    () => ({ color: '#bae6fd', metalness: 0.68, roughness: 0.3 }),
    [],
  );
  const innerMat = useMemo(
    () => ({ color: '#94a3b8', metalness: 0.74, roughness: 0.3 }),
    [],
  );
  const ductMat = useMemo(
    () => ({
      color: '#64748b',
      metalness: 0.55,
      roughness: 0.42,
      transparent: true,
      opacity: 0.78,
    }),
    [],
  );
  const lipHighlightMat = useMemo(
    () => ({ color: '#38bdf8', metalness: 0.5, roughness: 0.35 }),
    [],
  );

  const ductWallT = 1.4 * MM_TO_SCENE;
  const dX = L * MM_TO_SCENE;
  const dY = W * MM_TO_SCENE;
  const dL = ductLen * MM_TO_SCENE;
  const lip8 = 8 * MM_TO_SCENE;

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleGroupContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleHoleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
  };

  const handleHoleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
  };

  const renderHoleHitCylinders = (
    holes: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }>,
    keyPrefix: string,
  ) =>
    holes.map((h, hi) => {
      const hitR =
        (h.spec.shape === 'round'
          ? h.spec.diameter / 2
          : Math.max(h.spec.ovalWidth, h.spec.ovalLength) / 2) + 2;
      return (
        <mesh
          key={`${keyPrefix}-${hi}`}
          position={[h.cx * MM_TO_SCENE, h.cy * MM_TO_SCENE, -(thk / 2) * MM_TO_SCENE]}
          rotation={[Math.PI / 2, 0, 0]}
          onDoubleClick={handleHoleDoubleClick}
          onContextMenu={handleHoleContextMenu}
        >
          <cylinderGeometry
            args={[hitR * MM_TO_SCENE, hitR * MM_TO_SCENE, (thk + 1.5) * MM_TO_SCENE, 10]}
          />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      );
    });

  return (
    <group scale={fitScale} onDoubleClick={handleDoubleClick} onContextMenu={handleGroupContextMenu}>
      {/* === 1 & 2. THANH NGANG L (TRÊN & DƯỚI — chia k đoạn khi bật Module chiều L) === */}
      {horizSegments.map((seg) => {
        const isMiddle = isSplitL && seg.segIdx > 0 && seg.segIdx < segCount - 1;
        const segShiftX = isSplitL ? (seg.segIdx - (segCount - 1) / 2) * clusterStepX : 0;
        // Các đầu mút C-frame khóa chặt với thanh đứng W khi explode; đoạn giữa tách nhẹ theo Y nếu kéo Tách mảnh
        const segShiftY = isSplitL ? (isMiddle ? explodeY : 0) : explodeY;
        const mat = isMiddle ? midSegMat : swapOuterBars ? innerMat : outerMat;

        return (
          <React.Fragment key={seg.segIdx}>
            {/* Đoạn trên (TOP) */}
            <group position={[segShiftX, segShiftY, 0]}>
              <mesh
                geometry={seg.topBoltGeo}
                position={[0, 0, -thk * MM_TO_SCENE]}
                castShadow
                receiveShadow
              >
                <meshStandardMaterial {...mat} />
              </mesh>
              {renderHoleHitCylinders(seg.topHoles, `th-${seg.segIdx}`)}
              {seg.wingAGeo && (
                <mesh
                  geometry={seg.wingAGeo}
                  position={[0, wingAY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                  receiveShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
              {seg.lipGeo && (
                <mesh
                  geometry={seg.lipGeo}
                  position={[0, lipY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
              {seg.topEndLipTabs.map((tab, ti) => (
                <mesh
                  key={`top-end-lip-${seg.segIdx}-${ti}`}
                  position={[
                    tab.cx * MM_TO_SCENE,
                    tab.cy * MM_TO_SCENE,
                    tab.cz * MM_TO_SCENE,
                  ]}
                  castShadow
                  receiveShadow
                >
                  <boxGeometry
                    args={[
                      tab.sx * MM_TO_SCENE,
                      tab.sy * MM_TO_SCENE,
                      tab.sz * MM_TO_SCENE,
                    ]}
                  />
                  <meshStandardMaterial {...mat} />
                </mesh>
              ))}
            </group>

            {/* Đoạn dưới (BOTTOM) */}
            <group position={[segShiftX, -segShiftY, 0]}>
              <mesh
                geometry={seg.botBoltGeo}
                position={[0, 0, -thk * MM_TO_SCENE]}
                castShadow
                receiveShadow
              >
                <meshStandardMaterial {...mat} />
              </mesh>
              {renderHoleHitCylinders(seg.botHoles, `bh-${seg.segIdx}`)}
              {seg.wingAGeo && (
                <mesh
                  geometry={seg.wingAGeo}
                  position={[0, -(wingAY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                  receiveShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
              {seg.lipGeo && (
                <mesh
                  geometry={seg.lipGeo}
                  position={[0, -(lipY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
              {seg.botEndLipTabs.map((tab, ti) => (
                <mesh
                  key={`bot-end-lip-${seg.segIdx}-${ti}`}
                  position={[
                    tab.cx * MM_TO_SCENE,
                    tab.cy * MM_TO_SCENE,
                    tab.cz * MM_TO_SCENE,
                  ]}
                  castShadow
                  receiveShadow
                >
                  <boxGeometry
                    args={[
                      tab.sx * MM_TO_SCENE,
                      tab.sy * MM_TO_SCENE,
                      tab.sz * MM_TO_SCENE,
                    ]}
                  />
                  <meshStandardMaterial {...mat} />
                </mesh>
              ))}
            </group>
          </React.Fragment>
        );
      })}

      {/* === 3 & 4. CÁC ĐOẠN THANH ĐỨNG W PHẢI & TRÁI === */}
      {vertSegments.map((vseg) => {
        const isMiddleW = isSplitW && vseg.segIdx > 0 && vseg.segIdx < vSegCount - 1;
        const vSegShiftY = isSplitW ? (vseg.segIdx - (vSegCount - 1) / 2) * clusterStepY : 0;
        const vSideShiftX = isSplitW
          ? isMiddleW
            ? explode * maxDim * 0.04 * MM_TO_SCENE
            : sideExplodeX
          : sideExplodeX;
        const vMat = isMiddleW ? midSegMat : swapOuterBars ? outerMat : innerMat;

        return (
          <React.Fragment key={`v-${vseg.segIdx}`}>
            <group position={[vSideShiftX, vSegShiftY, 0]}>
              <mesh
                geometry={vseg.rightBoltGeo}
                position={[0, 0, -thk * MM_TO_SCENE]}
                castShadow
                receiveShadow
              >
                <meshStandardMaterial {...vMat} />
              </mesh>
              {renderHoleHitCylinders(vseg.rightHoles, `rh-${vseg.segIdx}`)}
              {vseg.wingAGeo && (
                <mesh
                  geometry={vseg.wingAGeo}
                  position={[wingAX * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, Math.PI / 2, 0]}
                  castShadow
                  receiveShadow
                >
                  <meshStandardMaterial {...vMat} />
                </mesh>
              )}
              {vseg.lipGeo && (
                <mesh
                  geometry={vseg.lipGeo}
                  position={[lipX * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, Math.PI / 2, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...vMat} />
                </mesh>
              )}
              {vseg.rightEndLipTabs.map((tab, ti) => (
                <mesh
                  key={`right-end-lip-${vseg.segIdx}-${ti}`}
                  position={[
                    tab.cx * MM_TO_SCENE,
                    tab.cy * MM_TO_SCENE,
                    tab.cz * MM_TO_SCENE,
                  ]}
                  castShadow
                  receiveShadow
                >
                  <boxGeometry
                    args={[
                      tab.sx * MM_TO_SCENE,
                      tab.sy * MM_TO_SCENE,
                      tab.sz * MM_TO_SCENE,
                    ]}
                  />
                  <meshStandardMaterial {...vMat} />
                </mesh>
              ))}
            </group>

            <group position={[-vSideShiftX, vSegShiftY, 0]}>
              <mesh
                geometry={vseg.leftBoltGeo}
                position={[0, 0, -thk * MM_TO_SCENE]}
                castShadow
                receiveShadow
              >
                <meshStandardMaterial {...vMat} />
              </mesh>
              {renderHoleHitCylinders(vseg.leftHoles, `lh-${vseg.segIdx}`)}
              {vseg.wingAGeo && (
                <mesh
                  geometry={vseg.wingAGeo}
                  position={[-(wingAX + thk) * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, Math.PI / 2, 0]}
                  castShadow
                  receiveShadow
                >
                  <meshStandardMaterial {...vMat} />
                </mesh>
              )}
              {vseg.lipGeo && (
                <mesh
                  geometry={vseg.lipGeo}
                  position={[-(lipX + thk) * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, Math.PI / 2, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...vMat} />
                </mesh>
              )}
              {vseg.leftEndLipTabs.map((tab, ti) => (
                <mesh
                  key={`left-end-lip-${vseg.segIdx}-${ti}`}
                  position={[
                    tab.cx * MM_TO_SCENE,
                    tab.cy * MM_TO_SCENE,
                    tab.cz * MM_TO_SCENE,
                  ]}
                  castShadow
                  receiveShadow
                >
                  <boxGeometry
                    args={[
                      tab.sx * MM_TO_SCENE,
                      tab.sy * MM_TO_SCENE,
                      tab.sz * MM_TO_SCENE,
                    ]}
                  />
                  <meshStandardMaterial {...vMat} />
                </mesh>
              ))}
            </group>
          </React.Fragment>
        );
      })}

      {/* === 5. ĐOẠN MIỆNG ỐNG MÔ PHỎNG (tự động ẩn khi chia module chiều L!) === */}
      {effectiveShowDuct && (
        <group position={[0, 0, ductShiftZ]}>
          {(() => {
            const ductWrapsOutside = mode !== 'outward-wrap';
            const sign = ductWrapsOutside ? 1 : -1;
            const topY = dY / 2 + (sign * ductWallT) / 2;
            const rightX = dX / 2 + (sign * ductWallT) / 2;
            const zFront = mode === 'outward-insert' ? -thk * MM_TO_SCENE : 0;
            const zMid = zFront - dL / 2;

            return (
              <>
                <mesh position={[0, topY, zMid]}>
                  <boxGeometry args={[dX + (ductWrapsOutside ? 2 * ductWallT : 0), ductWallT, dL]} />
                  <meshStandardMaterial {...ductMat} />
                </mesh>
                <mesh position={[0, -topY, zMid]}>
                  <boxGeometry args={[dX + (ductWrapsOutside ? 2 * ductWallT : 0), ductWallT, dL]} />
                  <meshStandardMaterial {...ductMat} />
                </mesh>
                <mesh position={[rightX, 0, zMid]}>
                  <boxGeometry args={[ductWallT, dY, dL]} />
                  <meshStandardMaterial {...ductMat} />
                </mesh>
                <mesh position={[-rightX, 0, zMid]}>
                  <boxGeometry args={[ductWallT, dY, dL]} />
                  <meshStandardMaterial {...ductMat} />
                </mesh>

                {ductLipMm === 8 && (
                  <group position={[0, 0, ductWallT / 2 + 0.004]}>
                    <mesh position={[0, dY / 2 + lip8 / 2 - ductWallT, 0]}>
                      <boxGeometry args={[dX, lip8, ductWallT]} />
                      <meshStandardMaterial {...lipHighlightMat} />
                    </mesh>
                    <mesh position={[0, -(dY / 2 + lip8 / 2 - ductWallT), 0]}>
                      <boxGeometry args={[dX, lip8, ductWallT]} />
                      <meshStandardMaterial {...lipHighlightMat} />
                    </mesh>
                    <mesh position={[dX / 2 + lip8 / 2 - ductWallT, 0, 0]}>
                      <boxGeometry args={[lip8, dY, ductWallT]} />
                      <meshStandardMaterial {...lipHighlightMat} />
                    </mesh>
                    <mesh position={[-(dX / 2 + lip8 / 2 - ductWallT), 0, 0]}>
                      <boxGeometry args={[lip8, dY, ductWallT]} />
                      <meshStandardMaterial {...lipHighlightMat} />
                    </mesh>
                  </group>
                )}
              </>
            );
          })()}
        </group>
      )}
    </group>
  );
};
