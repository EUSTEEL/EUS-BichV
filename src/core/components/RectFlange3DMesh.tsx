import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../geometry2d';
import {
  computeEdgeHoleDistribution,
  computeRivetPositions,
  getEffectiveCornerHoleSpec,
} from '../holeDistribution';
import { computeRectAssemblyDimensions, getSimulatedDuctLipMm } from '../thicknessGeometry';
import type { BichUParams, BichVParams, HoleSpec, Phase1FlangeId } from '../types';

const MM_TO_SCENE = 0.01; // 100 mm = 1.0 scene unit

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

/**
 * Tạo hình học 3D cho cánh ôm A trong mặt phẳng (X, Z_depth) với Z_depth từ 0 (= mặt sau cánh lỗ -t) tới wingA - t:
 * - chamferMm > 0 (chỉ cho V Ống thường Quay Ngoài): vát 45° đúng nửa bề rộng cánh ôm (A/2 × A/2) ở 2 góc ngoài!
 * - chamferMm = 0: hình chữ nhật phẳng (dùng cho Quay Trong, thanh lọt lòng, và nhóm nhét trong lòng ống EI/V80×30/Bích U).
 */
function makeWingAGeometry(
  halfSpan: number,
  wingA: number,
  thickness: number,
  chamferMm: number,
  rivetXs: number[],
  rivetDia: number,
): THREE.ExtrudeGeometry {
  const zLen = Math.max(2, wingA - thickness);
  const shape = new THREE.Shape();
  const ch = Math.max(0, Math.min(chamferMm, zLen - 0.5, halfSpan - 1));

  if (ch > 0.5) {
    // Vát 45° nửa cánh ôm ở 2 góc ngoài (ch × ch) — KHÔNG vát hết cánh ôm!
    shape.moveTo(-halfSpan * MM_TO_SCENE, 0);
    shape.lineTo(halfSpan * MM_TO_SCENE, 0);
    shape.lineTo(halfSpan * MM_TO_SCENE, (zLen - ch) * MM_TO_SCENE);
    shape.lineTo((halfSpan - ch) * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.lineTo(-(halfSpan - ch) * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.lineTo(-halfSpan * MM_TO_SCENE, (zLen - ch) * MM_TO_SCENE);
    shape.closePath();
  } else {
    shape.moveTo(-halfSpan * MM_TO_SCENE, 0);
    shape.lineTo(halfSpan * MM_TO_SCENE, 0);
    shape.lineTo(halfSpan * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.lineTo(-halfSpan * MM_TO_SCENE, zLen * MM_TO_SCENE);
    shape.closePath();
  }

  const rivetZ = zLen / 2;
  for (const rx of rivetXs) {
    addRoundHolePath(shape, rx, rivetZ, rivetDia);
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.5, thickness) * MM_TO_SCENE,
    bevelEnabled: false,
    curveSegments: 12,
  });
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

    const P = dims.outerBarSpan;
    const Q = dims.innerBarFullSpan;
    const P_in = P - 2 * B;
    const Q_in = Q - 2 * B;
    const outerDist = swapOuterBars ? distW : distL;
    const innerDist = swapOuterBars ? distL : distW;
    const dLo = dims.holeEdgeOffset;

    const cornerSpec = getEffectiveCornerHoleSpec(params.holes);
    const bodySpec = params.holes.bodyHole;
    const cornerRotH = (cornerSpec.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotH = (bodySpec.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotV = (bodySpec.ovalOrientation ?? 'along') === 'along' ? Math.PI / 2 : 0;

    // 1. Cánh lỗ B thanh phủ bì (Top & Bottom)
    const topBoltY = Q / 2 - dLo;
    const topBoltHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
    if (params.holes.enabled) {
      for (const x of outerDist.cornerPositions) {
        topBoltHoles.push({ cx: x - P / 2, cy: topBoltY, spec: cornerSpec, rot: cornerRotH });
      }
      for (const x of outerDist.bodyPositions) {
        topBoltHoles.push({ cx: x - P / 2, cy: topBoltY, spec: bodySpec, rot: bodyRotH });
      }
    }
    const topBoltGeo = makeExtrudedRect(-P / 2, P / 2, Q_in / 2, Q / 2, t, topBoltHoles);

    const botBoltY = -(Q / 2 - dLo);
    const botBoltHoles = topBoltHoles.map((h) => ({ ...h, cy: botBoltY }));
    const botBoltGeo = makeExtrudedRect(-P / 2, P / 2, -Q / 2, -Q_in / 2, t, botBoltHoles);

    // 2. Cánh lỗ B thanh lọt lòng (Right & Left)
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

    // 3. Lỗ đinh tán trên cánh ôm A
    let outerRivets: number[] = [];
    let innerRivets: number[] = [];
    if (params.rivet.mode === 'rivet') {
      const rOut = computeRivetPositions({
        safeStart: mode === 'inward' ? -(P / 2 - Math.max(t, B * 0.5)) : -P_in / 2,
        safeEnd: mode === 'inward' ? P / 2 - Math.max(t, B * 0.5) : P_in / 2,
        maxStep: params.rivet.maxStep,
      });
      outerRivets = rOut.positions;

      const innerSafeHalf = mode === 'outward-insert' ? Q_in / 2 - t : Q_in / 2;
      const rIn = computeRivetPositions({
        safeStart: -innerSafeHalf,
        safeEnd: innerSafeHalf,
        maxStep: params.rivet.maxStep,
      });
      innerRivets = rIn.positions;
    }

    // 4. Cánh ôm A thanh phủ bì (Top & Bottom)
    // - inward: dài P, không vát, nằm ở mép ngoài Y ∈ [Q/2 - t, Q/2]
    // - outward-wrap: dài P, vát 45° nửa cánh ôm (A/2 × A/2), nằm ở Y ∈ [Q_in/2, Q_in/2 + t]
    // - outward-insert (V EI / V80×30 / Bích U): dài P_in (= L_in), KHÔNG vát, nằm TRONG lòng ống Y ∈ [Q_in/2 - t, Q_in/2]
    const outerWingAHalf = dims.outerBarWingASpan / 2;
    const outerWingAGeo = makeWingAGeometry(
      outerWingAHalf,
      A,
      t,
      dims.outwardWrapChamfer,
      outerRivets,
      params.rivet.diameter,
    );

    // 5. Cánh ôm A thanh lọt lòng (Left & Right)
    // - inward: dài Q - 2*t (tạo ngàm vuông B - t), nằm ở X ∈ [P/2 - t, P/2]
    // - outward-wrap: dài Q_in, nằm ở X ∈ [P_in/2, P_in/2 + t]
    // - outward-insert: dài Q_in - 2*t (chui lọt vào mặt trong cánh ôm phủ bì!), nằm ở X ∈ [P_in/2 - t, P_in/2]
    const innerWingAHalf = dims.innerBarWingASpan / 2;
    const innerWingAGeo = makeWingAGeometry(
      innerWingAHalf,
      A,
      t,
      0,
      innerRivets,
      params.rivet.diameter,
    );

    // 6. Gờ bẻ ngoài G (Bích U)
    // - Quay Ngoài (outward-insert):
    //   + Thanh phủ bì: gờ G LUÔN chạy suốt 100% chiều dài P (KHÔNG khấu bỏ 2 đầu!)
    //   + Thanh lọt lòng:
    //     * Hở 4 góc (mặc định): dài Q_in (chỉ hở 2 đầu cạnh ngắn mỗi đầu B!)
    //     * Kín 4 góc: dài Q - 2*t (ôm kín mặt trong gờ G thanh phủ bì!)
    let outerLipGeo: THREE.ExtrudeGeometry | null = null;
    let innerLipGeo: THREE.ExtrudeGeometry | null = null;
    const lipDepth = Math.max(0, lipG - t);
    if (isU && lipDepth > 0.4) {
      const outerLipHalf = mode === 'inward' ? P_in / 2 : P / 2;
      outerLipGeo = makeExtrudedRect(-outerLipHalf, outerLipHalf, 0, lipDepth, t);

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

    // Tọa độ đặt mặt trong (mặt đáy extrude +t) cho cánh ôm A & gờ G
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
      topBoltGeo,
      botBoltGeo,
      rightBoltGeo,
      leftBoltGeo,
      outerWingAGeo,
      innerWingAGeo,
      outerLipGeo,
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

  const explodeDist = explode * Math.max(sceneData.P, sceneData.Q) * 0.16 * MM_TO_SCENE;
  const ductShiftZ = -explode * Math.max(sceneData.P, sceneData.Q) * 0.22 * MM_TO_SCENE;

  const outerMat = useMemo(
    () => ({ color: '#cbd5e1', metalness: 0.72, roughness: 0.28 }),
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
      {/* === 1. THANH PHỦ BÌ TRÊN (TOP) === */}
      <group position={[0, explodeDist, 0]}>
        <mesh geometry={sceneData.topBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial {...outerMat} />
        </mesh>
        <mesh
          geometry={sceneData.outerWingAGeo}
          position={[0, outerWingAY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial {...outerMat} />
        </mesh>
        {sceneData.outerLipGeo && (
          <mesh
            geometry={sceneData.outerLipGeo}
            position={[0, outerLipY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
            rotation={[-Math.PI / 2, 0, 0]}
            castShadow
          >
            <meshStandardMaterial {...outerMat} />
          </mesh>
        )}
      </group>

      {/* === 2. THANH PHỦ BÌ DƯỚI (BOTTOM) === */}
      <group position={[0, -explodeDist, 0]}>
        <mesh geometry={sceneData.botBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial {...outerMat} />
        </mesh>
        <mesh
          geometry={sceneData.outerWingAGeo}
          position={[0, -(outerWingAY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial {...outerMat} />
        </mesh>
        {sceneData.outerLipGeo && (
          <mesh
            geometry={sceneData.outerLipGeo}
            position={[0, -(outerLipY + thk) * MM_TO_SCENE, -thk * MM_TO_SCENE]}
            rotation={[-Math.PI / 2, 0, 0]}
            castShadow
          >
            <meshStandardMaterial {...outerMat} />
          </mesh>
        )}
      </group>

      {/* === 3. THANH LỌT LÒNG PHẢI (RIGHT) === */}
      <group position={[explodeDist, 0, 0]}>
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
      <group position={[-explodeDist, 0, 0]}>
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

      {/* === 5. ĐOẠN MIỆNG ỐNG MÔ PHỎNG (EUSTEEL DUCT3D) === */}
      {showDuct && (
        <group position={[0, 0, ductShiftZ]}>
          {(() => {
            // - outward-wrap (V Ống thường Quay Ngoài): ống lọt TRONG lòng bích (mặt ngoài vách ống ở ±dX/2, ±dY/2), bắt đầu tại Z=0
            // - outward-insert (V EI / V80×30 / Bích U): ống bọc NGOÀI cánh ôm nhét trong (mặt trong vách ống ở ±dX/2, ±dY/2), tỳ vào mặt sau cánh lỗ tại Z=-t
            // - inward (Quay Trong): ống bọc NGOÀI bích (mặt trong vách ống ở ±dX/2, ±dY/2), bắt đầu tại Z=0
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

                {/* Mép bẻ lật +8 mm ở mặt trước ống (chỉ khi Bích V ngoài + Ống thường V30/V40/V50) */}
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
