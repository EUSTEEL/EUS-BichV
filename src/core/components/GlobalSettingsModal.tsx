import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FolderKey,
  FolderOpen,
  HardDrive,
  History,
  Layers,
  RotateCcw,
  Ruler,
  Save,
  Settings,
  Terminal,
  Trash2,
  Unlink,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { ACI_COLOR_PRESETS, aciToCssHex, DEFAULT_DXF_COLORS } from '../dxfExporter';
import { triggerFileDownload } from '../fileNaming';
import {
  createDefaultGlobalSettings,
  exportGlobalSettingsJson,
  normalizeGlobalSettings,
  parseGlobalSettingsJson,
  saveGlobalSettings,
} from '../globalSettings';
import {
  disconnectPcHistoryDirectory,
  exportHistoryBundleJson,
  formatLocalDateYYYYMMDD,
  getHistoryStorageStatus,
  importHistoryRecordsToStorage,
  listDrawingHistory,
  parseHistoryImportPayload,
  pickPcHistoryDirectory,
  reconnectPcHistoryDirectoryPermission,
} from '../historyStorage';
import type {
  DxfLayerColors,
  GlobalSettings,
  HistoryStorageStatus,
  NestingPackDirection,
  NestingRotationMode,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

export type SettingsTab = 'geometry' | 'holes' | 'output' | 'quickText' | 'historySheet';

interface GlobalSettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  settings: GlobalSettings;
  onSave: (next: GlobalSettings) => void;
  onOpenHistoryModal?: () => void;
  onHistoryStorageChanged?: (status: HistoryStorageStatus) => void;
  onClose: () => void;
}

const inputCls =
  'w-full rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-sky-400 focus:ring-1 focus:ring-sky-400 tabular-nums';
const labelCls = 'block text-[11px] font-semibold text-slate-300 mb-1';

export const GlobalSettingsModal: React.FC<GlobalSettingsModalProps> = ({
  open,
  initialTab = 'geometry',
  settings,
  onSave,
  onOpenHistoryModal,
  onHistoryStorageChanged,
  onClose,
}) => {
  const [draft, setDraft] = useState<GlobalSettings>(() => normalizeGlobalSettings(settings));
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [importError, setImportError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [newSheetW, setNewSheetW] = useState<number>(1250);
  const [newSheetL, setNewSheetL] = useState<number>(3200);
  const [historyStatus, setHistoryStatus] = useState<HistoryStorageStatus | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const historyImportInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(normalizeGlobalSettings(settings));
      setActiveTab(initialTab);
      setImportError(null);
      setStatusNote(null);
    }
  }, [open, settings, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getHistoryStorageStatus().then((st) => {
      if (cancelled) return;
      setHistoryStatus(st);
      setDraft((prev) => ({
        ...prev,
        history: {
          ...prev.history,
          pcFolderName: st.folderName,
        },
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updateHoles = (patch: Partial<GlobalSettings['holes']>) =>
    setDraft((prev) => ({ ...prev, holes: { ...prev.holes, ...patch } }));

  const updateGeometry = (patch: Partial<GlobalSettings['geometry']>) =>
    setDraft((prev) => ({ ...prev, geometry: { ...prev.geometry, ...patch } }));

  const updateOutput = (patch: Partial<GlobalSettings['output']>) =>
    setDraft((prev) => ({ ...prev, output: { ...prev.output, ...patch } }));

  const updateHistory = (patch: Partial<GlobalSettings['history']>) =>
    setDraft((prev) => ({ ...prev, history: { ...prev.history, ...patch } }));

  const handlePickPcFolder = async () => {
    setHistoryBusy(true);
    setImportError(null);
    try {
      const picked = await pickPcHistoryDirectory();
      if (!picked) {
        setHistoryBusy(false);
        return;
      }
      setHistoryStatus(picked.status);
      onHistoryStorageChanged?.(picked.status);
      updateHistory({ pcFolderName: picked.folderName });
      setStatusNote(`Đã chọn thư mục lưu trên máy tính: "${picked.folderName}".`);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Không thể chọn thư mục lưu trên máy tính.',
      );
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleReconnectPcFolder = async () => {
    setHistoryBusy(true);
    setImportError(null);
    try {
      const next = await reconnectPcHistoryDirectoryPermission();
      setHistoryStatus(next);
      onHistoryStorageChanged?.(next);
      if (next.permission === 'granted') {
        setStatusNote(`Đã cấp lại quyền đọc/ghi cho thư mục "${next.folderName}".`);
      } else {
        setImportError(
          'Chưa được cấp quyền đọc/ghi thư mục trên máy tính. Hệ thống sẽ tạm lưu vào Bộ nhớ trình duyệt.',
        );
      }
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Không thể xin lại quyền thư mục trên máy tính.',
      );
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleDisconnectPcFolder = async () => {
    setHistoryBusy(true);
    setImportError(null);
    try {
      const next = await disconnectPcHistoryDirectory();
      setHistoryStatus(next);
      onHistoryStorageChanged?.(next);
      updateHistory({ pcFolderName: null });
      setStatusNote(
        'Đã ngắt kết nối thư mục trên máy tính. Hệ thống chuyển sang lưu vào Bộ nhớ trình duyệt.',
      );
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Không thể ngắt kết nối thư mục trên máy tính.',
      );
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleExportAllHistoryJson = async () => {
    setHistoryBusy(true);
    setImportError(null);
    try {
      const listed = await listDrawingHistory({ interactivePermission: true });
      if (listed.records.length === 0) {
        setStatusNote('Chưa có File Vẽ nào trong lịch sử để sao lưu.');
        return;
      }
      const json = exportHistoryBundleJson(listed.records);
      const fn = `EUS-BichV-LichSu-${formatLocalDateYYYYMMDD()}.json`;
      triggerFileDownload(json, fn, 'application/json');
      setStatusNote(`Đã sao lưu ${listed.records.length} File Vẽ thành công.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Không thể sao lưu lịch sử vẽ.');
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleImportHistoryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setHistoryBusy(true);
    setImportError(null);
    try {
      const collected = [];
      const errors: string[] = [];
      for (const f of files) {
        const text = await f.text();
        const parsed = parseHistoryImportPayload(text, f.name);
        if (parsed.error) errors.push(`${f.name}: ${parsed.error}`);
        else collected.push(...parsed.records);
      }
      if (collected.length === 0) {
        setImportError(errors[0] ?? 'Không tìm thấy File Vẽ hợp lệ trong tệp đã chọn.');
        return;
      }
      const res = await importHistoryRecordsToStorage(collected, {
        overwrite: false,
        interactivePermission: true,
      });
      const st = await getHistoryStorageStatus();
      setHistoryStatus(st);
      onHistoryStorageChanged?.(st);
      setStatusNote(
        `Đã nhập ${res.importedCount} File Vẽ vào ${
          res.backend === 'pc-folder' ? `thư mục "${res.locationName}"` : 'Bộ nhớ trình duyệt'
        }.`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Không thể nhập File Vẽ.');
    } finally {
      setHistoryBusy(false);
    }
  };

  const handleResetDefaults = () => {
    setDraft(createDefaultGlobalSettings());
    setImportError(null);
    setStatusNote('Đã khôi phục thông số mặc định xưởng (chưa lưu cho đến khi bấm Lưu cài đặt).');
  };

  const handleExportJson = () => {
    const json = exportGlobalSettingsJson(draft);
    triggerFileDownload(json, 'EUS-BichV-Settings.json', 'application/json');
    setStatusNote('Đã xuất File cài đặt thành công.');
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = parseGlobalSettingsJson(text);
      if (res.error || !res.settings) {
        setImportError('Không thể đọc File cài đặt. Vui lòng kiểm tra lại tệp đã chọn.');
        setStatusNote(null);
      } else {
        setDraft(res.settings);
        setImportError(null);
        setStatusNote(`Đã nạp File cài đặt từ "${file.name}". Bấm Lưu cài đặt để áp dụng.`);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleAddSheetPreset = () => {
    const w = Math.max(200, Math.min(4000, Math.round(newSheetW)));
    const l = Math.max(500, Math.min(15000, Math.round(newSheetL)));
    const id = `${w}x${l}`;
    if (draft.output.sheetPresets.some((p) => p.id === id)) {
      setStatusNote(`Khổ tôn ${w} × ${l} đã tồn tại trong danh sách.`);
      return;
    }
    const nextPresets = [
      ...draft.output.sheetPresets,
      { id, label: `${w} × ${l}`, sheetWidth: w, sheetLength: l },
    ];
    updateOutput({ sheetPresets: nextPresets, defaultSheetPresetId: id });
    setStatusNote(null);
  };

  const handleSave = () => {
    const saved = saveGlobalSettings(draft);
    onSave(saved);
    onClose();
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; soon?: boolean }> = [
    { id: 'geometry', label: '1. Bù trừ & Hình học', icon: <Ruler className="h-3.5 w-3.5" /> },
    { id: 'holes', label: '2. Quy chuẩn Lỗ đột', icon: <Wrench className="h-3.5 w-3.5" /> },
    { id: 'output', label: '3. Trải tấm, Khắc Số Mục & PDF', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'quickText', label: '4. Từ khóa Vẽ nhanh', icon: <Terminal className="h-3.5 w-3.5" />, soon: true },
    { id: 'historySheet', label: '5. Lịch sử vẽ', icon: <History className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700 bg-slate-950 px-4 py-3">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Cài đặt hệ thống — EUS-BichV</h2>
              <p className="text-[11px] text-slate-400">
                Tự động lưu trên trình duyệt · Hỗ trợ xuất/nhập File cài đặt đồng bộ giữa các máy xưởng
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex flex-wrap gap-1 border-b border-slate-800 bg-slate-950/60 px-4 pt-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-t-lg border-x border-t px-3 py-2 text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? 'border-slate-700 bg-slate-900 text-sky-300'
                  : 'border-transparent bg-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.soon && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                  Sắp ra mắt
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {importError && (
            <div className="mb-3 rounded-lg border border-red-500/60 bg-red-950/60 px-3 py-2 text-xs text-red-200">
              {importError}
            </div>
          )}
          {statusNote && (
            <div className="mb-3 rounded-lg border border-sky-500/50 bg-sky-950/50 px-3 py-2 text-xs text-sky-200">
              {statusNote}
            </div>
          )}

          {/* TAB 2: BẢNG QUY CHUẨN LỖ ĐỘT */}
          {activeTab === 'holes' && (
            <div className="space-y-5">
              <div className="rounded-lg border border-sky-500/40 bg-sky-950/25 p-3.5">
                <div className="mb-1 text-xs font-semibold text-sky-300">
                  Lỗ đột Tiêu chuẩn EUS (Chuẩn nhà máy mặc định 10×14 mm)
                </div>
                <p className="mb-3 text-[11px] text-slate-400">
                  Áp dụng tự động khi chọn <strong className="text-slate-200">Loại lỗ đột → Tiêu chuẩn EUS</strong>. Các chế độ <strong className="text-slate-200">Oval</strong> và <strong className="text-slate-200">Tròn</strong> tùy chỉnh sẽ nhập kích thước trực tiếp khi vẽ.
                </p>
                <div className="grid grid-cols-2 gap-3 sm:max-w-md">
                  <div>
                    <label className={labelCls}>Oval Rộng (mm)</label>
                    <NumericDraftInput
                      value={draft.holes.ovalSizes.D8.width}
                      min={2}
                      max={40}
                      onCommit={(v) => {
                        if (v === null) return;
                        const cur = draft.holes.ovalSizes.D8;
                        updateHoles({
                          ovalSizes: {
                            ...draft.holes.ovalSizes,
                            D8: {
                              width: v,
                              length: Math.max(v, cur.length),
                            },
                          },
                        });
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Oval Dài (mm)</label>
                    <NumericDraftInput
                      value={draft.holes.ovalSizes.D8.length}
                      min={draft.holes.ovalSizes.D8.width}
                      max={80}
                      onCommit={(v) => {
                        if (v === null) return;
                        const cur = draft.holes.ovalSizes.D8;
                        updateHoles({
                          ovalSizes: {
                            ...draft.holes.ovalSizes,
                            D8: {
                              ...cur,
                              length: Math.max(cur.width, v),
                            },
                          },
                        });
                      }}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Bước tối đa Tiêu chuẩn (mm)</label>
                  <NumericDraftInput
                    value={draft.holes.standardMaxStep}
                    min={30}
                    max={500}
                    onCommit={(v) => v !== null && updateHoles({ standardMaxStep: v })}
                    className={inputCls}
                  />
                </div>
                <div className="sm:col-span-2 flex items-center rounded-lg border border-sky-500/30 bg-sky-950/30 px-3 py-2 text-[11px] text-sky-200">
                  <span>
                    <strong className="text-sky-300">Chế độ Theo yêu cầu:</strong> Bước lỗ và
                    Mép min/max để trống mặc định, người dùng tự nhập trực tiếp theo từng mục hàng
                    trên thanh công cụ.
                  </span>
                </div>
                <div>
                  <label className={labelCls}>Đường kính lỗ Đinh tán D (mm)</label>
                  <NumericDraftInput
                    value={draft.holes.rivetDiameter}
                    min={2}
                    max={20}
                    onCommit={(v) => v !== null && updateHoles({ rivetDiameter: v })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Bước tối đa Đinh tán (mm)</label>
                  <NumericDraftInput
                    value={draft.holes.rivetMaxStep}
                    min={20}
                    max={300}
                    onCommit={(v) => v !== null && updateHoles({ rivetMaxStep: v })}
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: BÙ TRỪ & HÌNH HỌC */}
          {activeTab === 'geometry' && (
            <div className="space-y-5">
              {/* Bù trừ lắp ghép (Chuyển từ bảng vẽ vào Cài đặt) */}
              <div className="rounded-lg border border-sky-500/40 bg-sky-950/25 p-3">
                <div className="mb-1 text-xs font-medium text-sky-300">
                  Bù trừ lắp ghép (Áp dụng toàn hệ thống)
                </div>
                <p className="mb-2.5 text-[11px] text-slate-400">
                  Các giá trị bù trừ kích thước lòng bích L_CAD / W_CAD theo quy chuẩn xưởng EUSTEEL (mặc định +5 mm Quay Ngoài Ống Thường, -3 mm Quay Trong &amp; EI).
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Bù trừ Quay Ngoài Ống Thường (+mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.outwardWrapOffset}
                      min={-50}
                      max={50}
                      onCommit={(v) => v !== null && updateGeometry({ outwardWrapOffset: v })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Bù trừ Quay Trong &amp; EI (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.inwardInsertOffset}
                      min={-50}
                      max={50}
                      onCommit={(v) => v !== null && updateGeometry({ inwardInsertOffset: v })}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Gờ ngoài mặc định Bích U (G, mm)</label>
                  <NumericDraftInput
                    value={draft.geometry.uLipG}
                    min={4}
                    max={40}
                    onCommit={(v) => v !== null && updateGeometry({ uLipG: v })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Tim lỗ mép ngoài EI-120 V4 (mm)</label>
                  <NumericDraftInput
                    value={draft.geometry.ei120HoleEdgeV4}
                    min={3}
                    max={35}
                    onCommit={(v) => v !== null && updateGeometry({ ei120HoleEdgeV4: v })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Tim lỗ mép ngoài EI-120 V5 (mm)</label>
                  <NumericDraftInput
                    value={draft.geometry.ei120HoleEdgeV5}
                    min={3}
                    max={45}
                    onCommit={(v) => v !== null && updateGeometry({ ei120HoleEdgeV5: v })}
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelCls}>Hệ số chia mộng Lego</label>
                    <NumericDraftInput
                      value={draft.geometry.legoTabDivisor}
                      min={2}
                      max={6}
                      onCommit={(v) => v !== null && updateGeometry({ legoTabDivisor: v })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Khe hở Lego (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.legoClearance}
                      min={0}
                      max={2}
                      onCommit={(v) => v !== null && updateGeometry({ legoClearance: v })}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {/* Ngưỡng tự động chọn Cạnh ngắn phủ */}
              <div className="rounded-lg border border-indigo-500/30 bg-slate-950/60 p-3">
                <div className="mb-1 text-xs font-medium text-indigo-300">
                  Ngưỡng tự động chọn Cạnh ngắn phủ
                </div>
                <p className="mb-2.5 text-[11px] text-slate-400">
                  Ưu tiên 1: Nếu chia mảnh 1 chiều (L hoặc W), chiều không chia sẽ phủ. Ưu tiên 2: Khi
                  chưa chia (hoặc chia 2 chiều), nếu chiều dài vượt ngưỡng 1 và chiều ngắn vượt ngưỡng 2 thì
                  tự động chọn cạnh ngắn phủ.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Ngưỡng chiều dài L &gt; (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.autoShortOuterLongThreshold ?? 2000}
                      min={500}
                      max={10000}
                      onCommit={(v) =>
                        v !== null && updateGeometry({ autoShortOuterLongThreshold: v })
                      }
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Ngưỡng chiều ngắn W &gt; (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.autoShortOuterShortThreshold ?? 500}
                      min={100}
                      max={5000}
                      onCommit={(v) =>
                        v !== null && updateGeometry({ autoShortOuterShortThreshold: v })
                      }
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {/* Khấu Chấn */}
              <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-300">
                    Khấu Chấn trên biên phôi
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.geometry.bendNotchEnabled}
                      onChange={(e) => updateGeometry({ bendNotchEnabled: e.target.checked })}
                      className="accent-amber-500"
                    />
                    Bật Khấu Chấn mặc định
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Rộng miệng Khấu Chấn (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.bendNotchWidth}
                      min={0.2}
                      max={5}
                      onCommit={(v) => v !== null && updateGeometry({ bendNotchWidth: v })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Chiều sâu Khấu Chấn (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.bendNotchDepth}
                      min={0.5}
                      max={6}
                      onCommit={(v) => v !== null && updateGeometry({ bendNotchDepth: v })}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              {/* Mặc định Tai treo V & U */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                  <div className="mb-2 text-xs font-medium text-sky-300">
                    Thông số mặc định Tai V (chữ L)
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className={labelCls}>L1</label>
                      <NumericDraftInput
                        value={draft.geometry.taiV.L1}
                        min={10}
                        max={500}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiV: { ...draft.geometry.taiV, L1: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>L2</label>
                      <NumericDraftInput
                        value={draft.geometry.taiV.L2}
                        min={10}
                        max={500}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiV: { ...draft.geometry.taiV, L2: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Rộng W</label>
                      <NumericDraftInput
                        value={draft.geometry.taiV.W}
                        min={12}
                        max={300}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiV: { ...draft.geometry.taiV, W: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Bo tròn R</label>
                      <NumericDraftInput
                        value={draft.geometry.taiV.filletR}
                        min={0}
                        max={25}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiV: { ...draft.geometry.taiV, filletR: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Vát C</label>
                      <NumericDraftInput
                        value={draft.geometry.taiV.chamferC}
                        min={0}
                        max={25}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiV: { ...draft.geometry.taiV, chamferC: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                  <div className="mb-2 text-xs font-medium text-sky-300">
                    Thông số mặc định Tai U (chữ U)
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className={labelCls}>L1</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.L1}
                        min={10}
                        max={500}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, L1: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>L2 (cổ)</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.L2}
                        min={2}
                        max={500}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, L2: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>L3 (hàn)</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.L3}
                        min={10}
                        max={500}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, L3: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Rộng W</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.W}
                        min={12}
                        max={300}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, W: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Bo tròn R</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.filletR}
                        min={0}
                        max={25}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, filletR: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Vát C</label>
                      <NumericDraftInput
                        value={draft.geometry.taiU.chamferC}
                        min={0}
                        max={25}
                        onCommit={(v) =>
                          v !== null &&
                          updateGeometry({ taiU: { ...draft.geometry.taiU, chamferC: v } })
                        }
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: TRẢI TẤM, MARK & PDF */}
          {activeTab === 'output' && (
            <div className="space-y-5">
              {/* Khổ tôn thư viện xưởng */}
              <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                <div className="mb-2 text-xs font-medium text-sky-300">
                  Danh sách Khổ tôn Trải tấm & Khổ mặc định
                </div>
                <div className="space-y-1.5">
                  {draft.output.sheetPresets.map((sp) => {
                    const isDefault = draft.output.defaultSheetPresetId === sp.id;
                    return (
                      <div
                        key={sp.id}
                        className={`flex items-center justify-between rounded border px-3 py-1.5 text-xs ${
                          isDefault
                            ? 'border-sky-500/70 bg-sky-950/40 text-white'
                            : 'border-slate-800 bg-slate-900 text-slate-300'
                        }`}
                      >
                        <label className="flex cursor-pointer items-center gap-2 font-semibold">
                          <input
                            type="radio"
                            name="defaultSheetPreset"
                            checked={isDefault}
                            onChange={() => updateOutput({ defaultSheetPresetId: sp.id })}
                            className="accent-sky-500"
                          />
                          <span>
                            {sp.sheetWidth} × {sp.sheetLength} mm
                          </span>
                          {isDefault && (
                            <span className="rounded bg-sky-600/40 px-1.5 py-0.5 text-[10px] text-sky-200">
                              Mặc định
                            </span>
                          )}
                        </label>
                        {draft.output.sheetPresets.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const filtered = draft.output.sheetPresets.filter(
                                (p) => p.id !== sp.id,
                              );
                              updateOutput({
                                sheetPresets: filtered,
                                defaultSheetPresetId:
                                  isDefault && filtered[0]
                                    ? filtered[0].id
                                    : draft.output.defaultSheetPresetId,
                              });
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-red-900/60 hover:text-red-300"
                            title="Xóa khổ tôn"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-800 pt-2.5">
                  <div className="w-28">
                    <label className={labelCls}>Rộng W (mm)</label>
                    <NumericDraftInput
                      value={newSheetW}
                      min={200}
                      max={4000}
                      integer
                      onCommit={(v) => v !== null && setNewSheetW(v)}
                      className={inputCls}
                    />
                  </div>
                  <div className="w-32">
                    <label className={labelCls}>Dài L (mm)</label>
                    <NumericDraftInput
                      value={newSheetL}
                      min={500}
                      max={15000}
                      integer
                      onCommit={(v) => v !== null && setNewSheetL(v)}
                      className={inputCls}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddSheetPreset}
                    className="rounded border border-sky-500/60 bg-sky-700/70 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-600"
                  >
                    + Thêm khổ tôn
                  </button>
                </div>
              </div>

              {/* Tham số Nesting */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Lề Tấm (mm)</label>
                  <NumericDraftInput
                    value={draft.output.nestingMargin}
                    min={0}
                    max={50}
                    onCommit={(v) => v !== null && updateOutput({ nestingMargin: v })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Khoảng hở giữa các phôi (mm)</label>
                  <NumericDraftInput
                    value={draft.output.nestingGap}
                    min={0}
                    max={50}
                    onCommit={(v) => v !== null && updateOutput({ nestingGap: v })}
                    className={inputCls}
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.output.nestingCoEdge}
                    onChange={(e) => updateOutput({ nestingCoEdge: e.target.checked })}
                    className="accent-sky-500"
                  />
                  Bật Cắt Trùng Đường (khử cạnh chung) mặc định
                </label>
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-200">
                      Chế độ xoay phôi mặc định khi Trải tấm
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Xếp theo hướng tấm tôn (0° / 90° / 0°-90°) hoặc Xoay thông minh tối ưu tôn thừa
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: '0', lbl: '0°' },
                        { id: '90', lbl: '90°' },
                        { id: '0-90', lbl: '0°/90°' },
                        { id: 'smart', lbl: 'Thông minh' },
                      ] as Array<{ id: NestingRotationMode; lbl: string }>
                    ).map((rm) => {
                      const curMode: NestingRotationMode =
                        draft.output.nestingRotationMode ??
                        (draft.output.nestingSmartRotate ? 'smart' : '0');
                      return (
                        <button
                          key={rm.id}
                          type="button"
                          onClick={() =>
                            updateOutput({
                              nestingRotationMode: rm.id,
                              nestingSmartRotate: rm.id === 'smart',
                            })
                          }
                          className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                            curMode === rm.id
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-800 text-slate-300'
                          }`}
                        >
                          {rm.lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-200">
                      Hướng xếp phôi mặc định
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Chọn xếp theo hàng ngang (Trái → Phải) hoặc xếp cột đứng (Dưới → Lên)
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'left-to-right', lbl: 'Trái → Phải' },
                        { id: 'bottom-to-top', lbl: 'Dưới → Lên' },
                      ] as { id: NestingPackDirection; lbl: string }[]
                    ).map((dir) => (
                      <button
                        key={dir.id}
                        type="button"
                        onClick={() => updateOutput({ nestingPackDirection: dir.id })}
                        className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                          (draft.output.nestingPackDirection ?? 'left-to-right') === dir.id
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-300'
                        }`}
                      >
                        {dir.lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Khắc Số Mục (Laser DXF) & PDF */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2.5 rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                  <div className="text-xs font-medium text-amber-300">Khắc Số Mục (Laser DXF)</div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.output.markDefaultEnabled}
                      onChange={(e) => updateOutput({ markDefaultEnabled: e.target.checked })}
                      className="accent-amber-500"
                    />
                    Mặc định BẬT Khắc Số Mục trong DXF
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-slate-300">
                          Chiều cao chữ
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-sky-300">
                          <input
                            type="checkbox"
                            checked={draft.output.markHeight === null}
                            onChange={(e) =>
                              updateOutput({ markHeight: e.target.checked ? null : 8 })
                            }
                            className="accent-sky-500"
                          />
                          Tự động
                        </label>
                      </div>
                      <NumericDraftInput
                        value={draft.output.markHeight}
                        allowEmpty
                        disabled={draft.output.markHeight === null}
                        placeholder="Auto (6–10)"
                        min={5}
                        max={12}
                        onCommit={(v) => updateOutput({ markHeight: v })}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Cách đầu phôi (mm)</label>
                      <NumericDraftInput
                        value={draft.output.markEdgeOffset}
                        min={5}
                        max={150}
                        onCommit={(v) => v !== null && updateOutput({ markEdgeOffset: v })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                  <div className="text-xs font-medium text-sky-300">Bản vẽ Đột PDF A4</div>
                  <div>
                    <label className={labelCls}>Bố cục trang mặc định</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateOutput({ pdfItemsPerPage: 1 })}
                        className={`rounded border py-1 text-xs font-medium ${
                          draft.output.pdfItemsPerPage === 1
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-300'
                        }`}
                      >
                        1 mục / trang
                      </button>
                      <button
                        type="button"
                        onClick={() => updateOutput({ pdfItemsPerPage: 2 })}
                        className={`rounded border py-1 text-xs font-medium ${
                          draft.output.pdfItemsPerPage === 2
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-300'
                        }`}
                      >
                        2 mục / trang
                      </button>
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.output.pdfBreakOnLsxChange}
                      onChange={(e) => updateOutput({ pdfBreakOnLsxChange: e.target.checked })}
                      className="accent-sky-500"
                    />
                    Tự ngắt sang trang mới khi đổi số LSX
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.output.pdfRoundSymmetricInteger}
                      onChange={(e) =>
                        updateOutput({ pdfRoundSymmetricInteger: e.target.checked })
                      }
                      className="accent-sky-500"
                    />
                    Làm tròn DIM (72.5 → 72 - 72)
                  </label>
                </div>
              </div>

              {/* Bảng màu Layer DXF (Bodor Thinker 3.0) */}
              <div className="space-y-2.5 rounded-lg border border-yellow-500/30 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-yellow-300">
                      Bảng màu Layer DXF (Bodor Thinker 3.0)
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Mặc định đường cắt Layer <code className="text-yellow-300">CUT</code> dùng
                      màu Vàng ACI 2 — Ô 1 Big Graph để nạp thẳng Bodor không cắt nhầm khung tôn.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateOutput({ dxfColors: { ...DEFAULT_DXF_COLORS } })}
                    className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Đặt lại màu Bodor mặc định
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(
                    [
                      {
                        key: 'cut',
                        label: 'Layer CUT (Đường cắt CNC)',
                      },
                      {
                        key: 'mark',
                        label: 'Khắc Số Mục (Laser DXF)',
                      },
                      {
                        key: 'sheet',
                        label: 'Layer SHEET (Khung khổ tôn)',
                      },
                    ] as const
                  ).map(({ key, label }) => {
                    const colors: DxfLayerColors = draft.output.dxfColors ?? DEFAULT_DXF_COLORS;
                    const aciValue = colors[key];
                    return (
                      <div key={key} className="rounded border border-slate-800 bg-slate-900/70 p-2">
                        <label className={labelCls}>{label}</label>
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-block h-5 w-5 shrink-0 rounded border border-white/30"
                            style={{ backgroundColor: aciToCssHex(aciValue) }}
                            title={`ACI ${aciValue}`}
                          />
                          <select
                            value={aciValue}
                            onChange={(e) =>
                              updateOutput({
                                dxfColors: {
                                  ...colors,
                                  [key]: Number(e.target.value),
                                },
                              })
                            }
                            className={inputCls}
                          >
                            {ACI_COLOR_PRESETS.map((p) => (
                              <option key={p.aci} value={p.aci}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: TỪ KHÓA VẼ NHANH (PLACEHOLDER) */}
          {activeTab === 'quickText' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5">
                <div className="mb-2 flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-amber-300" />
                  <h3 className="text-sm font-semibold text-amber-200">
                    Cấu hình Từ khóa Vẽ nhanh bằng đoạn Text
                  </h3>
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    Sắp ra mắt
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  Khu vực này được chừa sẵn để kỹ thuật viên cài đặt bộ từ khóa viết tắt khi nhập nhanh 1 dòng lệnh (ví dụ:{' '}
                  <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                    V4 N 800x500 t2 SL4
                  </code>{' '}
                  hoặc{' '}
                  <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                    EI120 V4 QN 1000x600
                  </code>
                  ) ở phiên bản cập nhật tiếp theo.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px] text-slate-400">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                    <div className="font-medium text-slate-200 mb-1">Nhóm từ khóa Sản phẩm &amp; Chiều quay</div>
                    <div>Ví dụ dự kiến: V3, V4, V5, V8, U, QN (Quay Ngoài), QT (Quay Trong)...</div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                    <div className="font-medium text-slate-200 mb-1">Nhóm từ khóa Lỗ &amp; Gia Công</div>
                    <div>Ví dụ dự kiến: EUS, OVAL 10x14, TRON 12, HAN, TAN...</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: LỊCH SỬ VẼ */}
          {activeTab === 'historySheet' && (
            <div className="space-y-4">
              {/* Khối 1: Thư mục lưu trên máy tính */}
              <div className="rounded-xl border border-sky-500/40 bg-sky-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderOpen className="h-4 w-4 text-sky-400" />
                    <h3 className="text-sm font-semibold text-sky-200">
                      Thư mục lưu trên máy tính
                    </h3>
                  </div>
                  {historyStatus?.activeBackend === 'pc-folder' ? (
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300 border border-emerald-500/40">
                      Đang lưu trên máy tính
                    </span>
                  ) : (
                    <span className="rounded bg-slate-700/70 px-2 py-0.5 text-[10.5px] font-semibold text-slate-200 border border-slate-600">
                      Đang dùng Bộ nhớ trình duyệt
                    </span>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-slate-300">
                  Mỗi đơn hàng được lưu thành 1 <strong className="text-white">File Vẽ</strong> theo mã LSX,
                  giữ đủ toàn bộ thông số từng mục để mở lại bất cứ lúc nào. Nếu chưa chọn thư mục trên máy tính,
                  hệ thống sẽ tự động lưu vào <strong className="text-white">Bộ nhớ trình duyệt</strong>.
                </p>

                <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-400">Vị trí lưu hiện tại:</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                      {historyStatus?.hasConfiguredFolder ? (
                        <>
                          <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
                          <span>{historyStatus.folderName}</span>
                        </>
                      ) : (
                        <>
                          <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                          <span>Bộ nhớ trình duyệt</span>
                        </>
                      )}
                    </span>
                  </div>
                  {historyStatus && !historyStatus.fsApiSupported && (
                    <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
                      Trình duyệt hiện tại không hỗ trợ chọn thư mục trực tiếp trên máy tính (khuyên dùng Chrome hoặc Edge).
                      Bạn vẫn có thể lưu vào <strong>Bộ nhớ trình duyệt</strong> và dùng nút <strong>Sao lưu lịch sử</strong> / <strong>Nhập File Vẽ</strong>.
                    </div>
                  )}
                  {historyStatus?.hasConfiguredFolder &&
                    (historyStatus.permission === 'prompt' || historyStatus.permission === 'denied') && (
                      <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
                        Trình duyệt cần bạn xác nhận lại quyền truy cập cho thư mục{' '}
                        <strong>{historyStatus.folderName}</strong> sau khi mở lại trang.
                      </div>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={historyBusy || (historyStatus !== null && !historyStatus.fsApiSupported)}
                    onClick={() => void handlePickPcFolder()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white shadow hover:bg-sky-500 disabled:opacity-40"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>
                      {historyStatus?.hasConfiguredFolder ? 'Đổi thư mục...' : 'Chọn thư mục...'}
                    </span>
                  </button>

                  {historyStatus?.hasConfiguredFolder &&
                    (historyStatus.permission === 'prompt' || historyStatus.permission === 'denied') && (
                      <button
                        type="button"
                        disabled={historyBusy}
                        onClick={() => void handleReconnectPcFolder()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-amber-600/20 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-600/35 disabled:opacity-40"
                      >
                        <FolderKey className="h-3.5 w-3.5" />
                        <span>Cấp lại quyền truy cập</span>
                      </button>
                    )}

                  {historyStatus?.hasConfiguredFolder && (
                    <button
                      type="button"
                      disabled={historyBusy}
                      onClick={() => void handleDisconnectPcFolder()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-red-500/50 bg-red-950/40 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-900/50 disabled:opacity-40"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>Ngắt kết nối thư mục</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Khối 2: Tùy chọn tự động lưu & Sao lưu */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold text-sky-300">Tự động lưu lịch sử</div>
                  <label className="inline-flex cursor-pointer items-start gap-2 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={draft.history.autoSaveOnPdf}
                      onChange={(e) => updateHistory({ autoSaveOnPdf: e.target.checked })}
                      className="mt-0.5 accent-sky-500"
                    />
                    <span>
                      Tự động lưu File Vẽ khi bấm Tải/In PDF trong cửa sổ xem trước PDF
                    </span>
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Nếu chưa nhập mã LSX, hệ thống sẽ hỏi nhập mã LSX trước khi lưu (hoặc cho phép Bỏ qua không lưu).
                  </p>
                </div>

                <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold text-emerald-300">Quản lý &amp; Sao lưu File Vẽ</div>
                  <div className="flex flex-wrap gap-2">
                    {onOpenHistoryModal && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenHistoryModal();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-950/60 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-900"
                      >
                        <History className="h-3.5 w-3.5" />
                        <span>Mở Lịch sử vẽ</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={historyBusy}
                      onClick={() => void handleExportAllHistoryJson()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-700 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Sao lưu lịch sử</span>
                    </button>
                    <button
                      type="button"
                      disabled={historyBusy}
                      onClick={() => historyImportInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-slate-700 disabled:opacity-40"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Nhập File Vẽ</span>
                    </button>
                    <input
                      ref={historyImportInputRef}
                      type="file"
                      accept=".json,application/json"
                      multiple
                      onChange={(e) => void handleImportHistoryFileChange(e)}
                      className="hidden"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700 bg-slate-950 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-semibold text-slate-200 hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Khôi phục mặc định xưởng
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-semibold text-sky-300 hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất cài đặt
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-semibold text-emerald-300 hover:bg-slate-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập cài đặt
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFileChange}
              className="hidden"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-600 px-3.5 py-1.5 font-semibold text-slate-300 hover:bg-slate-800"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 font-medium text-white shadow hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" />
              Lưu cài đặt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
