import React, { useMemo, useState } from 'react';
import {
  Box,
  Download,
  FileCheck2,
  FileText,
  LayoutGrid,
  Lock,
  Scissors,
} from 'lucide-react';
import { BatchDock } from './batch/BatchDock';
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
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from './core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToBlob } from './core/pdfExporter';
import { DEFAULT_BEND_NOTCH, DEFAULT_MARK_CONFIG } from './core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ContextMenuGroup,
  DxfExportOptions,
  HoleSpec,
  NestedSheet,
  NestingSheetConfig,
  OversizePartAlert,
  PdfExportOptions,
  Phase1FlangeId,
  VanhVTronParams,
  ViewportTab,
} from './core/types';
import {
  getFlangeModule,
  PHASE1_FLANGE_MODULES,
  PHASE2_PLANNED_SLOTS,
} from './flanges/registry';

const MATERIAL_PRESETS = ['Tôn mạ kẽm', 'Inox 304', 'Thép đen'];

function createInitialBatch(): BatchFlangeItem[] {
  const vMod = getFlangeModule('bich-v-vuong');
  const uMod = getFlangeModule('bich-u-vuong');
  const rMod = getFlangeModule('vanh-v-tron');

  return [
    {
      id: 'init-v-33',
      flangeType: 'bich-v-vuong',
      meta: { itemNo: '33', quantity: 1, material: 'Tôn mạ kẽm' },
      params: vMod.createDefaultParams(),
    },
    {
      id: 'init-u-34',
      flangeType: 'bich-u-vuong',
      meta: { itemNo: '34', quantity: 2, material: 'Tôn mạ kẽm' },
      params: uMod.createDefaultParams(),
    },
    {
      id: 'init-ring-35',
      flangeType: 'vanh-v-tron',
      meta: { itemNo: '35', quantity: 2, material: 'Tôn mạ kẽm' },
      params: rMod.createDefaultParams(),
    },
  ];
}

function makeUid(): string {
  return `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const App: React.FC = () => {
  const [lsx, setLsx] = useState('10016');
  const [items, setItems] = useState<BatchFlangeItem[]>(() => createInitialBatch());
  const [activeId, setActiveId] = useState<string>('init-v-33');
  const [viewportTab, setViewportTab] = useState<ViewportTab>('3d');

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

  const activeModule = useMemo(
    () => getFlangeModule(activeItem.flangeType),
    [activeItem.flangeType],
  );

  // Tính toán tất cả mục kèm ngữ cảnh khắc MARK (mục số + STT dự phòng)
  const computedEntries = useMemo(
    () =>
      items.map((it, idx) => ({
        id: it.id,
        meta: it.meta,
        result: getFlangeModule(it.flangeType).compute(it.params, {
          itemNo: it.meta.itemNo,
          autoIndex: idx + 1,
        }),
      })),
    [items],
  );

  const activeComputed = useMemo(
    () =>
      computedEntries.find((e) => e.id === activeItem.id)?.result ??
      activeModule.compute(activeItem.params, { itemNo: activeItem.meta.itemNo, autoIndex: 1 }),
    [computedEntries, activeItem.id, activeItem.meta.itemNo, activeModule, activeItem.params],
  );

  // Tính toán Trải tấm (Nesting) cho toàn bộ LSX — tự động bật MARK khi nhiều mục
  const nestingResult = useMemo(() => {
    const multiItem = items.length > 1;
    const nestingInputs = items.map((it, idx) => {
      const mod = getFlangeModule(it.flangeType);
      const computed = mod.compute(it.params, {
        itemNo: it.meta.itemNo,
        autoIndex: idx + 1,
        forceMark: multiItem,
      });
      const totalLMetric = computed.summary.metrics.outerBarLength;
      return {
        id: it.id,
        itemNo: it.meta.itemNo,
        flangeType: it.flangeType,
        material: it.meta.material?.trim() || 'Tôn mạ kẽm',
        thickness: it.params.thickness,
        quantity: it.meta.quantity,
        totalLengthL: typeof totalLMetric === 'number' ? totalLMetric : undefined,
        computed,
      };
    });
    return computeNestingLayout(nestingInputs, nestingConfig);
  }, [items, nestingConfig]);

  const updateActiveParams = (nextParams: AnyFlangeParams) => {
    setItems((prev) =>
      prev.map((it) => (it.id === activeItem.id ? { ...it, params: nextParams } : it)),
    );
  };

  const updateActiveMeta = (patch: Partial<BatchFlangeItem['meta']>) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === activeItem.id ? { ...it, meta: { ...it.meta, ...patch } } : it,
      ),
    );
  };

  const switchActiveFlangeType = (nextType: Phase1FlangeId) => {
    if (nextType === activeItem.flangeType) return;
    const mod = getFlangeModule(nextType);
    setItems((prev) =>
      prev.map((it) =>
        it.id === activeItem.id
          ? { ...it, flangeType: nextType, params: mod.createDefaultParams() }
          : it,
      ),
    );
  };

  const handleAddItem = (type: Phase1FlangeId) => {
    const mod = getFlangeModule(type);
    const maxItemNum = items.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const newItem: BatchFlangeItem = {
      id: makeUid(),
      flangeType: type,
      meta: {
        itemNo: maxItemNum > 0 ? String(maxItemNum + 1) : String(items.length + 1),
        quantity: 1,
        material: activeItem.meta.material || 'Tôn mạ kẽm',
      },
      params: mod.createDefaultParams(),
    };
    setItems((prev) => [...prev, newItem]);
    setActiveId(newItem.id);
  };

  const handleDuplicateItem = (id: string) => {
    const src = items.find((it) => it.id === id);
    if (!src) return;
    const maxItemNum = items.reduce((mx, it) => {
      const n = Number(it.meta.itemNo);
      return Number.isFinite(n) ? Math.max(mx, n) : mx;
    }, 0);
    const copy: BatchFlangeItem = {
      id: makeUid(),
      flangeType: src.flangeType,
      meta: { ...src.meta, itemNo: maxItemNum > 0 ? String(maxItemNum + 1) : '' },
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
    if (mode === 'replace') {
      setItems(imported);
      setActiveId(imported[0].id);
    } else {
      setItems((prev) => [...prev, ...imported]);
      setActiveId(imported[0].id);
    }
    notify(`Đã nhập ${imported.length} mục.`);
  };

  // Nút 1-click "Tự chia chiều L theo khổ tôn" khi phát hiện phôi vượt khổ tôn trong tab Trải tấm
  const handleAutoSplitOversize = (alert: OversizePartAlert) => {
    if (alert.flangeType === 'vanh-v-tron') return;
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== alert.itemId) return it;
        const p = it.params as BichVParams;
        return {
          ...it,
          params: {
            ...p,
            moduleSplit: {
              count: alert.recommendedSplits,
              customLengths: [],
            },
          },
        };
      }),
    );
    notify(
      `Đã tự chia ${alert.itemNo ? `Mục ${alert.itemNo}` : alert.partLabel} thành ${alert.recommendedSplits} đoạn theo chiều L.`,
    );
  };

  // === XUẤT DXF / PDF LẺ, GỘP & NESTING KIỂU B ===
  const handleExportSingleDxf = () => {
    const dxfContent = exportSingleItemToDxf(activeComputed, dxfOptions);
    const filename = buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'dxf');
    triggerFileDownload(dxfContent, filename, 'application/dxf');
    notify(`Đã xuất phôi CNC: ${filename}`);
  };

  const handleExportSinglePdf = () => {
    const blob = exportPdfToBlob(
      lsx,
      [{ meta: activeItem.meta, result: activeComputed }],
      pdfOptions,
    );
    const filename = buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất bản vẽ đột PDF: ${filename}`);
  };

  const handleExportBatchDxf = () => {
    const dxfContent = exportBatchToDxf(
      computedEntries.map((e) => ({ itemNo: e.meta.itemNo, result: e.result })),
      dxfOptions,
    );
    const filename = buildBatchExportFilename(lsx, 'dxf');
    triggerFileDownload(dxfContent, filename, 'application/dxf');
    notify(`Đã xuất DXF gộp (${items.length} mục): ${filename}`);
  };

  const handleExportBatchPdf = () => {
    const blob = exportPdfToBlob(
      lsx,
      computedEntries.map((e) => ({ meta: e.meta, result: e.result })),
      pdfOptions,
    );
    const filename = buildBatchExportFilename(lsx, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF gộp (${items.length} mục, ${pdfOptions.itemsPerPage} mục/trang): ${filename}`);
  };

  const handleDownloadNestingSheetDxf = (sheet: NestedSheet) => {
    const { dxfText, removedCoEdgeOverlaps } = exportNestingSheetToDxf(
      sheet,
      nestingConfig.coEdge,
    );
    const filename = buildNestingSheetDxfFilename(lsx, sheet.thickness, sheet.sheetIndex);
    triggerFileDownload(dxfText, filename, 'application/dxf');
    const coNote =
      nestingConfig.coEdge && removedCoEdgeOverlaps > 0
        ? ` (đã khử ${removedCoEdgeOverlaps} cạnh trùng Co-Edge)`
        : '';
    notify(`Đã xuất DXF Tấm ${sheet.sheetIndex}: ${filename}${coNote}`);
  };

  const handleDownloadNestingZip = async () => {
    if (nestingResult.sheets.length === 0) return;
    const { zipBlob, fileNames } = await exportNestingToZip(lsx, nestingResult);
    const filename = buildNestingArchiveFilename(lsx, 'zip');
    triggerFileDownload(zipBlob, filename, 'application/zip');
    notify(`Đã xuất gói ZIP Trải tấm (${fileNames.length} file DXF): ${filename}`);
  };

  const handleExportNestingPdf = () => {
    if (nestingResult.sheets.length === 0) return;
    const blob = exportNestingPdfBlob(lsx, nestingResult);
    const filename = buildNestingArchiveFilename(lsx, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF sơ đồ trải tấm (${nestingResult.sheets.length} tấm): ${filename}`);
  };

  // === MENU CHUỘT PHẢI / ĐÚP CHUỘT 4 NHÓM PHONG PHÚ TRÊN MÀN 3D ===
  const contextMenuGroups3D: ContextMenuGroup[] = useMemo(() => {
    const applyHolePreset = (spec: HoleSpec) => {
      if (activeItem.flangeType === 'vanh-v-tron') {
        const p = activeItem.params as VanhVTronParams;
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
        {
          id: 'toggle-duct',
          label: showDuct3D ? 'Tắt miệng ống 3D' : 'Bật miệng ống 3D',
          active: showDuct3D,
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
        {
          id: 'reset-cam',
          label: 'Đặt lại góc nhìn 3D',
          onSelect: () => setResetCameraSignal((s) => s + 1),
        },
        {
          id: 'go-cnc2d',
          label: 'Mở Phôi 2D CNC',
          onSelect: () => setViewportTab('cnc2d'),
        },
        {
          id: 'go-pdf',
          label: 'Mở Bản vẽ PDF A4',
          onSelect: () => setViewportTab('punch2d'),
        },
        {
          id: 'go-nesting',
          label: 'Mở Trải tấm (Nesting)',
          hint: `${nestingResult.sheets.length} tấm`,
          onSelect: () => setViewportTab('nesting'),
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
              active: holesOn && isOval && p.holeSpec.ovalWidth === 10 && p.holeSpec.ovalLength === 14,
              onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 }),
            },
            {
              id: 'hole-oval-12x16',
              label: 'Oval 12×16',
              hint: 'D10',
              active: holesOn && isOval && p.holeSpec.ovalWidth === 12 && p.holeSpec.ovalLength === 16,
              onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 12, ovalLength: 16 }),
            },
            {
              id: 'hole-oval-14x18',
              label: 'Oval 14×18',
              hint: 'D12',
              active: holesOn && isOval && p.holeSpec.ovalWidth === 14 && p.holeSpec.ovalLength === 18,
              onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 14, ovalLength: 18 }),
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
                updateActiveParams({ ...p, mark: { enabled: false, height: p.mark?.height ?? null } }),
            },
          ],
        },
        group4DisplayExport,
      ];
    }

    const p = activeItem.params as BichVParams;
    const isU = activeItem.flangeType === 'bich-u-vuong';
    const holesOn = p.holes.enabled;
    const isOval = p.holes.bodyHole.shape === 'oval';
    const bendOn = (p.bendNotch ?? DEFAULT_BEND_NOTCH).enabled;
    const markState = (p.mark ?? DEFAULT_MARK_CONFIG).enabled;
    const modCount = p.moduleSplit?.count ?? 1;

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
            onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 }),
          },
          {
            id: 'hole-oval-12x16',
            label: 'Oval 12×16',
            hint: 'D10',
            active:
              holesOn &&
              isOval &&
              p.holes.bodyHole.ovalWidth === 12 &&
              p.holes.bodyHole.ovalLength === 16,
            onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 12, ovalLength: 16 }),
          },
          {
            id: 'hole-oval-14x18',
            label: 'Oval 14×18',
            hint: 'D12',
            active:
              holesOn &&
              isOval &&
              p.holes.bodyHole.ovalWidth === 14 &&
              p.holes.bodyHole.ovalLength === 18,
            onSelect: () => applyHolePreset({ ...DEFAULT_OVAL_HOLE, ovalWidth: 14, ovalLength: 18 }),
          },
          {
            id: 'hole-round-12',
            label: 'Tròn Ø12',
            active: holesOn && !isOval && p.holes.bodyHole.diameter === 12,
            onSelect: () => applyHolePreset({ ...DEFAULT_ROUND_HOLE, diameter: 12 }),
          },
          {
            id: 'hole-mode',
            label:
              p.holes.mode === 'standard'
                ? 'Đổi kiểu chia: Theo yêu cầu'
                : 'Đổi kiểu chia: Tiêu chuẩn',
            hint: p.holes.mode === 'standard' ? 'Đang TC' : 'Đang TYC',
            onSelect: () =>
              updateActiveParams({
                ...p,
                holes: {
                  ...p.holes,
                  enabled: true,
                  mode: p.holes.mode === 'standard' ? 'custom' : 'standard',
                },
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
          {
            id: 'wing-30',
            label: isU ? 'Cánh U30×30' : 'Cánh V30×30',
            active: p.wingA === 30 && p.wingB === 30,
            onSelect: () => updateActiveParams({ ...p, wingA: 30, wingB: 30 }),
          },
          {
            id: 'wing-40',
            label: isU ? 'Cánh U40×40' : 'Cánh V40×40',
            active: p.wingA === 40 && p.wingB === 40,
            onSelect: () => updateActiveParams({ ...p, wingA: 40, wingB: 40 }),
          },
          {
            id: 'wing-50',
            label: isU ? 'Cánh U50×50' : 'Cánh V50×50',
            active: p.wingA === 50 && p.wingB === 50,
            onSelect: () => updateActiveParams({ ...p, wingA: 50, wingB: 50 }),
          },
          {
            id: 'wing-80x30',
            label: isU ? 'Cánh U80×30' : 'Cánh V80×30',
            active: p.wingA === 30 && p.wingB === 80,
            onSelect: () => updateActiveParams({ ...p, wingA: 30, wingB: 80 }),
          },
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
            onSelect: () =>
              updateActiveParams({ ...p, moduleSplit: { count: 1, customLengths: [] } }),
          },
          {
            id: 'mod-2',
            label: 'Chia mảnh chiều L: Chia 2',
            active: modCount === 2,
            onSelect: () =>
              updateActiveParams({ ...p, moduleSplit: { count: 2, customLengths: [] } }),
          },
          {
            id: 'mod-3',
            label: 'Chia mảnh chiều L: Chia 3',
            active: modCount === 3,
            onSelect: () =>
              updateActiveParams({ ...p, moduleSplit: { count: 3, customLengths: [] } }),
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
  }, [activeItem, showDuct3D, explode3D, nestingResult.sheets.length]);

  const ActiveParamForm = activeModule.ParamForm;
  const ActiveScene3D = activeModule.Scene3D;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900">
      {/* === HEADER BAR === */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-800 text-xs font-black tracking-tight text-white shadow-xs">
              EV
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900">EUS-BichV</h1>
              <p className="text-[10px] font-medium text-slate-500">EUSTEEL Hải Phòng</p>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-slate-200 md:block" />

          <nav className="flex flex-wrap items-center gap-1" aria-label="Loại mặt bích">
            {PHASE1_FLANGE_MODULES.map((mod) => {
              const active = mod.id === activeItem.flangeType;
              return (
                <button
                  key={mod.id}
                  type="button"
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
            {PHASE2_PLANNED_SLOTS.map((slot) => (
              <span
                key={slot.id}
                title={`${slot.name} — ${slot.description}`}
                className="hidden items-center gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-400 xl:inline-flex"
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
            title={`Tải phôi CNC: ${buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'dxf')}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-700 bg-white px-3 py-1.5 text-xs font-bold text-sky-800 transition-colors hover:bg-sky-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất DXF
          </button>
          <button
            type="button"
            onClick={handleExportSinglePdf}
            title={`Tải bản vẽ đột PDF: ${buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'pdf')}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-sky-800"
          >
            <FileText className="h-3.5 w-3.5" />
            Xuất PDF
          </button>
        </div>
      </header>

      {/* === MAIN WORKBENCH === */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Cột trái: Bảng thông số kỹ thuật */}
        <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-slate-50 lg:h-full lg:w-[390px] lg:border-b-0 lg:border-r">
          <div className="flex-1 space-y-3 overflow-y-auto p-3">
            {/* Cụm gom chung: LSX | Mục số | Số lượng + Vật liệu (phục vụ gom nhóm Trải tấm) */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
              <div className="grid grid-cols-3 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600">LSX</span>
                  <input
                    type="text"
                    value={lsx}
                    placeholder="Để trống"
                    onChange={(e) => setLsx(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600">Mục số</span>
                  <input
                    type="text"
                    value={activeItem.meta.itemNo}
                    placeholder="Để trống"
                    onChange={(e) => updateActiveMeta({ itemNo: e.target.value })}
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600">Số lượng</span>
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

              <div className="flex items-center gap-1.5">
                <span className="shrink-0 text-[11px] font-medium text-slate-500">Vật liệu:</span>
                <div className="flex flex-1 flex-wrap gap-1">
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
              </div>
            </div>

            {/* Khung tóm tắt kết quả tính nhanh */}
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2.5">
              <div className="text-xs font-extrabold text-sky-950">
                {activeComputed.summary.title}
              </div>
              <div className="mt-1 text-[11px] font-semibold text-sky-900 tabular-nums">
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

        {/* Cột phải: Viewport 3D / Phôi 2D CNC / Bản vẽ PDF / Trải tấm (Nesting) */}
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
                Trải tấm (Nesting)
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
            </div>

            <div className="hidden items-center gap-2 text-[11px] text-slate-500 xl:flex">
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                {viewportTab === 'nesting'
                  ? buildNestingArchiveFilename(lsx, 'zip')
                  : buildSingleExportFilename(
                      lsx,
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
                showLipBadge={activeItem.flangeType !== 'vanh-v-tron'}
                subtitle={activeComputed.summary.primaryDims}
                contextMenuGroups={contextMenuGroups3D}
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
              />
            )}

            {viewportTab === 'punch2d' && (
              <Punch2DViewport
                lsx={lsx}
                activeItemId={activeItem.id}
                entries={computedEntries}
                pdfOptions={pdfOptions}
                onChangePdfOptions={setPdfOptions}
                onSelectEntry={setActiveId}
              />
            )}

            {viewportTab === 'nesting' && (
              <NestingViewport
                lsx={lsx}
                config={nestingConfig}
                onChangeConfig={setNestingConfig}
                nesting={nestingResult}
                onAutoSplitOversize={handleAutoSplitOversize}
                onDownloadSheetDxf={handleDownloadNestingSheetDxf}
                onDownloadAllZip={handleDownloadNestingZip}
                onExportNestingPdf={handleExportNestingPdf}
              />
            )}
          </div>
        </section>
      </main>

      {/* === BOTTOM BATCH LSX DOCK === */}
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
      />

      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 rounded-lg border border-sky-700 bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};

export default App;
