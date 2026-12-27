import React, { useMemo } from 'react';
import { EUS_LOGO_BW_DATA_URL } from '../../assets/eusLogoData';
import { buildNestingSheetCncFilename } from '../fileNaming';
import { createOvalHolePolyline, polylineToSvgPath } from '../geometry2d';
import { formatDimValue } from '../globalSettings';
import { formatCleanNumber, formatPdfStepDim } from '../holeDistribution';
import { resolveNestingRotationMode } from '../nestingEngine';
import { paginatePdfEntries, selectVisibleStepIndices } from '../pdfExporter';
import {
  buildModuleDimSpans,
  buildRectHoleDimPlan,
  type AxisHoleDimSegment,
} from '../rectFlangeBase';
import type {
  AccessoryPunchDrawing,
  CircularPunchDrawing,
  ComputedFlangeResult,
  FlangeItemMeta,
  NestedSheet,
  NestingResult,
  PdfExportOptions,
  PlacedHole2D,
  RectPunchDrawing,
  StandaloneBarPunchDrawing,
} from '../types';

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
}

const DimTick: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <line
    x1={x - 3}
    y1={y + 3}
    x2={x + 3}
    y2={y - 3}
    stroke="#000000"
    strokeWidth={1}
    vectorEffect="non-scaling-stroke"
  />
);

const SvgHole: React.FC<{
  hole: PlacedHole2D;
  mapX: (x: number) => number;
  mapY: (y: number) => number;
  scale: number;
}> = ({ hole, mapX, mapY, scale }) => {
  const px = mapX(hole.cx);
  const py = mapY(hole.cy);

  if (hole.spec.shape === 'round') {
    const r = Math.max(0.2, (hole.spec.diameter / 2) * scale);
    const cr = r + Math.max(1.5, r * 0.45);
    return (
      <g>
        <circle
          cx={px}
          cy={py}
          r={r}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={1.1}
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={px - cr}
          y1={py}
          x2={px + cr}
          y2={py}
          stroke="#000000"
          strokeWidth={0.65}
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={px}
          y1={py - cr}
          x2={px}
          y2={py + cr}
          stroke="#000000"
          strokeWidth={0.65}
          vectorEffect="non-scaling-stroke"
        />
      </g>
    );
  }

  const poly = createOvalHolePolyline(
    hole.cx,
    hole.cy,
    hole.spec.ovalWidth,
    hole.spec.ovalLength,
    hole.rotationRad,
    'hole-body',
  );
  const d = polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }));
  const rx = (hole.spec.ovalWidth / 2) * scale;
  const cr = rx + Math.max(1.5, rx * 0.45);
  return (
    <g>
      <path
        d={d}
        fill="#ffffff"
        stroke="#000000"
        strokeWidth={1.1}
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={px - cr}
        y1={py}
        x2={px + cr}
        y2={py}
        stroke="#000000"
        strokeWidth={0.65}
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={px}
        y1={py - cr}
        x2={px}
        y2={py + cr}
        stroke="#000000"
        strokeWidth={0.65}
        vectorEffect="non-scaling-stroke"
      />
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
  const hasModuleSplit = Boolean(
    drawing.moduleCutXs &&
      drawing.moduleCutXs.length > 0 &&
      drawing.moduleLengths &&
      drawing.moduleLengths.length > 1,
  );
  const hasModuleSplitW = Boolean(
    drawing.moduleCutYs &&
      drawing.moduleCutYs.length > 0 &&
      drawing.moduleLengthsW &&
      drawing.moduleLengthsW.length > 1,
  );
  const dimPlan = buildRectHoleDimPlan(drawing);
  const outerAxis = dimPlan.outerAxis;
  const hasBottomHoleDim = Boolean(
    drawing.holesEnabled && dimPlan.hasAsymmetricTopBottom && dimPlan.bottom?.hasDims,
  );
  const hasRightHoleDim = Boolean(
    drawing.holesEnabled && dimPlan.hasAsymmetricLeftRight && dimPlan.right?.hasDims,
  );

  const padTop = compact ? 68 : 86;
  const padLeft = compact ? 74 : 86;
  const padRight =
    (hasModuleSplitW ? (compact ? 105 : 120) : compact ? 68 : 74) +
    (hasRightHoleDim ? (compact ? 38 : 48) : 0);
  const padBottom =
    (hasModuleSplit ? (compact ? 48 : 66) : compact ? 24 : 38) +
    (hasBottomHoleDim ? (compact ? 32 : 42) : 0);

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
  const botStepDimY = oy + drawH + (compact ? 22 : 26);
  const totalTopY =
    drawing.holesEnabled && dimPlan.top.hasDims
      ? oy - (compact ? 48 : 58)
      : oy - (compact ? 26 : 34);
  const rightHoleDimX = ox + drawW + (compact ? 22 : 26);
  const totalRightX =
    ox +
    drawW +
    (hasModuleSplitW ? (compact ? 62 : 76) : compact ? 26 : 34) +
    (hasRightHoleDim ? (compact ? 32 : 40) : 0);
  const leftDimX = ox - (compact ? 24 : 28);
  const innerHorizY = oy + drawH - insetB - Math.max(18, drawH * 0.16);
  const innerVertX = ox + insetB + Math.max(24, drawW * 0.14);

  const visibleTop = selectVisibleStepIndices(dimPlan.top.steps.length, 3);
  const visibleLeft = selectVisibleStepIndices(dimPlan.left.steps.length, compact ? 2 : 3);
  const visibleBottom = dimPlan.bottom
    ? selectVisibleStepIndices(dimPlan.bottom.steps.length, 3)
    : [];
  const visibleRight = dimPlan.right
    ? selectVisibleStepIndices(dimPlan.right.steps.length, compact ? 2 : 3)
    : [];
  const formatEdgeDimLabel = (seg: AxisHoleDimSegment): string => {
    const isCornerOffset =
      (seg.fromAnchor === 'outer-edge' || seg.toAnchor === 'outer-edge') &&
      Math.abs(seg.value - drawing.holeEdgeOffset) < 1e-3;
    return isCornerOffset
      ? formatCleanNumber(seg.value)
      : formatPdfStepDim(seg.value, roundSymmetricInteger);
  };
  const mainFont = compact ? 13.5 : 15;
  const stepFont = compact ? 11.5 : 12.5;

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none bg-white">
      {/* 1. Phủ bì (#000000 trên nền #FFFFFF) */}
      <rect
        x={ox}
        y={oy}
        width={drawW}
        height={drawH}
        fill="#ffffff"
        stroke="#000000"
        strokeWidth={1.7}
        vectorEffect="non-scaling-stroke"
      />
      {/* 2. Lọt lòng & 4 đường ghép thanh theo Cạnh phủ ('L' | 'W') */}
      <rect
        x={ox + insetB}
        y={oy + insetB}
        width={drawing.innerW * scale}
        height={drawing.innerH * scale}
        fill="#ffffff"
        stroke="#000000"
        strokeWidth={1.15}
        vectorEffect="non-scaling-stroke"
      />
      {outerAxis === 'L' ? (
        <g stroke="#000000" strokeWidth={1.15} vectorEffect="non-scaling-stroke">
          <line x1={ox} y1={oy + insetB} x2={ox + insetB} y2={oy + insetB} />
          <line x1={ox + drawW - insetB} y1={oy + insetB} x2={ox + drawW} y2={oy + insetB} />
          <line x1={ox} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH - insetB} />
          <line
            x1={ox + drawW - insetB}
            y1={oy + drawH - insetB}
            x2={ox + drawW}
            y2={oy + drawH - insetB}
          />
        </g>
      ) : (
        <g stroke="#000000" strokeWidth={1.15} vectorEffect="non-scaling-stroke">
          <line x1={ox + insetB} y1={oy} x2={ox + insetB} y2={oy + insetB} />
          <line x1={ox + drawW - insetB} y1={oy} x2={ox + drawW - insetB} y2={oy + insetB} />
          <line x1={ox + insetB} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH} />
          <line
            x1={ox + drawW - insetB}
            y1={oy + drawH - insetB}
            x2={ox + drawW - insetB}
            y2={oy + drawH}
          />
        </g>
      )}

      {/* 2b. Đường chia module chiều L */}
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
                stroke="#000000"
                strokeWidth={1.2}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {(() => {
            const dimY = oy + drawH + (compact ? 22 : 28);
            const spansL = buildModuleDimSpans({
              role: outerAxis === 'L' ? 'outer' : 'inner',
              outerSpan: drawing.outerW,
              wingB: drawing.wingB,
              cuts: drawing.moduleCutXs,
              lengths: drawing.moduleLengths,
            });
            return spansL.map((span) => {
              const x1 = mapX(span.from);
              const x2 = mapX(span.to);
              return (
                <g key={`mseg-${span.index}`}>
                  <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={dimY + 5} stroke="#000000" strokeWidth={0.85} />
                  <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={dimY + 5} stroke="#000000" strokeWidth={0.85} />
                  <line x1={x1} y1={dimY} x2={x2} y2={dimY} stroke="#000000" strokeWidth={1.0} />
                  <DimTick x={x1} y={dimY} />
                  <DimTick x={x2} y={dimY} />
                  <text
                    x={(x1 + x2) / 2}
                    y={dimY + (compact ? 14 : 16)}
                    textAnchor="middle"
                    fontSize={stepFont}
                    fontWeight={700}
                    fill="#000000"
                  >
                    Đ{span.index + 1}: {formatCleanNumber(span.length)}
                  </text>
                </g>
              );
            });
          })()}
        </g>
      )}

      {/* 2c. Đường chia module chiều W */}
      {hasModuleSplitW && drawing.moduleCutYs && drawing.moduleLengthsW && (
        <g>
          {drawing.moduleCutYs.map((cutY, ci) => {
            const py = mapY(cutY);
            return (
              <line
                key={`mcutw-${ci}`}
                x1={ox - 6}
                y1={py}
                x2={ox + drawW + 6}
                y2={py}
                stroke="#000000"
                strokeWidth={1.2}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {(() => {
            const dimX = ox + drawW + (compact ? 22 : 28);
            const spansW = buildModuleDimSpans({
              role: outerAxis === 'W' ? 'outer' : 'inner',
              outerSpan: drawing.outerH,
              wingB: drawing.wingB,
              cuts: drawing.moduleCutYs,
              lengths: drawing.moduleLengthsW,
            });
            return spansW.map((span) => {
              const y1 = mapY(span.from);
              const y2 = mapY(span.to);
              return (
                <g key={`msegw-${span.index}`}>
                  <line x1={ox + drawW + 3} y1={y1} x2={dimX + 5} y2={y1} stroke="#000000" strokeWidth={0.85} />
                  <line x1={ox + drawW + 3} y1={y2} x2={dimX + 5} y2={y2} stroke="#000000" strokeWidth={0.85} />
                  <line x1={dimX} y1={y1} x2={dimX} y2={y2} stroke="#000000" strokeWidth={1.0} />
                  <DimTick x={dimX} y={y1} />
                  <DimTick x={dimX} y={y2} />
                  <text
                    x={dimX + 7}
                    y={(y1 + y2) / 2 + 4}
                    textAnchor="start"
                    fontSize={stepFont}
                    fontWeight={700}
                    fill="#000000"
                  >
                    {formatCleanNumber(span.length)}
                  </text>
                </g>
              );
            });
          })()}
        </g>
      )}

      {/* 3. Đường tim lỗ & Lỗ thực 1:1 mm */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <>
          <rect
            x={ox + insetHole}
            y={oy + insetHole}
            width={Math.max(0, drawW - 2 * insetHole)}
            height={Math.max(0, drawH - 2 * insetHole)}
            fill="none"
            stroke="#000000"
            strokeWidth={0.75}
            strokeDasharray="10 4 2 4"
            vectorEffect="non-scaling-stroke"
          />
          {drawing.holes.map((h, i) => (
            <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* 4. Dim tổng phủ bì trên */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={totalTopY - 5} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={totalTopY - 5} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox} y1={totalTopY} x2={ox + drawW} y2={totalTopY} stroke="#000000" strokeWidth={1} />
        <DimTick x={ox} y={totalTopY} />
        <DimTick x={ox + drawW} y={totalTopY} />
        <text x={ox + drawW / 2} y={totalTopY - 6} textAnchor="middle" fontSize={mainFont} fontWeight={700} fill="#000000">
          {formatDimValue(drawing.outerW, roundSymmetricInteger)}
        </text>
      </g>

      {/* 5. Dim tổng phủ bì phải */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={totalRightX + 5} y2={oy} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={totalRightX + 5} y2={oy + drawH} stroke="#000000" strokeWidth={0.85} />
        <line x1={totalRightX} y1={oy} x2={totalRightX} y2={oy + drawH} stroke="#000000" strokeWidth={1} />
        <DimTick x={totalRightX} y={oy} />
        <DimTick x={totalRightX} y={oy + drawH} />
        <text x={totalRightX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={mainFont} fontWeight={700} fill="#000000">
          {formatDimValue(drawing.outerH, roundSymmetricInteger)}
        </text>
      </g>

      {/* 6. Dim lọt lòng ngang */}
      <g>
        <line x1={ox + insetB} y1={innerHorizY} x2={ox + drawW - insetB} y2={innerHorizY} stroke="#000000" strokeWidth={0.9} strokeDasharray="4 3" />
        <DimTick x={ox + insetB} y={innerHorizY} />
        <DimTick x={ox + drawW - insetB} y={innerHorizY} />
        <text x={ox + drawW / 2} y={innerHorizY - 6} textAnchor="middle" fontSize={mainFont - 1} fontWeight={700} fill="#000000">
          {formatDimValue(drawing.innerW, roundSymmetricInteger)}
        </text>
      </g>

      {/* 7. Dim lọt lòng dọc */}
      <g>
        <line x1={innerVertX} y1={oy + insetB} x2={innerVertX} y2={oy + drawH - insetB} stroke="#000000" strokeWidth={0.9} strokeDasharray="4 3" />
        <DimTick x={innerVertX} y={oy + insetB} />
        <DimTick x={innerVertX} y={oy + drawH - insetB} />
        <text x={innerVertX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={mainFont - 1} fontWeight={700} fill="#000000">
          {formatDimValue(drawing.innerH, roundSymmetricInteger)}
        </text>
      </g>

      {/* 8. Dim lỗ động theo Cạnh phủ / Cạnh lọt lòng */}
      {drawing.holesEnabled && (
        <>
          {/* 8a. Dãy DIM trục ngang L (trên đỉnh) */}
          {dimPlan.top.startEdge && (() => {
            const seg = dimPlan.top.startEdge;
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            const label = formatEdgeDimLabel(seg);
            const isOuter = dimPlan.top.role === 'outer';
            const tail = compact ? 7 : 9;
            return (
              <g>
                <line x1={x1} y1={oy - 3} x2={x1} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.8} />
                <line x1={x2} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x2} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.8} />
                <line x1={isOuter ? x1 - tail : x1} y1={stepDimY} x2={x2} y2={stepDimY} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <text
                  x={isOuter ? x1 - tail - 3 : (x1 + x2) / 2}
                  y={isOuter ? stepDimY + 4 : stepDimY - 5}
                  textAnchor={isOuter ? 'end' : 'middle'}
                  fontSize={stepFont}
                  fontWeight={700}
                  fill="#000000"
                >
                  {label}
                </text>
              </g>
            );
          })()}

          {dimPlan.top.endEdge && (() => {
            const seg = dimPlan.top.endEdge;
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            const label = formatEdgeDimLabel(seg);
            const isOuter = dimPlan.top.role === 'outer';
            const tail = compact ? 7 : 9;
            return (
              <g>
                <line x1={x1} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x1} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.8} />
                <line x1={x2} y1={oy - 3} x2={x2} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.8} />
                <line x1={x1} y1={stepDimY} x2={isOuter ? x2 + tail : x2} y2={stepDimY} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <text
                  x={isOuter ? x2 + tail + 3 : (x1 + x2) / 2}
                  y={isOuter ? stepDimY + 4 : stepDimY - 5}
                  textAnchor={isOuter ? 'start' : 'middle'}
                  fontSize={stepFont}
                  fontWeight={700}
                  fill="#000000"
                >
                  {label}
                </text>
              </g>
            );
          })()}

          {visibleTop.map((idx) => {
            const seg = dimPlan.top.steps[idx];
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            if (x2 - x1 < 12) return null;
            const label = formatPdfStepDim(seg.value, roundSymmetricInteger);
            return (
              <g key={`ts-${idx}`}>
                <line x1={x1} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x1} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                <line x1={x2} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x2} y2={stepDimY - 4} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                <line x1={x1} y1={stepDimY} x2={x2} y2={stepDimY} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <text x={(x1 + x2) / 2} y={stepDimY - 5} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#000000">
                  {label}
                </text>
              </g>
            );
          })}

          {/* 8b. Dãy DIM trục đứng W (bên trái) */}
          {dimPlan.left.startEdge && (() => {
            const seg = dimPlan.left.startEdge;
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            return (
              <g>
                <line x1={ox - 3} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#000000" strokeWidth={0.8} />
                <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#000000" strokeWidth={0.8} />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <text x={leftDimX - 7} y={(y1 + y2) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#000000">
                  {formatEdgeDimLabel(seg)}
                </text>
              </g>
            );
          })()}

          {dimPlan.left.endEdge && (() => {
            const seg = dimPlan.left.endEdge;
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            return (
              <g>
                <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#000000" strokeWidth={0.8} />
                <line x1={ox - 3} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#000000" strokeWidth={0.8} />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <text x={leftDimX - 7} y={(y1 + y2) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#000000">
                  {formatEdgeDimLabel(seg)}
                </text>
              </g>
            );
          })()}

          {visibleLeft.map((idx) => {
            const seg = dimPlan.left.steps[idx];
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            if (y2 - y1 < 11) return null;
            const label = formatPdfStepDim(seg.value, roundSymmetricInteger);
            return (
              <g key={`ls-${idx}`}>
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <text x={leftDimX - 7} y={(y1 + y2) / 2 + 4} textAnchor="end" fontSize={stepFont} fontWeight={700} fill="#000000">
                  {label}
                </text>
              </g>
            );
          })}
          {/* 8c. Dãy DIM cạnh Dưới (chỉ hiện khi Trên ≠ Dưới) */}
          {hasBottomHoleDim && dimPlan.bottom && (
            <>
              {dimPlan.bottom.startEdge && (() => {
                const seg = dimPlan.bottom.startEdge;
                const x1 = mapX(seg.from);
                const x2 = mapX(seg.to);
                const label = formatEdgeDimLabel(seg);
                const isOuter = dimPlan.bottom.role === 'outer';
                const tail = compact ? 7 : 9;
                const yHole = mapY(drawing.outerH - drawing.holeEdgeOffset);
                return (
                  <g>
                    <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.8} />
                    <line x1={x2} y1={yHole + 4} x2={x2} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.8} />
                    <line x1={isOuter ? x1 - tail : x1} y1={botStepDimY} x2={x2} y2={botStepDimY} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <text
                      x={isOuter ? x1 - tail - 3 : (x1 + x2) / 2}
                      y={isOuter ? botStepDimY + 4 : botStepDimY + (compact ? 12 : 14)}
                      textAnchor={isOuter ? 'end' : 'middle'}
                      fontSize={stepFont}
                      fontWeight={700}
                      fill="#000000"
                    >
                      {label}
                    </text>
                  </g>
                );
              })()}

              {dimPlan.bottom.endEdge && (() => {
                const seg = dimPlan.bottom.endEdge;
                const x1 = mapX(seg.from);
                const x2 = mapX(seg.to);
                const label = formatEdgeDimLabel(seg);
                const isOuter = dimPlan.bottom.role === 'outer';
                const tail = compact ? 7 : 9;
                const yHole = mapY(drawing.outerH - drawing.holeEdgeOffset);
                return (
                  <g>
                    <line x1={x1} y1={yHole + 4} x2={x1} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.8} />
                    <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.8} />
                    <line x1={x1} y1={botStepDimY} x2={isOuter ? x2 + tail : x2} y2={botStepDimY} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <text
                      x={isOuter ? x2 + tail + 3 : (x1 + x2) / 2}
                      y={isOuter ? botStepDimY + 4 : botStepDimY + (compact ? 12 : 14)}
                      textAnchor={isOuter ? 'start' : 'middle'}
                      fontSize={stepFont}
                      fontWeight={700}
                      fill="#000000"
                    >
                      {label}
                    </text>
                  </g>
                );
              })()}

              {visibleBottom.map((idx) => {
                const seg = dimPlan.bottom!.steps[idx];
                const x1 = mapX(seg.from);
                const x2 = mapX(seg.to);
                if (x2 - x1 < 12) return null;
                const yHole = mapY(drawing.outerH - drawing.holeEdgeOffset);
                return (
                  <g key={`bs-${idx}`}>
                    <line x1={x1} y1={yHole + 4} x2={x1} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                    <line x1={x2} y1={yHole + 4} x2={x2} y2={botStepDimY + 4} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                    <line x1={x1} y1={botStepDimY} x2={x2} y2={botStepDimY} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <text x={(x1 + x2) / 2} y={botStepDimY + (compact ? 12 : 14)} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#000000">
                      {formatPdfStepDim(seg.value, roundSymmetricInteger)}
                    </text>
                  </g>
                );
              })}
            </>
          )}

          {/* 8d. Dãy DIM cạnh Phải (chỉ hiện khi Trái ≠ Phải) */}
          {hasRightHoleDim && dimPlan.right && (
            <>
              {dimPlan.right.startEdge && (() => {
                const seg = dimPlan.right.startEdge;
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g>
                    <line x1={ox + drawW + 3} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#000000" strokeWidth={0.8} />
                    <line x1={xHole + 3} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#000000" strokeWidth={0.8} />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <text x={rightHoleDimX + 7} y={(y1 + y2) / 2 + 4} textAnchor="start" fontSize={stepFont} fontWeight={700} fill="#000000">
                      {formatEdgeDimLabel(seg)}
                    </text>
                  </g>
                );
              })()}

              {dimPlan.right.endEdge && (() => {
                const seg = dimPlan.right.endEdge;
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g>
                    <line x1={xHole + 3} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#000000" strokeWidth={0.8} />
                    <line x1={ox + drawW + 3} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#000000" strokeWidth={0.8} />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <text x={rightHoleDimX + 7} y={(y1 + y2) / 2 + 4} textAnchor="start" fontSize={stepFont} fontWeight={700} fill="#000000">
                      {formatEdgeDimLabel(seg)}
                    </text>
                  </g>
                );
              })()}

              {visibleRight.map((idx) => {
                const seg = dimPlan.right!.steps[idx];
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                if (y2 - y1 < 11) return null;
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g key={`rs-${idx}`}>
                    <line x1={xHole + 4} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                    <line x1={xHole + 4} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#000000" strokeWidth={0.95} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <text x={rightHoleDimX + 7} y={(y1 + y2) / 2 + 4} textAnchor="start" fontSize={stepFont} fontWeight={700} fill="#000000">
                      {formatPdfStepDim(seg.value, roundSymmetricInteger)}
                    </text>
                  </g>
                );
              })}
            </>
          )}
        </>
      )}

      {drawing.rivetSummary && !hasModuleSplit && (
        <text x={ox} y={boxH - 6} fontSize={compact ? 11 : 12} fill="#000000">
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
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none bg-white">
      <line x1={cx - rOut - 18} y1={cy} x2={cx + rOut + 18} y2={cy} stroke="#000000" strokeWidth={0.75} strokeDasharray="10 4 2 4" />
      <line x1={cx} y1={cy - rOut - 18} x2={cx} y2={cy + rOut + 18} stroke="#000000" strokeWidth={0.75} strokeDasharray="10 4 2 4" />

      {drawing.assembledContours.map((poly, idx) => (
        <path
          key={idx}
          d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={1.65}
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <>
          <circle cx={cx} cy={cy} r={rBcd} fill="none" stroke="#000000" strokeWidth={0.85} strokeDasharray="9 4 2 4" />
          {drawing.holes.map((h, i) => (
            <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* Dim D_out */}
      <g>
        <line x1={cx - rOut} y1={cy} x2={cx - rOut} y2={cy - rOut - 24} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
        <line x1={cx + rOut} y1={cy} x2={cx + rOut} y2={cy - rOut - 24} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
        <line x1={cx - rOut} y1={cy - rOut - 18} x2={cx + rOut} y2={cy - rOut - 18} stroke="#000000" strokeWidth={1} />
        <DimTick x={cx - rOut} y={cy - rOut - 18} />
        <DimTick x={cx + rOut} y={cy - rOut - 18} />
        <text x={cx} y={cy - rOut - 24} textAnchor="middle" fontSize={dimFont} fontWeight={700} fill="#000000">
          Ø{formatCleanNumber(drawing.dOut)}
        </text>
      </g>

      {/* Dim D_in */}
      <g>
        <line x1={cx - rIn} y1={cy + 20} x2={cx + rIn} y2={cy + 20} stroke="#000000" strokeWidth={0.95} strokeDasharray="4 3" />
        <DimTick x={cx - rIn} y={cy + 20} />
        <DimTick x={cx + rIn} y={cy + 20} />
        <text x={cx} y={cy + 14} textAnchor="middle" fontSize={dimFont - 0.5} fontWeight={700} fill="#000000">
          Ø{formatCleanNumber(drawing.dIn)}
        </text>
      </g>

      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <g>
          <line x1={cx - rBcd} y1={cy} x2={cx - rBcd} y2={cy + rOut + 22} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
          <line x1={cx + rBcd} y1={cy} x2={cx + rBcd} y2={cy + rOut + 22} stroke="#000000" strokeWidth={0.75} strokeDasharray="3 2" />
          <line x1={cx - rBcd} y1={cy + rOut + 16} x2={cx + rBcd} y2={cy + rOut + 16} stroke="#000000" strokeWidth={1} />
          <DimTick x={cx - rBcd} y={cy + rOut + 16} />
          <DimTick x={cx + rBcd} y={cy + rOut + 16} />
          <text x={cx} y={cy + rOut + 32} textAnchor="middle" fontSize={dimFont - 0.5} fontWeight={700} fill="#000000">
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
  const rivets = drawing.tailRivetHoles ?? [];
  const hasTailRivets = rivets.length > 0;
  const boxW = 720;
  const boxH = compact ? 310 : 520;
  const padTop = compact ? 42 : 56;
  const padBottom = hasTailRivets ? (compact ? 40 : 52) : compact ? 26 : 36;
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
  const rivetXs = hasTailRivets ? Array.from(new Set(rivets.map((r) => r.cx))).sort((a, b) => a - b) : [];
  const rivetBounds = hasTailRivets ? [0, ...rivetXs, drawing.width] : [];
  const botDimY = oy + drawH + (compact ? 18 : 24);

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none bg-white">
      <path
        d={polylineToSvgPath(drawing.contour, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
        fill="#ffffff"
        stroke="#000000"
        strokeWidth={1.7}
        vectorEffect="non-scaling-stroke"
      />

      {drawing.bendYs.map((by, bi) => (
        <line
          key={bi}
          x1={mapX(0)}
          y1={mapY(by)}
          x2={mapX(drawing.width)}
          y2={mapY(by)}
          stroke="#000000"
          strokeWidth={1.1}
          strokeDasharray="7 4"
        />
      ))}

      {drawing.holesEnabled &&
        drawing.holes.map((h, hi) => (
          <path
            key={hi}
            d={polylineToSvgPath(h, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
            fill="#ffffff"
            stroke="#000000"
            strokeWidth={1.1}
            vectorEffect="non-scaling-stroke"
          />
        ))}

      {hasTailRivets &&
        rivets.map((rv, ri) => {
          const px = mapX(rv.cx);
          const py = mapY(rv.cy);
          const r = Math.max(0.5, (rv.diameter / 2) * scale);
          const cr = r + Math.max(1.5, r * 0.45);
          return (
            <g key={`rv-${ri}`}>
              <circle
                cx={px}
                cy={py}
                r={r}
                fill="#ffffff"
                stroke="#000000"
                strokeWidth={1.1}
                vectorEffect="non-scaling-stroke"
              />
              <line x1={px - cr} y1={py} x2={px + cr} y2={py} stroke="#000000" strokeWidth={0.65} vectorEffect="non-scaling-stroke" />
              <line x1={px} y1={py - cr} x2={px} y2={py + cr} stroke="#000000" strokeWidth={0.65} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}

      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={oy - 26} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={oy - 26} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox} y1={oy - 20} x2={ox + drawW} y2={oy - 20} stroke="#000000" strokeWidth={1} />
        <DimTick x={ox} y={oy - 20} />
        <DimTick x={ox + drawW} y={oy - 20} />
        <text x={ox + drawW / 2} y={oy - 26} textAnchor="middle" fontSize={dimFont} fontWeight={700} fill="#000000">
          W = {formatCleanNumber(drawing.width)}
        </text>
      </g>

      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={rightDimX + 5} y2={oy} stroke="#000000" strokeWidth={0.85} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={rightDimX + 5} y2={oy + drawH} stroke="#000000" strokeWidth={0.85} />
        <line x1={rightDimX} y1={oy} x2={rightDimX} y2={oy + drawH} stroke="#000000" strokeWidth={1} />
        <DimTick x={rightDimX} y={oy} />
        <DimTick x={rightDimX} y={oy + drawH} />
        <text x={rightDimX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={dimFont} fontWeight={700} fill="#000000">
          {formatCleanNumber(drawing.totalLength)}
        </text>
      </g>

      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <g>
          <line x1={ox + drawW + 3} y1={mapY(drawing.holeCenterY)} x2={kcDimX + 5} y2={mapY(drawing.holeCenterY)} stroke="#000000" strokeWidth={0.8} />
          <line x1={kcDimX} y1={oy} x2={kcDimX} y2={mapY(drawing.holeCenterY)} stroke="#000000" strokeWidth={0.95} />
          <DimTick x={kcDimX} y={oy} />
          <DimTick x={kcDimX} y={mapY(drawing.holeCenterY)} />
          <text x={kcDimX + 6} y={(oy + mapY(drawing.holeCenterY)) / 2 + 4} textAnchor="start" fontSize={dimFont - 1.5} fontWeight={700} fill="#000000">
            {formatCleanNumber(drawing.kcDinh)}
          </text>
        </g>
      )}

      {hasTailRivets && typeof drawing.tailRivetY === 'number' && (
        <g>
          <line x1={ox + drawW + 3} y1={mapY(drawing.tailRivetY)} x2={kcDimX + 5} y2={mapY(drawing.tailRivetY)} stroke="#000000" strokeWidth={0.8} />
          <line x1={kcDimX} y1={mapY(drawing.tailRivetY)} x2={kcDimX} y2={oy + drawH} stroke="#000000" strokeWidth={0.95} />
          <DimTick x={kcDimX} y={mapY(drawing.tailRivetY)} />
          <DimTick x={kcDimX} y={oy + drawH} />
          <text x={kcDimX + 6} y={(mapY(drawing.tailRivetY) + oy + drawH) / 2 + 4} textAnchor="start" fontSize={dimFont - 1.8} fontWeight={700} fill="#000000">
            {formatCleanNumber(drawing.tailRivetY)}
          </text>

          {rivetBounds.slice(0, -1).map((a, idx) => {
            const b = rivetBounds[idx + 1];
            if (b - a <= 0.2) return null;
            const x1 = mapX(a);
            const x2 = mapX(b);
            return (
              <g key={`rv-d-${idx}`}>
                <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
                <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
                <line x1={x1} y1={botDimY} x2={x2} y2={botDimY} stroke="#000000" strokeWidth={0.9} />
                <DimTick x={x1} y={botDimY} />
                <DimTick x={x2} y={botDimY} />
                <text x={(x1 + x2) / 2} y={botDimY + (compact ? 12 : 14)} textAnchor="middle" fontSize={dimFont - 2} fontWeight={700} fill="#000000">
                  {formatCleanNumber(b - a, 1)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {drawing.segments.map((seg, idx) => {
        const yBot = mapY(accY);
        const yTop = mapY(accY + seg.length);
        accY += seg.length;
        return (
          <g key={idx}>
            <line x1={ox - 3} y1={yBot} x2={leftDimX - 4} y2={yBot} stroke="#000000" strokeWidth={0.8} />
            <line x1={ox - 3} y1={yTop} x2={leftDimX - 4} y2={yTop} stroke="#000000" strokeWidth={0.8} />
            <line x1={leftDimX} y1={yTop} x2={leftDimX} y2={yBot} stroke="#000000" strokeWidth={0.95} />
            <DimTick x={leftDimX} y={yTop} />
            <DimTick x={leftDimX} y={yBot} />
            <text x={leftDimX - 8} y={(yTop + yBot) / 2 + 4} textAnchor="end" fontSize={dimFont - 1} fontWeight={700} fill="#000000">
              {seg.label} = {formatCleanNumber(seg.length)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const StandaloneBarDrawingSvg: React.FC<{
  drawing: StandaloneBarPunchDrawing;
  roundSymmetricInteger: boolean;
  compact: boolean;
}> = ({ drawing, roundSymmetricInteger, compact }) => {
  const boxW = 720;
  const boxH = compact ? 310 : 520;
  const padTop = compact ? 64 : 88;
  const padBottom = compact ? 74 : 96;
  const padLeft = 72;
  const padRight = 84;

  const availW = boxW - padLeft - padRight;
  const availH = boxH - padTop - padBottom;
  const scale = Math.min(
    availW / Math.max(1, drawing.L),
    availH / Math.max(1, drawing.blankHeight),
  );
  const drawW = drawing.L * scale;
  const drawH = drawing.blankHeight * scale;
  const ox = padLeft + (availW - drawW) / 2;
  const oy = padTop + (availH - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + drawH - y * scale;

  const contourPath = polylineToSvgPath(drawing.flatContour, (x, y) => ({
    x: mapX(x),
    y: mapY(y),
  }));

  const holeLineY = drawing.lipG + drawing.holeEdgeOffset;
  const rivetY = drawing.lipG + drawing.wingB + drawing.wingA / 2;
  const topDimY = oy - (compact ? 26 : 36);
  const rightDimX = ox + drawW + (compact ? 24 : 30);
  const botDimY = oy + drawH + (compact ? 24 : 30);
  const mainFont = compact ? 13 : 14.5;
  const stepFont = compact ? 11 : 12;

  const stepXs = drawing.holeXs;
  const visibleStepIndices = selectVisibleStepIndices(Math.max(0, stepXs.length - 1), 4);
  const footerSummary = [drawing.chamferSummary, drawing.notchSummary, drawing.rivetSummary]
    .filter(Boolean)
    .join('  ·  ');

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none bg-white">
      <path
        d={contourPath}
        fill="#ffffff"
        stroke="#000000"
        strokeWidth={1.65}
        vectorEffect="non-scaling-stroke"
      />

      {drawing.bendGuides.map((g, gi) => (
        <line
          key={`bg-${gi}`}
          x1={mapX(g.x1)}
          y1={mapY(g.y1)}
          x2={mapX(g.x2)}
          y2={mapY(g.y2)}
          stroke="#000000"
          strokeWidth={0.9}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <>
          <line
            x1={ox}
            y1={mapY(holeLineY)}
            x2={ox + drawW}
            y2={mapY(holeLineY)}
            stroke="#000000"
            strokeWidth={0.75}
            strokeDasharray="10 4 2 4"
            vectorEffect="non-scaling-stroke"
          />
          {drawing.holes.map((h, i) => (
            <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {drawing.rivetXs.map((rx, ri) => (
        <circle
          key={`rv-${ri}`}
          cx={mapX(rx)}
          cy={mapY(rivetY)}
          r={Math.max(1, (drawing.rivetDiameter / 2) * scale)}
          fill="#ffffff"
          stroke="#000000"
          strokeWidth={0.9}
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {/* DIM tổng L trên */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={topDimY - 4} stroke="#000000" strokeWidth={0.8} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={topDimY - 4} stroke="#000000" strokeWidth={0.8} />
        <line x1={ox} y1={topDimY} x2={ox + drawW} y2={topDimY} stroke="#000000" strokeWidth={1} />
        <DimTick x={ox} y={topDimY} />
        <DimTick x={ox + drawW} y={topDimY} />
        <text x={ox + drawW / 2} y={topDimY - 6} textAnchor="middle" fontSize={mainFont} fontWeight={700} fill="#000000">
          {formatCleanNumber(drawing.L)}
        </text>
      </g>

      {/* DIM tổng khổ phẳng phải + nhãn cánh trái */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={rightDimX + 4} y2={oy} stroke="#000000" strokeWidth={0.8} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={rightDimX + 4} y2={oy + drawH} stroke="#000000" strokeWidth={0.8} />
        <line x1={rightDimX} y1={oy} x2={rightDimX} y2={oy + drawH} stroke="#000000" strokeWidth={1} />
        <DimTick x={rightDimX} y={oy} />
        <DimTick x={rightDimX} y={oy + drawH} />
        <text x={rightDimX + 8} y={oy + drawH / 2 + 4} textAnchor="start" fontSize={mainFont - 1} fontWeight={700} fill="#000000">
          {formatCleanNumber(drawing.blankHeight)}
        </text>
        <text x={ox - 8} y={mapY(drawing.lipG + drawing.wingB + drawing.wingA / 2) + 3} textAnchor="end" fontSize={stepFont - 0.5} fontWeight={700} fill="#000000">
          A{formatCleanNumber(drawing.wingA)}
        </text>
        <text x={ox - 8} y={mapY(drawing.lipG + drawing.wingB / 2) + 3} textAnchor="end" fontSize={stepFont - 0.5} fontWeight={700} fill="#000000">
          B{formatCleanNumber(drawing.wingB)}
        </text>
        {drawing.barShape === 'u' && drawing.lipG > 0 && (
          <text x={ox - 8} y={mapY(drawing.lipG / 2) + 3} textAnchor="end" fontSize={stepFont - 1} fontWeight={700} fill="#000000">
            G{formatCleanNumber(drawing.lipG)}
          </text>
        )}
      </g>

      {/* Chuỗi DIM khoảng cách lỗ bên dưới */}
      {drawing.holesEnabled && stepXs.length > 0 && (
        <g>
          {stepXs[0] > 0.5 && (
            <g>
              <line x1={ox} y1={oy + drawH + 3} x2={ox} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
              <line x1={mapX(stepXs[0])} y1={mapY(holeLineY) + 3} x2={mapX(stepXs[0])} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
              <line x1={ox} y1={botDimY} x2={mapX(stepXs[0])} y2={botDimY} stroke="#000000" strokeWidth={0.95} />
              <DimTick x={ox} y={botDimY} />
              <DimTick x={mapX(stepXs[0])} y={botDimY} />
              <text x={(ox + mapX(stepXs[0])) / 2} y={botDimY + (compact ? 12 : 14)} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#000000">
                {formatPdfStepDim(stepXs[0], roundSymmetricInteger)}
              </text>
            </g>
          )}
          {visibleStepIndices.map((idx) => {
            const x1 = mapX(stepXs[idx]);
            const x2 = mapX(stepXs[idx + 1]);
            if (x2 - x1 < 12) return null;
            return (
              <g key={`bs-${idx}`}>
                <line x1={x1} y1={mapY(holeLineY) + 3} x2={x1} y2={botDimY + 4} stroke="#000000" strokeWidth={0.7} strokeDasharray="3 2" />
                <line x1={x2} y1={mapY(holeLineY) + 3} x2={x2} y2={botDimY + 4} stroke="#000000" strokeWidth={0.7} strokeDasharray="3 2" />
                <line x1={x1} y1={botDimY} x2={x2} y2={botDimY} stroke="#000000" strokeWidth={0.95} />
                <DimTick x={x1} y={botDimY} />
                <DimTick x={x2} y={botDimY} />
                <text x={(x1 + x2) / 2} y={botDimY + (compact ? 12 : 14)} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#000000">
                  {formatPdfStepDim(stepXs[idx + 1] - stepXs[idx], roundSymmetricInteger)}
                </text>
              </g>
            );
          })}
          {drawing.L - stepXs[stepXs.length - 1] > 0.5 && (
            <g>
              <line x1={mapX(stepXs[stepXs.length - 1])} y1={mapY(holeLineY) + 3} x2={mapX(stepXs[stepXs.length - 1])} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
              <line x1={ox + drawW} y1={oy + drawH + 3} x2={ox + drawW} y2={botDimY + 4} stroke="#000000" strokeWidth={0.75} />
              <line x1={mapX(stepXs[stepXs.length - 1])} y1={botDimY} x2={ox + drawW} y2={botDimY} stroke="#000000" strokeWidth={0.95} />
              <DimTick x={mapX(stepXs[stepXs.length - 1])} y={botDimY} />
              <DimTick x={ox + drawW} y={botDimY} />
              <text x={(mapX(stepXs[stepXs.length - 1]) + ox + drawW) / 2} y={botDimY + (compact ? 12 : 14)} textAnchor="middle" fontSize={stepFont} fontWeight={700} fill="#000000">
                {formatPdfStepDim(drawing.L - stepXs[stepXs.length - 1], roundSymmetricInteger)}
              </text>
            </g>
          )}
        </g>
      )}

      {footerSummary && (
        <text x={ox} y={boxH - (compact ? 8 : 12)} fontSize={compact ? 10.5 : 11.5} fontWeight={600} fill="#000000">
          {footerSummary}
        </text>
      )}
    </svg>
  );
};

/** Bản xem trước Trải tấm PDF A4 ngang 100% đen trắng (#000000 trên #FFFFFF) */
export const NestingSheetBwSvg: React.FC<{
  lsx: string;
  sheet: NestedSheet;
  nesting: NestingResult;
}> = ({ lsx, sheet, nesting }) => {
  const sheetLsxSet = new Set<string>();
  for (const pl of sheet.placements) {
    if (pl.sourceLsx.trim()) sheetLsxSet.add(pl.sourceLsx.trim());
  }
  const sheetLsxs = Array.from(sheetLsxSet);
  const effectiveLsxHeader =
    sheetLsxs.length === 1
      ? `LSX ${sheetLsxs[0]} — `
      : sheetLsxs.length > 1
        ? `LSX ${sheetLsxs.join(', ')} — `
        : lsx.trim()
          ? `LSX ${lsx.trim()} — `
          : '';

  const rotMode = resolveNestingRotationMode(nesting.config);
  const rotStr =
    rotMode === '0'
      ? 'Xếp 0°'
      : rotMode === '90'
        ? 'Xoay 90°'
        : rotMode === '0-90'
          ? 'Xoay 0°/90°'
          : 'Xoay thông minh';
  const modeStr = `${nesting.config.coEdge ? 'Cắt Trùng Đường 0mm' : `Khe ${nesting.config.gap}mm`} · ${rotStr}`;

  const vbW = 1080;
  const vbH = 650;
  const padL = 44;
  const padR = 14;
  const padT = 28;
  const padB = 10;
  const scale = Math.min(
    (vbW - padL - padR) / Math.max(1, sheet.sheetLength),
    (vbH - padT - padB) / Math.max(1, sheet.sheetWidth),
  );
  const sw = sheet.sheetLength * scale;
  const sh = sheet.sheetWidth * scale;
  const ox = padL + (vbW - padL - padR - sw) / 2;
  const oy = padT + (vbH - padT - padB - sh) / 2;
  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + sh - y * scale;

  const dxfFilename = buildNestingSheetCncFilename(lsx, sheet.sheetIndex);

  const grpLine = nesting.groupSummaries
    .map((g) => `Độ Dày ${formatCleanNumber(g.thickness)}mm: ${g.sheetCount} tấm (${g.avgUtilizationPct}%)`)
    .join('  |  ');

  return (
    <div className="flex flex-1 flex-col bg-white p-2 text-black">
      {/* Header B&W kèm Logo EUS — nhấn nổi bật 3 thông số đứng máy: ĐỘ DÀY · KHỔ TÔN · TÊN FILE DXF */}
      <div className="flex items-center gap-2.5 border border-black bg-white px-2.5 py-1.5">
        <img
          src={EUS_LOGO_BW_DATA_URL}
          alt="EUS Logo"
          className="h-10 w-auto shrink-0 object-contain"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {/* Hàng chính nổi bật lớn & đậm nhất */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="border-[1.5px] border-black bg-white px-2 py-0.5 text-[14.5px] font-extrabold leading-tight tracking-tight text-black">
              ĐỘ DÀY: {formatCleanNumber(sheet.thickness)}mm
            </span>
            <span className="border-[1.5px] border-black bg-white px-2 py-0.5 text-[14.5px] font-extrabold leading-tight tracking-tight text-black">
              KHỔ: {formatCleanNumber(sheet.sheetWidth)} × {formatCleanNumber(sheet.sheetLength)} mm
            </span>
            <span className="min-w-0 truncate border-[1.5px] border-black bg-white px-2 py-0.5 text-[14px] font-extrabold leading-tight tracking-tight text-black">
              FILE: {dxfFilename}
            </span>
          </div>
          {/* Hàng phụ cỡ nhỏ gọn */}
          <div className="flex items-center justify-between gap-2 text-[10.5px] leading-tight text-black">
            <span className="truncate">
              {effectiveLsxHeader}Tấm #{sheet.sheetIndex}/{nesting.sheets.length} · {modeStr}
            </span>
            <span className="shrink-0 font-bold text-black">
              Tận dụng: {sheet.utilizationPct}% ({sheet.placements.length} phôi)
            </span>
          </div>
        </div>
      </div>

      {/* Vùng vẽ tấm tôn đen trắng 100% */}
      <div className="min-h-0 flex-1 py-0.5">
        <svg viewBox={`0 0 ${vbW} ${vbH}`} className="h-full w-full select-none bg-white">
          <rect
            x={ox}
            y={oy}
            width={sw}
            height={sh}
            fill="#ffffff"
            stroke="#000000"
            strokeWidth={1.8}
            vectorEffect="non-scaling-stroke"
          />

          {/* Dim khổ tấm */}
          <line x1={ox} y1={oy} x2={ox} y2={oy - 20} stroke="#000000" strokeWidth={0.85} />
          <line x1={ox + sw} y1={oy} x2={ox + sw} y2={oy - 20} stroke="#000000" strokeWidth={0.85} />
          <line x1={ox} y1={oy - 14} x2={ox + sw} y2={oy - 14} stroke="#000000" strokeWidth={1} />
          <DimTick x={ox} y={oy - 14} />
          <DimTick x={ox + sw} y={oy - 14} />
          <text x={ox + sw / 2} y={oy - 18} textAnchor="middle" fontSize={13.5} fontWeight={700} fill="#000000">
            {formatCleanNumber(sheet.sheetLength)} mm
          </text>

          <line x1={ox} y1={oy} x2={ox - 20} y2={oy} stroke="#000000" strokeWidth={0.85} />
          <line x1={ox} y1={oy + sh} x2={ox - 20} y2={oy + sh} stroke="#000000" strokeWidth={0.85} />
          <line x1={ox - 14} y1={oy} x2={ox - 14} y2={oy + sh} stroke="#000000" strokeWidth={1} />
          <DimTick x={ox - 14} y={oy} />
          <DimTick x={ox - 14} y={oy + sh} />
          <text
            x={ox - 20}
            y={oy + sh / 2}
            textAnchor="middle"
            fontSize={12.5}
            fontWeight={700}
            fill="#000000"
            transform={`rotate(-90 ${ox - 20} ${oy + sh / 2})`}
          >
            {formatCleanNumber(sheet.sheetWidth)}
          </text>

          {sheet.placements.map((pl) => {
            const labelStr = pl.pdfLabel.trim();
            const lx = mapX(pl.pdfLabelPos.x);
            const ly = mapY(pl.pdfLabelPos.y);
            const clearPx =
              (pl.pdfLabelClearRadius && pl.pdfLabelClearRadius > 0
                ? pl.pdfLabelClearRadius
                : Math.min(pl.placedWidth, pl.placedHeight) * 0.25) * scale;
            const charCount = Math.max(1, labelStr.length);
            const maxByClear = (clearPx * 1.48) / (0.55 + charCount * 0.42);
            const fontSize = Math.min(18, Math.max(7, maxByClear));

            return (
              <g key={pl.uid}>
                {pl.contours.map((poly, ci) => (
                  <path
                    key={ci}
                    d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
                    fill="#ffffff"
                    stroke="#000000"
                    strokeWidth={1.15}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {pl.holes.map((h, hi) => (
                  <path
                    key={hi}
                    d={polylineToSvgPath(h, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
                    fill="#ffffff"
                    stroke="#000000"
                    strokeWidth={0.8}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {labelStr.length > 0 && (
                  <text
                    x={lx}
                    y={ly + fontSize * 0.35}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fontWeight={800}
                    fill="#000000"
                    stroke="#ffffff"
                    strokeWidth={Math.max(2.2, fontSize * 0.24)}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    {labelStr}
                  </text>
                )}
              </g>
            );
          })}

          {/* Đường cắt khoanh tách tôn thừa & kích thước mảng tôn thừa (100% Đen Trắng) */}
          {sheet.remnantPlan?.enabled && sheet.remnantPlan.remnants.length > 0 && (
            <g>
              {sheet.remnantPlan.cutLines.map((rc) => (
                <line
                  key={rc.id}
                  x1={mapX(rc.x1)}
                  y1={mapY(rc.y1)}
                  x2={mapX(rc.x2)}
                  y2={mapY(rc.y2)}
                  stroke="#000000"
                  strokeWidth={1.15}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {sheet.remnantPlan.remnants.map((rem) => {
                const cx = mapX(rem.x + rem.width / 2);
                const cy = mapY(rem.y + rem.height / 2);
                const rwPx = rem.width * scale;
                const rhPx = rem.height * scale;
                const lbl = `Dư: ${formatCleanNumber(rem.width)} × ${formatCleanNumber(rem.height)}`;
                const fz = Math.max(8, Math.min(16, (rwPx * 0.85) / Math.max(7, lbl.length * 0.56), rhPx * 0.35));
                return (
                  <text
                    key={rem.id}
                    x={cx}
                    y={cy + fz * 0.35}
                    textAnchor="middle"
                    fontSize={fz}
                    fontWeight={700}
                    fill="#000000"
                  >
                    {lbl}
                  </text>
                );
              })}
            </g>
          )}
        </svg>
      </div>

      {/* Footer B&W */}
      <div className="flex items-center justify-between border-t border-black pt-1 text-[10.5px] text-black">
        <span>Tổng hợp: {grpLine}</span>
        <span>
          Tấm {sheet.sheetIndex} / {nesting.sheets.length}
        </span>
      </div>
    </div>
  );
};

export const PreviewSlotCard: React.FC<{
  lsx: string;
  entry: PunchPreviewEntry;
  isActive: boolean;
  compact: boolean;
  roundSymmetricInteger: boolean;
  onClick?: () => void;
}> = ({ lsx, entry, isActive, compact, roundSymmetricInteger, onClick }) => {
  const effectiveLsx = (entry.lsx ?? entry.meta.lsx ?? lsx).trim();
  const infoLines = entry.result.infoLines(effectiveLsx, entry.meta);
  const headerIds = infoLines.filter((l) => l.label === 'LSX:' || l.label === 'Mục Số:');
  const bodyLines = infoLines.filter((l) => l.label !== 'LSX:' && l.label !== 'Mục Số:');
  const noteText = (entry.meta.note ?? '').trim();

  return (
    <div
      onClick={onClick}
      className={`grid flex-1 grid-cols-[31%_69%] overflow-hidden bg-white text-black transition-colors ${
        onClick ? 'cursor-pointer' : ''
      } ${isActive && compact ? 'ring-1 ring-inset ring-black' : ''}`}
    >
      {/* Khối thông tin bên trái — 100% Đen trắng */}
      <div className="flex flex-col border-r border-black bg-white">
        <div
          className={`flex items-center gap-2.5 border-b border-black bg-white text-black ${
            compact ? 'px-2.5 py-1.5' : 'px-3.5 py-2.5'
          }`}
        >
          <img
            src={EUS_LOGO_BW_DATA_URL}
            alt="EUS Logo"
            className={compact ? 'h-9 w-auto shrink-0 object-contain' : 'h-12 w-auto shrink-0 object-contain'}
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            {headerIds.map((line, i) => (
              <div
                key={i}
                className={`truncate font-black text-black ${
                  line.label === 'LSX:'
                    ? compact
                      ? 'text-[14px] leading-tight'
                      : 'text-[19px] leading-tight'
                    : compact
                      ? 'text-[12.5px] leading-tight'
                      : 'text-[16px] leading-tight'
                }`}
              >
                {line.label} {line.value}
              </div>
            ))}
          </div>
        </div>
        <div className={`flex-1 overflow-hidden ${compact ? 'space-y-0.5 px-3 py-1.5' : 'space-y-1.5 px-4 py-2.5'}`}>
          {bodyLines.map((line, i) => {
            const tier = line.tier ?? (line.bold ? 'primary' : 'normal');
            const rowCls =
              tier === 'hero'
                ? compact
                  ? 'text-[15.5px] font-black text-black leading-tight'
                  : 'text-[20px] font-black text-black leading-tight'
                : tier === 'primary'
                  ? compact
                    ? 'text-[12px] font-bold text-black leading-snug'
                    : 'text-[15px] font-bold text-black leading-snug'
                  : compact
                    ? 'text-[11px] text-black leading-snug'
                    : 'text-[13px] text-black leading-snug';
            return (
              <div key={i} className={`flex items-baseline gap-1.5 ${rowCls}`}>
                <span className="shrink-0 font-bold text-black">{line.label}</span>
                <span className="break-words text-black">{line.value}</span>
              </div>
            );
          })}
          {noteText.length > 0 && (
            <div
              className={`border-t border-black/30 text-black ${
                compact ? 'mt-1 pt-1 text-[10.5px] leading-snug' : 'mt-1.5 pt-1.5 text-[12.5px] leading-snug'
              }`}
            >
              <span className="font-bold">Ghi chú: </span>
              <span className="whitespace-pre-wrap break-words">{noteText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Bản vẽ kỹ thuật bên phải — 100% Đen trắng */}
      <div className={`flex items-center justify-center bg-white ${compact ? 'p-1' : 'p-2'}`}>
        {entry.result.punchDrawing.kind === 'rect' ? (
          <RectDrawingSvg
            drawing={entry.result.punchDrawing}
            roundSymmetricInteger={roundSymmetricInteger}
            compact={compact}
          />
        ) : entry.result.punchDrawing.kind === 'bar' ? (
          <StandaloneBarDrawingSvg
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
}) => {
  const perPage = pdfOptions.itemsPerPage;
  const pages = useMemo(
    () => paginatePdfEntries(entries, perPage, lsx, pdfOptions.breakPageOnLsxChange !== false),
    [entries, perPage, lsx, pdfOptions.breakPageOnLsxChange],
  );
  const pageIndex = Math.max(
    0,
    pages.findIndex((pg) => pg.some((e) => e.id === activeItemId)),
  );
  const totalPages = Math.max(1, pages.length);
  const curPage = pages[pageIndex] ?? pages[0] ?? [];
  const topEntry = curPage[0] ?? entries[0];
  const bottomEntry = perPage === 2 ? curPage[1] ?? null : null;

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
          Trang {pageIndex + 1} / {totalPages} · A4 ngang
        </span>
      </div>

      {/* Tờ giấy A4 ngang */}
      <div className="relative flex flex-1 items-center justify-center overflow-auto p-4">
        <div className="flex aspect-[297/210] w-full max-w-[1040px] flex-col overflow-hidden rounded-sm border border-black bg-white shadow-lg">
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
              <div className="relative flex h-0 items-center justify-center border-t border-dashed border-black">
                <span className="bg-white px-2 text-[9px] font-semibold uppercase tracking-wider text-black">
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
                  <div className="flex flex-1 items-center justify-center bg-white p-4">
                    <div className="rounded-lg border border-dashed border-black px-6 py-4 text-center text-xs text-black">
                      Trang A4 này chỉ chứa mục thuộc cùng số LSX — mục tiếp theo có số LSX khác đã
                      tự ngắt sang trang mới.
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end border-t border-black bg-white px-4 py-1 text-[10px] text-black">
            <span>
              Trang {pageIndex + 1} / {totalPages} · {perPage} mục / trang A4
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
