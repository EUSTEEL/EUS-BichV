import React, { useMemo, useRef, useState } from 'react';
import { createOvalHolePolyline, polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber, formatPdfStepDim } from '../holeDistribution';
import { paginatePdfEntries, selectVisibleStepIndices } from '../pdfExporter';
import type {
  AccessoryPunchDrawing,
  CircularPunchDrawing,
  ComputedFlangeResult,
  ContextMenuGroup,
  FlangeItemMeta,
  PdfExportOptions,
  PlacedHole2D,
  RectPunchDrawing,
} from '../types';
import { ContextMenuOverlay } from './ContextMenuOverlay';

export interface PunchPreviewEntry {
  id: string;
  lsx?: string;
  meta: FlangeItemMeta;
  result: ComputedFlangeResult;
}

interface Punch2DViewportProps {
  lsx: string;
  activeItemId: string;
  entries: PunchPreviewEntry[];
  pdfOptions: PdfExportOptions;
  onChangePdfOptions: (next: PdfExportOptions) => void;
  onSelectEntry?: (id: string) => void;
  contextMenuGroups?: ContextMenuGroup[];
}

const DimTick: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <line x1={x - 3} y1={y + 3} x2={x + 3} y2={y - 3} stroke="#64748b" strokeWidth={1.1} />
);

const SvgHole: React.FC<{
  hole: PlacedHole2D;
  mapX: (x: number) => number;
  mapY: (y: number) => number;
  scale: number;
}> = ({ hole, mapX, mapY, scale }) => {
  const px = mapX(hole.cx);
  const py = mapY(hole.cy);
  const stroke = hole.role === 'corner' ? '#0369a1' : '#0f172a';

  if (hole.spec.shape === 'round') {
    const r = Math.max(2.6, (hole.spec.diameter / 2) * scale);
    const cr = r + 2.4;
    return (
      <g>
        <circle cx={px} cy={py} r={r} fill="#ffffff" stroke={stroke} strokeWidth={1.4} />
        <line x1={px - cr} y1={py} x2={px + cr} y2={py} stroke="#94a3b8" strokeWidth={0.7} />
        <line x1={px} y1={py - cr} x2={px} y2={py + cr} stroke="#94a3b8" strokeWidth={0.7} />
      </g>
    );
  }

  const minW = Math.max(hole.spec.ovalWidth, 5.2 / scale);
  const minL = Math.max(hole.spec.ovalLength, minW);
  const poly = createOvalHolePolyline(hole.cx, hole.cy, minW, minL, hole.rotationRad, 'hole-body');
  const d = polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }));
  const cr = Math.max(3.5, (minW / 2) * scale + 2.2);
  return (
    <g>
      <path d={d} fill="#ffffff" stroke={stroke} strokeWidth={1.4} />
      <line x1={px - cr} y1={py} x2={px + cr} y2={py} stroke="#94a3b8" strokeWidth={0.7} />
      <line x1={px} y1={py - cr} x2={px} y2={py + cr} stroke="#94a3b8" strokeWidth={0.7} />
    </g>
  );
};

const RectDrawingSvg: React.FC<{
  drawing: RectPunchDrawing;
  roundSymmetricInteger: boolean;
  compact: boolean;
}> = ({ drawing, roundSymmetricInteger, compact }) => {
  const boxW = 720;
  const boxH = compact ? 310 : 520;
  const hasModuleSplit =
    Boolean(drawing.moduleCutXs && drawing.moduleCutXs.length > 0 && drawing.moduleLengths && drawing.moduleLengths.length > 1);
  const padTop = compact ? 68 : 86;
  const padLeft = compact ? 74 : 86;
  const padRight = compact ? 68 : 74;
  const padBottom = hasModuleSplit ? (compact ? 48 : 66) : compact ? 24 : 38;

  const availW = boxW - padLeft - padRight;
  const availH = boxH - padTop - padBottom;
  const scale = Math.min(availW / Math.max(1, drawing.outerW), availH / Math.max(1, drawing.outerH));

  const drawW = drawing.outerW * scale;
  const drawH = drawing.outerH * scale;
  const ox = padLeft + (availW - drawW) / 2;
  const oy = padTop + (availH - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + y * scale;

  const insetB = drawing.wingB * scale;
  const insetHole = drawing.holeEdgeOffset * scale;

  const stepDimY = oy - (compact ? 22 : 26);
  const totalTopY =
    drawing.holesEnabled && drawing.topSteps.length > 0
      ? oy - (compact ? 48 : 58)
      : oy - (compact ? 26 : 34);
  const totalRightX = ox + drawW + (compact ? 26 : 34);
  const leftDimX = ox - (compact ? 24 : 28);
  const innerHorizY = oy + drawH - insetB - Math.max(18, drawH * 0.16);
  const innerVertX = ox + insetB + Math.max(24, drawW * 0.14);

  const visibleTop = selectVisibleStepIndices(drawing.topSteps.length, 3);
  const visibleLeft = selectVisibleStepIndices(drawing.leftSteps.length, compact ? 2 : 3);
  const mainFont = compact ? 13.5 : 15;
  const stepFont = compact ? 11.5 : 12.5;

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none">
      {/* 1. Phủ bì */}
      <rect x={ox} y={oy} width={drawW} height={drawH} fill="#f8fafc" stroke="#0f172a" strokeWidth={2} />
      {/* 2. Lọt lòng */}
      <rect
        x={ox + insetB}
        y={oy + insetB}
        width={drawing.innerW * scale}
        height={drawing.innerH * scale}
        fill="#ffffff"
        stroke="#1e293b"
        strokeWidth={1.4}
      />

      {/* 2b. Đường chia module chiều L (nét đứt màu cam + kích thước từng đoạn phía dưới) */}
      {hasModuleSplit && drawing.moduleCutXs && drawing.moduleLengths && (
        <g>
          {drawing.moduleCutXs.map((cutX, ci) => {
            const px = mapX(cutX);
            return (
              <line
                key={`mcut-${ci}`}
                x1={px}
                y1={oy - 6}
                x2={px}
                y2={oy + drawH + 6}
                stroke="#d97706"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
            );
          })}
          {(() => {
            const dimY = oy + drawH + (compact ? 22 : 28);
            const segXs = [0, ...drawing.moduleCutXs, drawing.outerW];
            return drawing.moduleLengths.map((segLen, si) => {
              const x1 = mapX(segXs[si]);
              const x2 = mapX(segXs[si + 1]);
              return (
                <g key={`mseg-${si}`}>
                  <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={dimY + 5} stroke="#d97706" strokeWidth={0.85} />
                  <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={dimY + 5} stroke="#d97706" strokeWidth={0.85} />
                  <line x1={x1} y1={dimY} x2={x2} y2={dimY} stroke="#d97706" strokeWidth={1.1} />
                  <line x1={x1 - 3} y1={dimY + 3} x2={x1 + 3} y2={dimY - 3} stroke="#d97706" strokeWidth={1.1} />
                  <line x1={x2 - 3} y1={dimY + 3} x2={x2 + 3} y2={dimY - 3} stroke="#d97706" strokeWidth={1.1} />
                  <text
                    x={(x1 + x2) / 2}
                    y={dimY + (compact ? 14 : 16)}
                    textAnchor="middle"
                    fontSize={stepFont}
                    fontWeight={700}
                    fill="#b45309"
                  >
                    Đ{si + 1}: {formatCleanNumber(segLen)}
                  </text>
                </g>
              );
            });
          })()}
        </g>
      )}

      {/* 3. Đường tim lỗ & Lỗ thực (chỉ vẽ khi bật lỗ đột) */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <>
          <rect
            x={ox + insetHole}
            y={oy + insetHole}
            width={Math.max(0, drawW - 2 * insetHole)}
            height={Math.max(0, drawH - 2 * insetHole)}
            fill="none"
            stroke="#64748b"
            strokeWidth={0.9}
            strokeDasharray="10 4 2 4"
          />
          {drawing.holes.map((h, i) => (
            <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* 4. Dim tổng phủ bì trên */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={totalTopY} x2={ox + drawW} y2={totalTopY} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={ox} y={totalTopY} />
        <DimTick x={ox + drawW} y={totalTopY} />
        <text x={ox + drawW / 2} y={totalTopY - 6} textAnchor="middle" fontSize={mainFont} fontWeight={700} fill="#0f172a">
          {formatCleanNumber(drawing.outerW)}
        </text>
      </g>

      {/* 5. Dim tổng phủ bì phải */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={totalRightX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={totalRightX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={totalRightX} y1={oy} x2={totalRightX} y2={oy + drawH} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={totalRightX} y={oy} />
        <DimTick x={totalRightX} y={oy + drawH} />
        <text x={totalRightX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={mainFont} fontWeight={700} fill="#0f172a">
          {formatCleanNumber(drawing.outerH)}
        </text>
      </g>

      {/* 6. Dim lọt lòng ngang */}
      <g>
        <line x1={ox + insetB} y1={innerHorizY} x2={ox + drawW - insetB} y2={innerHorizY} stroke="#475569" strokeWidth={1} strokeDasharray="4 3" />
        <DimTick x={ox + insetB} y={innerHorizY} />
        <DimTick x={ox + drawW - insetB} y={innerHorizY} />
        <text x={ox + drawW / 2} y={innerHorizY - 6} textAnchor="middle" fontSize={mainFont - 1} fontWeight={700} fill="#0369a1">
          {formatCleanNumber(drawing.innerW)}
        </text>
      </g>

      {/* 7. Dim lọt lòng dọc */}
      <g>
        <line x1={innerVertX} y1={oy + insetB} x2={innerVertX} y2={oy + drawH - insetB} stroke="#475569" strokeWidth={1} strokeDasharray="4 3" />
        <DimTick x={innerVertX} y={oy + insetB} />
        <DimTick x={innerVertX} y={oy + drawH - insetB} />
        <text x={innerVertX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={mainFont - 1} fontWeight={700} fill="#0369a1">
          {formatCleanNumber(drawing.innerH)}
        </text>
      </g>

      {/* 8. Dim tim lỗ góc & bước lỗ (chỉ hiện khi bật lỗ đột) */}
      {drawing.holesEnabled && (
        <>
          {drawing.leftHoleYs.length > 0 && (
            <g>
              <line x1={ox - 3} y1={oy} x2={leftDimX - 4} y2={oy} stroke="#64748b" strokeWidth={0.8} />
              <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={mapY(drawing.leftHoleYs[0])} x2={leftDimX - 4} y2={mapY(drawing.leftHoleYs[0])} stroke="#64748b" strokeWidth={0.8} />
              <line x1={leftDimX} y1={oy} x2={leftDimX} y2={mapY(drawing.leftHoleYs[0])} stroke="#64748b" strokeWidth={1} />
              <DimTick x={leftDimX} y={oy} />
              <DimTick x={leftDimX} y={mapY(drawing.leftHoleYs[0])} />
              <text x={leftDimX - 7} y={(oy + mapY(drawing.leftHoleYs[0])) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#0369a1">
                {formatCleanNumber(drawing.leftHoleYs[0])}
              </text>

              {(() => {
                const lastY = drawing.leftHoleYs[drawing.leftHoleYs.length - 1];
                const pyLast = mapY(lastY);
                return (
                  <>
                    <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={pyLast} x2={leftDimX - 4} y2={pyLast} stroke="#64748b" strokeWidth={0.8} />
                    <line x1={ox - 3} y1={oy + drawH} x2={leftDimX - 4} y2={oy + drawH} stroke="#64748b" strokeWidth={0.8} />
                    <line x1={leftDimX} y1={pyLast} x2={leftDimX} y2={oy + drawH} stroke="#64748b" strokeWidth={1} />
                    <DimTick x={leftDimX} y={pyLast} />
                    <DimTick x={leftDimX} y={oy + drawH} />
                    <text x={leftDimX - 7} y={(pyLast + oy + drawH) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#0369a1">
                      {formatCleanNumber(drawing.outerH - lastY)}
                    </text>
                  </>
                );
              })()}
            </g>
          )}

          {visibleTop.map((idx) => {
            const x1 = mapX(drawing.topHoleXs[idx]);
            const x2 = mapX(drawing.topHoleXs[idx + 1]);
            if (x2 - x1 < 12) return null;
            const label = formatPdfStepDim(drawing.topSteps[idx], roundSymmetricInteger);
            return (
              <g key={`ts-${idx}`}>
                <line x1={x1} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x1} y2={stepDimY - 4} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x2} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x2} y2={stepDimY - 4} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x1} y1={stepDimY} x2={x2} y2={stepDimY} stroke="#64748b" strokeWidth={1} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <text x={(x1 + x2) / 2} y={stepDimY - 5} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#0f172a">
                  {label}
                </text>
              </g>
            );
          })}

          {visibleLeft.map((idx) => {
            const y1 = mapY(drawing.leftHoleYs[idx]);
            const y2 = mapY(drawing.leftHoleYs[idx + 1]);
            if (y2 - y1 < 11) return null;
            const label = formatPdfStepDim(drawing.leftSteps[idx], roundSymmetricInteger);
            return (
              <g key={`ls-${idx}`}>
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#64748b" strokeWidth={1} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <text x={leftDimX - 7} y={(y1 + y2) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#0f172a">
                  {label}
                </text>
              </g>
            );
          })}
        </>
      )}

      {drawing.rivetSummary && (
        <text x={ox} y={boxH - 6} fontSize={compact ? 11 : 12} fill="#475569">
          {drawing.rivetSummary}
        </text>
      )}
    </svg>
  );
};

const CircularDrawingSvg: React.FC<{ drawing: CircularPunchDrawing; compact: boolean }> = ({
  drawing,
  compact,
}) => {
  const boxW = 720;
  const boxH = compact ? 310 : 520;
  const padTop = compact ? 44 : 58;
  const padBottom = compact ? 42 : 56;
  const padSide = 70;
  const avail = Math.min(boxW - 2 * padSide, boxH - padTop - padBottom);
  const scale = avail / Math.max(1, drawing.dOut);

  const cx = boxW / 2;
  const cy = padTop + (boxH - padTop - padBottom) / 2;
  const mapX = (x: number) => cx + x * scale;
  const mapY = (y: number) => cy - y * scale;

  const rOut = (drawing.dOut / 2) * scale;
  const rIn = (drawing.dIn / 2) * scale;
  const rBcd = (drawing.bcd / 2) * scale;
  const dimFont = compact ? 12.5 : 14;

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none">
      <line x1={cx - rOut - 18} y1={cy} x2={cx + rOut + 18} y2={cy} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="10 4 2 4" />
      <line x1={cx} y1={cy - rOut - 18} x2={cx} y2={cy + rOut + 18} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="10 4 2 4" />

      {drawing.assembledContours.map((poly, idx) => (
        <path
          key={idx}
          d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
          fill={drawing.segments === 1 ? (idx === 0 ? '#f1f5f9' : '#ffffff') : idx % 2 === 0 ? '#f1f5f9' : '#e2e8f0'}
          fillOpacity={drawing.segments === 1 ? 1 : 0.78}
          stroke="#0f172a"
          strokeWidth={1.8}
        />
      ))}

      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <>
          <circle cx={cx} cy={cy} r={rBcd} fill="none" stroke="#0284c7" strokeWidth={1.1} strokeDasharray="9 4 2 4" />
          {drawing.holes.map((h, i) => (
            <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* Dim D_out */}
      <g>
        <line x1={cx - rOut} y1={cy} x2={cx - rOut} y2={cy - rOut - 24} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx + rOut} y1={cy} x2={cx + rOut} y2={cy - rOut - 24} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx - rOut} y1={cy - rOut - 18} x2={cx + rOut} y2={cy - rOut - 18} stroke="#475569" strokeWidth={1.1} />
        <DimTick x={cx - rOut} y={cy - rOut - 18} />
        <DimTick x={cx + rOut} y={cy - rOut - 18} />
        <text x={cx} y={cy - rOut - 24} textAnchor="middle" fontSize={dimFont} fontWeight={700} fill="#0f172a">
          Ø{formatCleanNumber(drawing.dOut)}
        </text>
      </g>

      {/* Dim D_in */}
      <g>
        <line x1={cx - rIn} y1={cy + 20} x2={cx + rIn} y2={cy + 20} stroke="#0369a1" strokeWidth={1.1} strokeDasharray="4 3" />
        <DimTick x={cx - rIn} y={cy + 20} />
        <DimTick x={cx + rIn} y={cy + 20} />
        <text x={cx} y={cy + 14} textAnchor="middle" fontSize={dimFont - 0.5} fontWeight={700} fill="#0369a1">
          Ø{formatCleanNumber(drawing.dIn)}
        </text>
      </g>

      {/* Dim Đường kính vòng lỗ (chỉ hiện khi bật lỗ đột) */}
      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <g>
          <line x1={cx - rBcd} y1={cy} x2={cx - rBcd} y2={cy + rOut + 22} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
          <line x1={cx + rBcd} y1={cy} x2={cx + rBcd} y2={cy + rOut + 22} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
          <line x1={cx - rBcd} y1={cy + rOut + 16} x2={cx + rBcd} y2={cy + rOut + 16} stroke="#0284c7" strokeWidth={1.1} />
          <DimTick x={cx - rBcd} y={cy + rOut + 16} />
          <DimTick x={cx + rBcd} y={cy + rOut + 16} />
          <text x={cx} y={cy + rOut + 32} textAnchor="middle" fontSize={dimFont - 0.5} fontWeight={700} fill="#0284c7">
            ĐK vòng lỗ Ø{formatCleanNumber(drawing.bcd)} · {drawing.holeCount} lỗ × {formatCleanNumber(drawing.holeStepDeg, 1)}°
          </text>
        </g>
      )}
    </svg>
  );
};

const AccessoryDrawingSvg: React.FC<{ drawing: AccessoryPunchDrawing; compact: boolean }> = ({
  drawing,
  compact,
}) => {
  const boxW = 720;
  const boxH = compact ? 310 : 520;
  const padTop = compact ? 42 : 56;
  const padBottom = compact ? 26 : 36;
  const padSide = 140;

  const scale = Math.min(
    (boxW - 2 * padSide) / Math.max(1, drawing.width),
    (boxH - padTop - padBottom) / Math.max(1, drawing.totalLength),
  );
  const drawW = drawing.width * scale;
  const drawH = drawing.totalLength * scale;
  const ox = (boxW - drawW) / 2;
  const oy = padTop + (boxH - padTop - padBottom - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + drawH - y * scale;
  const dimFont = compact ? 12.5 : 14;
  const leftDimX = ox - (compact ? 26 : 34);
  const rightDimX = ox + drawW + (compact ? 44 : 56);
  const kcDimX = ox + drawW + (compact ? 18 : 22);

  let accY = 0;

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none">
      {/* Biên phôi */}
      <path
        d={polylineToSvgPath(drawing.contour, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
        fill="#f8fafc"
        stroke="#0f172a"
        strokeWidth={2}
      />

      {/* Đường chấn cam nét đứt */}
      {drawing.bendYs.map((by, bi) => (
        <line
          key={bi}
          x1={mapX(0)}
          y1={mapY(by)}
          x2={mapX(drawing.width)}
          y2={mapY(by)}
          stroke="#d97706"
          strokeWidth={1.4}
          strokeDasharray="7 4"
        />
      ))}

      {/* Lỗ đột */}
      {drawing.holesEnabled &&
        drawing.holes.map((h, hi) => (
          <path
            key={hi}
            d={polylineToSvgPath(h, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
            fill="#ffffff"
            stroke="#0f172a"
            strokeWidth={1.6}
          />
        ))}

      {/* Dim rộng W ở trên */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={oy - 26} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={oy - 26} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={oy - 20} x2={ox + drawW} y2={oy - 20} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={ox} y={oy - 20} />
        <DimTick x={ox + drawW} y={oy - 20} />
        <text x={ox + drawW / 2} y={oy - 26} textAnchor="middle" fontSize={dimFont} fontWeight={700} fill="#0f172a">
          W = {formatCleanNumber(drawing.width)}
        </text>
      </g>

      {/* Dim tổng chiều dài bên phải */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={rightDimX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={rightDimX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={rightDimX} y1={oy} x2={rightDimX} y2={oy + drawH} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={rightDimX} y={oy} />
        <DimTick x={rightDimX} y={oy + drawH} />
        <text x={rightDimX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={dimFont} fontWeight={700} fill="#0f172a">
          {formatCleanNumber(drawing.totalLength)}
        </text>
      </g>

      {/* Dim kc_dinh */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <g>
          <line x1={ox + drawW + 3} y1={mapY(drawing.holeCenterY)} x2={kcDimX + 5} y2={mapY(drawing.holeCenterY)} stroke="#0284c7" strokeWidth={0.85} />
          <line x1={kcDimX} y1={oy} x2={kcDimX} y2={mapY(drawing.holeCenterY)} stroke="#0284c7" strokeWidth={1} />
          <DimTick x={kcDimX} y={oy} />
          <DimTick x={kcDimX} y={mapY(drawing.holeCenterY)} />
          <text x={kcDimX + 6} y={(oy + mapY(drawing.holeCenterY)) / 2 + 4} textAnchor="start" fontSize={dimFont - 1.5} fontWeight={700} fill="#0369a1">
            {formatCleanNumber(drawing.kcDinh)}
          </text>
        </g>
      )}

      {/* Dim từng đoạn L1 / L2 / L3 bên trái */}
      {drawing.segments.map((seg, idx) => {
        const yBot = mapY(accY);
        const yTop = mapY(accY + seg.length);
        accY += seg.length;
        return (
          <g key={idx}>
            <line x1={ox - 3} y1={yBot} x2={leftDimX - 4} y2={yBot} stroke="#64748b" strokeWidth={0.85} />
            <line x1={ox - 3} y1={yTop} x2={leftDimX - 4} y2={yTop} stroke="#64748b" strokeWidth={0.85} />
            <line x1={leftDimX} y1={yTop} x2={leftDimX} y2={yBot} stroke="#64748b" strokeWidth={1} />
            <DimTick x={leftDimX} y={yTop} />
            <DimTick x={leftDimX} y={yBot} />
            <text x={leftDimX - 8} y={(yTop + yBot) / 2 + 4} textAnchor="end" fontSize={dimFont - 1} fontWeight={700} fill="#0f172a">
              {seg.label} = {formatCleanNumber(seg.length)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const PreviewSlotCard: React.FC<{
  lsx: string;
  entry: PunchPreviewEntry;
  isActive: boolean;
  compact: boolean;
  roundSymmetricInteger: boolean;
  onClick?: () => void;
}> = ({ lsx, entry, isActive, compact, roundSymmetricInteger, onClick }) => {
  const effectiveLsx = (entry.lsx ?? entry.meta.lsx ?? lsx).trim();
  const infoLines = entry.result.infoLines(effectiveLsx, entry.meta);

  return (
    <div
      onClick={onClick}
      className={`grid flex-1 grid-cols-[30%_70%] overflow-hidden transition-colors ${
        onClick ? 'cursor-pointer' : ''
      } ${isActive && compact ? 'bg-sky-50/20 ring-1 ring-inset ring-sky-400/60' : ''}`}
    >
      {/* Khối thông tin bên trái */}
      <div className="flex flex-col border-r border-slate-200 bg-slate-50/40">
        <div
          className={`border-b border-slate-200 bg-slate-100 font-bold tracking-wide text-sky-800 ${
            compact ? 'px-3 py-1 text-[10px]' : 'px-4 py-2 text-[11px]'
          }`}
        >
          EUSTEEL HẢI PHÒNG — BẢN VẼ ĐỘT
        </div>
        <div className={`flex-1 ${compact ? 'space-y-0.5 px-3 py-1.5' : 'space-y-1.5 px-4 py-3'}`}>
          {infoLines.map((line, i) => {
            const tier = line.tier ?? (line.bold ? 'primary' : 'normal');
            const rowCls =
              tier === 'hero'
                ? compact
                  ? 'text-[15px] font-black text-sky-900 leading-tight'
                  : 'text-xl font-black text-sky-900 leading-tight'
                : tier === 'primary'
                  ? compact
                    ? 'text-[11.5px] font-bold text-slate-900 leading-snug'
                    : 'text-sm font-bold text-slate-900 leading-snug'
                  : compact
                    ? 'text-[10.5px] text-slate-700 leading-snug'
                    : 'text-xs text-slate-700 leading-snug';
            return (
              <div key={i} className={`flex items-baseline gap-1.5 ${rowCls}`}>
                <span
                  className={`shrink-0 font-bold ${
                    tier === 'hero' ? 'text-sky-700' : 'text-slate-600'
                  }`}
                >
                  {line.label}
                </span>
                <span className="break-words">{line.value}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bản vẽ kỹ thuật bên phải */}
      <div className={`flex items-center justify-center ${compact ? 'p-1' : 'p-2'}`}>
        {entry.result.punchDrawing.kind === 'rect' ? (
          <RectDrawingSvg
            drawing={entry.result.punchDrawing}
            roundSymmetricInteger={roundSymmetricInteger}
            compact={compact}
          />
        ) : entry.result.punchDrawing.kind === 'circular' ? (
          <CircularDrawingSvg drawing={entry.result.punchDrawing} compact={compact} />
        ) : (
          <AccessoryDrawingSvg drawing={entry.result.punchDrawing} compact={compact} />
        )}
      </div>
    </div>
  );
};

export const Punch2DViewport: React.FC<Punch2DViewportProps> = ({
  lsx,
  activeItemId,
  entries,
  pdfOptions,
  onChangePdfOptions,
  onSelectEntry,
  contextMenuGroups = [],
}) => {
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const perPage = pdfOptions.itemsPerPage;
  const pages = useMemo(
    () => paginatePdfEntries(entries, perPage, lsx),
    [entries, perPage, lsx],
  );
  const pageIndex = Math.max(
    0,
    pages.findIndex((pg) => pg.some((e) => e.id === activeItemId)),
  );
  const totalPages = Math.max(1, pages.length);
  const curPage = pages[pageIndex] ?? pages[0] ?? [];
  const topEntry = curPage[0] ?? entries[0];
  const bottomEntry = perPage === 2 ? curPage[1] ?? null : null;
  const pageLsx = topEntry ? (topEntry.lsx ?? topEntry.meta.lsx ?? lsx).trim() : lsx.trim();
  const lsxFooter = pageLsx.length > 0 ? ` · LSX ${pageLsx}` : '';

  return (
    <div className="flex h-full w-full flex-col bg-slate-200/80">
      {/* Thanh điều khiển PDF */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={pdfOptions.roundSymmetricInteger}
              onChange={(e) =>
                onChangePdfOptions({
                  ...pdfOptions,
                  roundSymmetricInteger: e.target.checked,
                })
              }
              className="accent-sky-700"
            />
            <span>Làm tròn bước lỗ đối xứng (72 – 72)</span>
          </label>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Bố cục trang A4:</span>
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 1 })}
                className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  pdfOptions.itemsPerPage === 1
                    ? 'bg-sky-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1 mục / trang A4
              </button>
              <button
                type="button"
                onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 2 })}
                className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  pdfOptions.itemsPerPage === 2
                    ? 'bg-sky-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                2 mục / trang A4
              </button>
            </div>
          </div>
        </div>

        <span className="text-[11px] font-medium text-slate-500">
          Trang {pageIndex + 1} / {totalPages} · A4 ngang (tự ngắt trang khi đổi LSX)
        </span>
      </div>

      {/* Tờ giấy A4 ngang + Chuột phải / Đúp chuột trái mở Menu nhanh */}
      <div
        ref={containerRef}
        className="relative flex flex-1 items-center justify-center overflow-auto p-4"
        onContextMenu={(e) => {
          e.preventDefault();
          if (contextMenuGroups.length > 0) {
            setMenuPos({ x: e.clientX, y: e.clientY });
          }
        }}
        onDoubleClick={(e) => {
          if (contextMenuGroups.length > 0) {
            setMenuPos({ x: e.clientX, y: e.clientY });
          }
        }}
      >
        <div className="flex aspect-[297/210] w-full max-w-[1040px] flex-col overflow-hidden rounded-sm border border-slate-300 bg-white shadow-lg">
          {perPage === 1 ? (
            topEntry && (
              <PreviewSlotCard
                lsx={lsx}
                entry={topEntry}
                isActive={true}
                compact={false}
                roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
              />
            )
          ) : (
            <div className="flex flex-1 flex-col">
              {/* Nửa trên trang A4 */}
              <div className="flex h-1/2 min-h-0 flex-col">
                {topEntry && (
                  <PreviewSlotCard
                    lsx={lsx}
                    entry={topEntry}
                    isActive={topEntry.id === activeItemId}
                    compact={true}
                    roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                    onClick={() => onSelectEntry?.(topEntry.id)}
                  />
                )}
              </div>

              {/* Đường cắt nét đứt mảnh chia 2 mục trên cùng trang A4 */}
              <div className="relative flex h-0 items-center justify-center border-t border-dashed border-slate-400">
                <span className="rounded bg-white px-2 text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  Đường cắt chia 2 mục / trang A4
                </span>
              </div>

              {/* Nửa dưới trang A4 */}
              <div className="flex h-1/2 min-h-0 flex-col">
                {bottomEntry ? (
                  <PreviewSlotCard
                    lsx={lsx}
                    entry={bottomEntry}
                    isActive={bottomEntry.id === activeItemId}
                    compact={true}
                    roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                    onClick={() => onSelectEntry?.(bottomEntry.id)}
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center bg-slate-50/50 p-4">
                    <div className="rounded-lg border border-dashed border-slate-300 px-6 py-4 text-center text-xs text-slate-400">
                      Trang A4 này chỉ chứa mục thuộc cùng số LSX — mục tiếp theo có số LSX khác đã
                      tự ngắt sang trang mới.
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-1 text-[10px] text-slate-500">
            <span>
              EUS-BichV · EUSTEEL Hải Phòng{lsxFooter}
            </span>
            <span>
              Trang {pageIndex + 1} / {totalPages} · {perPage} mục / trang A4
            </span>
          </div>
        </div>

        <ContextMenuOverlay
          containerRef={containerRef}
          pos={menuPos}
          groups={contextMenuGroups}
          title="Thao tác nhanh trên Bản vẽ PDF"
          onClose={() => setMenuPos(null)}
        />
      </div>
    </div>
  );
};
