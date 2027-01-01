import React, { useEffect, useRef, useState } from 'react';
import { Download, Layers, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { aciToCssHex, type DxfPreviewSheet } from '../dxfExporter';
import { polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import type { CncGapMarker, Dimension2D, DxfLayerColors } from '../types';

export type DxfPreviewMode = 'single' | 'batch' | 'nesting-sheet' | 'nesting-zip';

export type PreviewSheetItem = DxfPreviewSheet & {
  gapMarkers?: CncGapMarker[];
  gapPartCount?: number;
};

interface DxfPreviewModalProps {
  open: boolean;
  mode: DxfPreviewMode;
  sheets: ReadonlyArray<PreviewSheetItem>;
  initialSheetIndex?: number;
  dxfColors: DxfLayerColors;
  includeDim?: boolean;
  onToggleDim?: (v: boolean) => void;
  includeMark?: boolean;
  onToggleMark?: (v: boolean) => void;
  onDownloadCurrent: (sheetIndex: number) => void;
  onDownloadAll?: () => void;
  /** Nút phụ gọn để tải file .DXF kiểm tra trên AutoCAD 2021 khi đang xem trước Trải tấm .CNC */
  onDownloadFallbackDxf?: (sheetIndex: number) => void;
  onClose: () => void;
}

function formatTravelLength(mm: number): string {
  if (!Number.isFinite(mm) || mm <= 0) return '0 mm';
  if (mm >= 1000) return `${(mm / 1000).toFixed(2)} m`;
  return `${Math.round(mm)} mm`;
}

/**
 * Cửa sổ xem trước file cắt CNC (.CNC cho Trải tấm, .DXF cho Bản Vẽ đơn/gộp):
 * - Nền tối CAD hiển thị trực quan đường cắt, lỗ đột, Cắt Trùng Đường, điểm Gap giữ phôi và tôn thừa.
 * - Chế độ Trải tấm hiển thị đầy đủ thông số file .CNC (tên file .cnc, số điểm bắt đầu, hành trình, đếm thanh có Gap)
 *   kèm 1 nút tải .DXF phụ gọn để mở kiểm tra trên AutoCAD 2021 khi cần.
 */
export const DxfPreviewModal: React.FC<DxfPreviewModalProps> = ({
  open,
  mode,
  sheets,
  initialSheetIndex = 0,
  dxfColors,
  includeDim = true,
  onToggleDim,
  onDownloadCurrent,
  onDownloadAll,
  onDownloadFallbackDxf,
  onClose,
}) => {
  const [sheetIdx, setSheetIdx] = useState(0);
  const [showCut, setShowCut] = useState(true);
  const [showDim, setShowDim] = useState(true);
  const [showGapMarkers, setShowGapMarkers] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    pointerId: number;
    captured: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setSheetIdx(Math.max(0, Math.min(Math.max(0, sheets.length - 1), initialSheetIndex)));
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [open, initialSheetIndex, sheets.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && sheets.length > 1) {
        setSheetIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight' && sheets.length > 1) {
        setSheetIdx((i) => Math.min(sheets.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, sheets.length, onClose]);

  if (!open) return null;

  const safeIdx = Math.max(0, Math.min(Math.max(0, sheets.length - 1), sheetIdx));
  const sheet = sheets[safeIdx];

  const cutHex = aciToCssHex(dxfColors.cut, '#FFE600');
  const isLayoutMode = mode === 'single' || mode === 'batch';
  const isCncMode = sheet?.exportFormat === 'cnc' || mode === 'nesting-sheet' || mode === 'nesting-zip';
  const hasDim = Boolean(sheet && isLayoutMode && includeDim && sheet.dimensions.length > 0);
  const cncStats = sheet?.cncStats;
  const gapMarkers = sheet?.gapMarkers ?? [];
  const gapPartCount = sheet?.gapPartCount ?? gapMarkers.length;

  const minX = sheet && Number.isFinite(sheet.minX) ? sheet.minX : 0;
  const maxX = sheet && Number.isFinite(sheet.maxX) ? sheet.maxX : 1000;
  const minY = sheet && Number.isFinite(sheet.minY) ? sheet.minY : 0;
  const maxY = sheet && Number.isFinite(sheet.maxY) ? sheet.maxY : 500;
  const spanX = Math.max(50, maxX - minX);
  const spanY = Math.max(50, maxY - minY);
  const pad = Math.max(40, Math.max(spanX, spanY) * 0.12);
  const vbW = spanX + 2 * pad;
  const vbH = spanY + 2 * pad;
  const fontSz = Math.max(8, Math.min(26, Math.max(spanX, spanY) * 0.018));

  const mapPt = (x: number, y: number) => ({
    x: x - minX + pad,
    y: maxY - y + pad,
  });

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      pointerId: e.pointerId,
      captured: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.captured && Math.hypot(dx, dy) >= 4) {
      d.captured = true;
      setIsPanning(true);
      try {
        e.currentTarget.setPointerCapture(d.pointerId);
      } catch {
        // Bỏ qua nếu trình duyệt không hỗ trợ capture
      }
    }
    if (d.captured) {
      const rect = e.currentTarget.getBoundingClientRect();
      const unitsPerPx = Math.max(
        vbW / Math.max(1, rect.width),
        vbH / Math.max(1, rect.height),
      );
      setPan({ x: d.origX + dx * unitsPerPx, y: d.origY + dy * unitsPerPx });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (d?.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(d.pointerId)) {
          e.currentTarget.releasePointerCapture(d.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    dragRef.current = null;
    setIsPanning(false);
  };

  const renderDxfDim = (dim: Dimension2D, idx: number) => {
    const p1 = mapPt(dim.p1.x, dim.p1.y);
    const p2 = mapPt(dim.p2.x, dim.p2.y);
    if (dim.kind === 'diameter') {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const dist = Math.hypot(dim.p2.x - dim.p1.x, dim.p2.y - dim.p1.y);
      return (
        <g key={`d-${idx}`}>
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke="#00E5FF"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          <text x={mx} y={my - fontSz * 0.3} fill="#00E5FF" fontSize={fontSz} textAnchor="middle">
            {dim.label ?? `Ø${formatCleanNumber(dist)}`}
          </text>
        </g>
      );
    }

    const offset = dim.offset ?? 15;
    const angle = dim.angle ?? 0;
    if (angle === 0) {
      const yLine = p1.y - offset;
      const dist = Math.abs(dim.p2.x - dim.p1.x);
      return (
        <g key={`d-${idx}`} opacity={0.85}>
          <line x1={p1.x} y1={p1.y} x2={p1.x} y2={yLine} stroke="#00E5FF" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
          <line x1={p2.x} y1={p2.y} x2={p2.x} y2={yLine} stroke="#00E5FF" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
          <line x1={p1.x} y1={yLine} x2={p2.x} y2={yLine} stroke="#00E5FF" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <text
            x={(p1.x + p2.x) / 2}
            y={offset >= 0 ? yLine - fontSz * 0.35 : yLine + fontSz}
            fill="#00E5FF"
            fontSize={fontSz}
            textAnchor="middle"
          >
            {dim.label ?? formatCleanNumber(dist)}
          </text>
        </g>
      );
    }

    const xLine = p1.x - offset;
    const dist = Math.abs(dim.p2.y - dim.p1.y);
    return (
      <g key={`d-${idx}`} opacity={0.85}>
        <line x1={p1.x} y1={p1.y} x2={xLine} y2={p1.y} stroke="#00E5FF" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        <line x1={p2.x} y1={p2.y} x2={xLine} y2={p2.y} stroke="#00E5FF" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        <line x1={xLine} y1={p1.y} x2={xLine} y2={p2.y} stroke="#00E5FF" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <text
          x={offset >= 0 ? xLine - fontSz * 0.3 : xLine + fontSz * 0.3}
          y={(p1.y + p2.y) / 2 + fontSz * 0.35}
          fill="#00E5FF"
          fontSize={fontSz}
          textAnchor={offset >= 0 ? 'end' : 'start'}
        >
          {dim.label ?? formatCleanNumber(dist)}
        </text>
      </g>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[94vh] w-full max-w-[1220px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#0D1117] text-slate-100 shadow-2xl">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Layers className="h-4 w-4 text-yellow-400" />
              <span>
                {isCncMode
                  ? 'Xem trước file cắt .CNC (Máy laser tôn cuộn)'
                  : 'Xem trước file cắt DXF (Bodor Thinker 3.0)'}
              </span>
            </div>

            {isCncMode ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-950/60 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                  File cắt .CNC
                </span>
                {cncStats?.hasCoilCutoff && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-950/60 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                    Có cắt đứt cuối tấm 6m
                  </span>
                )}
                {gapPartCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/50 bg-rose-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-rose-200 tabular-nums">
                    <span className="h-2 w-2 rounded-full bg-rose-400" aria-hidden="true" />
                    <span>Gap giữ phôi (0.8 mm): {gapPartCount} thanh</span>
                  </span>
                )}
              </>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium"
                style={{ color: cutHex }}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full border border-white/25"
                  style={{ backgroundColor: cutHex }}
                />
                Đường cắt (Lớp 0): {dxfColors.cut === 2 ? 'Vàng (Ô 1 Big Graph)' : `Màu #${dxfColors.cut}`}
              </span>
            )}

            {sheet?.coEdge && (
              <span className="rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                Cắt Trùng Đường: đã khử {sheet.removedCoEdgeOverlaps} cạnh trùng
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold">
              <input
                type="checkbox"
                checked={showCut}
                onChange={(e) => setShowCut(e.target.checked)}
                className="accent-yellow-400"
              />
              <span style={{ color: cutHex }}>Đường cắt</span>
            </label>

            {isCncMode && gapMarkers.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-rose-300">
                <input
                  type="checkbox"
                  checked={showGapMarkers}
                  onChange={(e) => setShowGapMarkers(e.target.checked)}
                  className="accent-rose-400"
                />
                <span>Điểm Gap giữ phôi</span>
              </label>
            )}

            {isLayoutMode && onToggleDim ? (
              <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-cyan-300">
                <input
                  type="checkbox"
                  checked={includeDim}
                  onChange={(e) => onToggleDim(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>Ẩn/Hiện kích thước</span>
              </label>
            ) : (
              hasDim && (
                <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-cyan-300">
                  <input
                    type="checkbox"
                    checked={showDim}
                    onChange={(e) => setShowDim(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>Ẩn/Hiện kích thước</span>
                </label>
              )
            )}

            <div className="h-4 w-px bg-slate-800" />

            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(14, z * 1.25))}
              className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800"
              title="Phóng to"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.35, z * 0.8))}
              className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800"
              title="Thu nhỏ"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-800"
              title="Zoom vừa khung"
            >
              <Maximize2 className="h-3 w-3" /> Vừa khung
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Đóng (ESC)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sheet tabs if multi-sheet */}
        {sheets.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/80 px-4 py-1.5 text-[11px]">
            <span className="font-semibold text-slate-400">Danh sách tấm ({sheets.length}):</span>
            {sheets.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSheetIdx(idx);
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className={`rounded-md border px-2.5 py-0.5 font-medium transition-colors ${
                  idx === safeIdx
                    ? 'border-yellow-400/80 bg-yellow-500/20 text-yellow-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}

        {/* Black CAD preview canvas */}
        <div className="relative h-[64vh] min-h-[360px] w-full overflow-hidden bg-[#090D12]">
          {!sheet ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              Chưa có hình học cắt để hiển thị.
            </div>
          ) : (
            <svg
              className="h-full w-full cursor-grab active:cursor-grabbing select-none"
              viewBox={`0 0 ${vbW} ${vbH}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={(e) => {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.15 : 0.87;
                const nextZ = Math.max(0.35, Math.min(16, zoom * factor));
                const rect = e.currentTarget.getBoundingClientRect();
                const unitsPerPx = Math.max(
                  vbW / Math.max(1, rect.width),
                  vbH / Math.max(1, rect.height),
                );
                const cx = (e.clientX - (rect.left + rect.width / 2)) * unitsPerPx;
                const cy = (e.clientY - (rect.top + rect.height / 2)) * unitsPerPx;
                const ratio = nextZ / zoom;
                setZoom(nextZ);
                setPan({
                  x: cx - (cx - pan.x) * ratio,
                  y: cy - (cy - pan.y) * ratio,
                });
              }}
              onDoubleClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              <g
                style={isPanning ? { transition: 'none' } : undefined}
                transform={`translate(${vbW / 2 + pan.x}, ${vbH / 2 + pan.y}) scale(${zoom}) translate(${-vbW / 2}, ${-vbH / 2})`}
              >
                {/* Khung tôn tham khảo mờ (KHÔNG ghi vào file cắt) */}
                {sheet.sheetBox && (
                  <g>
                    <rect
                      x={pad}
                      y={pad}
                      width={sheet.sheetBox.width}
                      height={sheet.sheetBox.height}
                      fill="none"
                      stroke="#475569"
                      strokeOpacity={0.65}
                      strokeWidth={1.1}
                      strokeDasharray="10 6"
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={pad + 12}
                      y={pad - Math.max(10, fontSz * 0.45)}
                      fill="#64748b"
                      fontSize={Math.max(10, fontSz * 0.65)}
                    >
                      Khung tôn tham khảo {formatCleanNumber(sheet.sheetBox.width)}×
                      {formatCleanNumber(sheet.sheetBox.height)} mm (không ghi vào file cắt)
                    </text>
                  </g>
                )}

                {/* Nhãn vùng tôn thừa tham khảo (nếu đang bật tách tôn thừa) */}
                {sheet.remnantPlan?.enabled && sheet.remnantPlan.remnants.length > 0 && (
                  <g className="pointer-events-none select-none">
                    {sheet.remnantPlan.remnants.map((rem) => {
                      const tl = mapPt(rem.x, rem.y + rem.height);
                      const c = mapPt(rem.x + rem.width / 2, rem.y + rem.height / 2);
                      const lbl = `Tôn thừa: ${formatCleanNumber(rem.width)}×${formatCleanNumber(rem.height)}`;
                      const fz = Math.max(
                        12,
                        Math.min(34, (rem.width * 0.8) / Math.max(8, lbl.length * 0.58), rem.height * 0.25),
                      );
                      return (
                        <g key={rem.id}>
                          <rect
                            x={tl.x}
                            y={tl.y}
                            width={rem.width}
                            height={rem.height}
                            fill="rgba(20, 184, 166, 0.07)"
                            stroke="none"
                          />
                          <text
                            x={c.x}
                            y={c.y + fz * 0.35}
                            fill="#2dd4bf"
                            fillOpacity={0.75}
                            fontSize={fz}
                            fontWeight={600}
                            textAnchor="middle"
                          >
                            {lbl}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Đường cắt & lỗ đột */}
                {showCut && (
                  <g>
                    {sheet.cutContours.map((poly, ci) => (
                      <path
                        key={`cc-${ci}`}
                        d={polylineToSvgPath(poly, mapPt)}
                        fill="none"
                        stroke={cutHex}
                        strokeWidth={1.45}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {sheet.cutHoles.map((hole, hi) => (
                      <path
                        key={`ch-${hi}`}
                        d={polylineToSvgPath(hole, mapPt)}
                        fill="none"
                        stroke={cutHex}
                        strokeWidth={1.15}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </g>
                )}

                {/* Chấm đánh dấu vị trí Gap giữ phôi 0.8 mm cho thanh hẹp đặt đứng trục Y */}
                {isCncMode && showGapMarkers && gapMarkers.length > 0 && (() => {
                  const markerR = Math.max(4.5, Math.min(16, Math.max(spanX, spanY) * 0.0052));
                  return (
                    <g>
                      {gapMarkers.map((gm, gi) => {
                        const pt = mapPt(gm.x, gm.y);
                        return (
                          <g key={`gap-${gi}`}>
                            <title>
                              {`Gap giữ phôi ${formatCleanNumber(gm.gapMm, 1)} mm · X ${formatCleanNumber(gm.x, 1)} · Y ${formatCleanNumber(gm.y, 1)} mm`}
                            </title>
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={markerR * 1.9}
                              fill="rgba(244, 63, 94, 0.22)"
                              stroke="#fb7185"
                              strokeWidth={1.3}
                              vectorEffect="non-scaling-stroke"
                            />
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={markerR * 0.85}
                              fill="#f43f5e"
                              stroke="#090D12"
                              strokeWidth={1.1}
                              vectorEffect="non-scaling-stroke"
                            />
                          </g>
                        );
                      })}
                    </g>
                  );
                })()}

                {/* Layer DIM (chỉ ở chế độ Bản Vẽ đơn / gộp) */}
                {hasDim && showDim && (
                  <g>{sheet.dimensions.map((d, di) => renderDxfDim(d, di))}</g>
                )}
              </g>
            </svg>
          )}

          <div className="pointer-events-none absolute bottom-2.5 left-3 rounded-md border border-slate-800 bg-slate-950/85 px-2.5 py-1 text-[11px] text-slate-300">
            Kéo: Di chuyển · Cuộn: Phóng to/thu nhỏ ({Math.round(zoom * 100)}%) · Đúp chuột: Vừa khung
          </div>
        </div>

        {/* Footer metadata & download actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 text-slate-300">
            {sheet && (
              <>
                <span className="font-mono font-semibold text-white">{sheet.filename}</span>
                {isCncMode && cncStats ? (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="font-medium text-amber-300 tabular-nums">
                      {cncStats.pierceCount} điểm bắt đầu
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="tabular-nums text-sky-300">
                      Cắt {formatTravelLength(cncStats.totalCutLengthMm)} · Chạy không{' '}
                      {formatTravelLength(cncStats.totalRapidLengthMm)}
                    </span>
                    {gapPartCount > 0 && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="font-semibold text-rose-300 tabular-nums">
                          {gapPartCount} thanh có Gap giữ phôi 0.8 mm
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <span className="text-slate-600">·</span>
                    <span>
                      {formatCleanNumber(sheet.width, 1)} × {formatCleanNumber(sheet.height, 1)} mm
                    </span>
                    <span className="text-slate-600">·</span>
                    <span>
                      {sheet.cutContours.length} đường cắt · {sheet.cutHoles.length} lỗ đột
                    </span>
                  </>
                )}
                {sheet.subtitle && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-emerald-300">{sheet.subtitle}</span>
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isCncMode && onDownloadFallbackDxf && sheet && (
              <button
                type="button"
                onClick={() => onDownloadFallbackDxf(safeIdx)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:bg-slate-800 hover:text-white"
                title="Tải file .DXF phụ để mở kiểm tra trên AutoCAD 2021 khi cần"
              >
                <Download className="h-3 w-3 text-slate-400" />
                <span>Tải .DXF kiểm tra CAD</span>
              </button>
            )}

            <button
              type="button"
              disabled={!sheet}
              onClick={() => onDownloadCurrent(safeIdx)}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{sheet ? `Tải ${sheet.filename}` : isCncMode ? 'Tải .CNC' : 'Tải DXF'}</span>
            </button>

            {onDownloadAll && sheets.length > 1 && (
              <button
                type="button"
                onClick={onDownloadAll}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-700/85 px-3.5 py-1.5 text-xs font-medium text-white shadow hover:bg-sky-600"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {isCncMode
                    ? `Tải gói .ZIP (${sheets.length} file .CNC)`
                    : `Tải gộp (${sheets.length} mục DXF)`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
