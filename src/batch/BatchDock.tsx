import React, { useRef, useState } from 'react';
import {
  FileSpreadsheet,
  ListChecks,
  Plus,
  Save,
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
  VanhVTronParams,
} from '../core/types';
import { parseExcelWorkbookFile } from './excelFileImporter';

interface BatchDockProps {
  lsx: string;
  items: BatchFlangeItem[];
  editingItemId: string | null;
  onSelectEditItem: (id: string) => void;
  onNewBlank: () => void;
  onRemoveItem: (id: string) => void;
  onImportExcel: (imported: BatchFlangeItem[], errors: string[]) => void;
  onOpenBatchTab: () => void;
  onSaveHistory?: () => void;
  canSaveHistory?: boolean;
}

function formatDockDims(item: BatchFlangeItem): string {
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return `Ø${formatCleanNumber(p.dIn)}·W${formatCleanNumber(p.rimWidth)}`;
  }
  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}×${formatCleanNumber(p.W)}`;
  }
  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)}×${formatCleanNumber(p.W)}`;
  }
  if (item.flangeType === 'tai-treo-tuy-chon') {
    const p = item.params as TaiTreoTuyChonParams;
    return p.baseShape === 'u'
      ? `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)}×${formatCleanNumber(p.W)}`
      : `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}×${formatCleanNumber(p.W)}`;
  }
  const p = item.params as BichVParams;
  return `${formatCleanNumber(p.L)}×${formatCleanNumber(p.W)}`;
}

export const BatchDock: React.FC<BatchDockProps> = ({
  lsx,
  items,
  editingItemId,
  onSelectEditItem,
  onNewBlank,
  onRemoveItem,
  onImportExcel,
  onOpenBatchTab,
  onSaveHistory,
  canSaveHistory = items.length > 0,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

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

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-[#0D1117] px-3 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
        <button
          type="button"
          onClick={onOpenBatchTab}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
          title="Mở bảng Vẽ Hàng Loạt 17 cột"
        >
          <ListChecks className="h-3.5 w-3.5 text-sky-400" />
          <span>Vẽ Hàng Loạt ({items.length})</span>
        </button>

        {items.length === 0 ? (
          <span className="truncate text-[11px] text-slate-500">
            Chưa có mục nào trong danh sách — hãy chọn thông số ở cột trái và bấm &ldquo;Lưu vẽ hàng loạt&rdquo;.
          </span>
        ) : (
          <div className="flex items-center gap-1.5">
            {items.map((item, idx) => {
              const isEditing = editingItemId === item.id;
              const productLbl = getProductDisplayLabel(item.flangeType, item.params);
              return (
                <div
                  key={item.id}
                  className={`group inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                    isEditing
                      ? 'border-sky-400 bg-sky-600/25 text-sky-100 ring-1 ring-sky-400/40'
                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectEditItem(item.id)}
                    className="inline-flex items-center gap-1.5 text-left"
                    title="Bấm để mở lại mục này vào cột thông số bên trái"
                  >
                    <span className="font-mono text-[10px] font-medium text-slate-400">
                      #{idx + 1}
                    </span>
                    {item.meta.itemNo.trim() && (
                      <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[10px] font-semibold text-amber-300">
                        {item.meta.itemNo.trim()}
                      </span>
                    )}
                    <span className="font-medium text-white">{productLbl}</span>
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
                    <span className="text-[10.5px] text-slate-400 tabular-nums">
                      {formatDockDims(item)}
                    </span>
                    <span className="rounded bg-slate-800 px-1 text-[10px] font-medium text-emerald-300 tabular-nums">
                      ×{item.meta.quantity}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.id)}
                    className="ml-0.5 rounded p-0.5 text-slate-500 opacity-60 hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                    title="Xóa mục khỏi Vẽ Hàng Loạt"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cụm thao tác nhanh */}
      <div className="flex shrink-0 items-center gap-1.5">
        {onSaveHistory && (
          <button
            type="button"
            disabled={!canSaveHistory}
            onClick={onSaveHistory}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/60 bg-indigo-950/60 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-900 disabled:opacity-40"
            title="Lưu lịch sử vẽ hiện tại thành File Vẽ"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Lưu lịch sử</span>
          </button>
        )}

        <button
          type="button"
          onClick={onNewBlank}
          className="inline-flex items-center gap-1 rounded-md border border-sky-500/60 bg-sky-950/60 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-900"
          title="Đưa cột trái về trạng thái trống để vẽ mục mới"
        >
          <Plus className="h-3.5 w-3.5" />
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
          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/60 bg-emerald-950/60 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
          title="Nhập danh sách từ file Excel (.xlsx, .xls, .csv)"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          <span>{importing ? 'Đang đọc...' : 'Nhập Excel'}</span>
        </button>
      </div>
    </div>
  );
};
