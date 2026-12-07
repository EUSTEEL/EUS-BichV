import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, FileSpreadsheet, Plus, Sparkles, Trash2 } from 'lucide-react';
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
  activeId: string | null;
  draftItem: BatchFlangeItem;
  defaultAddType?: Phase1FlangeId;
  onSelect: (id: string) => void;
  onSelectDraft: () => void;
  onAdd: (type: Phase1FlangeId) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onBulkImport: (items: BatchFlangeItem[], mode: 'append' | 'replace') => void;
}

const ADD_MENU_ITEMS: Array<{ id: Phase1FlangeId; label: string }> = [
  { id: 'bich-v-vuong', label: 'V Chuẩn' },
  { id: 'bich-v8', label: 'V8 (80×30)' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'vanh-v-tron', label: 'Vành Tròn' },
  { id: 'bich-v-tuy-chon', label: 'V Tự Chọn' },
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
];

function getShortTypeTag(item: BatchFlangeItem): string {
  switch (item.flangeType) {
    case 'bich-v-vuong': {
      const p = item.params as BichVParams;
      if (p.wingA === 30 && p.wingB === 30) return 'V3';
      if (p.wingA === 40 && p.wingB === 40) return 'V4';
      if (p.wingA === 50 && p.wingB === 50) return 'V5';
      return `V${p.wingA}`;
    }
    case 'bich-v8':
      return 'V8';
    case 'bich-u-vuong':
      return `U${(item.params as BichUParams).wingA}`;
    case 'vanh-v-tron':
      return `Ø${(item.params as VanhVTronParams).dIn}`;
    case 'bich-v-tuy-chon':
      return `V${(item.params as BichVParams).wingA}×${(item.params as BichVParams).wingB}`;
    case 'tai-treo-v':
      return `TaiV ${(item.params as TaiTreoVParams).W}`;
    case 'tai-treo-u':
      return `TaiU ${(item.params as TaiTreoUParams).W}`;
  }
}

/**
 * Dải tab mỏng (~34px) dưới đáy màn hình phong cách Layout Tabs AutoCAD.
 * v2.1: Khởi tạo trắng (0 mục) với chip "Bản nháp" luôn sẵn sàng và cho phép xóa sạch mục cuối.
 */
export const BatchDock: React.FC<BatchDockProps> = ({
  lsx,
  items,
  activeId,
  draftItem,
  defaultAddType = 'bich-v-vuong',
  onSelect,
  onSelectDraft,
  onAdd,
  onDuplicate,
  onDelete,
  onBulkImport,
}) => {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [addMenuOpen]);

  const distinctLsxs = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      const code = (it.meta.lsx ?? lsx).trim();
      if (code) s.add(code);
    });
    return s.size;
  }, [items, lsx]);

  const multiLsx = distinctLsxs > 1;
  const isDraftActive = activeId === null || !items.some((it) => it.id === activeId);

  return (
    <>
      <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-t border-slate-700/80 bg-[#151A21] px-2 text-[11px] text-slate-300 select-none">
        {/* Danh sách tab Bản nháp + các mục LSX cuộn ngang */}
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {/* Chip Bản nháp */}
          <button
            type="button"
            onClick={onSelectDraft}
            className={`flex h-[27px] shrink-0 items-center gap-1.5 rounded-t border-x border-t px-2.5 transition-colors ${
              isDraftActive
                ? 'border-slate-600 border-t-emerald-400 bg-[#1E242B] font-extrabold text-emerald-200'
                : 'border-transparent bg-slate-800/40 font-semibold text-slate-400 hover:bg-slate-800 hover:text-emerald-200'
            }`}
            title="Chuyển về bản nháp đang thiết kế (chưa lưu vào Bảng LSX)"
          >
            <Sparkles className="h-3 w-3 text-emerald-400" />
            <span>Bản nháp</span>
            <span className="text-[10px] font-semibold text-emerald-300/90">
              {getShortTypeTag(draftItem)}
            </span>
          </button>

          {items.length === 0 && (
            <span className="mx-1.5 shrink-0 rounded border border-slate-700/70 bg-slate-900/60 px-2 py-0.5 text-[10.5px] text-slate-400">
              0 mục trong LSX (đang ở Bản nháp)
            </span>
          )}

          {items.map((item, idx) => {
            const active = !isDraftActive && item.id === activeId;
            const itemLsx = (item.meta.lsx ?? lsx).trim();
            const titleText = item.meta.itemNo.trim()
              ? `Mục ${item.meta.itemNo.trim()}`
              : `#${idx + 1}`;
            const tag = getShortTypeTag(item);

            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(item.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onSelect(item.id);
                }}
                className={`group relative flex h-[27px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t border-x border-t px-2.5 transition-colors ${
                  active
                    ? 'border-slate-600 border-t-sky-400 bg-[#1E242B] font-bold text-white'
                    : 'border-transparent bg-slate-800/40 font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {multiLsx && itemLsx && (
                  <span className="rounded bg-slate-700 px-1 py-0.2 font-mono text-[9.5px] text-slate-300">
                    {itemLsx}
                  </span>
                )}
                <span>{titleText}</span>
                <span className="text-[10px] font-semibold text-sky-400/90">{tag}</span>
                <span className="text-[10px] text-slate-400 tabular-nums">
                  ×{item.meta.quantity}
                </span>

                <span className="ml-0.5 hidden items-center gap-0.5 group-hover:inline-flex">
                  <button
                    type="button"
                    title="Nhân bản mục"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicate(item.id);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-white"
                  >
                    <Copy className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    title="Xóa mục"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(item.id);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-red-900/70 hover:text-red-300"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                  </button>
                </span>
              </div>
            );
          })}

          {/* Nút + Thêm mục kèm mũi tên chọn nhanh 7 loại */}
          <div ref={menuRef} className="relative ml-1 flex shrink-0 items-center">
            <div className="inline-flex items-center overflow-hidden rounded border border-slate-700 bg-slate-800/80">
              <button
                type="button"
                onClick={() => onAdd(defaultAddType)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-sky-300 hover:bg-slate-700 hover:text-white"
                title="Thêm mục mới theo Cài đặt mặc định"
              >
                <Plus className="h-3 w-3" /> Thêm mục
              </button>
              <button
                type="button"
                onClick={() => setAddMenuOpen((v) => !v)}
                className="border-l border-slate-700 px-1 py-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                title="Chọn loại sản phẩm thêm mới"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>

            {addMenuOpen && (
              <div className="absolute bottom-8 left-0 z-40 w-36 rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-xl">
                {ADD_MENU_ITEMS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onAdd(m.id);
                      setAddMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[11px] font-semibold text-slate-200 hover:bg-sky-700/40 hover:text-white"
                  >
                    <Plus className="h-3 w-3 text-sky-400" />
                    {m.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Nút Dán Excel gọn bên phải */}
        <button
          type="button"
          onClick={() => setPasteOpen(true)}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-semibold text-sky-300 hover:bg-slate-700 hover:text-white"
        >
          <FileSpreadsheet className="h-3 w-3" />
          Dán Excel
        </button>
      </div>

      <ExcelPasteModal
        open={pasteOpen}
        defaultLsx={lsx}
        nextItemNumber={items.length + 1}
        onClose={() => setPasteOpen(false)}
        onImport={onBulkImport}
      />
    </>
  );
};
