import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../../core/geometry2d';
import type { FlangeScene3DProps, TaiTreoTuyChonParams } from '../../core/types';

const MM_TO_SCENE = 0.06;

/**
 * Dựng mô hình 3D Tai Treo tùy chọn (Dáng V chữ L hoặc Dáng U chữ U ⊂),
 * đục thực tế lỗ treo chính trên L1 và >= 2 lỗ tròn đinh tán trên cánh ôm thân ống.
 */
export const TaiTreoTuyChonScene3D: React.FC<FlangeScene3DProps<TaiTreoTuyChonParams>> = ({
  params,
  computed,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const { baseShape, L1, L2, L3, W, thickness: t, kcDinh, holesEnabled, holeSpec } = params;
  const tailRivetHoles =
    computed.punchDrawing.kind === 'accessory'
      ? (computed.punchDrawing.tailRivetHoles ?? [])
      : [];

  const { topLegGeo, midNeckGeo, tailLegGeo, neckH, fitScale, holeZMm, isU } = useMemo(() => {
    const isUShape = baseShape === 'u';
    const l1 = Math.max(10, L1);
    const l2 = Math.max(isUShape ? 2 : 10, L2);
    const l3 = Math.max(10, L3);
    const w = Math.max(12, W);
    const thk = Math.max(1, t);
    const tailLen = isUShape ? l3 : l2;

    let R = 5;
    if (R > w / 2.5) R = w / 4;
    if (R > l1 - 1.5) R = Math.max(0.5, l1 / 3);

    let ch = 5;
    if (ch > w / 2.5) ch = w / 4;
    if (ch > tailLen - 1.5) ch = Math.max(0.5, tailLen / 3);

    const kc = kcDinh !== null && Number.isFinite(kcDinh) ? kcDinh : l1 / 2;
    const holeY = Math.max(2, Math.min(l1 - 2, l1 - kc));

    // 1. Cánh lỗ L1 (bo R5 + lỗ treo chính)
    const sTop = new THREE.Shape();
    sTop.moveTo((-w / 2) * MM_TO_SCENE, 0);
    sTop.lineTo((w / 2) * MM_TO_SCENE, 0);
    sTop.lineTo((w / 2) * MM_TO_SCENE, (l1 - R) * MM_TO_SCENE);
    sTop.absarc(
      (w / 2 - R) * MM_TO_SCENE,
      (l1 - R) * MM_TO_SCENE,
      R * MM_TO_SCENE,
      0,
      Math.PI / 2,
      false,
    );
    sTop.lineTo((-w / 2 + R) * MM_TO_SCENE, l1 * MM_TO_SCENE);
    sTop.absarc(
      (-w / 2 + R) * MM_TO_SCENE,
      (l1 - R) * MM_TO_SCENE,
      R * MM_TO_SCENE,
      Math.PI / 2,
      Math.PI,
      false,
    );
    sTop.closePath();

    if (holesEnabled !== false) {
      const holePoly = createHolePolylineFromSpec(0, holeY, holeSpec, 0, 'hole-body');
      const pts = samplePolylinePoints(holePoly, 16);
      if (pts.length >= 3) {
        const path = new THREE.Path();
        path.moveTo(pts[0].x * MM_TO_SCENE, pts[0].y * MM_TO_SCENE);
        for (let i = 1; i < pts.length; i++) {
          path.lineTo(pts[i].x * MM_TO_SCENE, pts[i].y * MM_TO_SCENE);
        }
        path.closePath();
        sTop.holes.push(path);
      }
    }

    const gTop = new THREE.ExtrudeGeometry(sTop, {
      depth: thk * MM_TO_SCENE,
      bevelEnabled: false,
      curveSegments: 16,
    });

    // 2. Cổ giữa L2 (chỉ dùng cho Dáng U)
    let gNeck: THREE.ExtrudeGeometry | null = null;
    if (isUShape) {
      const sNeck = new THREE.Shape();
      sNeck.moveTo((-w / 2) * MM_TO_SCENE, 0);
      sNeck.lineTo((w / 2) * MM_TO_SCENE, 0);
      sNeck.lineTo((w / 2) * MM_TO_SCENE, l2 * MM_TO_SCENE);
      sNeck.lineTo((-w / 2) * MM_TO_SCENE, l2 * MM_TO_SCENE);
      sNeck.closePath();
      gNeck = new THREE.ExtrudeGeometry(sNeck, {
        depth: thk * MM_TO_SCENE,
        bevelEnabled: false,
      });
    }

    // 3. Cánh ôm thân ống (L2 đứng cho Dáng V, L3 ngang dưới cho Dáng U) + đục lỗ đinh tán
    const sTail = new THREE.Shape();
    if (!isUShape) {
      // Y ∈ [-tailLen, 0], đáy ở y = -tailLen
      sTail.moveTo((-w / 2 + ch) * MM_TO_SCENE, -tailLen * MM_TO_SCENE);
      sTail.lineTo((w / 2 - ch) * MM_TO_SCENE, -tailLen * MM_TO_SCENE);
      sTail.lineTo((w / 2) * MM_TO_SCENE, (-tailLen + ch) * MM_TO_SCENE);
      sTail.lineTo((w / 2) * MM_TO_SCENE, 0);
      sTail.lineTo((-w / 2) * MM_TO_SCENE, 0);
      sTail.lineTo((-w / 2) * MM_TO_SCENE, (-tailLen + ch) * MM_TO_SCENE);
      sTail.closePath();

      for (const rv of tailRivetHoles) {
        const hx = rv.cx - w / 2;
        const hy = -tailLen + rv.cy;
        const r = Math.max(0.5, rv.diameter / 2);
        if (hy - r > -tailLen + 0.2 && hy + r < -0.2 && hx - r > -w / 2 + 0.2 && hx + r < w / 2 - 0.2) {
          const pHole = new THREE.Path();
          pHole.absarc(hx * MM_TO_SCENE, hy * MM_TO_SCENE, r * MM_TO_SCENE, 0, Math.PI * 2, true);
          sTail.holes.push(pHole);
        }
      }
    } else {
      // Dáng U: Y ∈ [0, tailLen], đáy đầu cánh nằm ở Y = tailLen (hướng +Z sau khi xoay)
      sTail.moveTo((-w / 2) * MM_TO_SCENE, 0);
      sTail.lineTo((w / 2) * MM_TO_SCENE, 0);
      sTail.lineTo((w / 2) * MM_TO_SCENE, (tailLen - ch) * MM_TO_SCENE);
      sTail.lineTo((w / 2 - ch) * MM_TO_SCENE, tailLen * MM_TO_SCENE);
      sTail.lineTo((-w / 2 + ch) * MM_TO_SCENE, tailLen * MM_TO_SCENE);
      sTail.lineTo((-w / 2) * MM_TO_SCENE, (tailLen - ch) * MM_TO_SCENE);
      sTail.closePath();

      for (const rv of tailRivetHoles) {
        const hx = rv.cx - w / 2;
        const hy = tailLen - rv.cy;
        const r = Math.max(0.5, rv.diameter / 2);
        if (hy - r > 0.2 && hy + r < tailLen - 0.2 && hx - r > -w / 2 + 0.2 && hx + r < w / 2 - 0.2) {
          const pHole = new THREE.Path();
          pHole.absarc(hx * MM_TO_SCENE, hy * MM_TO_SCENE, r * MM_TO_SCENE, 0, Math.PI * 2, true);
          sTail.holes.push(pHole);
        }
      }
    }

    const gTail = new THREE.ExtrudeGeometry(sTail, {
      depth: thk * MM_TO_SCENE,
      bevelEnabled: false,
      curveSegments: 16,
    });

    const maxD = Math.max(l1, l2, isUShape ? l3 : 40, w, 45);
    const scale = 4.6 / (maxD * MM_TO_SCENE);
    return {
      topLegGeo: gTop,
      midNeckGeo: gNeck,
      tailLegGeo: gTail,
      neckH: l2,
      fitScale: scale,
      holeZMm: holeY,
      isU: isUShape,
    };
  }, [baseShape, L1, L2, L3, W, t, kcDinh, holesEnabled, holeSpec, tailRivetHoles]);

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  if (!isU) {
    return (
      <group
        scale={fitScale}
        position={[0, L2 * 0.45 * MM_TO_SCENE * fitScale, -(L1 * 0.35) * MM_TO_SCENE * fitScale]}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
      >
        <mesh geometry={tailLegGeo} position={[0, 0, -t * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.28} />
        </mesh>
        <mesh
          geometry={topLegGeo}
          position={[0, 0, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#e2e8f0" metalness={0.72} roughness={0.26} />
        </mesh>
        {holesEnabled !== false && (
          <mesh
            position={[0, 0.005, holeZMm * MM_TO_SCENE]}
            rotation={[Math.PI / 2, 0, 0]}
            onContextMenu={(e) => {
              e.stopPropagation();
              onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
            }}
          >
            <circleGeometry args={[12 * MM_TO_SCENE, 16]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        )}
      </group>
    );
  }

  return (
    <group
      scale={fitScale}
      position={[
        0,
        -(neckH / 2) * MM_TO_SCENE * fitScale,
        -(Math.max(L1, L3) * 0.4) * MM_TO_SCENE * fitScale,
      ]}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
    >
      {midNeckGeo && (
        <mesh geometry={midNeckGeo} position={[0, 0, -t * MM_TO_SCENE]} castShadow receiveShadow>
          <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.28} />
        </mesh>
      )}
      <mesh
        geometry={topLegGeo}
        position={[0, neckH * MM_TO_SCENE, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#e2e8f0" metalness={0.72} roughness={0.26} />
      </mesh>
      <mesh
        geometry={tailLegGeo}
        position={[0, t * MM_TO_SCENE, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#94a3b8" metalness={0.74} roughness={0.3} />
      </mesh>
      {holesEnabled !== false && (
        <mesh
          position={[0, (neckH - t / 2) * MM_TO_SCENE, holeZMm * MM_TO_SCENE]}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
          }}
        >
          <cylinderGeometry args={[12 * MM_TO_SCENE, 12 * MM_TO_SCENE, (t + 1.5) * MM_TO_SCENE, 14]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
};
