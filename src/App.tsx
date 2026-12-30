import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Box,
  Compass,
  Dices,
  Download,
  FileText,
  History,
  Layers,
  ListChecks,
  PencilRuler,
  Save,
  Settings,
} from 'lucide-react';
import eusLogo from './assets/eus-logo.png';
import { BatchDock } from './batch/BatchDock';
import { BatchTableViewport } from './batch/BatchTableViewport';
import { Cad2DViewport } from './core/components/Cad2DViewport';
import { Cnc2DViewport } from './core/components/Cnc2DViewport';
import { DxfPreviewModal, type DxfPreviewMode } from './core/components/DxfPreviewModal';
import { EdgeHoleEditorModal } from './core/components/EdgeHoleEditorModal';
import { ErrorBoundary } from './core/components/ErrorBoundary';
import {
  GlobalSettingsModal,
  type SettingsTab,
} from './core/components/GlobalSettingsModal';
import { HistoryModal } from './core/components/HistoryModal';
import { NestingViewport } from './core/components/NestingViewport';
import { PdfPreviewModal } from './core/components/PdfPreviewModal';
import { RightParamDrawer } from './core/components/RightParamDrawer';
import {
  SaveHistoryDialog,
  type SaveHistoryDialogState,
} from './core/components/SaveHistoryDialog';
import { SmartContextMenu } from './core/components/SmartContextMenu';
import { SaveTemplateDialog, TemplatesModal } from './core/components/TemplatesModal';
import { Viewport3DFrame } from './core/components/Viewport3DFrame';
import {
  applyBulkEditPatch,
  cloneItemAsBranch,
  computeNextBranchItemNo,
  findBranchInsertIndex,
  type BulkEditPatch,
} from './core/batchOperations';
import {
  applyParamsPatchToWizard,
  buildItemFromWizardState,
  createBlankWizardState,
  createParamsFromProductPreset,
  createWizardStateFromItem,
  generateRandomWizardState,
  getProductDisplayLabel,
  isVMaterialFlangeType,
  isWizardReadyToSave,
  resolveFlangeTypeFromWizard,
  type WizardState,
  type WizardStepId,
} from './core/drawingWizard';
import {
  buildNestingCncPreviewSheets,
  exportNestingSheetToCnc,
  exportNestingToCncZip,
} from './core/cncExporter';
import {
  arrangeSingleItemParts,
  buildLayoutDxfPreviewData,
  type DxfPreviewSheet,
  exportBatchToDxf,
  exportNestingSheetToDxf,
  exportSingleItemToDxf,
} from './core/dxfExporter';
import {
  buildBatchExportFilename,
  buildNestingArchiveFilename,
  buildNestingSheetCncFilename,
  buildNestingSheetDxfFilename,
  buildSingleExportFilename,
  getNestingFlangeTypes,
  getSheetFlangeTypes,
  triggerFileDownload,
} from './core/fileNaming';
import {
  createNestingConfigFromSettings,
  getRoundDim,
  loadGlobalSettings,
  saveGlobalSettings,
  withRoundDim,
} from './core/globalSettings';
import {
  buildHistoryFileName,
  getHistoryStorageStatus,
  resolveHistoryCategory,
  saveDrawingHistory,
} from './core/historyStorage';
import { computeNestingLayout, resolveNestingTagMap } from './core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToBlob } from './core/pdfExporter';
import { extractStandaloneBarsFromRectEdge } from './core/rectFlangeBase';
import {
  createWizardStateFromTemplate,
  incrementTemplateUsage,
  TEMPLATE_SUBDIR_NAME,
} from './core/templateStorage';
import {
  isAccessoryId,
  isRectFlangeId,
  isStandaloneBarId,
} from './core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ComputedFlangeResult,
  ContextTargetKind,
  DrawingHistoryRecord,
  DrawingTemplateRecord,
  DxfExportOptions,
  FlangeItemMeta,
  GlobalSettings,
  HistorySaveSource,
  HistoryStorageStatus,
  MultiViewCount,
  NestedSheet,
  NestingSheetConfig,
  OversizePartAlert,
  PdfExportOptions,
  Phase1FlangeId,
  ProductAddPresetId,
  RectEdgeKey,
  RectFlangeId,
  RibbonPopoverId,
  SmartContextMenuState,
  StandaloneBarId,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
  ViewportTab,
} from './core/types';
import { getFlangeModule } from './flanges/registry';

function makeUid(): string {
  return `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Danh sách khởi tạo mặc định luôn rỗng (0 mục) khi mở app */
export function createEmptyInitialBatch(): BatchFlangeItem[] {
  return [];
}

interface ComputedEntry {
  id: string;
  item: BatchFlangeItem;
  lsx: string;
  meta: FlangeItemMeta;
  result: ComputedFlangeResult;
}

/** Chỉ gắn WebGL Canvas khi ô hiển thị gần vùng nhìn trong chế độ Xem nhiều mục 3D */
const LazyMount3DTile: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]) {
          setVisible(entries[0].isIntersecting);
        }
      },
      { rootMargin: '140px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div ref={hostRef} className="h-full w-full">
      {visible ? (
        children
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-slate-900 text-[11px] font-medium text-slate-500">
          Cuộn tới để tải khung 3D...
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>(() =>
    loadGlobalSettings(),
  );

  const [items, setItems] = useState<BatchFlangeItem[]>(() => createEmptyInitialBatch());
  const [wizardState, setWizardState] = useState<WizardState>(() =>
    createBlankWizardState(globalSettings),
  );
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);
  const [batchDockCollapsed, setBatchDockCollapsed] = useState(false);

  const [viewportTab, setViewportTab] = useState<ViewportTab>('cad');
  const [multiViewCount, setMultiViewCount] = useState<MultiViewCount>(1);
  const [selectedMultiTileId, setSelectedMultiTileId] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);

  useEffect(() => {
    if (multiViewCount === 1) {
      setSelectedMultiTileId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedMultiTileId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [multiViewCount]);

  const [dxfOptions, setDxfOptions] = useState<DxfExportOptions>(() => ({
    includeDim: true,
    includeMark: globalSettings.output.markDefaultEnabled,
    colors: globalSettings.output.dxfColors,
  }));

  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>(() => ({
    roundSymmetricInteger: globalSettings.output.pdfRoundSymmetricInteger,
    itemsPerPage: globalSettings.output.pdfItemsPerPage,
    breakPageOnLsxChange: globalSettings.output.pdfBreakOnLsxChange,
  }));

  const [nestingConfig, setNestingConfig] = useState<NestingSheetConfig>(() => ({
    ...createNestingConfigFromSettings(globalSettings),
    rotationMode: 'smart',
    smartRotate: true,
    sheetOrientationOverrides: undefined,
  }));
  const [nestingScope, setNestingScope] = useState<'single' | 'batch'>(() =>
    items.length > 0 ? 'batch' : 'single',
  );
  const [selectedNestingIds, setSelectedNestingIds] = useState<string[]>(() =>
    items.map((it) => it.id),
  );
  const seenNestingIdsRef = useRef<Set<string>>(new Set());

  const [showDuct3D, setShowDuct3D] = useState(true);
  const [explode3D, setExplode3D] = useState(0);

  const [smartMenu, setSmartMenu] = useState<SmartContextMenuState | null>(null);
  const [contextItemId, setContextItemId] = useState<string | null>(null);
  const [settingsModal, setSettingsModal] = useState<{ open: boolean; initialTab: SettingsTab }>({
    open: false,
    initialTab: 'geometry',
  });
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
  const [edgeHoleEditorState, setEdgeHoleEditorState] = useState<{
    open: boolean;
    targetItemId: string | null;
    initialEdge?: RectEdgeKey;
  }>({ open: false, targetItemId: null });

  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [templatesHintBatch, setTemplatesHintBatch] = useState(false);
  const [saveTemplateSourceItem, setSaveTemplateSourceItem] = useState<BatchFlangeItem | null>(
    null,
  );
  const [focusDimensionSignal, setFocusDimensionSignal] = useState(0);
  const [historyStorageStatus, setHistoryStorageStatus] = useState<HistoryStorageStatus | null>(
    null,
  );
  const [saveHistoryDialog, setSaveHistoryDialog] = useState<SaveHistoryDialogState | null>(null);
  const [savingHistory, setSavingHistory] = useState(false);
  const pendingHistoryCtxRef = useRef<{
    items: BatchFlangeItem[];
    lsx: string;
    saveSource: HistorySaveSource;
    afterSavePdfRunner?: (effectiveLsx?: string) => void;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getHistoryStorageStatus().then((st) => {
      if (!cancelled) setHistoryStorageStatus(st);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [toastState, setToastState] = useState<{
    msg: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const viewportStageRef = useRef<HTMLDivElement | null>(null);
  const last3DMeshHitRef = useRef<{ ts: number; target: ContextTargetKind } | null>(null);

  // Khi có mục mới trong Vẽ Hàng Loạt, tự chọn để Trải tấm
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

  const notify = (msg: string, action?: { label: string; onClick: () => void }) => {
    const payload = { msg, action };
    setToastState(payload);
    setTimeout(
      () => {
        setToastState((cur) => (cur === payload ? null : cur));
      },
      action ? 6500 : 3500,
    );
  };

  // Mốc 2: đủ điều kiện Lưu & Xuất PDF/DXF (chọn xong Đột Lỗ + Loại lỗ đột nếu đột)
  const wizardReadyToSave = useMemo(() => isWizardReadyToSave(wizardState), [wizardState]);

  // Mốc 1: Mục dựng hình xem trước live trong wizard (ngay khi xong Gia Công / Chia mảnh)
  const wizardItem = useMemo(
    () =>
      buildItemFromWizardState(
        wizardState,
        globalSettings,
        wizardState.editingItemId ?? '__wizard__',
        { allowPreview: true },
      ),
    [wizardState, globalSettings],
  );

  const wizardLsx = wizardState.lsx.trim();

  const computedEntries = useMemo<ComputedEntry[]>(
    () =>
      items.map((it, idx) => {
        const itemLsx = (it.meta.lsx ?? '').trim();
        const mod = getFlangeModule(it.flangeType);
        return {
          id: it.id,
          item: it,
          lsx: itemLsx,
          meta: { ...it.meta, lsx: itemLsx },
          result: mod.compute(it.params, {
            lsx: itemLsx,
            itemNo: it.meta.itemNo,
            autoIndex: idx + 1,
            settings: globalSettings,
          }),
        };
      }),
    [items, globalSettings],
  );

  const wizardComputed = useMemo<ComputedFlangeResult | null>(() => {
    if (!wizardItem) return null;
    const mod = getFlangeModule(wizardItem.flangeType);
    const editIdx = wizardState.editingItemId
      ? items.findIndex((it) => it.id === wizardState.editingItemId)
      : -1;
    return mod.compute(wizardItem.params, {
      lsx: wizardLsx,
      itemNo: wizardItem.meta.itemNo,
      autoIndex: editIdx >= 0 ? editIdx + 1 : items.length + 1,
      settings: globalSettings,
    });
  }, [wizardItem, wizardState.editingItemId, items, wizardLsx, globalSettings]);

  const wizardEntry = useMemo<ComputedEntry | null>(() => {
    if (!wizardItem || !wizardComputed) return null;
    return {
      id: wizardItem.id,
      item: wizardItem,
      lsx: wizardLsx,
      meta: { ...wizardItem.meta, lsx: wizardLsx },
      result: wizardComputed,
    };
  }, [wizardItem, wizardComputed, wizardLsx]);

  // Mục đang vẽ chỉ được phép xuất PDF/DXF khi đã đạt mốc isWizardReadyToSave
  const exportableWizardEntry = wizardReadyToSave ? wizardEntry : null;

  // Danh sách hiển thị trong chế độ Xem 2 Mục / Xem 4 Mục (cuộn dọc qua toàn bộ mục)
  const stageEntries = useMemo<ComputedEntry[]>(() => {
    if (wizardEntry && wizardState.editingItemId === null) {
      return [wizardEntry, ...computedEntries];
    }
    if (wizardEntry && wizardState.editingItemId) {
      const hasMatch = computedEntries.some((e) => e.id === wizardEntry.id);
      if (hasMatch) {
        return computedEntries.map((e) => (e.id === wizardEntry.id ? wizardEntry : e));
      }
      return [wizardEntry, ...computedEntries];
    }
    return computedEntries;
  }, [wizardEntry, wizardState.editingItemId, computedEntries]);

  // Mục ưu tiên dùng cho ngữ cảnh chuột phải / hiển thị
  const primaryActiveEntry = wizardEntry ?? computedEntries[0] ?? null;
  // Mục ưu tiên dùng cho xuất 1 mục PDF / DXF (chặn mục đang preview chưa chọn xong Đột Lỗ)
  const primaryExportEntry = exportableWizardEntry ?? computedEntries[0] ?? null;

  const batchLsxLabel = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? '').trim();
      if (code) set.add(code);
    });
    const list = Array.from(set);
    if (list.length === 1) return list[0];
    if (list.length > 1) return list.slice(0, 3).join('-');
    return wizardLsx || primaryActiveEntry?.lsx || '';
  }, [items, wizardLsx, primaryActiveEntry]);

  const effectiveDxfOptions = useMemo(
    () => ({
      ...dxfOptions,
      colors: globalSettings.output.dxfColors,
      roundDim: pdfOptions.roundSymmetricInteger,
    }),
    [dxfOptions, globalSettings.output.dxfColors, pdfOptions.roundSymmetricInteger],
  );

  // Phạm vi Trải tấm: 1 mục hiện tại (đã hoàn thành) | Hàng loạt (Vẽ Hàng Loạt đã lọc)
  const nestingSourceItems = useMemo(() => {
    if (nestingScope === 'single') {
      if (wizardItem && wizardReadyToSave) return [wizardItem];
      if (items.length > 0) return [items[0]];
      return [];
    }
    return items.filter((it) => selectedNestingIds.includes(it.id));
  }, [nestingScope, wizardItem, wizardReadyToSave, items, selectedNestingIds]);

  const nestingLsxLabel = useMemo(() => {
    if (nestingScope === 'single') {
      return wizardLsx || (nestingSourceItems[0]?.meta.lsx ?? '').trim();
    }
    const set = new Set<string>();
    nestingSourceItems.forEach((it) => {
      const code = (it.meta.lsx ?? '').trim();
      if (code) set.add(code);
    });
    const list = Array.from(set);
    if (list.length === 1) return list[0];
    if (list.length > 1) return list.slice(0, 3).join('-');
    return batchLsxLabel;
  }, [nestingScope, wizardLsx, nestingSourceItems, batchLsxLabel]);

  const nestingResult = useMemo(() => {
    const tagMap = resolveNestingTagMap(
      nestingSourceItems.map((it) => ({
        id: it.id,
        lsx: (it.meta.lsx ?? '').trim(),
        itemNo: it.meta.itemNo,
      })),
    );

    const nestingInputs = nestingSourceItems.map((it, idx) => {
      const itemLsx = (it.meta.lsx ?? '').trim();
      const mod = getFlangeModule(it.flangeType);
      const computed = mod.compute(it.params, {
        lsx: itemLsx,
        itemNo: it.meta.itemNo,
        autoIndex: idx + 1,
        markTagOverride: tagMap.get(it.id),
        forceMark: false,
        settings: globalSettings,
      });
      const metrics = computed.summary.metrics;
      let totalLengthL: number | undefined;
      if (isRectFlangeId(it.flangeType)) {
        const obAxis =
          computed.punchDrawing.kind === 'rect' ? computed.punchDrawing.outerBarAxis : 'L';
        const val = obAxis === 'W' ? metrics.W_CAD : metrics.L_CAD;
        if (typeof val === 'number') totalLengthL = val;
      } else if (isStandaloneBarId(it.flangeType)) {
        totalLengthL = (it.params as ThanhVUParams).L;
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
  }, [nestingSourceItems, nestingConfig, globalSettings]);

  // === THAO TÁC WIZARD & DANH SÁCH VẼ HÀNG LOẠT ===
  const handleSaveOrUpdateWizard = () => {
    const uid = wizardState.editingItemId ?? makeUid();
    const built = buildItemFromWizardState(wizardState, globalSettings, uid);
    if (!built) {
      notify('Vui lòng chọn đủ các thông số bắt buộc trước khi lưu.');
      return;
    }

    if (wizardState.editingItemId) {
      setItems((prev) =>
        prev.map((it) => (it.id === wizardState.editingItemId ? built : it)),
      );
      notify(
        `Đã cập nhật ${built.meta.itemNo.trim() ? `Số mục ${built.meta.itemNo.trim()}` : getProductDisplayLabel(built.flangeType, built.params)}.`,
      );
    } else {
      setItems((prev) => [...prev, built]);
      notify(
        `Đã lưu vào Vẽ Hàng Loạt (${items.length + 1} mục). Sẵn sàng chọn vẽ mục mới.`,
      );
    }

    // Triết lý "Vẽ là phải chọn": reset sạch toàn bộ lựa chọn về trống
    setWizardState(createBlankWizardState(globalSettings));
    setSmartMenu(null);
  };

  const handleCancelWizardEdit = () => {
    setWizardState(createBlankWizardState(globalSettings));
    setSmartMenu(null);
  };

  const handleResetCurrentWizard = () => {
    setWizardState(createBlankWizardState(globalSettings));
    setSmartMenu(null);
    notify('Đã xóa thông số mục hiện tại — sẵn sàng chọn vẽ lại.');
  };

  const handleRandomizeWizard = () => {
    const rand = generateRandomWizardState(globalSettings, wizardState.lsx);
    setWizardState(rand);
    setDrawerCollapsed(false);
    const lbl = rand.productChoice
      ? getProductDisplayLabel(
          resolveFlangeTypeFromWizard(rand) ?? 'bich-v-vuong',
          buildItemFromWizardState(rand, globalSettings)?.params,
        )
      : 'Sản phẩm';
    notify(`Đã sinh mẫu ngẫu nhiên: ${lbl}`);
  };

  const selectItemForWorkspace = (
    id: string,
    options?: { expandDrawer?: boolean; switchToCadIfAway?: boolean },
  ) => {
    const target = items.find((it) => it.id === id);
    if (!target) return;
    setWizardState(createWizardStateFromItem(target, wizardState.lsx, globalSettings));
    if (options?.expandDrawer !== false) {
      setDrawerCollapsed(false);
    }
    setSmartMenu(null);
    if (
      options?.switchToCadIfAway !== false &&
      (viewportTab === 'table' || viewportTab === 'nesting')
    ) {
      setViewportTab('cad');
    }
  };

  const handleSelectEditItem = (id: string) => {
    selectItemForWorkspace(id, { expandDrawer: true, switchToCadIfAway: true });
  };

  const handleAddPresetRow = (preset: ProductAddPresetId) => {
    const { flangeType, params, defaultQty } = createParamsFromProductPreset(
      preset,
      globalSettings,
    );
    const sameLsx = items.filter((it) => (it.meta.lsx ?? '').trim() === wizardLsx);
    const maxNo = sameLsx.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const newItem: BatchFlangeItem = {
      id: makeUid(),
      flangeType,
      meta: {
        lsx: wizardLsx,
        itemNo: maxNo > 0 ? String(maxNo + 1) : String(items.length + 1),
        quantity: defaultQty,
        note: '',
      },
      params,
    };
    setItems((prev) => [...prev, newItem]);
  };

  const handleUpdateSavedItem = (
    id: string,
    updater: (item: BatchFlangeItem) => BatchFlangeItem,
  ) => {
    const existing = items.find((it) => it.id === id);
    if (!existing) return;
    const updatedTarget = updater(existing);
    setItems((prev) => prev.map((it) => (it.id === id ? updatedTarget : it)));
    // Đồng bộ 2 chiều ngay nếu mục này đang mở sửa trong cột thông số bên trái
    if (wizardState.editingItemId === id) {
      if (existing.flangeType !== updatedTarget.flangeType) {
        setWizardState(
          createWizardStateFromItem(updatedTarget, wizardState.lsx, globalSettings),
        );
      } else {
        setWizardState((prev) => ({
          ...applyParamsPatchToWizard(prev, updatedTarget.params),
          lsx: updatedTarget.meta.lsx ?? prev.lsx,
          itemNo: updatedTarget.meta.itemNo,
          quantity: updatedTarget.meta.quantity,
          note: updatedTarget.meta.note ?? '',
          vMaterial: isVMaterialFlangeType(updatedTarget.flangeType)
            ? (updatedTarget.meta.vMaterial ?? 'default')
            : null,
        }));
      }
    }
  };

  const handleBulkApplyPatch = (targetIds: string[], patch: BulkEditPatch) => {
    const res = applyBulkEditPatch(items, targetIds, patch);
    setItems(res.nextItems);
    if (wizardState.editingItemId && targetIds.includes(wizardState.editingItemId)) {
      const updatedCurrent = res.nextItems.find((it) => it.id === wizardState.editingItemId);
      if (updatedCurrent) {
        setWizardState((prev) => ({
          ...applyParamsPatchToWizard(prev, updatedCurrent.params),
          lsx: updatedCurrent.meta.lsx ?? prev.lsx,
          itemNo: updatedCurrent.meta.itemNo,
          quantity: updatedCurrent.meta.quantity,
          note: updatedCurrent.meta.note ?? '',
          vMaterial: isVMaterialFlangeType(updatedCurrent.flangeType)
            ? (updatedCurrent.meta.vMaterial ?? 'default')
            : null,
        }));
      }
    }
    const skipNote =
      res.skippedIncompatibleCount > 0
        ? ` (bỏ qua an toàn ${res.skippedIncompatibleCount} mục khác họ)`
        : '';
    if (res.conflictWarnings.length > 0) {
      const previewWarn = res.conflictWarnings.slice(0, 2).join(' | ');
      const moreCount =
        res.conflictWarnings.length > 2 ? ` (+${res.conflictWarnings.length - 2} cảnh báo khác)` : '';
      notify(
        `Đã sửa hàng loạt ${res.updatedCount} mục${skipNote}. ⚠ ${res.conflictWarnings.length} cảnh báo: ${previewWarn}${moreCount}`,
      );
    } else {
      notify(`Đã sửa hàng loạt ${res.updatedCount} mục${skipNote}.`);
    }
  };

  const handleAddBranchItem = (sourceId: string): string | null => {
    const res = cloneItemAsBranch(items, sourceId, makeUid);
    if (!res) return null;
    setItems(res.nextItems);
    notify(`Đã tạo nhánh mới: Mục ${res.createdItem.meta.itemNo}`);
    return res.createdItem.id;
  };

  const handleDuplicateItem = (id: string) => {
    const src = items.find((it) => it.id === id);
    if (!src) return;
    const srcLsx = (src.meta.lsx ?? '').trim();
    const sameLsx = items.filter((it) => (it.meta.lsx ?? '').trim() === srcLsx);
    const maxNo = sameLsx.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const copy: BatchFlangeItem = {
      id: makeUid(),
      flangeType: src.flangeType,
      meta: {
        ...src.meta,
        lsx: srcLsx,
        itemNo: maxNo > 0 ? String(maxNo + 1) : '',
      },
      params: structuredClone(src.params),
    };
    setItems((prev) => [...prev, copy]);
    notify('Đã nhân bản dòng mới trong Vẽ Hàng Loạt.');
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    if (wizardState.editingItemId === id) {
      setWizardState(createBlankWizardState(globalSettings));
    }
  };

  const handleRemoveManyItems = (ids: string[]) => {
    const idSet = new Set(ids);
    setItems((prev) => prev.filter((it) => !idSet.has(it.id)));
    if (wizardState.editingItemId && idSet.has(wizardState.editingItemId)) {
      setWizardState(createBlankWizardState(globalSettings));
    }
    notify(`Đã xóa ${ids.length} mục.`);
  };

  const handleImportExcelResult = (
    imported: BatchFlangeItem[],
    mode: 'append' | 'replace',
    errors: string[],
  ) => {
    if (imported.length === 0) {
      notify(errors[0] ?? 'Không tìm thấy dòng dữ liệu hợp lệ trong file Excel.');
      return;
    }
    const normalized = imported.map((it) => ({
      ...it,
      meta: { ...it.meta, lsx: (it.meta.lsx ?? wizardLsx).trim() },
    }));
    if (mode === 'replace') {
      setItems(normalized);
      if (wizardState.editingItemId) {
        setWizardState(createBlankWizardState(globalSettings));
      }
    } else {
      setItems((prev) => [...prev, ...normalized]);
    }
    const errNote = errors.length > 0 ? ` (bỏ qua ${errors.length} dòng lỗi)` : '';
    notify(`Đã nhập ${normalized.length} mục từ Excel${errNote}.`);
  };

  const handleUpdateParamsForItem = (targetItemId: string, nextParams: AnyFlangeParams) => {
    if (wizardItem && wizardItem.id === targetItemId) {
      setWizardState((prev) => applyParamsPatchToWizard(prev, nextParams));
    }
    if (items.some((it) => it.id === targetItemId)) {
      setItems((prev) =>
        prev.map((it) => (it.id === targetItemId ? { ...it, params: nextParams } : it)),
      );
    }
  };

  const handleSwitchTypeForItem = (targetItemId: string, nextType: Phase1FlangeId) => {
    const freshPreset = createParamsFromProductPreset(
      nextType === 'bich-v-vuong'
        ? 'v4'
        : nextType === 'thanh-v-u'
          ? 'thanh-v'
          : nextType,
      globalSettings,
    );
    const currentItem =
      wizardItem?.id === targetItemId
        ? wizardItem
        : items.find((it) => it.id === targetItemId) ?? null;

    if (currentItem && currentItem.flangeType !== nextType) {
      const prevParams = currentItem.params;
      const newParams = structuredClone(freshPreset.params);
      if (isRectFlangeId(currentItem.flangeType) && isRectFlangeId(nextType)) {
        const oldR = prevParams as BichVParams;
        const newR = newParams as BichVParams;
        newR.L = oldR.L;
        newR.W = oldR.W;
        newR.thickness = oldR.thickness;
      } else if (
        isAccessoryId(currentItem.flangeType) &&
        isAccessoryId(nextType)
      ) {
        const oldT = prevParams as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        const newT = newParams as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        newT.L1 = oldT.L1;
        newT.L2 = oldT.L2;
        newT.W = oldT.W;
        newT.thickness = oldT.thickness;
      }

      const nextMeta: FlangeItemMeta = { ...currentItem.meta };
      if (!isVMaterialFlangeType(nextType, newParams)) {
        delete nextMeta.vMaterial;
      }

      const synthetic: BatchFlangeItem = {
        ...currentItem,
        flangeType: nextType,
        meta: nextMeta,
        params: newParams,
      };
      if (wizardItem && wizardItem.id === targetItemId) {
        setWizardState(createWizardStateFromItem(synthetic, wizardLsx, globalSettings));
      }
      if (items.some((it) => it.id === targetItemId)) {
        setItems((prev) =>
          prev.map((it) => (it.id === targetItemId ? synthetic : it)),
        );
      }
    }
    setSmartMenu(null);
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
    if (wizardItem && alert.itemId === wizardItem.id) {
      setWizardState((prev) =>
        applyParamsPatchToWizard(prev, patchParams(wizardItem.params as BichVParams)),
      );
    }
    if (items.some((it) => it.id === alert.itemId)) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === alert.itemId
            ? { ...it, params: patchParams(it.params as BichVParams) }
            : it,
        ),
      );
    }
    notify(
      `Đã tự chia ${alert.itemNo ? `Số mục ${alert.itemNo}` : alert.partLabel} thành ${alert.recommendedSplits} đoạn theo chiều L.`,
    );
  };

  // === MỞ CỬA SỔ XEM TRƯỚC PDF & DXF (BẮT BUỘC XEM TRƯỚC) ===
  const openPdfPreview = (mode: 'punch' | 'nesting' = 'punch', initialSheetIndex = 0) => {
    setSmartMenu(null);
    if (mode === 'nesting') {
      if (nestingResult.sheets.length === 0) {
        notify(
          wizardEntry && !wizardReadyToSave
            ? 'Vui lòng chọn xong Đột Lỗ trước khi trải tấm hoặc xuất PDF.'
            : 'Chưa có tấm tôn Trải tấm — hãy chọn thông số vẽ hoặc thêm mục vào Vẽ Hàng Loạt.',
        );
        return;
      }
    } else if (!exportableWizardEntry && computedEntries.length === 0) {
      notify(
        wizardEntry && !wizardReadyToSave
          ? 'Đã dựng hình xem trước — vui lòng chọn xong Đột Lỗ (và Loại lỗ đột nếu đột) để mở khóa xuất PDF.'
          : 'Chưa có mục nào để xuất PDF — hãy chọn đủ thông số vẽ ở cột trái hoặc thêm vào Vẽ Hàng Loạt.',
      );
      return;
    }
    setPdfModalState({ open: true, mode, initialSheetIndex });
  };

  const openDxfPreview = (mode: DxfPreviewMode, initialSheetIndex = 0) => {
    setSmartMenu(null);
    if (mode === 'batch' && computedEntries.length === 0) {
      notify('Vẽ Hàng Loạt đang trống — hãy lưu mục trước khi xem DXF cả danh sách.');
      return;
    }
    if (mode === 'single' && !primaryExportEntry) {
      notify(
        wizardEntry && !wizardReadyToSave
          ? 'Đã dựng hình xem trước — vui lòng chọn xong Đột Lỗ (và Loại lỗ đột nếu đột) để mở khóa xuất DXF.'
          : 'Chưa có mục nào để xem trước DXF — hãy chọn thông số ở cột trái.',
      );
      return;
    }
    if (mode.startsWith('nesting') && nestingResult.sheets.length === 0) {
      notify('Chưa có tấm tôn Trải tấm nào để xuất DXF.');
      return;
    }
    setDxfPreviewState({ open: true, mode, initialSheetIndex });
  };

  const handleHeaderPdfClick = () => {
    if (viewportTab === 'nesting') {
      openPdfPreview('nesting', 0);
    } else {
      openPdfPreview('punch', 0);
    }
  };

  const handleHeaderDxfClick = () => {
    if (viewportTab === 'nesting') {
      openDxfPreview(nestingResult.sheets.length > 1 ? 'nesting-zip' : 'nesting-sheet', 0);
      return;
    }
    if (viewportTab === 'table' || (!exportableWizardEntry && computedEntries.length > 0)) {
      openDxfPreview('batch', 0);
      return;
    }
    openDxfPreview('single', 0);
  };

  const dxfPreviewSheets = useMemo<DxfPreviewSheet[]>(() => {
    if (!dxfPreviewState.open) return [];
    if (dxfPreviewState.mode === 'single') {
      if (!primaryExportEntry) return [];
      const e = primaryExportEntry;
      const fn = buildSingleExportFilename(e.lsx, e.meta.itemNo, 'dxf', undefined, {
        flangeType: e.item.flangeType,
        params: e.item.params,
      });
      const title = e.meta.itemNo.trim()
        ? `Số mục ${e.meta.itemNo.trim()} — ${getProductDisplayLabel(e.item.flangeType, e.item.params)}`
        : `${getProductDisplayLabel(e.item.flangeType, e.item.params)} — ${e.result.summary.title}`;
      return [
        buildLayoutDxfPreviewData(
          arrangeSingleItemParts(e.result),
          e.id,
          title,
          fn,
          effectiveDxfOptions,
          `${e.lsx ? `LSX ${e.lsx} · ` : ''}${e.result.summary.primaryDims}`,
        ),
      ];
    }
    if (dxfPreviewState.mode === 'batch') {
      return computedEntries.map((e, idx) => {
        const fn = buildSingleExportFilename(e.lsx, e.meta.itemNo, 'dxf', undefined, {
          flangeType: e.item.flangeType,
          params: e.item.params,
        });
        const label = e.meta.itemNo.trim() ? `Số mục ${e.meta.itemNo.trim()}` : `#${idx + 1}`;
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
    return buildNestingCncPreviewSheets(nestingLsxLabel, nestingResult);
  }, [
    dxfPreviewState.open,
    dxfPreviewState.mode,
    primaryExportEntry,
    effectiveDxfOptions,
    computedEntries,
    nestingLsxLabel,
    nestingResult,
  ]);

  // === THỰC THI TẢI FILE TỪ MODAL XEM TRƯỚC ===
  const pdfModalEntries = useMemo<ComputedEntry[]>(() => {
    if (computedEntries.length > 0) {
      if (exportableWizardEntry && wizardState.editingItemId === null) {
        return [exportableWizardEntry, ...computedEntries];
      }
      if (exportableWizardEntry && wizardState.editingItemId) {
        return computedEntries.map((e) =>
          e.id === exportableWizardEntry.id ? exportableWizardEntry : e,
        );
      }
      return computedEntries;
    }
    return exportableWizardEntry ? [exportableWizardEntry] : [];
  }, [computedEntries, exportableWizardEntry, wizardState.editingItemId]);

  const executeDownloadSinglePdf = (overrideLsx?: string) => {
    const target = primaryExportEntry ?? pdfModalEntries[0];
    if (!target) return;
    const effectiveLsx = (target.lsx || overrideLsx || '').trim();
    const effectiveMeta: FlangeItemMeta = {
      ...target.meta,
      lsx: (target.meta.lsx ?? '').trim() || effectiveLsx,
    };
    const blob = exportPdfToBlob(
      effectiveLsx,
      [{ lsx: effectiveLsx, meta: effectiveMeta, result: target.result }],
      pdfOptions,
    );
    const filename = buildSingleExportFilename(
      effectiveLsx,
      effectiveMeta.itemNo,
      'pdf',
      undefined,
      { flangeType: target.item.flangeType, params: target.item.params },
    );
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất bản vẽ đột PDF: ${filename}`);
  };

  const executeDownloadBatchPdf = (overrideLsx?: string) => {
    if (computedEntries.length === 0) return;
    const effectiveHeaderLsx = (batchLsxLabel || overrideLsx || '').trim();
    const blob = exportPdfToBlob(
      effectiveHeaderLsx,
      computedEntries.map((e) => {
        const entryLsx = (e.lsx || overrideLsx || '').trim();
        return {
          lsx: entryLsx,
          meta: { ...e.meta, lsx: (e.meta.lsx ?? '').trim() || entryLsx },
          result: e.result,
        };
      }),
      pdfOptions,
    );
    const filename = buildBatchExportFilename(
      effectiveHeaderLsx,
      'pdf',
      undefined,
      computedEntries.map((e) => ({ flangeType: e.item.flangeType, params: e.item.params })),
    );
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(
      `Đã xuất PDF gộp (${items.length} mục, ${pdfOptions.itemsPerPage} mục/trang): ${filename}`,
    );
  };

  const executeDownloadNestingPdf = (overrideLsx?: string) => {
    if (nestingResult.sheets.length === 0) return;
    const effectiveLsx = (nestingLsxLabel || overrideLsx || '').trim();
    const blob = exportNestingPdfBlob(effectiveLsx, nestingResult);
    const filename = buildNestingArchiveFilename(
      effectiveLsx,
      'pdf',
      undefined,
      getNestingFlangeTypes(nestingResult),
    );
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF Trải tấm (${nestingResult.sheets.length} tấm): ${filename}`);
  };

  // === LƯU & MỞ LẠI LỊCH SỬ VẼ OFFLINE (.json — KIỂU B + FALLBACK INDEXEDDB) ===
  const applyEnteredLsxToEmptyTargets = (newLsx: string, snapshotItems: BatchFlangeItem[]) => {
    const clean = newLsx.trim();
    if (!clean) return;
    if (!wizardState.lsx.trim()) {
      setWizardState((prev) => (prev.lsx.trim() ? prev : { ...prev, lsx: clean }));
    }
    const targetIds = new Set(snapshotItems.map((it) => it.id));
    setItems((prev) =>
      prev.map((it) =>
        targetIds.has(it.id) && !(it.meta.lsx ?? '').trim()
          ? { ...it, meta: { ...it.meta, lsx: clean } }
          : it,
      ),
    );
  };

  const executeHistorySaveAttempt = async (
    lsxInput: string,
    overwrite: boolean,
    syncEmptyLsxToState: boolean,
  ) => {
    const ctx = pendingHistoryCtxRef.current;
    if (!ctx || ctx.items.length === 0) return;

    const cleanLsx = lsxInput.trim();
    const itemsWithLsx: BatchFlangeItem[] = structuredClone(ctx.items).map((it) => ({
      ...it,
      meta: {
        ...it.meta,
        lsx: (it.meta.lsx ?? '').trim() || cleanLsx,
      },
    }));

    setSavingHistory(true);
    setSaveHistoryDialog((prev) =>
      prev && prev.kind !== 'saved' ? { ...prev, busy: true } : prev,
    );

    try {
      const outcome = await saveDrawingHistory(
        {
          lsx: cleanLsx,
          items: itemsWithLsx,
          saveSource: ctx.saveSource,
          exportSnapshot: {
            pdfOptions,
            nestingConfig,
          },
        },
        { overwrite, interactivePermission: true },
      );

      const latestStatus = await getHistoryStorageStatus();
      setHistoryStorageStatus(latestStatus);

      if (outcome.status === 'conflict') {
        pendingHistoryCtxRef.current = { ...ctx, lsx: cleanLsx };
        setSaveHistoryDialog({
          kind: 'conflict',
          lsx: outcome.lsx,
          fileName: outcome.fileName,
          backend: outcome.backend,
          locationLabel: outcome.locationLabel,
          existingRecord: outcome.existingRecord,
          suggestedRenameLsx: outcome.suggestedRenameLsx,
          fromPdf: Boolean(ctx.afterSavePdfRunner),
          category: resolveHistoryCategory(ctx.saveSource, outcome.fileName),
          busy: false,
        });
        return;
      }

      if (outcome.status === 'error') {
        setSaveHistoryDialog(null);
        notify(`Lỗi lưu lịch sử: ${outcome.error}`);
        if (ctx.afterSavePdfRunner) {
          ctx.afterSavePdfRunner(syncEmptyLsxToState ? cleanLsx : undefined);
        }
        pendingHistoryCtxRef.current = null;
        return;
      }

      if (syncEmptyLsxToState) {
        applyEnteredLsxToEmptyTargets(cleanLsx, ctx.items);
      }

      const runner = ctx.afterSavePdfRunner;
      pendingHistoryCtxRef.current = null;
      if (runner) {
        runner(syncEmptyLsxToState ? cleanLsx : undefined);
      }

      setSaveHistoryDialog({
        kind: 'saved',
        lsx: outcome.record.lsx,
        fileName: outcome.record.fileName,
        backend: outcome.backend,
        locationLabel: outcome.locationLabel,
        itemCount: outcome.record.summary.itemCount,
        category: resolveHistoryCategory(outcome.record.saveSource, outcome.record.fileName),
        fellBackFromPcFolder: outcome.fellBackFromPcFolder,
      });
    } finally {
      setSavingHistory(false);
    }
  };

  const startSaveHistoryFlow = (params: {
    targetItems: BatchFlangeItem[];
    candidateLsx: string;
    saveSource: HistorySaveSource;
    afterSavePdfRunner?: (effectiveLsx?: string) => void;
  }) => {
    if (params.targetItems.length === 0) {
      notify('Chưa có mục hoàn chỉnh nào để lưu lịch sử vẽ.');
      return;
    }
    const cleanLsx = params.candidateLsx.trim();
    const category = resolveHistoryCategory(params.saveSource);
    pendingHistoryCtxRef.current = {
      items: structuredClone(params.targetItems),
      lsx: cleanLsx,
      saveSource: params.saveSource,
      afterSavePdfRunner: params.afterSavePdfRunner,
    };

    if (!buildHistoryFileName(cleanLsx, category)) {
      setSaveHistoryDialog({
        kind: 'missing-lsx',
        initialLsx: cleanLsx,
        itemCount: params.targetItems.length,
        fromPdf: Boolean(params.afterSavePdfRunner),
        category,
      });
      return;
    }

    void executeHistorySaveAttempt(cleanLsx, false, false);
  };

  const handlePdfModalDownloadSingle = () => {
    const target = primaryExportEntry ?? pdfModalEntries[0];
    if (!target) return;
    if (!globalSettings.history.autoSaveOnPdf) {
      executeDownloadSinglePdf();
      return;
    }
    startSaveHistoryFlow({
      targetItems: [target.item],
      candidateLsx: target.lsx || wizardLsx,
      saveSource: 'pdf-single',
      afterSavePdfRunner: (enteredLsx) => executeDownloadSinglePdf(enteredLsx),
    });
  };

  const handlePdfModalDownloadBatch = () => {
    if (computedEntries.length === 0) return;
    if (!globalSettings.history.autoSaveOnPdf) {
      executeDownloadBatchPdf();
      return;
    }
    startSaveHistoryFlow({
      targetItems: computedEntries.map((e) => e.item),
      candidateLsx: batchLsxLabel,
      saveSource: 'pdf-batch',
      afterSavePdfRunner: (enteredLsx) => executeDownloadBatchPdf(enteredLsx),
    });
  };

  const handlePdfModalDownloadNesting = () => {
    if (nestingResult.sheets.length === 0) return;
    if (!globalSettings.history.autoSaveOnPdf) {
      executeDownloadNestingPdf();
      return;
    }
    const targetItems =
      nestingSourceItems.length > 0 ? nestingSourceItems : pdfModalEntries.map((e) => e.item);
    startSaveHistoryFlow({
      targetItems,
      candidateLsx: nestingLsxLabel || batchLsxLabel,
      saveSource: 'pdf-nesting',
      afterSavePdfRunner: (enteredLsx) => executeDownloadNestingPdf(enteredLsx),
    });
  };

  const handleManualSaveHistory = () => {
    const targetItems = pdfModalEntries.map((e) => e.item);
    if (targetItems.length === 0) {
      notify(
        wizardEntry && !wizardReadyToSave
          ? 'Vui lòng chọn xong Đột Lỗ (và Loại lỗ đột nếu đột) trước khi lưu lịch sử.'
          : 'Chưa có mục nào để lưu lịch sử vẽ.',
      );
      return;
    }
    startSaveHistoryFlow({
      targetItems,
      candidateLsx: batchLsxLabel || wizardLsx,
      saveSource: 'manual',
    });
  };

  const handleConfirmMissingLsx = (enteredLsx: string) => {
    void executeHistorySaveAttempt(enteredLsx, false, true);
  };

  const handleSkipHistorySave = () => {
    const ctx = pendingHistoryCtxRef.current;
    pendingHistoryCtxRef.current = null;
    setSaveHistoryDialog(null);
    if (ctx?.afterSavePdfRunner) {
      ctx.afterSavePdfRunner(undefined);
    }
  };

  const handleConfirmHistoryOverwrite = () => {
    const ctx = pendingHistoryCtxRef.current;
    if (!ctx) return;
    const shouldSyncLsx = !batchLsxLabel && Boolean(ctx.lsx);
    void executeHistorySaveAttempt(ctx.lsx, true, shouldSyncLsx);
  };

  const handleConfirmHistoryRename = (nextLsx: string) => {
    void executeHistorySaveAttempt(nextLsx, false, false);
  };

  const handleCloseSaveHistoryDialog = () => {
    pendingHistoryCtxRef.current = null;
    setSaveHistoryDialog(null);
  };

  const handleRestoreHistoryRecord = (
    record: DrawingHistoryRecord,
    mode: 'replace' | 'append',
  ) => {
    const restored: BatchFlangeItem[] = structuredClone(record.items).map((it) => ({
      ...it,
      id: makeUid(),
      meta: {
        ...it.meta,
        lsx: (it.meta.lsx ?? '').trim() || record.lsx,
      },
    }));

    setSmartMenu(null);
    setHistoryModalOpen(false);

    if (mode === 'replace') {
      setItems(restored);
      if (restored.length === 1) {
        setWizardState(createWizardStateFromItem(restored[0], record.lsx, globalSettings));
        setDrawerCollapsed(false);
        setViewportTab('cad');
      } else {
        // Giữ nguyên triết lý "Vẽ là phải chọn": mọi thông số sản phẩm bên cột trái đặt về null, chỉ điền sẵn LSX
        setWizardState(createBlankWizardState(globalSettings, record.lsx));
        setViewportTab('table');
      }
      notify(`Đã mở lại ${restored.length} mục từ lịch sử LSX ${record.lsx}.`);
    } else {
      setItems((prev) => [...prev, ...restored]);
      setViewportTab('table');
      notify(`Đã gộp thêm ${restored.length} mục từ lịch sử LSX ${record.lsx} vào Vẽ Hàng Loạt.`);
    }
  };

  // === MẪU HAY DÙNG (LƯU MẪU · VẼ 1 MỤC · VẼ HÀNG LOẠT CÁCH 1) ===
  const getNextAutoItemNo = (): number => {
    const maxNo = items.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) && n > 0 ? Math.max(mx, Math.floor(n)) : mx;
    }, 0);
    return maxNo > 0 ? maxNo + 1 : items.length + 1;
  };

  const handleOpenTemplatesModal = (hintBatchMode = false) => {
    setSmartMenu(null);
    setTemplatesHintBatch(hintBatchMode);
    setTemplatesModalOpen(true);
  };

  const handleOpenSaveTemplateFromWizard = () => {
    const built = buildItemFromWizardState(wizardState, globalSettings, '__tpl_src__');
    if (!built) {
      notify('Vui lòng chọn đủ các thông số bắt buộc (gồm cả Đột Lỗ) trước khi lưu làm mẫu.');
      return;
    }
    setSaveTemplateSourceItem(structuredClone(built));
  };

  const handleOpenSaveTemplateFromRow = (item: BatchFlangeItem) => {
    setSaveTemplateSourceItem(structuredClone(item));
  };

  const handleApplyTemplateSingle = (template: DrawingTemplateRecord) => {
    const nextWizard = createWizardStateFromTemplate(template, wizardState.lsx, globalSettings);
    setWizardState(nextWizard);
    setDrawerCollapsed(false);
    setSmartMenu(null);
    setTemplatesModalOpen(false);
    setViewportTab('cad');
    setFocusDimensionSignal((s) => s + 1);
    void incrementTemplateUsage(template);
    const promptHint = isRectFlangeId(template.flangeType)
      ? 'Hãy nhập L × W để dựng hình.'
      : isStandaloneBarId(template.flangeType)
        ? 'Hãy nhập chiều dài phôi L để dựng hình.'
        : template.flangeType === 'vanh-v-tron'
          ? 'Hãy nhập ĐK trong để dựng hình.'
          : 'Kiểm tra số lượng và bấm Lưu vẽ hàng loạt.';
    notify(`Đã nạp mẫu "${template.name}". ${promptHint}`);
  };

  const handleApplyTemplateBatch = (
    newItems: BatchFlangeItem[],
    template: DrawingTemplateRecord,
  ) => {
    if (newItems.length === 0) return;
    setItems((prev) => [...prev, ...newItems]);
    setSmartMenu(null);
    setTemplatesModalOpen(false);
    setViewportTab('table');
    void incrementTemplateUsage(template);
    notify(`Đã đưa ${newItems.length} mục từ mẫu "${template.name}" vào Vẽ Hàng Loạt.`);
  };

  const executeDownloadDxfAt = (sheetIndex: number) => {
    if (dxfPreviewState.mode === 'single') {
      const target = primaryExportEntry;
      if (!target) return;
      const dxfContent = exportSingleItemToDxf(target.result, effectiveDxfOptions);
      const filename = buildSingleExportFilename(
        target.lsx,
        target.meta.itemNo,
        'dxf',
        undefined,
        { flangeType: target.item.flangeType, params: target.item.params },
      );
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất phôi CNC Bodor: ${filename}`);
      return;
    }
    if (dxfPreviewState.mode === 'batch') {
      const entry = computedEntries[sheetIndex] ?? computedEntries[0];
      if (!entry) return;
      const dxfContent = exportSingleItemToDxf(entry.result, effectiveDxfOptions);
      const filename = buildSingleExportFilename(
        entry.lsx,
        entry.meta.itemNo,
        'dxf',
        undefined,
        { flangeType: entry.item.flangeType, params: entry.item.params },
      );
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất phôi CNC mục: ${filename}`);
      return;
    }
    const sheet = nestingResult.sheets[sheetIndex] ?? nestingResult.sheets[0];
    if (!sheet) return;
    const exported = exportNestingSheetToCnc(sheet, nestingConfig.coEdge);
    const filename = buildNestingSheetCncFilename(nestingLsxLabel, sheet.sheetIndex);
    triggerFileDownload(exported.cncText, filename, 'text/plain;charset=utf-8');
    const coNote =
      nestingConfig.coEdge && exported.removedCoEdgeOverlaps > 0
        ? ` (đã khử ${exported.removedCoEdgeOverlaps} cạnh trùng)`
        : '';
    notify(
      `Đã xuất file cắt .CNC Tấm #${sheet.sheetIndex}: ${filename} (${exported.stats.pierceCount} điểm bắt đầu)${coNote}`,
    );
  };

  const executeDownloadNestingFallbackDxfAt = (sheetIndex: number) => {
    const sheet = nestingResult.sheets[sheetIndex] ?? nestingResult.sheets[0];
    if (!sheet) return;
    const { dxfText } = exportNestingSheetToDxf(
      sheet,
      nestingConfig.coEdge,
      globalSettings.output.dxfColors,
    );
    const filename = buildNestingSheetDxfFilename(
      nestingLsxLabel,
      sheet.thickness,
      sheet.sheetIndex,
      undefined,
      getSheetFlangeTypes(sheet),
    );
    triggerFileDownload(dxfText, filename, 'application/dxf');
    notify(`Đã xuất file .DXF kiểm tra CAD Tấm #${sheet.sheetIndex}: ${filename}`);
  };

  const executeDownloadAllDxf = async () => {
    if (dxfPreviewState.mode === 'batch') {
      if (computedEntries.length === 0) return;
      const dxfContent = exportBatchToDxf(
        computedEntries.map((e) => ({ itemNo: e.meta.itemNo, result: e.result })),
        effectiveDxfOptions,
      );
      const filename = buildBatchExportFilename(
        batchLsxLabel,
        'dxf',
        undefined,
        computedEntries.map((e) => ({ flangeType: e.item.flangeType, params: e.item.params })),
      );
      triggerFileDownload(dxfContent, filename, 'application/dxf');
      notify(`Đã xuất DXF gộp (${items.length} mục): ${filename}`);
      return;
    }
    if (nestingResult.sheets.length === 0) return;
    const { zipBlob, fileNames } = await exportNestingToCncZip(nestingLsxLabel, nestingResult);
    const filename = buildNestingArchiveFilename(
      nestingLsxLabel,
      'zip',
      undefined,
      getNestingFlangeTypes(nestingResult),
    );
    triggerFileDownload(zipBlob, filename, 'application/zip');
    notify(`Đã xuất gói .ZIP Trải tấm (${fileNames.length} file .CNC): ${filename}`);
  };

  const handleToggleRoundDim = (nextRound: boolean) => {
    const saved = saveGlobalSettings(withRoundDim(globalSettings, nextRound));
    setGlobalSettings(saved);
    setPdfOptions((prev) => ({
      ...prev,
      roundSymmetricInteger: nextRound,
    }));
  };

  const handleChangePdfOptions = (next: PdfExportOptions) => {
    setPdfOptions(next);
    if (next.roundSymmetricInteger !== getRoundDim(globalSettings)) {
      const saved = saveGlobalSettings(withRoundDim(globalSettings, next.roundSymmetricInteger));
      setGlobalSettings(saved);
    }
  };

  const handleSaveGlobalSettings = (next: GlobalSettings) => {
    setGlobalSettings(next);
    setPdfOptions({
      itemsPerPage: next.output.pdfItemsPerPage,
      roundSymmetricInteger: getRoundDim(next),
      breakPageOnLsxChange: next.output.pdfBreakOnLsxChange,
    });
    setNestingConfig(createNestingConfigFromSettings(next));
    setDxfOptions((prev) => ({
      ...prev,
      includeMark: next.output.markDefaultEnabled,
    }));
    notify('Đã lưu Cài đặt hệ thống.');
  };

  const handleChangeNestingScope = (nextScope: 'single' | 'batch') => {
    setNestingScope(nextScope);
    setNestingConfig((prev) =>
      prev.sheetOrientationOverrides ? { ...prev, sheetOrientationOverrides: undefined } : prev,
    );
  };

  const handleChangeNestingConfigFromContextMenu = (next: NestingSheetConfig) => {
    const changedGlobalRot =
      next.rotationMode !== nestingConfig.rotationMode ||
      next.smartRotate !== nestingConfig.smartRotate;
    setNestingConfig(
      changedGlobalRot ? { ...next, sheetOrientationOverrides: undefined } : next,
    );
  };

  const openSmartContextMenu = (
    x: number,
    y: number,
    target: ContextTargetKind,
    itemId?: string,
    edge?: RectEdgeKey,
    segIndex?: number,
  ) => {
    if (itemId) setContextItemId(itemId);
    setSmartMenu({ x, y, target, edge, segIndex });
  };

  const openEdgeHoleEditor = (targetItemId: string | null, initialEdge?: RectEdgeKey) => {
    if (!targetItemId) return;
    setSmartMenu(null);
    setEdgeHoleEditorState({ open: true, targetItemId, initialEdge });
  };

  const handle3DMeshContextMenu = (_x: number, _y: number, target: ContextTargetKind) => {
    last3DMeshHitRef.current = { ts: Date.now(), target };
  };

  const handleSwitchWorkspaceTab = (tab: ViewportTab) => {
    setSmartMenu(null);
    if (tab === 'nesting' && viewportTab !== 'nesting') {
      if (items.length > 0) {
        setNestingScope('batch');
        setSelectedNestingIds(items.map((it) => it.id));
      } else {
        setNestingScope('single');
      }
    }
    setViewportTab(tab);
  };

  // Mở bước tương ứng trong RightParamDrawer khi bấm từ Bản Vẽ / Menu chuột phải
  const handleOpenDrawerSection = (pop: RibbonPopoverId) => {
    if (!pop) return;
    setDrawerCollapsed(false);
    setWizardState((prev) => {
      const fType = resolveFlangeTypeFromWizard(prev);
      let step: WizardStepId = 'product';
      if (pop === 'holes' || pop === 'customHole' || pop === 'specialHoles') {
        step = prev.holesChoice === 'punch' ? 'holeType' : 'holes';
      } else if (pop === 'outerBar') {
        step = 'outerBar';
      } else if (pop === 'fab') {
        step = fType === 'vanh-v-tron' ? 'segments' : 'fabrication';
      } else if (pop === 'spec') {
        if (fType === 'bich-u-vuong') step = 'uSpec';
        else if (fType === 'bich-v-tuy-chon') step = 'wings';
        else if (fType === 'thanh-v-u') step = 'barSpec';
        else if (fType === 'tai-treo-tuy-chon') step = 'tailRivets';
        else step = 'dimensions';
      }
      return { ...prev, expandedStep: step };
    });
  };

  const contextEntry = useMemo<ComputedEntry | null>(() => {
    if (contextItemId) {
      if (wizardEntry && wizardEntry.id === contextItemId) return wizardEntry;
      const found = computedEntries.find((e) => e.id === contextItemId);
      if (found) return found;
    }
    return primaryActiveEntry;
  }, [contextItemId, wizardEntry, computedEntries, primaryActiveEntry]);

  // Tách 1 cạnh của Bích V / Bích U thành 1 (hoặc k đoạn) Thanh V / Thanh U rời thêm thẳng vào Vẽ Hàng Loạt
  const handleExtractBarFromEdge = (edge: RectEdgeKey, segIndex?: number) => {
    const sourceEntry = contextEntry;
    if (!sourceEntry || !isRectFlangeId(sourceEntry.item.flangeType)) return;
    const extracted = extractStandaloneBarsFromRectEdge({
      flangeType: sourceEntry.item.flangeType,
      params: sourceEntry.item.params as BichVParams | BichUParams,
      meta: sourceEntry.meta,
      edge,
      segIndex,
      settings: globalSettings,
    });
    if (extracted.length === 0) return;

    const sourceIndex = items.findIndex((it) => it.id === sourceEntry.id);
    const createdItems: BatchFlangeItem[] = [];

    if (sourceIndex >= 0) {
      const sourceItem = items[sourceIndex];
      const srcLsx = (sourceItem.meta.lsx ?? '').trim();
      const sameLsxItemNos = items
        .filter((it) => (it.meta.lsx ?? '').trim() === srcLsx)
        .map((it) => it.meta.itemNo);
      const allItemNos = items.map((it) => it.meta.itemNo);
      const allLsx = items.map((it) => (it.meta.lsx ?? '').trim());
      const insertAt = findBranchInsertIndex(
        allItemNos,
        sourceIndex,
        String(sourceIndex + 1),
        allLsx,
      );

      for (const bar of extracted) {
        const nextNo = computeNextBranchItemNo(
          sourceItem.meta.itemNo,
          sameLsxItemNos,
          String(sourceIndex + 1),
        );
        sameLsxItemNos.push(nextNo);
        createdItems.push({
          id: makeUid(),
          flangeType: 'thanh-v-u',
          meta: {
            ...bar.meta,
            lsx: srcLsx || undefined,
            itemNo: nextNo,
          },
          params: bar.params,
        });
      }

      setItems((prev) => {
        const next = [...prev];
        next.splice(Math.min(insertAt, next.length), 0, ...createdItems);
        return next;
      });
    } else {
      const startNo = getNextAutoItemNo();
      const srcLsx = (sourceEntry.lsx || wizardLsx || '').trim();
      extracted.forEach((bar, idx) => {
        createdItems.push({
          id: makeUid(),
          flangeType: 'thanh-v-u',
          meta: {
            ...bar.meta,
            lsx: srcLsx || undefined,
            itemNo: String(startNo + idx),
          },
          params: bar.params,
        });
      });
      setItems((prev) => [...prev, ...createdItems]);
    }

    const firstCreated = createdItems[0];
    const barNoun = sourceEntry.item.flangeType === 'bich-u-vuong' ? 'Thanh U' : 'Thanh V';
    const itemNosText = createdItems.map((c) => c.meta.itemNo).filter(Boolean).join(', ');
    const toastMessage =
      createdItems.length === 1
        ? `Đã thêm ${barNoun} rời (Mục ${itemNosText}) vào Vẽ Hàng Loạt.`
        : `Đã thêm ${createdItems.length} đoạn ${barNoun} rời (Mục ${itemNosText}) vào Vẽ Hàng Loạt.`;

    notify(toastMessage, {
      label: 'Mở sửa thanh',
      onClick: () => {
        const nextWizard = createWizardStateFromItem(
          firstCreated,
          (firstCreated.meta.lsx ?? wizardLsx).trim(),
          globalSettings,
        );
        setWizardState(nextWizard);
        setContextItemId(firstCreated.id);
        setDrawerCollapsed(false);
        if (viewportTab === 'table' || viewportTab === 'nesting') {
          setViewportTab('cad');
        }
      },
    });
  };

  const showDrawingWorkspace =
    viewportTab === 'cad' || viewportTab === 'cnc2d' || viewportTab === '3d';

  const anyModalOrPopupOpen =
    settingsModal.open ||
    pdfModalState.open ||
    dxfPreviewState.open ||
    edgeHoleEditorState.open ||
    historyModalOpen ||
    templatesModalOpen ||
    saveTemplateSourceItem !== null ||
    saveHistoryDialog !== null ||
    smartMenu !== null;

  // Duyệt từng mục bằng phím ↑/↓ hoặc ←/→ trong Bản Vẽ | Phôi 2D | 3D
  // Dùng capture phase + stopPropagation để không xung đột với thao tác phím mũi tên của camera 3D
  useEffect(() => {
    if (!showDrawingWorkspace || items.length === 0 || anyModalOrPopupOpen) return;

    const isEditableElement = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false;
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (node.isContentEditable) return true;
      if (node.closest('[role="dialog"]')) return true;
      return false;
    };

    const onArrowKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowDown' &&
        e.key !== 'ArrowLeft' &&
        e.key !== 'ArrowRight'
      ) {
        return;
      }
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const curIdx = wizardState.editingItemId
        ? items.findIndex((it) => it.id === wizardState.editingItemId)
        : -1;
      const goPrev = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      let nextIdx: number;
      if (curIdx < 0) {
        nextIdx = goPrev ? items.length - 1 : 0;
      } else {
        nextIdx = goPrev
          ? Math.max(0, curIdx - 1)
          : Math.min(items.length - 1, curIdx + 1);
      }
      const nextItem = items[nextIdx];
      if (!nextItem || nextItem.id === wizardState.editingItemId) return;

      setWizardState(createWizardStateFromItem(nextItem, wizardState.lsx, globalSettings));
      setSmartMenu(null);
      if (multiViewCount > 1) {
        setSelectedMultiTileId(nextItem.id);
      }
    };

    window.addEventListener('keydown', onArrowKeyDown, true);
    return () => window.removeEventListener('keydown', onArrowKeyDown, true);
  }, [
    showDrawingWorkspace,
    items,
    anyModalOrPopupOpen,
    wizardState.editingItemId,
    wizardState.lsx,
    globalSettings,
    multiViewCount,
  ]);

  const canSaveContextTemplate = Boolean(
    contextEntry &&
      (wizardItem && contextEntry.id === wizardItem.id
        ? wizardReadyToSave
        : items.some((it) => it.id === contextEntry.id)),
  );

  const handleSaveTemplateFromContextMenu = () => {
    if (!contextEntry) return;
    if (wizardItem && contextEntry.id === wizardItem.id) {
      handleOpenSaveTemplateFromWizard();
    } else {
      handleOpenSaveTemplateFromRow(contextEntry.item);
    }
  };

  const multiViewControlSlot = (
    <div className="flex items-center gap-0.5 rounded-lg border border-slate-700/90 bg-slate-900/95 p-0.5 text-[10.5px] shadow-md backdrop-blur">
      {(
        [
          { cnt: 1, lbl: 'Xem 1 Mục', active: multiViewCount === 1 },
          { cnt: 4, lbl: 'Xem Nhiều Mục', active: multiViewCount > 1 },
        ] as Array<{ cnt: MultiViewCount; lbl: string; active: boolean }>
      ).map(({ cnt, lbl, active }) => (
        <button
          key={cnt}
          type="button"
          onClick={() => {
            setMultiViewCount(cnt);
            setSelectedMultiTileId(null);
          }}
          className={`rounded px-2 py-0.5 font-medium transition-colors ${
            active
              ? 'bg-sky-600 text-white shadow-xs'
              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
        >
          {lbl}
        </button>
      ))}
    </div>
  );

  const renderActiveScene3D = (
    entryItem: BatchFlangeItem,
    entryComputed: ComputedFlangeResult,
  ) => {
    const SceneComp = getFlangeModule(entryItem.flangeType).Scene3D;
    return (
      <SceneComp
        params={entryItem.params}
        computed={entryComputed}
        showDuct={showDuct3D}
        explode={explode3D}
        onQuickInteract={(_x, _y, target) =>
          handleOpenDrawerSection(target === 'hole' ? 'holes' : 'spec')
        }
        onMeshContextMenu={handle3DMeshContextMenu}
      />
    );
  };

  const renderEntryViewport = (
    entry: ComputedEntry,
    compact: boolean,
    interactionEnabled = true,
  ) => {
    if (viewportTab === 'cad') {
      return (
        <Cad2DViewport
          lsx={entry.lsx}
          activeItem={entry.item}
          computed={entry.result}
          roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
          fitSignal={fitSignal}
          compactTile={compact}
          interactionEnabled={interactionEnabled}
          multiViewSlot={compact ? undefined : multiViewControlSlot}
          onUpdateParams={(next) => handleUpdateParamsForItem(entry.id, next)}
          onContextMenuTarget={(cx, cy, t, edge) => openSmartContextMenu(cx, cy, t, entry.id, edge)}
          onOpenPopover={handleOpenDrawerSection}
        />
      );
    }
    if (viewportTab === 'cnc2d') {
      return (
        <Cnc2DViewport
          computed={entry.result}
          includeDim={dxfOptions.includeDim}
          onToggleDim={(v) => setDxfOptions((prev) => ({ ...prev, includeDim: v }))}
          roundDim={pdfOptions.roundSymmetricInteger}
          onToggleRoundDim={handleToggleRoundDim}
          markEnabled={
            !isAccessoryId(entry.item.flangeType) &&
            !isStandaloneBarId(entry.item.flangeType) &&
            (Boolean((entry.item.params as BichVParams | VanhVTronParams).mark?.enabled) ||
              entry.result.cncParts.some((pt) => (pt.marks?.length ?? 0) > 0))
          }
          fitSignal={fitSignal}
          compactTile={compact}
          interactionEnabled={interactionEnabled}
          multiViewSlot={compact ? undefined : multiViewControlSlot}
          onContextMenuTarget={(cx, cy, t, edge, segIndex) =>
            openSmartContextMenu(cx, cy, t, entry.id, edge, segIndex)
          }
          onOpenPopover={handleOpenDrawerSection}
        />
      );
    }
    const isAcc = isAccessoryId(entry.item.flangeType);
    const splitAutoHidden =
      isRectFlangeId(entry.item.flangeType) &&
      ((entry.item.params as BichVParams).moduleSplit?.count ?? 1) >= 2;
    const content3d = (
      <ErrorBoundary
        compact
        title="Lỗi hiển thị mô phỏng 3D"
        description="Vùng 3D gặp lỗi tạm thời. Dữ liệu Vẽ Hàng Loạt vẫn an toàn — bấm để thử lại hoặc chuyển sang Bản Vẽ / Phôi 2D."
        resetKey={`${entry.id}-${entry.item.flangeType}`}
      >
        <Viewport3DFrame
          showDuct={showDuct3D}
          onToggleDuct={setShowDuct3D}
          explode={explode3D}
          onChangeExplode={setExplode3D}
          ductLipMm={entry.result.summary.ductLipMm}
          showLipBadge={isRectFlangeId(entry.item.flangeType)}
          isAccessory={isAcc}
          ductAutoHiddenBySplit={splitAutoHidden}
          subtitle={entry.result.summary.primaryDims}
          compactTile={compact}
          interactionEnabled={interactionEnabled}
          multiViewSlot={compact ? undefined : multiViewControlSlot}
          lastMeshHitRef={last3DMeshHitRef}
          onContextMenuTarget={(cx, cy, t) => openSmartContextMenu(cx, cy, t, entry.id)}
          resetCameraSignal={fitSignal}
        >
          {renderActiveScene3D(entry.item, entry.result)}
        </Viewport3DFrame>
      </ErrorBoundary>
    );
    return compact ? <LazyMount3DTile>{content3d}</LazyMount3DTile> : content3d;
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0B0E14] text-slate-100">
      {/* === HEADER 44PX KIỂU TAB GẠCH CHÂN CAD GỌN SẮC NÉT === */}
      <header className="z-30 flex h-11 shrink-0 items-stretch justify-between gap-2 overflow-x-auto border-b border-slate-800 bg-[#0E131B] px-3 text-xs">
        {/* TRÁI: Thương hiệu (giữ nguyên tên đầy đủ) */}
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-7 shrink-0 items-center justify-center rounded border border-slate-700/80 bg-white/95 px-1.5 py-0.5 shadow-xs">
            <img
              src={eusLogo}
              alt="EUS"
              className="h-4 w-auto object-contain"
            />
          </div>
          <span className="whitespace-nowrap text-[12.5px] font-semibold tracking-tight text-slate-100">
            Auto Bích V by VietEUSHP
          </span>
        </div>

        {/* GIỮA: Tab gạch chân CAD — Thiết kế (Bản Vẽ · Phôi 2D · 3D) | Sản xuất (Vẽ Hàng Loạt · Trải tấm) */}
        <nav className="flex shrink-0 items-stretch gap-0.5" aria-label="Chuyển không gian làm việc">
          {(
            [
              { id: 'cad', label: 'Bản Vẽ', icon: <PencilRuler className="h-3.5 w-3.5" aria-hidden="true" /> },
              { id: 'cnc2d', label: 'Phôi 2D', icon: <Compass className="h-3.5 w-3.5" aria-hidden="true" /> },
              { id: '3d', label: '3D', icon: <Box className="h-3.5 w-3.5" aria-hidden="true" /> },
            ] as Array<{ id: ViewportTab; label: string; icon: React.ReactNode }>
          ).map((tab) => {
            const active = viewportTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSwitchWorkspaceTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[12px] transition-colors ${
                  active
                    ? 'border-sky-400 bg-sky-500/10 font-semibold text-white'
                    : 'border-transparent font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}

          <div className="mx-1.5 my-2.5 w-px shrink-0 bg-slate-800" />

          <button
            type="button"
            aria-current={viewportTab === 'table' ? 'page' : undefined}
            onClick={() => handleSwitchWorkspaceTab('table')}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[12px] transition-colors ${
              viewportTab === 'table'
                ? 'border-sky-400 bg-sky-500/10 font-semibold text-white'
                : 'border-transparent font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Vẽ Hàng Loạt</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums ${
                viewportTab === 'table'
                  ? 'bg-sky-500/25 text-sky-200'
                  : 'bg-slate-800 text-sky-300'
              }`}
            >
              {items.length}
            </span>
          </button>

          <button
            type="button"
            aria-current={viewportTab === 'nesting' ? 'page' : undefined}
            onClick={() => handleSwitchWorkspaceTab('nesting')}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[12px] transition-colors ${
              viewportTab === 'nesting'
                ? 'border-sky-400 bg-sky-500/10 font-semibold text-white'
                : 'border-transparent font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
            }`}
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Trải tấm</span>
          </button>
        </nav>

        {/* PHẢI: Kho lưu trữ (Lịch sử vẽ · Mẫu hay dùng · Cài đặt) | Đầu ra (Lưu lịch sử · PDF · DXF) */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistoryModalOpen(true)}
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
              historyModalOpen
                ? 'bg-slate-800 text-white'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
            title={
              historyStorageStatus?.activeBackend === 'pc-folder' && historyStorageStatus.folderName
                ? `Lịch sử vẽ — Thư mục lưu trên máy tính: ${historyStorageStatus.folderName}`
                : 'Mở danh sách Lịch sử vẽ đã lưu'
            }
          >
            <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Lịch sử vẽ</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenTemplatesModal(false)}
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
              templatesModalOpen
                ? 'bg-slate-800 text-white'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
            title={
              historyStorageStatus?.activeBackend === 'pc-folder' && historyStorageStatus.folderName
                ? `Mẫu hay dùng — Thư mục lưu trên máy tính: ${historyStorageStatus.folderName}\\${TEMPLATE_SUBDIR_NAME}`
                : 'Mở danh sách Mẫu hay dùng để vẽ 1 mục hoặc vẽ hàng loạt nhanh'
            }
          >
            <Bookmark className="h-3.5 w-3.5 text-amber-300/90" aria-hidden="true" />
            <span>Mẫu hay dùng</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsModal({ open: true, initialTab: 'geometry' })}
            className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            title="Cài đặt hệ thống (Bù trừ lắp ghép, Lỗ đột, Trải tấm, PDF, Lịch sử vẽ)"
            aria-label="Cài đặt hệ thống"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="mx-0.5 h-5 w-px shrink-0 bg-slate-800" />

          <button
            type="button"
            disabled={pdfModalEntries.length === 0 || savingHistory}
            onClick={handleManualSaveHistory}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11.5px] font-medium text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            title="Lưu lịch sử vẽ hiện tại thành File Vẽ"
          >
            <Save className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
            <span>{savingHistory ? 'Đang lưu...' : 'Lưu lịch sử'}</span>
          </button>

          {showDrawingWorkspace && (
            <>
              <button
                type="button"
                onClick={handleHeaderPdfClick}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-sky-600 px-2.5 py-1 text-[11.5px] font-semibold text-white transition-colors hover:bg-sky-500"
                title="Mở cửa sổ xem trước và xuất PDF A4 Đen-Trắng"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>PDF</span>
              </button>

              <button
                type="button"
                onClick={handleHeaderDxfClick}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-yellow-500/55 bg-yellow-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-yellow-200 transition-colors hover:bg-yellow-500/25"
                title="Mở cửa sổ xem trước và tải file DXF AC1021 chuẩn Bodor"
              >
                <Download className="h-3.5 w-3.5 text-yellow-300" aria-hidden="true" />
                <span>DXF</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* === KHÔNG GIAN LÀM VIỆC CHÍNH === */}
      <main
        ref={viewportStageRef}
        className="relative flex min-h-0 flex-1 overflow-hidden"
      >
        {/* CỘT THÔNG SỐ BÊN TRÁI (~340px) + VÙNG BẢN VẼ / PHÔI 2D / 3D BÊN PHẢI */}
        {showDrawingWorkspace && (
          <>
            <RightParamDrawer
              state={wizardState}
              globalSettings={globalSettings}
              computed={wizardComputed}
              collapsed={drawerCollapsed}
              onToggleCollapse={() => setDrawerCollapsed((v) => !v)}
              onChangeState={setWizardState}
              onResetCurrent={handleResetCurrentWizard}
              onRandomize={handleRandomizeWizard}
              onSaveOrUpdate={handleSaveOrUpdateWizard}
              onSaveAsTemplate={handleOpenSaveTemplateFromWizard}
              focusDimensionSignal={focusDimensionSignal}
              onCancelEdit={handleCancelWizardEdit}
              onOpenSettingsGeometry={() =>
                setSettingsModal({ open: true, initialTab: 'geometry' })
              }
              onOpenEdgeHoleEditor={() => openEdgeHoleEditor(wizardItem?.id ?? null)}
            />

            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#0D1117]">
                {multiViewCount === 1 ? (
                  wizardEntry ? (
                    renderEntryViewport(wizardEntry, false)
                  ) : (
                    <div
                      className="relative flex h-full w-full flex-col items-center justify-center bg-[#0D1117] p-4 text-center"
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, rgba(148, 163, 184, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.06) 1px, transparent 1px)',
                        backgroundSize: '24px 24px',
                      }}
                    >
                      <div className="absolute right-3 top-3 z-20">{multiViewControlSlot}</div>
                      <div className="flex flex-col items-center gap-2.5">
                        <p className="text-xs font-normal text-slate-500">
                          Chọn thông số ở cột bên trái để bắt đầu vẽ.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleRandomizeWizard}
                            className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/10 px-3 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                          >
                            <Dices className="h-3.5 w-3.5 text-amber-300" />
                            <span>Ngẫu nhiên</span>
                          </button>
                          {drawerCollapsed && (
                            <button
                              type="button"
                              onClick={() => setDrawerCollapsed(false)}
                              className="inline-flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-600/80 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                            >
                              Mở thông số
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                ) : stageEntries.length === 0 ? (
                  <div
                    className="relative flex h-full w-full flex-col items-center justify-center bg-[#0D1117] p-4 text-center"
                    style={{
                      backgroundImage:
                        'linear-gradient(to right, rgba(148, 163, 184, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.06) 1px, transparent 1px)',
                      backgroundSize: '24px 24px',
                    }}
                  >
                    <div className="absolute right-3 top-3 z-20">{multiViewControlSlot}</div>
                    <div className="flex flex-col items-center gap-2.5">
                      <p className="text-xs font-normal text-slate-500">
                        Chưa có mục nào để hiển thị đồng thời.
                      </p>
                      <button
                        type="button"
                        onClick={handleRandomizeWizard}
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/10 px-3 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                      >
                        <Dices className="h-3.5 w-3.5 text-amber-300" />
                        <span>Ngẫu nhiên</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className="flex h-full flex-col overflow-hidden bg-[#0D1117]"
                    onClick={() => setSelectedMultiTileId(null)}
                  >
                    <div
                      className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#111720] px-3 py-1.5 text-[11px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="font-medium text-slate-300">
                        Đang hiển thị <span className="font-semibold text-sky-300">{stageEntries.length}</span> mục
                        {' · '}
                        <span className="text-slate-400">
                          {selectedMultiTileId
                            ? 'Bấm ra ngoài hoặc nhấn Esc để cuộn trang'
                            : 'Bấm vào 1 ô để Zoom / kéo thả'}
                        </span>
                      </span>
                      {multiViewControlSlot}
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                      {(() => {
                        const count = stageEntries.length;
                        const gridCls =
                          count <= 1
                            ? 'grid h-full grid-cols-1 gap-2'
                            : count === 2
                              ? 'grid h-full grid-cols-1 gap-2 md:grid-cols-2'
                              : count <= 4
                                ? 'grid h-full grid-cols-1 gap-2 md:grid-cols-2 md:grid-rows-2'
                                : 'grid grid-cols-1 gap-2 md:grid-cols-2';
                        const tileHeightCls =
                          count <= 1
                            ? 'h-full min-h-[420px]'
                            : count === 2
                              ? 'h-full min-h-[380px]'
                              : count <= 4
                                ? 'h-full min-h-[280px]'
                                : 'h-[350px]';
                        return (
                          <div className={gridCls}>
                            {stageEntries.map((entry) => {
                              const isSelectedTile = selectedMultiTileId === entry.id;
                              const isEditingThis =
                                wizardState.editingItemId === entry.id ||
                                entry.id === '__wizard__';
                              const titleLbl = `${entry.lsx ? `LSX ${entry.lsx} · ` : ''}${
                                entry.meta.itemNo.trim()
                                  ? `Số mục ${entry.meta.itemNo.trim()}`
                                  : getProductDisplayLabel(entry.item.flangeType, entry.item.params)
                              } · SL ${entry.meta.quantity}`;
                              return (
                                <div
                                  key={entry.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedMultiTileId(entry.id);
                                  }}
                                  onPointerDown={() => {
                                    if (entry.id !== '__wizard__' && items.some((x) => x.id === entry.id)) {
                                      setContextItemId(entry.id);
                                    }
                                  }}
                                  onDoubleClick={() => {
                                    if (entry.id !== '__wizard__' && items.some((x) => x.id === entry.id)) {
                                      handleSelectEditItem(entry.id);
                                    }
                                  }}
                                  className={`relative overflow-hidden rounded-lg border transition-colors ${tileHeightCls} ${
                                    isSelectedTile
                                      ? 'border-sky-400 ring-2 ring-sky-400/75 shadow-lg shadow-sky-950/60'
                                      : isEditingThis
                                        ? 'border-sky-500/60 ring-1 ring-sky-500/30'
                                        : 'border-slate-800 hover:border-slate-600'
                                  }`}
                                >
                                  <div className="pointer-events-none absolute left-2 top-1.5 z-20 rounded bg-slate-950/90 px-2 py-0.5 text-[10px] font-medium text-sky-300 shadow">
                                    {titleLbl}
                                  </div>
                                  {isSelectedTile && (
                                    <div className="pointer-events-none absolute right-2 top-1.5 z-20 rounded border border-sky-400/70 bg-sky-950/90 px-2 py-0.5 text-[10px] font-medium text-sky-200 shadow">
                                      Đang chọn · Cuộn để Zoom
                                    </div>
                                  )}
                                  {renderEntryViewport(entry, true, isSelectedTile)}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* CỘT DANH SÁCH VẼ HÀNG LOẠT BÊN PHẢI (~272px, có nút thu gọn/mở rộng) */}
            <BatchDock
              lsx={wizardLsx}
              items={items}
              editingItemId={wizardState.editingItemId}
              collapsed={batchDockCollapsed}
              onToggleCollapse={() => setBatchDockCollapsed((v) => !v)}
              onSelectEditItem={(id) =>
                selectItemForWorkspace(id, { expandDrawer: false, switchToCadIfAway: true })
              }
              onNewBlank={() => {
                setWizardState(createBlankWizardState(globalSettings));
                setDrawerCollapsed(false);
              }}
              onRemoveItem={handleRemoveItem}
              onImportExcel={(imported, errs) =>
                handleImportExcelResult(imported, 'append', errs)
              }
              onOpenBatchTab={() => handleSwitchWorkspaceTab('table')}
            />
          </>
        )}

        {/* CHẾ ĐỘ VẼ HÀNG LOẠT (BẢNG TỐI ƯU TOÀN MÀN HÌNH) */}
        {viewportTab === 'table' && (
          <div className="flex-1 min-w-0 overflow-hidden">
            <BatchTableViewport
              lsx={wizardLsx}
              items={items}
              editingItemId={wizardState.editingItemId}
              globalSettings={globalSettings}
              onEditItem={handleSelectEditItem}
              onUpdateItem={handleUpdateSavedItem}
              onBulkApplyPatch={handleBulkApplyPatch}
              onAddPreset={handleAddPresetRow}
              onAddBranch={handleAddBranchItem}
              onDuplicate={handleDuplicateItem}
              onRemove={handleRemoveItem}
              onRemoveMany={handleRemoveManyItems}
              onImportExcel={handleImportExcelResult}
              onOpenDxfBatch={() => openDxfPreview('batch', 0)}
              onOpenPdfBatch={() => openPdfPreview('punch', 0)}
              onOpenTemplates={() => handleOpenTemplatesModal(true)}
              onSaveItemAsTemplate={handleOpenSaveTemplateFromRow}
              onOpenEdgeHoleEditor={(id) => openEdgeHoleEditor(id)}
            />
          </div>
        )}

        {/* CHẾ ĐỘ TRẢI TẤM NESTING (TOÀN MÀN HÌNH) */}
        {viewportTab === 'nesting' && (
          <div className="flex-1 min-w-0 overflow-hidden">
            <NestingViewport
              lsx={nestingLsxLabel}
              config={nestingConfig}
              sheetPresets={globalSettings.output.sheetPresets}
              onChangeConfig={setNestingConfig}
              nesting={nestingResult}
              scope={nestingScope}
              onChangeScope={handleChangeNestingScope}
              batchItems={items}
              defaultLsx={wizardLsx}
              selectedBatchIds={selectedNestingIds}
              onChangeSelectedBatchIds={setSelectedNestingIds}
              fitSignal={fitSignal}
              onContextMenuTarget={(cx, cy, t) => openSmartContextMenu(cx, cy, t)}
              onAutoSplitOversize={handleAutoSplitOversize}
              onDownloadSheetCnc={(sheet: NestedSheet) =>
                openDxfPreview('nesting-sheet', Math.max(0, sheet.sheetIndex - 1))
              }
              onDownloadAllZip={() => openDxfPreview('nesting-zip', 0)}
              onExportNestingPdf={() => openPdfPreview('nesting', 0)}
            />
          </div>
        )}

        {/* MENU CHUỘT PHẢI THÔNG MINH */}
        {contextEntry && (showDrawingWorkspace || viewportTab === 'nesting') && (
          <SmartContextMenu
            menu={smartMenu}
            containerRef={viewportStageRef}
            activeItem={contextEntry.item}
            viewportTab={viewportTab}
            globalSettings={globalSettings}
            multiViewCount={multiViewCount}
            onChangeMultiView={setMultiViewCount}
            nestingConfig={nestingConfig}
            onChangeNestingConfig={handleChangeNestingConfigFromContextMenu}
            onPreviewNestingSheetDxf={() => openDxfPreview('nesting-sheet', 0)}
            onPreviewNestingZip={() => openDxfPreview('nesting-zip', 0)}
            onPreviewNestingPdf={() => openPdfPreview('nesting', 0)}
            onUpdateParams={(next) => handleUpdateParamsForItem(contextEntry.id, next)}
            onSwitchType={(t) => handleSwitchTypeForItem(contextEntry.id, t)}
            onFit={() => setFitSignal((s) => s + 1)}
            onSwitchViewport={(tab) => handleSwitchWorkspaceTab(tab)}
            onOpenPopover={handleOpenDrawerSection}
            onOpenEdgeHoleEditor={(edge) => openEdgeHoleEditor(contextEntry.id, edge)}
            onExtractBarFromEdge={handleExtractBarFromEdge}
            onOpenPdfPreview={() => openPdfPreview('punch', 0)}
            onExportSingleDxf={() => openDxfPreview('single', 0)}
            canSaveTemplate={canSaveContextTemplate}
            onSaveAsTemplate={handleSaveTemplateFromContextMenu}
            onOpenSettings={() =>
              setSettingsModal({ open: true, initialTab: 'geometry' })
            }
            onClose={() => setSmartMenu(null)}
          />
        )}
      </main>

      {/* === MODAL SỬA LỖ TỪNG CẠNH / TỰ DO === */}
      {(() => {
        const targetItem =
          edgeHoleEditorState.targetItemId && wizardItem?.id === edgeHoleEditorState.targetItemId
            ? wizardItem
            : items.find((it) => it.id === edgeHoleEditorState.targetItemId) ?? null;
        if (
          !targetItem ||
          (!isRectFlangeId(targetItem.flangeType) && !isStandaloneBarId(targetItem.flangeType))
        ) {
          return null;
        }
        const editorFlangeType = targetItem.flangeType as RectFlangeId | StandaloneBarId;
        const editorParams = targetItem.params as BichVParams | BichUParams | ThanhVUParams;
        const isBarTarget = isStandaloneBarId(targetItem.flangeType);
        return (
          <ErrorBoundary
            compact
            title="Lỗi cửa sổ Sửa lỗ từng cạnh / Tự do"
            description="Đã phát sinh lỗi khi mở trình sửa lỗ. Dữ liệu bản vẽ vẫn được giữ nguyên."
            resetKey={`edge-holes-${edgeHoleEditorState.open}-${targetItem.id}-${edgeHoleEditorState.initialEdge ?? ''}`}
            onDismiss={() => setEdgeHoleEditorState((prev) => ({ ...prev, open: false }))}
          >
            <EdgeHoleEditorModal
              open={edgeHoleEditorState.open}
              flangeType={editorFlangeType}
              params={editorParams}
              globalSettings={globalSettings}
              initialEdge={edgeHoleEditorState.initialEdge}
              onApply={(nextHoles) => {
                handleUpdateParamsForItem(targetItem.id, {
                  ...editorParams,
                  holes: nextHoles,
                });
                setEdgeHoleEditorState((prev) => ({ ...prev, open: false }));
                notify(
                  isBarTarget
                    ? 'Đã áp dụng cấu hình lỗ tự do cho thanh.'
                    : 'Đã áp dụng cấu hình lỗ từng cạnh.',
                );
              }}
              onClose={() => setEdgeHoleEditorState((prev) => ({ ...prev, open: false }))}
            />
          </ErrorBoundary>
        );
      })()}

      {/* === MODAL XEM TRƯỚC PDF A4 NGANG ĐEN-TRẮNG === */}
      <ErrorBoundary
        compact
        title="Lỗi cửa sổ Xem trước PDF"
        description="Đã phát sinh lỗi khi dựng bản xem trước PDF. Dữ liệu Vẽ Hàng Loạt vẫn được giữ nguyên."
        resetKey={`pdf-${pdfModalState.open}-${pdfModalState.mode}`}
        onDismiss={() => setPdfModalState((prev) => ({ ...prev, open: false }))}
      >
        <PdfPreviewModal
          open={pdfModalState.open}
          mode={pdfModalState.mode}
          lsx={pdfModalState.mode === 'nesting' ? nestingLsxLabel : batchLsxLabel}
          activeItemId={primaryActiveEntry?.id ?? ''}
          entries={pdfModalEntries}
          canDownloadBatch={items.length > 0}
          pdfOptions={pdfOptions}
          onChangePdfOptions={handleChangePdfOptions}
          onSelectEntry={(id) => {
            if (items.some((it) => it.id === id)) {
              handleSelectEditItem(id);
            }
          }}
          nesting={nestingResult}
          initialSheetIndex={pdfModalState.initialSheetIndex}
          onDownloadSinglePdf={handlePdfModalDownloadSingle}
          onDownloadBatchPdf={handlePdfModalDownloadBatch}
          onDownloadNestingPdf={handlePdfModalDownloadNesting}
          onSaveHistory={handleManualSaveHistory}
          savingHistory={savingHistory}
          onClose={() => setPdfModalState((prev) => ({ ...prev, open: false }))}
        />
      </ErrorBoundary>

      {/* === MODAL XEM TRƯỚC FILE CẮT (.CNC TRẢI TẤM / .DXF BẢN VẼ) === */}
      <ErrorBoundary
        compact
        title="Lỗi cửa sổ Xem trước file cắt"
        description="Đã phát sinh lỗi khi dựng bản xem trước file cắt. Dữ liệu Vẽ Hàng Loạt vẫn được giữ nguyên."
        resetKey={`dxf-${dxfPreviewState.open}-${dxfPreviewState.mode}`}
        onDismiss={() => setDxfPreviewState((prev) => ({ ...prev, open: false }))}
      >
        <DxfPreviewModal
          open={dxfPreviewState.open}
          mode={dxfPreviewState.mode}
          sheets={dxfPreviewSheets}
          initialSheetIndex={dxfPreviewState.initialSheetIndex}
          dxfColors={globalSettings.output.dxfColors}
          includeDim={dxfOptions.includeDim}
          onToggleDim={(v) => setDxfOptions((prev) => ({ ...prev, includeDim: v }))}
          onDownloadCurrent={executeDownloadDxfAt}
          onDownloadFallbackDxf={
            dxfPreviewState.mode.startsWith('nesting')
              ? executeDownloadNestingFallbackDxfAt
              : undefined
          }
          onDownloadAll={
            dxfPreviewState.mode === 'batch' ||
            dxfPreviewState.mode === 'nesting-zip' ||
            (dxfPreviewState.mode === 'nesting-sheet' && nestingResult.sheets.length > 1)
              ? executeDownloadAllDxf
              : undefined
          }
          onClose={() => setDxfPreviewState((prev) => ({ ...prev, open: false }))}
        />
      </ErrorBoundary>

      {/* === MODAL CÀI ĐẶT HỆ THỐNG === */}
      <GlobalSettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.initialTab}
        settings={globalSettings}
        onSave={handleSaveGlobalSettings}
        onOpenHistoryModal={() => setHistoryModalOpen(true)}
        onHistoryStorageChanged={setHistoryStorageStatus}
        onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
      />

      {/* === MODAL LỊCH SỬ VẼ === */}
      <ErrorBoundary
        compact
        title="Lỗi cửa sổ Lịch sử vẽ"
        description="Đã phát sinh lỗi khi mở cửa sổ Lịch sử vẽ. Dữ liệu bản vẽ hiện tại vẫn an toàn."
        resetKey={`history-${historyModalOpen}`}
        onDismiss={() => setHistoryModalOpen(false)}
      >
        <HistoryModal
          open={historyModalOpen}
          currentBatchCount={items.length}
          onRestoreRecord={handleRestoreHistoryRecord}
          onOpenFolderSettings={() => {
            setHistoryModalOpen(false);
            setSettingsModal({ open: true, initialTab: 'historySheet' });
          }}
          onStorageStatusChanged={setHistoryStorageStatus}
          onClose={() => setHistoryModalOpen(false)}
        />
      </ErrorBoundary>

      {/* === POPUP LƯU LỊCH SỬ (NHẬP LSX / TRÙNG FILE / BÁO VỊ TRÍ ĐÃ LƯU) === */}
      <SaveHistoryDialog
        state={saveHistoryDialog}
        onConfirmMissingLsx={handleConfirmMissingLsx}
        onSkipSave={handleSkipHistorySave}
        onConfirmOverwrite={handleConfirmHistoryOverwrite}
        onConfirmRename={handleConfirmHistoryRename}
        onOpenHistory={() => {
          setSaveHistoryDialog(null);
          setHistoryModalOpen(true);
        }}
        onClose={handleCloseSaveHistoryDialog}
      />

      {/* === MODAL MẪU HAY DÙNG (THƯ VIỆN MẪU + BẢNG NHẬP NHANH CÁCH 1) === */}
      <ErrorBoundary
        compact
        title="Lỗi cửa sổ Mẫu hay dùng"
        description="Đã phát sinh lỗi khi mở cửa sổ Mẫu hay dùng. Dữ liệu bản vẽ hiện tại vẫn an toàn."
        resetKey={`templates-${templatesModalOpen}`}
        onDismiss={() => setTemplatesModalOpen(false)}
      >
        <TemplatesModal
          open={templatesModalOpen}
          defaultLsx={wizardLsx || batchLsxLabel}
          nextAutoItemNo={getNextAutoItemNo()}
          initialHintBatchMode={templatesHintBatch}
          onApplySingle={handleApplyTemplateSingle}
          onApplyBatch={handleApplyTemplateBatch}
          onOpenFolderSettings={() => {
            setTemplatesModalOpen(false);
            setSettingsModal({ open: true, initialTab: 'historySheet' });
          }}
          onStorageStatusChanged={setHistoryStorageStatus}
          onClose={() => setTemplatesModalOpen(false)}
        />
      </ErrorBoundary>

      {/* === HỘP THOẠI LƯU LÀM MẪU === */}
      <ErrorBoundary
        compact
        title="Lỗi hộp thoại Lưu làm mẫu"
        description="Đã phát sinh lỗi khi mở hộp thoại Lưu làm mẫu. Dữ liệu bản vẽ hiện tại vẫn an toàn."
        resetKey={`save-template-${Boolean(saveTemplateSourceItem)}`}
        onDismiss={() => setSaveTemplateSourceItem(null)}
      >
        <SaveTemplateDialog
          open={saveTemplateSourceItem !== null}
          sourceItem={saveTemplateSourceItem}
          onSaved={(record, locationLabel) => {
            setSaveTemplateSourceItem(null);
            notify(`Đã lưu mẫu "${record.name}" (${locationLabel}).`);
          }}
          onClose={() => setSaveTemplateSourceItem(null)}
        />
      </ErrorBoundary>

      {/* Toast thông báo */}
      {toastState && (
        <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-lg border border-sky-500/60 bg-slate-900/95 px-4 py-2 text-xs font-semibold text-white shadow-2xl">
          <span>{toastState.msg}</span>
          {toastState.action && (
            <button
              type="button"
              onClick={() => {
                const act = toastState.action;
                setToastState(null);
                act?.onClick();
              }}
              className="shrink-0 rounded border border-sky-400 bg-sky-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-sky-500"
            >
              {toastState.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default App;
