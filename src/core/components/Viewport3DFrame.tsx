import React, { Component, Suspense, useEffect, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import { Box, Check, Eye, EyeOff, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { ContextMenuItem } from '../types';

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
          <p className="text-sm font-bold text-white">Không thể khởi tạo khung hình 3D WebGL</p>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            {this.state.message} — Bạn vẫn có thể sử dụng đầy đủ chế độ Phôi 2D CNC (DXF) và Bản vẽ
            2D Đột (PDF A4).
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
  subtitle?: string;
  /** Menu thao tác nhanh khi chuột phải hoặc đúp chuột trái trên 3D */
  contextMenuItems?: ContextMenuItem[];
  /** Vị trí popup mở từ bên ngoài (VD: khi đúp chuột lên mesh 3D) */
  externalMenuPos?: { x: number; y: number } | null;
  onCloseExternalMenu?: () => void;
  onOpenMenuAt?: (x: number, y: number) => void;
  children: React.ReactNode;
}

export const Viewport3DFrame: React.FC<Viewport3DFrameProps> = ({
  showDuct,
  onToggleDuct,
  explode,
  onChangeExplode,
  ductLipMm = 0,
  showLipBadge = true,
  subtitle,
  contextMenuItems = [],
  externalMenuPos,
  onCloseExternalMenu,
  onOpenMenuAt,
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

  // Đóng menu ngữ cảnh khi bấm Escape hoặc click ra ngoài
  useEffect(() => {
    if (!externalMenuPos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseExternalMenu?.();
    };
    const onDown = () => {
      onCloseExternalMenu?.();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [externalMenuPos, onCloseExternalMenu]);

  // Tính tọa độ menu gọn trong khung viewport (tránh tràn mép phải/dưới)
  const menuStyle = (() => {
    if (!externalMenuPos || !containerRef.current) return null;
    const rect = containerRef.current.getBoundingClientRect();
    const menuW = 240;
    const menuH = Math.min(360, contextMenuItems.length * 32 + 44);
    let left = externalMenuPos.x - rect.left;
    let top = externalMenuPos.y - rect.top;
    if (left + menuW > rect.width - 8) left = Math.max(8, rect.width - menuW - 8);
    if (top + menuH > rect.height - 8) top = Math.max(8, rect.height - menuH - 8);
    return { left, top };
  })();

  return (
    <div className="relative flex h-full w-full flex-col bg-[#0f172a]">
      {/* Thanh công cụ 3D */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-xs text-slate-200">
        <div className="flex flex-wrap items-center gap-3">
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

          {showLipBadge && (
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
        </div>

        <button
          type="button"
          onClick={handleResetView}
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
        >
          <RotateCcw className="h-3 w-3" />
          Đặt lại góc nhìn
        </button>
      </div>

      {/* Canvas Three.js + hỗ trợ chuột phải (không drag) & đúp chuột trái */}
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
          // Chỉ mở menu ngữ cảnh khi click chuột phải tại chỗ (không phải kéo pan camera)
          if (moved < 6 && contextMenuItems.length > 0) {
            onOpenMenuAt?.(e.clientX, e.clientY);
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
            <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.08} />
          </Canvas>
        </CanvasErrorBoundary>

        {/* Menu ngữ cảnh thao tác nhanh trực tiếp trên màn 3D */}
        {menuStyle && contextMenuItems.length > 0 && (
          <div
            style={{ left: menuStyle.left, top: menuStyle.top }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="absolute z-40 w-60 overflow-hidden rounded-xl border border-slate-700 bg-slate-900/95 py-1.5 text-xs text-slate-100 shadow-2xl backdrop-blur-sm"
          >
            <div className="border-b border-slate-800 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-400">
              Thao tác nhanh 3D
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {contextMenuItems.map((item) => (
                <React.Fragment key={item.id}>
                  {item.dividerBefore && <div className="my-1 border-t border-slate-800" />}
                  <button
                    type="button"
                    onClick={() => {
                      item.onSelect();
                      onCloseExternalMenu?.();
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors hover:bg-sky-700/30 ${
                      item.active ? 'font-bold text-sky-300' : 'font-medium text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center">
                        {item.active && <Check className="h-3.5 w-3.5 text-sky-400" />}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.hint && (
                      <span className="text-[10px] font-normal text-slate-400">{item.hint}</span>
                    )}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}

        {/* Gợi ý thao tác 3D */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300">
          <span>Kéo trái: Xoay</span>
          <span className="text-slate-600">·</span>
          <span>Kéo phải: Di chuyển</span>
          <span className="text-slate-600">·</span>
          <span className="text-sky-300">Chuột phải / Đúp chuột: Sửa nhanh</span>
          {subtitle && (
            <>
              <span className="text-slate-600">|</span>
              <span className="font-medium text-slate-200">{subtitle}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
