import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  FolderOpen,
  History,
  Save,
  X,
} from 'lucide-react';
import {
  buildHistoryFileName,
  getHistoryCategoryLabel,
  getHistorySubDirName,
  type HistoryCategory,
} from '../historyStorage';
import type { DrawingHistoryRecord, HistoryStorageBackend } from '../types';

export type SaveHistoryDialogState =
  | {
      kind: 'missing-lsx';
      initialLsx: string;
      itemCount: number;
      fromPdf: boolean;
      category?: HistoryCategory;
      busy?: boolean;
    }
  | {
      kind: 'conflict';
      lsx: string;
      fileName: string;
      backend: HistoryStorageBackend;
      locationLabel: string;
      existingRecord: DrawingHistoryRecord | null;
      suggestedRenameLsx: string;
      fromPdf: boolean;
      category?: HistoryCategory;
      busy?: boolean;
    }
  | {
      kind: 'saved';
      lsx: string;
      fileName: string;
      backend: HistoryStorageBackend;
      locationLabel: string;
      itemCount: number;
      category?: HistoryCategory;
      fellBackFromPcFolder?: boolean;
    };

interface SaveHistoryDialogProps {
  state: SaveHistoryDialogState | null;
  onConfirmMissingLsx: (lsx: string) => void;
  onSkipSave: () => void;
  onConfirmOverwrite: () => void;
  onConfirmRename: (nextLsx: string) => void;
  onOpenHistory: () => void;
  onClose: () => void;
}

function formatDateTimeShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export const SaveHistoryDialog: React.FC<SaveHistoryDialogProps> = ({
  state,
  onConfirmMissingLsx,
  onSkipSave,
  onConfirmOverwrite,
  onConfirmRename,
  onOpenHistory,
  onClose,
}) => {
  const open = state !== null;
  const [lsxDraft, setLsxDraft] = useState('');
  const [renameMode, setRenameMode] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!state) return;
    setValidationError(null);
    if (state.kind === 'missing-lsx') {
      setLsxDraft(state.initialLsx);
      setRenameMode(false);
    } else if (state.kind === 'conflict') {
      setRenameMode(false);
      setRenameDraft(state.suggestedRenameLsx);
    }
  }, [state]);

  useEffect(() => {
    if (!open) return;
    const shouldFocus = state?.kind === 'missing-lsx' || (state?.kind === 'conflict' && renameMode);
    if (!shouldFocus) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, state?.kind, renameMode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeCategory: HistoryCategory = state?.category ?? 'drawing';
  const missingPreviewFileName = useMemo(
    () => buildHistoryFileName(lsxDraft, activeCategory),
    [lsxDraft, activeCategory],
  );
  const renamePreviewFileName = useMemo(
    () => buildHistoryFileName(renameDraft, activeCategory),
    [renameDraft, activeCategory],
  );

  if (!open || !state) return null;

  const isBusy = state.kind !== 'saved' && Boolean(state.busy);
  const categoryLabel = getHistoryCategoryLabel(activeCategory);
  const subDirName = getHistorySubDirName(activeCategory);
  const missingPreviewDisplay = missingPreviewFileName
    ? `${subDirName}\\${missingPreviewFileName.replace(/\.json$/i, '')}`
    : '—';
  const renamePreviewDisplay = renamePreviewFileName
    ? `${subDirName}\\${renamePreviewFileName.replace(/\.json$/i, '')}`
    : '—';

  const handleSubmitMissing = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!missingPreviewFileName) {
      setValidationError('Vui lòng nhập mã LSX hợp lệ (chứa ít nhất 1 chữ cái hoặc chữ số).');
      return;
    }
    setValidationError(null);
    onConfirmMissingLsx(lsxDraft.trim());
  };

  const handleSubmitRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!renamePreviewFileName) {
      setValidationError('Tên mã LSX mới không hợp lệ.');
      return;
    }
    setValidationError(null);
    onConfirmRename(renameDraft.trim());
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        {/* === CHẾ ĐỘ 1: HỎI NHẬP MÃ LSX === */}
        {state.kind === 'missing-lsx' && (
          <form onSubmit={handleSubmitMissing}>
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3">
              <div className="flex items-center gap-2">
                <FileJson className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">
                  Nhập mã LSX để lưu lịch sử {categoryLabel}
                </h3>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={onClose}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                title="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <p className="leading-relaxed text-slate-300">
                Hiện chưa có <strong className="text-white">mã LSX</strong> để lưu{' '}
                <strong className="text-sky-300">{categoryLabel}</strong> cho{' '}
                <strong className="text-sky-300">{state.itemCount} mục</strong> đang thao tác.
                {state.fromPdf && (
                  <>
                    {' '}
                    Mã LSX bạn nhập sẽ được áp đồng bộ cho cả tệp lịch sử và bản PDF tải xuống.
                  </>
                )}
              </p>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-300">
                  Mã LSX
                </label>
                <input
                  ref={inputRef}
                  type="text"
                  value={lsxDraft}
                  onChange={(e) => {
                    setLsxDraft(e.target.value);
                    setValidationError(null);
                  }}
                  placeholder="VD: 10016 hoặc LSX-10016"
                  className="w-full rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-white outline-none focus:border-sky-400 focus:ring-1 focus:ring-sky-400"
                />
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="shrink-0">Vị trí lưu dự kiến:</span>
                  <span className="truncate rounded bg-slate-800 px-1.5 py-0.5 font-medium text-sky-300">
                    {missingPreviewDisplay}
                  </span>
                </div>
              </div>

              {validationError && (
                <div className="rounded-md border border-red-500/60 bg-red-950/60 px-3 py-2 text-[11px] text-red-200">
                  {validationError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950 px-4 py-3 text-xs">
              <button
                type="button"
                disabled={isBusy}
                onClick={onSkipSave}
                className="rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              >
                {state.fromPdf ? 'Bỏ qua không lưu' : 'Hủy'}
              </button>
              <button
                type="submit"
                disabled={isBusy || !missingPreviewFileName}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-1.5 font-medium text-white shadow hover:bg-sky-500 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isBusy ? 'Đang lưu...' : 'Lưu & Tiếp tục'}</span>
              </button>
            </div>
          </form>
        )}

        {/* === CHẾ ĐỘ 2: TRÙNG FILE VẼ === */}
        {state.kind === 'conflict' && (
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-amber-200">
                  Tệp {categoryLabel} đã tồn tại
                </h3>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={onClose}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                title="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <p className="leading-relaxed text-slate-300">
                Lịch sử <strong className="text-white">{categoryLabel}</strong> cho{' '}
                <strong className="text-amber-300">LSX {state.lsx}</strong> đã tồn tại tại:
              </p>
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-[11.5px] font-medium text-amber-200 break-all">
                {state.locationLabel.replace(/\.json$/i, '')}
              </div>

              {state.existingRecord && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-400">
                  <div>
                    Bản cũ: <strong className="text-slate-200">{state.existingRecord.summary.itemCount} mục</strong>{' '}
                    (tổng SL {state.existingRecord.summary.totalQuantity}) · lưu lúc{' '}
                    <span className="text-slate-300">{formatDateTimeShort(state.existingRecord.updatedAt)}</span>
                  </div>
                </div>
              )}

              {renameMode && (
                <form onSubmit={handleSubmitRename} className="space-y-2 rounded-lg border border-sky-500/40 bg-sky-950/20 p-3">
                  <label className="block text-[11px] font-semibold text-sky-200">
                    Nhập mã LSX mới
                  </label>
                  <input
                    ref={inputRef}
                    type="text"
                    value={renameDraft}
                    onChange={(e) => {
                      setRenameDraft(e.target.value);
                      setValidationError(null);
                    }}
                    className="w-full rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-sky-400"
                  />
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="shrink-0">Vị trí lưu mới:</span>
                    <span className="truncate rounded bg-slate-800 px-1.5 py-0.5 font-medium text-sky-300">
                      {renamePreviewDisplay}
                    </span>
                  </div>
                  {validationError && (
                    <div className="text-[11px] text-red-300">{validationError}</div>
                  )}
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setRenameMode(false)}
                      className="rounded border border-slate-600 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                    >
                      Quay lại
                    </button>
                    <button
                      type="submit"
                      disabled={isBusy || !renamePreviewFileName}
                      className="rounded bg-sky-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                    >
                      {isBusy ? 'Đang lưu...' : 'Lưu tên mới'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-950 px-4 py-3 text-xs">
              <button
                type="button"
                disabled={isBusy}
                onClick={onClose}
                className="rounded-md border border-slate-600 px-3 py-1.5 font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
              >
                Hủy
              </button>
              {!renameMode && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setRenameDraft(state.suggestedRenameLsx);
                    setRenameMode(true);
                  }}
                  className="rounded-md border border-sky-500/60 bg-sky-950/60 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-900 disabled:opacity-40"
                >
                  Đổi tên khác
                </button>
              )}
              <button
                type="button"
                disabled={isBusy}
                onClick={onConfirmOverwrite}
                className="rounded-md bg-amber-600 px-3.5 py-1.5 font-medium text-white shadow hover:bg-amber-500 disabled:opacity-40"
              >
                {isBusy ? 'Đang ghi đè...' : 'Ghi đè'}
              </button>
            </div>
          </div>
        )}

        {/* === CHẾ ĐỘ 3: BÁO LƯU THÀNH CÔNG + VỊ TRÍ LƯU === */}
        {state.kind === 'saved' && (
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-emerald-200">
                  Đã lưu lịch sử {categoryLabel} thành công
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                title="Đóng (ESC)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 text-slate-300">
                <span>Đã lưu</span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${
                    activeCategory === 'nesting'
                      ? 'border-violet-500/50 bg-violet-950/60 text-violet-200'
                      : 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                  }`}
                >
                  {categoryLabel}
                </span>
                <strong className="text-white">{state.itemCount} mục</strong>
                <span>
                  (LSX <strong className="text-sky-300">{state.lsx}</strong>) tại vị trí:
                </span>
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-emerald-500/45 bg-emerald-950/30 px-3 py-2.5 text-[11.5px] font-semibold text-emerald-200 break-all">
                <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{state.locationLabel.replace(/\.json$/i, '')}</span>
              </div>
              {state.fellBackFromPcFolder && (
                <div className="rounded-md border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
                  Chưa được cấp quyền ghi vào thư mục trên máy tính nên hệ thống đã tự động lưu tạm
                  vào Bộ nhớ trình duyệt.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950 px-4 py-3 text-xs">
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-medium text-sky-300 hover:bg-slate-700"
              >
                <History className="h-3.5 w-3.5" />
                <span>Mở Lịch sử vẽ</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md bg-emerald-600 px-4 py-1.5 font-medium text-white shadow hover:bg-emerald-500"
              >
                Đóng
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
