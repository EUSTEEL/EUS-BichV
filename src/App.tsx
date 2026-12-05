import React, { useMemo, useState } from 'react';
import {
  Box,
  Download,
  FileCheck2,
  FileText,
  Lock,
  Scissors,
} from 'lucide-react';
import { BatchDock } from './batch/BatchDock';
import { Cnc2DViewport } from './core/components/Cnc2DViewport';
import { Punch2DViewport } from './core/components/Punch2DViewport';
import { Viewport3DFrame } from './core/components/Viewport3DFrame';
import { exportBatchToDxf, exportSingleItemToDxf } from './core/dxfExporter';
import {
  buildBatchExportFilename,
  buildSingleExportFilename,
  triggerFileDownload,
} from './core/fileNaming';
import { exportPdfToBlob } from './core/pdfExporter';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  DxfExportOptions,
  PdfExportOptions,
  Phase1FlangeId,
  ViewportTab,
} from './core/types';
import {
  getFlangeModule,
  PHASE1_FLANGE_MODULES,
  PHASE2_PLANNED_SLOTS,
} from './flanges/registry';

function createInitialBatch(): BatchFlangeItem[] {
  const vMod = getFlangeModule('bich-v-vuong');
  const uMod = getFlangeModule('bich-u-vuong');
  const rMod = getFlangeModule('vanh-v-tron');

  return [
    {
      id: 'init-v-33',
      flangeType: 'bich-v-vuong',
      meta: { itemNo: '33', quantity: 1 },
      params: vMod.createDefaultParams(),
    },
    {
      id: 'init-u-34',
      flangeType: 'bich-u-vuong',
      meta: { itemNo: '34', quantity: 2 },
      params: uMod.createDefaultParams(),
    },
    {
      id: 'init-ring-35',
      flangeType: 'vanh-v-tron',
      meta: { itemNo: '35', quantity: 2 },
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

  // Trạng thái điều khiển 3D / DXF / PDF
  const [showDuct3D, setShowDuct3D] = useState(true);
  const [explode3D, setExplode3D] = useState(0);
  const [dxfOptions, setDxfOptions] = useState<DxfExportOptions>({ includeDim: true });
  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>({
    roundSymmetricInteger: true,
    itemsPerPage: 1,
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  const activeItem = useMemo(
    () => items.find((it) => it.id === activeId) ?? items[0],
    [items, activeId],
  );

  const activeModule = useMemo(
    () => getFlangeModule(activeItem.flangeType),
    [activeItem.flangeType],
  );

  const activeComputed = useMemo(
    () => activeModule.compute(activeItem.params),
    [activeModule, activeItem.params],
  );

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
      meta: { itemNo: String(maxItemNum + 1), quantity: 1 },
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
      meta: { ...src.meta, itemNo: String(maxItemNum + 1) },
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
    notify(`Đã nhập ${imported.length} mục vào LSX ${lsx}.`);
  };

  // === XUẤT DXF / PDF LẺ & GỘP ===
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
      { ...pdfOptions, itemsPerPage: 1 },
    );
    const filename = buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất bản vẽ đột PDF: ${filename}`);
  };

  const handleExportBatchDxf = () => {
    const computedAll = items.map((it) => ({
      itemNo: it.meta.itemNo,
      result: getFlangeModule(it.flangeType).compute(it.params),
    }));
    const dxfContent = exportBatchToDxf(computedAll, dxfOptions);
    const filename = buildBatchExportFilename(lsx, 'dxf');
    triggerFileDownload(dxfContent, filename, 'application/dxf');
    notify(`Đã xuất DXF gộp (${items.length} mục): ${filename}`);
  };

  const handleExportBatchPdf = () => {
    const entries = items.map((it) => ({
      meta: it.meta,
      result: getFlangeModule(it.flangeType).compute(it.params),
    }));
    const blob = exportPdfToBlob(lsx, entries, pdfOptions);
    const filename = buildBatchExportFilename(lsx, 'pdf');
    triggerFileDownload(blob, filename, 'application/pdf');
    notify(`Đã xuất PDF gộp (${items.length} mục, ${pdfOptions.itemsPerPage} mục/trang): ${filename}`);
  };

  const ActiveParamForm = activeModule.ParamForm;
  const ActiveScene3D = activeModule.Scene3D;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900">
      {/* === HEADER BAR === */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2 shadow-2xs">
        {/* Brand + Flange Type Tabs */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-800 text-xs font-black tracking-tight text-white shadow-xs">
              EV
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900">EUS-BichV</h1>
              <p className="text-[10px] font-medium text-slate-500">EUSTEEL Hải Phòng · Đợt 1</p>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-slate-200 md:block" />

          {/* Chọn phân hệ sản phẩm Đợt 1 + Slot Đợt 2 */}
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

        {/* LSX input + Single-Item Export Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs">
            <span className="font-bold text-slate-500">LSX</span>
            <input
              type="text"
              value={lsx}
              onChange={(e) => setLsx(e.target.value)}
              className="w-20 bg-transparent font-extrabold text-slate-900 focus:outline-none"
              aria-label="Số Lệnh Sản Xuất"
            />
          </label>

          <button
            type="button"
            onClick={handleExportSingleDxf}
            title={`Tải phôi CNC mục ${activeItem.meta.itemNo}: ${buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'dxf')}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-700 bg-white px-3 py-1.5 text-xs font-bold text-sky-800 transition-colors hover:bg-sky-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất DXF
          </button>
          <button
            type="button"
            onClick={handleExportSinglePdf}
            title={`Tải bản vẽ đột PDF mục ${activeItem.meta.itemNo}: ${buildSingleExportFilename(lsx, activeItem.meta.itemNo, 'pdf')}`}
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
            {/* Thông tin Mục số & Số lượng */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-600">Mục số</span>
                <input
                  type="text"
                  value={activeItem.meta.itemNo}
                  onChange={(e) => updateActiveMeta({ itemNo: e.target.value })}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-600">Số lượng (bộ)</span>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={activeItem.meta.quantity}
                  onChange={(e) => {
                    const q = Number(e.target.value);
                    if (Number.isFinite(q) && q >= 1) updateActiveMeta({ quantity: Math.round(q) });
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                />
              </label>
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
                  {activeComputed.summary.totalBoltHoles} lỗ bulong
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

        {/* Cột phải: Viewport 3D / 2D CNC / 2D PDF */}
        <section className="flex min-h-[380px] min-w-0 flex-1 flex-col">
          {/* Thanh chuyển chế độ hiển thị */}
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3 py-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setViewportTab('3d')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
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
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'cnc2d'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Scissors className="h-3.5 w-3.5" />
                Phôi 2D CNC (DXF)
              </button>
              <button
                type="button"
                onClick={() => setViewportTab('punch2d')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                  viewportTab === 'punch2d'
                    ? 'bg-white text-sky-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                Bản vẽ 2D Đột (PDF A4)
              </button>
            </div>

            <div className="hidden items-center gap-2 text-[11px] text-slate-500 sm:flex">
              <span>
                File lẻ:{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                  {buildSingleExportFilename(
                    lsx,
                    activeItem.meta.itemNo,
                    viewportTab === 'punch2d' ? 'pdf' : 'dxf',
                  )}
                </code>
              </span>
            </div>
          </div>

          {/* Khung hiển thị tương ứng */}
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
              >
                <ActiveScene3D
                  params={activeItem.params}
                  computed={activeComputed}
                  showDuct={showDuct3D}
                  explode={explode3D}
                />
              </Viewport3DFrame>
            )}

            {viewportTab === 'cnc2d' && (
              <Cnc2DViewport
                computed={activeComputed}
                includeDim={dxfOptions.includeDim}
                onToggleDim={(includeDim) => setDxfOptions({ ...dxfOptions, includeDim })}
              />
            )}

            {viewportTab === 'punch2d' && (
              <Punch2DViewport
                lsx={lsx}
                meta={activeItem.meta}
                computed={activeComputed}
                pdfOptions={pdfOptions}
                onChangePdfOptions={setPdfOptions}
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

      {/* Toast thông báo xuất file */}
      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 rounded-lg border border-sky-700 bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};

export default App;
