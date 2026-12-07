import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Download,
  FileText,
  Layers,
  Maximize2,
  RotateCw,
  Scissors,
  SplitSquareHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import { SHEET_SIZE_PRESETS } from '../nestingEngine';
import type {
  NestedPartPlacement,
  NestedSheet,
  NestingResult,
  NestingSheetConfig,
  OversizePartAlert,
  SheetSizePreset,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

interface NestingViewportProps {
  lsx: string;
  config: NestingSheetConfig;
  sheetPresets?: SheetSizePreset[];
  onChangeConfig: (next: NestingSheetConfig) => void;
  nesting: NestingResult;
  onAutoSplitOversize: (alert: OversizePartAlert) => void;
  onDownloadSheetDxf: (sheet: NestedSheet) => void;
  onDownloadAllZip: () => void;
  onExportNestingPdf: () => void;
}

export const NestingViewport: React.FC<NestingViewportProps> = ({
  lsx,
  config,
  sheetPresets = SHEET_SIZE_PRESETS,
  onChangeConfig,
  nesting,
  onAutoSplitOversize,
  onDownloadSheetDxf,
  onDownloadAllZip,
  onExportNestingPdf,
}) => {
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [showMarks, setShowMarks] = useState(true);
  const [hoveredPart, setHoveredPart] = useState<NestedPartPlacement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragging = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  useEffect(() => {
    if (selectedSheetIdx >= nesting.sheets.length) {
      setSelectedSheetIdx(0);
    }
  }, [nesting.sheets.length, selectedSheetIdx]);

  const activeSheet: NestedSheet | null = nesting.sheets[selectedSheetIdx] ?? nesting.sheets[0] ?? null;

  const padX = 110;
  const padY = 95;
  const sheetL = activeSheet?.sheetLength ?? config.sheetLength;
  const sheetW = activeSheet?.sheetWidth ?? config.sheetWidth;
  const vbW = sheetL + 2 * padX;
  const vbH = sheetW + 2 * padY;
  const dimFont = Math.max(24, Math.min(48, vbW * 0.014));

  // Chuyển CAD (gốc 0,0 dưới-trái, Y hướng lên) -> SVG (Y hướng xuống)
  const mapPt = (x: number, y: number) => ({
    x: x + padX,
    y: sheetW - y + padY,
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
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => Math.max(0.4, Math.min(12, z * factor)));
  };

  const totalUsedSheets = nesting.sheets.length;
  const avgUtilAll = useMemo(() => {
    if (nesting.sheets.length === 0) return 0;
    const sumUsed = nesting.sheets.reduce((s, sh) => s + sh.usedAreaMm2, 0);
    const sumTot = nesting.sheets.reduce((s, sh) => s + sh.totalAreaMm2, 0);
    return sumTot > 0 ? Number(((sumUsed / sumTot) * 100).toFixed(1)) : 0;
  }, [nesting.sheets]);

  return (
    <div className="flex h-full w-full flex-col bg-[#0f172a] text-slate-100">
      {/* Thanh cấu hình khổ tôn + công cụ xuất Kiểu B */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Preset khổ tôn */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 p-0.5">
            {sheetPresets.map((preset) => {
              const active =
                config.sheetWidth === preset.sheetWidth &&
                config.sheetLength === preset.sheetLength;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      sheetWidth: preset.sheetWidth,
                      sheetLength: preset.sheetLength,
                    })
                  }
                  className={`rounded-md px-2 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Nhập tự do Rộng × Dài */}
          <div className="flex items-center gap-1 text-[11px] text-slate-300">
            <span>Khổ:</span>
            <NumericDraftInput
              value={config.sheetWidth}
              min={200}
              max={4000}
              ariaLabel="Bề rộng khổ tôn"
              onCommit={(v) =>
                v !== null && onChangeConfig({ ...config, sheetWidth: Math.max(200, v) })
              }
              className="w-16 rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-center font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <NumericDraftInput
              value={config.sheetLength}
              min={500}
              max={15000}
              ariaLabel="Chiều dài khổ tôn"
              onCommit={(v) =>
                v !== null && onChangeConfig({ ...config, sheetLength: Math.max(500, v) })
              }
              className="w-20 rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-center font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Lề & Khe hở */}
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <span>Lề</span>
            <NumericDraftInput
              value={config.margin}
              min={0}
              max={50}
              ariaLabel="Lề tấm tôn"
              onCommit={(v) =>
                v !== null && onChangeConfig({ ...config, margin: Math.max(0, v) })
              }
              className="w-11 rounded border border-slate-700 bg-slate-800 px-1 py-1 text-center font-semibold tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
            <span>Khe</span>
            <NumericDraftInput
              value={config.gap}
              min={0}
              max={50}
              ariaLabel="Khe hở giữa các phôi"
              onCommit={(v) => v !== null && onChangeConfig({ ...config, gap: Math.max(0, v) })}
              className="w-11 rounded border border-slate-700 bg-slate-800 px-1 py-1 text-center font-semibold tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Co-Edge 0 mm */}
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, coEdge: !config.coEdge })}
            title="Xếp sát 0 mm cho thanh thẳng và tự khử trùng đoạn biên chung trong DXF để máy laser chỉ cắt 1 lần"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
              config.coEdge
                ? 'border-emerald-500 bg-emerald-950/70 text-emerald-300'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Scissors className="h-3 w-3" />
            Co-Edge (0mm)
          </button>

          {/* Xoay thông minh 0° / 90° */}
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, smartRotate: !config.smartRotate })}
            title="Mặc định xếp thẳng 0°. Bật để tự xoay 90° tận dụng dải trống cuối tấm tôn."
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-bold transition-colors ${
              config.smartRotate
                ? 'border-sky-500 bg-sky-950/70 text-sky-300'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <RotateCw className="h-3 w-3" />
            {config.smartRotate ? 'Xoay 0°/90°' : 'Xếp 0°'}
          </button>

          {/* Công tắc Khắc số laser MARK (DXF) — MẶC ĐỊNH TẮT, độc lập hoàn toàn với PDF Trải tấm! */}
          <button
            type="button"
            onClick={() =>
              onChangeConfig({ ...config, laserMarkEnabled: !config.laserMarkEnabled })
            }
            title="Công tắc khắc số laser vào layer MARK trong file DXF (mặc định TẮT, chỉ bật khi nhiều V hoặc V chia module; không bao giờ khắc trên Tai treo V/U). Số mục trên PDF luôn hiển thị độc lập."
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-extrabold transition-colors ${
              config.laserMarkEnabled
                ? 'border-yellow-400 bg-yellow-500/20 text-yellow-200 shadow-xs'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                config.laserMarkEnabled ? 'bg-yellow-400' : 'bg-slate-500'
              }`}
            />
            Khắc MARK (DXF): {config.laserMarkEnabled ? 'BẬT' : 'TẮT'}
          </button>
        </div>

        {/* Nút xuất Kiểu B (.ZIP từng tấm / 1 tấm / PDF Trải tấm) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {activeSheet && (
            <button
              type="button"
              onClick={() => onDownloadSheetDxf(activeSheet)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-100 hover:bg-slate-700"
              title="Tải file DXF riêng cho tấm đang xem"
            >
              <Download className="h-3 w-3 text-sky-400" />
              DXF Tấm #{activeSheet.sheetIndex}
            </button>
          )}
          <button
            type="button"
            disabled={totalUsedSheets === 0}
            onClick={onDownloadAllZip}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs hover:bg-sky-500 disabled:opacity-40"
            title="Tải file .ZIP chứa từng file DXF riêng cho mỗi tấm tôn (Kiểu B chuẩn máy Bodor)"
          >
            <Archive className="h-3.5 w-3.5" />
            Tải .ZIP ({totalUsedSheets} tấm)
          </button>
          <button
            type="button"
            disabled={totalUsedSheets === 0}
            onClick={onExportNestingPdf}
            className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-40"
            title="Xuất PDF A4 ngang phóng to tấm tôn kèm số mục to rõ (độc lập với cờ MARK DXF)"
          >
            <FileText className="h-3 w-3 text-amber-300" />
            Xuất PDF
          </button>
        </div>
      </div>

      {/* Cảnh báo đỏ phôi vượt khổ tôn + nút 1-click Tự chia chiều L */}
      {nesting.oversizeAlerts.length > 0 && (
        <div className="border-b border-red-800/80 bg-red-950/85 px-3 py-2 text-xs text-red-100">
          <div className="flex items-center gap-2 font-extrabold text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>
              Phát hiện {nesting.oversizeAlerts.length} mục vượt khổ tôn ({formatCleanNumber(config.sheetWidth)} ×{' '}
              {formatCleanNumber(config.sheetLength)} mm):
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {nesting.oversizeAlerts.map((alert) => {
              const isRect = alert.flangeType !== 'vanh-v-tron';
              return (
                <div
                  key={alert.itemId}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-red-700/80 bg-red-900/50 px-2.5 py-1.5"
                >
                  <span>
                    <strong>{alert.itemNo ? `Mục ${alert.itemNo}` : alert.partLabel}</strong>: dài{' '}
                    <strong className="text-white">{formatCleanNumber(alert.barLength)} mm</strong> &gt; dài hữu dụng{' '}
                    {formatCleanNumber(alert.usableSheetLength)} mm
                  </span>
                  {isRect ? (
                    <button
                      type="button"
                      onClick={() => onAutoSplitOversize(alert)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 shadow-xs hover:bg-amber-400"
                    >
                      <SplitSquareHorizontal className="h-3.5 w-3.5" />
                      Tự chia chiều L theo khổ tôn (Chia {alert.recommendedSplits})
                    </button>
                  ) : (
                    <span className="text-[11px] text-amber-200">
                      → Tăng số mảnh chia Lego (2 / 3 / 4 mảnh) ở mục này
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Thanh gom nhóm theo độ dày t + chuyển tấm + nút zoom */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          {/* Tóm tắt gom nhóm độ dày */}
          <div className="flex flex-wrap items-center gap-1.5">
            {nesting.groupSummaries.map((grp) => (
              <span
                key={`thk-${grp.thickness}`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-semibold text-slate-200"
              >
                <Layers className="h-3 w-3 text-sky-400" />
                Tôn t={formatCleanNumber(grp.thickness)}mm: {grp.sheetCount} tấm ({grp.avgUtilizationPct}%)
              </span>
            ))}
          </div>

          <span className="hidden text-slate-700 sm:inline">|</span>

          {/* Tabs chọn tấm tôn */}
          <div className="flex flex-wrap items-center gap-1">
            {nesting.sheets.map((sh, idx) => {
              const active = idx === selectedSheetIdx;
              return (
                <button
                  key={sh.sheetIndex}
                  type="button"
                  onClick={() => {
                    setSelectedSheetIdx(idx);
                    setHoveredPart(null);
                  }}
                  className={`rounded-md border px-2 py-0.5 font-bold transition-colors ${
                    active
                      ? 'border-sky-500 bg-sky-700 text-white'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Tấm {sh.sheetIndex}{' '}
                  <span className="font-normal opacity-80">
                    (t{formatCleanNumber(sh.thickness)} · {sh.utilizationPct}%)
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1 text-yellow-300">
            <input
              type="checkbox"
              checked={showMarks}
              onChange={(e) => setShowMarks(e.target.checked)}
              className="accent-yellow-400"
            />
            MARK
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(12, z * 1.25))}
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-200 hover:bg-slate-700"
              title="Phóng to"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, z * 0.8))}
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
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
              title="Vừa khung nhìn"
            >
              <Maximize2 className="h-3 w-3" /> Fit
            </button>
          </div>
        </div>
      </div>

      {/* Vùng vẽ tấm tôn tương tác */}
      <div className="relative flex-1 overflow-hidden">
        {!activeSheet ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-400">
            <p className="text-sm font-bold text-slate-200">Chưa có phôi nào vừa khổ tôn hiện tại</p>
            <p className="mt-1 text-xs">
              Hãy tăng khổ tôn hoặc bấm nút "Tự chia chiều L theo khổ tôn" ở cảnh báo phía trên.
            </p>
          </div>
        ) : (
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
              {/* 1. Layer SHEET: khung khổ tôn (màu xanh lá, KHÔNG nằm trong layer CUT) */}
              <rect
                x={padX}
                y={padY}
                width={sheetL}
                height={sheetW}
                fill="#111827"
                stroke="#22c55e"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
              {/* Lề an toàn bên trong tấm tôn */}
              {config.margin > 0 && (
                <rect
                  x={padX + config.margin}
                  y={padY + config.margin}
                  width={Math.max(0, sheetL - 2 * config.margin)}
                  height={Math.max(0, sheetW - 2 * config.margin)}
                  fill="none"
                  stroke="#22c55e"
                  strokeOpacity={0.35}
                  strokeWidth={1}
                  strokeDasharray="8 6"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Kích thước phủ bì khổ tôn */}
              <text
                x={padX + sheetL / 2}
                y={padY - dimFont * 0.6}
                fill="#4ade80"
                fontSize={dimFont}
                fontWeight={700}
                textAnchor="middle"
              >
                Tấm #{activeSheet.sheetIndex}/{nesting.sheets.length} · Tôn t={formatCleanNumber(activeSheet.thickness)}mm ·{' '}
                {formatCleanNumber(sheetL)} × {formatCleanNumber(sheetW)} mm
              </text>
              <text
                x={padX - dimFont * 0.55}
                y={padY + sheetW / 2}
                fill="#4ade80"
                fontSize={dimFont * 0.9}
                fontWeight={700}
                textAnchor="middle"
                transform={`rotate(-90 ${padX - dimFont * 0.55} ${padY + sheetW / 2})`}
              >
                {formatCleanNumber(sheetW)}
              </text>

              {/* 2. Các phôi cắt CNC trên tấm tôn */}
              {activeSheet.placements.map((pl) => {
                const isHovered = hoveredPart?.uid === pl.uid;
                const lblPt = mapPt(pl.pdfLabelPos.x, pl.pdfLabelPos.y);
                const lblFont = Math.max(
                  14,
                  Math.min(34, Math.min(pl.placedWidth, pl.placedHeight) * 0.34),
                );
                return (
                  <g
                    key={pl.uid}
                    onMouseEnter={() => setHoveredPart(pl)}
                    onMouseLeave={() => setHoveredPart((cur) => (cur?.uid === pl.uid ? null : cur))}
                  >
                    {/* Biên cắt CUT */}
                    {pl.contours.map((poly, ci) => (
                      <path
                        key={`c-${ci}`}
                        d={polylineToSvgPath(poly, mapPt)}
                        fill={isHovered ? 'rgba(56, 189, 248, 0.28)' : 'rgba(56, 189, 248, 0.10)'}
                        stroke={isHovered ? '#38bdf8' : '#f8fafc'}
                        strokeWidth={isHovered ? 2.1 : 1.3}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}

                    {/* Lỗ cắt CUT */}
                    {pl.holes.map((hole, hi) => (
                      <path
                        key={`h-${hi}`}
                        d={polylineToSvgPath(hole, mapPt)}
                        fill="#0f172a"
                        stroke={hole.kind === 'hole-rivet' ? '#34d399' : '#e2e8f0'}
                        strokeWidth={1.05}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}

                    {/* Layer MARK 1 nét font txt.shx (chỉ hiện khi bật công tắc Khắc MARK DXF) */}
                    {showMarks &&
                      pl.marks.map((stroke, mi) => (
                        <path
                          key={`m-${mi}`}
                          d={polylineToSvgPath(stroke, mapPt)}
                          fill="none"
                          stroke="#facc15"
                          strokeWidth={1.35}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}

                    {/* Số mục hiển thị PDF (luôn hiện tại vị trí an toàn né lỗ đột, độc lập với MARK DXF) */}
                    {pl.pdfLabel && (
                      <text
                        x={lblPt.x}
                        y={lblPt.y + lblFont * 0.35}
                        fill="#fb923c"
                        fontSize={lblFont}
                        fontWeight={800}
                        textAnchor="middle"
                        className="pointer-events-none select-none"
                      >
                        {pl.pdfLabel}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Thông tin phôi đang trỏ chuột */}
        {hoveredPart && (
          <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-sky-500/60 bg-slate-900/95 px-3 py-2 text-xs text-slate-100 shadow-xl">
            <div className="font-extrabold text-sky-300">
              {hoveredPart.sourceLsx ? `LSX ${hoveredPart.sourceLsx} · ` : ''}
              {hoveredPart.sourceItemNo ? `Mục ${hoveredPart.sourceItemNo} · ` : ''}
              {hoveredPart.partLabel}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300 tabular-nums">
              KT: {formatCleanNumber(hoveredPart.placedWidth)} × {formatCleanNumber(hoveredPart.placedHeight)} mm · Góc{' '}
              {hoveredPart.rotationDeg}° · Nhãn PDF: {hoveredPart.pdfLabel}
              {hoveredPart.markText ? ` · Khắc DXF: ${hoveredPart.markText}` : ''}
            </div>
          </div>
        )}

        {/* Thanh trạng thái đáy */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300">
          <span className="text-emerald-400">SHEET: khung tôn</span>
          <span className="text-slate-600">·</span>
          <span className="text-white">CUT: phôi + lỗ</span>
          <span className="text-slate-600">·</span>
          <span className="text-orange-300">Số cam: nhãn in PDF</span>
          <span className="text-slate-600">·</span>
          <span className={config.laserMarkEnabled ? 'text-yellow-300' : 'text-slate-500'}>
            MARK DXF: {config.laserMarkEnabled ? 'Đang BẬT' : 'Đang TẮT'}
          </span>
          <span className="text-slate-600">|</span>
          <span>
            Tổng {lsx.trim() ? `LSX ${lsx.trim()}` : 'tất cả'}:{' '}
            <strong className="text-white">
              {totalUsedSheets} tấm · {nesting.totalPartsPlaced} chi tiết · TB {avgUtilAll}%
            </strong>
          </span>
          {config.coEdge && (
            <>
              <span className="text-slate-600">|</span>
              <span className="font-semibold text-emerald-300">Co-Edge: khử trùng cạnh chung</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
