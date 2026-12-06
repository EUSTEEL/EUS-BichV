import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  Table2,
  Trash2,
} from 'lucide-react';
import { buildBatchExportFilename } from '../core/fileNaming';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  Phase1FlangeId,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../core/types';
import { ExcelPasteModal } from './ExcelPasteModal';

interface BatchDockProps {
  lsx: string;
  items: BatchFlangeItem[];
  activeId: string;
  onSelect: (id: string) => void;
  onAdd: (type: Phase1FlangeId) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBulkImport: (items: BatchFlangeItem[], mode: 'append' | 'replace') => void;
  onExportBatchDxf: () => void;
  onExportBatchPdf: () => void;
  onOpenTableTab?: () => void;
}

function getBadgeInfo(type: Phase1FlangeId): { label: string; cls: string } {
  switch (type) {
    case 'bich-v-vuong':
      return { label: 'V Chuẩn', cls: 'bg-sky-100 text-sky-800' };
    case 'bich-v8':
      return { label: 'V8', cls: 'bg-cyan-100 text-cyan-800' };
    case 'bich-u-vuong':
      return { label: 'Bích U', cls: 'bg-indigo-100 text-indigo-800' };
    case 'vanh-v-tron':
      return { label: 'Vành Tròn', cls: 'bg-emerald-100 text-emerald-800' };
    case 'bich-v-tuy-chon':
      return { label: 'V Tùy chọn', cls: 'bg-violet-100 text-violet-800' };
    case 'tai-treo-v':
      return { label: 'Tai V', cls: 'bg-amber-100 text-amber-900' };
    case 'tai-treo-u':
      return { label: 'Tai U', cls: 'bg-orange-100 text-orange-900' };
  }
}

function getCompactSpec(item: BatchFlangeItem): string {
  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return `${p.L1}/${p.L2} · W${p.W} · t${p.thickness}`;
  }
  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return `${p.L1}/${p.L2}/${p.L3} · W${p.W} · t${p.thickness}`;
  }
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return `Ø${p.dIn}/Ø${p.dIn + 2 * p.rimWidth} · t${p.thickness} · ${p.segments} mảnh`;
  }
  const p = item.params as BichVParams;
  const wingTag =
    item.flangeType === 'bich-v8' || (p.wingA === 30 && p.wingB === 80)
      ? '80×30'
      : `${p.wingA}×${p.wingB}`;
  const spec =
    item.flangeType === 'bich-u-vuong'
      ? `U${wingTag}×${(p as BichUParams).lipG}`
      : `V${wingTag}`;
  const orient = p.orientation === 'inward' ? 'Trong' : 'Ngoài';
  const splitNote = (p.moduleSplit?.count ?? 1) >= 2 ? ` · /${p.moduleSplit?.count}L` : '';
  return `${p.L}×${p.W} · ${spec}×${p.thickness} · ${orient}${splitNote}`;
}

export const BatchDock: React.FC<BatchDockProps> = ({
  lsx,
  items,
  activeId,
  onSelect,
  onAdd,
  onDuplicate,
  onDelete,
  onBulkImport,
  onExportBatchDxf,
  onExportBatchPdf,
  onOpenTableTab,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);

  const nextNum = items.length + 1;
  const totalSets = items.reduce((acc, it) => acc + Math.max(1, it.meta.quantity), 0);

  const distinctLsxs = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? lsx).trim();
      if (code) s.add(code);
    });
    return Array.from(s);
  }, [items, lsx]);

  const multiLsx = distinctLsxs.length > 1;
  const headerTitle =
    distinctLsxs.length > 1
      ? `Danh sách đa LSX (${distinctLsxs.length})`
      : distinctLsxs.length === 1
        ? `Danh sách LSX ${distinctLsxs[0]}`
        : 'Danh sách mục';

  return (
    <>
      <div className="border-t border-slate-300 bg-white shadow-[0_-2px_10px_rgba(15,23,42,0.06)]">
        {/* Thanh tiêu đề Batch LSX */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-200/70"
            >
              <Layers className="h-3.5 w-3.5 text-sky-700" />
              <span>{headerTitle}</span>
              <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 tabular-nums">
                {items.length} mục · {totalSets} bộ
              </span>
              {collapsed ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              )}
            </button>

            <div className="hidden h-4 w-px bg-slate-300 sm:block" />

            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => onAdd('bich-v-vuong')}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-800"
              >
                <Plus className="h-3 w-3" /> V
              </button>
              <button
                type="button"
                onClick={() => onAdd('bich-v8')}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-cyan-400 hover:bg-cyan-50 hover:text-cyan-800"
              >
                <Plus className="h-3 w-3" /> V8
              </button>
              <button
                type="button"
                onClick={() => onAdd('bich-u-vuong')}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-800"
              >
                <Plus className="h-3 w-3" /> U
              </button>
              <button
                type="button"
                onClick={() => onAdd('vanh-v-tron')}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800"
              >
                <Plus className="h-3 w-3" /> Tròn
              </button>
              <button
                type="button"
                onClick={() => onAdd('tai-treo-v')}
                className="inline-flex items-center gap-0.5 rounded-md border border-amber-300 bg-amber-50/70 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                <Plus className="h-3 w-3" /> Tai V
              </button>
              <button
                type="button"
                onClick={() => onAdd('tai-treo-u')}
                className="inline-flex items-center gap-0.5 rounded-md border border-orange-300 bg-orange-50/70 px-2 py-1 text-[11px] font-semibold text-orange-900 hover:bg-orange-100"
              >
                <Plus className="h-3 w-3" /> Tai U
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
              >
                <FileSpreadsheet className="h-3 w-3" /> Dán Excel
              </button>
              {onOpenTableTab && (
                <button
                  type="button"
                  onClick={onOpenTableTab}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Table2 className="h-3 w-3 text-sky-700" /> Bảng LSX
                </button>
              )}
            </div>
          </div>

          {/* Nút xuất gộp cả DS */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onExportBatchDxf}
              title={`Xuất file gộp ${buildBatchExportFilename(lsx, 'dxf')}`}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:border-slate-400 hover:bg-slate-100"
            >
              <Download className="h-3 w-3 text-sky-700" /> DXF cả LSX
            </button>
            <button
              type="button"
              onClick={onExportBatchPdf}
              title={`Xuất file gộp ${buildBatchExportFilename(lsx, 'pdf')}`}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
            >
              <FileText className="h-3 w-3 text-sky-300" /> PDF cả LSX
            </button>
          </div>
        </div>

        {/* Danh sách mục ngang cuộn mượt */}
        {!collapsed && (
          <div className="flex gap-2 overflow-x-auto px-3 py-2">
            {items.map((item, idx) => {
              const active = item.id === activeId;
              const badge = getBadgeInfo(item.flangeType);
              const itemLsx = (item.meta.lsx ?? lsx).trim();
              return (
                <div
                  key={item.id}
                  onClick={() => onSelect(item.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelect(item.id);
                  }}
                  className={`group flex min-w-[232px] max-w-[268px] shrink-0 cursor-pointer flex-col justify-between rounded-lg border px-2.5 py-2 transition-all ${
                    active
                      ? 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-600/30'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      {multiLsx && itemLsx && (
                        <span className="rounded bg-slate-200 px-1 py-0.5 font-mono text-[9.5px] font-bold text-slate-700">
                          {itemLsx}
                        </span>
                      )}
                      <span className="text-xs font-extrabold text-slate-900">
                        {item.meta.itemNo.trim() ? `Mục ${item.meta.itemNo.trim()}` : `#${idx + 1}`}
                      </span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-75 group-hover:opacity-100">
                      <button
                        type="button"
                        title="Nhân bản mục"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicate(item.id);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Xóa mục"
                        disabled={items.length <= 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(item.id);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-red-100 hover:text-red-700 disabled:opacity-30"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="truncate font-medium">{getCompactSpec(item)}</span>
                    <span className="shrink-0 font-bold text-slate-800 tabular-nums">
                      ×{item.meta.quantity}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ExcelPasteModal
        open={pasteOpen}
        defaultLsx={lsx}
        nextItemNumber={nextNum}
        onClose={() => setPasteOpen(false)}
        onImport={onBulkImport}
      />
    </>
  );
};
