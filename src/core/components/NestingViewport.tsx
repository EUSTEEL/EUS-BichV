import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crop,
  Download,
  FileText,
  Filter,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  RotateCw,
  Scissors,
  Sparkles,
  SplitSquareHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getProductDisplayLabel } from '../drawingWizard';
import { polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import {
  makeSheetOrientationKey,
  makeThicknessSizeKey,
  resolveNestingRotationMode,
  SHEET_SIZE_PRESETS,
} from '../nestingEngine';
import type {
  BatchFlangeItem,
  ContextTargetKind,
  NestedPartPlacement,
  NestedSheet,
  NestingResult,
  NestingRotationMode,
  NestingSheetConfig,
  OversizePartAlert,
  SheetOrientationOverridesMap,
  SheetSizeOverridesByThicknessMap,
  SheetSizePreset,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

const ROTATION_SHORT_LABEL: Record<NestingRotationMode, string> = {
  '0': '0°',
  '90': '90°',
  '0-90': '0°–90°',
  smart: 'Thông minh',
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
  onDownloadSheetCnc: (sheet: NestedSheet) => void;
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
  onDownloadSheetCnc,
  onDownloadAllZip,
  onExportNestingPdf,
}) => {
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [isSheetListCollapsed, setIsSheetListCollapsed] = useState(false);
  const [filterLsx, setFilterLsx] = useState<string>('ALL');
  const [filterThickness, setFilterThickness] = useState<string>('ALL');
  const [hoveredPart, setHoveredPart] = useState<NestedPartPlacement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const sheetCardRefs = useRef<Record<number, HTMLButtonElement | null>>({});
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
    if (nesting.sheets.length === 0) {
      if (selectedSheetIdx !== 0) setSelectedSheetIdx(0);
    } else if (selectedSheetIdx >= nesting.sheets.length) {
      setSelectedSheetIdx(nesting.sheets.length - 1);
    }
  }, [nesting.sheets.length, selectedSheetIdx]);

  useEffect(() => {
    const total = nesting.sheets.length;
    if (total <= 1) return;

    const isEditableOrModal = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false;
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (node.isContentEditable) return true;
      if (node.closest('[role="dialog"], [aria-modal="true"]')) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const isPrev = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      const isNext = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      if (!isPrev && !isNext) return;
      if (isEditableOrModal(e.target) || isEditableOrModal(document.activeElement)) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

      e.preventDefault();
      setSelectedSheetIdx((cur) => {
        const next = isPrev ? Math.max(0, cur - 1) : Math.min(total - 1, cur + 1);
        return next;
      });
      setHoveredPart(null);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nesting.sheets.length]);

  useEffect(() => {
    if (isSheetListCollapsed) return;
    const activeBtn = sheetCardRefs.current[selectedSheetIdx];
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }, [selectedSheetIdx, isSheetListCollapsed]);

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
  const remnantEnabled = config.remnantCutEnabled !== false;
  const globalRotationMode = resolveNestingRotationMode(config);
  const activeOrientationKey = activeSheet
    ? (activeSheet.orientationKey ??
      makeSheetOrientationKey(activeSheet.thickness, activeSheet.groupIndex))
    : null;
  const activeRotationMode: NestingRotationMode =
    activeSheet?.effectiveRotationMode ?? globalRotationMode;
  const activeHasOverride = Boolean(activeSheet?.hasOrientationOverride);
  const hasAnyOverride = Boolean(
    config.sheetOrientationOverrides && Object.keys(config.sheetOrientationOverrides).length > 0,
  );

  const handleSelectSheetRotation = (nextMode: NestingRotationMode) => {
    if (!activeOrientationKey) {
      onChangeConfig({
        ...config,
        rotationMode: nextMode,
        smartRotate: nextMode === 'smart',
        sheetOrientationOverrides: undefined,
      });
      return;
    }

    const nextOverrides: SheetOrientationOverridesMap = {
      ...(config.sheetOrientationOverrides ?? {}),
    };
    if (nextMode === globalRotationMode) {
      delete nextOverrides[activeOrientationKey];
    } else {
      nextOverrides[activeOrientationKey] = nextMode;
    }
    const hasEntries = Object.keys(nextOverrides).length > 0;
    onChangeConfig({
      ...config,
      sheetOrientationOverrides: hasEntries ? nextOverrides : undefined,
    });
  };

  const handleApplyRotationToAllSheets = () => {
    onChangeConfig({
      ...config,
      rotationMode: activeRotationMode,
      smartRotate: activeRotationMode === 'smart',
      sheetOrientationOverrides: undefined,
    });
  };

  const handleResetSheetRotationToGlobal = () => {
    if (!activeOrientationKey || !config.sheetOrientationOverrides) return;
    const nextOverrides: SheetOrientationOverridesMap = {
      ...config.sheetOrientationOverrides,
    };
    delete nextOverrides[activeOrientationKey];
    const hasEntries = Object.keys(nextOverrides).length > 0;
    onChangeConfig({
      ...config,
      sheetOrientationOverrides: hasEntries ? nextOverrides : undefined,
    });
  };

  const padX = 110;
  const padY = 95;
  const rawSheetL = activeSheet?.sheetLength ?? config.sheetLength;
  const rawSheetW = activeSheet?.sheetWidth ?? config.sheetWidth;
  const sheetL = Number.isFinite(rawSheetL) && rawSheetL >= 100 ? rawSheetL : 2440;
  const sheetW = Number.isFinite(rawSheetW) && rawSheetW >= 100 ? rawSheetW : 1220;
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
      setIsPanning(true);
      try {
        (e.currentTarget as SVGSVGElement).setPointerCapture(dragging.current.pointerId);
      } catch {
        // Bỏ qua nếu trình duyệt không hỗ trợ capture
      }
    }
    if (dragging.current.captured) {
      const rect = e.currentTarget.getBoundingClientRect();
      const unitsPerPx = Math.max(
        vbW / Math.max(1, rect.width),
        vbH / Math.max(1, rect.height),
      );
      setPan({
        x: dragging.current.origX + dx * unitsPerPx,
        y: dragging.current.origY + dy * unitsPerPx,
      });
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
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextZ = Math.max(0.4, Math.min(12, zoom * factor));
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

  const totalUsedSheets = nesting.sheets.length;
  const avgUtilAll = useMemo(() => {
    if (nesting.sheets.length === 0) return 0;
    const sumUsed = nesting.sheets.reduce((s, sh) => s + sh.usedAreaMm2, 0);
    const sumTot = nesting.sheets.reduce((s, sh) => s + sh.totalAreaMm2, 0);
    return sumTot > 0 ? Number(((sumUsed / sumTot) * 100).toFixed(1)) : 0;
  }, [nesting.sheets]);

  const displaySheetWidth = activeSheet?.sheetWidth ?? config.sheetWidth;
  const displaySheetLength = activeSheet?.sheetLength ?? config.sheetLength;

  const handleUpdateSheetSize = (nextW: number, nextL: number) => {
    const safeW = Math.max(200, nextW);
    const safeL = Math.max(500, nextL);
    const nextOverridesByThk: SheetSizeOverridesByThicknessMap = {
      ...(config.sheetSizeOverridesByThickness ?? {}),
    };
    if (activeSheet) {
      nextOverridesByThk[makeThicknessSizeKey(activeSheet.thickness)] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
    } else if (nesting.groupSummaries.length === 1) {
      nextOverridesByThk[makeThicknessSizeKey(nesting.groupSummaries[0].thickness)] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
    } else if (Object.keys(nextOverridesByThk).length > 0) {
      for (const key of Object.keys(nextOverridesByThk)) {
        nextOverridesByThk[key] = { sheetWidth: safeW, sheetLength: safeL };
      }
    } else if (uniqueThicknessList.length === 1) {
      nextOverridesByThk[makeThicknessSizeKey(uniqueThicknessList[0])] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
    }
    const hasSizeOverrides = Object.keys(nextOverridesByThk).length > 0;

    if (safeL >= 6000) {
      const prevFlatW =
        config.sheetLength < 6000 ? config.sheetWidth : config.flatSheetWidth;
      const prevFlatL =
        config.sheetLength < 6000 ? config.sheetLength : config.flatSheetLength;
      onChangeConfig({
        ...config,
        sheetWidth: safeW,
        sheetLength: safeL,
        coilSheetWidth: safeW,
        ...(prevFlatW ? { flatSheetWidth: prevFlatW } : {}),
        ...(prevFlatL ? { flatSheetLength: prevFlatL } : {}),
        sheetSizeOverridesByThickness: hasSizeOverrides ? nextOverridesByThk : undefined,
      });
    } else {
      const prevCoilW =
        config.sheetLength >= 6000 ? config.sheetWidth : config.coilSheetWidth;
      onChangeConfig({
        ...config,
        sheetWidth: safeW,
        sheetLength: safeL,
        flatSheetWidth: safeW,
        flatSheetLength: safeL,
        ...(prevCoilW ? { coilSheetWidth: prevCoilW } : {}),
        sheetSizeOverridesByThickness: hasSizeOverrides ? nextOverridesByThk : undefined,
      });
    }
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#0B0E14] text-slate-100">
      {/* Thanh 1: Khổ tôn & Chiến lược cắt — dồn gọn bên trái ngay sau ô Khe */}
      <div className="flex shrink-0 flex-nowrap items-center justify-start gap-2 overflow-x-auto border-b border-slate-800 bg-[#111720] px-3 py-1.5 text-xs">
        <div className="flex shrink-0 items-center gap-2">
          {/* Preset khổ tôn */}
          <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-700/90 bg-[#0B0E14] p-0.5">
            {sheetPresets.map((preset) => {
              const active =
                Math.abs(displaySheetWidth - preset.sheetWidth) < 0.5 &&
                Math.abs(displaySheetLength - preset.sheetLength) < 0.5;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleUpdateSheetSize(preset.sheetWidth, preset.sheetLength)}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Nhập tự do Rộng × Dài — luôn đồng bộ theo khổ thực của tấm đang mở */}
          <div className="flex shrink-0 items-center gap-1 text-[11px] text-slate-300">
            <span>Khổ:</span>
            <NumericDraftInput
              value={displaySheetWidth}
              min={200}
              max={4000}
              ariaLabel="Bề rộng khổ tôn"
              onCommit={(v) => v !== null && handleUpdateSheetSize(v, displaySheetLength)}
              className="w-16 rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <NumericDraftInput
              value={displaySheetLength}
              min={500}
              max={15000}
              ariaLabel="Chiều dài khổ tôn"
              onCommit={(v) => v !== null && handleUpdateSheetSize(displaySheetWidth, v)}
              className="w-20 rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
          </div>

          {/* Khe hở giữa các phôi (mép tôn tự khóa 0 mm theo máy cắt Bodor tự dò mép) */}
          <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-slate-300">
            <span>Khe:</span>
            <NumericDraftInput
              value={config.gap}
              min={0}
              max={50}
              ariaLabel="Khe hở giữa các phôi"
              onCommit={(v) => v !== null && onChangeConfig({ ...config, gap: Math.max(0, v) })}
              className="w-11 rounded border border-slate-700 bg-[#0B0E14] px-1 py-1 text-center font-semibold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-400">mm</span>
          </div>

          <span className="h-4 w-px shrink-0 bg-slate-700/90" aria-hidden="true" />

          {/* Công tắc Cắt trùng đường & Tách tôn thừa nằm liền ngay sau ô Khe */}
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, coEdge: !config.coEdge })}
            title="Xếp sát 0 mm cho thanh thẳng và tự khử trùng đoạn biên chung để máy laser chỉ cắt 1 lần"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              config.coEdge
                ? 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200'
                : 'border-slate-700 bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            <Scissors className="h-3 w-3" aria-hidden="true" />
            <span>Cắt Trùng Đường (0 mm)</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, remnantCutEnabled: !remnantEnabled })}
            title="Tự động tạo đường cắt thẳng vuông góc tách mảng tôn thừa đạt chuẩn tái sử dụng (không cắt đè 4 mép ngoài tấm tôn)"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              remnantEnabled
                ? 'border-teal-400/75 bg-teal-950/60 text-teal-200 shadow-xs'
                : 'border-slate-700 bg-slate-800/90 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
            }`}
          >
            <Crop className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tách tôn thừa: {remnantEnabled ? 'BẬT' : 'TẮT'}</span>
          </button>
        </div>
      </div>

      {/* Khu vực chính 3 cột: Trái = Danh sách tấm | Giữa = Tấm tôn Nesting | Phải = Phạm vi Trải tấm & Xuất file */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Cột dọc bên trái: Danh sách tấm kiểu Rebuild CNC (rộng 232px, thu gọn 40px) */}
        {isSheetListCollapsed ? (
          <aside
            aria-label="Danh sách tấm đang thu gọn"
            className="flex w-10 shrink-0 flex-col items-center justify-between border-r border-slate-800 bg-[#131922] py-2 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setIsSheetListCollapsed(false)}
              aria-expanded={false}
              aria-label="Mở danh sách tấm"
              title="Mở danh sách tấm"
              className="rounded-md border border-slate-700 bg-[#0E131B] p-1.5 text-slate-200 transition-colors hover:border-sky-500/60 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                disabled={selectedSheetIdx <= 0}
                onClick={() => {
                  setSelectedSheetIdx((cur) => Math.max(0, cur - 1));
                  setHoveredPart(null);
                }}
                aria-label="Tấm trước"
                title="Tấm trước (Mũi tên lên hoặc trái)"
                className="rounded border border-slate-700 bg-[#0E131B] p-1 text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-35"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <div
                aria-live="polite"
                className="flex flex-col items-center leading-tight text-slate-300 tabular-nums"
              >
                <span className="font-bold text-sky-300">
                  {totalUsedSheets > 0 ? selectedSheetIdx + 1 : 0}
                </span>
                <span className="text-[9.5px] text-slate-500">của</span>
                <span className="font-semibold text-slate-300">{totalUsedSheets}</span>
              </div>
              <button
                type="button"
                disabled={selectedSheetIdx >= totalUsedSheets - 1}
                onClick={() => {
                  setSelectedSheetIdx((cur) => Math.min(totalUsedSheets - 1, cur + 1));
                  setHoveredPart(null);
                }}
                aria-label="Tấm sau"
                title="Tấm sau (Mũi tên xuống hoặc phải)"
                className="rounded border border-slate-700 bg-[#0E131B] p-1 text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-35"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <Layers className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          </aside>
        ) : (
          <aside
            aria-label="Danh sách tấm"
            className="flex w-[232px] shrink-0 flex-col border-r border-slate-800 bg-[#131922] text-xs"
          >
            {/* Đầu cột: Tiêu đề + Nút thu gọn + Tóm tắt theo từng nhóm độ dày */}
            <div className="shrink-0 space-y-2 border-b border-slate-800 bg-[#0E131B] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-slate-100">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                  <span className="truncate">Danh sách tấm</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSheetListCollapsed(true)}
                  aria-expanded={true}
                  aria-label="Thu gọn danh sách tấm"
                  title="Thu gọn danh sách tấm"
                  className="shrink-0 rounded border border-slate-700/90 bg-[#131922] p-1 text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {nesting.groupSummaries.length > 0 && (
                <div className="space-y-1">
                  {nesting.groupSummaries.map((grp) => {
                    const grpW = grp.sheetWidth ?? config.sheetWidth;
                    const grpL = grp.sheetLength ?? config.sheetLength;
                    const isCoilGrp = Boolean(grp.isCoilMode);
                    const totalCoilM = ((grp.totalCoilLengthMm ?? 0) / 1000).toFixed(2);
                    return (
                      <div
                        key={`thk-${grp.thickness}`}
                        className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-snug ${
                          isCoilGrp
                            ? 'border-amber-500/45 bg-amber-950/35 text-amber-100'
                            : 'border-slate-700/80 bg-[#0B0E14] text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-semibold">
                          <span className="truncate">
                            {isCoilGrp ? 'Tôn cuộn' : 'Tôn tấm'} · Dày {formatCleanNumber(grp.thickness)} mm
                          </span>
                          <span className="shrink-0 tabular-nums text-white">
                            {grp.sheetCount} tấm
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] opacity-90 tabular-nums">
                          <span className="truncate">
                            {formatCleanNumber(grpW)}×{formatCleanNumber(grpL)} mm
                          </span>
                          <span className="shrink-0 font-medium">
                            {isCoilGrp
                              ? `Tổng ${totalCoilM} m · ${grp.avgUtilizationPct}%`
                              : `Hiệu suất ${grp.avgUtilizationPct}%`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Thân cột: Thẻ dọc gọn từng tấm kiểu Rebuild CNC */}
            <div
              role="listbox"
              aria-label="Danh sách tấm tôn"
              className="flex-1 space-y-1 overflow-y-auto p-1.5 scroll-py-2"
            >
              {nesting.sheets.length === 0 ? (
                <div className="rounded-md border border-slate-800 bg-[#0E131B] p-2.5 text-center text-[11px] text-slate-400">
                  Chưa có tấm tôn nào.
                </div>
              ) : (
                nesting.sheets.map((sh, idx) => {
                  const active = idx === selectedSheetIdx;
                  const shMode = sh.effectiveRotationMode ?? globalRotationMode;
                  const shCoilCut =
                    sh.isCoilMode && sh.effectiveCutLengthMm && sh.effectiveCutLengthMm > 0
                      ? sh.effectiveCutLengthMm
                      : null;
                  const prevSheet = idx > 0 ? nesting.sheets[idx - 1] : null;
                  const showGroupDivider =
                    nesting.groupSummaries.length > 1 &&
                    (!prevSheet || Math.abs(prevSheet.thickness - sh.thickness) > 1e-6);
                  const utilColorClass =
                    sh.utilizationPct >= 85
                      ? 'text-emerald-300'
                      : sh.utilizationPct >= 65
                        ? 'text-amber-200'
                        : 'text-slate-300';

                  return (
                    <React.Fragment key={sh.sheetIndex}>
                      {showGroupDivider && (
                        <div className="px-1.5 pb-0.5 pt-1.5 text-[10px] font-semibold tracking-wide text-slate-400">
                          {sh.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} · Dày {formatCleanNumber(sh.thickness)} mm
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          sheetCardRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setSelectedSheetIdx(idx);
                          setHoveredPart(null);
                        }}
                        title={
                          sh.hasOrientationOverride
                            ? `Tấm #${sh.sheetIndex} đang dùng chế độ xoay riêng: ${ROTATION_SHORT_LABEL[shMode]}`
                            : `Tấm #${sh.sheetIndex} · ${sh.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} · Xoay: ${ROTATION_SHORT_LABEL[shMode]}`
                        }
                        className={`w-full rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                          active
                            ? sh.hasOrientationOverride
                              ? 'border-amber-400/90 border-l-2 border-l-amber-400 bg-amber-500/15 text-white shadow-xs'
                              : 'border-sky-400/80 border-l-2 border-l-sky-400 bg-sky-500/15 text-white shadow-xs'
                            : sh.hasOrientationOverride
                              ? 'border-amber-500/55 bg-amber-950/25 text-slate-200 hover:border-amber-400/80 hover:bg-amber-950/40 hover:text-white'
                              : 'border-slate-800 bg-[#0E131B] text-slate-300 hover:border-slate-700 hover:bg-slate-800/75 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {sh.hasOrientationOverride && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate text-[11.5px] font-semibold">
                              Tấm #{sh.sheetIndex}
                            </span>
                            {sh.hasOrientationOverride && (
                              <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/25 px-1 py-0.5 text-[9.5px] font-semibold leading-none text-amber-200 ring-1 ring-amber-400/55">
                                Xoay riêng
                              </span>
                            )}
                          </div>
                          <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${utilColorClass}`}>
                            {sh.utilizationPct}%
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] tabular-nums">
                          <span className="min-w-0 truncate text-slate-300">
                            {shCoilCut
                              ? `Cắt thực ${formatCleanNumber(shCoilCut)} mm`
                              : `${sh.placements.length} chi tiết`}
                          </span>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.2 font-medium ${
                              sh.hasOrientationOverride
                                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/45'
                                : 'bg-slate-800/90 text-slate-300'
                            }`}
                          >
                            {ROTATION_SHORT_LABEL[shMode]}
                          </span>
                        </div>
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {/* Chân cột: Bộ đếm N của M + gợi ý 4 phím mũi tên */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-[#0E131B] px-2.5 py-1.5 text-[11px] text-slate-300">
              <span aria-live="polite" className="font-semibold text-slate-100 tabular-nums">
                {totalUsedSheets > 0 ? `${selectedSheetIdx + 1} của ${totalUsedSheets}` : '0 của 0'}
              </span>
              <span className="whitespace-nowrap text-[10px] text-slate-400">↑ ↓ ← → đổi tấm</span>
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0D1117]">
          {/* Cảnh báo đỏ phôi vượt khổ tôn + nút 1-click Tự chia chiều L */}
          {nesting.oversizeAlerts.length > 0 && (
            <div className="shrink-0 border-b border-red-800/80 bg-red-950/85 px-3 py-2 text-xs text-red-100">
              <div className="flex items-center gap-2 font-semibold text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <span>
                  Phát hiện {nesting.oversizeAlerts.length} mục vượt khổ tôn ({formatCleanNumber(displaySheetWidth)} ×{' '}
                  {formatCleanNumber(displaySheetLength)} mm):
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
                          <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          Tự chia chiều L theo khổ tôn (Chia {alert.recommendedSplits})
                        </button>
                      ) : (
                        <span className="text-[11px] text-amber-200">
                          → Tăng số mảnh chia Lego (2, 3 hoặc 4 mảnh) ở mục này
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Thanh 2 trên bản vẽ gọn 1 dòng: Bộ chuyển tấm trước sau + Xoay Tấm #N + Về mặc định chung + Áp dụng tất cả + Phóng to Thu nhỏ Vừa khung */}
          <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-800 bg-[#0E131B] px-3 py-1.5 text-[11px]">
            {/* Trái: Bộ chuyển tấm trước sau */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={selectedSheetIdx <= 0}
                onClick={() => {
                  setSelectedSheetIdx((cur) => Math.max(0, cur - 1));
                  setHoveredPart(null);
                }}
                aria-label="Tấm trước"
                title="Tấm trước (Mũi tên lên hoặc trái)"
                className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trước</span>
              </button>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-slate-700/80 bg-[#0B0E14] px-2 py-0.5 font-semibold text-slate-100 tabular-nums">
                {activeSheet ? (
                  <>
                    <span className="text-sky-300">Tấm #{activeSheet.sheetIndex}</span>
                    <span className="text-slate-500">·</span>
                    <span className="font-normal text-slate-300">
                      {selectedSheetIdx + 1} của {totalUsedSheets}
                    </span>
                  </>
                ) : (
                  <span className="font-normal text-slate-400">0 của 0</span>
                )}
              </span>
              <button
                type="button"
                disabled={selectedSheetIdx >= totalUsedSheets - 1}
                onClick={() => {
                  setSelectedSheetIdx((cur) => Math.min(totalUsedSheets - 1, cur + 1));
                  setHoveredPart(null);
                }}
                aria-label="Tấm sau"
                title="Tấm sau (Mũi tên xuống hoặc phải)"
                className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
              >
                <span>Sau</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Phải: Xoay Tấm #N + Về mặc định chung + Áp dụng tất cả + Phóng to Thu nhỏ Vừa khung */}
            <div className="flex shrink-0 items-center gap-1.5">
              <div
                className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors ${
                  activeHasOverride
                    ? 'border-amber-400/90 bg-amber-950/35 ring-1 ring-amber-400/40'
                    : 'border-slate-700/90 bg-[#131B26]'
                }`}
              >
                {activeSheet && (
                  <span
                    title={
                      activeHasOverride
                        ? `Tấm #${activeSheet.sheetIndex} đang dùng chế độ xoay riêng (${ROTATION_SHORT_LABEL[activeRotationMode]})`
                        : `Đang chỉnh chế độ xoay cho Tấm #${activeSheet.sheetIndex}`
                    }
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                      activeHasOverride
                        ? 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/60'
                        : 'text-slate-300'
                    }`}
                  >
                    {activeHasOverride && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {activeHasOverride
                        ? `Đang xoay riêng Tấm #${activeSheet.sheetIndex}`
                        : `Xoay Tấm #${activeSheet.sheetIndex}`}
                    </span>
                  </span>
                )}

                <div className="inline-flex items-center rounded border border-slate-700 bg-[#0B0E14] p-0.5">
                  {(
                    [
                      { id: '0', lbl: '0°', title: 'Xếp thẳng 0° theo chiều dài tấm tôn cho tấm đang xem' },
                      {
                        id: '90',
                        lbl: '90°',
                        title: 'Xoay phôi đứng 90° theo bề rộng tấm tôn cho tấm đang xem',
                      },
                      {
                        id: '0-90',
                        lbl: '0°–90°',
                        title: 'Tự chọn 0° hoặc 90° thẳng hàng gọn nhất cho tấm đang xem',
                      },
                    ] as Array<{ id: NestingRotationMode; lbl: string; title: string }>
                  ).map((rm) => {
                    const active = activeRotationMode === rm.id;
                    return (
                      <button
                        key={rm.id}
                        type="button"
                        title={rm.title}
                        onClick={() => handleSelectSheetRotation(rm.id)}
                        className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                          active
                            ? 'bg-sky-600 text-white shadow-xs'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        {rm.id === '90' && <RotateCw className="h-3 w-3" aria-hidden="true" />}
                        <span>{rm.lbl}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectSheetRotation(activeRotationMode === 'smart' ? '0' : 'smart')
                  }
                  title="Xoay thông minh tối ưu tôn thừa cho tấm đang xem: tự chọn 0° hoặc 90°, lồng ngược 180° ăn khớp ngàm và đầu vát, xếp chéo Vành tròn và điền Tai Treo vào khe trống."
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors ${
                    activeRotationMode === 'smart'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-xs'
                      : 'border-slate-700 bg-[#0B0E14] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Sparkles className="h-3 w-3 text-amber-300" aria-hidden="true" />
                  <span>Thông minh</span>
                </button>

                {nesting.sheets.length > 0 && activeHasOverride && (
                  <button
                    type="button"
                    onClick={handleResetSheetRotationToGlobal}
                    title={`Bỏ xoay riêng Tấm #${activeSheet?.sheetIndex ?? ''} và dùng lại chế độ chung (${ROTATION_SHORT_LABEL[globalRotationMode]})`}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-amber-400/75 bg-amber-500/20 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-100 transition-colors hover:bg-amber-500/30"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Về mặc định chung</span>
                  </button>
                )}

                {nesting.sheets.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyRotationToAllSheets}
                    title={`Áp dụng chế độ xoay "${ROTATION_SHORT_LABEL[activeRotationMode]}" của tấm đang xem cho tất cả các tấm`}
                    className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                      activeHasOverride || hasAnyOverride
                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                        : 'border-slate-700 bg-[#0B0E14] text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    Áp dụng tất cả
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(12, z * 1.25))}
                  className="rounded border border-slate-700 bg-slate-800/90 p-1 text-slate-200 transition-colors hover:bg-slate-700"
                  title="Phóng to"
                  aria-label="Phóng to"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.4, z * 0.8))}
                  className="rounded border border-slate-700 bg-slate-800/90 p-1 text-slate-200 transition-colors hover:bg-slate-700"
                  title="Thu nhỏ"
                  aria-label="Thu nhỏ"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-sky-500/60 bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-sky-500"
                  title="Vừa khung nhìn"
                >
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                  <span>Vừa khung</span>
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
              style={isPanning ? { transition: 'none' } : undefined}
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

              {/* Vùng Phần cuộn chưa cắt [X_end .. sheetL] (chỉ Tôn cuộn, không tính là tôn thừa) */}
              {activeSheet.isCoilMode &&
                activeSheet.effectiveCutLengthMm &&
                activeSheet.effectiveCutLengthMm < sheetL - 1 &&
                (() => {
                  const xCut = activeSheet.effectiveCutLengthMm;
                  const uncutW = sheetL - xCut;
                  const topLeft = mapPt(xCut, sheetW);
                  const center = mapPt(xCut + uncutW / 2, sheetW / 2);
                  const lbl = `Phần cuộn chưa cắt (${formatCleanNumber(uncutW)} mm)`;
                  const fz = Math.max(
                    16,
                    Math.min(36, (uncutW * 0.8) / Math.max(10, lbl.length * 0.56), sheetW * 0.14),
                  );
                  return (
                    <g className="pointer-events-none select-none">
                      <rect
                        x={topLeft.x}
                        y={topLeft.y}
                        width={uncutW}
                        height={sheetW}
                        fill="rgba(148, 163, 184, 0.08)"
                      />
                      {uncutW >= 220 && (
                        <text
                          x={center.x}
                          y={center.y + fz * 0.35}
                          fill="#94a3b8"
                          fontSize={fz}
                          fontWeight={600}
                          textAnchor="middle"
                        >
                          {lbl}
                        </text>
                      )}
                    </g>
                  );
                })()}

              {/* Kích thước phủ bì khổ tôn / chiều dài cắt thực Tôn cuộn */}
              <text
                x={padX + sheetL / 2}
                y={padY - dimFont * 0.6}
                fill={activeSheet.isCoilMode ? '#fcd34d' : '#4ade80'}
                fontSize={dimFont}
                fontWeight={700}
                textAnchor="middle"
              >
                Tấm #{activeSheet.sheetIndex}/{nesting.sheets.length} ·{' '}
                {activeSheet.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} t=
                {formatCleanNumber(activeSheet.thickness)}mm · {formatCleanNumber(sheetW)} ×{' '}
                {formatCleanNumber(sheetL)} mm
                {activeSheet.isCoilMode && activeSheet.effectiveCutLengthMm
                  ? ` · Cắt thực ${formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (${activeSheet.utilizationPct}%)`
                  : ''}{' '}
                · Xoay: {ROTATION_SHORT_LABEL[activeRotationMode]}
                {activeHasOverride ? ' (Riêng)' : ''}
              </text>
              {activeSheet.isCoilMode && activeSheet.effectiveCutLengthMm && (
                <text
                  x={padX + activeSheet.effectiveCutLengthMm / 2}
                  y={padY + sheetW + dimFont * 1.15}
                  fill="#fbbf24"
                  fontSize={dimFont * 0.88}
                  fontWeight={700}
                  textAnchor="middle"
                >
                  Cắt thực: {formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (Hiệu suất vùng cắt:{' '}
                  {activeSheet.utilizationPct}%)
                </text>
              )}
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

              {/* 3a. Các mảng tôn thừa thực đạt ngưỡng tái sử dụng */}
              {activeSheet.remnantPlan?.enabled && activeSheet.remnantPlan.remnants.length > 0 && (
                <g className="pointer-events-none select-none">
                  {activeSheet.remnantPlan.remnants.map((rem) => {
                    const topLeft = mapPt(rem.x, rem.y + rem.height);
                    const center = mapPt(rem.x + rem.width / 2, rem.y + rem.height / 2);
                    const lbl = `Tôn thừa: ${formatCleanNumber(rem.width)} × ${formatCleanNumber(rem.height)}`;
                    const maxFontByW = (rem.width * 0.85) / Math.max(8, lbl.length * 0.58);
                    const maxFontByH = rem.height * 0.28;
                    const remFont = Math.max(14, Math.min(38, maxFontByW, maxFontByH));
                    return (
                      <g key={rem.id}>
                        <rect
                          x={topLeft.x}
                          y={topLeft.y}
                          width={rem.width}
                          height={rem.height}
                          fill="rgba(20, 184, 166, 0.11)"
                          stroke="#2dd4bf"
                          strokeWidth={1.1}
                          strokeDasharray="10 6"
                          vectorEffect="non-scaling-stroke"
                        />
                        <text
                          x={center.x}
                          y={center.y + remFont * 0.35}
                          fill="#5eead4"
                          stroke="#0f172a"
                          strokeWidth={Math.max(2.5, remFont * 0.18)}
                          paintOrder="stroke"
                          fontSize={remFont}
                          fontWeight={700}
                          textAnchor="middle"
                        >
                          {lbl}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {/* 3b. Các đường cắt khoanh tách tôn thừa & đường cắt đứt Tôn cuộn tại X_end */}
              {activeSheet.remnantPlan && activeSheet.remnantPlan.cutLines.length > 0 && (
                <g className="pointer-events-none select-none">
                  {activeSheet.remnantPlan.cutLines.map((rc) => {
                    const p1 = mapPt(rc.x1, rc.y1);
                    const p2 = mapPt(rc.x2, rc.y2);
                    return (
                      <line
                        key={rc.id}
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={rc.kind === 'main-y' ? '#fbbf24' : '#2dd4bf'}
                        strokeWidth={rc.kind === 'main-y' ? 2.2 : 1.7}
                        strokeDasharray="12 6"
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </g>
              )}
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
            </div>
          </div>
        )}

        {/* Thanh trạng thái đáy — 100% tiếng Việt phổ thông */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300">
          <span className="text-emerald-400">Khung khổ tôn (chỉ tham khảo)</span>
          <span className="text-slate-600">·</span>
          <span className="text-white">Đường cắt &amp; lỗ</span>
          <span className="text-slate-600">·</span>
          <span className="text-orange-300">Số cam: nhãn in PDF</span>
          {activeSheet?.isCoilMode && activeSheet.effectiveCutLengthMm && (
            <>
              <span className="text-slate-600">·</span>
              <span className="font-semibold text-amber-300">
                Cắt thực: {formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (
                {activeSheet.utilizationPct}%)
              </span>
            </>
          )}
          {activeSheet?.remnantPlan?.enabled && activeSheet.remnantPlan.remnants.length > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-teal-300">
                Tôn thừa: {activeSheet.remnantPlan.remnants.length} mảng (
                {(activeSheet.remnantPlan.totalRemnantAreaMm2 / 1_000_000).toFixed(2)} m²)
              </span>
            </>
          )}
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
              <span className="font-semibold text-emerald-300">Cắt Trùng Đường: giữ neo, đứt trục Y</span>
            </>
          )}
        </div>
      </div>
        </div>

        {/* Cột dọc cố định bên phải: Phạm vi + Bộ lọc + Danh sách mục + Nút xuất ghim đáy */}
        <aside className="flex w-[280px] shrink-0 flex-col border-l border-slate-800 bg-[#131922] text-xs">
          {/* Chọn chế độ 1 mục hoặc Hàng loạt */}
          <div className="shrink-0 border-b border-slate-800 bg-[#0E131B] p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
              <Filter className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Phạm vi Trải tấm</span>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700/90 bg-[#0B0E14] p-0.5">
              <button
                type="button"
                onClick={() => onChangeScope('single')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  scope === 'single'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                1 mục hiện tại
              </button>
              <button
                type="button"
                onClick={() => onChangeScope('batch')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  scope === 'batch'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                Hàng loạt ({batchItems.length})
              </button>
            </div>
          </div>

          {/* Nội dung cuộn dọc: Bộ lọc + Danh sách mục */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {scope === 'batch' ? (
              <>
                {batchItems.length > 0 && (
                  <div className="shrink-0 space-y-1.5 border-b border-slate-800 bg-[#0E131B]/80 p-2.5 text-[11px]">
                    <div className="flex items-center justify-between text-slate-300">
                      <span>Đã chọn xếp tấm</span>
                      <span className="font-semibold text-emerald-300 tabular-nums">
                        {selectedBatchIds.length} trong {batchItems.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={filterLsx}
                        onChange={(e) => setFilterLsx(e.target.value)}
                        aria-label="Lọc theo LSX"
                        className="rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-[11px] font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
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
                        className="rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-[11px] font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
                      >
                        <option value="ALL">Mọi Độ Dày</option>
                        {uniqueThicknessList.map((thk) => (
                          <option key={thk} value={String(thk)}>
                            {formatCleanNumber(thk)} mm
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(selectedBatchIds);
                          filteredBatchItems.forEach((it) => next.add(it.id));
                          onChangeSelectedBatchIds(Array.from(next));
                        }}
                        className="rounded border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-[10.5px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                      >
                        Chọn lọc ({filteredBatchItems.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const removeSet = new Set(filteredBatchItems.map((it) => it.id));
                          onChangeSelectedBatchIds(
                            selectedBatchIds.filter((id) => !removeSet.has(id)),
                          );
                        }}
                        className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200 transition-colors hover:bg-slate-700"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
                  {batchItems.length === 0 ? (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 p-2.5 text-[11px] leading-relaxed text-amber-200">
                      Vẽ Hàng Loạt đang trống — hãy chọn thông số ở cột trái và bấm{' '}
                      <strong>&ldquo;Lưu vẽ hàng loạt&rdquo;</strong>, hoặc nhập Excel tại Vẽ Hàng Loạt.
                    </div>
                  ) : filteredBatchItems.length === 0 ? (
                    <div className="p-2 text-center text-[11px] text-slate-400">
                      Không có mục nào khớp bộ lọc LSX và Độ Dày hiện tại.
                    </div>
                  ) : (
                    filteredBatchItems.map((it) => {
                      const checked = selectedBatchIds.includes(it.id);
                      const code = (it.meta.lsx ?? defaultLsx).trim();
                      const productLbl = getProductDisplayLabel(it.flangeType, it.params);
                      const dimText =
                        'L' in it.params && 'W' in it.params
                          ? `${formatCleanNumber(it.params.L)}×${formatCleanNumber(it.params.W)}`
                          : 'L' in it.params
                            ? `L=${formatCleanNumber(it.params.L)}`
                            : 'dIn' in it.params
                              ? `Ø${formatCleanNumber(it.params.dIn)}`
                              : `L1=${formatCleanNumber(it.params.L1)}`;
                      return (
                        <label
                          key={it.id}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] transition-colors ${
                            checked
                              ? 'border-emerald-500/55 bg-emerald-950/35 text-emerald-100'
                              : 'border-slate-800 bg-[#0E131B] text-slate-400 hover:border-slate-700'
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
                            className="shrink-0 accent-emerald-500"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <div className="flex min-w-0 items-center gap-1">
                                {it.meta.itemNo && (
                                  <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.2 font-mono text-[10px] font-bold text-amber-200">
                                    {it.meta.itemNo}
                                  </span>
                                )}
                                <span className="truncate font-semibold text-slate-100">
                                  {productLbl}
                                </span>
                              </div>
                              <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.2 text-[10.5px] font-semibold text-emerald-300 tabular-nums">
                                ×{it.meta.quantity}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-300 tabular-nums">
                              {code && <span className="font-mono text-sky-300">{code}</span>}
                              <span>{dimText}</span>
                              <span className="text-slate-400">t{formatCleanNumber(it.params.thickness)}</span>
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="p-3 text-[11.5px] text-slate-300">
                <p className="leading-relaxed">
                  Đang trải tấm cho <strong className="text-white">1 mục hiện tại</strong> trên Bản Vẽ.
                </p>
                {batchItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeScope('batch')}
                    className="mt-2.5 w-full rounded-md border border-sky-500/50 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                  >
                    Chuyển sang Hàng loạt ({batchItems.length} mục)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Cụm nút Xuất ZIP, CNC và PDF ghim đáy cột phải — nén gọn 2 hàng */}
          <div className="shrink-0 space-y-1.5 border-t border-slate-800 bg-[#0E131B] p-2.5">
            <button
              type="button"
              disabled={totalUsedSheets === 0}
              onClick={onDownloadAllZip}
              className="flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-2 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-sky-500 disabled:opacity-40"
              title="Xem trước tất cả tấm và tải gói ZIP chứa file CNC từng tấm tôn"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tải gói ZIP cắt CNC ({totalUsedSheets} tấm)</span>
            </button>
            <div className={`grid gap-1.5 ${activeSheet ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {activeSheet && (
                <button
                  type="button"
                  onClick={() => onDownloadSheetCnc(activeSheet)}
                  className="flex items-center justify-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-slate-100 transition-colors hover:bg-slate-700"
                  title="Xem trước và tải file cắt CNC cho tấm đang xem"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  <span>CNC Tấm #{activeSheet.sheetIndex}</span>
                </button>
              )}
              <button
                type="button"
                disabled={totalUsedSheets === 0}
                onClick={onExportNestingPdf}
                className="flex items-center justify-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-amber-200 transition-colors hover:bg-slate-700 disabled:opacity-40"
                title="Xem trước bản vẽ Trải tấm PDF A4 Đen-Trắng và tải file"
              >
                <FileText className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                <span>Xuất PDF</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
