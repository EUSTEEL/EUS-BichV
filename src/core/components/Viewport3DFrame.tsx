import React, { Component, Suspense, useEffect, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import { Box, Eye, EyeOff, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { ContextTargetKind } from '../types';

class CanvasErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message ?? 'Không thể khởi tạo WebGL 3D.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 p-6 text-center text-slate-300">
          <p className="text-sm font-medium text-white">Không thể khởi tạo khung hình 3D WebGL</p>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            {this.state.message} — Bạn vẫn có thể sử dụng đầy đủ chế độ Bản Vẽ, Phôi 2D CNC và
            Trải tấm.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

interface Viewport3DFrameProps {
  showDuct: boolean;
  onToggleDuct: (val: boolean) => void;
  explode: number;
  onChangeExplode: (val: number) => void;
  ductLipMm?: 0 | 8;
  showLipBadge?: boolean;
  /** Ẩn nút miệng ống & thanh tách mảnh đối với Tai Treo */
  isAccessory?: boolean;
  /** Thông báo tự động ẩn ống khi đang bật chia module chiều L */
  ductAutoHiddenBySplit?: boolean;
  subtitle?: string;
  lastMeshHitRef?: React.MutableRefObject<{ ts: number; target: ContextTargetKind } | null>;
  onContextMenuTarget?: (clientX: number, clientY: number, target: ContextTargetKind) => void;
  resetCameraSignal?: number;
  compactTile?: boolean;
  interactionEnabled?: boolean;
  multiViewSlot?: React.ReactNode;
  children: React.ReactNode;
}

export const Viewport3DFrame: React.FC<Viewport3DFrameProps> = ({
  showDuct,
  onToggleDuct,
  explode,
  onChangeExplode,
  ductLipMm = 0,
  showLipBadge = true,
  isAccessory = false,
  ductAutoHiddenBySplit = false,
  subtitle,
  lastMeshHitRef,
  onContextMenuTarget,
  resetCameraSignal = 0,
  compactTile = false,
  interactionEnabled = true,
  multiViewSlot,
  children,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rightDownPos = useRef<{ x: number; y: number } | null>(null);

  const handleResetView = () => {
    if (controlsRef.current) {
      controlsRef.current.reset();
    }
  };

  useEffect(() => {
    if (resetCameraSignal > 0) {
      handleResetView();
    }
  }, [resetCameraSignal]);

  // Bảo đảm OrbitControls không bắt phím mũi tên ↑/↓/←/→ (dành riêng cho duyệt mục ở tab 3D)
  useEffect(() => {
    const ctrl = controlsRef.current as (OrbitControlsImpl & { stopListenToKeyEvents?: () => void }) | null;
    ctrl?.stopListenToKeyEvents?.();
  }, []);

  return (
    <div className="relative flex h-full w-full flex-col bg-[#0f172a]">
      {/* Thanh công cụ 3D */}
      {!compactTile && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-xs text-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            {!isAccessory && (
              <>
                {ductAutoHiddenBySplit ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-950/50 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                    <EyeOff className="h-3.5 w-3.5" />
                    Đang chia module (tự ẩn miệng ống)
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleDuct(!showDuct)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      showDuct
                        ? 'border-sky-500/60 bg-sky-600/20 text-sky-200 hover:bg-sky-600/30'
                        : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {showDuct ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    Miệng ống 3D: {showDuct ? 'Bật' : 'Tắt'}
                  </button>
                )}

                <div className="flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-800/80 px-2.5 py-1">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                  <span className="text-[11px] font-medium text-slate-300">Tách mảnh</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(explode * 100)}
                    onChange={(e) => onChangeExplode(Number(e.target.value) / 100)}
                    aria-label="Thanh trượt tách mảnh 3D"
                    className="h-1.5 w-28 cursor-pointer accent-sky-500"
                  />
                  <span className="w-8 text-right text-[11px] font-semibold tabular-nums text-sky-300">
                    {Math.round(explode * 100)}%
                  </span>
                </div>

                {showLipBadge && !ductAutoHiddenBySplit && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                      ductLipMm === 8
                        ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-300'
                        : 'border-slate-700 bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    <Box className="h-3 w-3" />
                    Mép miệng ống: {ductLipMm === 8 ? 'Bẻ lật +8 mm' : 'Thẳng +0 mm'}
                  </span>
                )}
              </>
            )}
            {isAccessory && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-950/50 px-2.5 py-1 text-[11px] font-semibold text-sky-200">
                <Box className="h-3.5 w-3.5" />
                Mô phỏng chấn 3D Vật tư phụ
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {multiViewSlot}
            <button
              type="button"
              onClick={handleResetView}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3" />
              Đặt lại góc nhìn
            </button>
          </div>
        </div>
      )}

      {/* Canvas Three.js + chuột phải thông minh theo mesh */}
      <div
        ref={containerRef}
        className="relative flex-1"
        onPointerDown={(e) => {
          if (e.button === 2) {
            rightDownPos.current = { x: e.clientX, y: e.clientY };
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const start = rightDownPos.current;
          const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) : 0;
          rightDownPos.current = null;
          if (moved < 6) {
            const hit = lastMeshHitRef?.current;
            const target: ContextTargetKind =
              hit && Date.now() - hit.ts < 80 ? hit.target : 'canvas';
            onContextMenuTarget?.(e.clientX, e.clientY, target);
          }
        }}
      >
        <CanvasErrorBoundary>
          <Canvas
            shadows
            dpr={[1, 2]}
            camera={{ position: [9, 6.5, 11], fov: 38, near: 0.05, far: 500 }}
          >
            <color attach="background" args={['#111827']} />
            <ambientLight intensity={0.75} />
            <directionalLight position={[12, 16, 14]} intensity={1.4} castShadow />
            <directionalLight position={[-10, -8, 10]} intensity={0.6} />
            <directionalLight position={[0, 6, -14]} intensity={0.5} />

            <Suspense fallback={null}>
              <Environment resolution={256}>
                <Lightformer intensity={2.2} position={[8, 10, 10]} scale={[12, 6, 1]} color="#f8fafc" />
                <Lightformer intensity={1.4} position={[-10, 4, 6]} scale={[10, 8, 1]} color="#bae6fd" />
                <Lightformer intensity={1.1} position={[0, -8, 4]} scale={[14, 6, 1]} color="#475569" />
                <Lightformer intensity={1.5} position={[0, 6, -12]} scale={[12, 8, 1]} color="#e2e8f0" />
              </Environment>
              {children}
            </Suspense>

            <Grid
              position={[0, -4.5, 0]}
              args={[40, 40]}
              cellSize={1}
              cellThickness={0.5}
              cellColor="#1e293b"
              sectionSize={5}
              sectionThickness={1}
              sectionColor="#334155"
              fadeDistance={38}
              infiniteGrid
            />
            <OrbitControls
              ref={controlsRef}
              makeDefault
              enableDamping
              dampingFactor={0.08}
              panSpeed={1.45}
              screenSpacePanning
              enableZoom={interactionEnabled}
              enablePan={interactionEnabled}
              enableRotate={interactionEnabled}
            />
          </Canvas>
        </CanvasErrorBoundary>

        {/* Gợi ý thao tác 3D */}
        {!compactTile && (
          <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300">
            <span>Kéo trái: Xoay</span>
            <span className="text-slate-600">·</span>
            <span>Kéo phải: Di chuyển</span>
            <span className="text-slate-600">·</span>
            <span className="text-sky-300">Chuột phải lên lỗ/bích/nền: Menu ngữ cảnh</span>
            {subtitle && (
              <>
                <span className="text-slate-600">|</span>
                <span className="font-medium text-slate-200">{subtitle}</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
