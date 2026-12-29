import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  ListChecks,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Trash2,
} from 'lucide-react';
import { getProductDisplayLabel } from '../core/drawingWizard';
import { formatCleanNumber } from '../core/holeDistribution';
import type {
  BatchFlangeItem,
  BichVParams,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
} from '../core/types';
import { parseExcelWorkbookFile } from './excelFileImporter';

interface BatchDockProps {
  lsx: string;
  items: BatchFlangeItem[];
  editingItemId: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectEditItem: (id: string) => void;
  onNewBlank: () => void;
  onRemoveItem: (id: string) => void;
  onImportExcel: (imported: BatchFlangeItem[], errors: string[]) => void;
  onOpenBatchTab: () => void;
}

function formatDockDims(item: BatchFlangeItem): string {
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return `Ø${formatCleanNumber(p.dIn)} · Bản ${formatCleanNumber(p.rimWidth)}`;
  }
  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)} × W${formatCleanNumber(p.W)}`;
  }
  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)} × W${formatCleanNumber(p.W)}`;
  }
  if (item.flangeType === 'tai-treo-tuy-chon') {
    const p = item.params as TaiTreoTuyChonParams;
    return p.baseShape === 'u'
      ? `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)} × W${formatCleanNumber(p.W)}`
      : `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)} × W${formatCleanNumber(p.W)}`;
  }
  if (item.flangeType === 'thanh-v-u') {
    const p = item.params as ThanhVUParams;
    const spec =
      p.barShape === 'u'
        ? `U${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}×${formatCleanNumber(p.lipG)}`
        : `V${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}`;
    return `L=${formatCleanNumber(p.L)} · ${spec}`;
  }
  const p = item.params as BichVParams;
  return `${formatCleanNumber(p.L)} × ${formatCleanNumber(p.W)}`;
}

/**
 * Cột dọc danh sách Vẽ Hàng Loạt bên phải (~272px, có nút thu gọn/mở rộng)
 * tạo bố cục 3 cột trong Bản Vẽ | Phôi 2D | 3D; tự cuộn mượt tới mục đang chọn.
 */
export const BatchDock: React.FC<BatchDockProps> = ({
  lsx,
  items,
  editingItemId,
  collapsed,
  onToggleCollapse,
  onSelectEditItem,
  onNewBlank,
  onRemoveItem,
  onImportExcel,
  onOpenBatchTab,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [importing, setImporting] = useState(false);

  const totalQty = useMemo(
    () => items.reduce((acc, it) => acc + Math.max(1, it.meta.quantity || 1), 0),
    [items],
  );

  const multiLsx = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? '').trim();
      if (code) s.add(code);
    });
    return s.size > 1;
  }, [items]);

  // Tự cuộn mượt thẻ đang chọn vào vùng nhìn khi người dùng bấm chọn hoặc duyệt bằng phím mũi tên
  useEffect(() => {
    if (collapsed || !editingItemId) return;
    const node = itemRefs.current.get(editingItemId);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [editingItemId, collapsed, items.length]);

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await parseExcelWorkbookFile(file, lsx, items.length + 1);
      onImportExcel(res.items, res.errors);
    } catch (err) {
      onImportExcel([], [err instanceof Error ? err.message : 'Không thể đọc file Excel.']);
    } finally {
      setImporting(false);
    }
  };

  if (collapsed) {
    return (
      <aside className="z-20 flex h-full w-10 shrink-0 flex-col items-center gap-2 border-l border-slate-800 bg-[#111720] py-2 text-xs text-slate-200">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Mở rộng cột danh sách mục bên phải"
          aria-label="Mở rộng cột danh sách mục"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-sky-500/50 bg-slate-900 text-sky-300 hover:bg-slate-800 hover:text-white"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onOpenBatchTab}
          title={`Mở bảng Vẽ Hàng Loạt (${items.length} mục)`}
          className="flex flex-col items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-1 py-1.5 text-[10px] font-semibold text-sky-300 hover:border-sky-500"
        >
          <ListChecks className="h-3.5 w-3.5" />
          <span className="tabular-nums">{items.length}</span>
        </button>

        <button
          type="button"
          onClick={onNewBlank}
          title="Tạo mục mới trắng"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500 hover:text-sky-300"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="z-20 flex h-full w-[236px] shrink-0 flex-col border-l border-slate-800 bg-[#131922] text-xs text-slate-100 select-none">
      {/* Header cố định */}
      <div className="shrink-0 space-y-2 border-b border-slate-800 bg-[#0E131B] p-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <ListChecks className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
            <span className="truncate text-[12px] font-semibold text-slate-100">
              Danh sách <span className="font-mono text-sky-300">({items.length})</span>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onOpenBatchTab}
              className="rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 transition-colors hover:border-sky-500/70 hover:text-sky-200"
              title="Mở bảng Vẽ Hàng Loạt đầy đủ"
            >
              Bảng ↗
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Thu gọn cột danh sách để mở rộng khung bản vẽ"
              aria-label="Thu gọn cột danh sách mục"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
            >
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Hàng 2 nút thao tác nhanh */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onNewBlank}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
            title="Đưa cột trái về trạng thái trống để vẽ mục mới"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tạo mới</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.tsv"
            onChange={handleFilePicked}
            className="hidden"
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-200 disabled:opacity-50"
            title="Nhập danh sách từ file Excel (.xlsx, .xls, .csv)"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>{importing ? 'Đang đọc...' : 'Nhập Excel'}</span>
          </button>
        </div>
      </div>

      {/* Danh sách thẻ dọc có cuộn */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 bg-[#0E131B]/70 p-4 text-center text-[11px] leading-relaxed text-slate-400">
            Chưa có mục nào trong danh sách. Chọn thông số ở cột trái rồi bấm{' '}
            <span className="font-semibold text-slate-200">&ldquo;Lưu vẽ hàng loạt&rdquo;</span>.
          </div>
        ) : (
          <div className="space-y-1.5">
            {items.map((item, idx) => {
              const isEditing = editingItemId === item.id;
              const productLbl = getProductDisplayLabel(item.flangeType, item.params);
              const itemNo = item.meta.itemNo.trim();
              const itemLsx = (item.meta.lsx ?? '').trim();
              const note = (item.meta.note ?? '').trim();

              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    if (el) itemRefs.current.set(item.id, el);
                    else itemRefs.current.delete(item.id);
                  }}
                  className={`group relative rounded-lg border transition-colors ${
                    isEditing
                      ? 'border-sky-400 bg-sky-500/15 ring-1 ring-sky-400/40'
                      : 'border-slate-800 bg-[#0E131B] hover:border-slate-600 hover:bg-slate-900/90'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectEditItem(item.id)}
                    className="block w-full px-2.5 py-2 pr-7 text-left"
                    title="Bấm để mở xem và sửa mục này (hoặc dùng phím mũi tên ↑ ↓)"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="font-mono text-[10.5px] font-medium text-slate-400">
                          #{idx + 1}
                        </span>
                        {itemNo && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10.5px] font-bold text-amber-200">
                            {itemNo}
                          </span>
                        )}
                        <span className="truncate text-[11.5px] font-semibold text-white">
                          {productLbl}
                        </span>
                      </div>
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums text-emerald-300">
                        ×{item.meta.quantity}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-200 tabular-nums">
                      <span>{formatDockDims(item)}</span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-300">t{formatCleanNumber(item.params.thickness)}</span>
                      {(item.meta.vMaterial === 'electro' || item.meta.vMaterial === 'hot-dip') && (
                        <span
                          className="rounded bg-sky-500/20 px-1 text-[9.5px] font-medium text-sky-200"
                          title={
                            item.meta.vMaterial === 'electro' ? 'Mạ Điện Phân' : 'Mạ Nhúng Nóng'
                          }
                        >
                          {item.meta.vMaterial === 'electro' ? 'Mạ ĐP' : 'Mạ NN'}
                        </span>
                      )}
                      {multiLsx && itemLsx && (
                        <span className="rounded bg-slate-800 px-1 font-mono text-[9.5px] text-sky-300">
                          {itemLsx}
                        </span>
                      )}
                    </div>

                    {note && (
                      <div
                        className="mt-0.5 truncate text-[10.5px] text-slate-300"
                        title={note}
                      >
                        {note}
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveItem(item.id);
                    }}
                    className="absolute right-1.5 top-1.5 rounded p-1 text-slate-400 opacity-70 transition-colors hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                    title="Xóa mục khỏi Vẽ Hàng Loạt"
                    aria-label="Xóa mục"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer cố định gọn — không lặp nút mở bảng */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-t border-slate-800 bg-[#0E131B] px-2.5 py-2 text-[11px] text-slate-300">
        <span>
          <strong className="text-white tabular-nums">{items.length}</strong> mục · SL{' '}
          <strong className="text-emerald-300 tabular-nums">{totalQty}</strong>
        </span>
        <span className="flex items-center gap-1 text-[10.5px] text-slate-400">
          <kbd className="rounded border border-slate-700 bg-slate-800 px-1 text-slate-200">↑</kbd>
          <kbd className="rounded border border-slate-700 bg-slate-800 px-1 text-slate-200">↓</kbd>
          <span>duyệt</span>
        </span>
      </div>
    </aside>
  );
};
