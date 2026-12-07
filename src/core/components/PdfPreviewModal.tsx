import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, Layers, X } from 'lucide-react';
import { paginatePdfEntries } from '../pdfExporter';
import type { NestingResult, PdfExportOptions } from '../types';
import {
  NestingSheetBwSvg,
  PreviewSlotCard,
  type PunchPreviewEntry,
} from './Punch2DViewport';

interface PdfPreviewModalProps {
  open: boolean;
  mode?: 'punch' | 'nesting';
  lsx: string;
  activeItemId: string;
  entries: PunchPreviewEntry[];
  pdfOptions: PdfExportOptions;
  onChangePdfOptions: (next: PdfExportOptions) => void;
  onSelectEntry: (id: string) => void;
  onDownloadSinglePdf: () => void;
  onDownloadBatchPdf: () => void;
  canDownloadBatch?: boolean;
  nesting?: NestingResult;
  initialSheetIndex?: number;
  onDownloadNestingPdf?: () => void;
  onClose: () => void;
}

/**
 * Cửa sổ xem trước bản in PDF A4 ngang (100% Đen Trắng #000000/#FFFFFF chuẩn bản vẽ xưởng)
 * Hỗ trợ cả Bản vẽ Đột ('punch') và Trải tấm ('nesting').
 */
export const PdfPreviewModal: React.FC<PdfPreviewModalProps> = ({
  open,
  mode = 'punch',
  lsx,
  activeItemId,
  entries,
  pdfOptions,
  onChangePdfOptions,
  onSelectEntry,
  onDownloadSinglePdf,
  onDownloadBatchPdf,
  canDownloadBatch = entries.length > 0,
  nesting,
  initialSheetIndex = 0,
  onDownloadNestingPdf,
  onClose,
}) => {
  const perPage = pdfOptions.itemsPerPage;
  const breakOnLsxChange = pdfOptions.breakPageOnLsxChange !== false;
  const isNesting = mode === 'nesting';

  const pages = useMemo(
    () => paginatePdfEntries(entries, perPage, lsx, breakOnLsxChange),
    [entries, perPage, lsx, breakOnLsxChange],
  );
  const nestingSheets = nesting?.sheets ?? [];
  const totalPages = isNesting ? Math.max(1, nestingSheets.length) : Math.max(1, pages.length);

  const [pageIdx, setPageIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    if (isNesting) {
      setPageIdx(Math.max(0, Math.min(Math.max(0, nestingSheets.length - 1), initialSheetIndex)));
    } else {
      const found = pages.findIndex((pg) => pg.some((e) => e.id === activeItemId));
      setPageIdx(found >= 0 ? found : 0);
    }
  }, [open, isNesting, initialSheetIndex, nestingSheets.length, pages, activeItemId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        setPageIdx((p) => Math.max(0, p - 1));
      } else if (e.key === 'ArrowRight') {
        setPageIdx((p) => Math.min(totalPages - 1, p + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, totalPages, onClose]);

  if (!open) return null;

  const safeIdx = Math.max(0, Math.min(totalPages - 1, pageIdx));
  const curPage = pages[safeIdx] ?? pages[0] ?? [];
  const topEntry = curPage[0] ?? entries[0];
  const bottomEntry = perPage === 2 ? (curPage[1] ?? null) : null;
  const pageLsx = topEntry ? (topEntry.lsx ?? topEntry.meta.lsx ?? lsx).trim() : lsx.trim();
  const lsxFooter = pageLsx.length > 0 ? ` · LSX ${pageLsx}` : '';
  const activeSheet = nestingSheets[safeIdx] ?? nestingSheets[0] ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[94vh] w-full max-w-[1160px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Top bar điều khiển in & xuất PDF */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 bg-slate-950 px-4 py-2.5 text-xs text-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 font-bold text-white">
              {isNesting ? (
                <Layers className="h-4 w-4 text-emerald-400" />
              ) : (
                <FileText className="h-4 w-4 text-sky-400" />
              )}
              <span>
                {isNesting
                  ? 'Xem trước PDF Trải tấm (A4 Ngang · Đen trắng 100%)'
                  : 'Xem trước Bản vẽ Đột PDF (A4 Ngang · Đen trắng 100%)'}
              </span>
            </div>

            {!isNesting && (
              <>
                <div className="h-4 w-px bg-slate-700" />

                <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 1 })}
                    className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      perPage === 1
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    1 mục / trang A4
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 2 })}
                    className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      perPage === 2
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    2 mục / trang A4
                  </button>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-300">
                  <input
                    type="checkbox"
                    checked={pdfOptions.roundSymmetricInteger}
                    onChange={(e) =>
                      onChangePdfOptions({
                        ...pdfOptions,
                        roundSymmetricInteger: e.target.checked,
                      })
                    }
                    className="accent-sky-500"
                  />
                  <span>Làm tròn bước lỗ đối xứng</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-300">
                  <input
                    type="checkbox"
                    checked={breakOnLsxChange}
                    onChange={(e) =>
                      onChangePdfOptions({
                        ...pdfOptions,
                        breakPageOnLsxChange: e.target.checked,
                      })
                    }
                    className="accent-sky-500"
                  />
                  <span>Ngắt trang khi đổi LSX</span>
                </label>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px]">
              <button
                type="button"
                disabled={safeIdx <= 0}
                onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                className="rounded p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                title="Trang trước"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-semibold tabular-nums text-slate-200">
                {isNesting ? 'Tấm' : 'Trang'} {safeIdx + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safeIdx >= totalPages - 1}
                onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                className="rounded p-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                title="Trang sau"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {isNesting ? (
              <button
                type="button"
                disabled={nestingSheets.length === 0 || !onDownloadNestingPdf}
                onClick={onDownloadNestingPdf}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-[11px] font-bold text-white shadow hover:bg-emerald-500 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Tải PDF Trải tấm ({nestingSheets.length} tấm)
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onDownloadSinglePdf}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-700/80 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-600"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải PDF mục này
                </button>

                <button
                  type="button"
                  disabled={!canDownloadBatch}
                  onClick={onDownloadBatchPdf}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải PDF cả DS ({entries.length})
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Đóng (ESC)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Khổ giấy trắng A4 ngang 100% Đen Trắng mô phỏng bản in thật */}
        <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-800/90 p-5">
          <div className="flex aspect-[297/210] w-full max-w-[1020px] flex-col overflow-hidden rounded-sm border border-black bg-white shadow-2xl">
            {isNesting ? (
              activeSheet && nesting ? (
                <NestingSheetBwSvg lsx={lsx} sheet={activeSheet} nesting={nesting} />
              ) : (
                <div className="flex flex-1 items-center justify-center bg-white p-6 text-sm font-bold text-black">
                  Chưa có tấm tôn nào để xem trước PDF Trải tấm.
                </div>
              )
            ) : (
              <>
                {perPage === 1 ? (
                  topEntry && (
                    <PreviewSlotCard
                      lsx={lsx}
                      entry={topEntry}
                      isActive={true}
                      compact={false}
                      roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                      onClick={() => onSelectEntry(topEntry.id)}
                    />
                  )
                ) : (
                  <div className="flex flex-1 flex-col">
                    <div className="flex h-1/2 min-h-0 flex-col">
                      {topEntry && (
                        <PreviewSlotCard
                          lsx={lsx}
                          entry={topEntry}
                          isActive={topEntry.id === activeItemId}
                          compact={true}
                          roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                          onClick={() => onSelectEntry(topEntry.id)}
                        />
                      )}
                    </div>

                    <div className="relative flex h-0 items-center justify-center border-t border-dashed border-black">
                      <span className="bg-white px-2 text-[9px] font-semibold uppercase tracking-wider text-black">
                        Đường cắt chia 2 mục / trang A4
                      </span>
                    </div>

                    <div className="flex h-1/2 min-h-0 flex-col">
                      {bottomEntry ? (
                        <PreviewSlotCard
                          lsx={lsx}
                          entry={bottomEntry}
                          isActive={bottomEntry.id === activeItemId}
                          compact={true}
                          roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                          onClick={() => onSelectEntry(bottomEntry.id)}
                        />
                      ) : (
                        <div className="flex flex-1 items-center justify-center bg-white p-4">
                          <div className="rounded-lg border border-dashed border-black px-6 py-4 text-center text-xs text-black">
                            {breakOnLsxChange
                              ? 'Trang A4 này chỉ chứa mục thuộc cùng số LSX — mục tiếp theo có số LSX khác đã tự ngắt sang trang mới.'
                              : 'Trang cuối danh sách.'}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-black bg-white px-4 py-1 text-[10px] text-black">
                  <span>
                    EUS-BichV · EUSTEEL Hải Phòng{lsxFooter}
                  </span>
                  <span>
                    Trang {safeIdx + 1} / {totalPages} · {perPage} mục / trang A4
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
