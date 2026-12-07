import React, { useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { createHolePolylineFromSpec, samplePolylinePoints } from '../../core/geometry2d';
import type {
  CircularPunchDrawing,
  FlangeScene3DProps,
  VanhVTronParams,
} from '../../core/types';

const MM_TO_SCENE = 0.01;

function polylineToShape(pts: Array<{ x: number; y: number }>): THREE.Shape {
  const shape = new THREE.Shape();
  if (pts.length === 0) return shape;
  shape.moveTo(pts[0].x * MM_TO_SCENE, pts[0].y * MM_TO_SCENE);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i].x * MM_TO_SCENE, pts[i].y * MM_TO_SCENE);
  }
  shape.closePath();
  return shape;
}

function polylineToHolePath(pts: Array<{ x: number; y: number }>): THREE.Path {
  const path = new THREE.Path();
  if (pts.length === 0) return path;
  path.moveTo(pts[0].x * MM_TO_SCENE, pts[0].y * MM_TO_SCENE);
  for (let i = 1; i < pts.length; i++) {
    path.lineTo(pts[i].x * MM_TO_SCENE, pts[i].y * MM_TO_SCENE);
  }
  path.closePath();
  return path;
}

function normalizeAngle(rad: number): number {
  const twoPi = Math.PI * 2;
  let a = rad % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

export const VanhVTronScene3D: React.FC<FlangeScene3DProps<VanhVTronParams>> = ({
  params,
  computed,
  showDuct,
  explode,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  const drawing = computed.punchDrawing as CircularPunchDrawing;

  const sceneData = useMemo(() => {
    const t = Math.max(1, params.thickness);
    const rOut = drawing.dOut / 2;
    const rIn = drawing.dIn / 2;
    const fitScale = 6.8 / Math.max(2.5, drawing.dOut * MM_TO_SCENE);

    const segmentMeshes: Array<{
      geometry: THREE.ExtrudeGeometry;
      bisectorAngle: number;
      color: string;
      holePoints: Array<{ x: number; y: number }>;
    }> = [];

    if (drawing.segments === 1) {
      const outerPts = samplePolylinePoints(drawing.assembledContours[0], 28);
      const innerPts = samplePolylinePoints(drawing.assembledContours[1], 28);
      const shape = polylineToShape(outerPts);
      shape.holes.push(polylineToHolePath(innerPts));
      const holePoints: Array<{ x: number; y: number }> = [];

      if (drawing.holesEnabled) {
        for (const h of drawing.holes) {
          const hPoly = createHolePolylineFromSpec(h.cx, h.cy, h.spec, h.rotationRad, 'hole-body');
          shape.holes.push(polylineToHolePath(samplePolylinePoints(hPoly, 12)));
          holePoints.push({ x: h.cx, y: h.cy });
        }
      }

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: t * MM_TO_SCENE,
        bevelEnabled: false,
        curveSegments: 24,
      });
      segmentMeshes.push({ geometry: geo, bisectorAngle: 0, color: '#cbd5e1', holePoints });
    } else {
      const delta = (Math.PI * 2) / drawing.segments;
      const palette = ['#cbd5e1', '#94a3b8', '#b8c5d6', '#a3b3c6'];

      drawing.assembledContours.forEach((poly, idx) => {
        const startRad = drawing.seamAnglesRad[idx] ?? idx * delta;
        const pts = samplePolylinePoints(poly, 24);
        const shape = polylineToShape(pts);
        const holePoints: Array<{ x: number; y: number }> = [];

        if (drawing.holesEnabled) {
          for (const h of drawing.holes) {
            const phi = normalizeAngle(Math.atan2(h.cy, h.cx));
            const rel = normalizeAngle(phi - startRad);
            if (rel > 1e-5 && rel < delta - 1e-5) {
              const hPoly = createHolePolylineFromSpec(
                h.cx,
                h.cy,
                h.spec,
                h.rotationRad,
                'hole-body',
              );
              shape.holes.push(polylineToHolePath(samplePolylinePoints(hPoly, 12)));
              holePoints.push({ x: h.cx, y: h.cy });
            }
          }
        }

        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: t * MM_TO_SCENE,
          bevelEnabled: false,
          curveSegments: 20,
        });
        segmentMeshes.push({
          geometry: geo,
          bisectorAngle: startRad + delta / 2,
          color: palette[idx % palette.length],
          holePoints,
        });
      });
    }

    return { segmentMeshes, fitScale, rIn, rOut, t };
  }, [drawing, params.thickness]);

  const explodeRadius = explode * (drawing.dOut * 0.16) * MM_TO_SCENE;
  const ductLen = Math.max(200, drawing.dIn * 0.45) * MM_TO_SCENE;
  const ductShiftZ = -explode * (drawing.dOut * 0.2) * MM_TO_SCENE;

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  const handleGroupContextMenu = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'body');
  };

  return (
    <group scale={sceneData.fitScale} onDoubleClick={handleDoubleClick} onContextMenu={handleGroupContextMenu}>
      {sceneData.segmentMeshes.map((seg, idx) => {
        const dx = drawing.segments > 1 ? Math.cos(seg.bisectorAngle) * explodeRadius : 0;
        const dy = drawing.segments > 1 ? Math.sin(seg.bisectorAngle) * explodeRadius : 0;
        return (
          <group key={idx} position={[dx, dy, 0]}>
            <mesh
              geometry={seg.geometry}
              position={[0, 0, -sceneData.t * MM_TO_SCENE]}
              castShadow
              receiveShadow
            >
              <meshStandardMaterial color={seg.color} metalness={0.74} roughness={0.28} />
            </mesh>
            {seg.holePoints.map((hp, hi) => (
              <mesh
                key={hi}
                position={[hp.x * MM_TO_SCENE, hp.y * MM_TO_SCENE, 0.005]}
                onContextMenu={(e) => {
                  e.stopPropagation();
                  onMeshContextMenu?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onQuickInteract?.(e.nativeEvent.clientX, e.nativeEvent.clientY, 'hole');
                }}
              >
                <circleGeometry args={[14 * MM_TO_SCENE, 12]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
              </mesh>
            ))}
          </group>
        );
      })}

      {showDuct && (
        <mesh
          position={[0, 0, -ductLen / 2 - sceneData.t * MM_TO_SCENE + ductShiftZ]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry
            args={[
              sceneData.rIn * MM_TO_SCENE,
              sceneData.rIn * MM_TO_SCENE,
              ductLen,
              48,
              1,
              true,
            ]}
          />
          <meshStandardMaterial
            color="#64748b"
            metalness={0.55}
            roughness={0.42}
            side={THREE.DoubleSide}
            transparent
            opacity={0.72}
          />
        </mesh>
      )}
    </group>
  );
};
