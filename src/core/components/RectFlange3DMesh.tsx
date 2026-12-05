import React, { useMemo } from 'react';
import * as THREE from 'three';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../geometry2d';
import { computeEdgeHoleDistribution, computeRivetPositions } from '../holeDistribution';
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

function makeBeveledWingAGeometry(
  halfSpan: number,
  wingA: number,
  wingB: number,
  thickness: number,
  outward: boolean,
  rivetXs: number[],
  rivetDia: number,
): THREE.ExtrudeGeometry {
  // Shape trong mặt phẳng (X, Z_depth) với Z_depth từ 0 (= mặt sau cánh lỗ -t) tới wingA - t
  const zLen = Math.max(2, wingA - thickness);
  const shape = new THREE.Shape();

  if (outward) {
    const c = Math.min(zLen, wingB);
    shape.moveTo(-halfSpan * MM_TO_SCENE, 0);
    shape.lineTo(halfSpan * MM_TO_SCENE, 0);
    shape.lineTo((halfSpan - c) * MM_TO_SCENE, c * MM_TO_SCENE);
    if (zLen > wingB + 0.5) {
      shape.lineTo((halfSpan - wingB) * MM_TO_SCENE, zLen * MM_TO_SCENE);
      shape.lineTo(-(halfSpan - wingB) * MM_TO_SCENE, zLen * MM_TO_SCENE);
      shape.lineTo(-(halfSpan - c) * MM_TO_SCENE, c * MM_TO_SCENE);
    } else {
      shape.lineTo(-(halfSpan - c) * MM_TO_SCENE, zLen * MM_TO_SCENE);
    }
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
}

export const RectFlange3DMesh: React.FC<RectFlange3DMeshProps> = ({
  flangeType,
  params,
  showDuct,
  explode,
}) => {
  const isU = flangeType === 'bich-u-vuong';
  const lipG = isU ? Math.max(0, (params as BichUParams).lipG) : 0;
  const closedCorners = isU ? Boolean((params as BichUParams).closedCorners) : false;

  const { L, W, wingA: A, wingB: B, thickness: t, ductType, orientation, swapOuterBars } = params;

  const sceneData = useMemo(() => {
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

    // Hệ chuẩn hóa trước khi xoay (nếu swapOuterBars thì xoay cả cụm bích 90° quanh Z):
    // Thanh phủ bì nằm theo trục X (Top/Bottom), dài P; thanh lọt lòng nằm theo trục Y (Left/Right), dài Q_in.
    const P = dims.outerBarSpan;
    const Q = dims.innerBarFullSpan;
    const P_in = P - 2 * B;
    const Q_in = Q - 2 * B;
    const outerDist = swapOuterBars ? distW : distL;
    const innerDist = swapOuterBars ? distL : distW;
    const dLo = dims.holeEdgeOffset;
    const outward = orientation === 'outward';

    const cornerRotH = (params.holes.cornerHole.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotH = (params.holes.bodyHole.ovalOrientation ?? 'along') === 'along' ? 0 : Math.PI / 2;
    const bodyRotV = (params.holes.bodyHole.ovalOrientation ?? 'along') === 'along' ? Math.PI / 2 : 0;

    // 1. Cánh lỗ B thanh phủ bì (Top: Y ∈ [Q_in/2, Q/2])
    const topBoltY = Q / 2 - dLo;
    const topBoltHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
    for (const x of outerDist.cornerPositions) {
      topBoltHoles.push({ cx: x - P / 2, cy: topBoltY, spec: params.holes.cornerHole, rot: cornerRotH });
    }
    for (const x of outerDist.bodyPositions) {
      topBoltHoles.push({ cx: x - P / 2, cy: topBoltY, spec: params.holes.bodyHole, rot: bodyRotH });
    }
    const topBoltGeo = makeExtrudedRect(-P / 2, P / 2, Q_in / 2, Q / 2, t, topBoltHoles);

    const botBoltY = -(Q / 2 - dLo);
    const botBoltHoles = topBoltHoles.map((h) => ({ ...h, cy: botBoltY }));
    const botBoltGeo = makeExtrudedRect(-P / 2, P / 2, -Q / 2, -Q_in / 2, t, botBoltHoles);

    // 2. Cánh lỗ B thanh lọt lòng (Right: X ∈ [P_in/2, P/2], Y ∈ [-Q_in/2, Q_in/2])
    const rightBoltX = P / 2 - dLo;
    const rightBoltHoles: Array<{ cx: number; cy: number; spec: HoleSpec; rot: number }> = [];
    for (const y of innerDist.bodyPositions) {
      rightBoltHoles.push({ cx: rightBoltX, cy: y - Q / 2, spec: params.holes.bodyHole, rot: bodyRotV });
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
        safeStart: outward ? -P_in / 2 : -(P / 2 - Math.max(t, B * 0.5)),
        safeEnd: outward ? P_in / 2 : P / 2 - Math.max(t, B * 0.5),
        maxStep: params.rivet.maxStep,
      });
      outerRivets = rOut.positions;

      const rIn = computeRivetPositions({
        safeStart: -Q_in / 2,
        safeEnd: Q_in / 2,
        maxStep: params.rivet.maxStep,
      });
      innerRivets = rIn.positions;
    }

    // 4. Cánh ôm A thanh phủ bì (Top & Bottom)
    const outerWingAGeo = makeBeveledWingAGeometry(
      P / 2,
      A,
      B,
      t,
      outward,
      outerRivets,
      params.rivet.diameter,
    );

    // 5. Cánh ôm A thanh lọt lòng (Left & Right)
    // Quay Trong: dài Q - 2*t (tạo 2 ngàm vuông B - t mỗi đầu); Quay Ngoài: dài Q_in
    const innerWingAHalf = outward ? Q_in / 2 : Q / 2 - t;
    const innerWingAGeo = makeBeveledWingAGeometry(
      innerWingAHalf,
      A,
      B,
      t,
      false, // thanh lọt lòng không vát 45°
      innerRivets,
      params.rivet.diameter,
    );

    // 6. Gờ bẻ ngoài G (chỉ có ở Bích U)
    let outerLipGeo: THREE.ExtrudeGeometry | null = null;
    let innerLipGeo: THREE.ExtrudeGeometry | null = null;
    const lipDepth = Math.max(0, lipG - t);
    if (isU && lipDepth > 0.4) {
      const outerLipHalf = outward && closedCorners ? P / 2 : P_in / 2;
      outerLipGeo = makeExtrudedRect(-outerLipHalf, outerLipHalf, 0, lipDepth, t);

      const innerLipHalf = outward
        ? closedCorners
          ? Q / 2 - t
          : Q_in / 2
        : closedCorners
          ? Q_in / 2 - t
          : Q_in / 2;
      innerLipGeo = makeExtrudedRect(-innerLipHalf, innerLipHalf, 0, lipDepth, t);
    }

    // Tọa độ Y/X đặt cánh ôm A & gờ G
    const outerWingAY = outward ? Q_in / 2 : Q / 2 - t;
    const innerWingAX = outward ? P_in / 2 : P / 2 - t;
    const outerLipY = outward ? Q / 2 - t : Q_in / 2;
    const innerLipX = outward ? P / 2 - t : P_in / 2;

    const ductLipMm = getSimulatedDuctLipMm(
      flangeType as Phase1FlangeId,
      ductType,
      orientation,
      A,
      B,
    );

    // Kích thước đoạn ống mô phỏng trong hệ chuẩn hóa (theo phương P & Q)
    const ductSpanX = swapOuterBars ? W : L;
    const ductSpanY = swapOuterBars ? L : W;
    const ductLen = Math.max(240, A * 2.6);

    // Tỷ lệ thu phóng chuẩn để toàn bộ mô hình luôn nằm gọn ~8 đơn vị scene
    const maxDim = Math.max(dims.L_CAD, dims.W_CAD, 250);
    const fitScale = 7.2 / (maxDim * MM_TO_SCENE);

    return {
      dims,
      P,
      Q,
      P_in,
      Q_in,
      outward,
      t,
      A,
      B,
      lipG,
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
  }, [flangeType, isU, lipG, closedCorners, L, W, A, B, t, ductType, orientation, swapOuterBars, params]);

  const {
    t: thk,
    outward,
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

  // Vật liệu tôn mạ kẽm công nghiệp (phân biệt nhẹ thanh phủ bì & thanh lọt lòng để dễ kiểm tra ghép góc)
  const outerMat = useMemo(
    () => ({
      color: '#cbd5e1',
      metalness: 0.72,
      roughness: 0.28,
    }),
    [],
  );
  const innerMat = useMemo(
    () => ({
      color: '#94a3b8',
      metalness: 0.74,
      roughness: 0.3,
    }),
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
    () => ({
      color: '#38bdf8',
      metalness: 0.5,
      roughness: 0.35,
    }),
    [],
  );

  const ductWallT = 1.4 * MM_TO_SCENE;
  const dX = ductSpanX * MM_TO_SCENE;
  const dY = ductSpanY * MM_TO_SCENE;
  const dL = ductLen * MM_TO_SCENE;
  const lip8 = 8 * MM_TO_SCENE;

  return (
    <group scale={fitScale} rotation={[0, 0, swapOuterBars ? Math.PI / 2 : 0]}>
      {/* === 1. THANH PHỦ BÌ TRÊN (TOP) === */}
      <group position={[0, explodeDist, 0]}>
        {/* Cánh đột lỗ B (Z: -t .. 0) */}
        <mesh geometry={sceneData.topBoltGeo} position={[0, 0, -thk * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial {...outerMat} />
        </mesh>
        {/* Cánh ôm A (xoay vào -Z từ Z = -t) */}
        <mesh
          geometry={sceneData.outerWingAGeo}
          position={[0, outerWingAY * MM_TO_SCENE, -thk * MM_TO_SCENE]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial {...outerMat} />
        </mesh>
        {/* Gờ bẻ ngoài G (Bích U) */}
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
          {/* 4 vách ống:
              - Quay Ngoài: vách ống nằm TRONG lòng bích (mặt ngoài vách ở ±dX/2, ±dY/2)
              - Quay Trong: vách ống bọc NGOÀI cánh ôm bích (mặt trong vách ở ±dX/2, ±dY/2) */}
          {(() => {
            const sign = outward ? -1 : 1;
            const topY = dY / 2 + (sign * ductWallT) / 2;
            const rightX = dX / 2 + (sign * ductWallT) / 2;
            const zMid = -dL / 2;
            return (
              <>
                <mesh position={[0, topY, zMid]}>
                  <boxGeometry args={[dX + (outward ? 0 : 2 * ductWallT), ductWallT, dL]} />
                  <meshStandardMaterial {...ductMat} />
                </mesh>
                <mesh position={[0, -topY, zMid]}>
                  <boxGeometry args={[dX + (outward ? 0 : 2 * ductWallT), ductWallT, dL]} />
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
