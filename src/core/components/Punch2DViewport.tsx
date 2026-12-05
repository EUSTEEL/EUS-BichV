import React from 'react';
import { createOvalHolePolyline, polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber, formatPdfStepDim } from '../holeDistribution';
import { selectVisibleStepIndices } from '../pdfExporter';
import type {
  CircularPunchDrawing,
  ComputedFlangeResult,
  FlangeItemMeta,
  PdfExportOptions,
  PlacedHole2D,
  RectPunchDrawing,
} from '../types';

interface Punch2DViewportProps {
  lsx: string;
  meta: FlangeItemMeta;
  computed: ComputedFlangeResult;
  pdfOptions: PdfExportOptions;
  onChangePdfOptions: (next: PdfExportOptions) => void;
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
}> = ({ drawing, roundSymmetricInteger }) => {
  const boxW = 720;
  const boxH = 520;
  const padTop = 86;
  const padLeft = 86;
  const padRight = 74;
  const padBottom = 38;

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

  const stepDimY = oy - 26;
  const totalTopY = oy - 58;
  const totalRightX = ox + drawW + 34;
  const leftDimX = ox - 28;
  const innerHorizY = oy + drawH - insetB - Math.max(22, drawH * 0.16);
  const innerVertX = ox + insetB + Math.max(28, drawW * 0.14);

  const visibleTop = selectVisibleStepIndices(drawing.topSteps.length, 3);
  const visibleLeft = selectVisibleStepIndices(drawing.leftSteps.length, 3);

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none">
      {/* 1. Phủ bì */}
      <rect
        x={ox}
        y={oy}
        width={drawW}
        height={drawH}
        fill="#f8fafc"
        stroke="#0f172a"
        strokeWidth={2}
      />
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
      {/* 3. Đường tim lỗ */}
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

      {/* 4. Lỗ thực (Tròn / Oval) */}
      {drawing.holes.map((h, i) => (
        <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
      ))}

      {/* 5. Dim tổng phủ bì trên */}
      <g>
        <line x1={ox} y1={oy - 3} x2={ox} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW} y1={oy - 3} x2={ox + drawW} y2={totalTopY - 5} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox} y1={totalTopY} x2={ox + drawW} y2={totalTopY} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={ox} y={totalTopY} />
        <DimTick x={ox + drawW} y={totalTopY} />
        <text x={ox + drawW / 2} y={totalTopY - 6} textAnchor="middle" fontSize={15} fontWeight={700} fill="#0f172a">
          {formatCleanNumber(drawing.outerW)}
        </text>
      </g>

      {/* 6. Dim tổng phủ bì phải */}
      <g>
        <line x1={ox + drawW + 3} y1={oy} x2={totalRightX + 5} y2={oy} stroke="#64748b" strokeWidth={0.9} />
        <line x1={ox + drawW + 3} y1={oy + drawH} x2={totalRightX + 5} y2={oy + drawH} stroke="#64748b" strokeWidth={0.9} />
        <line x1={totalRightX} y1={oy} x2={totalRightX} y2={oy + drawH} stroke="#64748b" strokeWidth={1.1} />
        <DimTick x={totalRightX} y={oy} />
        <DimTick x={totalRightX} y={oy + drawH} />
        <text x={totalRightX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={15} fontWeight={700} fill="#0f172a">
          {formatCleanNumber(drawing.outerH)}
        </text>
      </g>

      {/* 7. Dim lọt lòng ngang */}
      <g>
        <line x1={ox + insetB} y1={innerHorizY} x2={ox + drawW - insetB} y2={innerHorizY} stroke="#475569" strokeWidth={1} strokeDasharray="4 3" />
        <DimTick x={ox + insetB} y={innerHorizY} />
        <DimTick x={ox + drawW - insetB} y={innerHorizY} />
        <text x={ox + drawW / 2} y={innerHorizY - 6} textAnchor="middle" fontSize={14} fontWeight={700} fill="#0369a1">
          {formatCleanNumber(drawing.innerW)}
        </text>
      </g>

      {/* 8. Dim lọt lòng dọc */}
      <g>
        <line x1={innerVertX} y1={oy + insetB} x2={innerVertX} y2={oy + drawH - insetB} stroke="#475569" strokeWidth={1} strokeDasharray="4 3" />
        <DimTick x={innerVertX} y={oy + insetB} />
        <DimTick x={innerVertX} y={oy + drawH - insetB} />
        <text x={innerVertX + 8} y={oy + drawH / 2 + 5} textAnchor="start" fontSize={14} fontWeight={700} fill="#0369a1">
          {formatCleanNumber(drawing.innerH)}
        </text>
      </g>

      {/* 9. Dim tim lỗ góc trên trái & dưới trái */}
      {drawing.leftHoleYs.length > 0 && (
        <g>
          {/* Trên trái */}
          <line x1={ox - 3} y1={oy} x2={leftDimX - 4} y2={oy} stroke="#64748b" strokeWidth={0.8} />
          <line x1={mapX(drawing.holeEdgeOffset) - 3} y1={mapY(drawing.leftHoleYs[0])} x2={leftDimX - 4} y2={mapY(drawing.leftHoleYs[0])} stroke="#64748b" strokeWidth={0.8} />
          <line x1={leftDimX} y1={oy} x2={leftDimX} y2={mapY(drawing.leftHoleYs[0])} stroke="#64748b" strokeWidth={1} />
          <DimTick x={leftDimX} y={oy} />
          <DimTick x={leftDimX} y={mapY(drawing.leftHoleYs[0])} />
          <text x={leftDimX - 7} y={(oy + mapY(drawing.leftHoleYs[0])) / 2 + 4} textAnchor="end" fontSize={12} fontWeight={700} fill="#0369a1">
            {formatCleanNumber(drawing.leftHoleYs[0])}
          </text>

          {/* Dưới trái */}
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
                <text x={leftDimX - 7} y={(pyLast + oy + drawH) / 2 + 4} textAnchor="end" fontSize={12} fontWeight={700} fill="#0369a1">
                  {formatCleanNumber(drawing.outerH - lastY)}
                </text>
              </>
            );
          })()}
        </g>
      )}

      {/* 10. Dim 2-3 bước lỗ ở hai đầu cạnh trên */}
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
            <text x={(x1 + x2) / 2} y={stepDimY - 5} textAnchor="middle" fontSize={12.5} fontWeight={700} fill="#0f172a">
              {label}
            </text>
          </g>
        );
      })}

      {/* 11. Dim 2-3 bước lỗ ở hai đầu cạnh trái */}
      {visibleLeft.map((idx) => {
        const y1 = mapY(drawing.leftHoleYs[idx]);
        const y2 = mapY(drawing.leftHoleYs[idx + 1]);
        if (y2 - y1 < 12) return null;
        const label = formatPdfStepDim(drawing.leftSteps[idx], roundSymmetricInteger);
        return (
          <g key={`ls-${idx}`}>
            <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y1} x2={leftDimX - 4} y2={y1} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
            <line x1={mapX(drawing.holeEdgeOffset) - 4} y1={y2} x2={leftDimX - 4} y2={y2} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
            <line x1={leftDimX} y1={y1} x2={leftDimX} y2={y2} stroke="#64748b" strokeWidth={1} />
            <DimTick x={leftDimX} y={y1} />
            <DimTick x={leftDimX} y={y2} />
            <text x={leftDimX - 7} y={(y1 + y2) / 2 + 4} textAnchor="end" fontSize={12.5} fontWeight={700} fill="#0f172a">
              {label}
            </text>
          </g>
        );
      })}

      {drawing.rivetSummary && (
        <text x={ox} y={boxH - 10} fontSize={12} fill="#475569">
          Cánh ôm: {drawing.rivetSummary}
        </text>
      )}
    </svg>
  );
};

const CircularDrawingSvg: React.FC<{ drawing: CircularPunchDrawing }> = ({ drawing }) => {
  const boxW = 720;
  const boxH = 520;
  const padTop = 58;
  const padBottom = 56;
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

  return (
    <svg viewBox={`0 0 ${boxW} ${boxH}`} className="h-full w-full select-none">
      {/* Trục tâm */}
      <line x1={cx - rOut - 18} y1={cy} x2={cx + rOut + 18} y2={cy} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="10 4 2 4" />
      <line x1={cx} y1={cy - rOut - 18} x2={cx} y2={cy + rOut + 18} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="10 4 2 4" />

      {/* Biên các mảnh vành + khớp Lego */}
      {drawing.assembledContours.map((poly, idx) => (
        <path
          key={idx}
          d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
          fill={drawing.segments === 1 ? (idx === 0 ? '#f1f5f9' : '#ffffff') : idx % 2 === 0 ? '#f1f5f9' : '#e2e8f0'}
          fillOpacity={drawing.segments === 1 ? 1 : 0.75}
          stroke="#0f172a"
          strokeWidth={1.8}
        />
      ))}

      {/* Vòng chia BCD */}
      <circle
        cx={cx}
        cy={cy}
        r={rBcd}
        fill="none"
        stroke="#0284c7"
        strokeWidth={1.1}
        strokeDasharray="9 4 2 4"
      />

      {/* Lỗ thực */}
      {drawing.holes.map((h, i) => (
        <SvgHole key={i} hole={h} mapX={mapX} mapY={mapY} scale={scale} />
      ))}

      {/* Dim D_out trên */}
      <g>
        <line x1={cx - rOut} y1={cy} x2={cx - rOut} y2={cy - rOut - 32} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx + rOut} y1={cy} x2={cx + rOut} y2={cy - rOut - 32} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx - rOut} y1={cy - rOut - 26} x2={cx + rOut} y2={cy - rOut - 26} stroke="#475569" strokeWidth={1.1} />
        <DimTick x={cx - rOut} y={cy - rOut - 26} />
        <DimTick x={cx + rOut} y={cy - rOut - 26} />
        <text x={cx} y={cy - rOut - 33} textAnchor="middle" fontSize={14} fontWeight={700} fill="#0f172a">
          Ø{formatCleanNumber(drawing.dOut)}
        </text>
      </g>

      {/* Dim D_in trong */}
      <g>
        <line x1={cx - rIn} y1={cy + 24} x2={cx + rIn} y2={cy + 24} stroke="#0369a1" strokeWidth={1.1} strokeDasharray="4 3" />
        <DimTick x={cx - rIn} y={cy + 24} />
        <DimTick x={cx + rIn} y={cy + 24} />
        <text x={cx} y={cy + 18} textAnchor="middle" fontSize={13.5} fontWeight={700} fill="#0369a1">
          Ø{formatCleanNumber(drawing.dIn)}
        </text>
      </g>

      {/* Dim BCD dưới */}
      <g>
        <line x1={cx - rBcd} y1={cy} x2={cx - rBcd} y2={cy + rOut + 28} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx + rBcd} y1={cy} x2={cx + rBcd} y2={cy + rOut + 28} stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="3 2" />
        <line x1={cx - rBcd} y1={cy + rOut + 22} x2={cx + rBcd} y2={cy + rOut + 22} stroke="#0284c7" strokeWidth={1.1} />
        <DimTick x={cx - rBcd} y={cy + rOut + 22} />
        <DimTick x={cx + rBcd} y={cy + rOut + 22} />
        <text x={cx} y={cy + rOut + 39} textAnchor="middle" fontSize={13.5} fontWeight={700} fill="#0284c7">
          BCD Ø{formatCleanNumber(drawing.bcd)} · {drawing.holeCount} lỗ × {formatCleanNumber(drawing.holeStepDeg, 1)}°
        </text>
      </g>
    </svg>
  );
};

export const Punch2DViewport: React.FC<Punch2DViewportProps> = ({
  lsx,
  meta,
  computed,
  pdfOptions,
  onChangePdfOptions,
}) => {
  const infoLines = computed.infoLines(lsx, meta);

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
            <span>Làm tròn số nguyên đối xứng (VD: 72 – 72)</span>
          </label>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Mật độ in PDF:</span>
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 1 })}
                className={`rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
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
                className={`rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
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

        <span className="text-[11px] text-slate-500">
          Khổ A4 ngang · Vector thuần · Font Roboto tiếng Việt
        </span>
      </div>

      {/* Tờ giấy A4 ngang mô phỏng trực tiếp bố cục PDF */}
      <div className="flex flex-1 items-center justify-center overflow-auto p-4">
        <div className="flex aspect-[297/210] w-full max-w-[1040px] flex-col overflow-hidden rounded-sm border border-slate-300 bg-white shadow-lg">
          <div className="grid flex-1 grid-cols-[29%_71%]">
            {/* Khối thông tin bên trái */}
            <div className="flex flex-col border-r border-slate-200 bg-slate-50/40">
              <div className="border-b border-slate-200 bg-slate-100 px-4 py-2.5 text-[11px] font-bold tracking-wide text-sky-800">
                EUSTEEL HẢI PHÒNG — BẢN VẼ ĐỘT
              </div>
              <div className="flex-1 space-y-2 px-4 py-3">
                {infoLines.map((line, i) => (
                  <div
                    key={i}
                    className={`flex items-baseline gap-1.5 leading-snug ${
                      line.bold ? 'text-sm font-bold text-slate-900' : 'text-xs text-slate-700'
                    }`}
                  >
                    <span className="shrink-0 font-bold text-slate-600">{line.label}</span>
                    <span className="break-words">{line.value}</span>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-200 px-4 py-1.5 text-[10px] text-slate-500">
                {pdfOptions.roundSymmetricInteger
                  ? 'PA 1: PDF làm tròn nguyên đối xứng · DXF/3D giữ .5'
                  : 'PA 1: Hiển thị số thực chính xác (.5)'}
              </div>
            </div>

            {/* Bản vẽ kỹ thuật bên phải */}
            <div className="flex items-center justify-center p-2">
              {computed.punchDrawing.kind === 'rect' ? (
                <RectDrawingSvg
                  drawing={computed.punchDrawing}
                  roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                />
              ) : (
                <CircularDrawingSvg drawing={computed.punchDrawing} />
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-1 text-[10px] text-slate-500">
            <span>EUS-BichV · EUSTEEL Hải Phòng · LSX {lsx || '—'}</span>
            <span>Mật độ xuất: {pdfOptions.itemsPerPage} mục / trang A4 ngang</span>
          </div>
        </div>
      </div>
    </div>
  );
};
