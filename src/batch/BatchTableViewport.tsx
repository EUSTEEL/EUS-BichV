import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { NumericDraftInput } from '../core/components/NumericDraftInput';
import {
  DEFAULT_GLOBAL_SETTINGS,
  getDynamicOvalPresets,
  getDynamicRoundPresets,
} from '../core/globalSettings';
import {
  DEFAULT_OVAL_HOLE,
  DEFAULT_ROUND_HOLE,
  formatCleanNumber,
} from '../core/holeDistribution';
import { isRectFlangeId } from '../core/thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ConnectionMode,
  DuctType,
  FlangeOrientation,
  GlobalSettings,
  HoleMode,
  HoleSpec,
  OuterBarMode,
  Phase1FlangeId,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../core/types';
import { ExcelPasteModal } from './ExcelPasteModal';
import { exportExcelTemplateFile } from './excelTemplateExporter';

interface BatchTableViewportProps {
  items: BatchFlangeItem[];
  activeId: string | null;
  defaultLsx: string;
  globalSettings?: GlobalSettings;
  createDefaultParamsForType: (type: Phase1FlangeId) => AnyFlangeParams;
  onUpdateItems: (updater: (prev: BatchFlangeItem[]) => BatchFlangeItem[]) => void;
  onSelectAndInspect: (id: string) => void;
  onAdd: (type: Phase1FlangeId) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBulkImport: (items: BatchFlangeItem[], mode: 'append' | 'replace') => void;
  onExportBatchDxf: () => void;
  onExportBatchPdf: () => void;
  onStartNewDraft?: () => void;
  onNotify?: (msg: string) => void;
}

const TYPE_OPTIONS: Array<{ id: Phase1FlangeId; label: string; group: 'flange' | 'accessory' }> = [
  { id: 'bich-v-vuong', label: 'V Chuẩn', group: 'flange' },
  { id: 'bich-v8', label: 'V8', group: 'flange' },
  { id: 'bich-u-vuong', label: 'Bích U', group: 'flange' },
  { id: 'vanh-v-tron', label: 'Vành Tròn', group: 'flange' },
  { id: 'bich-v-tuy-chon', label: 'V Tự Chọn', group: 'flange' },
  { id: 'tai-treo-v', label: 'Tai V', group: 'accessory' },
  { id: 'tai-treo-u', label: 'Tai U', group: 'accessory' },
];

const DUCT_OPTIONS: Array<{ id: DuctType; label: string }> = [
  { id: 'normal', label: 'Thường' },
  { id: 'EI-30', label: 'EI-30' },
  { id: 'EI-45', label: 'EI-45' },
  { id: 'EI-60', label: 'EI-60' },
  { id: 'EI-120', label: 'EI-120' },
];

type HolePresetKey =
  | 'off'
  | 'oval-D8'
  | 'oval-D10'
  | 'oval-D12'
  | 'round-D8'
  | 'round-D10'
  | 'round-D12'
  | 'custom';

function getHolePresetKey(
  enabled: boolean,
  spec: HoleSpec,
  settings: GlobalSettings,
): HolePresetKey {
  if (!enabled) return 'off';
  const ov = settings.holes.ovalSizes;
  const rd = settings.holes.roundSizes;
  if (spec.shape === 'oval') {
    if (Math.abs(spec.ovalWidth - ov.D8.width) < 1e-4 && Math.abs(spec.ovalLength - ov.D8.length) < 1e-4) {
      return 'oval-D8';
    }
    if (Math.abs(spec.ovalWidth - ov.D10.width) < 1e-4 && Math.abs(spec.ovalLength - ov.D10.length) < 1e-4) {
      return 'oval-D10';
    }
    if (Math.abs(spec.ovalWidth - ov.D12.width) < 1e-4 && Math.abs(spec.ovalLength - ov.D12.length) < 1e-4) {
      return 'oval-D12';
    }
    return 'custom';
  }
  if (Math.abs(spec.diameter - rd.D8) < 1e-4) return 'round-D8';
  if (Math.abs(spec.diameter - rd.D10) < 1e-4) return 'round-D10';
  if (Math.abs(spec.diameter - rd.D12) < 1e-4) return 'round-D12';
  return 'custom';
}

function holePresetToSpec(
  key: Exclude<HolePresetKey, 'off' | 'custom'>,
  settings: GlobalSettings,
): HoleSpec {
  const ov = settings.holes.ovalSizes;
  const rd = settings.holes.roundSizes;
  switch (key) {
    case 'oval-D8':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: ov.D8.width, ovalLength: ov.D8.length };
    case 'oval-D10':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: ov.D10.width, ovalLength: ov.D10.length };
    case 'oval-D12':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: ov.D12.width, ovalLength: ov.D12.length };
    case 'round-D8':
      return { ...DEFAULT_ROUND_HOLE, diameter: rd.D8 };
    case 'round-D10':
      return { ...DEFAULT_ROUND_HOLE, diameter: rd.D10 };
    case 'round-D12':
      return { ...DEFAULT_ROUND_HOLE, diameter: rd.D12 };
  }
}

function applyHoleChoiceToItem(
  item: BatchFlangeItem,
  key: Exclude<HolePresetKey, 'custom'>,
  settings: GlobalSettings,
): BatchFlangeItem {
  const enabled = key !== 'off';
  const spec = key === 'off' ? null : holePresetToSpec(key, settings);

  if (isRectFlangeId(item.flangeType)) {
    const p = item.params as BichVParams;
    return {
      ...item,
      params: {
        ...p,
        holes: {
          ...p.holes,
          enabled,
          ...(spec
            ? {
                bodyHole: { ...p.holes.bodyHole, ...spec },
                cornerHole: p.holes.independentCornerHoles
                  ? p.holes.cornerHole
                  : { ...p.holes.bodyHole, ...spec },
              }
            : {}),
        },
      },
    };
  }
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return {
      ...item,
      params: {
        ...p,
        holesEnabled: enabled,
        ...(spec ? { holeSpec: { ...p.holeSpec, ...spec } } : {}),
      },
    };
  }
  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return {
      ...item,
      params: {
        ...p,
        holesEnabled: enabled,
        ...(spec ? { holeSpec: { ...p.holeSpec, ...spec } } : {}),
      },
    };
  }
  const p = item.params as TaiTreoUParams;
  return {
    ...item,
    params: {
      ...p,
      holesEnabled: enabled,
      ...(spec ? { holeSpec: { ...p.holeSpec, ...spec } } : {}),
    },
  };
}

function getItemHoleInfo(item: BatchFlangeItem): { enabled: boolean; spec: HoleSpec } {
  if (isRectFlangeId(item.flangeType)) {
    const p = item.params as BichVParams;
    return { enabled: p.holes.enabled, spec: p.holes.bodyHole };
  }
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return { enabled: p.holesEnabled !== false, spec: p.holeSpec };
  }
  const p = item.params as TaiTreoVParams | TaiTreoUParams;
  return { enabled: p.holesEnabled !== false, spec: p.holeSpec };
}

const DisabledCell: React.FC = () => (
  <div className="flex h-7 items-center justify-center rounded bg-slate-100/80 text-[11px] font-medium text-slate-300 select-none">
    —
  </div>
);

export const BatchTableViewport: React.FC<BatchTableViewportProps> = ({
  items,
  activeId,
  defaultLsx,
  globalSettings = DEFAULT_GLOBAL_SETTINGS,
  createDefaultParamsForType,
  onUpdateItems,
  onSelectAndInspect,
  onAdd,
  onDuplicate,
  onDelete,
  onBulkImport,
  onExportBatchDxf,
  onExportBatchPdf,
  onStartNewDraft,
  onNotify,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pasteOpen, setPasteOpen] = useState(false);
  const [addType, setAddType] = useState<Phase1FlangeId>('bich-v-vuong');
  const [bulkLsx, setBulkLsx] = useState('');
  const [openSpecialId, setOpenSpecialId] = useState<string | null>(null);
  const [openCustomHoleId, setOpenCustomHoleId] = useState<string | null>(null);

  const dynamicOvalPresets = useMemo(
    () => getDynamicOvalPresets(globalSettings),
    [globalSettings],
  );
  const dynamicRoundPresets = useMemo(
    () => getDynamicRoundPresets(globalSettings),
    [globalSettings],
  );

  const validSelectedIds = useMemo(() => {
    const existing = new Set(items.map((it) => it.id));
    const filtered = new Set<string>();
    selectedIds.forEach((id) => {
      if (existing.has(id)) filtered.add(id);
    });
    return filtered;
  }, [items, selectedIds]);

  const allChecked = items.length > 0 && validSelectedIds.size === items.length;

  const lsxSet = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? defaultLsx).trim();
      if (code) s.add(code);
    });
    return Array.from(s);
  }, [items, defaultLsx]);

  const totalSets = useMemo(
    () => items.reduce((acc, it) => acc + Math.max(1, it.meta.quantity), 0),
    [items],
  );

  const toggleAll = () => {
    if (allChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((it) => it.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const patchItem = (id: string, fn: (item: BatchFlangeItem) => BatchFlangeItem) => {
    onUpdateItems((prev) => prev.map((it) => (it.id === id ? fn(it) : it)));
  };

  const applyBulk = (fn: (item: BatchFlangeItem) => BatchFlangeItem, label: string) => {
    if (validSelectedIds.size === 0) return;
    onUpdateItems((prev) => prev.map((it) => (validSelectedIds.has(it.id) ? fn(it) : it)));
    onNotify?.(`Đã áp dụng "${label}" cho ${validSelectedIds.size} mục.`);
  };

  return (
    <>
      <div className="flex h-full flex-col bg-slate-100">
        {/* Thanh công cụ đầu bảng LSX */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
              <FileSpreadsheet className="h-4 w-4 text-sky-700" />
              <span>Bảng LSX đa mục</span>
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10.5px] font-bold text-sky-900 tabular-nums">
                {lsxSet.length > 0 ? `${lsxSet.length} LSX · ` : ''}
                {items.length} mục · {totalSets} bộ
              </span>
            </div>

            <div className="hidden h-5 w-px bg-slate-200 md:block" />

            {/* Thêm dòng theo loại */}
            <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white">
              <select
                value={addType}
                onChange={(e) => setAddType(e.target.value as Phase1FlangeId)}
                aria-label="Chọn loại sản phẩm thêm mới"
                className="bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-800 focus:outline-none"
              >
                <optgroup label="Nhóm 1 — Hệ Bích">
                  {TYPE_OPTIONS.filter((t) => t.group === 'flange').map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Nhóm 2 — Vật tư phụ">
                  {TYPE_OPTIONS.filter((t) => t.group === 'accessory').map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              </select>
              <button
                type="button"
                onClick={() => onAdd(addType)}
                className="inline-flex items-center gap-1 bg-sky-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-800"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-800 hover:bg-sky-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Dán Excel/Sheets
            </button>

            <button
              type="button"
              onClick={() => {
                const fn = exportExcelTemplateFile();
                onNotify?.(`Đã tải file Excel mẫu: ${fn}`);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
            >
              <Download className="h-3.5 w-3.5" /> Xuất Excel mẫu (.xlsx)
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={items.length === 0}
              onClick={onExportBatchDxf}
              title="Xem trước DXF cả danh sách LSX chuẩn Bodor Thinker"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-sky-700" /> DXF cả DS
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={onExportBatchPdf}
              title="Xem trước PDF A4 Đen-Trắng cả danh sách LSX"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              <FileText className="h-3.5 w-3.5 text-sky-300" /> PDF cả DS
            </button>
          </div>
        </div>

        {/* Thanh Bulk Edit nổi khi có dòng được tick */}
        {validSelectedIds.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-sky-300 bg-sky-50 px-3 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 font-extrabold text-sky-900">
              <CheckSquare className="h-3.5 w-3.5 text-sky-700" />
              Sửa hàng loạt ({validSelectedIds.size} mục):
            </span>

            {/* Đổi LSX hàng loạt */}
            <div className="inline-flex items-center overflow-hidden rounded border border-sky-300 bg-white">
              <input
                type="text"
                value={bulkLsx}
                onChange={(e) => setBulkLsx(e.target.value)}
                placeholder="Số LSX..."
                className="w-20 px-1.5 py-0.5 text-[11px] font-bold text-slate-800 focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  applyBulk(
                    (it) => ({ ...it, meta: { ...it.meta, lsx: bulkLsx.trim() } }),
                    `LSX ${bulkLsx.trim() || '(trống)'}`,
                  )
                }
                className="bg-sky-700 px-2 py-0.5 text-[10.5px] font-bold text-white hover:bg-sky-800"
              >
                Gán LSX
              </button>
            </div>

            {/* Đổi dày t */}
            <select
              defaultValue=""
              onChange={(e) => {
                const t = Number(e.target.value);
                if (t > 0) {
                  applyBulk((it) => ({ ...it, params: { ...it.params, thickness: t } }), `t=${t}mm`);
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Đổi dày t...</option>
              {[1.5, 2, 2.5, 3, 4, 5].map((t) => (
                <option key={t} value={t}>
                  t = {t} mm
                </option>
              ))}
            </select>

            {/* Đổi chiều quay */}
            <select
              defaultValue=""
              onChange={(e) => {
                const ori = e.target.value as FlangeOrientation | '';
                if (ori) {
                  applyBulk(
                    (it) =>
                      isRectFlangeId(it.flangeType)
                        ? { ...it, params: { ...(it.params as BichVParams), orientation: ori } }
                        : it,
                    ori === 'outward' ? 'Quay Ngoài' : 'Quay Trong',
                  );
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Chiều quay...</option>
              <option value="outward">Quay Ngoài</option>
              <option value="inward">Quay Trong</option>
            </select>

            {/* Đổi lỗ đột */}
            <select
              defaultValue=""
              onChange={(e) => {
                const k = e.target.value as Exclude<HolePresetKey, 'custom'> | '';
                if (k) {
                  applyBulk(
                    (it) => applyHoleChoiceToItem(it, k, globalSettings),
                    `Lỗ: ${e.target.selectedOptions[0].text}`,
                  );
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Lỗ đột...</option>
              <option value="off">Không đột lỗ</option>
              {dynamicOvalPresets.map((ov) => (
                <option key={`ov-${ov.id}`} value={`oval-${ov.id}`}>
                  Oval {ov.label}
                </option>
              ))}
              {dynamicRoundPresets.map((rd) => (
                <option key={`rd-${rd.id}`} value={`round-${rd.id}`}>
                  {rd.label}
                </option>
              ))}
            </select>

            {/* Đổi liên kết Hàn / Tán */}
            <select
              defaultValue=""
              onChange={(e) => {
                const mode = e.target.value as ConnectionMode | '';
                if (mode) {
                  applyBulk(
                    (it) => {
                      if (!isRectFlangeId(it.flangeType)) return it;
                      const p = it.params as BichVParams;
                      return { ...it, params: { ...p, rivet: { ...p.rivet, mode } } };
                    },
                    mode === 'weld' ? 'Hàn' : 'Tán đinh',
                  );
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Liên kết...</option>
              <option value="weld">Hàn</option>
              <option value="rivet">Tán đinh</option>
            </select>

            {/* Đổi Cạnh phủ */}
            <select
              defaultValue=""
              onChange={(e) => {
                const mode = e.target.value as OuterBarMode | '';
                if (mode) {
                  applyBulk(
                    (it) => {
                      if (!isRectFlangeId(it.flangeType)) return it;
                      const p = it.params as BichVParams;
                      return {
                        ...it,
                        params: { ...p, outerBarMode: mode, swapOuterBars: false },
                      };
                    },
                    mode === 'auto' ? 'Cạnh phủ: Tự động' : mode === 'long' ? 'Cạnh dài phủ' : 'Cạnh ngắn phủ',
                  );
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Cạnh phủ...</option>
              <option value="auto">Tự động</option>
              <option value="long">Dài phủ</option>
              <option value="short">Ngắn phủ</option>
            </select>

            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="ml-auto rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:bg-slate-100"
            >
              Bỏ chọn
            </button>
          </div>
        )}

        {/* Bảng nhập liệu nhanh kiểu lưới Excel 17 cột gọn */}
        <div className="min-h-0 flex-1 overflow-auto p-2">
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full min-w-[1380px] border-collapse text-left text-[11px]">
              <thead className="sticky top-0 z-10 bg-slate-100 text-[10.5px] font-bold uppercase tracking-wide text-slate-600">
                <tr className="border-b border-slate-200">
                  <th className="w-8 px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={toggleAll}
                      aria-label="Chọn tất cả mục"
                      className="h-3.5 w-3.5 accent-sky-700"
                    />
                  </th>
                  <th className="w-20 px-1.5 py-2">LSX</th>
                  <th className="w-14 px-1.5 py-2">Mục</th>
                  <th className="w-28 px-1.5 py-2">Loại</th>
                  <th className="w-22 px-1.5 py-2">L / D / L1</th>
                  <th className="w-22 px-1.5 py-2">W / Vành / W</th>
                  <th className="w-32 px-1.5 py-2">Quy cách</th>
                  <th className="w-14 px-1.5 py-2">t</th>
                  <th className="w-22 px-1.5 py-2">Hệ ống</th>
                  <th className="w-20 px-1.5 py-2">Quay</th>
                  <th className="w-14 px-1.5 py-2">SL</th>
                  <th className="w-32 px-1.5 py-2">Lỗ</th>
                  <th className="w-28 px-1.5 py-2">Chia lỗ</th>
                  <th className="w-26 px-1.5 py-2">Lỗ ĐB</th>
                  <th className="w-24 px-1.5 py-2">Cạnh phủ</th>
                  <th className="w-22 px-1.5 py-2">Liên kết</th>
                  <th className="w-28 px-1.5 py-2">Chia mảnh</th>
                  <th className="w-28 px-1.5 py-2">Ghi chú</th>
                  <th className="w-26 px-1.5 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const isActive = item.id === activeId;
                  const isChecked = validSelectedIds.has(item.id);
                  const isRect = isRectFlangeId(item.flangeType);
                  const hasDuctType =
                    item.flangeType === 'bich-v-vuong' || item.flangeType === 'bich-v-tuy-chon';
                  const holeInfo = getItemHoleInfo(item);
                  const holeKey = getHolePresetKey(holeInfo.enabled, holeInfo.spec, globalSettings);
                  const rowLsx = item.meta.lsx ?? defaultLsx;

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isActive
                          ? 'bg-sky-50/70'
                          : isChecked
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleOne(item.id)}
                          aria-label={`Chọn mục ${item.meta.itemNo}`}
                          className="h-3.5 w-3.5 accent-sky-700"
                        />
                      </td>

                      {/* LSX */}
                      <td className="px-1.5 py-1.5">
                        <input
                          type="text"
                          value={rowLsx}
                          placeholder="—"
                          onChange={(e) =>
                            patchItem(item.id, (it) => ({
                              ...it,
                              meta: { ...it.meta, lsx: e.target.value },
                            }))
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] font-bold text-slate-800 focus:border-sky-600 focus:outline-none"
                        />
                      </td>

                      {/* Mục */}
                      <td className="px-1.5 py-1.5">
                        <input
                          type="text"
                          value={item.meta.itemNo}
                          placeholder="—"
                          onChange={(e) =>
                            patchItem(item.id, (it) => ({
                              ...it,
                              meta: { ...it.meta, itemNo: e.target.value },
                            }))
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-bold text-slate-900 focus:border-sky-600 focus:outline-none"
                        />
                      </td>

                      {/* Loại sản phẩm */}
                      <td className="px-1.5 py-1.5">
                        <select
                          value={item.flangeType}
                          onChange={(e) => {
                            const nextType = e.target.value as Phase1FlangeId;
                            patchItem(item.id, (it) => ({
                              ...it,
                              flangeType: nextType,
                              params: createDefaultParamsForType(nextType),
                            }));
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-bold text-slate-900 focus:border-sky-600 focus:outline-none"
                        >
                          <optgroup label="Hệ Bích">
                            {TYPE_OPTIONS.filter((t) => t.group === 'flange').map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Vật tư phụ">
                            {TYPE_OPTIONS.filter((t) => t.group === 'accessory').map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </td>

                      {/* Cột 1 kích thước: L / D_in / L1 */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <NumericDraftInput
                            value={(item.params as BichVParams).L}
                            min={80}
                            max={12000}
                            ariaLabel="Chiều dài L"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as BichVParams), L: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        ) : item.flangeType === 'vanh-v-tron' ? (
                          <NumericDraftInput
                            value={(item.params as VanhVTronParams).dIn}
                            min={50}
                            max={5000}
                            ariaLabel="Đường kính trong"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as VanhVTronParams), dIn: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        ) : (
                          <NumericDraftInput
                            value={(item.params as TaiTreoVParams | TaiTreoUParams).L1}
                            min={10}
                            max={500}
                            ariaLabel="Phần lỗ L1"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as TaiTreoVParams), L1: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        )}
                      </td>

                      {/* Cột 2 kích thước: W / Rộng vành / W tai */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <NumericDraftInput
                            value={(item.params as BichVParams).W}
                            min={80}
                            max={8000}
                            ariaLabel="Chiều rộng W"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as BichVParams), W: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        ) : item.flangeType === 'vanh-v-tron' ? (
                          <NumericDraftInput
                            value={(item.params as VanhVTronParams).rimWidth}
                            min={15}
                            max={300}
                            ariaLabel="Rộng vành"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as VanhVTronParams), rimWidth: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        ) : (
                          <NumericDraftInput
                            value={(item.params as TaiTreoVParams | TaiTreoUParams).W}
                            min={12}
                            max={300}
                            ariaLabel="Rộng tai W"
                            onCommit={(v) => {
                              if (v !== null) {
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as TaiTreoVParams), W: v },
                                }));
                              }
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                          />
                        )}
                      </td>

                      {/* Quy cách thích ứng theo từng loại */}
                      <td className="px-1.5 py-1.5">
                        {item.flangeType === 'bich-v-vuong' && (
                          <select
                            value={`${(item.params as BichVParams).wingA}x${(item.params as BichVParams).wingB}`}
                            onChange={(e) => {
                              const [a, b] = e.target.value.split('x').map(Number);
                              patchItem(item.id, (it) => ({
                                ...it,
                                params: { ...(it.params as BichVParams), wingA: a, wingB: b },
                              }));
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-bold text-slate-800 focus:border-sky-600 focus:outline-none"
                          >
                            <option value="30x30">V3 (30×30)</option>
                            <option value="40x40">V4 (40×40)</option>
                            <option value="50x50">V5 (50×50)</option>
                          </select>
                        )}
                        {item.flangeType === 'bich-v8' && (
                          <div className="flex h-7 items-center justify-center rounded border border-slate-200 bg-slate-50 font-bold text-slate-600">
                            80×30 (cố định)
                          </div>
                        )}
                        {item.flangeType === 'bich-u-vuong' && (
                          <div className="flex items-center gap-1">
                            <select
                              value={`${(item.params as BichUParams).wingA}x${(item.params as BichUParams).wingB}`}
                              onChange={(e) => {
                                const [a, b] = e.target.value.split('x').map(Number);
                                patchItem(item.id, (it) => ({
                                  ...it,
                                  params: { ...(it.params as BichUParams), wingA: a, wingB: b },
                                }));
                              }}
                              className="w-20 rounded border border-slate-200 bg-white px-1 py-1 font-bold text-slate-800"
                            >
                              <option value="30x30">30×30</option>
                              <option value="40x40">40×40</option>
                              <option value="50x50">50×50</option>
                            </select>
                            <NumericDraftInput
                              value={(item.params as BichUParams).lipG}
                              min={5}
                              max={50}
                              ariaLabel="Gờ G"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as BichUParams), lipG: v },
                                  }));
                                }
                              }}
                              className="w-12 rounded border border-slate-200 bg-white px-1 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                          </div>
                        )}
                        {item.flangeType === 'bich-v-tuy-chon' && (
                          <div className="flex items-center gap-1">
                            <NumericDraftInput
                              value={(item.params as BichVParams).wingA}
                              min={15}
                              max={150}
                              ariaLabel="Cánh ôm A"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as BichVParams), wingA: v },
                                  }));
                                }
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                            <span className="text-slate-400">×</span>
                            <NumericDraftInput
                              value={(item.params as BichVParams).wingB}
                              min={15}
                              max={150}
                              ariaLabel="Cánh lỗ B"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as BichVParams), wingB: v },
                                  }));
                                }
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                          </div>
                        )}
                        {item.flangeType === 'vanh-v-tron' && (
                          <select
                            value={(item.params as VanhVTronParams).segments}
                            onChange={(e) => {
                              const seg = Number(e.target.value) as 1 | 2 | 3 | 4;
                              patchItem(item.id, (it) => ({
                                ...it,
                                params: { ...(it.params as VanhVTronParams), segments: seg },
                              }));
                            }}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-bold text-slate-800"
                          >
                            <option value={1}>Nguyên vành (1)</option>
                            <option value={2}>2 mảnh Lego</option>
                            <option value={3}>3 mảnh Lego</option>
                            <option value={4}>4 mảnh Lego</option>
                          </select>
                        )}
                        {item.flangeType === 'tai-treo-v' && (
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] font-semibold text-slate-500">L2</span>
                            <NumericDraftInput
                              value={(item.params as TaiTreoVParams).L2}
                              min={10}
                              max={500}
                              ariaLabel="Đuôi hàn L2"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as TaiTreoVParams), L2: v },
                                  }));
                                }
                              }}
                              className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                          </div>
                        )}
                        {item.flangeType === 'tai-treo-u' && (
                          <div className="flex items-center gap-1">
                            <NumericDraftInput
                              value={(item.params as TaiTreoUParams).L2}
                              min={2}
                              max={500}
                              ariaLabel="Cổ giữa L2"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as TaiTreoUParams), L2: v },
                                  }));
                                }
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                            <span className="text-slate-400">/</span>
                            <NumericDraftInput
                              value={(item.params as TaiTreoUParams).L3}
                              min={10}
                              max={500}
                              ariaLabel="Đuôi hàn L3"
                              onCommit={(v) => {
                                if (v !== null) {
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: { ...(it.params as TaiTreoUParams), L3: v },
                                  }));
                                }
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1 py-1 text-right font-bold tabular-nums text-slate-800"
                            />
                          </div>
                        )}
                      </td>

                      {/* Dày t */}
                      <td className="px-1.5 py-1.5">
                        <NumericDraftInput
                          value={item.params.thickness}
                          min={0.5}
                          max={20}
                          ariaLabel="Độ dày t"
                          onCommit={(v) => {
                            if (v !== null) {
                              patchItem(item.id, (it) => ({
                                ...it,
                                params: { ...it.params, thickness: v },
                              }));
                            }
                          }}
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                        />
                      </td>

                      {/* Hệ ống */}
                      <td className="px-1.5 py-1.5">
                        {hasDuctType ? (
                          <select
                            value={(item.params as BichVParams).ductType}
                            onChange={(e) =>
                              patchItem(item.id, (it) => ({
                                ...it,
                                params: {
                                  ...(it.params as BichVParams),
                                  ductType: e.target.value as DuctType,
                                },
                              }))
                            }
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-800"
                          >
                            {DUCT_OPTIONS.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Chiều quay */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <select
                            value={(item.params as BichVParams).orientation}
                            onChange={(e) =>
                              patchItem(item.id, (it) => ({
                                ...it,
                                params: {
                                  ...(it.params as BichVParams),
                                  orientation: e.target.value as FlangeOrientation,
                                },
                              }))
                            }
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-800"
                          >
                            <option value="outward">Ngoài</option>
                            <option value="inward">Trong</option>
                          </select>
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* SL */}
                      <td className="px-1.5 py-1.5">
                        <NumericDraftInput
                          value={item.meta.quantity}
                          min={1}
                          max={9999}
                          integer
                          ariaLabel="Số lượng"
                          onCommit={(v) => {
                            if (v !== null && v >= 1) {
                              patchItem(item.id, (it) => ({
                                ...it,
                                meta: { ...it.meta, quantity: v },
                              }));
                            }
                          }}
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-bold tabular-nums text-slate-900"
                        />
                      </td>

                      {/* Lỗ đột */}
                      <td className="px-1.5 py-1.5">
                        <select
                          value={holeKey}
                          onChange={(e) => {
                            const k = e.target.value as HolePresetKey;
                            if (k === 'custom') return;
                            patchItem(item.id, (it) => applyHoleChoiceToItem(it, k, globalSettings));
                          }}
                          className={`w-full rounded border px-1.5 py-1 font-semibold ${
                            holeKey === 'off'
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <option value="off">Không đột</option>
                          {dynamicOvalPresets.map((ov) => (
                            <option key={`ov-${ov.id}`} value={`oval-${ov.id}`}>
                              Oval {ov.label}
                            </option>
                          ))}
                          {dynamicRoundPresets.map((rd) => (
                            <option key={`rd-${rd.id}`} value={`round-${rd.id}`}>
                              {rd.label}
                            </option>
                          ))}
                          {holeKey === 'custom' && (
                            <option value="custom">
                              {holeInfo.spec.shape === 'oval'
                                ? `Oval ${formatCleanNumber(holeInfo.spec.ovalWidth)}×${formatCleanNumber(holeInfo.spec.ovalLength)}`
                                : `Tròn Ø${formatCleanNumber(holeInfo.spec.diameter)}`}
                            </option>
                          )}
                        </select>
                      </td>

                      {/* Chia lỗ */}
                      <td className="relative px-1.5 py-1.5">
                        {isRect ? (
                          (() => {
                            const rp = item.params as BichVParams;
                            const isCustom = rp.holes.mode === 'custom';
                            const missingCustom =
                              isCustom &&
                              (rp.holes.customStep === null ||
                                rp.holes.edgeMin === null ||
                                rp.holes.edgeMax === null);
                            return (
                              <div className="space-y-1">
                                <select
                                  value={rp.holes.mode === 'center-one' ? 'standard' : rp.holes.mode}
                                  disabled={!rp.holes.enabled}
                                  onChange={(e) => {
                                    const nextMode = e.target.value as HoleMode;
                                    patchItem(item.id, (it) => {
                                      const p = it.params as BichVParams;
                                      return {
                                        ...it,
                                        params: {
                                          ...p,
                                          holes: { ...p.holes, mode: nextMode },
                                        },
                                      };
                                    });
                                    if (nextMode === 'custom') {
                                      setOpenCustomHoleId(item.id);
                                    } else if (openCustomHoleId === item.id) {
                                      setOpenCustomHoleId(null);
                                    }
                                  }}
                                  className={`w-full rounded border px-1.5 py-1 font-semibold disabled:bg-slate-100 disabled:text-slate-400 ${
                                    missingCustom
                                      ? 'border-red-400 bg-red-50 text-red-800'
                                      : 'border-slate-200 bg-white text-slate-800'
                                  }`}
                                >
                                  <option value="standard">Tiêu chuẩn</option>
                                  <option value="custom">Theo yêu cầu</option>
                                </select>
                                {isCustom && rp.holes.enabled && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenCustomHoleId((cur) =>
                                        cur === item.id ? null : item.id,
                                      )
                                    }
                                    className={`w-full rounded border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                      missingCustom
                                        ? 'border-red-300 bg-red-100 text-red-800'
                                        : 'border-sky-200 bg-sky-50 text-sky-900'
                                    }`}
                                  >
                                    {missingCustom
                                      ? 'Nhập Bước / Min-Max'
                                      : `B=${formatCleanNumber(rp.holes.customStep!)} (${formatCleanNumber(rp.holes.edgeMin!)}–${formatCleanNumber(rp.holes.edgeMax!)})`}
                                  </button>
                                )}
                                {openCustomHoleId === item.id && (
                                  <div className="absolute left-0 top-full z-40 mt-1 w-56 space-y-1.5 rounded-lg border border-slate-300 bg-white p-2.5 text-slate-800 shadow-xl">
                                    <div className="flex items-center justify-between text-[10.5px] font-extrabold text-sky-900">
                                      <span>Chia lỗ Theo yêu cầu</span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenCustomHoleId(null)}
                                        className="text-slate-400 hover:text-slate-700"
                                      >
                                        Đóng
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-3 gap-1">
                                      <label className="block">
                                        <span className="block text-[9.5px] font-semibold text-slate-500">
                                          Bước
                                        </span>
                                        <NumericDraftInput
                                          value={rp.holes.customStep}
                                          min={20}
                                          max={500}
                                          allowEmpty
                                          placeholder="150"
                                          onCommit={(customStep) =>
                                            patchItem(item.id, (it) => {
                                              const p = it.params as BichVParams;
                                              return {
                                                ...it,
                                                params: {
                                                  ...p,
                                                  holes: { ...p.holes, customStep },
                                                },
                                              };
                                            })
                                          }
                                          className="w-full rounded border border-slate-300 px-1 py-0.5 text-right text-[11px] font-bold tabular-nums"
                                        />
                                      </label>
                                      <label className="block">
                                        <span className="block text-[9.5px] font-semibold text-slate-500">
                                          Min
                                        </span>
                                        <NumericDraftInput
                                          value={rp.holes.edgeMin}
                                          min={0}
                                          max={300}
                                          allowEmpty
                                          placeholder="40"
                                          onCommit={(edgeMin) =>
                                            patchItem(item.id, (it) => {
                                              const p = it.params as BichVParams;
                                              return {
                                                ...it,
                                                params: {
                                                  ...p,
                                                  holes: { ...p.holes, edgeMin },
                                                },
                                              };
                                            })
                                          }
                                          className="w-full rounded border border-slate-300 px-1 py-0.5 text-right text-[11px] font-bold tabular-nums"
                                        />
                                      </label>
                                      <label className="block">
                                        <span className="block text-[9.5px] font-semibold text-slate-500">
                                          Max
                                        </span>
                                        <NumericDraftInput
                                          value={rp.holes.edgeMax}
                                          min={rp.holes.edgeMin ?? 0}
                                          max={400}
                                          allowEmpty
                                          placeholder="120"
                                          onCommit={(edgeMax) =>
                                            patchItem(item.id, (it) => {
                                              const p = it.params as BichVParams;
                                              return {
                                                ...it,
                                                params: {
                                                  ...p,
                                                  holes: { ...p.holes, edgeMax },
                                                },
                                              };
                                            })
                                          }
                                          className="w-full rounded border border-slate-300 px-1 py-0.5 text-right text-[11px] font-bold tabular-nums"
                                        />
                                      </label>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Lỗ ĐB (Lỗ đặc biệt) */}
                      <td className="relative px-1.5 py-1.5">
                        {isRect ? (
                          (() => {
                            const rp = item.params as BichVParams;
                            const tags: string[] = [];
                            if (rp.holes.skipCornerHoles) tags.push('Bỏ góc');
                            if (rp.holes.independentCornerHoles) tags.push('Góc riêng');
                            if (rp.holes.mode === 'center-one') tags.push('1 giữa');
                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenSpecialId((cur) => (cur === item.id ? null : item.id))
                                  }
                                  className={`w-full rounded border px-1.5 py-1 text-left text-[10.5px] font-bold ${
                                    tags.length > 0
                                      ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                                      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                                  }`}
                                >
                                  {tags.length > 0 ? tags.join(', ') : '—'}
                                </button>
                                {openSpecialId === item.id && (
                                  <div className="absolute left-0 top-full z-40 mt-1 w-52 space-y-1.5 rounded-lg border border-slate-300 bg-white p-2.5 text-[11px] text-slate-800 shadow-xl">
                                    <div className="flex items-center justify-between font-extrabold text-slate-900">
                                      <span>Lỗ đặc biệt</span>
                                      <button
                                        type="button"
                                        onClick={() => setOpenSpecialId(null)}
                                        className="text-[10px] text-slate-400 hover:text-slate-700"
                                      >
                                        Đóng
                                      </button>
                                    </div>
                                    <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                                      <input
                                        type="checkbox"
                                        checked={rp.holes.skipCornerHoles}
                                        onChange={(e) =>
                                          patchItem(item.id, (it) => {
                                            const p = it.params as BichVParams;
                                            return {
                                              ...it,
                                              params: {
                                                ...p,
                                                holes: {
                                                  ...p.holes,
                                                  skipCornerHoles: e.target.checked,
                                                },
                                              },
                                            };
                                          })
                                        }
                                        className="accent-sky-700"
                                      />
                                      Bỏ 4 lỗ góc
                                    </label>
                                    <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                                      <input
                                        type="checkbox"
                                        checked={rp.holes.independentCornerHoles}
                                        onChange={(e) =>
                                          patchItem(item.id, (it) => {
                                            const p = it.params as BichVParams;
                                            return {
                                              ...it,
                                              params: {
                                                ...p,
                                                holes: {
                                                  ...p.holes,
                                                  independentCornerHoles: e.target.checked,
                                                },
                                              },
                                            };
                                          })
                                        }
                                        className="accent-sky-700"
                                      />
                                      Lỗ góc khác lỗ còn lại
                                    </label>
                                    <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                                      <input
                                        type="checkbox"
                                        checked={rp.holes.enabled && rp.holes.mode === 'center-one'}
                                        onChange={(e) =>
                                          patchItem(item.id, (it) => {
                                            const p = it.params as BichVParams;
                                            return {
                                              ...it,
                                              params: {
                                                ...p,
                                                holes: {
                                                  ...p.holes,
                                                  enabled: true,
                                                  mode: e.target.checked ? 'center-one' : 'standard',
                                                },
                                              },
                                            };
                                          })
                                        }
                                        className="accent-sky-700"
                                      />
                                      Lỗ chính giữa (1 lỗ/cạnh)
                                    </label>
                                  </div>
                                )}
                              </>
                            );
                          })()
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Cạnh phủ */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          (() => {
                            const rp = item.params as BichVParams;
                            const obMode: OuterBarMode =
                              rp.outerBarMode ?? (rp.swapOuterBars ? 'short' : 'auto');
                            return (
                              <select
                                value={obMode}
                                onChange={(e) => {
                                  const nextMode = e.target.value as OuterBarMode;
                                  patchItem(item.id, (it) => ({
                                    ...it,
                                    params: {
                                      ...(it.params as BichVParams),
                                      outerBarMode: nextMode,
                                      swapOuterBars: false,
                                    },
                                  }));
                                }}
                                className={`w-full rounded border px-1.5 py-1 font-semibold ${
                                  obMode !== 'auto'
                                    ? 'border-indigo-300 bg-indigo-50 text-indigo-900'
                                    : 'border-slate-200 bg-white text-slate-800'
                                }`}
                              >
                                <option value="auto">Tự động</option>
                                <option value="long">Dài phủ</option>
                                <option value="short">Ngắn phủ</option>
                              </select>
                            );
                          })()
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Liên kết */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <select
                            value={(item.params as BichVParams).rivet.mode}
                            onChange={(e) =>
                              patchItem(item.id, (it) => {
                                const p = it.params as BichVParams;
                                return {
                                  ...it,
                                  params: {
                                    ...p,
                                    rivet: { ...p.rivet, mode: e.target.value as ConnectionMode },
                                  },
                                };
                              })
                            }
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-800"
                          >
                            <option value="weld">Hàn</option>
                            <option value="rivet">Tán đinh</option>
                          </select>
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Chia mảnh (L và W cho V Tự Chọn) */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <div className="flex items-center gap-1">
                            <select
                              value={(item.params as BichVParams).moduleSplit?.count ?? 1}
                              onChange={(e) => {
                                const nextCount = Number(e.target.value);
                                patchItem(item.id, (it) => {
                                  const p = it.params as BichVParams;
                                  return {
                                    ...it,
                                    params: {
                                      ...p,
                                      moduleSplit: {
                                        count: nextCount,
                                        customLengths: [],
                                        countW: p.moduleSplit?.countW ?? 1,
                                        customLengthsW: p.moduleSplit?.customLengthsW ?? [],
                                      },
                                    },
                                  };
                                });
                              }}
                              className={`w-full rounded border px-1 py-1 font-bold ${
                                ((item.params as BichVParams).moduleSplit?.count ?? 1) >= 2
                                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                                  : 'border-slate-200 bg-white text-slate-800'
                              }`}
                            >
                              <option value={1}>Nguyên</option>
                              <option value={2}>L: Chia 2</option>
                              <option value={3}>L: Chia 3</option>
                              <option value={4}>L: Chia 4</option>
                            </select>
                            {item.flangeType === 'bich-v-tuy-chon' && (
                              <select
                                value={(item.params as BichVParams).moduleSplit?.countW ?? 1}
                                aria-label="Chia mảnh chiều W"
                                onChange={(e) => {
                                  const nextW = Number(e.target.value);
                                  patchItem(item.id, (it) => {
                                    const p = it.params as BichVParams;
                                    return {
                                      ...it,
                                      params: {
                                        ...p,
                                        moduleSplit: {
                                          count: p.moduleSplit?.count ?? 1,
                                          customLengths: p.moduleSplit?.customLengths ?? [],
                                          countW: nextW,
                                          customLengthsW: [],
                                        },
                                      },
                                    };
                                  });
                                }}
                                className={`w-14 rounded border px-1 py-1 text-[10.5px] font-bold ${
                                  ((item.params as BichVParams).moduleSplit?.countW ?? 1) >= 2
                                    ? 'border-cyan-400 bg-cyan-50 text-cyan-900'
                                    : 'border-slate-200 bg-white text-slate-700'
                                }`}
                              >
                                <option value={1}>W:1</option>
                                <option value={2}>W:2</option>
                                <option value={3}>W:3</option>
                                <option value={4}>W:4</option>
                              </select>
                            )}
                          </div>
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Ghi chú */}
                      <td className="px-1.5 py-1.5">
                        <input
                          type="text"
                          value={item.meta.note ?? ''}
                          placeholder="—"
                          onChange={(e) => {
                            const val = e.target.value;
                            patchItem(item.id, (it) => ({
                              ...it,
                              meta: { ...it.meta, note: val || undefined },
                            }));
                          }}
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700 placeholder:text-slate-300 focus:border-sky-500 focus:outline-none"
                        />
                      </td>

                      {/* Thao tác */}
                      <td className="px-1.5 py-1.5 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectAndInspect(item.id)}
                            title="Mở mục này sang màn CAD để sửa chi tiết"
                            className="inline-flex items-center gap-0.5 rounded bg-sky-100 px-1.5 py-1 text-[10px] font-bold text-sky-900 hover:bg-sky-200"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            <span>Sửa</span>
                            <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDuplicate(item.id)}
                            title="Nhân bản dòng"
                            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(item.id)}
                            title="Xóa dòng"
                            className="rounded p-1 text-slate-500 hover:bg-red-100 hover:text-red-700"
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

            {items.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
                <div className="text-sm font-extrabold text-slate-700">
                  Bảng LSX đang trống (0 mục)
                </div>
                <p className="max-w-md text-xs text-slate-500">
                  Bạn có thể thiết kế mục mới ở thanh CAD rồi bấm{' '}
                  <strong>"+ Thêm vào Bảng LSX"</strong>, hoặc dán hàng loạt từ Excel/Sheets.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {onStartNewDraft && (
                    <button
                      type="button"
                      onClick={onStartNewDraft}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Thiết kế mục mới
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPasteOpen(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Dán từ Excel/Sheets
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const fn = exportExcelTemplateFile();
                      onNotify?.(`Đã tải file Excel mẫu: ${fn}`);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Download className="h-3.5 w-3.5" /> Tải Excel mẫu (.xlsx)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <ExcelPasteModal
        open={pasteOpen}
        defaultLsx={defaultLsx}
        nextItemNumber={items.length + 1}
        onClose={() => setPasteOpen(false)}
        onImport={onBulkImport}
      />
    </>
  );
};
