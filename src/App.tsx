import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
import { DxfPreviewModal, type DxfPreviewMode } from './core/components/DxfPreviewModal';
import { GlobalSettingsModal } from './core/components/GlobalSettingsModal';
import { NestingViewport } from './core/components/NestingViewport';
import { PdfPreviewModal } from './core/components/PdfPreviewModal';
import { SmartContextMenu } from './core/components/SmartContextMenu';
import { TopParamRibbon } from './core/components/TopParamRibbon';
import { Viewport3DFrame } from './core/components/Viewport3DFrame';
import {
  arrangeSingleItemParts,
  buildLayoutDxfPreviewData,
  buildNestingDxfPreviewSheets,
  type DxfPreviewSheet,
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
import { DEFAULT_MARK_CONFIG, isRectFlangeId } from './core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichVParams,
  ContextTargetKind,
  DxfExportOptions,
  GlobalSettings,
  MultiViewCount,
  NestedSheet,
  NestingSheetConfig,
  OversizePartAlert,
  PdfExportOptions,
  Phase1FlangeId,
  RibbonPopoverId,
  SmartContextMenuState,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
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

export function createEmptyInitialBatch(): BatchFlangeItem[] {
  return [];
}

function createDraftItemFromSettings(
  settings: GlobalSettings,
  defaultLsx = '',
  type?: Phase1FlangeId,
): BatchFlangeItem {
  const targetType = type ?? settings.defaults.productType;
  const mod = getFlangeModule(targetType);
  return {
    id: 'draft-active',
    flangeType: targetType,
    meta: {
      lsx: defaultLsx,
      itemNo: '',
      quantity: targetType === 'tai-treo-v' || targetType === 'tai-treo-u' ? 10 : 1,
    },
    params: buildDefaultParamsWithSettings(targetType, mod.createDefaultParams(), settings),
  };
}

export const App: React.FC = () => {
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>(() => loadGlobalSettings());
  const [lsx, setLsx] = useState('');
  const [items, setItems] = useState<BatchFlangeItem[]>(() => createEmptyInitialBatch());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftItem, setDraftItem] = useState<BatchFlangeItem>(() =>
    createDraftItemFromSettings(globalSettings, ''),
  );

  // UI v2.1 mặc định mở vào Không gian bản vẽ CAD 2D AutoCAD Model Space
  const [viewportTab, setViewportTab] = useState<ViewportTab>('cad');
  const [multiViewCount, setMultiViewCount] = useState<MultiViewCount>(1);
  const [multiViewPage, setMultiViewPage] = useState(0);
  const [openPopover, setOpenPopover] = useState<RibbonPopoverId>(null);
  const [smartMenu, setSmartMenu] = useState<SmartContextMenuState | null>(null);
  const [fitSignal, setFitSignal] = useState(0);

  // Modals xem trước & Cài đặt (bắt buộc xem trước trước khi xuất PDF/DXF)
  const [pdfModalState, setPdfModalState] = useState<{
    open: boolean;
    mode: 'punch' | 'nesting';
    initialSheetIndex: number;
  }>({ open: false, mode: 'punch', initialSheetIndex: 0 });
  const [dxfPreviewState, setDxfPreviewState] = useState<{
    open: boolean;
    mode: DxfPreviewMode;
    initialSheetIndex: number;
  }>({ open: false, mode: 'single', initialSheetIndex: 0 });
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [dxfMenuOpen, setDxfMenuOpen] = useState(false);

  // Trải tấm Nesting (mặc định 1 mục hiện tại khi khởi tạo trắng)
  const [nestingScope, setNestingScope] = useState<'single' | 'batch'>('single');
  const [selectedNestingIds, setSelectedNestingIds] = useState<string[]>([]);
  const seenNestingIdsRef = useRef<Set<string>>(new Set());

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
    const currentSet = new Set(items.map((it) => it.id));
    const newlyAdded = items
      .filter((it) => !seenNestingIdsRef.current.has(it.id))
      .map((it) => it.id);
    seenNestingIdsRef.current = currentSet;
    setSelectedNestingIds((prev) => {
      const kept = prev.filter((id) => currentSet.has(id));
      return newlyAdded.length > 0 ? [...kept, ...newlyAdded] : kept;
    });
  }, [items]);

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

  const savedActiveItem = useMemo(
    () => (activeId ? items.find((it) => it.id === activeId) ?? null : null),
    [items, activeId],
  );
  const isDraft = savedActiveItem === null;
  const activeItem = savedActiveItem ?? draftItem;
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
    return activeItemLsx || lsx.trim();
  }, [items, lsx, activeItemLsx]);

  // Tính toán tất cả mục trong Bảng LSX kèm LSX + Cài đặt chung
  const computedEntries = useMemo(
    () =>
      items.map((it, idx) => {
        const itemLsx = (it.meta.lsx ?? lsx).trim();
        return {
          item: it,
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

  const activeEntry = useMemo(
    () => ({
      item: activeItem,
      id: activeItem.id,
      lsx: activeItemLsx,
      meta: { ...activeItem.meta, lsx: activeItemLsx },
      result: activeComputed,
    }),
    [activeItem, activeItemLsx, activeComputed],
  );

  // Chia khung hiển thị 1 / 2 / 4 đồng bộ cho CAD | Phôi 2D | 3D
  const viewEntries = useMemo(
    () => (items.length > 0 ? computedEntries : [activeEntry]),
    [items.length, computedEntries, activeEntry],
  );
  const totalMultiPages = Math.max(1, Math.ceil(viewEntries.length / multiViewCount));
  const safeMultiPage = Math.min(multiViewPage, totalMultiPages - 1);

  useEffect(() => {
    if (multiViewPage !== safeMultiPage) {
      setMultiViewPage(safeMultiPage);
    }
  }, [multiViewPage, safeMultiPage]);

  const visibleEntries = useMemo(
    () =>
      viewEntries.slice(
        safeMultiPage * multiViewCount,
        safeMultiPage * multiViewCount + multiViewCount,
      ),
    [viewEntries, safeMultiPage, multiViewCount],
  );

  const effectiveDxfOptions = useMemo<DxfExportOptions>(
    () => ({
      ...dxfOptions,
      colors: globalSettings.output.dxfColors,
    }),
    [dxfOptions, globalSettings.output.dxfColors],
  );

  // Phạm vi Trải tấm: 1 mục hiện tại | Hàng loạt (Bảng LSX đã lọc)
  const nestingSourceItems = useMemo(() => {
    if (nestingScope === 'single' || items.length === 0) {
      return [activeItem];
    }
    return items.filter((it) => selectedNestingIds.includes(it.id));
  }, [nestingScope, items, activeItem, selectedNestingIds]);

  const nestingLsxLabel = useMemo(() => {
    if (nestingScope === 'single' || items.length === 0) {
      return activeItemLsx || lsx.trim();
    }
    const set = new Set<string>();
    nestingSourceItems.forEach((it) => {
      const code = (it.meta.lsx ?? lsx).trim();
      if (code) set.add(code);
    });
    const list = Array.from(set);
    if (list.length === 1) return list[0];
    if (list.length > 1) return list.slice(0, 3).join('-');
    return batchLsxLabel;
  }, [nestingScope, items.length, activeItemLsx, lsx, nestingSourceItems, batchLsxLabel]);

  // Tính toán Trải tấm (Nesting) gom nhóm duy nhất theo độ dày tôn (t)
  const nestingResult = useMemo(() => {
    const tagMap = resolveNestingTagMap(
      nestingSourceItems.map((it) => ({
        id: it.id,
        lsx: (it.meta.lsx ?? lsx).trim(),
        itemNo: it.meta.itemNo,
      })),
    );

    const nestingInputs = nestingSourceItems.map((it, idx) => {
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
        const obAxis =
          computed.punchDrawing.kind === 'rect' ? computed.punchDrawing.outerBarAxis : 'L';
        const val = obAxis === 'W' ? metrics.W_CAD : metrics.L_CAD;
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
  }, [nestingSourceItems, lsx, nestingConfig, globalSettings]);

  const createDefaultParamsForType = (type: Phase1FlangeId): AnyFlangeParams => {
    const base = getFlangeModule(type).createDefaultParams();
    return buildDefaultParamsWithSettings(type, base, globalSettings);
  };

  const updateActiveParams = (nextParams: AnyFlangeParams) => {
    if (isDraft) {
      setDraftItem((prev) => ({ ...prev, params: nextParams }));
    } else {
      setItems((prev) =>
        prev.map((it) => (it.id === activeItem.id ? { ...it, params: nextParams } : it)),
      );
    }
  };

  const updateActiveMeta = (patch: Partial<BatchFlangeItem['meta']>) => {
    if (patch.lsx !== undefined) {
      setLsx(patch.lsx);
    }
    if (isDraft) {
      setDraftItem((prev) => ({ ...prev, meta: { ...prev.meta, ...patch } }));
    } else {
      setItems((prev) =>
        prev.map((it) =>
          it.id === activeItem.id ? { ...it, meta: { ...it.meta, ...patch } } : it,
        ),
      );
    }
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

    if (isDraft) {
      setDraftItem((prev) => ({ ...prev, flangeType: nextType, params: fresh }));
    } else {
      setItems((prev) =>
        prev.map((it) =>
          it.id === activeItem.id ? { ...it, flangeType: nextType, params: fresh } : it,
        ),
      );
    }
  };

  const handleCommitToBatch = () => {
    if (isDraft) {
      const committed: BatchFlangeItem = {
        id: makeUid(),
        flangeType: draftItem.flangeType,
        meta: {
          ...draftItem.meta,
          lsx: (draftItem.meta.lsx ?? lsx).trim(),
        },
        params: structuredClone(draftItem.params),
      };
      setItems((prev) => [...prev, committed]);
      setActiveId(committed.id);
      notify(`Đã thêm vào Bảng LSX (${items.length + 1} mục).`);
    } else {
      notify(
        `Đã lưu thay đổi ${activeItem.meta.itemNo.trim() ? `Mục ${activeItem.meta.itemNo.trim()}` : 'mục hiện tại'}.`,
      );
    }
  };

  const handleStartNewDraft = () => {
    setDraftItem(
      createDraftItemFromSettings(globalSettings, lsx.trim(), activeItem.flangeType),
    );
    setActiveId(null);
    setOpenPopover(null);
    setSmartMenu(null);
    if (viewportTab === 'table') {
      setViewportTab('cad');
    }
    notify('Sẵn sàng thiết kế mục mới trong Bản nháp.');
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
    const remaining = items.filter((it) => it.id !== id);
    setItems(remaining);
    if (activeId === id) {
      setActiveId(remaining[0]?.id ?? null);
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
    const patchParams = (p: BichVParams): BichVParams => ({
      ...p,
      outerBarMode: 'auto',
      swapOuterBars: false,
      moduleSplit: {
        count: alert.recommendedSplits,
        customLengths: [],
        countW: p.moduleSplit?.countW ?? 1,
        customLengthsW: p.moduleSplit?.customLengthsW ?? [],
      },
    });
    if (alert.itemId === draftItem.id || (isDraft && items.length === 0)) {
      setDraftItem((prev) => ({ ...prev, params: patchParams(prev.params as BichVParams) }));
    } else {
      setItems((prev) =>
        prev.map((it) =>
          it.id === alert.itemId
            ? { ...it, params: patchParams(it.params as BichVParams) }
            : it,
        ),
      );
    }
    notify(
      `Đã tự chia ${alert.itemNo ? `Mục ${alert.itemNo}` : alert.partLabel} thành ${alert.recommendedSplits} đoạn theo chiều L.`,
    );
  };

  // === MỞ CỬA SỔ XEM TRƯỚC PDF & DXF (BẮT BUỘC XEM TRƯỚC TRƯỚC KHI TẢI) ===
  const openPdfPreview = (mode: 'punch' | 'nesting' = 'punch', initialSheetIndex = 0) => {
    setOpenPopover(null);
    setSmartMenu(null);
    setDxfMenuOpen(false);
    setPdfModalState({ open: true, mode, initialSheetIndex });
  };

  const openDxfPreview = (mode: DxfPreviewMode, initialSheetIndex = 0) => {
    setOpenPopover(null);
    setSmartMenu(null);
    setDxfMenuOpen(false);
    if (mode === 'batch' && items.length === 0) {
      notify('Bảng LSX đang trống — hãy thêm mục trước khi xem DXF cả danh sách.');
      return;
    }
    setDxfPreviewState({ open: true, mode, initialSheetIndex });
  };

  const dxfPreviewSheets = useMemo<DxfPreviewSheet[]>(() => {
    if (!dxfPreviewState.open) return [];
    if (dxfPreviewState.mode === 'single') {
      const fn = buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'dxf');
      const title = activeItem.meta.itemNo.trim()
        ? `Mục ${activeItem.meta.itemNo.trim()} — ${activeItem.flangeType}`
        : `Bản nháp — ${activeComputed.summary.title}`;
      return [
        buildLayoutDxfPreviewData(
          arrangeSingleItemParts(activeComputed),
          activeItem.id,
          title,
          fn,
          effectiveDxfOptions,
          `${activeItemLsx ? `LSX ${activeItemLsx} · ` : ''}${activeComputed.summary.primaryDims}`,
        ),
      ];
    }
    if (dxfPreviewState.mode === 'batch') {
      return computedEntries.map((e, idx) => {
        const fn = buildSingleExportFilename(e.lsx, e.meta.itemNo, 'dxf');
        const label = e.meta.itemNo.trim() ? `Mục ${e.meta.itemNo.trim()}` : `#${idx + 1}`;
        return buildLayoutDxfPreviewData(
          arrangeSingleItemParts(e.result),
          e.id,
          `${e.lsx ? `LSX ${e.lsx} · ` : ''}${label}`,
          fn,
          effectiveDxfOptions,
          e.result.summary.primaryDims,
        );
      });
    }
    return buildNestingDxfPreviewSheets(nestingLsxLabel, nestingResult);
  }, [
    dxfPreviewState.open,
    dxfPreviewState.mode,
    activeItem,
    activeItemLsx,
    activeComputed,
    effectiveDxfOptions,
    computedEntries,
    nestingLsxLabel,
    nestingResult,
  ]);

  // === THỰC THI TẢI FILE TỪ CỬA SỔ XEM TRƯỚC ===
  const executeDownloadSinglePdf = () => {
    const blob = exportPdfToBlob(
      activeItemLsx,
      [{ lsx: activeItemLsx, meta: activeItem.meta, result: activeComputed }],
      pdfOptions,
    );
    const filename = buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất bản vẽ đột PDF: ${filename}`);
  };

  const executeDownloadBatchPdf = () => {
    if (computedEntries.length === 0) return;
    const blob = exportPdfToBlob(
      batchLsxLabel,
      computedEntries.map((e) => ({ lsx: e.lsx, meta: e.meta, result: e.result })),
      pdfOptions,
    );
    const filename = buildBatchExportFilename(batchLsxLabel, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(
      `Đã xuất PDF gộp (${items.length} mục, ${pdfOptions.itemsPerPage} mục/trang): ${filename}`,
    );
  };

  const executeDownloadNestingPdf = () => {
    if (nestingResult.sheets.length === 0) return;
    const blob = exportNestingPdfBlob(nestingLsxLabel, nestingResult);
    const filename = buildNestingArchiveFilename(nestingLsxLabel, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF Trải tấm (${nestingResult.sheets.length} tấm): ${filename}`);
  };

  const executeDownloadDxfAt = (sheetIndex: number) => {
    if (dxfPreviewState.mode === 'single') {
      const dxfContent = exportSingleItemToDxf(activeComputed, effectiveDxfOptions);
      const filename = buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'dxf');
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất phôi CNC Bodor: ${filename}`);
      return;
    }
    if (dxfPreviewState.mode === 'batch') {
      const entry = computedEntries[sheetIndex] ?? computedEntries[0];
      if (!entry) return;
      const dxfContent = exportSingleItemToDxf(entry.result, effectiveDxfOptions);
      const filename = buildSingleExportFilename(entry.lsx, entry.meta.itemNo, 'dxf');
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất phôi CNC mục: ${filename}`);
      return;
    }
    const sheet = nestingResult.sheets[sheetIndex] ?? nestingResult.sheets[0];
    if (!sheet) return;
    const { dxfText, removedCoEdgeOverlaps } = exportNestingSheetToDxf(
      sheet,
      nestingConfig.coEdge,
      globalSettings.output.dxfColors,
    );
    const filename = buildNestingSheetDxfFilename(nestingLsxLabel, sheet.thickness, sheet.sheetIndex);
    triggerFileDownload(dxfText, filename, 'application/dxf');
    const coNote =
      nestingConfig.coEdge && removedCoEdgeOverlaps > 0
        ? ` (đã khử ${removedCoEdgeOverlaps} cạnh trùng Co-Edge)`
        : '';
    notify(`Đã xuất DXF Tấm ${sheet.sheetIndex}: ${filename}${coNote}`);
  };

  const executeDownloadAllDxf = async () => {
    if (dxfPreviewState.mode === 'batch') {
      if (computedEntries.length === 0) return;
      const dxfContent = exportBatchToDxf(
        computedEntries.map((e) => ({ itemNo: e.meta.itemNo, result: e.result })),
        effectiveDxfOptions,
      );
      const filename = buildBatchExportFilename(batchLsxLabel, 'dxf');
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất DXF gộp (${items.length} mục): ${filename}`);
      return;
    }
    if (nestingResult.sheets.length === 0) return;
    const { zipBlob, fileNames } = await exportNestingToZip(
      nestingLsxLabel,
      nestingResult,
      undefined,
      globalSettings.output.dxfColors,
    );
    const filename = buildNestingArchiveFilename(nestingLsxLabel, 'zip');
    triggerFileDownload(zipBlob, filename, 'application/zip');
    notify(`Đã xuất gói ZIP Trải tấm (${fileNames.length} file DXF): ${filename}`);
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

  // Trạng thái Layer MARK thực tế trong Phôi 2D
  const isActiveAccessory =
    activeItem.flangeType === 'tai-treo-v' || activeItem.flangeType === 'tai-treo-u';
  const activeMarkEnabled = useMemo(() => {
    if (isActiveAccessory) return false;
    const p = activeItem.params as BichVParams | VanhVTronParams;
    if (p.mark?.enabled === true) return true;
    if (p.mark?.enabled === false) return false;
    return activeComputed.cncParts.some((pt) => (pt.marks?.length ?? 0) > 0);
  }, [isActiveAccessory, activeItem.params, activeComputed.cncParts]);

  const toggleActiveMark = (nextVal: boolean) => {
    if (isActiveAccessory) return;
    setDxfOptions((prev) => ({ ...prev, includeMark: nextVal }));
    if (isRectFlangeId(activeItem.flangeType)) {
      const p = activeItem.params as BichVParams;
      updateActiveParams({
        ...p,
        mark: { ...(p.mark ?? DEFAULT_MARK_CONFIG), enabled: nextVal },
      });
    } else if (activeItem.flangeType === 'vanh-v-tron') {
      const p = activeItem.params as VanhVTronParams;
      updateActiveParams({
        ...p,
        mark: { ...(p.mark ?? DEFAULT_MARK_CONFIG), enabled: nextVal },
      });
    }
  };

  const ductAutoHiddenBySplit =
    isRectFlangeId(activeItem.flangeType) &&
    ((activeItem.params as BichVParams).moduleSplit?.count ?? 1) >= 2;
  const showParamRibbon =
    viewportTab === 'cad' || viewportTab === 'cnc2d' || viewportTab === '3d';

  const multiViewControlSlot = (
    <div className="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/90 p-0.5 text-[10.5px] shadow-md backdrop-blur">
      {([1, 2, 4] as MultiViewCount[]).map((cnt) => (
        <button
          key={cnt}
          type="button"
          onClick={() => setMultiViewCount(cnt)}
          title={`Hiển thị ${cnt} khung nhìn đồng bộ`}
          className={`rounded px-2 py-0.5 font-extrabold transition-colors ${
            multiViewCount === cnt
              ? 'bg-sky-600 text-white'
              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
        >
          {cnt}
        </button>
      ))}
      {multiViewCount > 1 && totalMultiPages > 1 && (
        <div className="ml-0.5 flex items-center gap-0.5 border-l border-slate-700 pl-1">
          <button
            type="button"
            disabled={safeMultiPage === 0}
            onClick={() => setMultiViewPage((p) => Math.max(0, p - 1))}
            className="rounded p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
            title="Trang khung trước"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="px-1 font-mono text-[10px] font-bold text-slate-200 tabular-nums">
            {safeMultiPage + 1}/{totalMultiPages}
          </span>
          <button
            type="button"
            disabled={safeMultiPage >= totalMultiPages - 1}
            onClick={() => setMultiViewPage((p) => Math.min(totalMultiPages - 1, p + 1))}
            className="rounded p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
            title="Trang khung sau"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  const renderActiveScene3D = (entryItem: BatchFlangeItem, entryComputed: typeof activeComputed) => {
    const SceneComp = getFlangeModule(entryItem.flangeType).Scene3D;
    return (
      <SceneComp
        params={entryItem.params}
        computed={entryComputed}
        showDuct={showDuct3D}
        explode={explode3D}
        onQuickInteract={(_x, _y, target) =>
          setOpenPopover(target === 'hole' ? 'holes' : 'spec')
        }
        onMeshContextMenu={handle3DMeshContextMenu}
      />
    );
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#1E242B] text-slate-100">
      {/* === HÀNG 1: THANH CÔNG CỤ CHÍNH — SẢN PHẨM (TRÁI) · CAD/PHÔI 2D/3D (CHÍNH GIỮA) · XUẤT FILE (PHẢI) === */}
      <header className="z-30 flex min-h-[44px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 bg-[#151A21] px-2.5 py-1 text-xs">
        {/* BÊN TRÁI: Thương hiệu + 2 nhóm sản phẩm */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1.5 pr-1">
            <div className="flex h-6 w-6 items-center justify-center rounded bg-sky-600 text-[10px] font-black text-white shadow-inner">
              V
            </div>
            <span className="text-[12.5px] font-black tracking-tight text-white">EUS-BichV</span>
          </div>

          <div className="h-5 w-px bg-slate-700/80" />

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

        {/* CHÍNH GIỮA (CỠ LỚN NỔI BẬT): CAD | Phôi 2D | 3D */}
        <div className="inline-flex items-center rounded-lg border border-sky-500/40 bg-slate-900/95 p-0.5 shadow-md">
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
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-extrabold tracking-wide transition-colors ${
                viewportTab === tab.id
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {tab.id === '3d' && <Box className="h-3.5 w-3.5" />}
              {tab.label}
            </button>
          ))}
        </div>

        {/* BÊN PHẢI: Bảng LSX | Trải tấm | PDF | DXF | Cài đặt */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSwitchWorkspaceTab(viewportTab === 'table' ? 'cad' : 'table')}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-bold transition-colors ${
              viewportTab === 'table'
                ? 'border-sky-400 bg-sky-600 text-white'
                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Table2 className="h-3.5 w-3.5 text-sky-400" />
            <span>Bảng LSX ({items.length})</span>
          </button>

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

          {/* Nút PDF mở Modal xem trước A4 Đen-Trắng */}
          <button
            type="button"
            onClick={() => openPdfPreview(viewportTab === 'nesting' ? 'nesting' : 'punch', 0)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700 hover:text-white"
            title="Mở cửa sổ xem trước PDF A4 ngang Đen-Trắng & tải file"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>

          {/* Nút Split DXF (luôn mở DxfPreviewModal chuẩn Bodor Thinker trước khi tải) */}
          <div ref={dxfSplitRef} className="relative inline-flex items-center">
            <div className="inline-flex overflow-hidden rounded-md bg-emerald-600 shadow-sm">
              <button
                type="button"
                onClick={() => openDxfPreview('single', 0)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                title="Xem trước DXF AC1021 chuẩn Bodor Thinker (màu Vàng ACI 2) & tải file"
              >
                <Download className="h-3.5 w-3.5" />
                <span>DXF</span>
              </button>
              <button
                type="button"
                onClick={() => setDxfMenuOpen((v) => !v)}
                className="border-l border-emerald-500/80 px-1.5 py-1 text-white hover:bg-emerald-500"
                title="Tùy chọn xem & xuất DXF"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>

            {dxfMenuOpen && (
              <div className="absolute right-0 top-8 z-50 w-56 overflow-hidden rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-2xl">
                <button
                  type="button"
                  onClick={() => openDxfPreview('single', 0)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] font-semibold text-slate-200 hover:bg-slate-800 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Xem trước & Xuất DXF mục này</span>
                </button>
                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={() => openDxfPreview('batch', 0)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] font-semibold text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />
                  <span>Xem trước & Xuất DXF cả LSX ({items.length})</span>
                </button>
              </div>
            )}
          </div>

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

      {/* === HÀNG 2: DẢI THÔNG SỐ KỸ THUẬT L → R & CÁC POPOVER === */}
      {showParamRibbon && (
        <TopParamRibbon
          lsx={lsx}
          activeItem={activeItem}
          computed={activeComputed}
          globalSettings={globalSettings}
          isDraft={isDraft}
          openPopover={openPopover}
          onChangePopover={setOpenPopover}
          onUpdateParams={updateActiveParams}
          onUpdateMeta={updateActiveMeta}
          onCommitToBatch={handleCommitToBatch}
          onStartNewDraft={handleStartNewDraft}
        />
      )}

      {/* === KHÔNG GIAN LÀM VIỆC TRUNG TÂM TOÀN MÀN HÌNH === */}
      <main
        ref={viewportStageRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-[#1E242B]"
      >
        {showParamRibbon && multiViewCount === 1 && (
          <>
            {viewportTab === 'cad' && (
              <Cad2DViewport
                lsx={activeItemLsx}
                activeItem={activeItem}
                computed={activeComputed}
                roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                fitSignal={fitSignal}
                multiViewSlot={multiViewControlSlot}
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
                markEnabled={activeMarkEnabled}
                markDisabled={isActiveAccessory}
                onToggleMark={toggleActiveMark}
                fitSignal={fitSignal}
                multiViewSlot={multiViewControlSlot}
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
                multiViewSlot={multiViewControlSlot}
                onContextMenuTarget={openSmartContextMenu}
                resetCameraSignal={fitSignal}
              >
                {renderActiveScene3D(activeItem, activeComputed)}
              </Viewport3DFrame>
            )}
          </>
        )}

        {/* Chế độ Đa khung nhìn 2 hoặc 4 đồng bộ cho CAD | Phôi 2D | 3D */}
        {showParamRibbon && multiViewCount > 1 && (
          <div className="relative h-full w-full overflow-hidden bg-[#151A21] p-1.5">
            <div className="pointer-events-auto absolute right-4 top-3 z-30">
              {multiViewControlSlot}
            </div>
            <div
              className={`grid h-full w-full gap-1.5 ${
                multiViewCount === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'
              }`}
            >
              {visibleEntries.map((entry) => {
                const isSelectedTile = entry.item.id === activeItem.id;
                const tileTitle = `${entry.lsx ? `LSX ${entry.lsx} · ` : ''}${
                  entry.meta.itemNo.trim() ? `Mục ${entry.meta.itemNo.trim()}` : 'Bản nháp'
                } · SL ${entry.meta.quantity}`;
                return (
                  <div
                    key={entry.id}
                    onPointerDown={() => {
                      if (!isDraft || items.some((x) => x.id === entry.item.id)) {
                        if (items.some((x) => x.id === entry.item.id)) {
                          setActiveId(entry.item.id);
                        }
                      }
                    }}
                    className={`relative min-h-0 overflow-hidden rounded-lg border transition-colors ${
                      isSelectedTile
                        ? 'border-sky-400 ring-1 ring-sky-400/50'
                        : 'border-slate-700/80 hover:border-slate-500'
                    }`}
                  >
                    <div className="pointer-events-none absolute left-2 top-1.5 z-20 rounded bg-slate-950/85 px-2 py-0.5 text-[10px] font-bold text-sky-300 shadow">
                      {tileTitle}
                    </div>
                    {viewportTab === 'cad' && (
                      <Cad2DViewport
                        lsx={entry.lsx}
                        activeItem={entry.item}
                        computed={entry.result}
                        roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                        fitSignal={fitSignal}
                        compactTile
                        onUpdateParams={(next) => {
                          if (items.some((x) => x.id === entry.item.id)) {
                            setItems((prev) =>
                              prev.map((it) => (it.id === entry.item.id ? { ...it, params: next } : it)),
                            );
                          } else {
                            updateActiveParams(next);
                          }
                        }}
                        onContextMenuTarget={(cx, cy, t) => {
                          if (items.some((x) => x.id === entry.item.id)) {
                            setActiveId(entry.item.id);
                          }
                          openSmartContextMenu(cx, cy, t);
                        }}
                        onOpenPopover={(pop) => setOpenPopover(pop)}
                      />
                    )}
                    {viewportTab === 'cnc2d' && (
                      <Cnc2DViewport
                        computed={entry.result}
                        includeDim={dxfOptions.includeDim}
                        onToggleDim={(v) => setDxfOptions({ ...dxfOptions, includeDim: v })}
                        markEnabled={activeMarkEnabled}
                        markDisabled={
                          entry.item.flangeType === 'tai-treo-v' ||
                          entry.item.flangeType === 'tai-treo-u'
                        }
                        onToggleMark={toggleActiveMark}
                        fitSignal={fitSignal}
                        compactTile
                        onContextMenuTarget={(cx, cy, t) => {
                          if (items.some((x) => x.id === entry.item.id)) {
                            setActiveId(entry.item.id);
                          }
                          openSmartContextMenu(cx, cy, t);
                        }}
                        onOpenPopover={(pop) => setOpenPopover(pop)}
                      />
                    )}
                    {viewportTab === '3d' && (
                      <Viewport3DFrame
                        showDuct={showDuct3D}
                        onToggleDuct={setShowDuct3D}
                        explode={explode3D}
                        onChangeExplode={setExplode3D}
                        ductLipMm={entry.result.summary.ductLipMm}
                        showLipBadge={isRectFlangeId(entry.item.flangeType)}
                        isAccessory={
                          entry.item.flangeType === 'tai-treo-v' ||
                          entry.item.flangeType === 'tai-treo-u'
                        }
                        ductAutoHiddenBySplit={
                          isRectFlangeId(entry.item.flangeType) &&
                          ((entry.item.params as BichVParams).moduleSplit?.count ?? 1) >= 2
                        }
                        subtitle={entry.result.summary.primaryDims}
                        compactTile
                        lastMeshHitRef={last3DMeshHitRef}
                        onContextMenuTarget={(cx, cy, t) => {
                          if (items.some((x) => x.id === entry.item.id)) {
                            setActiveId(entry.item.id);
                          }
                          openSmartContextMenu(cx, cy, t);
                        }}
                        resetCameraSignal={fitSignal}
                      >
                        {renderActiveScene3D(entry.item, entry.result)}
                      </Viewport3DFrame>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {viewportTab === 'nesting' && (
          <NestingViewport
            lsx={nestingLsxLabel}
            config={nestingConfig}
            sheetPresets={globalSettings.output.sheetPresets}
            onChangeConfig={setNestingConfig}
            nesting={nestingResult}
            scope={nestingScope}
            onChangeScope={setNestingScope}
            batchItems={items}
            defaultLsx={lsx}
            selectedBatchIds={selectedNestingIds}
            onChangeSelectedBatchIds={setSelectedNestingIds}
            fitSignal={fitSignal}
            onContextMenuTarget={openSmartContextMenu}
            onAutoSplitOversize={handleAutoSplitOversize}
            onDownloadSheetDxf={(sheet: NestedSheet) =>
              openDxfPreview('nesting-sheet', Math.max(0, sheet.sheetIndex - 1))
            }
            onDownloadAllZip={() => openDxfPreview('nesting-zip', 0)}
            onExportNestingPdf={() => openPdfPreview('nesting', 0)}
          />
        )}

        {viewportTab === 'table' && (
          <BatchTableViewport
            items={items}
            activeId={isDraft ? null : activeItem.id}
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
            onExportBatchDxf={() => openDxfPreview('batch', 0)}
            onExportBatchPdf={() => openPdfPreview('punch', 0)}
            onStartNewDraft={handleStartNewDraft}
            onNotify={notify}
          />
        )}

        {/* Menu chuột phải thông minh (hoạt động cả CAD/Phôi 2D/3D & Nesting) */}
        {(showParamRibbon || viewportTab === 'nesting') && (
          <SmartContextMenu
            menu={smartMenu}
            containerRef={viewportStageRef}
            activeItem={activeItem}
            viewportTab={viewportTab}
            globalSettings={globalSettings}
            multiViewCount={multiViewCount}
            onChangeMultiView={setMultiViewCount}
            nestingConfig={nestingConfig}
            onChangeNestingConfig={setNestingConfig}
            onPreviewNestingSheetDxf={() => openDxfPreview('nesting-sheet', 0)}
            onPreviewNestingZip={() => openDxfPreview('nesting-zip', 0)}
            onPreviewNestingPdf={() => openPdfPreview('nesting', 0)}
            onUpdateParams={updateActiveParams}
            onSwitchType={switchActiveFlangeType}
            onFit={() => setFitSignal((s) => s + 1)}
            onSwitchViewport={(tab) => handleSwitchWorkspaceTab(tab)}
            onOpenPopover={(pop) => setOpenPopover(pop)}
            onOpenPdfPreview={() => openPdfPreview('punch', 0)}
            onExportSingleDxf={() => openDxfPreview('single', 0)}
            onDuplicateActive={() => {
              if (isDraft) handleCommitToBatch();
              else handleDuplicateItem(activeItem.id);
            }}
            onOpenSettings={() => setSettingsModalOpen(true)}
            onClose={() => setSmartMenu(null)}
          />
        )}
      </main>

      {/* === THANH ĐÁY DẢI TAB MỤC ĐƠN HÀNG === */}
      {viewportTab !== 'table' && (
        <BatchDock
          lsx={lsx}
          items={items}
          activeId={isDraft ? null : activeItem.id}
          draftItem={draftItem}
          defaultAddType={globalSettings.defaults.productType}
          onSelect={(id) => {
            setActiveId(id);
            setSmartMenu(null);
          }}
          onSelectDraft={() => {
            setActiveId(null);
            setSmartMenu(null);
          }}
          onAdd={handleAddItem}
          onDuplicate={handleDuplicateItem}
          onDelete={handleDeleteItem}
          onBulkImport={handleBulkImport}
        />
      )}

      {/* === MODAL XEM TRƯỚC PDF A4 NGANG ĐEN-TRẮNG (ĐỘT XƯỞNG & TRẢI TẤM) === */}
      <PdfPreviewModal
        open={pdfModalState.open}
        mode={pdfModalState.mode}
        lsx={pdfModalState.mode === 'nesting' ? nestingLsxLabel : batchLsxLabel}
        activeItemId={activeItem.id}
        entries={items.length > 0 ? computedEntries : [activeEntry]}
        canDownloadBatch={items.length > 0}
        pdfOptions={pdfOptions}
        onChangePdfOptions={setPdfOptions}
        onSelectEntry={(id) => {
          if (items.some((it) => it.id === id)) setActiveId(id);
        }}
        nesting={nestingResult}
        initialSheetIndex={pdfModalState.initialSheetIndex}
        onDownloadSinglePdf={executeDownloadSinglePdf}
        onDownloadBatchPdf={executeDownloadBatchPdf}
        onDownloadNestingPdf={executeDownloadNestingPdf}
        onClose={() => setPdfModalState((prev) => ({ ...prev, open: false }))}
      />

      {/* === MODAL XEM TRƯỚC DXF AC1021 CHUẨN BODOR THINKER 3.0 === */}
      <DxfPreviewModal
        open={dxfPreviewState.open}
        mode={dxfPreviewState.mode}
        sheets={dxfPreviewSheets}
        initialSheetIndex={dxfPreviewState.initialSheetIndex}
        dxfColors={globalSettings.output.dxfColors}
        includeDim={dxfOptions.includeDim}
        onToggleDim={(v) => setDxfOptions((prev) => ({ ...prev, includeDim: v }))}
        includeMark={dxfPreviewState.mode.startsWith('nesting') ? nestingConfig.laserMarkEnabled : dxfOptions.includeMark !== false}
        onToggleMark={(v) => {
          if (dxfPreviewState.mode.startsWith('nesting')) {
            setNestingConfig((prev) => ({ ...prev, laserMarkEnabled: v }));
          } else {
            toggleActiveMark(v);
          }
        }}
        onDownloadCurrent={executeDownloadDxfAt}
        onDownloadAll={
          dxfPreviewState.mode === 'batch' ||
          dxfPreviewState.mode === 'nesting-zip' ||
          (dxfPreviewState.mode === 'nesting-sheet' && nestingResult.sheets.length > 1)
            ? executeDownloadAllDxf
            : undefined
        }
        onClose={() => setDxfPreviewState((prev) => ({ ...prev, open: false }))}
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
