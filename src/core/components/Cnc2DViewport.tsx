import React, { useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { arrangeSingleItemParts } from '../dxfExporter';
import { computePolylinesBBox, polylineToSvgPath, translatePolyline } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import type { ComputedFlangeResult, Dimension2D } from '../types';

interface Cnc2DViewportProps {
  computed: ComputedFlangeResult;
  includeDim: boolean;
  onToggleDim: (val: boolean) => void;
}

export const Cnc2DViewport: React.FC<Cnc2DViewportProps> = ({
  computed,
  includeDim,
  onToggleDim,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showBendGuides, setShowBendGuides] = useState(true);
  const dragging = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  const layout = useMemo(() => arrangeSingleItemParts(computed), [computed]);
  const isCircular = computed.flangeType === 'vanh-v-tron';

  // Dành biên trái rộng hơn cho Bích V/U để đặt nhãn thanh gọn gàng, không bao giờ đè lên đường Dim
  const padLeft = isCircular ? 85 : 185;
  const padRight = 95;
  const padTop = 85;
  const padBottom = 85;

  const vbW = Math.max(320, layout.totalWidth + padLeft + padRight);
  const vbH = Math.max(200, layout.totalHeight + padTop + padBottom);

  // Chuyển hệ tọa độ CAD (Y hướng lên) sang SVG (Y hướng xuống)
  const mapPt = (x: number, y: number) => ({
    x: x + padLeft,
    y: layout.totalHeight - y + padTop,
  });

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    dragging.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging.current) return;
    setPan({
      x: dragging.current.origX + (e.clientX - dragging.current.startX),
      y: dragging.current.origY + (e.clientY - dragging.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragging.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.35, Math.min(8, z * factor)));
  };

  const renderDim = (dim: Dimension2D, dx: number, dy: number, key: string) => {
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
            fontSize={12}
            fontWeight={600}
            textAnchor="middle"
          >
            {dim.label ?? `Ø${formatCleanNumber(dist)}`}
          </text>
        </g>
      );
    }

    const angle = dim.angle ?? 0;
    const offset = dim.offset ?? 15;
    if (angle === 0) {
      // Dim ngang: offset dương -> lên trên (Y SVG nhỏ hơn); offset âm -> xuống dưới (Y SVG lớn hơn)
      const yLine = p1.y - offset;
      const mx = (p1.x + p2.x) / 2;
      const dist = Math.abs(dim.p2.x - dim.p1.x);
      const labelY = offset >= 0 ? yLine - 4.5 : yLine + 13;
      return (
        <g key={key} className="pointer-events-none">
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p1.x}
            y2={yLine}
            stroke="#38bdf8"
            strokeWidth={0.8}
            strokeOpacity={0.65}
          />
          <line
            x1={p2.x}
            y1={p2.y}
            x2={p2.x}
            y2={yLine}
            stroke="#38bdf8"
            strokeWidth={0.8}
            strokeOpacity={0.65}
          />
          <line x1={p1.x} y1={yLine} x2={p2.x} y2={yLine} stroke="#38bdf8" strokeWidth={1.1} />
          <text x={mx} y={labelY} fill="#7dd3fc" fontSize={11.5} fontWeight={600} textAnchor="middle">
            {dim.label ?? formatCleanNumber(dist)}
          </text>
        </g>
      );
    }

    // Dim dọc (angle === 90)
    const xLine = p1.x + offset;
    const my = (p1.y + p2.y) / 2;
    const dist = Math.abs(dim.p2.y - dim.p1.y);
    return (
      <g key={key} className="pointer-events-none">
        <line
          x1={p1.x}
          y1={p1.y}
          x2={xLine}
          y2={p1.y}
          stroke="#38bdf8"
          strokeWidth={0.8}
          strokeOpacity={0.65}
        />
        <line
          x1={p2.x}
          y1={p2.y}
          x2={xLine}
          y2={p2.y}
          stroke="#38bdf8"
          strokeWidth={0.8}
          strokeOpacity={0.65}
        />
        <line x1={xLine} y1={p1.y} x2={xLine} y2={p2.y} stroke="#38bdf8" strokeWidth={1.1} />
        <text
          x={xLine + (offset >= 0 ? 6 : -6)}
          y={my + 4}
          fill="#7dd3fc"
          fontSize={11.5}
          fontWeight={600}
          textAnchor={offset >= 0 ? 'start' : 'end'}
        >
          {dim.label ?? formatCleanNumber(dist)}
        </text>
      </g>
    );
  };

  return (
    <div className="relative flex h-full w-full flex-col bg-[#111827]">
      {/* Thanh điều khiển góc trên */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-2 text-xs text-slate-200">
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
            Layer DIM
          </label>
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

        <div className="flex items-center gap-1">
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

      {/* Vùng vẽ SVG tương tác */}
      <div className="relative flex-1 overflow-hidden">
        <svg
          className="h-full w-full cursor-grab active:cursor-grabbing"
          viewBox={`0 0 ${vbW} ${vbH}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        >
          <g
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

              return (
                <g key={`${part.id}-${pIdx}`}>
                  {/* Nhãn thanh / mảnh — tách biệt hoàn toàn khỏi biên cắt & đường Dim */}
                  {!isCircular ? (
                    <text
                      x={topLeftSvg.x - 14}
                      y={midYSvg + 4}
                      fill="#94a3b8"
                      fontSize={12}
                      fontWeight={600}
                      textAnchor="end"
                    >
                      {part.label} ({formatCleanNumber(part.width)}×{formatCleanNumber(part.height)})
                    </text>
                  ) : (
                    <text
                      x={midXSvg}
                      y={botRightSvg.y + 19}
                      fill="#94a3b8"
                      fontSize={12}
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

                  {/* Biên cắt CUT */}
                  {movedContours.map((poly, ci) => (
                    <path
                      key={`c-${ci}`}
                      d={polylineToSvgPath(poly, mapPt)}
                      fill="rgba(56, 189, 248, 0.06)"
                      stroke="#f8fafc"
                      strokeWidth={1.6}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}

                  {/* Lỗ cắt CUT */}
                  {part.holes.map((hole, hi) => {
                    const strokeColor =
                      hole.kind === 'hole-corner'
                        ? '#38bdf8'
                        : hole.kind === 'hole-rivet'
                          ? '#34d399'
                          : '#f8fafc';
                    return (
                      <path
                        key={`h-${hi}`}
                        d={polylineToSvgPath(translatePolyline(hole, offsetX, offsetY), mapPt)}
                        fill="#111827"
                        stroke={strokeColor}
                        strokeWidth={1.35}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}

                  {/* Layer DIM */}
                  {includeDim &&
                    part.dimensions.map((dim, di) =>
                      renderDim(dim, offsetX, offsetY, `d-${pIdx}-${di}`),
                    )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Chú giải gọn góc dưới */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 text-[11px] text-slate-300">
          <span>DXF AC1021 · 1:1 mm</span>
          <span className="text-slate-500">|</span>
          <span>
            Bao tổng:{' '}
            <strong className="text-white">
              {formatCleanNumber(layout.totalWidth)} × {formatCleanNumber(layout.totalHeight)} mm
            </strong>
          </span>
          <span className="text-slate-500">|</span>
          <span>
            Chi tiết: <strong className="text-white">{layout.placedParts.length}</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
