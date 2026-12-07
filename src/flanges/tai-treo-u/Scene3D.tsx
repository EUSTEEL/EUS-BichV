import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../../core/geometry2d';
import type { FlangeScene3DProps, TaiTreoUParams } from '../../core/types';

const MM_TO_SCENE = 0.06;

/** Dựng mô hình 3D Tai treo U chấn 2 góc 90° dạng chữ U (⊂): đuôi hàn L3 ngang dưới + cổ đứng L2 + cánh lỗ L1 ngang trên */
export const TaiTreoUScene3D: React.FC<FlangeScene3DProps<TaiTreoUParams>> = ({
  params,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const { L1, L2, L3, W, thickness: t, kcDinh, holesEnabled, holeSpec } = params;

  const { topLegGeo, neckGeo, botLegGeo, neckH, fitScale, holeZMm, holeHitRadiusMm } =
    useMemo(() => {
      const l1 = Math.max(10, L1);
      const l2 = Math.max(2, L2);
      const l3 = Math.max(10, L3);
      const w = Math.max(12, W);
      const thk = Math.max(1, t);

      let R = 5;
      if (R > w / 2.5) R = w / 4;
      if (R > l1 - 1.5) R = Math.max(0.5, l1 / 3);

      let ch = 5;
      if (ch > w / 2.5) ch = w / 4;
      if (ch > l3 - 1.5) ch = Math.max(0.5, l3 / 3);

      const kc = kcDinh !== null && Number.isFinite(kcDinh) ? kcDinh : l1 / 2;

      // 1. Cánh lỗ L1 trên cùng (hướng +Z, bo R5 + lỗ thực)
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

      let holeZ = l1 - kc;
      if (holesEnabled !== false) {
        holeZ = Math.max(2, Math.min(l1 - 2, l1 - kc));
        const holePoly = createHolePolylineFromSpec(0, holeZ, holeSpec, 0, 'hole-body');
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

      // 2. Cổ giữa L2 thẳng đứng
      const sNeck = new THREE.Shape();
      sNeck.moveTo((-w / 2) * MM_TO_SCENE, 0);
      sNeck.lineTo((w / 2) * MM_TO_SCENE, 0);
      sNeck.lineTo((w / 2) * MM_TO_SCENE, l2 * MM_TO_SCENE);
      sNeck.lineTo((-w / 2) * MM_TO_SCENE, l2 * MM_TO_SCENE);
      sNeck.closePath();
      const gNeck = new THREE.ExtrudeGeometry(sNeck, {
        depth: thk * MM_TO_SCENE,
        bevelEnabled: false,
      });

      // 3. Đuôi hàn L3 dưới cùng (hướng +Z cùng chiều tạo chữ U ⊂, vát 5×5 ở đầu ngoài)
      const sBot = new THREE.Shape();
      sBot.moveTo((-w / 2) * MM_TO_SCENE, 0);
      sBot.lineTo((w / 2) * MM_TO_SCENE, 0);
      sBot.lineTo((w / 2) * MM_TO_SCENE, (l3 - ch) * MM_TO_SCENE);
      sBot.lineTo((w / 2 - ch) * MM_TO_SCENE, l3 * MM_TO_SCENE);
      sBot.lineTo((-w / 2 + ch) * MM_TO_SCENE, l3 * MM_TO_SCENE);
      sBot.lineTo((-w / 2) * MM_TO_SCENE, (l3 - ch) * MM_TO_SCENE);
      sBot.closePath();
      const gBot = new THREE.ExtrudeGeometry(sBot, {
        depth: thk * MM_TO_SCENE,
        bevelEnabled: false,
      });

      const hitR =
        (holeSpec.shape === 'round'
          ? holeSpec.diameter / 2
          : Math.max(holeSpec.ovalWidth, holeSpec.ovalLength) / 2) + 2;

      const maxD = Math.max(l1, l2, l3, w, 45);
      const scale = 4.6 / (maxD * MM_TO_SCENE);
      return {
        topLegGeo: gTop,
        neckGeo: gNeck,
        botLegGeo: gBot,
        neckH: l2,
        fitScale: scale,
        holeZMm: holeZ,
        holeHitRadiusMm: hitR,
      };
    }, [L1, L2, L3, W, t, kcDinh, holesEnabled, holeSpec]);

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleGroupContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  return (
    <group
      scale={fitScale}
      position={[
        0,
        -(neckH / 2) * MM_TO_SCENE * fitScale,
        -(Math.max(L1, L3) * 0.4) * MM_TO_SCENE * fitScale,
      ]}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleGroupContextMenu}
    >
      {/* Cổ đứng L2 */}
      <mesh geometry={neckGeo} position={[0, 0, -t * MM_TO_SCENE]} castShadow receiveShadow>
        <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.28} />
      </mesh>
      {/* Cánh lỗ L1 trên cùng hướng +Z */}
      <mesh
        geometry={topLegGeo}
        position={[0, neckH * MM_TO_SCENE, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#e2e8f0" metalness={0.72} roughness={0.26} />
      </mesh>
      {/* Hitbox tàng hình cho lỗ bulong Tai treo U */}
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
          <cylinderGeometry
            args={[
              holeHitRadiusMm * MM_TO_SCENE,
              holeHitRadiusMm * MM_TO_SCENE,
              (t + 1.5) * MM_TO_SCENE,
              14,
            ]}
          />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {/* Đuôi hàn L3 dưới cùng hướng +Z tạo chữ U (⊂) */}
      <mesh
        geometry={botLegGeo}
        position={[0, t * MM_TO_SCENE, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#94a3b8" metalness={0.74} roughness={0.3} />
      </mesh>
    </group>
  );
};
