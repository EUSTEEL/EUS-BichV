import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Box,
  Download,
  FileCheck2,
  FileText,
  LayoutGrid,
  Lock,
  Scissors,
  Table2,
} from 'lucide-react';
import { BatchDock } from './batch/BatchDock';
import { BatchTableViewport } from './batch/BatchTableViewport';
import { Cnc2DViewport } from './core/components/Cnc2DViewport';
import { NestingViewport } from './core/components/NestingViewport';
import { NumericDraftInput } from './core/components/NumericDraftInput';
import { Punch2DViewport } from './core/components/Punch2DViewport';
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
import { DEFAULT_OVAL_HOLE, DEFAULT_ROUND_HOLE } from './core/holeDistribution';
import {
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
  resolveNestingTagMap,
} from './core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToBlob } from './core/pdfExporter';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  isRectFlangeId,
} from './core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ContextMenuGroup,
  DuctType,
  DxfExportOptions,
  FlangeOrientation,
  HoleSpec,
  NestedSheet,
  NestingSheetConfig,
  OversizePartAlert,
  PdfExportOptions,
  Phase1FlangeId,
  RectBoltHoleConfig,
  RivetConfig,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
  ViewportTab,
} from './core/types';
import {
  ACCESSORY_CATEGORY_MODULES,
  FLANGE_CATEGORY_MODULES,
  getFlangeModule,
  PHASE2_PLANNED_SLOTS,
} from './flanges/registry';

const MATERIAL_PRESETS = ['Tôn mạ kẽm', 'Inox 304', 'Thép đen'];

interface BatchSavedDefaults {
  thickness: number;
  material: string;
  orientation?: FlangeOrientation;
  ductType?: DuctType;
  wingA?: number;
  wingB?: number;
  holes?: RectBoltHoleConfig;
  rivet?: RivetConfig;
  holeSpec?: HoleSpec;
  holesEnabled?: boolean;
}

function createInitialBatch(): BatchFlangeItem[] {
  const vMod = getFlangeModule('bich-v-vuong');
  const uMod = getFlangeModule('bich-u-vuong');
  const rMod = getFlangeModule('vanh-v-tron');
  const tvMod = getFlangeModule('tai-treo-v');

  return [
    {
      id: 'init-v-33',
      flangeType: 'bich-v-vuong',
      meta: { lsx: '10016', itemNo: '33', quantity: 1, material: 'Tôn mạ kẽm' },
      params: vMod.createDefaultParams(),
    },
    {
      id: 'init-u-34',
      flangeType: 'bich-u-vuong',
      meta: { lsx: '10016', itemNo: '34', quantity: 2, material: 'Tôn mạ kẽm' },
      params: uMod.createDefaultParams(),
    },
    {
      id: 'init-ring-35',
      flangeType: 'vanh-v-tron',
      meta: { lsx: '10016', itemNo: '35', quantity: 2, material: 'Tôn mạ kẽm' },
      params: rMod.createDefaultParams(),
    },
    {
      id: 'init-taiv-36',
      flangeType: 'tai-treo-v',
      meta: { lsx: '10016', itemNo: '36', quantity: 10, material: 'Tôn mạ kẽm' },
      params: tvMod.createDefaultParams(),
    },
  ];
}

function makeUid(): string {
  return `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function applySavedDefaultsToParams(
  type: Phase1FlangeId,
  base: AnyFlangeParams,
  saved: BatchSavedDefaults | null,
): AnyFlangeParams {
  if (!saved) return base;
  if (isRectFlangeId(type)) {
    const p = structuredClone(base) as BichVParams;
    p.thickness = saved.thickness;
    if (saved.orientation) p.orientation = saved.orientation;
    if (saved.ductType && (type === 'bich-v-vuong' || type === 'bich-v-tuy-chon')) {
      p.ductType = saved.ductType;
    }
    if (type === 'bich-v-vuong' && saved.wingA && saved.wingB) {
      if (
        (saved.wingA === 30 && saved.wingB === 30) ||
        (saved.wingA === 40 && saved.wingB === 40) ||
        (saved.wingA === 50 && saved.wingB === 50)
      ) {
        p.wingA = saved.wingA;
        p.wingB = saved.wingB;
      }
    } else if (type === 'bich-v-tuy-chon' && saved.wingA && saved.wingB) {
      p.wingA = saved.wingA;
      p.wingB = saved.wingB;
    }
    if (saved.holes) p.holes = structuredClone(saved.holes);
    if (saved.rivet) p.rivet = structuredClone(saved.rivet);
    return p;
  }
  if (type === 'vanh-v-tron') {
    const p = structuredClone(base) as VanhVTronParams;
    p.thickness = saved.thickness;
    if (saved.holesEnabled !== undefined) p.holesEnabled = saved.holesEnabled;
    if (saved.holeSpec) p.holeSpec = { ...saved.holeSpec };
    return p;
  }
  const p = structuredClone(base) as TaiTreoVParams | TaiTreoUParams;
  p.thickness = saved.thickness;
  return p;
}

export const App: React.FC = () => {
  const [lsx, setLsx] = useState('10016');
  const [items, setItems] = useState<BatchFlangeItem[]>(() => createInitialBatch());
  const [activeId, setActiveId] = useState<string>('init-v-33');
  const [viewportTab, setViewportTab] = useState<ViewportTab>('3d');
  const [batchDefaults, setBatchDefaults] = useState<BatchSavedDefaults | null>(null);

  // Trạng thái điều khiển 3D / DXF / PDF / Trải tấm (Nesting)
  const [showDuct3D, setShowDuct3D] = useState(true);
  const [explode3D, setExplode3D] = useState(0);
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [menu3DPos, setMenu3DPos] = useState<{ x: number; y: number } | null>(null);
  const [dxfOptions, setDxfOptions] = useState<DxfExportOptions>({
    includeDim: true,
    includeMark: true,
  });
  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>({
    roundSymmetricInteger: true,
    itemsPerPage: 1,
  });
  const [nestingConfig, setNestingConfig] = useState<NestingSheetConfig>({
    ...DEFAULT_NESTING_CONFIG,
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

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

  // Tính toán tất cả mục kèm LSX + ngữ cảnh khắc MARK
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
          }),
        };
      }),
    [items, lsx],
  );

  const activeComputed = useMemo(
    () =>
      computedEntries.find((e) => e.id === activeItem.id)?.result ??
      activeModule.compute(activeItem.params, {
        lsx: activeItemLsx,
        itemNo: activeItem.meta.itemNo,
        autoIndex: 1,
      }),
    [computedEntries, activeItem, activeItemLsx, activeModule],
  );

  // Tính toán Trải tấm (Nesting) cho toàn bộ danh sách đa LSX
  // ĐỘC LẬP HOÀN TOÀN: DXF MARK lấy từ `nestingConfig.laserMarkEnabled` (mặc định TẮT),
  // còn số mục in PDF (`pdfLabel`) luôn dùng nhãn phân biệt `tagMap`!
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
        material: it.meta.material?.trim() || 'Tôn mạ kẽm',
        thickness: it.params.thickness,
        quantity: it.meta.quantity,
        totalLengthL,
        computed,
      };
    });
    return computeNestingLayout(nestingInputs, nestingConfig);
  }, [items, lsx, nestingConfig]);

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

  const createDefaultParamsForType = (type: Phase1FlangeId): AnyFlangeParams => {
    const base = getFlangeModule(type).createDefaultParams();
    return applySavedDefaultsToParams(type, base, batchDefaults);
  };

  const handleSaveBatchDefaults = () => {
    const mat = activeItem.meta.material?.trim() || 'Tôn mạ kẽm';
    if (isRectFlangeId(activeItem.flangeType)) {
      const p = activeItem.params as BichVParams;
      setBatchDefaults({
        thickness: p.thickness,
        material: mat,
        orientation: p.orientation,
        ductType: p.ductType,
        wingA: p.wingA,
        wingB: p.wingB,
        holes: structuredClone(p.holes),
        rivet: structuredClone(p.rivet),
        holeSpec: { ...p.holes.bodyHole },
        holesEnabled: p.holes.enabled,
      });
    } else if (activeItem.flangeType === 'vanh-v-tron') {
      const p = activeItem.params as VanhVTronParams;
      setBatchDefaults({
        thickness: p.thickness,
        material: mat,
        holeSpec: { ...p.holeSpec },
        holesEnabled: p.holesEnabled !== false,
      });
    } else {
      const p = activeItem.params as TaiTreoVParams | TaiTreoUParams;
      setBatchDefaults({
        thickness: p.thickness,
        material: mat,
        holeSpec: { ...p.holeSpec },
        holesEnabled: p.holesEnabled !== false,
      });
    }
    notify('Đã lưu cấu hình hiện tại làm mặc định cho các mục thêm mới.');
  };

  const switchActiveFlangeType = (nextType: Phase1FlangeId) => {
    if (nextType === activeItem.flangeType) return;
    setItems((prev) =>
      prev.map((it) =>
        it.id === activeItem.id
          ? { ...it, flangeType: nextType, params: createDefaultParamsForType(nextType) }
          : it,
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
        material: batchDefaults?.material || activeItem.meta.material || 'Tôn mạ kẽm',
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

  // Nút 1-click "Tự chia chiều L theo khổ tôn" khi phát hiện phôi vượt khổ tôn trong tab Trải tấm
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

  // === XUẤT DXF / PDF LẺ, GỘP & NESTING KIỂU B ===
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

  const isActiveAccessory =
    activeItem.flangeType === 'tai-treo-v' || activeItem.flangeType === 'tai-treo-u';
  const ductAutoHiddenBySplit =
    isRectFlangeId(activeItem.flangeType) &&
    ((activeItem.params as BichVParams).moduleSplit?.count ?? 1) >= 2;

  // === MENU CHUỘT PHẢI / ĐÚP CHUỘT 4 NHÓM DÙNG CHUNG CHO 3D + PHÔI 2D CNC + BẢN VẼ PDF ===
  const contextMenuGroups: ContextMenuGroup[] = useMemo(() => {
    const applyHolePreset = (spec: HoleSpec) => {
      if (activeItem.flangeType === 'vanh-v-tron') {
        const p = activeItem.params as VanhVTronParams;
        updateActiveParams({ ...p, holesEnabled: true, holeSpec: { ...p.holeSpec, ...spec } });
      } else if (activeItem.flangeType === 'tai-treo-v' || activeItem.flangeType === 'tai-treo-u') {
        const p = activeItem.params as TaiTreoVParams | TaiTreoUParams;
        updateActiveParams({ ...p, holesEnabled: true, holeSpec: { ...p.holeSpec, ...spec } });
      } else {
        const p = activeItem.params as BichVParams;
        updateActiveParams({
          ...p,
          holes: {
            ...p.holes,
            enabled: true,
            bodyHole: { ...p.holes.bodyHole, ...spec },
            cornerHole: p.holes.independentCornerHoles
              ? p.holes.cornerHole
              : { ...p.holes.bodyHole, ...spec },
          },
        });
      }
    };

    const group4DisplayExport: ContextMenuGroup = {
      id: 'display-export',
      title: '4. Hiển thị & Xuất nhanh',
      items: [
        ...(!isActiveAccessory
          ? [
              {
                id: 'toggle-duct',
                label: showDuct3D ? 'Tắt miệng ống 3D' : 'Bật miệng ống 3D',
                active: showDuct3D && !ductAutoHiddenBySplit,
                onSelect: () => setShowDuct3D((v) => !v),
              },
              {
                id: 'explode-0',
                label: 'Tách mảnh: 0% (Ghép kín)',
                active: explode3D < 0.05,
                onSelect: () => setExplode3D(0),
              },
              {
                id: 'explode-50',
                label: 'Tách mảnh: 50%',
                active: explode3D >= 0.45 && explode3D <= 0.55,
                onSelect: () => setExplode3D(0.5),
              },
              {
                id: 'explode-100',
                label: 'Tách mảnh: 100%',
                active: explode3D > 0.95,
                onSelect: () => setExplode3D(1),
              },
            ]
          : []),
        {
          id: 'reset-cam',
          label: 'Đặt lại góc nhìn 3D',
          onSelect: () => {
            setViewportTab('3d');
            setResetCameraSignal((s) => s + 1);
          },
        },
        {
          id: 'go-3d',
          label: 'Mở Mô phỏng 3D',
          active: viewportTab === '3d',
          onSelect: () => setViewportTab('3d'),
        },
        {
          id: 'go-cnc2d',
          label: 'Mở Phôi 2D CNC',
          active: viewportTab === 'cnc2d',
          onSelect: () => setViewportTab('cnc2d'),
        },
        {
          id: 'go-pdf',
          label: 'Mở Bản vẽ PDF A4',
          active: viewportTab === 'punch2d',
          onSelect: () => setViewportTab('punch2d'),
        },
        {
          id: 'go-nesting',
          label: 'Mở Trải tấm',
          hint: `${nestingResult.sheets.length} tấm`,
          active: viewportTab === 'nesting',
          onSelect: () => setViewportTab('nesting'),
        },
        {
          id: 'go-table',
          label: 'Mở Bảng LSX',
          hint: `${items.length} mục`,
          active: viewportTab === 'table',
          onSelect: () => setViewportTab('table'),
        },
        {
          id: 'quick-dxf',
          label: 'Xuất DXF mục này',
          onSelect: handleExportSingleDxf,
        },
        {
          id: 'quick-pdf',
          label: 'Xuất PDF mục này',
          onSelect: handleExportSinglePdf,
        },
        {
          id: 'quick-dup',
          label: 'Nhân bản mục này',
          onSelect: () => handleDuplicateItem(activeItem.id),
        },
      ],
    };

    if (activeItem.flangeType === 'tai-treo-v' || activeItem.flangeType === 'tai-treo-u') {
      const p = activeItem.params as TaiTreoVParams | TaiTreoUParams;
      const holesOn = p.holesEnabled !== false;
      const isOval = p.holeSpec.shape === 'oval';

      return [
        {
          id: 'holes',
          title: '1. Lỗ đột tai treo',
          items: [
            {
              id: 'toggle-holes',
              label: holesOn ? 'Tắt lỗ đột (Không đột)' : 'Bật lỗ đột',
              active: !holesOn,
              onSelect: () => updateActiveParams({ ...p, holesEnabled: !holesOn }),
            },
            {
              id: 'hole-oval-10x14',
              label: 'Oval D8 (10×14)',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 10 && p.holeSpec.ovalLength === 14,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 }),
            },
            {
              id: 'hole-oval-11x15',
              label: 'Oval D10 (11×15)',
              hint: 'Mặc định',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 11 && p.holeSpec.ovalLength === 15,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 11, ovalLength: 15 }),
            },
            {
              id: 'hole-oval-13x17',
              label: 'Oval D12 (13×17)',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 13 && p.holeSpec.ovalLength === 17,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 13, ovalLength: 17 }),
            },
            {
              id: 'hole-round-12',
              label: 'Tròn Ø12',
              active: holesOn && !isOval && p.holeSpec.diameter === 12,
              onSelect: () => applyHolePreset({ ...DEFAULT_ROUND_HOLE, diameter: 12 }),
            },
          ],
        },
        {
          id: 'acc-dims',
          title: '2. Kích thước tai treo',
          items: [
            {
              id: 'acc-t-2',
              label: 'Dày tôn t = 2 mm',
              active: p.thickness === 2,
              onSelect: () => updateActiveParams({ ...p, thickness: 2 }),
            },
            {
              id: 'acc-t-3',
              label: 'Dày tôn t = 3 mm',
              active: p.thickness === 3,
              onSelect: () => updateActiveParams({ ...p, thickness: 3 }),
            },
            {
              id: 'acc-w-40',
              label: 'Rộng tai W = 40 mm',
              active: p.W === 40,
              onSelect: () => updateActiveParams({ ...p, W: 40 }),
            },
            {
              id: 'acc-w-50',
              label: 'Rộng tai W = 50 mm',
              active: p.W === 50,
              onSelect: () => updateActiveParams({ ...p, W: 50 }),
            },
            {
              id: 'acc-kc-auto',
              label: 'Tâm lỗ = L1/2 (Tự động)',
              active: p.kcDinh === null,
              onSelect: () => updateActiveParams({ ...p, kcDinh: null }),
            },
          ],
        },
        {
          id: 'acc-switch',
          title: '3. Chuyển loại tai treo',
          items: [
            {
              id: 'sw-tai-v',
              label: 'Chuyển sang Tai treo V',
              active: activeItem.flangeType === 'tai-treo-v',
              onSelect: () => switchActiveFlangeType('tai-treo-v'),
            },
            {
              id: 'sw-tai-u',
              label: 'Chuyển sang Tai treo U',
              active: activeItem.flangeType === 'tai-treo-u',
              onSelect: () => switchActiveFlangeType('tai-treo-u'),
            },
          ],
        },
        group4DisplayExport,
      ];
    }

    if (activeItem.flangeType === 'vanh-v-tron') {
      const p = activeItem.params as VanhVTronParams;
      const holesOn = p.holesEnabled !== false;
      const isOval = p.holeSpec.shape === 'oval';
      const markState = p.mark?.enabled ?? null;

      return [
        {
          id: 'holes',
          title: '1. Lỗ đột',
          items: [
            {
              id: 'toggle-holes',
              label: holesOn ? 'Tắt lỗ đột (Không đột)' : 'Bật lỗ đột',
              active: !holesOn,
              onSelect: () => updateActiveParams({ ...p, holesEnabled: !holesOn }),
            },
            {
              id: 'hole-oval-10x14',
              label: 'Oval 10×14',
              hint: 'D8',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 10 && p.holeSpec.ovalLength === 14,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 }),
            },
            {
              id: 'hole-oval-11x15',
              label: 'Oval 11×15',
              hint: 'D10',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 11 && p.holeSpec.ovalLength === 15,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 11, ovalLength: 15 }),
            },
            {
              id: 'hole-oval-13x17',
              label: 'Oval 13×17',
              hint: 'D12',
              active:
                holesOn && isOval && p.holeSpec.ovalWidth === 13 && p.holeSpec.ovalLength === 17,
              onSelect: () =>
                applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 13, ovalLength: 17 }),
            },
            {
              id: 'hole-round-12',
              label: 'Tròn Ø12',
              active: holesOn && !isOval && p.holeSpec.diameter === 12,
              onSelect: () => applyHolePreset({ ...DEFAULT_ROUND_HOLE, diameter: 12 }),
            },
          ],
        },
        {
          id: 'flange-split',
          title: '2. Vành & Chia mảnh Lego',
          items: ([1, 2, 3, 4] as const).map((seg) => ({
            id: `seg-${seg}`,
            label: seg === 1 ? 'Nguyên vành (1 mảnh)' : `Chia ${seg} mảnh khớp Lego`,
            active: p.segments === seg,
            onSelect: () => updateActiveParams({ ...p, segments: seg }),
          })),
        },
        {
          id: 'fabrication',
          title: '3. Gia công (MARK)',
          items: [
            {
              id: 'mark-auto',
              label: 'Khắc MARK: Tự động',
              active: markState === null,
              onSelect: () =>
                updateActiveParams({ ...p, mark: { enabled: null, height: p.mark?.height ?? null } }),
            },
            {
              id: 'mark-on',
              label: 'Khắc MARK: Luôn bật',
              active: markState === true,
              onSelect: () =>
                updateActiveParams({ ...p, mark: { enabled: true, height: p.mark?.height ?? null } }),
            },
            {
              id: 'mark-off',
              label: 'Khắc MARK: Tắt',
              active: markState === false,
              onSelect: () =>
                updateActiveParams({
                  ...p,
                  mark: { enabled: false, height: p.mark?.height ?? null },
                }),
            },
          ],
        },
        group4DisplayExport,
      ];
    }

    const p = activeItem.params as BichVParams;
    const isU = activeItem.flangeType === 'bich-u-vuong';
    const isV8 = activeItem.flangeType === 'bich-v8';
    const holesOn = p.holes.enabled;
    const isOval = p.holes.bodyHole.shape === 'oval';
    const bendOn = (p.bendNotch ?? DEFAULT_BEND_NOTCH).enabled;
    const markState = (p.mark ?? DEFAULT_MARK_CONFIG).enabled;
    const modCount = p.moduleSplit?.count ?? 1;

    const setModuleCount = (nextCount: number) => {
      const turningOn = modCount <= 1 && nextCount >= 2;
      updateActiveParams({
        ...p,
        swapOuterBars: turningOn ? true : p.swapOuterBars,
        moduleSplit: { count: nextCount, customLengths: [] },
      });
    };

    return [
      {
        id: 'holes',
        title: '1. Lỗ đột',
        items: [
          {
            id: 'toggle-holes',
            label: holesOn ? 'Tắt lỗ đột (Không đột)' : 'Bật lỗ đột',
            active: !holesOn,
            onSelect: () =>
              updateActiveParams({ ...p, holes: { ...p.holes, enabled: !holesOn } }),
          },
          {
            id: 'hole-oval-10x14',
            label: 'Oval 10×14',
            hint: 'D8',
            active:
              holesOn &&
              isOval &&
              p.holes.bodyHole.ovalWidth === 10 &&
              p.holes.bodyHole.ovalLength === 14,
            onSelect: () =>
              applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 }),
          },
          {
            id: 'hole-oval-11x15',
            label: 'Oval 11×15',
            hint: 'D10',
            active:
              holesOn &&
              isOval &&
              p.holes.bodyHole.ovalWidth === 11 &&
              p.holes.bodyHole.ovalLength === 15,
            onSelect: () =>
              applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 11, ovalLength: 15 }),
          },
          {
            id: 'hole-oval-13x17',
            label: 'Oval 13×17',
            hint: 'D12',
            active:
              holesOn &&
              isOval &&
              p.holes.bodyHole.ovalWidth === 13 &&
              p.holes.bodyHole.ovalLength === 17,
            onSelect: () =>
              applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 13, ovalLength: 17 }),
          },
          {
            id: 'hole-round-12',
            label: 'Tròn Ø12',
            active: holesOn && !isOval && p.holes.bodyHole.diameter === 12,
            onSelect: () => applyHolePreset({ ...DEFAULT_ROUND_HOLE, diameter: 12 }),
          },
          {
            id: 'hole-mode-std',
            label: 'Chia lỗ: Tiêu chuẩn',
            active: holesOn && p.holes.mode === 'standard',
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: { ...p.holes, enabled: true, mode: 'standard' },
              }),
          },
          {
            id: 'hole-mode-custom',
            label: 'Chia lỗ: Theo yêu cầu',
            active: holesOn && p.holes.mode === 'custom',
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: { ...p.holes, enabled: true, mode: 'custom' },
              }),
          },
          {
            id: 'hole-mode-center',
            label: 'Chia lỗ: 1 lỗ giữa mỗi cạnh',
            active: holesOn && p.holes.mode === 'center-one',
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: { ...p.holes, enabled: true, mode: 'center-one' },
              }),
          },
          {
            id: 'skip-corners',
            label: p.holes.skipCornerHoles ? 'Hiện lại 4 lỗ góc' : 'Bỏ 4 lỗ góc',
            active: p.holes.skipCornerHoles,
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: { ...p.holes, skipCornerHoles: !p.holes.skipCornerHoles },
              }),
          },
          {
            id: 'indep-corners',
            label: 'Tách riêng 4 lỗ góc',
            active: p.holes.independentCornerHoles,
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: {
                  ...p.holes,
                  independentCornerHoles: !p.holes.independentCornerHoles,
                },
              }),
          },
        ],
      },
      {
        id: 'flange-split',
        title: '2. Bích & Chia mảnh',
        items: [
          {
            id: 'toggle-orient',
            label: p.orientation === 'outward' ? 'Đổi sang Quay Trong' : 'Đổi sang Quay Ngoài',
            hint: p.orientation === 'outward' ? 'Đang Ngoài' : 'Đang Trong',
            onSelect: () =>
              updateActiveParams({
                ...p,
                orientation: p.orientation === 'outward' ? 'inward' : 'outward',
              }),
          },
          ...(!isV8
            ? [
                {
                  id: 'wing-30',
                  label: isU ? 'Cánh U30×30' : 'Cánh V3 (30×30)',
                  active: p.wingA === 30 && p.wingB === 30,
                  onSelect: () => updateActiveParams({ ...p, wingA: 30, wingB: 30 }),
                },
                {
                  id: 'wing-40',
                  label: isU ? 'Cánh U40×40' : 'Cánh V4 (40×40)',
                  active: p.wingA === 40 && p.wingB === 40,
                  onSelect: () => updateActiveParams({ ...p, wingA: 40, wingB: 40 }),
                },
                {
                  id: 'wing-50',
                  label: isU ? 'Cánh U50×50' : 'Cánh V5 (50×50)',
                  active: p.wingA === 50 && p.wingB === 50,
                  onSelect: () => updateActiveParams({ ...p, wingA: 50, wingB: 50 }),
                },
              ]
            : []),
          ...(isU
            ? [
                {
                  id: 'u-corners',
                  label: (p as BichUParams).closedCorners
                    ? 'Đổi góc U: Hở 4 góc ngoài'
                    : 'Đổi góc U: Kín 4 góc ngoài',
                  active: (p as BichUParams).closedCorners,
                  onSelect: () =>
                    updateActiveParams({
                      ...(p as BichUParams),
                      closedCorners: !(p as BichUParams).closedCorners,
                    }),
                },
              ]
            : []),
          {
            id: 'swap-bars',
            label: 'Đảo thanh phủ bì / lọt lòng',
            active: p.swapOuterBars,
            onSelect: () => updateActiveParams({ ...p, swapOuterBars: !p.swapOuterBars }),
          },
          {
            id: 'mod-1',
            label: 'Chiều L: Nguyên thanh (1)',
            active: modCount === 1,
            onSelect: () => setModuleCount(1),
          },
          {
            id: 'mod-2',
            label: 'Chia mảnh chiều L: Chia 2',
            active: modCount === 2,
            onSelect: () => setModuleCount(2),
          },
          {
            id: 'mod-3',
            label: 'Chia mảnh chiều L: Chia 3',
            active: modCount === 3,
            onSelect: () => setModuleCount(3),
          },
        ],
      },
      {
        id: 'fabrication',
        title: '3. Gia công',
        items: [
          {
            id: 'toggle-rivet',
            label: p.rivet.mode === 'weld' ? 'Đổi liên kết: Tán đinh' : 'Đổi liên kết: Hàn',
            hint: p.rivet.mode === 'weld' ? 'Đang Hàn' : `Đang Tán Ø${p.rivet.diameter}`,
            onSelect: () =>
              updateActiveParams({
                ...p,
                rivet: { ...p.rivet, mode: p.rivet.mode === 'weld' ? 'rivet' : 'weld' },
              }),
          },
          {
            id: 'toggle-bend-notch',
            label: bendOn ? 'Tắt dấu chấn V (1×2 mm)' : 'Bật dấu chấn V (1×2 mm)',
            active: bendOn,
            onSelect: () =>
              updateActiveParams({
                ...p,
                bendNotch: { ...(p.bendNotch ?? DEFAULT_BEND_NOTCH), enabled: !bendOn },
              }),
          },
          {
            id: 'mark-auto',
            label: 'Khắc MARK: Tự động',
            active: markState === null,
            onSelect: () =>
              updateActiveParams({
                ...p,
                mark: { enabled: null, height: p.mark?.height ?? null },
              }),
          },
          {
            id: 'mark-on',
            label: 'Khắc MARK: Luôn bật',
            active: markState === true,
            onSelect: () =>
              updateActiveParams({
                ...p,
                mark: { enabled: true, height: p.mark?.height ?? null },
              }),
          },
          {
            id: 'mark-off',
            label: 'Khắc MARK: Tắt',
            active: markState === false,
            onSelect: () =>
              updateActiveParams({
                ...p,
                mark: { enabled: false, height: p.mark?.height ?? null },
              }),
          },
        ],
      },
      group4DisplayExport,
    ];
  }, [
    activeItem,
    isActiveAccessory,
    ductAutoHiddenBySplit,
    showDuct3D,
    explode3D,
    viewportTab,
    nestingResult.sheets.length,
    items.length,
  ]);

  const ActiveParamForm = activeModule.ParamForm;
  const ActiveScene3D = activeModule.Scene3D;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900">
      {/* === HEADER BAR — 2 NHÓM SẢN PHẨM (HỆ BÍCH | VẬT TƯ PHỤ) === */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-800 text-xs font-black tracking-tight text-white shadow-xs">
              EV
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900">EUS-BichV</h1>
              <p className="text-[10px] font-medium text-slate-500">
                by VietEUSHP · EUSTEEL Hải Phòng
              </p>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-slate-200 md:block" />

          {/* Thanh điều hướng 2 nhóm gọn gàng */}
          <nav className="flex flex-wrap items-center gap-1" aria-label="Loại sản phẩm">
            <span className="mr-0.5 hidden text-[10px] font-bold uppercase tracking-wider text-slate-400 xl:inline">
              Hệ Bích
            </span>
            {FLANGE_CATEGORY_MODULES.map((mod) => {
              const active = mod.id === activeItem.flangeType;
              return (
                <button
                  key={mod.id}
                  type="button"
                  title={mod.description}
                  onClick={() => switchActiveFlangeType(mod.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? 'bg-sky-700 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {mod.shortName}
                </button>
              );
            })}

            <div className="mx-1 h-5 w-px bg-slate-300" />

            <span className="mr-0.5 hidden text-[10px] font-bold uppercase tracking-wider text-amber-600/80 xl:inline">
              Vật tư phụ
            </span>
            {ACCESSORY_CATEGORY_MODULES.map((mod) => {
              const active = mod.id === activeItem.flangeType;
              return (
                <button
                  key={mod.id}
                  type="button"
                  title={mod.description}
                  onClick={() => switchActiveFlangeType(mod.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-amber-900/80 hover:bg-amber-50 hover:text-amber-950'
                  }`}
                >
                  {mod.shortName}
                </button>
              );
            })}

            {PHASE2_PLANNED_SLOTS.map((slot) => (
              <span
                key={slot.id}
                title={`${slot.name} — ${slot.description}`}
                className="hidden items-center gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-400 2xl:inline-flex"
              >
                <Lock className="h-2.5 w-2.5" />
                {slot.shortName}
              </span>
            ))}
          </nav>
        </div>

        {/* Nút xuất lẻ 1 mục */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportSingleDxf}
            title={`Tải phôi CNC: ${buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'dxf')}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-700 bg-white px-3 py-1.5 text-xs font-bold text-sky-800 transition-colors hover:bg-sky-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất DXF
          </button>
          <button
            type="button"
            onClick={handleExportSinglePdf}
            title={`Tải bản vẽ đột PDF: ${buildSingleExportFilename(activeItemLsx, activeItem.meta.itemNo, 'pdf')}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-sky-800"
          >
            <FileText className="h-3.5 w-3.5" />
            Xuất PDF
          </button>
        </div>
      </header>

      {/* === MAIN WORKBENCH === */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Cột trái: Bảng thông số 2 tầng (ẩn khi mở Bảng LSX toàn màn hình) */}
        {viewportTab !== 'table' && (
          <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-slate-50 lg:h-full lg:w-[390px] lg:border-b-0 lg:border-r">
            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {/* Cụm gom chung: LSX | Mục số | Số lượng + Vật liệu + Lưu mặc định LSX */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600">LSX</span>
                    <input
                      type="text"
                      value={activeItem.meta.lsx ?? lsx}
                      placeholder="Để trống"
                      onChange={(e) => updateActiveMeta({ lsx: e.target.value })}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600">
                      Mục số
                    </span>
                    <input
                      type="text"
                      value={activeItem.meta.itemNo}
                      placeholder="Để trống"
                      onChange={(e) => updateActiveMeta({ itemNo: e.target.value })}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600">
                      Số lượng
                    </span>
                    <NumericDraftInput
                      value={activeItem.meta.quantity}
                      min={1}
                      max={9999}
                      integer
                      ariaLabel="Số lượng"
                      onCommit={(q) => {
                        if (q !== null && q >= 1) updateActiveMeta({ quantity: q });
                      }}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex flex-wrap gap-1">
                    {MATERIAL_PRESETS.map((mat) => {
                      const cur = activeItem.meta.material?.trim() || 'Tôn mạ kẽm';
                      const active = cur === mat;
                      return (
                        <button
                          key={mat}
                          type="button"
                          onClick={() => updateActiveMeta({ material: mat })}
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                            active
                              ? 'border-sky-600 bg-sky-50 text-sky-900'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {mat}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveBatchDefaults}
                    title="Lưu độ dày, chiều quay, lỗ đột và vật liệu hiện tại làm mặc định khi thêm mục mới"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      batchDefaults
                        ? 'border-emerald-400 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-800'
                    }`}
                  >
                    <BookmarkCheck className="h-3 w-3" />
                    Lưu mặc định LSX
                  </button>
                </div>
              </div>

              {/* Khung tóm tắt kết quả tính nhanh */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2">
                <div className="text-xs font-extrabold text-sky-950">
                  {activeComputed.summary.title}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-sky-900 tabular-nums">
                  {activeComputed.summary.primaryDims}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-sky-800/90">
                  <span>{activeComputed.summary.blankSizeText}</span>
                  <span className="font-bold tabular-nums">
                    {activeComputed.summary.totalBoltHoles > 0
                      ? `${activeComputed.summary.totalBoltHoles} lỗ`
                      : 'Không đột lỗ'}
                    {activeComputed.summary.totalRivetHoles > 0
                      ? ` · ${activeComputed.summary.totalRivetHoles} tán`
                      : ''}
                  </span>
                </div>
              </div>

              {/* Form thông số riêng của từng phân hệ */}
              <ActiveParamForm
                params={activeItem.params}
                computed={activeComputed}
                onChange={updateActiveParams}
              />
            </div>
          </aside>
        )}

        {/* Cột phải: 5 tab Viewport — 3D / Phôi 2D CNC / Bản vẽ PDF / Trải tấm / Bảng LSX */}
        <section className="flex min-h-[380px] min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-1.5">
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setViewportTab('3d')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === '3d'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                Mô phỏng 3D
              </button>
              <button
                type="button"
                onClick={() => setViewportTab('cnc2d')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'cnc2d'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Scissors className="h-3.5 w-3.5" />
                Phôi 2D CNC
              </button>
              <button
                type="button"
                onClick={() => setViewportTab('punch2d')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'punch2d'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                Bản vẽ PDF A4
              </button>
              <button
                type="button"
                onClick={() => setViewportTab('nesting')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'nesting'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Trải tấm
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                    nestingResult.oversizeAlerts.length > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-sky-100 text-sky-800'
                  }`}
                >
                  {nestingResult.oversizeAlerts.length > 0
                    ? `!${nestingResult.oversizeAlerts.length}`
                    : `${nestingResult.sheets.length} tấm`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewportTab('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'table'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                Bảng LSX
                <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-700 tabular-nums">
                  {items.length}
                </span>
              </button>
            </div>

            <div className="hidden items-center gap-2 text-[11px] text-slate-500 xl:flex">
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                {viewportTab === 'nesting'
                  ? buildNestingArchiveFilename(batchLsxLabel, 'zip')
                  : viewportTab === 'table'
                    ? buildBatchExportFilename(batchLsxLabel, 'pdf')
                    : buildSingleExportFilename(
                        activeItemLsx,
                        activeItem.meta.itemNo,
                        viewportTab === 'punch2d' ? 'pdf' : 'dxf',
                      )}
              </code>
            </div>
          </div>

          <div className="relative min-h-0 flex-1">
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
                contextMenuGroups={contextMenuGroups}
                externalMenuPos={menu3DPos}
                onOpenMenuAt={(x, y) => setMenu3DPos({ x, y })}
                onCloseExternalMenu={() => setMenu3DPos(null)}
                resetCameraSignal={resetCameraSignal}
              >
                <ActiveScene3D
                  params={activeItem.params}
                  computed={activeComputed}
                  showDuct={showDuct3D}
                  explode={explode3D}
                  onQuickInteract={(x, y) => setMenu3DPos({ x, y })}
                />
              </Viewport3DFrame>
            )}

            {viewportTab === 'cnc2d' && (
              <Cnc2DViewport
                computed={activeComputed}
                includeDim={dxfOptions.includeDim}
                onToggleDim={(includeDim) => setDxfOptions({ ...dxfOptions, includeDim })}
                includeMark={dxfOptions.includeMark !== false}
                onToggleMark={(includeMark) => setDxfOptions({ ...dxfOptions, includeMark })}
                contextMenuGroups={contextMenuGroups}
              />
            )}

            {viewportTab === 'punch2d' && (
              <Punch2DViewport
                lsx={batchLsxLabel}
                activeItemId={activeItem.id}
                entries={computedEntries}
                pdfOptions={pdfOptions}
                onChangePdfOptions={setPdfOptions}
                onSelectEntry={setActiveId}
                contextMenuGroups={contextMenuGroups}
              />
            )}

            {viewportTab === 'nesting' && (
              <NestingViewport
                lsx={batchLsxLabel}
                config={nestingConfig}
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
                createDefaultParamsForType={createDefaultParamsForType}
                onUpdateItems={setItems}
                onSelectAndInspect={(id) => {
                  setActiveId(id);
                  setViewportTab('3d');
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
          </div>
        </section>
      </main>

      {/* === BOTTOM BATCH LSX DOCK === */}
      {viewportTab !== 'table' && (
        <BatchDock
          lsx={lsx}
          items={items}
          activeId={activeItem.id}
          onSelect={setActiveId}
          onAdd={handleAddItem}
          onDuplicate={handleDuplicateItem}
          onDelete={handleDeleteItem}
          onBulkImport={handleBulkImport}
          onExportBatchDxf={handleExportBatchDxf}
          onExportBatchPdf={handleExportBatchPdf}
          onOpenTableTab={() => setViewportTab('table')}
        />
      )}

      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 rounded-lg border border-sky-700 bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};

export default App;
