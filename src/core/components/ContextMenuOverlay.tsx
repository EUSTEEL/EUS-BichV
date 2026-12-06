import React, { useEffect } from 'react';
import { Check } from 'lucide-react';
import type { ContextMenuGroup } from '../types';

interface ContextMenuOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  pos: { x: number; y: number } | null;
  groups: ContextMenuGroup[];
  title?: string;
  onClose: () => void;
}

/**
 * Bảng Context Menu 4 nhóm (2 cột × 2 hàng) dùng chung cho cả màn 3D, Phôi 2D CNC và Bản vẽ PDF.
 */
export const ContextMenuOverlay: React.FC<ContextMenuOverlayProps> = ({
  containerRef,
  pos,
  groups,
  title = 'Thao tác nhanh',
  onClose,
}) => {
  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = () => {
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [pos, onClose]);

  if (!pos || !containerRef.current || groups.length === 0) return null;

  const rect = containerRef.current.getBoundingClientRect();
  const menuW = Math.min(540, rect.width - 16);
  const menuH = Math.min(440, rect.height - 16);
  let left = pos.x - rect.left;
  let top = pos.y - rect.top;
  if (left + menuW > rect.width - 8) left = Math.max(8, rect.width - menuW - 8);
  if (top + menuH > rect.height - 8) top = Math.max(8, rect.height - menuH - 8);

  return (
    <div
      style={{ left, top, width: menuW, maxHeight: menuH }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="absolute z-40 flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/95 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/60 px-3 py-1.5">
        <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
          {title}
        </span>
        <span className="text-[10px] text-slate-500">ESC để đóng</span>
      </div>
      <div className="grid flex-1 grid-cols-1 gap-px overflow-y-auto bg-slate-800/70 sm:grid-cols-2">
        {groups.map((group) => (
          <div key={group.id} className="bg-slate-900/95 p-2">
            <div className="mb-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-left text-[11.5px] transition-colors hover:bg-sky-700/30 ${
                    item.active
                      ? 'bg-sky-900/40 font-bold text-sky-300'
                      : 'font-medium text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="inline-flex h-3 w-3 shrink-0 items-center justify-center">
                      {item.active && <Check className="h-3 w-3 text-sky-400" />}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.hint && (
                    <span className="shrink-0 text-[10px] font-normal text-slate-400">
                      {item.hint}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
