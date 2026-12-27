import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { arrangeSingleItemParts } from '../dxfExporter';
import { computePolylinesBBox, polylineToSvgPath, translatePolyline } from '../geometry2d';
import { formatDimValue } from '../globalSettings';
import { formatCleanNumber } from '../holeDistribution';
import { isAccessoryId } from '../thicknessGeometry';
import type {
  ComputedFlangeResult,
  ContextTargetKind,
  Dimension2D,
  RectEdgeKey,
  RibbonPopoverId,
} from '../types';

interface Cnc2DViewportProps {
  computed: ComputedFlangeResult;
  includeDim: boolean;
  onToggleDim: (val: boolean) => void;
  roundDim?: boolean;
  onToggleRoundDim?: (val: boolean) => void;
  markEnabled?: boolean;
  fitSignal?: number;
  compactTile?: boolean;
  interactionEnabled?: boolean;
  multiViewSlot?: React.ReactNode;
  onContextMenuTarget?: (
    clientX: number,
    clientY: number,
    target: ContextTargetKind,
    edge?: RectEdgeKey,
    segIndex?: number,
  ) => void;
  onOpenPopover?: (popover: RibbonPopoverId) => void;
}

export const Cnc2DViewport: React.FC<Cnc2DViewportProps> = ({
  computed,
  includeDim,
  onToggleDim,
  roundDim = true,
  onToggleRoundDim,
  markEnabled = false,
  fitSignal = 0,
  compactTile = false,
  interactionEnabled = true,
  multiViewSlot,
  onContextMenuTarget,
  onOpenPopover,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showBendGuides, setShowBendGuides] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rightDownPos = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    pointerId: number;
    captured: boolean;
  } | null>(null);

  useEffect(() => {
    if (fitSignal > 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [fitSignal]);

  const showMarks = markEnabled;

  const layout = useMemo(() => arrangeSingleItemParts(computed), [computed]);
  const isCircular = computed.flangeType === 'vanh-v-tron';
  const isAccessory = isAccessoryId(computed.flangeType);
  const isCenteredLayout = isCircular || isAccessory;
  const hasAnyMarks = useMemo(
    () => layout.placedParts.some((p) => (p.part.marks?.length ?? 0) > 0),
    [layout],
  );

  // Co giãn cỡ chữ tỷ lệ nhẹ theo kích thước phôi để không bao giờ bị quá nhỏ hoặc đè nhau
  const baseSpan = Math.max(layout.totalWidth, layout.totalHeight, isAccessory ? 140 : 360);
  const dimFont = isAccessory
    ? Math.max(4.5, Math.min(8, baseSpan * 0.042))
    : Math.max(10.5, Math.min(16, baseSpan * 0.0115));
  const labelFont = isAccessory
    ? Math.max(5.5, Math.min(9, baseSpan * 0.048))
    : Math.max(11.5, Math.min(16.5, baseSpan * 0.0125));

  // Tính biên trái động theo độ dài nhãn dài nhất để tuyệt đối không cắt mất chữ ở lề trái
  const maxLabelLen = useMemo(() => {
    if (isCenteredLayout) return 10;
    let mx = 16;
    for (const p of layout.placedParts) {
      if (p.offsetX > 1) continue;
      const txt = `${p.part.label} (${formatCleanNumber(p.part.width)}×${formatCleanNumber(p.part.height)})`;
      if (txt.length > mx) mx = txt.length;
    }
    return mx;
  }, [layout, isCenteredLayout]);

  const padLeft = isAccessory
    ? 52
    : isCircular
      ? 95
      : Math.max(225, Math.ceil(maxLabelLen * labelFont * 0.62 + 38));
  const padRight = isAccessory ? 52 : isCircular ? 95 : Math.max(125, Math.ceil(dimFont * 8.5));
  const padTop = isAccessory ? 36 : Math.max(92, Math.ceil(dimFont * 6.5));
  const padBottom = isAccessory ? 42 : Math.max(92, Math.ceil(dimFont * 6.5));

  const vbW = Math.max(isAccessory ? 150 : 420, layout.totalWidth + padLeft + padRight);
  const vbH = Math.max(isAccessory ? 140 : 240, layout.totalHeight + padTop + padBottom);

  // Chuyển hệ tọa độ CAD (Y hướng lên) sang SVG (Y hướng xuống)
  const mapPt = (x: number, y: number) => ({
    x: x + padLeft,
    y: layout.totalHeight - y + padTop,
  });

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) {
      rightDownPos.current = { x: e.clientX, y: e.clientY };
      return;
    }
    if (!interactionEnabled || e.button !== 0) return;
    dragging.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      pointerId: e.pointerId,
      captured: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragging.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.captured && Math.hypot(dx, dy) >= 4) {
      d.captured = true;
      setIsPanning(true);
      try {
        e.currentTarget.setPointerCapture(d.pointerId);
      } catch {
        // Ignore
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
    const d = dragging.current;
    if (d?.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(d.pointerId)) {
          e.currentTarget.releasePointerCapture(d.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    dragging.current = null;
    setIsPanning(false);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!interactionEnabled) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextZ = Math.max(0.35, Math.min(12, zoom * factor));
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
  };

  const renderDim = (
    dim: Dimension2D,
    dx: number,
    dy: number,
    partWidth: number,
    key: string,
  ) => {
    const p1 = mapPt(dim.p1.x + dx, dim.p1.y + dy);
    const p2 = mapPt(dim.p2.x + dx, dim.p2.y + dy);

    if (dim.kind === 'diameter') {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const dist = Math.hypot(dim.p2.x - dim.p1.x, dim.p2.y - dim.p1.y);
      return (
        <g key={key} className="pointer-events-none">
          <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#38bdf8" strokeWidth={1.1} />
          <text
            x={mx}
            y={my - 5}
            fill="#7dd3fc"
            fontSize={dimFont}
            fontWeight={600}
            textAnchor="middle"
          >
            {dim.label ?? `Ø${formatDimValue(dist, roundDim)}`}
          </text>
        </g>
      );
    }

    const angle = dim.angle ?? 0;
    const offset = dim.offset ?? 18;
    const tick = Math.max(2.5, dimFont * 0.22);

    if (angle === 0) {
      // Dim ngang: offset dương -> lên trên (Y SVG nhỏ hơn); offset âm -> xuống dưới (Y SVG lớn hơn)
      const yLine = p1.y - offset;
      const dist = Math.abs(dim.p2.x - dim.p1.x);
      const textStr = dim.label ?? formatDimValue(dist, roundDim);
      const estTextW = textStr.length * dimFont * 0.62;
      let mx = (p1.x + p2.x) / 2;

      // Tự động dịch chữ sang ngoài nếu đoạn khấu rất hẹp (tránh chạm đường gióng hoặc chữ kề bên)
      if (dist < estTextW + 4) {
        if (Math.min(dim.p1.x, dim.p2.x) <= 1) {
          mx = Math.min(p1.x, p2.x) - estTextW * 0.45 - 4;
        } else if (Math.max(dim.p1.x, dim.p2.x) >= partWidth - 1) {
          mx = Math.max(p1.x, p2.x) + estTextW * 0.45 + 4;
        }
      }

      const labelY = offset >= 0 ? yLine - dimFont * 0.35 : yLine + dimFont * 1.05;
      return (
        <g key={key} className="pointer-events-none">
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p1.x}
            y2={yLine}
            stroke="#38bdf8"
            strokeWidth={0.85}
            strokeOpacity={0.6}
          />
          <line
            x1={p2.x}
            y1={p2.y}
            x2={p2.x}
            y2={yLine}
            stroke="#38bdf8"
            strokeWidth={0.85}
            strokeOpacity={0.6}
          />
          <line x1={p1.x} y1={yLine} x2={p2.x} y2={yLine} stroke="#38bdf8" strokeWidth={1.1} />
          <line x1={p1.x - tick} y1={yLine + tick} x2={p1.x + tick} y2={yLine - tick} stroke="#38bdf8" strokeWidth={1.1} />
          <line x1={p2.x - tick} y1={yLine + tick} x2={p2.x + tick} y2={yLine - tick} stroke="#38bdf8" strokeWidth={1.1} />
          <rect
            x={mx - estTextW / 2 - 2}
            y={labelY - dimFont * 0.88}
            width={estTextW + 4}
            height={dimFont * 1.08}
            rx={2}
            fill="#111827"
            fillOpacity={0.85}
          />
          <text x={mx} y={labelY} fill="#7dd3fc" fontSize={dimFont} fontWeight={600} textAnchor="middle">
            {textStr}
          </text>
        </g>
      );
    }

    // Dim dọc (angle === 90)
    const xLine = p1.x + offset;
    const my = (p1.y + p2.y) / 2;
    const dist = Math.abs(dim.p2.y - dim.p1.y);
    const textStr = dim.label ?? formatDimValue(dist, roundDim);
    const estTextW = textStr.length * dimFont * 0.62;
    const textX = xLine + (offset >= 0 ? 5 : -5);
    return (
      <g key={key} className="pointer-events-none">
        <line
          x1={p1.x}
          y1={p1.y}
          x2={xLine}
          y2={p1.y}
          stroke="#38bdf8"
          strokeWidth={0.85}
          strokeOpacity={0.6}
        />
        <line
          x1={p2.x}
          y1={p2.y}
          x2={xLine}
          y2={p2.y}
          stroke="#38bdf8"
          strokeWidth={0.85}
          strokeOpacity={0.6}
        />
        <line x1={xLine} y1={p1.y} x2={xLine} y2={p2.y} stroke="#38bdf8" strokeWidth={1.1} />
        <line x1={xLine - tick} y1={p1.y + tick} x2={xLine + tick} y2={p1.y - tick} stroke="#38bdf8" strokeWidth={1.1} />
        <line x1={xLine - tick} y1={p2.y + tick} x2={xLine + tick} y2={p2.y - tick} stroke="#38bdf8" strokeWidth={1.1} />
        <rect
          x={offset >= 0 ? textX - 1.5 : textX - estTextW - 2.5}
          y={my - dimFont * 0.55}
          width={estTextW + 4}
          height={dimFont * 1.1}
          rx={2}
          fill="#111827"
          fillOpacity={0.85}
        />
        <text
          x={textX}
          y={my + dimFont * 0.35}
          fill="#7dd3fc"
          fontSize={dimFont}
          fontWeight={600}
          textAnchor={offset >= 0 ? 'start' : 'end'}
        >
          {textStr}
        </text>
      </g>
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-[#111827]">
      {/* Thanh điều khiển góc trên */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 text-xs text-slate-200 ${
          compactTile ? 'px-2 py-1 pl-28' : 'px-3 py-2'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <span className="h-2.5 w-2.5 rounded-full bg-white" /> Layer CUT
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-sky-300">
            <input
              type="checkbox"
              checked={includeDim}
              onChange={(e) => onToggleDim(e.target.checked)}
              className="accent-sky-500"
            />
            Ẩn/Hiện DIM
          </label>
          {onToggleRoundDim && (
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 text-sky-200"
              title="Bật: làm tròn số nguyên đối xứng (.5). Tắt: hiển thị số thực tối đa 2 chữ số thập phân."
            >
              <input
                type="checkbox"
                checked={roundDim}
                onChange={(e) => onToggleRoundDim(e.target.checked)}
                className="accent-sky-500"
              />
              Làm tròn DIM
            </label>
          )}
          {!isCircular && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-amber-300/90">
              <input
                type="checkbox"
                checked={showBendGuides}
                onChange={(e) => setShowBendGuides(e.target.checked)}
                className="accent-amber-500"
              />
              Đường chấn tham khảo
            </label>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {multiViewSlot}
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(8, z * 1.25))}
            className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-200 hover:bg-slate-700"
            title="Phóng to"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.35, z * 0.8))}
            className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-200 hover:bg-slate-700"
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
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            title="Vừa khung nhìn"
          >
            <Maximize2 className="h-3 w-3" /> Fit
          </button>
        </div>
      </div>

      {/* Vùng vẽ SVG tương tác + Chuột phải theo đối tượng / Đúp chuột trái */}
      <div
        ref={containerRef}
        className="relative flex-1 overflow-hidden"
        onContextMenu={(e) => {
          e.preventDefault();
          const start = rightDownPos.current;
          const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) : 0;
          rightDownPos.current = null;
          if (moved < 6) {
            const el = e.target as Element | null;
            const rawTarget = el?.closest('[data-ctx-target]')?.getAttribute('data-ctx-target');
            const rawEdge = el?.closest('[data-ctx-edge]')?.getAttribute('data-ctx-edge');
            const rawSeg = el?.closest('[data-ctx-seg]')?.getAttribute('data-ctx-seg');
            const hitEdge: RectEdgeKey | undefined =
              rawEdge === 'top' ||
              rawEdge === 'bottom' ||
              rawEdge === 'left' ||
              rawEdge === 'right'
                ? rawEdge
                : undefined;
            const hitSeg: number | undefined =
              rawSeg !== null && rawSeg !== undefined && rawSeg !== '' && Number.isFinite(Number(rawSeg))
                ? Number(rawSeg)
                : undefined;
            const target: ContextTargetKind =
              rawTarget === 'hole' ? 'hole' : rawTarget === 'body' ? 'body' : 'canvas';
            onContextMenuTarget?.(e.clientX, e.clientY, target, hitEdge, hitSeg);
          }
        }}
        onDoubleClick={(e) => {
          const el = e.target as Element | null;
          const rawTarget = el?.closest('[data-ctx-target]')?.getAttribute('data-ctx-target');
          if (rawTarget === 'hole') {
            onOpenPopover?.('holes');
          } else if (rawTarget === 'body') {
            onOpenPopover?.('spec');
          } else {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }
        }}
      >
        <svg
          className={`h-full w-full ${
            interactionEnabled ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
          }`}
          viewBox={`0 0 ${vbW} ${vbH}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        >
          <g
            style={isPanning ? { transition: 'none' } : undefined}
            transform={`translate(${vbW / 2 + pan.x}, ${vbH / 2 + pan.y}) scale(${zoom}) translate(${-vbW / 2}, ${-vbH / 2})`}
          >
            {layout.placedParts.map((placed, pIdx) => {
              const { part, offsetX, offsetY } = placed;
              const movedContours = part.contours.map((c) => translatePolyline(c, offsetX, offsetY));
              const bbox = computePolylinesBBox(movedContours);
              const topLeftSvg = mapPt(bbox.minX, bbox.maxY);
              const botRightSvg = mapPt(bbox.maxX, bbox.minY);
              const midYSvg = (topLeftSvg.y + botRightSvg.y) / 2;
              const midXSvg = (topLeftSvg.x + botRightSvg.x) / 2;
              const isRowStart = offsetX <= 1;
              const partSegAttr =
                part.sourceSegIndex !== undefined ? String(part.sourceSegIndex) : undefined;

              return (
                <g key={`${part.id}-${pIdx}`}>
                  {/* Nhãn thanh / mảnh — tách hẳn sang lề trái riêng (bích thẳng) hoặc căn dưới (vành tròn / tai treo) */}
                  {!isCenteredLayout ? (
                    isRowStart && (
                      <text
                        x={topLeftSvg.x - 16}
                        y={midYSvg + labelFont * 0.34}
                        fill="#94a3b8"
                        fontSize={labelFont}
                        fontWeight={600}
                        textAnchor="end"
                      >
                        {part.label} ({formatCleanNumber(part.width)}×{formatCleanNumber(part.height)})
                      </text>
                    )
                  ) : (
                    <text
                      x={midXSvg}
                      y={botRightSvg.y + labelFont + 8}
                      fill="#94a3b8"
                      fontSize={labelFont}
                      fontWeight={600}
                      textAnchor="middle"
                    >
                      {part.label}
                    </text>
                  )}

                  {/* Đường chấn tham khảo (chỉ preview UI) */}
                  {!isCircular &&
                    showBendGuides &&
                    part.bendGuides?.map((g, gi) => {
                      const a = mapPt(g.x1 + offsetX, g.y1 + offsetY);
                      const b = mapPt(g.x2 + offsetX, g.y2 + offsetY);
                      return (
                        <line
                          key={gi}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke="#f59e0b"
                          strokeWidth={0.9}
                          strokeDasharray="6 4"
                          strokeOpacity={0.7}
                        />
                      );
                    })}

                  {/* Biên cắt CUT (đã bao gồm Khấu Chấn 1×2 mm) */}
                  {movedContours.map((poly, ci) => (
                    <path
                      key={`c-${ci}`}
                      data-ctx-target="body"
                      data-ctx-edge={part.sourceEdge}
                      data-ctx-seg={partSegAttr}
                      d={polylineToSvgPath(poly, mapPt)}
                      fill="rgba(56, 189, 248, 0.06)"
                      stroke="#f8fafc"
                      strokeWidth={1.6}
                      vectorEffect="non-scaling-stroke"
                      className="cursor-pointer"
                    />
                  ))}

                  {/* Lỗ cắt CUT (kèm hit area vô hình để chuột phải trúng dễ dàng) */}
                  {part.holes.map((hole, hi) => {
                    const strokeColor =
                      hole.kind === 'hole-corner'
                        ? '#38bdf8'
                        : hole.kind === 'hole-rivet'
                          ? '#34d399'
                          : '#f8fafc';
                    const holeD = polylineToSvgPath(translatePolyline(hole, offsetX, offsetY), mapPt);
                    return (
                      <g
                        key={`h-${hi}`}
                        data-ctx-target="hole"
                        data-ctx-edge={part.sourceEdge}
                        data-ctx-seg={partSegAttr}
                        className="cursor-pointer"
                      >
                        <path
                          d={holeD}
                          fill="transparent"
                          stroke="transparent"
                          strokeWidth={10}
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d={holeD}
                          fill="#111827"
                          stroke={strokeColor}
                          strokeWidth={1.35}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}

                  {/* Layer MARK (chữ số 1 nét font txt.shx — LWPOLYLINE hở màu vàng) */}
                  {showMarks &&
                    part.marks?.map((stroke, mi) => (
                      <path
                        key={`m-${mi}`}
                        d={polylineToSvgPath(translatePolyline(stroke, offsetX, offsetY), mapPt)}
                        fill="none"
                        stroke="#facc15"
                        strokeWidth={1.45}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}

                  {/* Layer DIM (phân tầng tách bạch) */}
                  {includeDim &&
                    part.dimensions.map((dim, di) =>
                      renderDim(dim, offsetX, offsetY, part.width, `d-${pIdx}-${di}`),
                    )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Chú giải gọn góc dưới */}
        {!compactTile && (
          <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 text-[11px] text-slate-300">
            <span>DXF AC1021 · 1:1 mm</span>
            <span className="text-slate-500">|</span>
            <span>
              Chi tiết: <strong className="text-white">{layout.placedParts.length}</strong>
            </span>
            {hasAnyMarks && (
              <>
                <span className="text-slate-500">|</span>
                <span className="text-yellow-300">Khắc Số Mục: txt.shx 1 nét</span>
              </>
            )}
            <span className="text-slate-500">|</span>
            <span className="text-sky-300">Đúp chuột: Sửa · Chuột phải: Menu</span>
          </div>
        )}
      </div>
    </div>
  );
};
