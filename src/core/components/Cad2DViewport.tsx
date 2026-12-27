import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { createOvalHolePolyline, polylineToSvgPath } from '../geometry2d';
import { formatDimValue } from '../globalSettings';
import { formatCleanNumber } from '../holeDistribution';
import { selectVisibleStepIndices } from '../pdfExporter';
import {
  buildModuleDimSpans,
  buildRectHoleDimPlan,
  type AxisHoleDimSegment,
} from '../rectFlangeBase';
import type {
  AccessoryPunchDrawing,
  AnyFlangeParams,
  BatchFlangeItem,
  BichVParams,
  CircularPunchDrawing,
  ComputedFlangeResult,
  ContextTargetKind,
  PlacedHole2D,
  RectEdgeKey,
  RectPunchDrawing,
  RibbonPopoverId,
  StandaloneBarPunchDrawing,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

type InlineDimField =
  | 'L'
  | 'W'
  | 'dIn'
  | 'rimWidth'
  | 'bcd'
  | 'L1'
  | 'L2'
  | 'L3'
  | 'kcDinh'
  | 'W_tai';

interface InlineDimEditState {
  field: InlineDimField;
  label: string;
  currentValue: number;
  screenX: number;
  screenY: number;
}

interface Cad2DViewportProps {
  lsx: string;
  activeItem: BatchFlangeItem;
  computed: ComputedFlangeResult;
  roundSymmetricInteger: boolean;
  fitSignal?: number;
  compactTile?: boolean;
  interactionEnabled?: boolean;
  multiViewSlot?: React.ReactNode;
  onUpdateParams: (next: AnyFlangeParams) => void;
  onContextMenuTarget: (
    clientX: number,
    clientY: number,
    target: ContextTargetKind,
    edge?: RectEdgeKey,
  ) => void;
  onOpenPopover: (popover: RibbonPopoverId) => void;
}

const DimTick: React.FC<{ x: number; y: number; color?: string }> = ({
  x,
  y,
  color = '#38bdf8',
}) => (
  <line
    x1={x - 3.5}
    y1={y + 3.5}
    x2={x + 3.5}
    y2={y - 3.5}
    stroke={color}
    strokeWidth={1.15}
    vectorEffect="non-scaling-stroke"
  />
);

const CadHole: React.FC<{
  hole: PlacedHole2D;
  mapX: (x: number) => number;
  mapY: (y: number) => number;
  scale: number;
}> = ({ hole, mapX, mapY, scale }) => {
  const px = mapX(hole.cx);
  const py = mapY(hole.cy);
  const stroke = hole.role === 'corner' ? '#fde047' : '#facc15';

  if (hole.spec.shape === 'round') {
    const r = Math.max(0.25, (hole.spec.diameter / 2) * scale);
    const cr = r + Math.max(2, r * 0.45);
    return (
      <g data-ctx-target="hole" data-ctx-edge={hole.edge} className="cursor-pointer">
        <circle cx={px} cy={py} r={Math.max(10, r + 6)} fill="transparent" />
        <circle
          cx={px}
          cy={py}
          r={r}
          fill="#1E242B"
          stroke={stroke}
          strokeWidth={1.1}
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={px - cr}
          y1={py}
          x2={px + cr}
          y2={py}
          stroke="#22d3ee"
          strokeWidth={0.7}
          strokeOpacity={0.7}
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={px}
          y1={py - cr}
          x2={px}
          y2={py + cr}
          stroke="#22d3ee"
          strokeWidth={0.7}
          strokeOpacity={0.7}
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
  const cr = rx + Math.max(2, rx * 0.45);
  return (
    <g data-ctx-target="hole" data-ctx-edge={hole.edge} className="cursor-pointer">
      <path
        d={d}
        fill="transparent"
        stroke="transparent"
        strokeWidth={14}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={d}
        fill="#1E242B"
        stroke={stroke}
        strokeWidth={1.1}
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={px - cr}
        y1={py}
        x2={px + cr}
        y2={py}
        stroke="#22d3ee"
        strokeWidth={0.7}
        strokeOpacity={0.7}
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1={px}
        y1={py - cr}
        x2={px}
        y2={py + cr}
        stroke="#22d3ee"
        strokeWidth={0.7}
        strokeOpacity={0.7}
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
};

const CadDimText: React.FC<{
  x: number;
  y: number;
  text: string;
  fontSize?: number;
  color?: string;
  textAnchor?: 'start' | 'middle' | 'end';
  editField?: InlineDimField;
  titleHint?: string;
  onEditDim?: (field: InlineDimField, clientX: number, clientY: number) => void;
  onDblClickAction?: () => void;
}> = ({
  x,
  y,
  text,
  fontSize = 13,
  color = '#f1f5f9',
  textAnchor = 'middle',
  editField,
  titleHint,
  onEditDim,
  onDblClickAction,
}) => {
  const interactive = Boolean(editField || onDblClickAction);
  const estW = Math.max(38, text.length * fontSize * 0.65 + 10);
  const estH = fontSize * 1.28;
  const hitW = interactive ? Math.max(58, estW + 16) : estW;
  const hitH = interactive ? estH + 14 : estH;
  const boxX =
    textAnchor === 'middle' ? x - estW / 2 : textAnchor === 'start' ? x - 4 : x - estW + 4;
  const boxY = y - fontSize * 0.94;
  const hitX =
    textAnchor === 'middle' ? x - hitW / 2 : textAnchor === 'start' ? x - 12 : x - hitW + 12;
  const hitY = boxY - 7;

  return (
    <g
      data-dim-edit={editField}
      onPointerDown={(e) => {
        if (interactive && e.button === 0) e.stopPropagation();
      }}
      onDoubleClick={(e) => {
        if (editField && onEditDim) {
          e.stopPropagation();
          onEditDim(editField, e.clientX, e.clientY);
        } else if (onDblClickAction) {
          e.stopPropagation();
          onDblClickAction();
        }
      }}
      className={editField ? 'cursor-text' : onDblClickAction ? 'cursor-pointer' : 'pointer-events-none'}
    >
      {titleHint && <title>{titleHint}</title>}
      {interactive && (
        <rect x={hitX} y={hitY} width={hitW} height={hitH} fill="transparent" />
      )}
      <rect
        x={boxX}
        y={boxY}
        width={estW}
        height={estH}
        rx={2.5}
        fill="#1E242B"
        fillOpacity={0.94}
        stroke={interactive ? '#38bdf8' : 'none'}
        strokeOpacity={interactive ? 0.35 : 0}
        strokeWidth={0.8}
      />
      <text
        x={x}
        y={y}
        textAnchor={textAnchor}
        fontSize={fontSize}
        fontWeight={600}
        fill={color}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {text}
      </text>
    </g>
  );
};

const RectCadSvg: React.FC<{
  drawing: RectPunchDrawing;
  roundSymmetricInteger: boolean;
  onEditDim: (field: InlineDimField, clientX: number, clientY: number) => void;
  onDblClickStep: () => void;
}> = ({ drawing, roundSymmetricInteger, onEditDim, onDblClickStep }) => {
  const boxW = 920;
  const boxH = 600;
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

  const padTop = 94;
  const padLeft = 104;
  const padRight = (hasModuleSplitW ? 148 : 98) + (hasRightHoleDim ? 54 : 0);
  const padBottom = (hasModuleSplit ? 74 : 42) + (hasBottomHoleDim ? 42 : 0);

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

  const stepDimY = oy - 28;
  const botStepDimY = oy + drawH + 28;
  const totalTopY = drawing.holesEnabled && dimPlan.top.hasDims ? oy - 62 : oy - 36;
  const rightHoleDimX = ox + drawW + 28;
  const totalRightX = ox + drawW + (hasModuleSplitW ? 82 : 38) + (hasRightHoleDim ? 46 : 0);
  const leftDimX = ox - 32;
  const innerHorizY = oy + drawH - insetB - Math.max(20, drawH * 0.14);
  const innerVertX = ox + insetB + Math.max(28, drawW * 0.12);

  const visibleTop = selectVisibleStepIndices(dimPlan.top.steps.length, 3);
  const visibleLeft = selectVisibleStepIndices(dimPlan.left.steps.length, 3);
  const visibleBottom = dimPlan.bottom
    ? selectVisibleStepIndices(dimPlan.bottom.steps.length, 3)
    : [];
  const visibleRight = dimPlan.right
    ? selectVisibleStepIndices(dimPlan.right.steps.length, 3)
    : [];
  const formatEdgeDimLabel = (seg: AxisHoleDimSegment): string => {
    const isCornerOffset =
      (seg.fromAnchor === 'outer-edge' || seg.toAnchor === 'outer-edge') &&
      Math.abs(seg.value - drawing.holeEdgeOffset) < 1e-3;
    return isCornerOffset
      ? formatCleanNumber(seg.value)
      : formatDimValue(seg.value, roundSymmetricInteger);
  };

  return (
    <g>
      {/* 1. Khung Phủ bì (nét trắng AutoCAD) */}
      <rect
        data-ctx-target="body"
        x={ox}
        y={oy}
        width={drawW}
        height={drawH}
        fill="rgba(56, 189, 248, 0.05)"
        stroke="#f8fafc"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        className="cursor-pointer"
      />
      {/* 1b. 4 dải hit-zone nhận diện chuột phải trực tiếp lên từng cạnh (Trên / Dưới / Trái / Phải) */}
      <g>
        <rect
          data-ctx-target="body"
          data-ctx-edge="top"
          x={ox + (outerAxis === 'W' ? insetB : 0)}
          y={oy}
          width={Math.max(4, outerAxis === 'W' ? drawW - 2 * insetB : drawW)}
          height={Math.max(8, insetB)}
          fill="transparent"
          className="cursor-pointer"
        />
        <rect
          data-ctx-target="body"
          data-ctx-edge="bottom"
          x={ox + (outerAxis === 'W' ? insetB : 0)}
          y={oy + drawH - Math.max(8, insetB)}
          width={Math.max(4, outerAxis === 'W' ? drawW - 2 * insetB : drawW)}
          height={Math.max(8, insetB)}
          fill="transparent"
          className="cursor-pointer"
        />
        <rect
          data-ctx-target="body"
          data-ctx-edge="left"
          x={ox}
          y={oy + (outerAxis === 'L' ? insetB : 0)}
          width={Math.max(8, insetB)}
          height={Math.max(4, outerAxis === 'L' ? drawH - 2 * insetB : drawH)}
          fill="transparent"
          className="cursor-pointer"
        />
        <rect
          data-ctx-target="body"
          data-ctx-edge="right"
          x={ox + drawW - Math.max(8, insetB)}
          y={oy + (outerAxis === 'L' ? insetB : 0)}
          width={Math.max(8, insetB)}
          height={Math.max(4, outerAxis === 'L' ? drawH - 2 * insetB : drawH)}
          fill="transparent"
          className="cursor-pointer"
        />
      </g>
      {/* 2. Khung Lọt lòng & 4 đường ghép đầu thanh theo Cạnh phủ ('L' | 'W') */}
      <rect
        data-ctx-target="body"
        x={ox + insetB}
        y={oy + insetB}
        width={drawing.innerW * scale}
        height={drawing.innerH * scale}
        fill="#1E242B"
        stroke="#38bdf8"
        strokeWidth={1.2}
        vectorEffect="non-scaling-stroke"
        className="cursor-pointer"
      />
      {outerAxis === 'L' ? (
        <g stroke="#94a3b8" strokeWidth={1.2} vectorEffect="non-scaling-stroke" className="pointer-events-none">
          <line x1={ox} y1={oy + insetB} x2={ox + insetB} y2={oy + insetB} />
          <line x1={ox + drawW - insetB} y1={oy + insetB} x2={ox + drawW} y2={oy + insetB} />
          <line x1={ox} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH - insetB} />
          <line x1={ox + drawW - insetB} y1={oy + drawH - insetB} x2={ox + drawW} y2={oy + drawH - insetB} />
        </g>
      ) : (
        <g stroke="#94a3b8" strokeWidth={1.2} vectorEffect="non-scaling-stroke" className="pointer-events-none">
          <line x1={ox + insetB} y1={oy} x2={ox + insetB} y2={oy + insetB} />
          <line x1={ox + drawW - insetB} y1={oy} x2={ox + drawW - insetB} y2={oy + insetB} />
          <line x1={ox + insetB} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH} />
          <line x1={ox + drawW - insetB} y1={oy + drawH - insetB} x2={ox + drawW - insetB} y2={oy + drawH} />
        </g>
      )}

      {/* 2b. Đường cắt chia module chiều L */}
      {hasModuleSplit && drawing.moduleCutXs && drawing.moduleLengths && (
        <g>
          {drawing.moduleCutXs.map((cutX, ci) => {
            const px = mapX(cutX);
            return (
              <line
                key={`mcut-${ci}`}
                x1={px}
                y1={oy - 8}
                x2={px}
                y2={oy + drawH + 8}
                stroke="#fb923c"
                strokeWidth={1.5}
                strokeDasharray="7 4"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {(() => {
            const dimY = oy + drawH + 30;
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
                  <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={dimY + 5} stroke="#fb923c" strokeWidth={0.9} strokeOpacity={0.75} />
                  <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={dimY + 5} stroke="#fb923c" strokeWidth={0.9} strokeOpacity={0.75} />
                  <line x1={x1} y1={dimY} x2={x2} y2={dimY} stroke="#fb923c" strokeWidth={1.15} />
                  <DimTick x={x1} y={dimY} color="#fb923c" />
                  <DimTick x={x2} y={dimY} color="#fb923c" />
                  <CadDimText
                    x={(x1 + x2) / 2}
                    y={dimY + 18}
                    text={`Đ${span.index + 1}: ${formatCleanNumber(span.length)}`}
                    fontSize={12.5}
                    color="#fdba74"
                  />
                </g>
              );
            });
          })()}
        </g>
      )}

      {/* 2c. Đường cắt chia module chiều W (V Tự Chọn chia W) */}
      {hasModuleSplitW && drawing.moduleCutYs && drawing.moduleLengthsW && (
        <g>
          {drawing.moduleCutYs.map((cutY, ci) => {
            const py = mapY(cutY);
            return (
              <line
                key={`mcutw-${ci}`}
                x1={ox - 8}
                y1={py}
                x2={ox + drawW + 8}
                y2={py}
                stroke="#fb923c"
                strokeWidth={1.5}
                strokeDasharray="7 4"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {(() => {
            const dimX = ox + drawW + 30;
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
                  <line x1={ox + drawW + 3} y1={y1} x2={dimX + 5} y2={y1} stroke="#fb923c" strokeWidth={0.9} strokeOpacity={0.75} />
                  <line x1={ox + drawW + 3} y1={y2} x2={dimX + 5} y2={y2} stroke="#fb923c" strokeWidth={0.9} strokeOpacity={0.75} />
                  <line x1={dimX} y1={y1} x2={dimX} y2={y2} stroke="#fb923c" strokeWidth={1.15} />
                  <DimTick x={dimX} y={y1} color="#fb923c" />
                  <DimTick x={dimX} y={y2} color="#fb923c" />
                  <CadDimText
                    x={dimX + 8}
                    y={(y1 + y2) / 2 + 4}
                    text={`${formatCleanNumber(span.length)}`}
                    fontSize={12}
                    color="#fdba74"
                    textAnchor="start"
                  />
                </g>
              );
            });
          })()}
        </g>
      )}

      {/* 3. Đường tim lỗ (nét chấm gạch) & Lỗ đột thực 1:1 */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <>
          <rect
            data-ctx-target="hole"
            x={ox + insetHole}
            y={oy + insetHole}
            width={Math.max(0, drawW - 2 * insetHole)}
            height={Math.max(0, drawH - 2 * insetHole)}
            fill="none"
            stroke="#22d3ee"
            strokeOpacity={0.5}
            strokeWidth={0.9}
            strokeDasharray="10 4 2 4"
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer"
          />
          {drawing.holes.map((h, i) => (
            <CadHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* 4. Dim tổng phủ bì trên (đúp chuột để sửa chiều L) */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={totalTopY} x2={ox + drawW} y2={totalTopY} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={ox} y={totalTopY} />
        <DimTick x={ox + drawW} y={totalTopY} />
        <CadDimText
          x={ox + drawW / 2}
          y={totalTopY - 7}
          text={formatDimValue(drawing.outerW, roundSymmetricInteger)}
          fontSize={14.5}
          color="#f8fafc"
          editField="L"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa nhanh kích thước chiều L"
        />
      </g>

      {/* 5. Dim tổng phủ bì phải (đúp chuột để sửa chiều W) */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={totalRightX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={totalRightX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={totalRightX} y1={oy} x2={totalRightX} y2={oy + drawH} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={totalRightX} y={oy} />
        <DimTick x={totalRightX} y={oy + drawH} />
        <CadDimText
          x={totalRightX + 9}
          y={oy + drawH / 2 + 5}
          text={formatDimValue(drawing.outerH, roundSymmetricInteger)}
          fontSize={14.5}
          color="#f8fafc"
          textAnchor="start"
          editField="W"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa nhanh kích thước chiều W"
        />
      </g>

      {/* 6. Dim lọt lòng ngang & dọc */}
      <g className="pointer-events-none">
        <line
          x1={ox + insetB}
          y1={innerHorizY}
          x2={ox + drawW - insetB}
          y2={innerHorizY}
          stroke="#38bdf8"
          strokeOpacity={0.8}
          strokeWidth={1}
          strokeDasharray="5 3"
        />
        <DimTick x={ox + insetB} y={innerHorizY} />
        <DimTick x={ox + drawW - insetB} y={innerHorizY} />
        <CadDimText
          x={ox + drawW / 2}
          y={innerHorizY - 6}
          text={formatDimValue(drawing.innerW, roundSymmetricInteger)}
          fontSize={13}
          color="#7dd3fc"
        />

        <line
          x1={innerVertX}
          y1={oy + insetB}
          x2={innerVertX}
          y2={oy + drawH - insetB}
          stroke="#38bdf8"
          strokeOpacity={0.8}
          strokeWidth={1}
          strokeDasharray="5 3"
        />
        <DimTick x={innerVertX} y={oy + insetB} />
        <DimTick x={innerVertX} y={oy + drawH - insetB} />
        <CadDimText
          x={innerVertX + 9}
          y={oy + drawH / 2 + 5}
          text={formatDimValue(drawing.innerH, roundSymmetricInteger)}
          fontSize={13}
          color="#7dd3fc"
          textAnchor="start"
        />
      </g>

      {/* 7. Dim lỗ động theo Cạnh phủ / Cạnh lọt lòng (đúp chuột bước lỗ -> mở menu chỉnh chia lỗ) */}
      {drawing.holesEnabled && (
        <g>
          {/* 7a. Dãy DIM trục ngang L (trên đỉnh) */}
          {dimPlan.top.startEdge && (() => {
            const seg = dimPlan.top.startEdge;
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            const label = formatEdgeDimLabel(seg);
            const isOuter = dimPlan.top.role === 'outer';
            return (
              <g className="pointer-events-none">
                <line x1={x1} y1={oy - 3} x2={x1} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.85} />
                <line x1={x2} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x2} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.85} />
                <line x1={isOuter ? x1 - 10 : x1} y1={stepDimY} x2={x2} y2={stepDimY} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <CadDimText
                  x={isOuter ? x1 - 13 : (x1 + x2) / 2}
                  y={isOuter ? stepDimY + 4 : stepDimY - 6}
                  text={label}
                  fontSize={12}
                  color="#7dd3fc"
                  textAnchor={isOuter ? 'end' : 'middle'}
                />
              </g>
            );
          })()}

          {dimPlan.top.endEdge && (() => {
            const seg = dimPlan.top.endEdge;
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            const label = formatEdgeDimLabel(seg);
            const isOuter = dimPlan.top.role === 'outer';
            return (
              <g className="pointer-events-none">
                <line x1={x1} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x1} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.85} />
                <line x1={x2} y1={oy - 3} x2={x2} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.85} />
                <line x1={x1} y1={stepDimY} x2={isOuter ? x2 + 10 : x2} y2={stepDimY} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <CadDimText
                  x={isOuter ? x2 + 13 : (x1 + x2) / 2}
                  y={isOuter ? stepDimY + 4 : stepDimY - 6}
                  text={label}
                  fontSize={12}
                  color="#7dd3fc"
                  textAnchor={isOuter ? 'start' : 'middle'}
                />
              </g>
            );
          })()}

          {visibleTop.map((idx) => {
            const seg = dimPlan.top.steps[idx];
            const x1 = mapX(seg.from);
            const x2 = mapX(seg.to);
            if (x2 - x1 < 12) return null;
            const label = formatDimValue(seg.value, roundSymmetricInteger);
            return (
              <g key={`ts-${idx}`}>
                <line x1={x1} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x1} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x2} y1={mapY(drawing.holeEdgeOffset) - 4} x2={x2} y2={stepDimY - 4} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x1} y1={stepDimY} x2={x2} y2={stepDimY} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={x1} y={stepDimY} />
                <DimTick x={x2} y={stepDimY} />
                <CadDimText
                  x={(x1 + x2) / 2}
                  y={stepDimY - 6}
                  text={label}
                  fontSize={12}
                  color="#cbd5e1"
                  onDblClickAction={onDblClickStep}
                  titleHint="Đúp chuột để mở nhanh cấu hình Chia lỗ"
                />
              </g>
            );
          })}

          {/* 7b. Dãy DIM trục đứng W (bên trái) */}
          {dimPlan.left.startEdge && (() => {
            const seg = dimPlan.left.startEdge;
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            return (
              <g className="pointer-events-none">
                <line x1={ox - 3} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#64748b" strokeWidth={0.85} />
                <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#64748b" strokeWidth={0.85} />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <CadDimText
                  x={leftDimX - 8}
                  y={(y1 + y2) / 2 + 4}
                  text={formatEdgeDimLabel(seg)}
                  fontSize={12}
                  color="#7dd3fc"
                  textAnchor="end"
                />
              </g>
            );
          })()}

          {dimPlan.left.endEdge && (() => {
            const seg = dimPlan.left.endEdge;
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            return (
              <g className="pointer-events-none">
                <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#64748b" strokeWidth={0.85} />
                <line x1={ox - 3} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#64748b" strokeWidth={0.85} />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <CadDimText
                  x={leftDimX - 8}
                  y={(y1 + y2) / 2 + 4}
                  text={formatEdgeDimLabel(seg)}
                  fontSize={12}
                  color="#7dd3fc"
                  textAnchor="end"
                />
              </g>
            );
          })()}

          {visibleLeft.map((idx) => {
            const seg = dimPlan.left.steps[idx];
            const y1 = mapY(seg.from);
            const y2 = mapY(seg.to);
            if (y2 - y1 < 12) return null;
            const label = formatDimValue(seg.value, roundSymmetricInteger);
            return (
              <g key={`ls-${idx}`}>
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={leftDimX} y={y1} />
                <DimTick x={leftDimX} y={y2} />
                <CadDimText
                  x={leftDimX - 8}
                  y={(y1 + y2) / 2 + 4}
                  text={label}
                  fontSize={12}
                  color="#cbd5e1"
                  textAnchor="end"
                  onDblClickAction={onDblClickStep}
                  titleHint="Đúp chuột để mở nhanh cấu hình Chia lỗ"
                />
              </g>
            );
          })}
          {/* 7c. Dãy DIM cạnh Dưới (chỉ hiện khi Trên ≠ Dưới) */}
          {hasBottomHoleDim && dimPlan.bottom && (
            <>
              {dimPlan.bottom.startEdge && (() => {
                const seg = dimPlan.bottom.startEdge;
                const x1 = mapX(seg.from);
                const x2 = mapX(seg.to);
                const label = formatEdgeDimLabel(seg);
                const isOuter = dimPlan.bottom.role === 'outer';
                const yHole = mapY(drawing.outerH - drawing.holeEdgeOffset);
                return (
                  <g className="pointer-events-none">
                    <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={x2} y1={yHole + 4} x2={x2} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={isOuter ? x1 - 10 : x1} y1={botStepDimY} x2={x2} y2={botStepDimY} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <CadDimText
                      x={isOuter ? x1 - 13 : (x1 + x2) / 2}
                      y={isOuter ? botStepDimY + 4 : botStepDimY + 15}
                      text={label}
                      fontSize={12}
                      color="#7dd3fc"
                      textAnchor={isOuter ? 'end' : 'middle'}
                    />
                  </g>
                );
              })()}

              {dimPlan.bottom.endEdge && (() => {
                const seg = dimPlan.bottom.endEdge;
                const x1 = mapX(seg.from);
                const x2 = mapX(seg.to);
                const label = formatEdgeDimLabel(seg);
                const isOuter = dimPlan.bottom.role === 'outer';
                const yHole = mapY(drawing.outerH - drawing.holeEdgeOffset);
                return (
                  <g className="pointer-events-none">
                    <line x1={x1} y1={yHole + 4} x2={x1} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={x1} y1={botStepDimY} x2={isOuter ? x2 + 10 : x2} y2={botStepDimY} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <CadDimText
                      x={isOuter ? x2 + 13 : (x1 + x2) / 2}
                      y={isOuter ? botStepDimY + 4 : botStepDimY + 15}
                      text={label}
                      fontSize={12}
                      color="#7dd3fc"
                      textAnchor={isOuter ? 'start' : 'middle'}
                    />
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
                    <line x1={x1} y1={yHole + 4} x2={x1} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                    <line x1={x2} y1={yHole + 4} x2={x2} y2={botStepDimY + 4} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                    <line x1={x1} y1={botStepDimY} x2={x2} y2={botStepDimY} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={x1} y={botStepDimY} />
                    <DimTick x={x2} y={botStepDimY} />
                    <CadDimText
                      x={(x1 + x2) / 2}
                      y={botStepDimY + 15}
                      text={formatDimValue(seg.value, roundSymmetricInteger)}
                      fontSize={12}
                      color="#cbd5e1"
                      onDblClickAction={onDblClickStep}
                      titleHint="Đúp chuột để mở nhanh cấu hình Chia lỗ"
                    />
                  </g>
                );
              })}
            </>
          )}

          {/* 7d. Dãy DIM cạnh Phải (chỉ hiện khi Trái ≠ Phải) */}
          {hasRightHoleDim && dimPlan.right && (
            <>
              {dimPlan.right.startEdge && (() => {
                const seg = dimPlan.right.startEdge;
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g className="pointer-events-none">
                    <line x1={ox + drawW + 3} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={xHole + 3} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <CadDimText
                      x={rightHoleDimX + 8}
                      y={(y1 + y2) / 2 + 4}
                      text={formatEdgeDimLabel(seg)}
                      fontSize={12}
                      color="#7dd3fc"
                      textAnchor="start"
                    />
                  </g>
                );
              })()}

              {dimPlan.right.endEdge && (() => {
                const seg = dimPlan.right.endEdge;
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g className="pointer-events-none">
                    <line x1={xHole + 3} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={ox + drawW + 3} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#64748b" strokeWidth={0.85} />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <CadDimText
                      x={rightHoleDimX + 8}
                      y={(y1 + y2) / 2 + 4}
                      text={formatEdgeDimLabel(seg)}
                      fontSize={12}
                      color="#7dd3fc"
                      textAnchor="start"
                    />
                  </g>
                );
              })()}

              {visibleRight.map((idx) => {
                const seg = dimPlan.right!.steps[idx];
                const y1 = mapY(seg.from);
                const y2 = mapY(seg.to);
                if (y2 - y1 < 12) return null;
                const xHole = mapX(drawing.outerW - drawing.holeEdgeOffset);
                return (
                  <g key={`rs-${idx}`}>
                    <line x1={xHole + 4} y1={y1} x2={rightHoleDimX + 4} y2={y1} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                    <line x1={xHole + 4} y1={y2} x2={rightHoleDimX + 4} y2={y2} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                    <line x1={rightHoleDimX} y1={y1} x2={rightHoleDimX} y2={y2} stroke="#38bdf8" strokeWidth={1} />
                    <DimTick x={rightHoleDimX} y={y1} />
                    <DimTick x={rightHoleDimX} y={y2} />
                    <CadDimText
                      x={rightHoleDimX + 8}
                      y={(y1 + y2) / 2 + 4}
                      text={formatDimValue(seg.value, roundSymmetricInteger)}
                      fontSize={12}
                      color="#cbd5e1"
                      textAnchor="start"
                      onDblClickAction={onDblClickStep}
                      titleHint="Đúp chuột để mở nhanh cấu hình Chia lỗ"
                    />
                  </g>
                );
              })}
            </>
          )}
        </g>
      )}
    </g>
  );
};

const CircularCadSvg: React.FC<{
  drawing: CircularPunchDrawing;
  onEditDim: (field: InlineDimField, clientX: number, clientY: number) => void;
}> = ({ drawing, onEditDim }) => {
  const boxW = 920;
  const boxH = 600;
  const padTop = 64;
  const padBottom = 64;
  const padSide = 100;
  const avail = Math.min(boxW - 2 * padSide, boxH - padTop - padBottom);
  const scale = avail / Math.max(1, drawing.dOut);

  const cx = boxW / 2;
  const cy = padTop + (boxH - padTop - padBottom) / 2;
  const mapX = (x: number) => cx + x * scale;
  const mapY = (y: number) => cy - y * scale;

  const rOut = (drawing.dOut / 2) * scale;
  const rIn = (drawing.dIn / 2) * scale;
  const rBcd = (drawing.bcd / 2) * scale;

  return (
    <g>
      {/* Trục tâm */}
      <line x1={cx - rOut - 24} y1={cy} x2={cx + rOut + 24} y2={cy} stroke="#475569" strokeWidth={1} strokeDasharray="12 4 2 4" />
      <line x1={cx} y1={cy - rOut - 24} x2={cx} y2={cy + rOut + 24} stroke="#475569" strokeWidth={1} strokeDasharray="12 4 2 4" />

      {/* Biên vành & khớp Lego */}
      {drawing.assembledContours.map((poly, idx) => (
        <path
          key={idx}
          data-ctx-target="body"
          d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
          fill={
            drawing.segments === 1
              ? idx === 0
                ? 'rgba(56, 189, 248, 0.08)'
                : '#1E242B'
              : idx % 2 === 0
                ? 'rgba(56, 189, 248, 0.08)'
                : 'rgba(148, 163, 184, 0.12)'
          }
          stroke="#f8fafc"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          className="cursor-pointer"
        />
      ))}

      {/* Vòng lỗ & Lỗ đột */}
      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <>
          <circle
            data-ctx-target="hole"
            cx={cx}
            cy={cy}
            r={rBcd}
            fill="none"
            stroke="#22d3ee"
            strokeOpacity={0.65}
            strokeWidth={1}
            strokeDasharray="10 4 2 4"
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer"
          />
          {drawing.holes.map((h, i) => (
            <CadHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* Dim D_out (đúp chuột để sửa bản vành) */}
      <g>
        <line x1={cx - rOut} y1={cy} x2={cx - rOut} y2={cy - rOut - 28} stroke="#64748b" strokeWidth={0.85} strokeDasharray="3 2" />
        <line x1={cx + rOut} y1={cy} x2={cx + rOut} y2={cy - rOut - 28} stroke="#64748b" strokeWidth={0.85} strokeDasharray="3 2" />
        <line x1={cx - rOut} y1={cy - rOut - 22} x2={cx + rOut} y2={cy - rOut - 22} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={cx - rOut} y={cy - rOut - 22} />
        <DimTick x={cx + rOut} y={cy - rOut - 22} />
        <CadDimText
          x={cx}
          y={cy - rOut - 29}
          text={`Ø ngoài ${formatCleanNumber(drawing.dOut)}`}
          fontSize={14}
          color="#f8fafc"
          editField="rimWidth"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa nhanh Rộng vành (Ø ngoài)"
        />
      </g>

      {/* Dim D_in (đúp chuột để sửa) */}
      <g>
        <line x1={cx - rIn} y1={cy + 24} x2={cx + rIn} y2={cy + 24} stroke="#38bdf8" strokeWidth={1.15} strokeDasharray="4 3" />
        <DimTick x={cx - rIn} y={cy + 24} />
        <DimTick x={cx + rIn} y={cy + 24} />
        <CadDimText
          x={cx}
          y={cy + 16}
          text={`Ø trong ${formatCleanNumber(drawing.dIn)}`}
          fontSize={13.5}
          color="#7dd3fc"
          editField="dIn"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa Đường kính trong"
        />
      </g>

      {/* Dim Đường kính vòng lỗ (đúp chuột để sửa BCD) */}
      {drawing.holesEnabled && drawing.holeCount > 0 && (
        <g>
          <line x1={cx - rBcd} y1={cy} x2={cx - rBcd} y2={cy + rOut + 24} stroke="#64748b" strokeWidth={0.85} strokeDasharray="3 2" />
          <line x1={cx + rBcd} y1={cy} x2={cx + rBcd} y2={cy + rOut + 24} stroke="#64748b" strokeWidth={0.85} strokeDasharray="3 2" />
          <line x1={cx - rBcd} y1={cy + rOut + 18} x2={cx + rBcd} y2={cy + rOut + 18} stroke="#22d3ee" strokeWidth={1.15} />
          <DimTick x={cx - rBcd} y={cy + rOut + 18} color="#22d3ee" />
          <DimTick x={cx + rBcd} y={cy + rOut + 18} color="#22d3ee" />
          <CadDimText
            x={cx}
            y={cy + rOut + 36}
            text={`ĐK vòng lỗ Ø${formatCleanNumber(drawing.bcd)} · ${drawing.holeCount} lỗ × ${formatCleanNumber(drawing.holeStepDeg, 1)}°`}
            fontSize={13}
            color="#67e8f9"
            editField="bcd"
            onEditDim={onEditDim}
            titleHint="Đúp chuột để sửa ĐK vòng lỗ (BCD)"
          />
        </g>
      )}
    </g>
  );
};

const AccessoryCadSvg: React.FC<{
  drawing: AccessoryPunchDrawing;
  onEditDim: (field: InlineDimField, clientX: number, clientY: number) => void;
}> = ({ drawing, onEditDim }) => {
  const rivets = drawing.tailRivetHoles ?? [];
  const hasTailRivets = rivets.length > 0;
  const boxW = 920;
  const boxH = 600;
  const padTop = 68;
  const padBottom = hasTailRivets ? 68 : 46;
  const padSide = 180;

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
  const leftDimX = ox - 40;
  const rightDimX = ox + drawW + 64;
  const kcDimX = ox + drawW + 24;

  let accY = 0;
  const rivetXs = hasTailRivets ? Array.from(new Set(rivets.map((r) => r.cx))).sort((a, b) => a - b) : [];
  const rivetBounds = hasTailRivets ? [0, ...rivetXs, drawing.width] : [];
  const botDimY = oy + drawH + 26;

  return (
    <g>
      {/* Biên phôi */}
      <path
        data-ctx-target="body"
        d={polylineToSvgPath(drawing.contour, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
        fill="rgba(56, 189, 248, 0.08)"
        stroke="#f8fafc"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        className="cursor-pointer"
      />

      {/* Đường chấn cam */}
      {drawing.bendYs.map((by, bi) => (
        <line
          key={bi}
          x1={mapX(0)}
          y1={mapY(by)}
          x2={mapX(drawing.width)}
          y2={mapY(by)}
          stroke="#fb923c"
          strokeWidth={1.4}
          strokeDasharray="8 4"
          vectorEffect="non-scaling-stroke"
        />
      ))}

      {/* Lỗ treo chính 1:1 */}
      {drawing.holesEnabled &&
        drawing.holes.map((h, hi) => (
          <g key={hi} data-ctx-target="hole" className="cursor-pointer">
            <path
              d={polylineToSvgPath(h, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
              fill="transparent"
              stroke="transparent"
              strokeWidth={14}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={polylineToSvgPath(h, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
              fill="#1E242B"
              stroke="#facc15"
              strokeWidth={1.1}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}

      {/* Lỗ đinh tán cánh ôm (Tai Treo tùy chọn) */}
      {hasTailRivets &&
        rivets.map((rv, ri) => {
          const px = mapX(rv.cx);
          const py = mapY(rv.cy);
          const r = Math.max(0.8, (rv.diameter / 2) * scale);
          const cr = r + Math.max(2.5, r * 0.45);
          return (
            <g key={`rv-${ri}`} data-ctx-target="hole" className="cursor-pointer">
              <circle cx={px} cy={py} r={Math.max(10, r + 6)} fill="transparent" />
              <circle
                cx={px}
                cy={py}
                r={r}
                fill="#1E242B"
                stroke="#34d399"
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
              />
              <line x1={px - cr} y1={py} x2={px + cr} y2={py} stroke="#34d399" strokeWidth={0.75} strokeOpacity={0.75} vectorEffect="non-scaling-stroke" />
              <line x1={px} y1={py - cr} x2={px} y2={py + cr} stroke="#34d399" strokeWidth={0.75} strokeOpacity={0.75} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}

      {/* Dim W ở trên (đúp chuột để sửa W_tai) */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={oy - 30} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={oy - 30} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={oy - 24} x2={ox + drawW} y2={oy - 24} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={ox} y={oy - 24} />
        <DimTick x={ox + drawW} y={oy - 24} />
        <CadDimText
          x={ox + drawW / 2}
          y={oy - 31}
          text={`W = ${formatCleanNumber(drawing.width)}`}
          fontSize={14}
          color="#f8fafc"
          editField="W_tai"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa bề rộng tai W"
        />
      </g>

      {/* Dim tổng dài bên phải */}
      <g className="pointer-events-none">
        <line x1={ox + drawW + 3} y1={oy} x2={rightDimX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={rightDimX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={rightDimX} y1={oy} x2={rightDimX} y2={oy + drawH} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={rightDimX} y={oy} />
        <DimTick x={rightDimX} y={oy + drawH} />
        <CadDimText
          x={rightDimX + 9}
          y={oy + drawH / 2 + 5}
          text={formatCleanNumber(drawing.totalLength)}
          fontSize={14}
          color="#f8fafc"
          textAnchor="start"
        />
      </g>

      {/* Dim kc_dinh (đúp chuột để sửa) */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <g>
          <line x1={ox + drawW + 3} y1={mapY(drawing.holeCenterY)} x2={kcDimX + 5} y2={mapY(drawing.holeCenterY)} stroke="#22d3ee" strokeWidth={0.9} />
          <line x1={kcDimX} y1={oy} x2={kcDimX} y2={mapY(drawing.holeCenterY)} stroke="#22d3ee" strokeWidth={1.1} />
          <DimTick x={kcDimX} y={oy} color="#22d3ee" />
          <DimTick x={kcDimX} y={mapY(drawing.holeCenterY)} color="#22d3ee" />
          <CadDimText
            x={kcDimX + 7}
            y={(oy + mapY(drawing.holeCenterY)) / 2 + 4}
            text={formatCleanNumber(drawing.kcDinh)}
            fontSize={12.5}
            color="#67e8f9"
            textAnchor="start"
            editField="kcDinh"
            onEditDim={onEditDim}
            titleHint="Đúp chuột để sửa khoảng cách đỉnh lỗ kcDinh"
          />
        </g>
      )}

      {/* Dim hàng lỗ đinh tán cánh ôm */}
      {hasTailRivets && typeof drawing.tailRivetY === 'number' && (
        <g className="pointer-events-none">
          <line x1={ox + drawW + 3} y1={mapY(drawing.tailRivetY)} x2={kcDimX + 5} y2={mapY(drawing.tailRivetY)} stroke="#34d399" strokeWidth={0.9} />
          <line x1={kcDimX} y1={mapY(drawing.tailRivetY)} x2={kcDimX} y2={oy + drawH} stroke="#34d399" strokeWidth={1.1} />
          <DimTick x={kcDimX} y={mapY(drawing.tailRivetY)} color="#34d399" />
          <DimTick x={kcDimX} y={oy + drawH} color="#34d399" />
          <CadDimText
            x={kcDimX + 7}
            y={(mapY(drawing.tailRivetY) + oy + drawH) / 2 + 4}
            text={formatCleanNumber(drawing.tailRivetY, 1)}
            fontSize={12}
            color="#6ee7b7"
            textAnchor="start"
          />

          {rivetBounds.slice(0, -1).map((a, idx) => {
            const b = rivetBounds[idx + 1];
            if (b - a <= 0.2) return null;
            const x1 = mapX(a);
            const x2 = mapX(b);
            return (
              <g key={`rv-dim-${idx}`}>
                <line x1={x1} y1={oy + drawH + 3} x2={x1} y2={botDimY + 5} stroke="#34d399" strokeWidth={0.85} opacity={0.85} />
                <line x1={x2} y1={oy + drawH + 3} x2={x2} y2={botDimY + 5} stroke="#34d399" strokeWidth={0.85} opacity={0.85} />
                <line x1={x1} y1={botDimY} x2={x2} y2={botDimY} stroke="#34d399" strokeWidth={1.05} />
                <DimTick x={x1} y={botDimY} color="#34d399" />
                <DimTick x={x2} y={botDimY} color="#34d399" />
                <CadDimText
                  x={(x1 + x2) / 2}
                  y={botDimY + 15}
                  text={formatCleanNumber(b - a, 1)}
                  fontSize={11.5}
                  color="#6ee7b7"
                />
              </g>
            );
          })}
        </g>
      )}

      {/* Dim từng đoạn L1 / L2 / L3 bên trái (đều sửa nhanh bằng đúp chuột) */}
      {drawing.segments.map((seg, idx) => {
        const yBot = mapY(accY);
        const yTop = mapY(accY + seg.length);
        accY += seg.length;
        const f: InlineDimField | undefined =
          seg.label === 'L1' ? 'L1' : seg.label === 'L2' ? 'L2' : seg.label === 'L3' ? 'L3' : undefined;
        return (
          <g key={idx}>
            <line x1={ox - 3} y1={yBot} x2={leftDimX - 4} y2={yBot} stroke="#64748b" strokeWidth={0.9} />
            <line x1={ox - 3} y1={yTop} x2={leftDimX - 4} y2={yTop} stroke="#64748b" strokeWidth={0.9} />
            <line x1={leftDimX} y1={yTop} x2={leftDimX} y2={yBot} stroke="#38bdf8" strokeWidth={1.1} />
            <DimTick x={leftDimX} y={yTop} />
            <DimTick x={leftDimX} y={yBot} />
            <CadDimText
              x={leftDimX - 9}
              y={(yTop + yBot) / 2 + 4}
              text={`${seg.label} = ${formatCleanNumber(seg.length)}`}
              fontSize={13}
              color="#cbd5e1"
              textAnchor="end"
              editField={f}
              onEditDim={onEditDim}
              titleHint={f ? `Đúp chuột để sửa ${seg.label}` : undefined}
            />
          </g>
        );
      })}
    </g>
  );
};

const StandaloneBarCadSvg: React.FC<{
  drawing: StandaloneBarPunchDrawing;
  roundSymmetricInteger: boolean;
  onEditDim: (field: InlineDimField, clientX: number, clientY: number) => void;
  onDblClickStep: () => void;
}> = ({ drawing, roundSymmetricInteger, onEditDim, onDblClickStep }) => {
  const boxW = 920;
  const boxH = 600;
  const padLeft = 100;
  const padRight = 130;
  const padTop = 120;
  const padBottom = 140;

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
  const totalTopY = oy - 48;
  const rightDimX = ox + drawW + 34;
  const botDimY = oy + drawH + 34;

  const stepXs = drawing.holeXs;
  const visibleStepIndices = selectVisibleStepIndices(
    Math.max(0, stepXs.length - 1),
    5,
  );
  const rivetY = drawing.lipG + drawing.wingB + drawing.wingA / 2;

  return (
    <g>
      {/* 1. Biên phôi phẳng (nét trắng AutoCAD, có đủ vát đầu / khấu tự do / khấu chấn) */}
      <path
        data-ctx-target="body"
        d={contourPath}
        fill="rgba(56, 189, 248, 0.08)"
        stroke="#f8fafc"
        strokeWidth={1.6}
        vectorEffect="non-scaling-stroke"
        className="cursor-pointer"
      />

      {/* 2. Đường chấn tham khảo (nét đứt cam) */}
      {drawing.bendGuides.map((g, gi) => (
        <g key={`bg-${gi}`} className="pointer-events-none">
          <line
            x1={mapX(g.x1)}
            y1={mapY(g.y1)}
            x2={mapX(g.x2)}
            y2={mapY(g.y2)}
            stroke="#f59e0b"
            strokeWidth={1.1}
            strokeDasharray="7 4"
            strokeOpacity={0.85}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}

      {/* 3. Đường tim lỗ bulong & các lỗ bulong 1:1 */}
      {drawing.holesEnabled && drawing.holes.length > 0 && (
        <>
          <line
            data-ctx-target="hole"
            x1={ox}
            y1={mapY(holeLineY)}
            x2={ox + drawW}
            y2={mapY(holeLineY)}
            stroke="#22d3ee"
            strokeOpacity={0.55}
            strokeWidth={0.9}
            strokeDasharray="10 4 2 4"
            vectorEffect="non-scaling-stroke"
            className="cursor-pointer"
          />
          {drawing.holes.map((h, i) => (
            <CadHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
          ))}
        </>
      )}

      {/* 4. Lỗ đinh tán Ø4 dọc cánh ôm A (nếu chọn Tán đinh) */}
      {drawing.rivetXs.length > 0 &&
        drawing.rivetXs.map((rx, ri) => {
          const px = mapX(rx);
          const py = mapY(rivetY);
          const r = Math.max(1.2, (drawing.rivetDiameter / 2) * scale);
          return (
            <circle
              key={`rv-${ri}`}
              cx={px}
              cy={py}
              r={r}
              fill="#1E242B"
              stroke="#34d399"
              strokeWidth={1.0}
              vectorEffect="non-scaling-stroke"
              className="pointer-events-none"
            />
          );
        })}

      {/* 5. DIM tổng chiều dài phôi L (đúp chuột để sửa nhanh) */}
      <g>
        <line x1={ox} y1={oy - 4} x2={ox} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 4} x2={ox + drawW} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={totalTopY} x2={ox + drawW} y2={totalTopY} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={ox} y={totalTopY} />
        <DimTick x={ox + drawW} y={totalTopY} />
        <CadDimText
          x={ox + drawW / 2}
          y={totalTopY - 8}
          text={`L = ${formatCleanNumber(drawing.L)} mm`}
          fontSize={14.5}
          color="#f8fafc"
          editField="L"
          onEditDim={onEditDim}
          titleHint="Đúp chuột để sửa nhanh chiều dài phôi L"
        />
      </g>

      {/* 6. DIM tổng khổ phẳng (phải) + nhãn cánh A/B/G (trái) */}
      <g className="pointer-events-none">
        <line x1={ox + drawW + 4} y1={oy} x2={rightDimX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 4} y1={oy + drawH} x2={rightDimX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={rightDimX} y1={oy} x2={rightDimX} y2={oy + drawH} stroke="#38bdf8" strokeWidth={1.15} />
        <DimTick x={rightDimX} y={oy} />
        <DimTick x={rightDimX} y={oy + drawH} />
        <CadDimText
          x={rightDimX + 9}
          y={oy + drawH / 2 + 5}
          text={`${formatCleanNumber(drawing.blankHeight)}`}
          fontSize={13.5}
          color="#7dd3fc"
          textAnchor="start"
        />
        <text
          x={ox - 12}
          y={mapY(drawing.lipG + drawing.wingB + drawing.wingA / 2) + 4}
          textAnchor="end"
          fontSize={11.5}
          fontWeight={600}
          fill="#94a3b8"
        >
          A={formatCleanNumber(drawing.wingA)}
        </text>
        <text
          x={ox - 12}
          y={mapY(drawing.lipG + drawing.wingB / 2) + 4}
          textAnchor="end"
          fontSize={11.5}
          fontWeight={600}
          fill="#fde047"
        >
          B={formatCleanNumber(drawing.wingB)}
        </text>
        {drawing.barShape === 'u' && drawing.lipG > 0 && (
          <text
            x={ox - 12}
            y={mapY(drawing.lipG / 2) + 4}
            textAnchor="end"
            fontSize={11}
            fontWeight={600}
            fill="#fb923c"
          >
            G={formatCleanNumber(drawing.lipG)}
          </text>
        )}
      </g>

      {/* 7. Chuỗi DIM khoảng cách lỗ bên dưới */}
      {drawing.holesEnabled && stepXs.length > 0 && (
        <g>
          {/* Khoảng mép trái -> lỗ 1 */}
          {stepXs[0] > 0.5 && (
            <g className="pointer-events-none">
              <line x1={ox} y1={oy + drawH + 4} x2={ox} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.85} />
              <line x1={mapX(stepXs[0])} y1={mapY(holeLineY) + 4} x2={mapX(stepXs[0])} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.85} />
              <line x1={ox} y1={botDimY} x2={mapX(stepXs[0])} y2={botDimY} stroke="#38bdf8" strokeWidth={1} />
              <DimTick x={ox} y={botDimY} />
              <DimTick x={mapX(stepXs[0])} y={botDimY} />
              <CadDimText
                x={(ox + mapX(stepXs[0])) / 2}
                y={botDimY + 18}
                text={formatDimValue(stepXs[0], roundSymmetricInteger)}
                fontSize={12}
                color="#7dd3fc"
              />
            </g>
          )}

          {/* Các bước lỗ giữa */}
          {visibleStepIndices.map((idx) => {
            const x1 = mapX(stepXs[idx]);
            const x2 = mapX(stepXs[idx + 1]);
            const val = stepXs[idx + 1] - stepXs[idx];
            if (x2 - x1 < 14) return null;
            return (
              <g key={`bs-${idx}`}>
                <line x1={x1} y1={mapY(holeLineY) + 4} x2={x1} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x2} y1={mapY(holeLineY) + 4} x2={x2} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.8} strokeDasharray="3 2" />
                <line x1={x1} y1={botDimY} x2={x2} y2={botDimY} stroke="#38bdf8" strokeWidth={1} />
                <DimTick x={x1} y={botDimY} />
                <DimTick x={x2} y={botDimY} />
                <CadDimText
                  x={(x1 + x2) / 2}
                  y={botDimY + 18}
                  text={formatDimValue(val, roundSymmetricInteger)}
                  fontSize={12}
                  color="#cbd5e1"
                  onDblClickAction={onDblClickStep}
                  titleHint="Đúp chuột để mở nhanh cấu hình Chia lỗ"
                />
              </g>
            );
          })}

          {/* Khoảng lỗ cuối -> mép phải */}
          {drawing.L - stepXs[stepXs.length - 1] > 0.5 && (
            <g className="pointer-events-none">
              <line x1={mapX(stepXs[stepXs.length - 1])} y1={mapY(holeLineY) + 4} x2={mapX(stepXs[stepXs.length - 1])} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.85} />
              <line x1={ox + drawW} y1={oy + drawH + 4} x2={ox + drawW} y2={botDimY + 5} stroke="#64748b" strokeWidth={0.85} />
              <line x1={mapX(stepXs[stepXs.length - 1])} y1={botDimY} x2={ox + drawW} y2={botDimY} stroke="#38bdf8" strokeWidth={1} />
              <DimTick x={mapX(stepXs[stepXs.length - 1])} y={botDimY} />
              <DimTick x={ox + drawW} y={botDimY} />
              <CadDimText
                x={(mapX(stepXs[stepXs.length - 1]) + ox + drawW) / 2}
                y={botDimY + 18}
                text={formatDimValue(drawing.L - stepXs[stepXs.length - 1], roundSymmetricInteger)}
                fontSize={12}
                color="#7dd3fc"
              />
            </g>
          )}
        </g>
      )}

      {/* 8. Tóm tắt vát đầu / khấu tự do / tán đinh */}
      {(drawing.chamferSummary || drawing.notchSummary || drawing.rivetSummary) && (
        <text
          x={ox}
          y={oy + drawH + 86}
          fontSize={12}
          fill="#94a3b8"
          className="pointer-events-none"
        >
          {[drawing.chamferSummary, drawing.notchSummary, drawing.rivetSummary]
            .filter(Boolean)
            .join('  ·  ')}
        </text>
      )}
    </g>
  );
};

export const Cad2DViewport: React.FC<Cad2DViewportProps> = ({
  lsx,
  activeItem,
  computed,
  roundSymmetricInteger,
  fitSignal = 0,
  compactTile = false,
  interactionEnabled = true,
  multiViewSlot,
  onUpdateParams,
  onContextMenuTarget,
  onOpenPopover,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [inlineEdit, setInlineEdit] = useState<InlineDimEditState | null>(null);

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

  const handleFit = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    if (fitSignal > 0) handleFit();
  }, [fitSignal]);

  const boxW = 920;
  const boxH = 600;

  const hudHoleLines = useMemo(() => {
    const effectiveLsx = (activeItem.meta.lsx ?? lsx).trim();
    const lines = computed.infoLines(effectiveLsx, activeItem.meta);
    return lines.filter(
      (l) =>
        l.label === 'Thanh dài:' ||
        l.label === 'Thanh ngắn:' ||
        l.label === 'Lỗ:' ||
        l.label === 'Lỗ đột:' ||
        l.label === 'Lỗ treo:' ||
        l.label === 'Lỗ cánh ôm:' ||
        l.label === 'Chia lỗ:' ||
        l.label === 'Vát / Khấu:',
    );
  }, [computed, activeItem, lsx]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (inlineEdit) return;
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
        boxW / Math.max(1, rect.width),
        boxH / Math.max(1, rect.height),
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
      boxW / Math.max(1, rect.width),
      boxH / Math.max(1, rect.height),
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

  const openInlineDimEditor = (field: InlineDimField, clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const relX = Math.max(95, Math.min(rect.width - 150, clientX - rect.left));
    const relY = Math.max(44, Math.min(rect.height - 60, clientY - rect.top));

    if (field === 'L' && activeItem.flangeType === 'thanh-v-u') {
      const p = activeItem.params as ThanhVUParams;
      setInlineEdit({
        field: 'L',
        label: 'Chiều dài phôi L (mm)',
        currentValue: p.L,
        screenX: relX,
        screenY: relY,
      });
    } else if (field === 'L' || field === 'W') {
      const p = activeItem.params as BichVParams;
      setInlineEdit({
        field,
        label: field === 'L' ? 'Chiều dài L (mm)' : 'Chiều rộng W (mm)',
        currentValue: field === 'L' ? p.L : p.W,
        screenX: relX,
        screenY: relY,
      });
    } else if (field === 'dIn' || field === 'rimWidth' || field === 'bcd') {
      const p = activeItem.params as VanhVTronParams;
      setInlineEdit({
        field,
        label:
          field === 'dIn'
            ? 'ĐK trong Ø (mm)'
            : field === 'rimWidth'
              ? 'Bản vành (mm)'
              : 'ĐK vòng lỗ BCD (mm)',
        currentValue:
          field === 'dIn'
            ? p.dIn
            : field === 'rimWidth'
              ? p.rimWidth
              : (p.bcd ?? p.dIn + p.rimWidth),
        screenX: relX,
        screenY: relY,
      });
    } else if (field === 'L1' || field === 'L2' || field === 'L3' || field === 'kcDinh' || field === 'W_tai') {
      const p = activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
      const isUShape =
        activeItem.flangeType === 'tai-treo-u' ||
        (activeItem.flangeType === 'tai-treo-tuy-chon' && (p as TaiTreoTuyChonParams).baseShape === 'u');
      let label = 'Phần lỗ L1 (mm)';
      let currentValue = p.L1;
      if (field === 'L2') {
        label = isUShape ? 'Cổ giữa L2 (mm)' : 'Cánh ôm / Đuôi L2 (mm)';
        currentValue = p.L2;
      } else if (field === 'L3' && 'L3' in p) {
        label = 'Cánh ôm L3 (mm)';
        currentValue = p.L3;
      } else if (field === 'kcDinh') {
        label = 'Cách đỉnh lỗ kcDinh (mm)';
        currentValue =
          p.kcDinh ??
          (computed.punchDrawing.kind === 'accessory' ? computed.punchDrawing.kcDinh : p.L1 / 2);
      } else if (field === 'W_tai') {
        label = 'Rộng tai W (mm)';
        currentValue = p.W;
      }
      setInlineEdit({
        field,
        label,
        currentValue,
        screenX: relX,
        screenY: relY,
      });
    }
  };

  const commitInlineEdit = (val: number | null) => {
    if (!inlineEdit) return;
    if (val !== null && Number.isFinite(val)) {
      if (inlineEdit.field === 'L' && activeItem.flangeType === 'thanh-v-u') {
        const p = activeItem.params as ThanhVUParams;
        onUpdateParams({
          ...p,
          L: Math.max(40, Math.min(12000, val)),
        });
      } else if (inlineEdit.field === 'L' || inlineEdit.field === 'W') {
        const p = activeItem.params as BichVParams;
        onUpdateParams({
          ...p,
          [inlineEdit.field]: Math.max(80, Math.min(12000, val)),
        });
      } else if (inlineEdit.field === 'dIn') {
        const p = activeItem.params as VanhVTronParams;
        onUpdateParams({ ...p, dIn: Math.max(50, Math.min(5000, val)) });
      } else if (inlineEdit.field === 'rimWidth') {
        const p = activeItem.params as VanhVTronParams;
        onUpdateParams({ ...p, rimWidth: Math.max(15, Math.min(300, val)) });
      } else if (inlineEdit.field === 'bcd') {
        const p = activeItem.params as VanhVTronParams;
        const maxBcd = Math.max(p.dIn + 6, p.dIn + 2 * p.rimWidth - 6);
        onUpdateParams({ ...p, bcd: Math.max(p.dIn + 6, Math.min(maxBcd, val)) });
      } else if (inlineEdit.field === 'L1') {
        const p = activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        onUpdateParams({ ...p, L1: Math.max(10, Math.min(500, val)) });
      } else if (inlineEdit.field === 'L2') {
        const p = activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        const isUShape =
          activeItem.flangeType === 'tai-treo-u' ||
          (activeItem.flangeType === 'tai-treo-tuy-chon' && (p as TaiTreoTuyChonParams).baseShape === 'u');
        const minL2 = isUShape ? 2 : 10;
        onUpdateParams({ ...p, L2: Math.max(minL2, Math.min(500, val)) });
      } else if (inlineEdit.field === 'L3') {
        const p = activeItem.params as TaiTreoUParams | TaiTreoTuyChonParams;
        if ('L3' in p) {
          onUpdateParams({ ...p, L3: Math.max(10, Math.min(500, val)) });
        }
      } else if (inlineEdit.field === 'kcDinh') {
        const p = activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        onUpdateParams({ ...p, kcDinh: Math.max(5, Math.min(Math.max(5, p.L1 - 5), val)) });
      } else if (inlineEdit.field === 'W_tai') {
        const p = activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        onUpdateParams({ ...p, W: Math.max(12, Math.min(300, val)) });
      }
    }
    setInlineEdit(null);
  };

  const handleDblClickStep = () => {
    if (computed.punchDrawing.kind === 'rect' || computed.punchDrawing.kind === 'bar') {
      const rp = activeItem.params as BichVParams | ThanhVUParams;
      onOpenPopover(rp.holes.mode === 'custom' ? 'customHole' : 'holes');
    } else {
      onOpenPopover('holes');
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#1E242B] select-none"
      onContextMenu={(e) => {
        e.preventDefault();
        const start = rightDownPos.current;
        const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) : 0;
        rightDownPos.current = null;
        if (moved >= 6) return;

        const el = e.target as Element | null;
        const hitTarget = el?.closest('[data-ctx-target]')?.getAttribute('data-ctx-target');
        const hitEdgeRaw = el?.closest('[data-ctx-edge]')?.getAttribute('data-ctx-edge');
        const hitEdge: RectEdgeKey | undefined =
          hitEdgeRaw === 'top' ||
          hitEdgeRaw === 'bottom' ||
          hitEdgeRaw === 'left' ||
          hitEdgeRaw === 'right'
            ? hitEdgeRaw
            : undefined;
        const target: ContextTargetKind =
          hitTarget === 'hole' ? 'hole' : hitTarget === 'body' ? 'body' : 'canvas';
        onContextMenuTarget(e.clientX, e.clientY, target, hitEdge);
      }}
      onDoubleClick={(e) => {
        const el = e.target as Element | null;
        const dimEl = el?.closest('[data-dim-edit]');
        if (dimEl) {
          const field = dimEl.getAttribute('data-dim-edit') as InlineDimField | null;
          if (field) {
            openInlineDimEditor(field, e.clientX, e.clientY);
            return;
          }
        }
        const ctxTarget = el?.closest('[data-ctx-target]')?.getAttribute('data-ctx-target');
        if (ctxTarget === 'hole') {
          onOpenPopover('holes');
          return;
        }
        if (ctxTarget === 'body') {
          onOpenPopover('spec');
          return;
        }
        handleFit();
      }}
    >
      {/* Khung vẽ Model Space toàn màn hình (luôn bật lưới) */}
      <svg
        className={`h-full w-full ${
          interactionEnabled ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        }`}
        viewBox={`0 0 ${boxW} ${boxH}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      >
        <defs>
          <pattern id="cad-grid-minor" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#252D37" strokeWidth="0.7" />
          </pattern>
          <pattern id="cad-grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
            <rect width="100" height="100" fill="url(#cad-grid-minor)" />
            <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#2D3744" strokeWidth="1" />
          </pattern>
        </defs>

        <rect x={-2000} y={-2000} width={6000} height={5000} fill="url(#cad-grid-major)" />

        <g
          style={isPanning ? { transition: 'none' } : undefined}
          transform={`translate(${boxW / 2 + pan.x}, ${boxH / 2 + pan.y}) scale(${zoom}) translate(${-boxW / 2}, ${-boxH / 2})`}
        >
          {computed.punchDrawing.kind === 'rect' ? (
            <RectCadSvg
              drawing={computed.punchDrawing}
              roundSymmetricInteger={roundSymmetricInteger}
              onEditDim={openInlineDimEditor}
              onDblClickStep={handleDblClickStep}
            />
          ) : computed.punchDrawing.kind === 'bar' ? (
            <StandaloneBarCadSvg
              drawing={computed.punchDrawing}
              roundSymmetricInteger={roundSymmetricInteger}
              onEditDim={openInlineDimEditor}
              onDblClickStep={handleDblClickStep}
            />
          ) : computed.punchDrawing.kind === 'circular' ? (
            <CircularCadSvg drawing={computed.punchDrawing} onEditDim={openInlineDimEditor} />
          ) : (
            <AccessoryCadSvg drawing={computed.punchDrawing} onEditDim={openInlineDimEditor} />
          )}
        </g>
      </svg>

      {/* Cụm Multi-View góc trên phải */}
      {!compactTile && multiViewSlot && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute right-3 top-3 z-20"
        >
          {multiViewSlot}
        </div>
      )}

      {/* HUD Góc trên trái: thông số & đếm lỗ Cách B + cảnh báo lỗi nếu có */}
      {!compactTile && (
        <div className="pointer-events-none absolute left-3 top-3 flex max-w-md flex-col gap-1.5">
          <div className="rounded-lg border border-slate-700/80 bg-[#151A21]/88 px-3 py-2 text-[11px] text-slate-200 shadow-lg backdrop-blur-xs">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-sky-300">
              <span>{computed.summary.title}</span>
              {activeItem.meta.lsx?.trim() && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                  LSX {activeItem.meta.lsx.trim()}
                </span>
              )}
              {activeItem.meta.itemNo.trim() && (
                <span className="rounded bg-sky-900/70 px-1.5 py-0.5 text-[10px] text-sky-200">
                  Số mục {activeItem.meta.itemNo.trim()} · SL {activeItem.meta.quantity}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] font-medium text-slate-300 tabular-nums">
              {computed.summary.primaryDims}
            </div>
            {hudHoleLines.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-slate-700/70 pt-1 text-[11px] text-amber-200/95">
                {hudHoleLines.map((line, i) => (
                  <span key={i}>
                    <strong className="text-slate-400">{line.label}</strong> {line.value}
                  </span>
                ))}
              </div>
            )}
          </div>

          {computed.messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold shadow-md ${
                msg.severity === 'error'
                  ? 'border-red-500/80 bg-red-950/92 text-red-100'
                  : msg.severity === 'warning'
                    ? 'border-amber-500/70 bg-amber-950/90 text-amber-100'
                    : 'border-sky-500/60 bg-slate-900/90 text-sky-200'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{msg.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Ô nhập nổi sửa trực tiếp khi Đúp chuột vào số Dim */}
      {inlineEdit && (
        <div
          style={{ left: inlineEdit.screenX - 65, top: inlineEdit.screenY - 26 }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute z-40 flex items-center gap-1.5 rounded-lg border border-sky-400 bg-slate-900 px-2.5 py-1.5 shadow-2xl"
        >
          <span className="text-[10.5px] font-medium text-sky-300">{inlineEdit.label}:</span>
          <NumericDraftInput
            autoFocus
            value={inlineEdit.currentValue}
            min={2}
            max={12000}
            ariaLabel={inlineEdit.label}
            onCommit={commitInlineEdit}
            onCancel={() => setInlineEdit(null)}
            className="w-20 rounded border border-sky-500 bg-slate-800 px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setInlineEdit(null)}
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            Hủy
          </button>
        </div>
      )}

      {/* Gợi ý thao tác gọn góc dưới trái */}
      {!compactTile && (
        <div className="pointer-events-none absolute bottom-2.5 left-3 hidden flex-wrap items-center gap-2 rounded-md border border-slate-700/70 bg-[#151A21]/85 px-2.5 py-1 text-[10.5px] text-slate-400 sm:flex">
          <span>Kéo: Di chuyển</span>
          <span>·</span>
          <span>Cuộn: Zoom</span>
          <span>·</span>
          <span className="text-amber-300">Đúp chuột số Dim: Sửa nhanh</span>
          <span>·</span>
          <span>Đúp chuột nền: Fit</span>
          <span>·</span>
          <span className="text-sky-300">Chuột phải: Menu</span>
        </div>
      )}

      {/* Cụm điều khiển góc dưới phải: Zoom + Fit (lưới luôn bật) */}
      {!compactTile && (
        <div className="absolute bottom-2.5 right-3 flex items-center gap-1 rounded-lg border border-slate-700/90 bg-[#151A21]/92 p-1 text-[11px] text-slate-200 shadow-lg">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.35, z * 0.8))}
            title="Thu nhỏ"
            className="rounded p-1 hover:bg-slate-700"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-10 text-center text-[10.5px] font-medium tabular-nums text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(12, z * 1.25))}
            title="Phóng to"
            className="rounded p-1 hover:bg-slate-700"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFit}
            title="Vừa khung nhìn (Fit)"
            className="inline-flex items-center gap-1 rounded bg-sky-700/80 px-2 py-1 font-medium text-white hover:bg-sky-600"
          >
            <Maximize2 className="h-3 w-3" /> Fit
          </button>
        </div>
      )}
    </div>
  );
};
