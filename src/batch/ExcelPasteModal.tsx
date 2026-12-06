import React, { useMemo, useState } from 'react';
import { ClipboardPaste, Download, FileSpreadsheet, X } from 'lucide-react';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  Phase1FlangeId,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../core/types';
import { parseExcelPaste, SAMPLE_EXCEL_TSV } from './excelPasteParser';
import { exportExcelTemplateFile } from './excelTemplateExporter';

interface ExcelPasteModalProps {
  open: boolean;
  defaultLsx?: string;
  nextItemNumber: number;
  onClose: () => void;
  onImport: (items: BatchFlangeItem[], mode: 'append' | 'replace') => void;
}

function getTypeLabel(type: Phase1FlangeId): string {
  switch (type) {
    case 'bich-v-vuong':
      return 'V Chuẩn';
    case 'bich-v8':
      return 'V8';
    case 'bich-u-vuong':
      return 'Bích U';
    case 'vanh-v-tron':
      return 'Vành Tròn';
    case 'bich-v-tuy-chon':
      return 'V Tùy chọn';
    case 'tai-treo-v':
      return 'Tai treo V';
    case 'tai-treo-u':
      return 'Tai treo U';
  }
}

function summarizeItem(item: BatchFlangeItem): string {
  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return `L1=${p.L1} · L2=${p.L2} · W=${p.W} · t=${p.thickness}mm`;
  }
  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return `L1=${p.L1} · L2=${p.L2} · L3=${p.L3} · W=${p.W} · t=${p.thickness}mm`;
  }
  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    return `Ø${p.dIn} · W${p.rimWidth} · t=${p.thickness}mm · ${p.segments} mảnh Lego`;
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
  const ductTxt =
    item.flangeType === 'bich-v8' || item.flangeType === 'bich-u-vuong'
      ? ''
      : ` · ${p.ductType === 'normal' ? 'Thường' : p.ductType}`;
  const modTxt = (p.moduleSplit?.count ?? 1) >= 2 ? ` · Chia ${p.moduleSplit?.count}L` : '';
  return `${p.L}×${p.W} · ${spec}×${p.thickness}mm${ductTxt} · ${p.orientation === 'inward' ? 'Trong' : 'Ngoài'}${modTxt}`;
}

export const ExcelPasteModal: React.FC<ExcelPasteModalProps> = ({
  open,
  defaultLsx = '',
  nextItemNumber,
  onClose,
  onImport,
}) => {
  const [rawText, setRawText] = useState('');

  const parsed = useMemo(
    () => parseExcelPaste(rawText, nextItemNumber, defaultLsx),
    [rawText, nextItemNumber, defaultLsx],
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-sky-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Dán danh sách đa LSX từ Excel / Google Sheets
              </h2>
              <p className="text-[11px] text-slate-500">
                Hỗ trợ đủ 7 loại (V Chuẩn, V8, Bích U, Vành tròn, V Tùy chọn, Tai treo V/U) · Copy
                thẳng từ file Excel mẫu
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            <span>
              Thứ tự cột:{' '}
              <strong className="text-slate-800">
                LSX | Mục | Loại | L/D_in/L1 | W/W_rim/W_tai | Quy cách | Dày t | Hệ ống | Chiều | SL | Lỗ đột | Chia lỗ | Liên kết | Chia L
              </strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => exportExcelTemplateFile()}
                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Download className="h-3 w-3" /> Tải Excel mẫu (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_EXCEL_TSV)}
                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-50"
              >
                <ClipboardPaste className="h-3 w-3" /> Chèn dữ liệu mẫu
              </button>
            </div>
          </div>

          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Dán (Ctrl+V) dữ liệu từ Excel hoặc Google Sheets vào đây..."
            className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-800 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
          />

          {parsed.errors.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
              {parsed.errors.map((err, i) => (
                <div key={i}>• {err}</div>
              ))}
            </div>
          )}

          {parsed.items.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
                Nhận diện hợp lệ: <strong className="text-sky-700">{parsed.items.length} mục</strong>
              </div>
              <div className="max-h-52 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-3 py-1.5">LSX</th>
                      <th className="px-3 py-1.5">Mục</th>
                      <th className="px-3 py-1.5">Loại</th>
                      <th className="px-3 py-1.5">Thông số chính</th>
                      <th className="px-3 py-1.5 text-right">SL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsed.items.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 font-mono text-[11px] text-slate-600">
                          {item.meta.lsx || defaultLsx || '—'}
                        </td>
                        <td className="px-3 py-1.5 font-bold text-slate-900">{item.meta.itemNo}</td>
                        <td className="px-3 py-1.5">
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                            {getTypeLabel(item.flangeType)}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-slate-700">{summarizeItem(item)}</td>
                        <td className="px-3 py-1.5 text-right font-semibold tabular-nums">
                          {item.meta.quantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={parsed.items.length === 0}
            onClick={() => {
              onImport(parsed.items, 'replace');
              setRawText('');
              onClose();
            }}
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
          >
            Thay thế danh sách ({parsed.items.length})
          </button>
          <button
            type="button"
            disabled={parsed.items.length === 0}
            onClick={() => {
              onImport(parsed.items, 'append');
              setRawText('');
              onClose();
            }}
            className="rounded-lg bg-sky-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
          >
            Thêm vào danh sách ({parsed.items.length} mục)
          </button>
        </div>
      </div>
    </div>
  );
};
