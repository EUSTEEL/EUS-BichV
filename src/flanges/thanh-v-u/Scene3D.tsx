import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import {
  createHolePolylineFromSpec,
  pointInPolygon,
  samplePolylinePoints,
} from '../../core/geometry2d';
import {
  buildStandaloneBarFlatGeometry,
  resolveStandaloneBarHoles,
} from '../../core/standaloneBarBase';
import type {
  FlangeScene3DProps,
  HoleSpec,
  ThanhVUParams,
  Vertex2D,
} from '../../core/types';

const MM_TO_SCENE = 0.01;

function addHoleToShape(
  shape: THREE.Shape,
  cx: number,
  cy: number,
  spec: HoleSpec,
): void {
  const poly = createHolePolylineFromSpec(cx, cy, spec, 0, 'hole-body');
  const pts = samplePolylinePoints(poly, 14);
  if (pts.length < 3) return;
  const path = new THREE.Path();
  path.moveTo(pts[0].x * MM_TO_SCENE, pts[0].y * MM_TO_SCENE);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i].x * MM_TO_SCENE, pts[i].y * MM_TO_SCENE);
  }
  path.closePath();
  shape.holes.push(path);
}

function addRoundHoleToShape(
  shape: THREE.Shape,
  cx: number,
  cy: number,
  diameter: number,
): void {
  const r = Math.max(0.5, diameter / 2);
  const path = new THREE.Path();
  path.absarc(cx * MM_TO_SCENE, cy * MM_TO_SCENE, r * MM_TO_SCENE, 0, Math.PI * 2, true);
  shape.holes.push(path);
}

function buildExtrudedStripGeos(
  polys: Vertex2D[][],
  mapPoint: (v: Vertex2D) => { x: number; y: number },
  thickness: number,
  attachHoles?: (shape: THREE.Shape, mappedPoly: Array<{ x: number; y: number }>) => void,
): THREE.ExtrudeGeometry[] {
  const geos: THREE.ExtrudeGeometry[] = [];
  for (const poly of polys) {
    const mapped = poly.map(mapPoint);
    if (mapped.length < 3) continue;
    // Đảm bảo diện tích > 0.1 mm² tránh lỗi tam giác hóa Three.js
    let area2 = 0;
    for (let i = 0; i < mapped.length; i++) {
      const a = mapped[i];
      const b = mapped[(i + 1) % mapped.length];
      area2 += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area2) < 0.2) continue;
    const ordered = area2 < 0 ? [...mapped].reverse() : mapped;

    const shape = new THREE.Shape();
    shape.moveTo(ordered[0].x * MM_TO_SCENE, ordered[0].y * MM_TO_SCENE);
    for (let i = 1; i < ordered.length; i++) {
      shape.lineTo(ordered[i].x * MM_TO_SCENE, ordered[i].y * MM_TO_SCENE);
    }
    shape.closePath();

    attachHoles?.(shape, ordered);

    geos.push(
      new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.5, thickness) * MM_TO_SCENE,
        bevelEnabled: false,
        curveSegments: 14,
      }),
    );
  }
  return geos;
}

/**
 * Mô phỏng 3D thời gian thực cho Thanh V / Thanh U rời:
 * - Gấp vuông góc 90° chính xác biên vát đầu (45° / tùy chỉnh) và mọi vết khấu tự do trên từng cánh A / B / G.
 * - Đục thực tế lỗ bulong (Oval / Tròn) trên cánh B và lỗ đinh tán Ø4 trên cánh A.
 */
export const ThanhVUScene3D: React.FC<FlangeScene3DProps<ThanhVUParams>> = ({
  params,
  computed,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const rivetXs =
    computed.punchDrawing.kind === 'bar' ? computed.punchDrawing.rivetXs : [];
  const rivetDia =
    computed.punchDrawing.kind === 'bar' ? computed.punchDrawing.rivetDiameter : 4;

  const sceneData = useMemo(() => {
    const geom = buildStandaloneBarFlatGeometry(params);
    const holeRes = resolveStandaloneBarHoles(params, geom);
    const { L, wingA: A, wingB: B, lipG: G, yB0, yB1 } = geom;
    const t = Math.max(0.5, params.thickness);
    const halfL = L / 2;

    // 1. Cánh B (mặt đứng XY, y ∈ [0, B], z ∈ [0, t]) + đục lỗ bulong
    const wingBGeos = buildExtrudedStripGeos(
      geom.wingBPolys,
      (v) => ({ x: v.x - halfL, y: v.y - yB0 }),
      t,
      (shape, mappedPoly) => {
        for (const h of holeRes.holes) {
          const hx = h.pos - halfL;
          const hy = h.edgeOffsetY;
          if (pointInPolygon(hx, hy, mappedPoly)) {
            addHoleToShape(shape, hx, hy, h.spec);
          }
        }
      },
    );

    // 2. Cánh A (gập 90° hướng -Z dọc mép trên y = B) + đục lỗ đinh tán Ø4
    const wingAGeos = buildExtrudedStripGeos(
      geom.wingAPolys,
      (v) => ({ x: v.x - halfL, y: Math.max(0, v.y - yB1) }),
      t,
      (shape, mappedPoly) => {
        const rivetY = A / 2;
        for (const rx of rivetXs) {
          const hx = rx - halfL;
          if (pointInPolygon(hx, rivetY, mappedPoly)) {
            addRoundHoleToShape(shape, hx, rivetY, rivetDia);
          }
        }
      },
    );

    // 3. Gờ G (chỉ Thanh U, gập 90° hướng -Z dọc mép dưới y = 0)
    const wingGGeos =
      params.barShape === 'u' && G > 0
        ? buildExtrudedStripGeos(
            geom.wingGPolys,
            (v) => ({ x: v.x - halfL, y: Math.max(0, yB0 - v.y) }),
            t,
          )
        : [];

    const holeHitCenters = holeRes.holes.map((h) => ({
      x: (h.pos - halfL) * MM_TO_SCENE,
      y: h.edgeOffsetY * MM_TO_SCENE,
      r:
        Math.max(
          8,
          h.spec.shape === 'round' ? h.spec.diameter / 2 : Math.max(h.spec.ovalWidth, h.spec.ovalLength) / 2,
        ) * MM_TO_SCENE,
    }));

    const maxSpan = Math.max(L, A + B + G, 200);
    const fitScale = 6.2 / (maxSpan * MM_TO_SCENE);

    return {
      wingBGeos,
      wingAGeos,
      wingGGeos,
      holeHitCenters,
      wingB: B,
      wingA: A,
      thickness: t,
      fitScale,
    };
  }, [params, rivetXs, rivetDia]);

  useEffect(() => {
    return () => {
      for (const g of sceneData.wingBGeos) g.dispose();
      for (const g of sceneData.wingAGeos) g.dispose();
      for (const g of sceneData.wingGGeos) g.dispose();
    };
  }, [sceneData]);

  const handleBodyDblClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleBodyContext = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  return (
    <group
      scale={sceneData.fitScale}
      position={[
        0,
        -(sceneData.wingB / 2) * MM_TO_SCENE * sceneData.fitScale,
        (sceneData.wingA / 3) * MM_TO_SCENE * sceneData.fitScale,
      ]}
      onDoubleClick={handleBodyDblClick}
      onContextMenu={handleBodyContext}
    >
      {/* Cánh lỗ B */}
      {sceneData.wingBGeos.map((geo, idx) => (
        <mesh key={`b-${idx}`} geometry={geo} castShadow receiveShadow>
          <meshStandardMaterial color="#e2e8f0" metalness={0.72} roughness={0.26} />
        </mesh>
      ))}

      {/* Cánh ôm A (gập 90° hướng -Z dọc mép trên y = B) */}
      {sceneData.wingAGeos.map((geo, idx) => (
        <mesh
          key={`a-${idx}`}
          geometry={geo}
          position={[0, (sceneData.wingB - sceneData.thickness) * MM_TO_SCENE, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.28} />
        </mesh>
      ))}

      {/* Gờ bẻ ngoài G (chỉ Thanh U, gập 90° hướng -Z dọc mép dưới y = 0) */}
      {sceneData.wingGGeos.map((geo, idx) => (
        <mesh
          key={`g-${idx}`}
          geometry={geo}
          position={[0, 0, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial color="#94a3b8" metalness={0.74} roughness={0.3} />
        </mesh>
      ))}

      {/* Vùng chạm vô hình cho lỗ bulong để chuột phải / đúp chuột mở nhanh cấu hình lỗ */}
      {sceneData.holeHitCenters.map((hc, idx) => (
        <mesh
          key={`hh-${idx}`}
          position={[hc.x, hc.y, (sceneData.thickness + 0.3) * MM_TO_SCENE]}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
          }}
        >
          <circleGeometry args={[hc.r, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
};
