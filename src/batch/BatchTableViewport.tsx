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
  HoleMode,
  HoleSpec,
  Phase1FlangeId,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../core/types';
import { ExcelPasteModal } from './ExcelPasteModal';
import { exportExcelTemplateFile } from './excelTemplateExporter';

interface BatchTableViewportProps {
  items: BatchFlangeItem[];
  activeId: string;
  defaultLsx: string;
  createDefaultParamsForType: (type: Phase1FlangeId) => AnyFlangeParams;
  onUpdateItems: (updater: (prev: BatchFlangeItem[]) => BatchFlangeItem[]) => void;
  onSelectAndInspect: (id: string) => void;
  onAdd: (type: Phase1FlangeId) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBulkImport: (items: BatchFlangeItem[], mode: 'append' | 'replace') => void;
  onExportBatchDxf: () => void;
  onExportBatchPdf: () => void;
  onNotify?: (msg: string) => void;
}

const TYPE_OPTIONS: Array<{ id: Phase1FlangeId; label: string; group: 'flange' | 'accessory' }> = [
  { id: 'bich-v-vuong', label: 'V Chuẩn', group: 'flange' },
  { id: 'bich-v8', label: 'V8 (80×30)', group: 'flange' },
  { id: 'bich-u-vuong', label: 'Bích U', group: 'flange' },
  { id: 'vanh-v-tron', label: 'Vành tròn', group: 'flange' },
  { id: 'bich-v-tuy-chon', label: 'V Tùy chọn', group: 'flange' },
  { id: 'tai-treo-v', label: 'Tai treo V', group: 'accessory' },
  { id: 'tai-treo-u', label: 'Tai treo U', group: 'accessory' },
];

const DUCT_OPTIONS: Array<{ id: DuctType; label: string }> = [
  { id: 'normal', label: 'Thường' },
  { id: 'EI-30', label: 'EI-30' },
  { id: 'EI-45', label: 'EI-45' },
  { id: 'EI-60', label: 'EI-60' },
  { id: 'EI-120', label: 'EI-120' },
];

const MATERIAL_OPTIONS = ['Tôn mạ kẽm', 'Inox 304', 'Thép đen'];

type HolePresetKey =
  | 'off'
  | 'oval-10x14'
  | 'oval-11x15'
  | 'oval-13x17'
  | 'round-10'
  | 'round-12'
  | 'custom';

function getHolePresetKey(enabled: boolean, spec: HoleSpec): HolePresetKey {
  if (!enabled) return 'off';
  if (spec.shape === 'oval') {
    if (spec.ovalWidth === 10 && spec.ovalLength === 14) return 'oval-10x14';
    if (spec.ovalWidth === 11 && spec.ovalLength === 15) return 'oval-11x15';
    if (spec.ovalWidth === 13 && spec.ovalLength === 17) return 'oval-13x17';
    return 'custom';
  }
  if (spec.diameter === 10) return 'round-10';
  if (spec.diameter === 12) return 'round-12';
  return 'custom';
}

function holePresetToSpec(key: Exclude<HolePresetKey, 'off' | 'custom'>): HoleSpec {
  switch (key) {
    case 'oval-10x14':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 };
    case 'oval-11x15':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: 11, ovalLength: 15 };
    case 'oval-13x17':
      return { ...DEFAULT_OVAL_HOLE, ovalWidth: 13, ovalLength: 17 };
    case 'round-10':
      return { ...DEFAULT_ROUND_HOLE, diameter: 10 };
    case 'round-12':
      return { ...DEFAULT_ROUND_HOLE, diameter: 12 };
  }
}

function applyHoleChoiceToItem(
  item: BatchFlangeItem,
  key: Exclude<HolePresetKey, 'custom'>,
): BatchFlangeItem {
  const enabled = key !== 'off';
  const spec = key === 'off' ? null : holePresetToSpec(key);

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
  createDefaultParamsForType,
  onUpdateItems,
  onSelectAndInspect,
  onAdd,
  onDuplicate,
  onDelete,
  onBulkImport,
  onExportBatchDxf,
  onExportBatchPdf,
  onNotify,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pasteOpen, setPasteOpen] = useState(false);
  const [addType, setAddType] = useState<Phase1FlangeId>('bich-v-vuong');
  const [bulkLsx, setBulkLsx] = useState('');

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
              onClick={onExportBatchDxf}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
            >
              <Download className="h-3.5 w-3.5 text-sky-700" /> DXF cả DS
            </button>
            <button
              type="button"
              onClick={onExportBatchPdf}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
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
                  applyBulk((it) => applyHoleChoiceToItem(it, k), `Lỗ: ${e.target.selectedOptions[0].text}`);
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Lỗ đột...</option>
              <option value="off">Không đột lỗ</option>
              <option value="oval-10x14">Oval D8 (10×14)</option>
              <option value="oval-11x15">Oval D10 (11×15)</option>
              <option value="oval-13x17">Oval D12 (13×17)</option>
              <option value="round-10">Tròn Ø10</option>
              <option value="round-12">Tròn Ø12</option>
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

            {/* Đổi vật liệu */}
            <select
              defaultValue=""
              onChange={(e) => {
                const mat = e.target.value;
                if (mat) {
                  applyBulk((it) => ({ ...it, meta: { ...it.meta, material: mat } }), mat);
                }
                e.target.value = '';
              }}
              className="rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800"
            >
              <option value="">Vật liệu...</option>
              {MATERIAL_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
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

        {/* Bảng nhập liệu nhanh kiểu lưới Excel */}
        <div className="min-h-0 flex-1 overflow-auto p-2">
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
            <table className="w-full min-w-[1240px] border-collapse text-left text-[11px]">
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
                  <th className="w-16 px-1.5 py-2">Mục</th>
                  <th className="w-32 px-1.5 py-2">Loại sản phẩm</th>
                  <th className="w-24 px-1.5 py-2">L / D_in / L1</th>
                  <th className="w-24 px-1.5 py-2">W / Vành / W tai</th>
                  <th className="w-36 px-1.5 py-2">Quy cách</th>
                  <th className="w-16 px-1.5 py-2">Dày t</th>
                  <th className="w-24 px-1.5 py-2">Hệ ống</th>
                  <th className="w-22 px-1.5 py-2">Quay</th>
                  <th className="w-16 px-1.5 py-2">SL</th>
                  <th className="w-34 px-1.5 py-2">Lỗ đột</th>
                  <th className="w-28 px-1.5 py-2">Chia lỗ</th>
                  <th className="w-22 px-1.5 py-2">Liên kết</th>
                  <th className="w-18 px-1.5 py-2">Chia L</th>
                  <th className="w-28 px-1.5 py-2">Vật liệu</th>
                  <th className="w-28 px-1.5 py-2 text-right">Thao tác</th>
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
                  const holeKey = getHolePresetKey(holeInfo.enabled, holeInfo.spec);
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
                            patchItem(item.id, (it) => applyHoleChoiceToItem(it, k));
                          }}
                          className={`w-full rounded border px-1.5 py-1 font-semibold ${
                            holeKey === 'off'
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <option value="off">Không đột</option>
                          <option value="oval-10x14">Oval D8 (10×14)</option>
                          <option value="oval-11x15">Oval D10 (11×15)</option>
                          <option value="oval-13x17">Oval D12 (13×17)</option>
                          <option value="round-10">Tròn Ø10</option>
                          <option value="round-12">Tròn Ø12</option>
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
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <select
                            value={(item.params as BichVParams).holes.mode}
                            disabled={!(item.params as BichVParams).holes.enabled}
                            onChange={(e) =>
                              patchItem(item.id, (it) => {
                                const p = it.params as BichVParams;
                                return {
                                  ...it,
                                  params: {
                                    ...p,
                                    holes: { ...p.holes, mode: e.target.value as HoleMode },
                                  },
                                };
                              })
                            }
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-semibold text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="standard">Tiêu chuẩn</option>
                            <option value="custom">Theo yêu cầu</option>
                            <option value="center-one">1 lỗ giữa</option>
                          </select>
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

                      {/* Chia module chiều L */}
                      <td className="px-1.5 py-1.5">
                        {isRect ? (
                          <select
                            value={(item.params as BichVParams).moduleSplit?.count ?? 1}
                            onChange={(e) => {
                              const nextCount = Number(e.target.value);
                              patchItem(item.id, (it) => {
                                const p = it.params as BichVParams;
                                const prevCount = p.moduleSplit?.count ?? 1;
                                const turningOn = prevCount <= 1 && nextCount >= 2;
                                return {
                                  ...it,
                                  params: {
                                    ...p,
                                    swapOuterBars: turningOn ? true : p.swapOuterBars,
                                    moduleSplit: { count: nextCount, customLengths: [] },
                                  },
                                };
                              });
                            }}
                            className={`w-full rounded border px-1.5 py-1 font-bold ${
                              ((item.params as BichVParams).moduleSplit?.count ?? 1) >= 2
                                ? 'border-amber-400 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-white text-slate-800'
                            }`}
                          >
                            <option value={1}>1</option>
                            <option value={2}>Chia 2</option>
                            <option value={3}>Chia 3</option>
                            <option value={4}>Chia 4</option>
                          </select>
                        ) : (
                          <DisabledCell />
                        )}
                      </td>

                      {/* Vật liệu */}
                      <td className="px-1.5 py-1.5">
                        <select
                          value={item.meta.material?.trim() || 'Tôn mạ kẽm'}
                          onChange={(e) =>
                            patchItem(item.id, (it) => ({
                              ...it,
                              meta: { ...it.meta, material: e.target.value },
                            }))
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700"
                        >
                          {MATERIAL_OPTIONS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Thao tác */}
                      <td className="px-1.5 py-1.5 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectAndInspect(item.id)}
                            title="Mở mục này sang màn 3D để sửa chi tiết"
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
                            disabled={items.length <= 1}
                            onClick={() => onDelete(item.id)}
                            title="Xóa dòng"
                            className="rounded p-1 text-slate-500 hover:bg-red-100 hover:text-red-700 disabled:opacity-30"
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
