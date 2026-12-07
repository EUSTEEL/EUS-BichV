import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  Download,
  FileText,
  Layers,
  Settings,
  Table2,
} from 'lucide-react';
import { BatchDock } from './batch/BatchDock';
import { BatchTableViewport } from './batch/BatchTableViewport';
import { Cad2DViewport } from './core/components/Cad2DViewport';
import { Cnc2DViewport } from './core/components/Cnc2DViewport';
import { GlobalSettingsModal } from './core/components/GlobalSettingsModal';
import { NestingViewport } from './core/components/NestingViewport';
import { PdfPreviewModal } from './core/components/PdfPreviewModal';
import { SmartContextMenu } from './core/components/SmartContextMenu';
import { TopParamRibbon } from './core/components/TopParamRibbon';
import { Viewport3DFrame } from './core/components/Viewport3DFrame';
import {
  exportBatchToDxf,
  exportNestingSheetToDxf,
  exportNestingToZip,
  exportSingleItemToDxf,
} from './core/dxfExporter';
import {
  buildBatchExportFilename,
  buildNestingArchiveFilename,
  buildNestingSheetDxfFilename,
  buildSingleExportFilename,
  triggerFileDownload,
} from './core/fileNaming';
import {
  buildDefaultParamsWithSettings,
  createNestingConfigFromSettings,
  loadGlobalSettings,
} from './core/globalSettings';
import { computeNestingLayout, resolveNestingTagMap } from './core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToBlob } from './core/pdfExporter';
import { isRectFlangeId } from './core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichVParams,
  ContextTargetKind,
  DxfExportOptions,
  GlobalSettings,
  NestedSheet,
  NestingSheetConfig,
  OversizePartAlert,
  PdfExportOptions,
  Phase1FlangeId,
  RibbonPopoverId,
  SmartContextMenuState,
  TaiTreoUParams,
  TaiTreoVParams,
  ViewportTab,
} from './core/types';
import {
  ACCESSORY_CATEGORY_MODULES,
  FLANGE_CATEGORY_MODULES,
  getFlangeModule,
} from './flanges/registry';

function makeUid(): string {
  return `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createInitialBatch(settings: GlobalSettings): BatchFlangeItem[] {
  const defaultType = settings.defaults.productType;
  const fallbackPool: Phase1FlangeId[] = [
    'bich-v-vuong',
    'bich-u-vuong',
    'vanh-v-tron',
    'tai-treo-v',
  ];
  const types: Phase1FlangeId[] = [defaultType];
  for (const t of fallbackPool) {
    if (!types.includes(t) && types.length < 4) {
      types.push(t);
    }
  }

  const itemNos = ['33', '34', '35', '36'];
  return types.map((t, idx) => {
    const mod = getFlangeModule(t);
    return {
      id: idx === 0 ? 'init-1' : `init-${idx + 1}`,
      flangeType: t,
      meta: {
        lsx: '10016',
        itemNo: itemNos[idx] ?? String(idx + 1),
        quantity: t === 'tai-treo-v' || t === 'tai-treo-u' ? 10 : idx === 0 ? 1 : 2,
      },
      params: buildDefaultParamsWithSettings(t, mod.createDefaultParams(), settings),
    };
  });
}

export const App: React.FC = () => {
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>(() => loadGlobalSettings());
  const [lsx, setLsx] = useState('10016');
  const [items, setItems] = useState<BatchFlangeItem[]>(() => createInitialBatch(globalSettings));
  const [activeId, setActiveId] = useState<string>('init-1');

  // UI v2.0 mặc định mở vào Không gian bản vẽ CAD 2D AutoCAD Model Space
  const [viewportTab, setViewportTab] = useState<ViewportTab>('cad');
  const [openPopover, setOpenPopover] = useState<RibbonPopoverId>(null);
  const [smartMenu, setSmartMenu] = useState<SmartContextMenuState | null>(null);
  const [fitSignal, setFitSignal] = useState(0);

  // Modals & Dropdowns
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [dxfMenuOpen, setDxfMenuOpen] = useState(false);

  // Điều khiển 3D & Xuất file
  const [showDuct3D, setShowDuct3D] = useState(true);
  const [explode3D, setExplode3D] = useState(0);
  const [dxfOptions, setDxfOptions] = useState<DxfExportOptions>(() => ({
    includeDim: true,
    includeMark: globalSettings.output.markDefaultEnabled,
  }));
  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>(() => ({
    roundSymmetricInteger: globalSettings.output.pdfRoundSymmetricInteger,
    itemsPerPage: globalSettings.output.pdfItemsPerPage,
    breakPageOnLsxChange: globalSettings.output.pdfBreakOnLsxChange,
  }));
  const [nestingConfig, setNestingConfig] = useState<NestingSheetConfig>(() =>
    createNestingConfigFromSettings(globalSettings),
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const viewportStageRef = useRef<HTMLDivElement | null>(null);
  const last3DMeshHitRef = useRef<{ ts: number; target: ContextTargetKind } | null>(null);
  const dxfSplitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dxfMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (dxfSplitRef.current && !dxfSplitRef.current.contains(e.target as Node)) {
        setDxfMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDxfMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [dxfMenuOpen]);

  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const activeItem = useMemo(
    () => items.find((it) => it.id === activeId) ?? items[0],
    [items, activeId],
  );

  const activeItemLsx = (activeItem.meta.lsx ?? lsx).trim();

  const activeModule = useMemo(
    () => getFlangeModule(activeItem.flangeType),
    [activeItem.flangeType],
  );

  const batchLsxLabel = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? lsx).trim();
      if (code) set.add(code);
    });
    const list = Array.from(set);
    if (list.length === 1) return list[0];
    if (list.length > 1) return list.slice(0, 3).join('-');
    return lsx.trim();
  }, [items, lsx]);

  // Tính toán tất cả mục kèm LSX + Cài đặt chung
  const computedEntries = useMemo(
    () =>
      items.map((it, idx) => {
        const itemLsx = (it.meta.lsx ?? lsx).trim();
        return {
          id: it.id,
          lsx: itemLsx,
          meta: { ...it.meta, lsx: itemLsx },
          result: getFlangeModule(it.flangeType).compute(it.params, {
            lsx: itemLsx,
            itemNo: it.meta.itemNo,
            autoIndex: idx + 1,
            settings: globalSettings,
          }),
        };
      }),
    [items, lsx, globalSettings],
  );

  const activeComputed = useMemo(
    () =>
      computedEntries.find((e) => e.id === activeItem.id)?.result ??
      activeModule.compute(activeItem.params, {
        lsx: activeItemLsx,
        itemNo: activeItem.meta.itemNo,
        autoIndex: 1,
        settings: globalSettings,
      }),
    [computedEntries, activeItem, activeItemLsx, activeModule, globalSettings],
  );

  // Tính toán Trải tấm (Nesting) gom nhóm duy nhất theo độ dày tôn (t)
  const nestingResult = useMemo(() => {
    const tagMap = resolveNestingTagMap(
      items.map((it) => ({
        id: it.id,
        lsx: (it.meta.lsx ?? lsx).trim(),
        itemNo: it.meta.itemNo,
      })),
    );

    const nestingInputs = items.map((it, idx) => {
      const itemLsx = (it.meta.lsx ?? lsx).trim();
      const mod = getFlangeModule(it.flangeType);
      const computed = mod.compute(it.params, {
        lsx: itemLsx,
        itemNo: it.meta.itemNo,
        autoIndex: idx + 1,
        markTagOverride: tagMap.get(it.id),
        forceMark: nestingConfig.laserMarkEnabled,
        settings: globalSettings,
      });
      const metrics = computed.summary.metrics;
      let totalLengthL: number | undefined;
      if (isRectFlangeId(it.flangeType)) {
        const p = it.params as BichVParams;
        const val = p.swapOuterBars ? metrics.L_in : metrics.L_CAD;
        if (typeof val === 'number') totalLengthL = val;
      }
      return {
        id: it.id,
        lsx: itemLsx,
        itemNo: tagMap.get(it.id) ?? it.meta.itemNo,
        flangeType: it.flangeType,
        thickness: it.params.thickness,
        quantity: it.meta.quantity,
        totalLengthL,
        computed,
      };
    });
    return computeNestingLayout(nestingInputs, nestingConfig);
  }, [items, lsx, nestingConfig, globalSettings]);

  const createDefaultParamsForType = (type: Phase1FlangeId): AnyFlangeParams => {
    const base = getFlangeModule(type).createDefaultParams();
    return buildDefaultParamsWithSettings(type, base, globalSettings);
  };

  const updateActiveParams = (nextParams: AnyFlangeParams) => {
    setItems((prev) =>
      prev.map((it) => (it.id === activeItem.id ? { ...it, params: nextParams } : it)),
    );
  };

  const updateActiveMeta = (patch: Partial<BatchFlangeItem['meta']>) => {
    if (patch.lsx !== undefined) {
      setLsx(patch.lsx);
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === activeItem.id ? { ...it, meta: { ...it.meta, ...patch } } : it,
      ),
    );
  };

  const switchActiveFlangeType = (nextType: Phase1FlangeId) => {
    setOpenPopover(null);
    setSmartMenu(null);
    if (viewportTab === 'table' || viewportTab === 'nesting') {
      setViewportTab('cad');
    }
    if (nextType === activeItem.flangeType) return;

    const fresh = createDefaultParamsForType(nextType);
    const prevType = activeItem.flangeType;
    const prevParams = activeItem.params;

    if (isRectFlangeId(prevType) && isRectFlangeId(nextType)) {
      const oldRect = prevParams as BichVParams;
      const newRect = fresh as BichVParams;
      newRect.L = oldRect.L;
      newRect.W = oldRect.W;
      newRect.thickness = oldRect.thickness;
    } else if (
      (prevType === 'tai-treo-v' || prevType === 'tai-treo-u') &&
      (nextType === 'tai-treo-v' || nextType === 'tai-treo-u')
    ) {
      const oldTai = prevParams as TaiTreoVParams | TaiTreoUParams;
      const newTai = fresh as TaiTreoVParams | TaiTreoUParams;
      newTai.L1 = oldTai.L1;
      newTai.L2 = oldTai.L2;
      newTai.W = oldTai.W;
      newTai.thickness = oldTai.thickness;
    }

    setItems((prev) =>
      prev.map((it) =>
        it.id === activeItem.id ? { ...it, flangeType: nextType, params: fresh } : it,
      ),
    );
  };

  const handleAddItem = (type: Phase1FlangeId) => {
    const currentLsx = activeItemLsx || lsx.trim();
    const sameLsxItems = items.filter((it) => (it.meta.lsx ?? lsx).trim() === currentLsx);
    const maxItemNum = sameLsxItems.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const newItem: BatchFlangeItem = {
      id: makeUid(),
      flangeType: type,
      meta: {
        lsx: currentLsx,
        itemNo: maxItemNum > 0 ? String(maxItemNum + 1) : String(items.length + 1),
        quantity: type === 'tai-treo-v' || type === 'tai-treo-u' ? 10 : 1,
      },
      params: createDefaultParamsForType(type),
    };
    setItems((prev) => [...prev, newItem]);
    setActiveId(newItem.id);
  };

  const handleDuplicateItem = (id: string) => {
    const src = items.find((it) => it.id === id);
    if (!src) return;
    const srcLsx = (src.meta.lsx ?? lsx).trim();
    const sameLsxItems = items.filter((it) => (it.meta.lsx ?? lsx).trim() === srcLsx);
    const maxItemNum = sameLsxItems.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const copy: BatchFlangeItem = {
      id: makeUid(),
      flangeType: src.flangeType,
      meta: {
        ...src.meta,
        lsx: srcLsx,
        itemNo: maxItemNum > 0 ? String(maxItemNum + 1) : '',
      },
      params: structuredClone(src.params),
    };
    setItems((prev) => [...prev, copy]);
    setActiveId(copy.id);
    notify('Đã nhân bản mục mới.');
  };

  const handleDeleteItem = (id: string) => {
    if (items.length <= 1) return;
    const remaining = items.filter((it) => it.id !== id);
    setItems(remaining);
    if (activeId === id) {
      setActiveId(remaining[0].id);
    }
  };

  const handleBulkImport = (imported: BatchFlangeItem[], mode: 'append' | 'replace') => {
    if (imported.length === 0) return;
    const normalized = imported.map((it) => ({
      ...it,
      meta: { ...it.meta, lsx: (it.meta.lsx ?? lsx).trim() },
    }));
    if (mode === 'replace') {
      setItems(normalized);
      setActiveId(normalized[0].id);
    } else {
      setItems((prev) => [...prev, ...normalized]);
      setActiveId(normalized[0].id);
    }
    notify(`Đã nhập ${normalized.length} mục.`);
  };

  const handleAutoSplitOversize = (alert: OversizePartAlert) => {
    if (!isRectFlangeId(alert.flangeType)) return;
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== alert.itemId) return it;
        const p = it.params as BichVParams;
        return {
          ...it,
          params: {
            ...p,
            swapOuterBars: true,
            moduleSplit: {
              count: alert.recommendedSplits,
              customLengths: [],
            },
          },
        };
      }),
    );
    notify(
      `Đã tự chia ${alert.itemNo ? `Mục ${alert.itemNo}` : alert.partLabel} thành ${alert.recommendedSplits} đoạn theo chiều L (L lọt lòng).`,
    );
  };

  // === XUẤT DXF / PDF / NESTING ===
  const handleExportSingleDxf = () => {
    const dxfContent = exportSingleItemToDxf(activeComputed, dxfOptions);
    const filename = buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'dxf');
    triggerFileDownload(dxfContent, filename, 'application/dxf');
    notify(`Đã xuất phôi CNC: ${filename}`);
  };

  const handleExportSinglePdf = () => {
    const blob = exportPdfToBlob(
      activeItemLsx,
      [{ lsx: activeItemLsx, meta: activeItem.meta, result: activeComputed }],
      pdfOptions,
    );
    const filename = buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất bản vẽ đột PDF: ${filename}`);
  };

  const handleExportBatchDxf = () => {
    const dxfContent = exportBatchToDxf(
      computedEntries.map((e) => ({ itemNo: e.meta.itemNo, result: e.result })),
      dxfOptions,
    );
    const filename = buildBatchExportFilename(batchLsxLabel, 'dxf');
    triggerFileDownload(dxfContent, filename, 'application/dxf');
    notify(`Đã xuất DXF gộp (${items.length} mục): ${filename}`);
  };

  const handleExportBatchPdf = () => {
    const blob = exportPdfToBlob(
      batchLsxLabel,
      computedEntries.map((e) => ({ lsx: e.lsx, meta: e.meta, result: e.result })),
      pdfOptions,
    );
    const filename = buildBatchExportFilename(batchLsxLabel, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF gộp (${items.length} mục, ${pdfOptions.itemsPerPage} mục/trang): ${filename}`);
  };

  const handleDownloadNestingSheetDxf = (sheet: NestedSheet) => {
    const { dxfText, removedCoEdgeOverlaps } = exportNestingSheetToDxf(
      sheet,
      nestingConfig.coEdge,
    );
    const filename = buildNestingSheetDxfFilename(batchLsxLabel, sheet.thickness, sheet.sheetIndex);
    triggerFileDownload(dxfText, filename, 'application/dxf');
    const coNote =
      nestingConfig.coEdge && removedCoEdgeOverlaps > 0
        ? ` (đã khử ${removedCoEdgeOverlaps} cạnh trùng Co-Edge)`
        : '';
    notify(`Đã xuất DXF Tấm ${sheet.sheetIndex}: ${filename}${coNote}`);
  };

  const handleDownloadNestingZip = async () => {
    if (nestingResult.sheets.length === 0) return;
    const { zipBlob, fileNames } = await exportNestingToZip(batchLsxLabel, nestingResult);
    const filename = buildNestingArchiveFilename(batchLsxLabel, 'zip');
    triggerFileDownload(zipBlob, filename, 'application/zip');
    notify(`Đã xuất gói ZIP Trải tấm (${fileNames.length} file DXF): ${filename}`);
  };

  const handleExportNestingPdf = () => {
    if (nestingResult.sheets.length === 0) return;
    const blob = exportNestingPdfBlob(batchLsxLabel, nestingResult);
    const filename = buildNestingArchiveFilename(batchLsxLabel, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF Trải tấm (${nestingResult.sheets.length} tấm): ${filename}`);
  };

  const handleSaveGlobalSettings = (next: GlobalSettings) => {
    setGlobalSettings(next);
    setPdfOptions({
      itemsPerPage: next.output.pdfItemsPerPage,
      roundSymmetricInteger: next.output.pdfRoundSymmetricInteger,
      breakPageOnLsxChange: next.output.pdfBreakOnLsxChange,
    });
    setNestingConfig(createNestingConfigFromSettings(next));
    setDxfOptions((prev) => ({
      ...prev,
      includeMark: next.output.markDefaultEnabled,
    }));
    notify('Đã lưu Cài đặt chung hệ thống.');
  };

  const openSmartContextMenu = (x: number, y: number, target: ContextTargetKind) => {
    setOpenPopover(null);
    setSmartMenu({ x, y, target });
  };

  const handle3DMeshContextMenu = (_x: number, _y: number, target: ContextTargetKind) => {
    last3DMeshHitRef.current = { ts: Date.now(), target };
  };

  const handleSwitchWorkspaceTab = (tab: ViewportTab) => {
    setSmartMenu(null);
    setOpenPopover(null);
    setViewportTab(tab);
  };

  const isActiveAccessory =
    activeItem.flangeType === 'tai-treo-v' || activeItem.flangeType === 'tai-treo-u';
  const ductAutoHiddenBySplit =
    isRectFlangeId(activeItem.flangeType) &&
    ((activeItem.params as BichVParams).moduleSplit?.count ?? 1) >= 2;
  const showParamRibbon =
    viewportTab === 'cad' || viewportTab === 'cnc2d' || viewportTab === '3d';

  const ActiveScene3D = activeModule.Scene3D;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#1E242B] text-slate-100">
      {/* === HÀNG 1: THANH CÔNG CỤ CHÍNH TỪ TRÁI SANG PHẢI === */}
      <header className="z-30 flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 bg-[#151A21] px-2.5 py-1 text-xs">
        {/* BÊN TRÁI: Thương hiệu + 2 nhóm sản phẩm */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1.5 pr-1">
            <div className="flex h-6 w-6 items-center justify-center rounded bg-sky-600 text-[10px] font-black text-white shadow-inner">
              V
            </div>
            <span className="text-[12.5px] font-black tracking-tight text-white">EUS-BichV</span>
          </div>

          <div className="h-5 w-px bg-slate-700/80" />

          {/* Nhóm 1: Hệ Bích */}
          <div className="flex flex-wrap items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900/80 p-0.5">
            {FLANGE_CATEGORY_MODULES.map((mod) => {
              const active =
                activeItem.flangeType === mod.id &&
                viewportTab !== 'table' &&
                viewportTab !== 'nesting';
              return (
                <button
                  key={mod.id}
                  type="button"
                  title={mod.description}
                  onClick={() => switchActiveFlangeType(mod.id)}
                  className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {mod.shortName}
                </button>
              );
            })}
          </div>

          <div className="h-5 w-px bg-slate-700/80" />

          {/* Nhóm 2: Tai treo V/U */}
          <div className="flex items-center gap-0.5 rounded-md border border-slate-700/80 bg-slate-900/80 p-0.5">
            {ACCESSORY_CATEGORY_MODULES.map((mod) => {
              const active =
                activeItem.flangeType === mod.id &&
                viewportTab !== 'table' &&
                viewportTab !== 'nesting';
              return (
                <button
                  key={mod.id}
                  type="button"
                  title={mod.description}
                  onClick={() => switchActiveFlangeType(mod.id)}
                  className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {mod.shortName}
                </button>
              );
            })}
          </div>
        </div>

        {/* BÊN PHẢI: Bảng LSX | Trải tấm | CAD/Phôi 2D/3D | PDF | DXF | Cài đặt */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Bảng LSX */}
          <button
            type="button"
            onClick={() =>
              handleSwitchWorkspaceTab(viewportTab === 'table' ? 'cad' : 'table')
            }
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
              viewportTab === 'table'
                ? 'border-sky-400 bg-sky-600 text-white'
                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Table2 className="h-3.5 w-3.5 text-sky-400" />
            <span>Bảng LSX ({items.length})</span>
          </button>

          {/* Trải tấm */}
          <button
            type="button"
            onClick={() =>
              handleSwitchWorkspaceTab(viewportTab === 'nesting' ? 'cad' : 'nesting')
            }
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
              viewportTab === 'nesting'
                ? 'border-sky-400 bg-sky-600 text-white'
                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-emerald-400" />
            <span>Trải tấm</span>
            {nestingResult.oversizeAlerts.length > 0 && (
              <span
                className="inline-flex items-center gap-0.5 rounded bg-amber-500 px-1 py-0.2 text-[9.5px] font-black text-slate-950"
                title="Có phôi vượt khổ tôn"
              >
                <AlertTriangle className="h-2.5 w-2.5" />
                {nestingResult.oversizeAlerts.length}
              </span>
            )}
          </button>

          <div className="h-5 w-px bg-slate-700/80" />

          {/* Chế độ hiển thị: CAD | Phôi 2D | 3D */}
          <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
            {(
              [
                { id: 'cad', label: 'CAD' },
                { id: 'cnc2d', label: 'Phôi 2D' },
                { id: '3d', label: '3D' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSwitchWorkspaceTab(tab.id)}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  viewportTab === tab.id
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {tab.id === '3d' && <Box className="h-3 w-3" />}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="h-5 w-px bg-slate-700/80" />

          {/* Nút PDF mở Modal xem trước A4 */}
          <button
            type="button"
            onClick={() => {
              setOpenPopover(null);
              setSmartMenu(null);
              setPdfModalOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700 hover:text-white"
            title="Xem trước bản vẽ PDF A4 ngang & tải file"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>

          {/* Nút Split DXF */}
          <div ref={dxfSplitRef} className="relative inline-flex items-center">
            <div className="inline-flex overflow-hidden rounded-md bg-emerald-600 shadow-sm">
              <button
                type="button"
                onClick={handleExportSingleDxf}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                title="Tải nhanh DXF AC1021 mục đang chọn"
              >
                <Download className="h-3.5 w-3.5" />
                <span>DXF</span>
              </button>
              <button
                type="button"
                onClick={() => setDxfMenuOpen((v) => !v)}
                className="border-l border-emerald-500/80 px-1.5 py-1 text-white hover:bg-emerald-500"
                title="Tùy chọn xuất DXF"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>

            {dxfMenuOpen && (
              <div className="absolute right-0 top-8 z-50 w-48 overflow-hidden rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setDxfMenuOpen(false);
                    handleExportSingleDxf();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] font-semibold text-slate-200 hover:bg-slate-800 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Xuất DXF mục này</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDxfMenuOpen(false);
                    handleExportBatchDxf();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] font-semibold text-slate-200 hover:bg-slate-800 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />
                  <span>Xuất DXF cả LSX ({items.length})</span>
                </button>
              </div>
            )}
          </div>

          {/* Nút Cài đặt */}
          <button
            type="button"
            onClick={() => {
              setOpenPopover(null);
              setSmartMenu(null);
              setSettingsModalOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700 hover:text-white"
            title="Cài đặt chung hệ thống"
          >
            <Settings className="h-3.5 w-3.5 text-amber-300" />
            <span className="hidden sm:inline">Cài đặt</span>
          </button>
        </div>
      </header>

      {/* === HÀNG 2: DẢI THÔNG SỐ KỸ THUẬT L → R & 3 POPOVER === */}
      {showParamRibbon && (
        <TopParamRibbon
          lsx={lsx}
          activeItem={activeItem}
          computed={activeComputed}
          globalSettings={globalSettings}
          openPopover={openPopover}
          onChangePopover={setOpenPopover}
          onUpdateParams={updateActiveParams}
          onUpdateMeta={updateActiveMeta}
        />
      )}

      {/* === KHÔNG GIAN LÀM VIỆC TRUNG TÂM TOÀN MÀN HÌNH === */}
      <main
        ref={viewportStageRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-[#1E242B]"
      >
        {viewportTab === 'cad' && (
          <Cad2DViewport
            lsx={activeItemLsx}
            activeItem={activeItem}
            computed={activeComputed}
            roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
            fitSignal={fitSignal}
            onUpdateParams={updateActiveParams}
            onContextMenuTarget={openSmartContextMenu}
            onOpenPopover={(pop) => setOpenPopover(pop)}
          />
        )}

        {viewportTab === 'cnc2d' && (
          <Cnc2DViewport
            computed={activeComputed}
            includeDim={dxfOptions.includeDim}
            onToggleDim={(includeDim) => setDxfOptions({ ...dxfOptions, includeDim })}
            includeMark={dxfOptions.includeMark !== false}
            onToggleMark={(includeMark) => setDxfOptions({ ...dxfOptions, includeMark })}
            fitSignal={fitSignal}
            onContextMenuTarget={openSmartContextMenu}
            onOpenPopover={(pop) => setOpenPopover(pop)}
          />
        )}

        {viewportTab === '3d' && (
          <Viewport3DFrame
            showDuct={showDuct3D}
            onToggleDuct={setShowDuct3D}
            explode={explode3D}
            onChangeExplode={setExplode3D}
            ductLipMm={activeComputed.summary.ductLipMm}
            showLipBadge={isRectFlangeId(activeItem.flangeType)}
            isAccessory={isActiveAccessory}
            ductAutoHiddenBySplit={ductAutoHiddenBySplit}
            subtitle={activeComputed.summary.primaryDims}
            lastMeshHitRef={last3DMeshHitRef}
            onContextMenuTarget={openSmartContextMenu}
            resetCameraSignal={fitSignal}
          >
            <ActiveScene3D
              params={activeItem.params}
              computed={activeComputed}
              showDuct={showDuct3D}
              explode={explode3D}
              onQuickInteract={(_x, _y, target) =>
                setOpenPopover(target === 'hole' ? 'holes' : 'spec')
              }
              onMeshContextMenu={handle3DMeshContextMenu}
            />
          </Viewport3DFrame>
        )}

        {viewportTab === 'nesting' && (
          <NestingViewport
            lsx={batchLsxLabel}
            config={nestingConfig}
            sheetPresets={globalSettings.output.sheetPresets}
            onChangeConfig={setNestingConfig}
            nesting={nestingResult}
            onAutoSplitOversize={handleAutoSplitOversize}
            onDownloadSheetDxf={handleDownloadNestingSheetDxf}
            onDownloadAllZip={handleDownloadNestingZip}
            onExportNestingPdf={handleExportNestingPdf}
          />
        )}

        {viewportTab === 'table' && (
          <BatchTableViewport
            items={items}
            activeId={activeItem.id}
            defaultLsx={lsx}
            globalSettings={globalSettings}
            createDefaultParamsForType={createDefaultParamsForType}
            onUpdateItems={setItems}
            onSelectAndInspect={(id) => {
              setActiveId(id);
              setViewportTab('cad');
            }}
            onAdd={handleAddItem}
            onDuplicate={handleDuplicateItem}
            onDelete={handleDeleteItem}
            onBulkImport={handleBulkImport}
            onExportBatchDxf={handleExportBatchDxf}
            onExportBatchPdf={handleExportBatchPdf}
            onNotify={notify}
          />
        )}

        {/* Menu chuột phải thông minh phân biệt Đột / Thân / Nền */}
        {showParamRibbon && (
          <SmartContextMenu
            menu={smartMenu}
            containerRef={viewportStageRef}
            activeItem={activeItem}
            viewportTab={viewportTab}
            globalSettings={globalSettings}
            onUpdateParams={updateActiveParams}
            onSwitchType={switchActiveFlangeType}
            onFit={() => setFitSignal((s) => s + 1)}
            onSwitchViewport={(tab) => handleSwitchWorkspaceTab(tab)}
            onOpenPopover={(pop) => setOpenPopover(pop)}
            onOpenPdfPreview={() => setPdfModalOpen(true)}
            onExportSingleDxf={handleExportSingleDxf}
            onDuplicateActive={() => handleDuplicateItem(activeItem.id)}
            onOpenSettings={() => setSettingsModalOpen(true)}
            onClose={() => setSmartMenu(null)}
          />
        )}
      </main>

      {/* === THANH ĐÁY DẢI TAB MỤC ĐƠN HÀNG (~34px) === */}
      {viewportTab !== 'table' && (
        <BatchDock
          lsx={lsx}
          items={items}
          activeId={activeItem.id}
          defaultAddType={globalSettings.defaults.productType}
          onSelect={(id) => {
            setActiveId(id);
            setSmartMenu(null);
          }}
          onAdd={handleAddItem}
          onDuplicate={handleDuplicateItem}
          onDelete={handleDeleteItem}
          onBulkImport={handleBulkImport}
        />
      )}

      {/* === MODAL XEM TRƯỚC PDF A4 NGANG === */}
      <PdfPreviewModal
        open={pdfModalOpen}
        lsx={batchLsxLabel}
        activeItemId={activeItem.id}
        entries={computedEntries}
        pdfOptions={pdfOptions}
        onChangePdfOptions={setPdfOptions}
        onSelectEntry={setActiveId}
        onDownloadSinglePdf={handleExportSinglePdf}
        onDownloadBatchPdf={handleExportBatchPdf}
        onClose={() => setPdfModalOpen(false)}
      />

      {/* === MODAL CÀI ĐẶT CHUNG === */}
      <GlobalSettingsModal
        open={settingsModalOpen}
        settings={globalSettings}
        onSave={handleSaveGlobalSettings}
        onClose={() => setSettingsModalOpen(false)}
      />

      {/* Toast thông báo */}
      {toastMsg && (
        <div className="fixed bottom-11 right-4 z-50 rounded-lg border border-sky-500/60 bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-2xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};

export default App;
