import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Filter,
  Layers,
  Maximize2,
  RotateCw,
  Scissors,
  Sparkles,
  SplitSquareHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import { resolveNestingRotationMode, SHEET_SIZE_PRESETS } from '../nestingEngine';
import type {
  BatchFlangeItem,
  ContextTargetKind,
  NestedPartPlacement,
  NestedSheet,
  NestingPackDirection,
  NestingResult,
  NestingRotationMode,
  NestingSheetConfig,
  OversizePartAlert,
  Phase1FlangeId,
  SheetSizePreset,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

const SHORT_TYPE_LABEL: Record<Phase1FlangeId, string> = {
  'bich-v-vuong': 'V Chuẩn',
  'bich-v8': 'V8',
  'bich-u-vuong': 'Bích U',
  'vanh-v-tron': 'Vành Tròn',
  'bich-v-tuy-chon': 'V Tự Chọn',
  'tai-treo-v': 'Tai V',
  'tai-treo-u': 'Tai U',
  'tai-treo-tuy-chon': 'Tai TC',
};

interface NestingViewportProps {
  lsx: string;
  config: NestingSheetConfig;
  sheetPresets?: SheetSizePreset[];
  onChangeConfig: (next: NestingSheetConfig) => void;
  nesting: NestingResult;
  scope: 'single' | 'batch';
  onChangeScope: (scope: 'single' | 'batch') => void;
  batchItems: BatchFlangeItem[];
  defaultLsx: string;
  selectedBatchIds: string[];
  onChangeSelectedBatchIds: (ids: string[]) => void;
  fitSignal?: number;
  onContextMenuTarget?: (clientX: number, clientY: number, target: ContextTargetKind) => void;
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
  scope,
  onChangeScope,
  batchItems,
  defaultLsx,
  selectedBatchIds,
  onChangeSelectedBatchIds,
  fitSignal = 0,
  onContextMenuTarget,
  onAutoSplitOversize,
  onDownloadSheetDxf,
  onDownloadAllZip,
  onExportNestingPdf,
}) => {
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [showMarks, setShowMarks] = useState(true);
  const [selectorExpanded, setSelectorExpanded] = useState(true);
  const [filterLsx, setFilterLsx] = useState<string>('ALL');
  const [filterThickness, setFilterThickness] = useState<string>('ALL');
  const [hoveredPart, setHoveredPart] = useState<NestedPartPlacement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragging = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    pointerId: number;
    captured: boolean;
  } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [fitSignal]);

  useEffect(() => {
    if (selectedSheetIdx >= nesting.sheets.length) {
      setSelectedSheetIdx(0);
    }
  }, [nesting.sheets.length, selectedSheetIdx]);

  const uniqueLsxList = useMemo(() => {
    const s = new Set<string>();
    batchItems.forEach((it) => {
      const code = (it.meta.lsx ?? defaultLsx).trim();
      if (code) s.add(code);
    });
    return Array.from(s);
  }, [batchItems, defaultLsx]);

  const uniqueThicknessList = useMemo(() => {
    const s = new Set<number>();
    batchItems.forEach((it) => s.add(it.params.thickness));
    return Array.from(s).sort((a, b) => a - b);
  }, [batchItems]);

  const filteredBatchItems = useMemo(
    () =>
      batchItems.filter((it) => {
        const code = (it.meta.lsx ?? defaultLsx).trim();
        if (filterLsx !== 'ALL') {
          if (filterLsx === '__EMPTY__' && code !== '') return false;
          if (filterLsx !== '__EMPTY__' && code !== filterLsx) return false;
        }
        if (filterThickness !== 'ALL') {
          if (Math.abs(it.params.thickness - Number(filterThickness)) > 1e-6) return false;
        }
        return true;
      }),
    [batchItems, defaultLsx, filterLsx, filterThickness],
  );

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
    if (e.button !== 0 && e.button !== 1) return;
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
    if (!dragging.current) return;
    const dx = e.clientX - dragging.current.startX;
    const dy = e.clientY - dragging.current.startY;
    if (!dragging.current.captured && Math.hypot(dx, dy) >= 4) {
      dragging.current.captured = true;
      try {
        (e.currentTarget as SVGSVGElement).setPointerCapture(dragging.current.pointerId);
      } catch {
        // Bỏ qua nếu trình duyệt không hỗ trợ capture
      }
    }
    if (dragging.current.captured) {
      setPan({
        x: dragging.current.origX + dx,
        y: dragging.current.origY + dy,
      });
    }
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
          {/* Phạm vi Trải tấm: 1 mục hiện tại | Hàng loạt (Bảng LSX) */}
          <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => onChangeScope('single')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                scope === 'single'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              1 mục hiện tại
            </button>
            <button
              type="button"
              onClick={() => onChangeScope('batch')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                scope === 'batch'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              Hàng loạt (Vẽ Hàng Loạt · {batchItems.length})
            </button>
          </div>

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
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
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
              className="w-16 rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-500 focus:outline-none"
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
              className="w-20 rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Lề Tấm & Khe hở */}
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <span>Lề Tấm</span>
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

          {/* Hướng xếp: Trái -> Phải | Dưới -> Lên */}
          <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/80 p-0.5">
            {(
              [
                { id: 'left-to-right', lbl: 'Trái → Phải', title: 'Xếp hàng ngang từ trái sang phải' },
                { id: 'bottom-to-top', lbl: 'Dưới → Lên', title: 'Xếp cột đứng từ dưới lên trên (chừa phần dư bên phải)' },
              ] as { id: NestingPackDirection; lbl: string; title: string }[]
            ).map((dir) => {
              const active = (config.packDirection ?? 'left-to-right') === dir.id;
              return (
                <button
                  key={dir.id}
                  type="button"
                  title={dir.title}
                  onClick={() => onChangeConfig({ ...config, packDirection: dir.id })}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  {dir.lbl}
                </button>
              );
            })}
          </div>

          {/* Cắt Trùng Đường 0 mm */}
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, coEdge: !config.coEdge })}
            title="Xếp sát 0 mm cho thanh thẳng và tự khử trùng đoạn biên chung trong DXF để máy laser chỉ cắt 1 lần"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
              config.coEdge
                ? 'border-emerald-500 bg-emerald-950/70 text-emerald-300'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Scissors className="h-3 w-3" />
            Cắt Trùng Đường (0mm)
          </button>

          {/* Nhóm 1: Xoay thẳng theo hướng tấm tôn (0° | 90° | 0°/90°) */}
          <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/80 p-0.5">
            {(
              [
                { id: '0', lbl: '0°', title: 'Xếp thẳng 0° theo chiều dài tấm tôn' },
                { id: '90', lbl: '90°', title: 'Xoay phôi đứng 90° theo bề rộng tấm tôn (tạo mảng tôn dư gọn 1 đầu)' },
                { id: '0-90', lbl: '0°/90°', title: 'Tự chọn 0° hoặc 90° thẳng hàng để vừa nhiều phôi nhất' },
              ] as Array<{ id: NestingRotationMode; lbl: string; title: string }>
            ).map((rm) => {
              const curRot = resolveNestingRotationMode(config);
              const active = curRot === rm.id;
              return (
                <button
                  key={rm.id}
                  type="button"
                  title={rm.title}
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      rotationMode: rm.id,
                      smartRotate: false,
                    })
                  }
                  className={`inline-flex items-center gap-0.5 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                  }`}
                >
                  {rm.id === '90' && <RotateCw className="h-3 w-3" />}
                  <span>{rm.lbl}</span>
                </button>
              );
            })}
          </div>

          {/* Nhóm 2: Xoay thông minh (Tối ưu tôn thừa: 0°/90°, đảo 180°, lồng cung xoay góc mịn, điền khe trống) */}
          {(() => {
            const isSmart = resolveNestingRotationMode(config) === 'smart';
            return (
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    ...config,
                    rotationMode: isSmart ? '0' : 'smart',
                    smartRotate: !isSmart,
                  })
                }
                title="Xoay thông minh tối ưu tôn thừa: tự thử nhiều phương án gồm 0°/90°, lồng ngược 180° ăn khớp đầu vát 45°, xếp chéo Vành tròn nhiều góc & điền Tai Treo vào khe trống."
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  isSmart
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-xs'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                <span>Xoay thông minh</span>
              </button>
            );
          })()}

          {/* Công tắc Khắc Số Mục (DXF) — MẶC ĐỊNH TẮT, độc lập hoàn toàn với PDF Trải tấm! */}
          <button
            type="button"
            onClick={() =>
              onChangeConfig({ ...config, laserMarkEnabled: !config.laserMarkEnabled })
            }
            title="Công tắc khắc Số Mục laser vào file DXF (mặc định TẮT, chỉ bật khi nhiều V hoặc V chia module; không bao giờ khắc trên Tai Treo). Số mục trên PDF luôn hiển thị độc lập."
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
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
            Khắc Số Mục: {config.laserMarkEnabled ? 'BẬT' : 'TẮT'}
          </button>
        </div>

        {/* Nút xuất Kiểu B (Mở xem trước DXF từng tấm / .ZIP / PDF Trải tấm) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {activeSheet && (
            <button
              type="button"
              onClick={() => onDownloadSheetDxf(activeSheet)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700"
              title="Xem trước DXF chuẩn Bodor & tải cho tấm đang xem"
            >
              <Download className="h-3 w-3 text-sky-400" />
              Xem & Tải DXF Tấm #{activeSheet.sheetIndex}
            </button>
          )}
          <button
            type="button"
            disabled={totalUsedSheets === 0}
            onClick={onDownloadAllZip}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-xs hover:bg-sky-500 disabled:opacity-40"
            title="Xem trước tất cả tấm & tải file .ZIP chứa DXF từng tấm tôn"
          >
            <Archive className="h-3.5 w-3.5" />
            Xem & Tải .ZIP ({totalUsedSheets} tấm)
          </button>
          <button
            type="button"
            disabled={totalUsedSheets === 0}
            onClick={onExportNestingPdf}
            className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-40"
            title="Xem trước bản vẽ Trải tấm PDF A4 Đen-Trắng & tải file"
          >
            <FileText className="h-3 w-3 text-amber-300" />
            Xem & Xuất PDF
          </button>
        </div>
      </div>

      {/* Bộ lọc chọn mục khi Trải tấm Hàng loạt (Bảng LSX) */}
      {scope === 'batch' && (
        <div className="border-b border-slate-800 bg-slate-900/80 px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectorExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-emerald-300 hover:bg-slate-700"
              >
                <Filter className="h-3 w-3" />
                <span>
                  Chọn mục Trải tấm ({selectedBatchIds.length}/{batchItems.length})
                </span>
                {selectorExpanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>

              {batchItems.length > 0 && (
                <>
                  <select
                    value={filterLsx}
                    onChange={(e) => setFilterLsx(e.target.value)}
                    aria-label="Lọc theo LSX"
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200 focus:outline-none"
                  >
                    <option value="ALL">Tất cả LSX</option>
                    {uniqueLsxList.map((code) => (
                      <option key={code} value={code}>
                        LSX {code}
                      </option>
                    ))}
                    <option value="__EMPTY__">(Không LSX)</option>
                  </select>

                  <select
                    value={filterThickness}
                    onChange={(e) => setFilterThickness(e.target.value)}
                    aria-label="Lọc theo Độ Dày"
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200 focus:outline-none"
                  >
                    <option value="ALL">Tất cả Độ Dày</option>
                    {uniqueThicknessList.map((thk) => (
                      <option key={thk} value={String(thk)}>
                        Độ Dày: {formatCleanNumber(thk)} mm
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(selectedBatchIds);
                      filteredBatchItems.forEach((it) => next.add(it.id));
                      onChangeSelectedBatchIds(Array.from(next));
                    }}
                    className="rounded border border-sky-600/50 bg-sky-950/60 px-2 py-0.5 font-semibold text-sky-300 hover:bg-sky-900"
                  >
                    Chọn tất cả đang lọc ({filteredBatchItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const removeSet = new Set(filteredBatchItems.map((it) => it.id));
                      onChangeSelectedBatchIds(selectedBatchIds.filter((id) => !removeSet.has(id)));
                    }}
                    className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-semibold text-slate-300 hover:bg-slate-700"
                  >
                    Bỏ chọn đang lọc
                  </button>
                </>
              )}
            </div>
          </div>

          {selectorExpanded && (
            <div className="mt-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
              {batchItems.length === 0 ? (
                <div className="rounded border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-200">
                  Vẽ Hàng Loạt đang trống — hãy chọn thông số ở cột trái và bấm{' '}
                  <strong>"Lưu vẽ hàng loạt"</strong>, hoặc nhập Excel tại Vẽ Hàng Loạt.
                </div>
              ) : filteredBatchItems.length === 0 ? (
                <div className="text-[11px] text-slate-400">
                  Không có mục nào khớp bộ lọc LSX / độ dày hiện tại.
                </div>
              ) : (
                filteredBatchItems.map((it) => {
                  const checked = selectedBatchIds.includes(it.id);
                  const code = (it.meta.lsx ?? defaultLsx).trim();
                  const dimText =
                    'L' in it.params
                      ? `${formatCleanNumber(it.params.L)}×${formatCleanNumber(it.params.W)}`
                      : 'dIn' in it.params
                        ? `Ø${formatCleanNumber(it.params.dIn)}`
                        : `L1=${formatCleanNumber(it.params.L1)}`;
                  return (
                    <label
                      key={it.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                        checked
                          ? 'border-emerald-500/70 bg-emerald-950/60 text-emerald-100'
                          : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:border-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            onChangeSelectedBatchIds([...selectedBatchIds, it.id]);
                          } else {
                            onChangeSelectedBatchIds(
                              selectedBatchIds.filter((id) => id !== it.id),
                            );
                          }
                        }}
                        className="accent-emerald-500"
                      />
                      {code && <span className="font-mono text-sky-300">{code}</span>}
                      {it.meta.itemNo && <span className="text-amber-300">#{it.meta.itemNo}</span>}
                      <span>{SHORT_TYPE_LABEL[it.flangeType]}</span>
                      <span className="text-slate-300 tabular-nums">{dimText}</span>
                      <span className="text-slate-400 tabular-nums">
                        t{formatCleanNumber(it.params.thickness)}
                      </span>
                      <span className="text-emerald-300 tabular-nums">×{it.meta.quantity}</span>
                    </label>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Cảnh báo đỏ phôi vượt khổ tôn + nút 1-click Tự chia chiều L */}
      {nesting.oversizeAlerts.length > 0 && (
        <div className="border-b border-red-800/80 bg-red-950/85 px-3 py-2 text-xs text-red-100">
          <div className="flex items-center gap-2 font-semibold text-red-200">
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
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 shadow-xs hover:bg-amber-400"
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
                  className={`rounded-md border px-2 py-0.5 font-medium transition-colors ${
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
            Khắc Số Mục (Xem)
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
      <div
        className="relative flex-1 overflow-hidden"
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenuTarget?.(e.clientX, e.clientY, 'nesting');
        }}
      >
        {!activeSheet ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-400">
            <p className="text-sm font-medium text-slate-200">Chưa có phôi nào vừa khổ tôn hiện tại</p>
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
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onContextMenuTarget?.(e.clientX, e.clientY, 'nesting');
            }}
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
                const clearR =
                  pl.pdfLabelClearRadius ?? Math.min(pl.placedWidth, pl.placedHeight) * 0.35;
                const maxByRadius = (clearR * 1.45) / Math.max(1, pl.pdfLabel.length * 0.52);
                const lblFont = Math.max(8, Math.min(30, maxByRadius));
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

                    {/* Nét khắc Số Mục 1 nét font txt.shx */}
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

                    {/* Số mục hiển thị PDF (nằm trong vùng trống an toàn nhất né lỗ đột & nét phôi) */}
                    {pl.pdfLabel && (
                      <text
                        x={lblPt.x}
                        y={lblPt.y + lblFont * 0.35}
                        fill="#fb923c"
                        stroke="#0f172a"
                        strokeWidth={Math.max(2, lblFont * 0.22)}
                        paintOrder="stroke"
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
            <div className="font-semibold text-sky-300">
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
            Khắc Số Mục: {config.laserMarkEnabled ? 'Đang BẬT' : 'Đang TẮT'}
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
              <span className="font-semibold text-emerald-300">Cắt Trùng Đường: khử trùng cạnh chung</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
