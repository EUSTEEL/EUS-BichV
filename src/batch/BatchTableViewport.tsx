import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  createParamsFromProductPreset,
  getProductDisplayLabel,
  getProductPresetFromItem,
  isVMaterialFlangeType,
} from '../core/drawingWizard';
import { getEusStandardOvalSpec } from '../core/globalSettings';
import {
  DEFAULT_OVAL_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
} from '../core/holeDistribution';
import {
  DEFAULT_MARK_CONFIG,
  isAccessoryId,
  isRectFlangeId,
} from '../core/thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DuctType,
  FlangeOrientation,
  GlobalSettings,
  HoleMode,
  OuterBarMode,
  ProductAddPresetId,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
  VMaterial,
} from '../core/types';
import { V_MATERIAL_OPTIONS } from '../core/vMaterial';
import { NumericDraftInput } from '../core/components/NumericDraftInput';
import { parseExcelWorkbookFile } from './excelFileImporter';

export interface BatchTableViewportProps {
  lsx: string;
  items: BatchFlangeItem[];
  editingItemId: string | null;
  globalSettings: GlobalSettings;
  onEditItem: (id: string) => void;
  onUpdateItem: (id: string, updater: (item: BatchFlangeItem) => BatchFlangeItem) => void;
  onBulkUpdate: (ids: string[], updater: (item: BatchFlangeItem) => BatchFlangeItem) => void;
  onAddPreset: (preset: ProductAddPresetId) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onRemoveMany: (ids: string[]) => void;
  onImportExcel: (imported: BatchFlangeItem[], mode: 'append' | 'replace', errors: string[]) => void;
  onOpenDxfBatch: () => void;
  onOpenPdfBatch: () => void;
  onOpenTemplates?: () => void;
  onSaveItemAsTemplate?: (item: BatchFlangeItem) => void;
}

const FLANGE_GROUP_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'v3', label: 'V3 (30×30)' },
  { id: 'v4', label: 'V4 (40×40)' },
  { id: 'v5', label: 'V5 (50×50)' },
  { id: 'bich-v8', label: 'V8 (80×30)' },
  { id: 'bich-v-tuy-chon', label: 'Bích V tùy chọn' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'vanh-v-tron', label: 'Vành V tròn' },
];

const ACCESSORY_GROUP_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
  { id: 'tai-treo-tuy-chon', label: 'Tai Treo tùy chọn' },
];

const ALL_PRODUCT_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'v3', label: 'V3' },
  { id: 'v4', label: 'V4' },
  { id: 'v5', label: 'V5' },
  { id: 'bich-v8', label: 'V8' },
  { id: 'bich-v-tuy-chon', label: 'Bích V tùy chọn' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'vanh-v-tron', label: 'Vành V tròn' },
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
  { id: 'tai-treo-tuy-chon', label: 'Tai Treo tùy chọn' },
];

const CELL_INPUT =
  'w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] font-medium text-white tabular-nums placeholder:text-slate-600 focus:border-sky-400 focus:outline-none';
const CELL_SELECT =
  'w-full rounded border border-slate-700 bg-slate-900 px-1 py-1 text-[11px] font-medium text-white focus:border-sky-400 focus:outline-none';

export const BatchTableViewport: React.FC<BatchTableViewportProps> = ({
  lsx,
  items,
  editingItemId,
  globalSettings,
  onEditItem,
  onUpdateItem,
  onBulkUpdate,
  onAddPreset,
  onDuplicate,
  onRemove,
  onRemoveMany,
  onImportExcel,
  onOpenDxfBatch,
  onOpenPdfBatch,
  onOpenTemplates,
  onSaveItemAsTemplate,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<null | { mode: 'selected' | 'all'; count: number }>(null);
  const [addDropdownOpen, setAddDropdownOpen] = useState(false);
  const [excelMode, setExcelMode] = useState<'append' | 'replace'>('append');
  const [importing, setImporting] = useState(false);

  const [bulkLsx, setBulkLsx] = useState('');
  const [bulkThickness, setBulkThickness] = useState<number>(2);
  const [bulkQty, setBulkQty] = useState<number>(1);
  const [bulkOrientation, setBulkOrientation] = useState<FlangeOrientation>('outward');
  const [bulkDuct, setBulkDuct] = useState<DuctType>('normal');
  const [bulkConn, setBulkConn] = useState<'weld' | 'rivet'>('weld');

  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const eusOval = useMemo(
    () => getEusStandardOvalSpec(globalSettings),
    [globalSettings],
  );

  // Đồng bộ selectedIds khi danh sách items đổi
  useEffect(() => {
    const valid = new Set(items.map((it) => it.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [items]);

  // Đóng dropdown "+ Thêm dòng" khi click ngoài
  useEffect(() => {
    if (!addDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [addDropdownOpen]);

  const totalUnits = useMemo(
    () => items.reduce((acc, it) => acc + Math.max(1, it.meta.quantity || 1), 0),
    [items],
  );

  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const toggleAll = () => {
    setSelectedIds(allSelected ? [] : items.map((it) => it.id));
  };
  const toggleRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const startIndex = excelMode === 'replace' ? 1 : items.length + 1;
      const res = await parseExcelWorkbookFile(file, lsx, startIndex);
      onImportExcel(res.items, excelMode, res.errors);
    } catch (err) {
      onImportExcel([], excelMode, [
        err instanceof Error ? err.message : 'Không thể đọc file Excel.',
      ]);
    } finally {
      setImporting(false);
    }
  };

  const handleProductSwitch = (item: BatchFlangeItem, nextPreset: ProductAddPresetId) => {
    const fresh = createParamsFromProductPreset(nextPreset, globalSettings);
    onUpdateItem(item.id, (prev) => {
      const nextMeta = { ...prev.meta };
      if (!isVMaterialFlangeType(fresh.flangeType)) {
        delete nextMeta.vMaterial;
      }
      return {
        ...prev,
        flangeType: fresh.flangeType,
        meta: nextMeta,
        params: {
          ...fresh.params,
          thickness: prev.params.thickness ?? fresh.params.thickness,
        },
      };
    });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0B0E14] text-slate-100">
      {/* Toolbar Vẽ Hàng Loạt */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#111720] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-white">
              Vẽ Hàng Loạt
            </h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-sky-300 tabular-nums">
              {items.length} mục · {totalUnits} chi tiết
            </span>
          </div>

          {/* Nút + Thêm dòng dạng menu 2 nhóm (10 sản phẩm) */}
          <div ref={addMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAddDropdownOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs hover:bg-sky-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm dòng</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {addDropdownOpen && (
              <div className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-slate-700 bg-[#111720] p-2 shadow-2xl">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                  Hệ Bích
                </div>
                <div className="grid grid-cols-2 gap-1 mb-2">
                  {FLANGE_GROUP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onAddPreset(p.id);
                        setAddDropdownOpen(false);
                      }}
                      className="rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:border-sky-500 hover:bg-sky-950/60"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="border-t border-slate-800 px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Tai Treo
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {ACCESSORY_GROUP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onAddPreset(p.id);
                        setAddDropdownOpen(false);
                      }}
                      className="rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:border-emerald-500 hover:bg-emerald-950/50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {onOpenTemplates && (
            <button
              type="button"
              onClick={onOpenTemplates}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-amber-950/50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/70"
              title="Mở Mẫu hay dùng để thêm nhanh nhiều mục cùng quy cách"
            >
              <Bookmark className="h-3.5 w-3.5 text-amber-300" />
              <span>+ Từ mẫu</span>
            </button>
          )}

          {/* Nhập file Excel thật (.xlsx, .xls, .csv) */}
          <div className="inline-flex items-center overflow-hidden rounded-md border border-emerald-500/60 bg-emerald-950/50">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              onChange={handleExcelFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => excelInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-900/70 disabled:opacity-50"
              title="Nhập trực tiếp từ file Excel (.xlsx, .xls, .csv)"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>{importing ? 'Đang nhập...' : 'Nhập Excel'}</span>
            </button>
            <select
              value={excelMode}
              onChange={(e) => setExcelMode(e.target.value as 'append' | 'replace')}
              aria-label="Chế độ nhập Excel"
              className="border-l border-emerald-500/40 bg-slate-900/90 px-1.5 py-1.5 text-[10px] font-medium text-emerald-300 focus:outline-none"
            >
              <option value="append">+ Nối tiếp</option>
              <option value="replace">Thay bảng</option>
            </select>
          </div>
        </div>

        {/* Cụm xóa & xuất DXF / PDF (bắt buộc qua Modal xem trước) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() =>
              setConfirmDelete({ mode: 'selected', count: selectedIds.length })
            }
            className="inline-flex items-center gap-1 rounded-md border border-red-500/60 bg-red-950/60 px-2.5 py-1.5 text-[11px] font-medium text-red-200 hover:bg-red-900/70 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Xóa mục đã chọn ({selectedIds.length})
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setConfirmDelete({ mode: 'all', count: items.length })}
            className="inline-flex items-center gap-1 rounded-md border border-rose-500/60 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-900/70 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Xóa hết
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onOpenDxfBatch}
            className="inline-flex items-center gap-1.5 rounded-md border border-yellow-500/60 bg-yellow-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-yellow-200 hover:bg-yellow-500/25 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Xem &amp; Tải DXF ({items.length})
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onOpenPdfBatch}
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            Xem &amp; Xuất PDF ({items.length})
          </button>
        </div>
      </div>

      {/* Thanh sửa hàng loạt khi chọn >= 1 dòng */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-sky-500/30 bg-sky-950/30 px-3 py-1.5 text-[11px]">
          <span className="font-semibold text-sky-300">
            Đang chọn {selectedIds.length} mục:
          </span>

          <div className="inline-flex items-center gap-1">
            <input
              type="text"
              value={bulkLsx}
              onChange={(e) => setBulkLsx(e.target.value)}
              placeholder="Mã LSX"
              className="w-20 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-white"
            />
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) => ({
                  ...it,
                  meta: { ...it.meta, lsx: bulkLsx.trim() },
                }))
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán LSX
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <NumericDraftInput
              value={bulkThickness}
              min={0.5}
              max={20}
              onCommit={(v) => v !== null && setBulkThickness(v)}
              className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center text-[11px] text-white tabular-nums"
            />
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) => ({
                  ...it,
                  params: { ...it.params, thickness: bulkThickness },
                }))
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán Độ Dày
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <NumericDraftInput
              value={bulkQty}
              min={1}
              max={9999}
              onCommit={(v) => v !== null && setBulkQty(Math.max(1, Math.round(v)))}
              className="w-14 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center text-[11px] text-white tabular-nums"
            />
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) => ({
                  ...it,
                  meta: { ...it.meta, quantity: bulkQty },
                }))
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán SL
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <select
              value={bulkOrientation}
              onChange={(e) => setBulkOrientation(e.target.value as FlangeOrientation)}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-white"
            >
              <option value="outward">Quay Ngoài</option>
              <option value="inward">Quay Trong</option>
            </select>
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) =>
                  isRectFlangeId(it.flangeType)
                    ? { ...it, params: { ...(it.params as BichVParams), orientation: bulkOrientation } }
                    : it,
                )
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán Quay
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <select
              value={bulkDuct}
              onChange={(e) => setBulkDuct(e.target.value as DuctType)}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-white"
            >
              <option value="normal">Thường</option>
              <option value="EI-30">EI-30</option>
              <option value="EI-45">EI-45</option>
              <option value="EI-60">EI-60</option>
              <option value="EI-120">EI-120</option>
            </select>
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) =>
                  it.flangeType === 'bich-v-vuong' || it.flangeType === 'bich-v-tuy-chon'
                    ? { ...it, params: { ...(it.params as BichVParams), ductType: bulkDuct } }
                    : it,
                )
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán Hệ bích
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <select
              value={bulkConn}
              onChange={(e) => setBulkConn(e.target.value as 'weld' | 'rivet')}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-white"
            >
              <option value="weld">Hàn</option>
              <option value="rivet">
                Tán đinh (Ø{formatCleanNumber(globalSettings.holes.rivetDiameter)})
              </option>
            </select>
            <button
              type="button"
              onClick={() =>
                onBulkUpdate(selectedIds, (it) =>
                  isRectFlangeId(it.flangeType)
                    ? {
                        ...it,
                        params: {
                          ...(it.params as BichVParams),
                          rivet: { ...(it.params as BichVParams).rivet, mode: bulkConn },
                        },
                      }
                    : it,
                )
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Gán Gia Công
            </button>
          </div>
        </div>
      )}

      {/* Bảng 17 cột */}
      <div className="flex-1 overflow-auto">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="max-w-md rounded-2xl border border-slate-800 bg-[#111720] p-6 shadow-xl">
              <Layers className="mx-auto mb-3 h-9 w-9 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Danh sách Vẽ Hàng Loạt đang trống (0 mục)
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Chọn thông số vẽ ở cột trái rồi bấm <span className="font-semibold text-sky-300">Lưu vẽ hàng loạt</span>, hoặc bấm <span className="font-semibold text-emerald-300">+ Thêm dòng</span> / <span className="font-semibold text-emerald-300">Nhập Excel</span> ở thanh công cụ phía trên.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onAddPreset('v4')}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm nhanh V4
                </button>
                {onOpenTemplates && (
                  <button
                    type="button"
                    onClick={onOpenTemplates}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/60 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900"
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    + Từ mẫu
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/60 bg-emerald-950/60 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Nhập Excel (.xlsx/.csv)
                </button>
              </div>
            </div>
          </div>
        ) : (
          <table className="w-full min-w-[1720px] border-collapse text-left text-[11px]">
            <thead className="sticky top-0 z-20 border-b border-slate-800 bg-[#111720] text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
              <tr>
                <th className="sticky left-0 z-30 w-14 border-r border-slate-800 bg-[#111720] px-2 py-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      className="accent-sky-500"
                      aria-label="Chọn tất cả"
                    />
                    <span>#</span>
                  </label>
                </th>
                <th className="w-20 px-1.5 py-2">LSX</th>
                <th className="w-16 px-1.5 py-2">Số mục</th>
                <th className="w-32 px-1.5 py-2">Sản phẩm</th>
                <th className="w-24 px-1.5 py-2">Chiều quay</th>
                <th className="w-24 px-1.5 py-2">Hệ bích</th>
                <th className="w-28 px-1.5 py-2">Cạnh / Dáng</th>
                <th className="w-16 px-1.5 py-2">Độ Dày</th>
                <th className="w-28 px-1.5 py-2">Vật Liệu V</th>
                <th className="w-36 px-1.5 py-2">L×W / Ø / Tai</th>
                <th className="w-14 px-1.5 py-2">SL</th>
                <th className="w-32 px-1.5 py-2">Lỗ thân</th>
                <th className="w-24 px-1.5 py-2">Lỗ góc</th>
                <th className="w-28 px-1.5 py-2">Lỗ tùy chọn</th>
                <th className="w-24 px-1.5 py-2">Cạnh phủ</th>
                <th className="w-24 px-1.5 py-2">Chia đoạn</th>
                <th className="w-24 px-1.5 py-2">Gia Công</th>
                <th className="min-w-[140px] px-1.5 py-2">Ghi chú</th>
                <th className="sticky right-0 z-30 w-28 border-l border-slate-800 bg-[#111720] px-2 py-2 text-center">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {items.map((item, idx) => {
                const checked = selectedIds.includes(item.id);
                const isEditingRow = editingItemId === item.id;
                const isRect = isRectFlangeId(item.flangeType);
                const isAcc = isAccessoryId(item.flangeType);
                const presetId = getProductPresetFromItem(item);

                const rp = isRect ? (item.params as BichVParams) : null;
                const up = item.flangeType === 'bich-u-vuong' ? (item.params as BichUParams) : null;
                const cp = item.flangeType === 'vanh-v-tron' ? (item.params as VanhVTronParams) : null;
                const tv = item.flangeType === 'tai-treo-v' ? (item.params as TaiTreoVParams) : null;
                const tu = item.flangeType === 'tai-treo-u' ? (item.params as TaiTreoUParams) : null;
                const ttc =
                  item.flangeType === 'tai-treo-tuy-chon'
                    ? (item.params as TaiTreoTuyChonParams)
                    : null;

                return (
                  <tr
                    key={item.id}
                    className={`transition-colors ${
                      isEditingRow
                        ? 'bg-sky-950/35'
                        : checked
                          ? 'bg-slate-800/60'
                          : 'bg-[#0D1117] hover:bg-slate-900/70'
                    }`}
                  >
                    {/* 1. # */}
                    <td className="sticky left-0 z-10 border-r border-slate-800 bg-inherit px-2 py-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-medium text-slate-300">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRow(item.id)}
                          className="accent-sky-500"
                        />
                        <span>{idx + 1}</span>
                      </label>
                    </td>

                    {/* 2. LSX */}
                    <td className="px-1.5 py-1.5">
                      <input
                        type="text"
                        value={item.meta.lsx ?? ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            meta: { ...prev.meta, lsx: e.target.value },
                          }))
                        }
                        placeholder="LSX"
                        className={CELL_INPUT}
                      />
                    </td>

                    {/* 3. Số mục */}
                    <td className="px-1.5 py-1.5">
                      <input
                        type="text"
                        value={item.meta.itemNo}
                        onChange={(e) =>
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            meta: { ...prev.meta, itemNo: e.target.value },
                          }))
                        }
                        placeholder={String(idx + 1)}
                        className={CELL_INPUT}
                      />
                    </td>

                    {/* 4. Sản phẩm (10 lựa chọn) */}
                    <td className="px-1.5 py-1.5">
                      <select
                        value={presetId}
                        onChange={(e) =>
                          handleProductSwitch(item, e.target.value as ProductAddPresetId)
                        }
                        aria-label="Sản phẩm"
                        className={CELL_SELECT}
                      >
                        {ALL_PRODUCT_PRESETS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <div className="mt-0.5 truncate text-[9.5px] text-slate-500">
                        {getProductDisplayLabel(item.flangeType, item.params)}
                      </div>
                    </td>

                    {/* 5. Chiều quay */}
                    <td className="px-1.5 py-1.5">
                      {rp ? (
                        <select
                          value={rp.orientation}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as BichVParams),
                                orientation: e.target.value as FlangeOrientation,
                              },
                            }))
                          }
                          className={CELL_SELECT}
                        >
                          <option value="outward">Quay Ngoài</option>
                          <option value="inward">Quay Trong</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 6. Hệ bích */}
                    <td className="px-1.5 py-1.5">
                      {rp &&
                      (item.flangeType === 'bich-v-vuong' ||
                        item.flangeType === 'bich-v-tuy-chon') ? (
                        <select
                          value={rp.ductType}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as BichVParams),
                                ductType: e.target.value as DuctType,
                              },
                            }))
                          }
                          className={CELL_SELECT}
                        >
                          <option value="normal">Thường</option>
                          <option value="EI-30">EI-30</option>
                          <option value="EI-45">EI-45</option>
                          <option value="EI-60">EI-60</option>
                          <option value="EI-120">EI-120</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 7. Cạnh / Dáng */}
                    <td className="px-1.5 py-1.5">
                      {item.flangeType === 'bich-v-vuong' && rp && (
                        <span className="font-medium text-slate-200 tabular-nums">
                          {rp.wingA}×{rp.wingB}
                        </span>
                      )}
                      {item.flangeType === 'bich-v8' && (
                        <span className="font-medium text-slate-200 tabular-nums">80×30</span>
                      )}
                      {item.flangeType === 'bich-v-tuy-chon' && rp && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={rp.wingA}
                            min={15}
                            max={150}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), wingA: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                          <span className="text-slate-500">×</span>
                          <NumericDraftInput
                            value={rp.wingB}
                            min={15}
                            max={150}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), wingB: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                        </div>
                      )}
                      {up && (
                        <div className="space-y-1">
                          <div className="flex items-center gap-0.5 text-[10px]">
                            <span>{up.wingA}×{up.wingB}×</span>
                            <NumericDraftInput
                              value={up.lipG}
                              min={4}
                              max={40}
                              onCommit={(v) =>
                                v !== null &&
                                onUpdateItem(item.id, (prev) => ({
                                  ...prev,
                                  params: { ...(prev.params as BichUParams), lipG: v },
                                }))
                              }
                              className="w-10 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-center text-[10px] font-medium text-white"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: {
                                  ...(prev.params as BichUParams),
                                  closedCorners: !(prev.params as BichUParams).closedCorners,
                                },
                              }))
                            }
                            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-300"
                          >
                            {up.closedCorners ? 'Kín góc' : 'Hở góc'}
                          </button>
                        </div>
                      )}
                      {cp && (
                        <span className="font-medium text-sky-300">{cp.segments} mảnh</span>
                      )}
                      {(tv || tu) && (
                        <span className="text-slate-400">
                          {tv ? '1 chấn V' : '2 chấn U'}
                        </span>
                      )}
                      {ttc && (
                        <select
                          value={ttc.baseShape}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as TaiTreoTuyChonParams),
                                baseShape: e.target.value as 'v' | 'u',
                              },
                            }))
                          }
                          className={CELL_SELECT}
                        >
                          <option value="v">Dáng V</option>
                          <option value="u">Dáng U</option>
                        </select>
                      )}
                    </td>

                    {/* 8. Độ Dày */}
                    <td className="px-1.5 py-1.5">
                      <NumericDraftInput
                        value={item.params.thickness}
                        min={0.5}
                        max={20}
                        onCommit={(v) =>
                          v !== null &&
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            params: { ...prev.params, thickness: v },
                          }))
                        }
                        className={CELL_INPUT}
                      />
                    </td>

                    {/* 8b. Vật Liệu V (chỉ nhóm Bích V & Vành V tròn) */}
                    <td className="px-1.5 py-1.5">
                      {isVMaterialFlangeType(item.flangeType) ? (
                        <select
                          value={item.meta.vMaterial ?? 'default'}
                          onChange={(e) => {
                            const v = e.target.value as VMaterial;
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              meta: {
                                ...prev.meta,
                                vMaterial: v === 'default' ? undefined : v,
                              },
                            }));
                          }}
                          aria-label="Vật Liệu V"
                          className={CELL_SELECT}
                        >
                          {V_MATERIAL_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 9. L×W / Ø / Tai */}
                    <td className="px-1.5 py-1.5">
                      {rp && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={rp.L}
                            min={80}
                            max={12000}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), L: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                          <span className="text-slate-500">×</span>
                          <NumericDraftInput
                            value={rp.W}
                            min={80}
                            max={12000}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), W: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                        </div>
                      )}
                      {cp && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={cp.dIn}
                            min={50}
                            max={5000}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as VanhVTronParams), dIn: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                          <span className="text-slate-500">/</span>
                          <NumericDraftInput
                            value={cp.rimWidth}
                            min={15}
                            max={200}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as VanhVTronParams), rimWidth: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                        </div>
                      )}
                      {(tv || tu || ttc) && (
                        <div className="grid grid-cols-2 gap-1">
                          <NumericDraftInput
                            value={(tv ?? tu ?? ttc)!.L1}
                            min={10}
                            max={500}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as TaiTreoVParams), L1: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                          <NumericDraftInput
                            value={(tv ?? tu ?? ttc)!.W}
                            min={12}
                            max={300}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as TaiTreoVParams), W: v },
                              }))
                            }
                            className={CELL_INPUT}
                          />
                        </div>
                      )}
                    </td>

                    {/* 10. SL */}
                    <td className="px-1.5 py-1.5">
                      <NumericDraftInput
                        value={item.meta.quantity}
                        min={1}
                        max={9999}
                        onCommit={(v) =>
                          v !== null &&
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            meta: { ...prev.meta, quantity: Math.max(1, Math.round(v)) },
                          }))
                        }
                        className={CELL_INPUT}
                      />
                    </td>

                    {/* 11. Lỗ thân */}
                    <td className="px-1.5 py-1.5">
                      {rp && (
                        <div className="space-y-1">
                          <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-medium">
                            <input
                              type="checkbox"
                              checked={rp.holes.enabled}
                              onChange={(e) =>
                                onUpdateItem(item.id, (prev) => ({
                                  ...prev,
                                  params: {
                                    ...(prev.params as BichVParams),
                                    holes: {
                                      ...(prev.params as BichVParams).holes,
                                      enabled: e.target.checked,
                                    },
                                  },
                                }))
                              }
                              className="accent-sky-500"
                            />
                            <span>
                              {rp.holes.enabled
                                ? formatHoleSpecShort(rp.holes.bodyHole)
                                : 'Không lỗ'}
                            </span>
                          </label>
                          {rp.holes.enabled && (() => {
                            const curVal =
                              rp.holes.bodyHole.shape === 'oval'
                                ? `oval:${rp.holes.bodyHole.ovalWidth}x${rp.holes.bodyHole.ovalLength}`
                                : `round:${rp.holes.bodyHole.diameter}`;
                            const eusVal = `oval:${eusOval.ovalWidth}x${eusOval.ovalLength}`;
                            const presetVals = new Set([eusVal, 'round:10', 'round:12', 'round:14']);
                            return (
                              <select
                                value={curVal}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val.startsWith('oval:')) {
                                    const [w, l] = val.replace('oval:', '').split('x').map(Number);
                                    if (Number.isFinite(w) && Number.isFinite(l) && w >= 2 && l >= w) {
                                      onUpdateItem(item.id, (prev) => {
                                        const prevR = prev.params as BichVParams;
                                        const nextBody = {
                                          ...prevR.holes.bodyHole,
                                          shape: 'oval' as const,
                                          ovalWidth: w,
                                          ovalLength: l,
                                        };
                                        return {
                                          ...prev,
                                          params: {
                                            ...prevR,
                                            holes: {
                                              ...prevR.holes,
                                              bodyHole: nextBody,
                                              cornerHole: prevR.holes.independentCornerHoles
                                                ? prevR.holes.cornerHole
                                                : { ...nextBody },
                                            },
                                          },
                                        };
                                      });
                                    }
                                  } else {
                                    const d = Number(val.replace('round:', ''));
                                    if (Number.isFinite(d) && d >= 2) {
                                      onUpdateItem(item.id, (prev) => {
                                        const prevR = prev.params as BichVParams;
                                        const nextBody = {
                                          ...prevR.holes.bodyHole,
                                          shape: 'round' as const,
                                          diameter: d,
                                        };
                                        return {
                                          ...prev,
                                          params: {
                                            ...prevR,
                                            holes: {
                                              ...prevR.holes,
                                              bodyHole: nextBody,
                                              cornerHole: prevR.holes.independentCornerHoles
                                                ? prevR.holes.cornerHole
                                                : { ...nextBody },
                                            },
                                          },
                                        };
                                      });
                                    }
                                  }
                                }}
                                className={CELL_SELECT}
                              >
                                <option value={eusVal}>
                                  Tiêu chuẩn EUS ({formatCleanNumber(eusOval.ovalWidth)}×{formatCleanNumber(eusOval.ovalLength)})
                                </option>
                                <option value="round:10">Tròn Ø10</option>
                                <option value="round:12">Tròn Ø12</option>
                                <option value="round:14">Tròn Ø14</option>
                                {!presetVals.has(curVal) && (
                                  <option value={curVal}>
                                    {formatHoleSpecShort(rp.holes.bodyHole)}
                                  </option>
                                )}
                              </select>
                            );
                          })()}
                        </div>
                      )}
                      {cp && (
                        <span className="text-[10.5px] font-semibold text-slate-200">
                          {cp.holesEnabled ? formatHoleSpecShort(cp.holeSpec) : 'Không lỗ'}
                        </span>
                      )}
                      {isAcc && (() => {
                        const acc = tv ?? tu ?? ttc;
                        return (
                          <span className="text-[10.5px] font-semibold text-slate-200">
                            {acc && acc.holesEnabled
                              ? formatHoleSpecShort(acc.holeSpec)
                              : 'Không lỗ'}
                          </span>
                        );
                      })()}
                    </td>

                    {/* 12. Lỗ góc */}
                    <td className="px-1.5 py-1.5">
                      {rp ? (
                        <select
                          value={
                            rp.holes.cornerHolesOnly
                              ? 'corner-only'
                              : rp.holes.skipCornerHoles
                                ? 'skip'
                                : rp.holes.independentCornerHoles
                                  ? 'indep'
                                  : 'same'
                          }
                          onChange={(e) => {
                            const v = e.target.value;
                            onUpdateItem(item.id, (prev) => {
                              const b = prev.params as BichVParams;
                              return {
                                ...prev,
                                params: {
                                  ...b,
                                  holes: {
                                    ...b.holes,
                                    cornerHolesOnly: v === 'corner-only',
                                    skipCornerHoles: v === 'skip',
                                    independentCornerHoles: v === 'indep',
                                    mode: v === 'corner-only' ? 'standard' : b.holes.mode,
                                    cornerHole:
                                      v === 'indep'
                                        ? { ...(b.holes.cornerHole ?? DEFAULT_OVAL_HOLE) }
                                        : { ...b.holes.bodyHole },
                                  },
                                },
                              };
                            });
                          }}
                          className={CELL_SELECT}
                        >
                          <option value="same">Chung thân</option>
                          <option value="indep">4 góc riêng</option>
                          <option value="skip">Bỏ 4 góc</option>
                          <option value="corner-only">Chỉ có lỗ góc</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 13. Lỗ tùy chọn */}
                    <td className="px-1.5 py-1.5">
                      {rp &&
                        (rp.holes.cornerHolesOnly ? (
                          <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                            Chỉ có lỗ góc
                          </span>
                        ) : (
                          <select
                            value={rp.holes.mode}
                            onChange={(e) =>
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: {
                                  ...(prev.params as BichVParams),
                                  holes: {
                                    ...(prev.params as BichVParams).holes,
                                    cornerHolesOnly: false,
                                    mode: e.target.value as HoleMode,
                                  },
                                },
                              }))
                            }
                            className={CELL_SELECT}
                          >
                            <option value="standard">Tiêu chuẩn</option>
                            <option value="custom">Theo yêu cầu</option>
                            <option value="center-one">1 lỗ giữa</option>
                          </select>
                        ))}
                      {cp && (
                        <span className="text-[10.5px] text-slate-300">
                          {cp.holeCount ? `${cp.holeCount} lỗ` : 'Tự chia'}
                        </span>
                      )}
                      {ttc && (
                        <span className="inline-flex items-center rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          {ttc.tailRivets.count}×Ø{formatCleanNumber(ttc.tailRivets.diameter)}
                        </span>
                      )}
                      {(tv || tu) && (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 14. Cạnh phủ */}
                    <td className="px-1.5 py-1.5">
                      {rp ? (
                        <select
                          value={rp.swapOuterBars ? 'swap' : (rp.outerBarMode ?? 'auto')}
                          onChange={(e) => {
                            const val = e.target.value;
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as BichVParams),
                                outerBarMode:
                                  val === 'swap' ? 'auto' : (val as OuterBarMode),
                                swapOuterBars: val === 'swap',
                              },
                            }));
                          }}
                          className={CELL_SELECT}
                        >
                          <option value="auto">Tự động</option>
                          <option value="long">Dài phủ</option>
                          <option value="short">Ngắn phủ</option>
                          <option value="swap">Đảo phủ</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 15. Chia đoạn */}
                    <td className="px-1.5 py-1.5">
                      {rp && (
                        <div className="flex items-center gap-1">
                          <select
                            value={rp.moduleSplit?.count ?? 1}
                            onChange={(e) => {
                              const cnt = Number(e.target.value);
                              onUpdateItem(item.id, (prev) => {
                                const b = prev.params as BichVParams;
                                return {
                                  ...prev,
                                  params: {
                                    ...b,
                                    moduleSplit: {
                                      ...(b.moduleSplit ?? {
                                        count: 1,
                                        customLengths: [],
                                        countW: 1,
                                        customLengthsW: [],
                                      }),
                                      count: cnt,
                                      customLengths: [],
                                    },
                                  },
                                };
                              });
                            }}
                            className={CELL_SELECT}
                          >
                            <option value={1}>Không chia</option>
                            <option value={2}>L:2</option>
                            <option value={3}>L:3</option>
                            <option value={4}>L:4</option>
                          </select>
                          {item.flangeType === 'bich-v-tuy-chon' && (
                            <select
                              value={rp.moduleSplit?.countW ?? 1}
                              onChange={(e) => {
                                const cntW = Number(e.target.value);
                                onUpdateItem(item.id, (prev) => {
                                  const b = prev.params as BichVParams;
                                  return {
                                    ...prev,
                                    params: {
                                      ...b,
                                      moduleSplit: {
                                        ...(b.moduleSplit ?? {
                                          count: 1,
                                          customLengths: [],
                                          countW: 1,
                                          customLengthsW: [],
                                        }),
                                        countW: cntW,
                                        customLengthsW: [],
                                      },
                                    },
                                  };
                                });
                              }}
                              className={CELL_SELECT}
                            >
                              <option value={1}>W:1</option>
                              <option value={2}>W:2</option>
                              <option value={3}>W:3</option>
                              <option value={4}>W:4</option>
                            </select>
                          )}
                        </div>
                      )}
                      {cp && (
                        <select
                          value={cp.segments}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as VanhVTronParams),
                                segments: Number(e.target.value) as 1 | 2 | 3 | 4,
                              },
                            }))
                          }
                          className={CELL_SELECT}
                        >
                          <option value={1}>Không chia</option>
                          <option value={2}>2 mảnh</option>
                          <option value={3}>3 mảnh</option>
                          <option value={4}>4 mảnh</option>
                        </select>
                      )}
                      {isAcc && (
                        <span className="block text-center text-slate-500">Không chia</span>
                      )}
                    </td>

                    {/* 16. Gia Công */}
                    <td className="px-1.5 py-1.5">
                      {rp ? (
                        <select
                          value={rp.rivet?.mode ?? 'weld'}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => {
                              const b = prev.params as BichVParams;
                              return {
                                ...prev,
                                params: {
                                  ...b,
                                  rivet: {
                                    ...b.rivet,
                                    mode: e.target.value as 'weld' | 'rivet',
                                  },
                                },
                              };
                            })
                          }
                          className={CELL_SELECT}
                        >
                          <option value="weld">Hàn</option>
                          <option value="rivet">
                            Tán đinh (Ø{formatCleanNumber(rp.rivet?.diameter ?? globalSettings.holes.rivetDiameter)})
                          </option>
                        </select>
                      ) : cp ? (
                        <span className="text-[10.5px] font-semibold text-slate-300">
                          {cp.segments === 1 ? 'Cắt nguyên' : 'Khớp Lego'}
                        </span>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 17. Ghi chú (đồng bộ 2 chiều với Ghi chú thêm cột trái) */}
                    <td className="px-1.5 py-1.5">
                      <input
                        type="text"
                        value={item.meta.note ?? ''}
                        onChange={(e) =>
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            meta: { ...prev.meta, note: e.target.value },
                          }))
                        }
                        placeholder="Ghi chú..."
                        className={CELL_INPUT}
                      />
                    </td>

                    {/* Thao tác */}
                    <td className="sticky right-0 z-10 border-l border-slate-800 bg-inherit px-2 py-1.5">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditItem(item.id)}
                          className={`rounded p-1 transition-colors ${
                            isEditingRow
                              ? 'bg-sky-600 text-white'
                              : 'text-sky-300 hover:bg-sky-500/20'
                          }`}
                          title="Mở mục này trên Bản Vẽ để sửa chi tiết"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {onSaveItemAsTemplate && (
                          <button
                            type="button"
                            onClick={() => onSaveItemAsTemplate(item)}
                            className="rounded p-1 text-amber-300 hover:bg-amber-500/20"
                            title="Lưu quy cách dòng này làm Mẫu hay dùng"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDuplicate(item.id)}
                          className="rounded p-1 text-slate-300 hover:bg-slate-700"
                          title="Nhân bản dòng này"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(item.id)}
                          className="rounded p-1 text-red-400 hover:bg-red-500/20"
                          title="Xóa dòng"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Hộp thoại xác nhận Xóa mục đã chọn / Xóa hết */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa mục"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-700 bg-[#151A22] p-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">
              {confirmDelete.mode === 'all'
                ? 'Xác nhận xóa toàn bộ danh sách?'
                : `Xác nhận xóa ${confirmDelete.count} mục đã chọn?`}
            </h3>
            <p className="mt-1.5 text-xs text-slate-300">
              {confirmDelete.mode === 'all'
                ? `Thao tác này sẽ xóa toàn bộ ${confirmDelete.count} mục trong Vẽ Hàng Loạt và không thể hoàn tác.`
                : `Thao tác này sẽ xóa ${confirmDelete.count} mục đã đánh dấu khỏi Vẽ Hàng Loạt và không thể hoàn tác.`}
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDelete.mode === 'all') {
                    onRemoveMany(items.map((it) => it.id));
                  } else {
                    onRemoveMany(selectedIds);
                  }
                  setSelectedIds([]);
                  setConfirmDelete(null);
                }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
              >
                {confirmDelete.mode === 'all' ? 'Xóa hết' : `Xóa (${confirmDelete.count})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Bảo đảm import DEFAULT_MARK_CONFIG không bị unused nếu cần tham chiếu sau
export { DEFAULT_MARK_CONFIG };
