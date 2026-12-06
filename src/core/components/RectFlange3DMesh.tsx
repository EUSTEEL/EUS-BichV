import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../geometry2d';
import {
  computeEdgeHoleDistribution,
  computeRivetPositions,
  getEffectiveCornerHoleSpec,
} from '../holeDistribution';
import {
  computeRectAssemblyDimensions,
  getSimulatedDuctLipMm,
  resolveModuleSegmentLengths,
} from '../thicknessGeometry';
import type { BichUParams, BichVParams, HoleSpec, Phase1FlangeId } from '../types';

const MM_TO_SCENE = 0.01;

function holeHalfExtent(spec: HoleSpec): number {
  if (spec.shape === 'round') return spec.diameter / 2;
  return (spec.ovalOrientation ?? 'along') === 'along' ? spec.ovalLength / 2 : spec.ovalWidth / 2;
}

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
  x0: number,
  x1: number,
  wingA: number,
  thickness: number,
  chamferLeft: number,
  chamferRight: number,
  rivetXs: number[],
  rivetDia: number,
): THREE.ExtrudeGeometry {
  const zLen = Math.max(2, wingA - thickness);
  const span = Math.max(1, x1 - x0);
  const chL = Math.max(0, Math.min(chamferLeft, zLen - 0.5, span / 2 - 0.5));
  const chR = Math.max(0, Math.min(chamferRight, zLen - 0.5, span / 2 - 0.5));

  const shape = new THREE.Shape();
  shape.moveTo(x0 * MM_TO_SCENE, 0);
  shape.lineTo(x1 * MM_TO_SCENE, 0);
  if (chR > 0.5) {
    shape.lineTo(x1 * MM_TO_SCENE, (zLen - chR) * MM_TO_SCENE);
    shape.lineTo((x1 - chR) * MM_TO_SCENE, zLen * MM_TO_SCENE);
  } else {
    shape.lineTo(x1 * MM_TO_SCENE, zLen * MM_TO_SCENE);
  }
  if (chL > 0.5) {
    shape.lineTo((x0 + chL) * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.lineTo(x0 * MM_TO_SCENE, (zLen - chL) * MM_TO_SCENE);
  } else {
    shape.lineTo(x0 * MM_TO_SCENE, zLen * MM_TO_SCENE);
  }
  shape.closePath();

  const rivetZ = zLen / 2;
  for (const rx of rivetXs) {
    if (rx > x0 + rivetDia && rx < x1 - rivetDia) {
      addRoundHolePath(shape, rx, rivetZ, rivetDia);
    }
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.5, thickness) * MM_TO_SCENE,
    bevelEnabled: false,
    curveSegments: 12,
  });
}

interface OuterSegmentMeshData {
  segIdx: number;
  topBoltGeo: THREE.ExtrudeGeometry;
  botBoltGeo: THREE.ExtrudeGeometry;
  wingAGeo: THREE.ExtrudeGeometry | null;
  lipGeo: THREE.ExtrudeGeometry | null;
}

interface RectFlange3DMeshProps {
  flangeType: 'bich-v-vuong' | 'bich-u-vuong';
  params: BichVParams | BichUParams;
  showDuct: boolean;
  explode: number;
  onQuickInteract?: (clientX: number, clientY: number) => void;
}

export const RectFlange3DMesh: React.FC<RectFlange3DMeshProps> = ({
  flangeType,
  params,
  showDuct,
  explode,
  onQuickInteract,
}) => {
  const isU = flangeType === 'bich-u-vuong';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, wingA: A, wingB: B, thickness: t, ductType, orientation, swapOuterBars } = params;

  const sceneData = useMemo(() => {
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
    const moduleLengths = resolveModuleSegmentLengths(dims.L_CAD, params.moduleSplit);
    const isSplitL = moduleLengths.length > 1;
    const moduleCutXs: number[] = [];
    if (isSplitL) {
      let acc = 0;
      for (let i = 0; i < moduleLengths.length - 1; i++) {
        acc += moduleLengths[i];
        moduleCutXs.push(acc);
      }
    }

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

    const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
    const bodySpec = params.holes.bodyHole;
    const cHalf = holeHalfExtent(cornerSpec);
    const bHalf = holeHalfExtent(bodySpec);

    const distL = {
      ...rawDistL,
      cornerPositions: isSplitL
        ? rawDistL.cornerPositions.filter((x) => !isNearCut(x, cHalf, moduleCutXs, 5))
        : rawDistL.cornerPositions,
      bodyPositions: isSplitL
        ? rawDistL.bodyPositions.filter((x) => !isNearCut(x, bHalf, moduleCutXs, 5))
        : rawDistL.bodyPositions,
    };

    const P = dims.outerBarSpan;
    const Q = dims.innerBarFullSpan;
    const P_in = P - 2 * B;
    const Q_in = Q - 2 * B;
    const outerDist = swapOuterBars ? distW : distL;
    const innerDist = swapOuterBars ? distL : distW;
    const dLo = dims.holeEdgeOffset;

    const cornerRotH = (cornerSpec.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotH = (bodySpec.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotV = (bodySpec.ovalOrientation ?? 'along') === 'along' ? Math.PI / 2 : 0;

    // 1. Đinh tán cánh ôm A
    let outerRivets: number[] = [];
    let innerRivets: number[] = [];
    if (params.rivet.mode === 'rivet') {
      const safeStart =
        mode === 'outward-insert'
          ? dims.outerInsertNotchLength
          : mode === 'outward-wrap'
            ? dims.outwardWrapChamfer
            : Math.max(t, B * 0.5);
      const rOut = computeRivetPositions({
        safeStart,
        safeEnd: P - safeStart,
        maxStep: params.rivet.maxStep,
      });
      outerRivets = (!swapOuterBars && isSplitL
        ? rOut.positions.filter((rx) => !isNearCut(rx, params.rivet.diameter / 2, moduleCutXs, 5))
        : rOut.positions
      ).map((x) => x - P / 2);

      const rIn = computeRivetPositions({
        safeStart: -Q_in / 2,
        safeEnd: Q_in / 2,
        maxStep: params.rivet.maxStep,
      });
      innerRivets = rIn.positions;
    }

    // 2. Các đoạn của 2 thanh phủ bì (chia theo moduleLengths nếu chiều L chia module)
    const outerSegBounds: Array<{ x0: number; x1: number }> = [];
    if (!swapOuterBars && isSplitL) {
      let cur = -P / 2;
      for (const segL of moduleLengths) {
        outerSegBounds.push({ x0: cur, x1: cur + segL });
        cur += segL;
      }
    } else {
      outerSegBounds.push({ x0: -P / 2, x1: P / 2 });
    }

    const lipDepth = Math.max(0, lipG - t);
    const outerSegments: OuterSegmentMeshData[] = outerSegBounds.map((seg, segIdx) => {
      const hasLeft = segIdx === 0;
      const hasRight = segIdx === outerSegBounds.length - 1;
      const topBoltY = Q / 2 - dLo;
      const botBoltY = -(Q / 2 - dLo);

      const topHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
      if (params.holes.enabled) {
        for (const xAbs of outerDist.cornerPositions) {
          const cx = xAbs - P / 2;
          if (cx > seg.x0 + 0.5 && cx < seg.x1 - 0.5) {
            topHoles.push({ cx, cy: topBoltY, spec: cornerSpec, rot: cornerRotH });
          }
        }
        for (const xAbs of outerDist.bodyPositions) {
          const cx = xAbs - P / 2;
          if (cx > seg.x0 + 0.5 && cx < seg.x1 - 0.5) {
            topHoles.push({ cx, cy: topBoltY, spec: bodySpec, rot: bodyRotH });
          }
        }
      }
      const botHoles = topHoles.map((h) => ({ ...h, cy: botBoltY }));

      const topBoltGeo = makeExtrudedRect(seg.x0, seg.x1, Q_in / 2, Q / 2, t, topHoles);
      const botBoltGeo = makeExtrudedRect(seg.x0, seg.x1, -Q / 2, -Q_in / 2, t, botHoles);

      // Cánh ôm A của thanh phủ bì:
      // - outward-insert: khấu vuông mỗi đầu B + t -> đoạn nằm trong [-(P_in/2 - t), +(P_in/2 - t)]
      // - outward-wrap: vát 45° nửa cánh ôm A/2 ở 2 góc ngoài
      // - inward: chạy hết từ seg.x0 đến seg.x1
      let wingAX0 = seg.x0;
      let wingAX1 = seg.x1;
      if (mode === 'outward-insert') {
        if (hasLeft) wingAX0 = Math.min(seg.x1, seg.x0 + dims.outerInsertNotchLength);
        if (hasRight) wingAX1 = Math.max(wingAX0, seg.x1 - dims.outerInsertNotchLength);
      }

      const wingAGeo =
        wingAX1 - wingAX0 > 1
          ? makeWingASegmentGeo(
              wingAX0,
              wingAX1,
              A,
              t,
              mode === 'outward-wrap' && hasLeft ? dims.outwardWrapChamfer : 0,
              mode === 'outward-wrap' && hasRight ? dims.outwardWrapChamfer : 0,
              outerRivets,
              params.rivet.diameter,
            )
          : null;

      let lipGeo: THREE.ExtrudeGeometry | null = null;
      if (isU && lipDepth > 0.4) {
        let lx0 = seg.x0;
        let lx1 = seg.x1;
        if (mode === 'inward') {
          if (hasLeft) lx0 = Math.min(seg.x1, seg.x0 + B);
          if (hasRight) lx1 = Math.max(lx0, seg.x1 - B);
        }
        if (lx1 - lx0 > 1) {
          lipGeo = makeExtrudedRect(lx0, lx1, 0, lipDepth, t);
        }
      }

      return { segIdx, topBoltGeo, botBoltGeo, wingAGeo, lipGeo };
    });

    // 3. Cánh lỗ B thanh lọt lòng (Left & Right)
    const rightBoltX = P / 2 - dLo;
    const rightBoltHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
    if (params.holes.enabled) {
      for (const y of innerDist.bodyPositions) {
        rightBoltHoles.push({ cx: rightBoltX, cy: y - Q / 2, spec: bodySpec, rot: bodyRotV });
      }
    }
    const rightBoltGeo = makeExtrudedRect(P_in / 2, P / 2, -Q_in / 2, Q_in / 2, t, rightBoltHoles);
    const leftBoltX = -(P / 2 - dLo);
    const leftBoltHoles = rightBoltHoles.map((h) => ({ ...h, cx: leftBoltX }));
    const leftBoltGeo = makeExtrudedRect(-P / 2, -P_in / 2, -Q_in / 2, Q_in / 2, t, leftBoltHoles);

    // 4. Cánh ôm A thanh lọt lòng (Left & Right):
    // - inward: dài Q - 2*t (chui lọt trong thanh phủ bì)
    // - outward-wrap & outward-insert: DÀI ĐÚNG W_in (= Q_in, tấm vuông trơn KHÔNG cắt bậc nhỏ t!)
    const innerWingAHalf = dims.innerBarWingASpan / 2;
    const innerWingAGeo = makeWingASegmentGeo(
      -innerWingAHalf,
      innerWingAHalf,
      A,
      t,
      0,
      0,
      innerRivets,
      params.rivet.diameter,
    );

    let innerLipGeo: THREE.ExtrudeGeometry | null = null;
    if (isU && lipDepth > 0.4) {
      const innerLipHalf =
        mode === 'inward'
          ? closedCorners
            ? Q_in / 2 - t
            : Q_in / 2
          : closedCorners
            ? Q / 2 - t
            : Q_in / 2;
      innerLipGeo = makeExtrudedRect(-innerLipHalf, innerLipHalf, 0, lipDepth, t);
    }

    const outerWingAY =
      mode === 'inward'
        ? Q / 2 - t
        : mode === 'outward-insert'
          ? Q_in / 2 - t
          : Q_in / 2;

    const innerWingAX =
      mode === 'inward'
        ? P / 2 - t
        : mode === 'outward-insert'
          ? P_in / 2 - t
          : P_in / 2;

    const outerLipY = mode === 'inward' ? Q_in / 2 : Q / 2 - t;
    const innerLipX = mode === 'inward' ? P_in / 2 : P / 2 - t;

    const ductLipMm = getSimulatedDuctLipMm(
      flangeType as Phase1FlangeId,
      ductType,
      orientation,
      A,
      B,
    );

    const ductSpanX = swapOuterBars ? W : L;
    const ductSpanY = swapOuterBars ? L : W;
    const ductLen = Math.max(240, A * 2.6);
    const maxDim = Math.max(dims.L_CAD, dims.W_CAD, 250);
    const fitScale = 7.2 / (maxDim * MM_TO_SCENE);

    return {
      mode,
      P,
      Q,
      t,
      outerSegments,
      rightBoltGeo,
      leftBoltGeo,
      innerWingAGeo,
      innerLipGeo,
      outerWingAY,
      innerWingAX,
      outerLipY,
      innerLipX,
      ductLipMm,
      ductSpanX,
      ductSpanY,
      ductLen,
      fitScale,
    };
  }, [
    flangeType,
    isU,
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
    params,
  ]);

  const {
    mode,
    t: thk,
    outerSegments,
    outerWingAY,
    innerWingAX,
    outerLipY,
    innerLipX,
    ductLipMm,
    ductSpanX,
    ductSpanY,
    ductLen,
    fitScale,
  } = sceneData;

  const baseScaleDim = Math.max(sceneData.P, sceneData.Q);
  const explodeDist = explode * baseScaleDim * 0.16 * MM_TO_SCENE;
  const segExplodeGap =
    outerSegments.length > 1 ? explode * baseScaleDim * 0.08 * MM_TO_SCENE : 0;
  // Thanh lọt lòng (trái/phải) tách rộng hơn phần dịch X của đoạn đầu/cuối khi chia module để không bao giờ va chạm!
  const sideExplodeDist =
    explodeDist + ((outerSegments.length - 1) / 2) * segExplodeGap;
  const ductShiftZ = -explode * baseScaleDim * 0.22 * MM_TO_SCENE;

  const outerMat = useMemo(
    () => ({ color: '#cbd5e1', metalness: 0.72, roughness: 0.28 }),
    [],
  );
  const outerMatAlt = useMemo(
    () => ({ color: '#b6c4d6', metalness: 0.72, roughness: 0.29 }),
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
  const dX = ductSpanX * MM_TO_SCENE;
  const dY = ductSpanY * MM_TO_SCENE;
  const dL = ductLen * MM_TO_SCENE;
  const lip8 = 8 * MM_TO_SCENE;

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group
      scale={fitScale}
      rotation={[0, 0, swapOuterBars ? Math.PI / 2 : 0]}
      onDoubleClick={handleDoubleClick}
    >
      {/* === 1 & 2. THANH PHỦ BÌ TRÊN & DƯỚI (tách rõ từng đoạn module khi chia chiều L) === */}
      {outerSegments.map((seg) => {
        const segShiftX = (seg.segIdx - (outerSegments.length - 1) / 2) * segExplodeGap;
        const mat = seg.segIdx % 2 === 0 ? outerMat : outerMatAlt;

        return (
          <React.Fragment key={seg.segIdx}>
            {/* Đoạn trên (TOP) */}
            <group position={[segShiftX, explodeDist, 0]}>
              <mesh geometry={seg.topBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
                <meshStandardMaterial {...mat} />
              </mesh>
              {seg.wingAGeo && (
                <mesh
                  geometry={seg.wingAGeo}
                  position={[0, outerWingAY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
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
                  position={[0, outerLipY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
            </group>

            {/* Đoạn dưới (BOTTOM) */}
            <group position={[segShiftX, -explodeDist, 0]}>
              <mesh geometry={seg.botBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
                <meshStandardMaterial {...mat} />
              </mesh>
              {seg.wingAGeo && (
                <mesh
                  geometry={seg.wingAGeo}
                  position={[0, -(outerWingAY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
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
                  position={[0, -(outerLipY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  castShadow
                >
                  <meshStandardMaterial {...mat} />
                </mesh>
              )}
            </group>
          </React.Fragment>
        );
      })}

      {/* === 3. THANH LỌT LÒNG PHẢI (RIGHT — cạnh W luôn nguyên thanh vuông trơn) === */}
      <group position={[sideExplodeDist, 0, 0]}>
        <mesh geometry={sceneData.rightBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial {...innerMat} />
        </mesh>
        <mesh
          geometry={sceneData.innerWingAGeo}
          position={[innerWingAX * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
          rotation={[-Math.PI / 2, Math.PI / 2, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial {...innerMat} />
        </mesh>
        {sceneData.innerLipGeo && (
          <mesh
            geometry={sceneData.innerLipGeo}
            position={[innerLipX * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
            rotation={[-Math.PI / 2, Math.PI / 2, 0]}
            castShadow
          >
            <meshStandardMaterial {...innerMat} />
          </mesh>
        )}
      </group>

      {/* === 4. THANH LỌT LÒNG TRÁI (LEFT) === */}
      <group position={[-sideExplodeDist, 0, 0]}>
        <mesh geometry={sceneData.leftBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial {...innerMat} />
        </mesh>
        <mesh
          geometry={sceneData.innerWingAGeo}
          position={[-(innerWingAX + thk) * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
          rotation={[-Math.PI / 2, Math.PI / 2, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial {...innerMat} />
        </mesh>
        {sceneData.innerLipGeo && (
          <mesh
            geometry={sceneData.innerLipGeo}
            position={[-(innerLipX + thk) * MM_TO_SCENE, 0, -thk * MM_TO_SCENE]}
            rotation={[-Math.PI / 2, Math.PI / 2, 0]}
            castShadow
          >
            <meshStandardMaterial {...innerMat} />
          </mesh>
        )}
      </group>

      {/* === 5. ĐOẠN MIỆNG ỐNG MÔ PHỎNG === */}
      {showDuct && (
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
