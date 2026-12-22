import React, { useEffect, useMemo, useRef } from 'react';
import { Download, FileText, Layers, Save, X } from 'lucide-react';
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
  onSaveHistory?: () => void;
  savingHistory?: boolean;
  onClose: () => void;
}

/**
 * Cửa sổ xem trước bản in PDF A4 ngang (100% Đen Trắng #000000/#FFFFFF chuẩn bản vẽ xưởng)
 * Hỗ trợ cuộn dọc liên tục cho cả Bản vẽ Đột ('punch') và Trải tấm ('nesting').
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
  onSaveHistory,
  savingHistory = false,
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

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageNodeRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const targetIdx = isNesting
      ? Math.max(0, Math.min(Math.max(0, nestingSheets.length - 1), initialSheetIndex))
      : Math.max(
          0,
          pages.findIndex((pg) => pg.some((e) => e.id === activeItemId)),
        );

    const rafId = window.requestAnimationFrame(() => {
      if (targetIdx > 0 && pageNodeRefs.current[targetIdx]) {
        pageNodeRefs.current[targetIdx]?.scrollIntoView({ behavior: 'auto', block: 'start' });
      } else if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, isNesting, initialSheetIndex, nestingSheets.length, pages, activeItemId]);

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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[94vh] w-full max-w-[1160px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Top bar điều khiển in & xuất PDF */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700 bg-slate-950 px-4 py-2.5 text-xs text-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              {isNesting ? (
                <Layers className="h-4 w-4 text-emerald-400" />
              ) : (
                <FileText className="h-4 w-4 text-sky-400" />
              )}
              <span>{isNesting ? 'Xem trước PDF Trải tấm' : 'Xem trước Bản vẽ Đột PDF'}</span>
            </div>

            {!isNesting && (
              <>
                <div className="h-4 w-px bg-slate-700" />

                <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangePdfOptions({ ...pdfOptions, itemsPerPage: 1 })}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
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
                    className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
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
                  <span>Làm tròn DIM</span>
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
            <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-200">
              {isNesting ? `Tổng ${nestingSheets.length} tấm` : `Tổng ${pages.length} trang`}
            </span>

            {isNesting ? (
              <button
                type="button"
                disabled={nestingSheets.length === 0 || !onDownloadNestingPdf}
                onClick={onDownloadNestingPdf}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-[11px] font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Tải PDF Trải tấm ({nestingSheets.length} tấm)
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onDownloadSinglePdf}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-700/80 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-600"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải PDF mục này
                </button>

                <button
                  type="button"
                  disabled={!canDownloadBatch}
                  onClick={onDownloadBatchPdf}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải PDF cả DS ({entries.length})
                </button>
              </>
            )}

            {onSaveHistory && (
              <button
                type="button"
                disabled={savingHistory || (isNesting ? nestingSheets.length === 0 : entries.length === 0)}
                onClick={onSaveHistory}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/60 bg-indigo-950/70 px-3 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-900 disabled:opacity-40"
                title="Lưu lịch sử vẽ hiện tại thành File Vẽ"
              >
                <Save className="h-3.5 w-3.5 text-indigo-300" />
                <span>{savingHistory ? 'Đang lưu...' : 'Lưu lịch sử'}</span>
              </button>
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

        {/* Vùng cuộn dọc liên tục các trang A4 ngang 100% Đen Trắng */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-slate-800/90 px-5 py-6">
          <div className="mx-auto flex w-full max-w-[1020px] flex-col items-center gap-6">
            {isNesting ? (
              nestingSheets.length > 0 && nesting ? (
                nestingSheets.map((sheet, sIdx) => (
                  <div
                    key={sheet.sheetIndex}
                    ref={(el) => {
                      pageNodeRefs.current[sIdx] = el;
                    }}
                    className="w-full"
                  >
                    <div className="mb-1.5 flex items-center justify-end">
                      <span className="rounded bg-slate-900/90 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-200 border border-slate-700">
                        Tấm {sIdx + 1} / {nestingSheets.length}
                      </span>
                    </div>
                    <div className="flex aspect-[297/210] w-full shrink-0 flex-col overflow-hidden rounded-sm border border-black bg-white shadow-2xl">
                      <NestingSheetBwSvg lsx={lsx} sheet={sheet} nesting={nesting} />
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex aspect-[297/210] w-full shrink-0 items-center justify-center rounded-sm border border-black bg-white p-6 text-sm font-bold text-black shadow-2xl">
                  Chưa có tấm tôn nào để xem trước PDF Trải tấm.
                </div>
              )
            ) : pages.length > 0 ? (
              pages.map((pageEntries, pIdx) => {
                const topEntry = pageEntries[0] ?? entries[0];
                const bottomEntry = perPage === 2 ? (pageEntries[1] ?? null) : null;
                return (
                  <div
                    key={pIdx}
                    ref={(el) => {
                      pageNodeRefs.current[pIdx] = el;
                    }}
                    className="w-full"
                  >
                    <div className="mb-1.5 flex items-center justify-end">
                      <span className="rounded border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-200">
                        Trang {pIdx + 1} / {totalPages}
                      </span>
                    </div>
                    <div className="flex aspect-[297/210] w-full shrink-0 flex-col overflow-hidden rounded-sm border border-black bg-white shadow-2xl">
                      {perPage === 1 ? (
                        topEntry && (
                          <PreviewSlotCard
                            lsx={lsx}
                            entry={topEntry}
                            isActive={topEntry.id === activeItemId}
                            compact={false}
                            roundSymmetricInteger={pdfOptions.roundSymmetricInteger}
                            onClick={() => onSelectEntry(topEntry.id)}
                          />
                        )
                      ) : (
                        <div className="flex flex-1 flex-col min-h-0">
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

                      <div className="flex items-center justify-end border-t border-black bg-white px-4 py-1 text-[10px] text-black">
                        <span>
                          Trang {pIdx + 1} / {totalPages}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="flex aspect-[297/210] w-full shrink-0 items-center justify-center rounded-sm border border-black bg-white p-6 text-sm font-bold text-black shadow-2xl">
                Chưa có bản vẽ đột nào để xem trước.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
