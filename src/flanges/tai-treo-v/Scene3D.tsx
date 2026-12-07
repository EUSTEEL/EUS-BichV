import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../../core/geometry2d';
import type { FlangeScene3DProps, TaiTreoVParams } from '../../core/types';

const MM_TO_SCENE = 0.06;

/** Dựng mô hình 3D Tai treo V chấn vuông 90° dạng chữ L: đuôi hàn L2 đứng (vát 5×5) + cánh lỗ L1 ngang (bo R5 + lỗ thực) */
export const TaiTreoVScene3D: React.FC<FlangeScene3DProps<TaiTreoVParams>> = ({
  params,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const { L1, L2, W, thickness: t, kcDinh, holesEnabled, holeSpec } = params;

  const { leg1Geo, leg2Geo, fitScale, holeZ } = useMemo(() => {
    const l1 = Math.max(10, L1);
    const l2 = Math.max(10, L2);
    const w = Math.max(12, W);
    const thk = Math.max(1, t);

    let R = 5;
    if (R > w / 2.5) R = w / 4;
    if (R > l1 - 1.5) R = Math.max(0.5, l1 / 3);

    let ch = 5;
    if (ch > w / 2.5) ch = w / 4;
    if (ch > l2 - 1.5) ch = Math.max(0.5, l2 / 3);

    const kc = kcDinh !== null && Number.isFinite(kcDinh) ? kcDinh : l1 / 2;
    const holeY = Math.max(2, Math.min(l1 - 2, l1 - kc));

    // 1. Cánh lỗ L1 nằm ngang (X ∈ [-w/2, w/2], Y ∈ [0, l1] -> xoay ra phía +Z)
    const s1 = new THREE.Shape();
    s1.moveTo((-w / 2) * MM_TO_SCENE, 0);
    s1.lineTo((w / 2) * MM_TO_SCENE, 0);
    s1.lineTo((w / 2) * MM_TO_SCENE, (l1 - R) * MM_TO_SCENE);
    s1.absarc(
      (w / 2 - R) * MM_TO_SCENE,
      (l1 - R) * MM_TO_SCENE,
      R * MM_TO_SCENE,
      0,
      Math.PI / 2,
      false,
    );
    s1.lineTo((-w / 2 + R) * MM_TO_SCENE, l1 * MM_TO_SCENE);
    s1.absarc(
      (-w / 2 + R) * MM_TO_SCENE,
      (l1 - R) * MM_TO_SCENE,
      R * MM_TO_SCENE,
      Math.PI / 2,
      Math.PI,
      false,
    );
    s1.closePath();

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
        s1.holes.push(path);
      }
    }

    const g1 = new THREE.ExtrudeGeometry(s1, {
      depth: thk * MM_TO_SCENE,
      bevelEnabled: false,
      curveSegments: 16,
    });

    // 2. Đuôi hàn L2 thẳng đứng xuống dưới (X ∈ [-w/2, w/2], Y ∈ [-l2, 0] với vát 5×5 ở đáy)
    const s2 = new THREE.Shape();
    s2.moveTo((-w / 2 + ch) * MM_TO_SCENE, -l2 * MM_TO_SCENE);
    s2.lineTo((w / 2 - ch) * MM_TO_SCENE, -l2 * MM_TO_SCENE);
    s2.lineTo((w / 2) * MM_TO_SCENE, (-l2 + ch) * MM_TO_SCENE);
    s2.lineTo((w / 2) * MM_TO_SCENE, 0);
    s2.lineTo((-w / 2) * MM_TO_SCENE, 0);
    s2.lineTo((-w / 2) * MM_TO_SCENE, (-l2 + ch) * MM_TO_SCENE);
    s2.closePath();

    const g2 = new THREE.ExtrudeGeometry(s2, {
      depth: thk * MM_TO_SCENE,
      bevelEnabled: false,
    });

    const maxD = Math.max(l1, l2, w, 40);
    const scale = 4.6 / (maxD * MM_TO_SCENE);
    return { leg1Geo: g1, leg2Geo: g2, fitScale: scale, holeZ: holeY };
  }, [L1, L2, W, t, kcDinh, holesEnabled, holeSpec]);

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  return (
    <group
      scale={fitScale}
      position={[0, (L2 * 0.45) * MM_TO_SCENE * fitScale, -(L1 * 0.35) * MM_TO_SCENE * fitScale]}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
    >
      {/* Đuôi hàn L2 thẳng đứng */}
      <mesh geometry={leg2Geo} position={[0, 0, -t * MM_TO_SCENE]} castShadow receiveShadow>
        <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.28} />
      </mesh>
      {/* Cánh lỗ L1 chấn vuông 90° nằm ngang hướng +Z */}
      <mesh
        geometry={leg1Geo}
        position={[0, 0, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial color="#e2e8f0" metalness={0.72} roughness={0.26} />
      </mesh>
      {holesEnabled !== false && (
        <mesh
          position={[0, 0.005, holeZ * MM_TO_SCENE]}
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
};
