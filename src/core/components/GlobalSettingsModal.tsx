import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Layers,
  RotateCcw,
  Ruler,
  Save,
  Settings,
  Sliders,
  Trash2,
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
import type {
  BoltSizeCode,
  DuctType,
  DxfLayerColors,
  GlobalSettings,
  HoleMode,
  NestingPackDirection,
  Phase1FlangeId,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';

type SettingsTab = 'defaults' | 'holes' | 'geometry' | 'output';

interface GlobalSettingsModalProps {
  open: boolean;
  settings: GlobalSettings;
  onSave: (next: GlobalSettings) => void;
  onClose: () => void;
}

const PRODUCT_OPTIONS: Array<{ id: Phase1FlangeId; label: string }> = [
  { id: 'bich-v-vuong', label: 'V Chuẩn (V3 / V4 / V5)' },
  { id: 'bich-v8', label: 'V8 (80×30)' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'vanh-v-tron', label: 'Vành Tròn' },
  { id: 'bich-v-tuy-chon', label: 'V Tự Chọn' },
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
];

const DUCT_OPTIONS: Array<{ id: DuctType; label: string }> = [
  { id: 'normal', label: 'Ống thường' },
  { id: 'EI-30', label: 'EI-30' },
  { id: 'EI-45', label: 'EI-45' },
  { id: 'EI-60', label: 'EI-60' },
  { id: 'EI-120', label: 'EI-120' },
];

const inputCls =
  'w-full rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-sky-400 focus:ring-1 focus:ring-sky-400 tabular-nums';
const labelCls = 'block text-[11px] font-semibold text-slate-300 mb-1';

export const GlobalSettingsModal: React.FC<GlobalSettingsModalProps> = ({
  open,
  settings,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<GlobalSettings>(() => normalizeGlobalSettings(settings));
  const [activeTab, setActiveTab] = useState<SettingsTab>('defaults');
  const [importError, setImportError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [newSheetW, setNewSheetW] = useState<number>(1250);
  const [newSheetL, setNewSheetL] = useState<number>(3200);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(normalizeGlobalSettings(settings));
      setImportError(null);
      setStatusNote(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updateDefaults = (patch: Partial<GlobalSettings['defaults']>) =>
    setDraft((prev) => ({ ...prev, defaults: { ...prev.defaults, ...patch } }));

  const updateHoles = (patch: Partial<GlobalSettings['holes']>) =>
    setDraft((prev) => ({ ...prev, holes: { ...prev.holes, ...patch } }));

  const updateGeometry = (patch: Partial<GlobalSettings['geometry']>) =>
    setDraft((prev) => ({ ...prev, geometry: { ...prev.geometry, ...patch } }));

  const updateOutput = (patch: Partial<GlobalSettings['output']>) =>
    setDraft((prev) => ({ ...prev, output: { ...prev.output, ...patch } }));

  const handleResetDefaults = () => {
    setDraft(createDefaultGlobalSettings());
    setImportError(null);
    setStatusNote('Đã khôi phục thông số mặc định xưởng (chưa lưu cho đến khi bấm Lưu cài đặt).');
  };

  const handleExportJson = () => {
    const json = exportGlobalSettingsJson(draft);
    triggerFileDownload(json, 'EUS-BichV-Settings.json', 'application/json');
    setStatusNote('Đã xuất file EUS-BichV-Settings.json');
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
        setImportError(res.error ?? 'Không thể đọc cấu hình JSON.');
        setStatusNote(null);
      } else {
        setDraft(res.settings);
        setImportError(null);
        setStatusNote(`Đã nạp cấu hình từ "${file.name}". Bấm Lưu cài đặt để áp dụng.`);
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

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'defaults', label: '1. Mặc định khởi động', icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: 'holes', label: '2. Quy chuẩn Lỗ đột', icon: <Wrench className="h-3.5 w-3.5" /> },
    { id: 'geometry', label: '3. Hình học & Gia công', icon: <Ruler className="h-3.5 w-3.5" /> },
    { id: 'output', label: '4. Trải tấm, MARK & PDF', icon: <Layers className="h-3.5 w-3.5" /> },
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
              <h2 className="text-sm font-bold text-white">Cài đặt chung hệ thống — EUS-BichV</h2>
              <p className="text-[11px] text-slate-400">
                Lưu tự động trên trình duyệt (localStorage) · Hỗ trợ xuất/nhập file JSON đồng bộ giữa các máy xưởng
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
              className={`inline-flex items-center gap-1.5 rounded-t-lg border-x border-t px-3 py-2 text-xs font-bold transition-colors ${
                activeTab === tab.id
                  ? 'border-slate-700 bg-slate-900 text-sky-300'
                  : 'border-transparent bg-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
              }`}
            >
              {tab.icon}
              {tab.label}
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

          {/* TAB 1: MẶC ĐỊNH KHỞI ĐỘNG */}
          {activeTab === 'defaults' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Loại sản phẩm mặc định khi mở app / Thêm mục</label>
                <select
                  value={draft.defaults.productType}
                  onChange={(e) => updateDefaults({ productType: e.target.value as Phase1FlangeId })}
                  className={inputCls}
                >
                  {PRODUCT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelCls}>Quy cách V Chuẩn mặc định</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['V3', 'V4', 'V5'] as const).map((vp) => (
                    <button
                      key={vp}
                      type="button"
                      onClick={() => updateDefaults({ wingPreset: vp })}
                      className={`rounded border py-1.5 text-xs font-bold ${
                        draft.defaults.wingPreset === vp
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {vp} ({vp === 'V3' ? '30×30' : vp === 'V4' ? '40×40' : '50×50'})
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className={labelCls}>Độ dày tôn mặc định t (mm)</label>
                <NumericDraftInput
                  value={draft.defaults.thickness}
                  min={0.5}
                  max={20}
                  onCommit={(v) => {
                    if (v !== null) updateDefaults({ thickness: v });
                  }}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Chiều quay mặc định</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateDefaults({ orientation: 'outward' })}
                    className={`rounded border py-1.5 text-xs font-bold ${
                      draft.defaults.orientation === 'outward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    Quay Ngoài
                  </button>
                  <button
                    type="button"
                    onClick={() => updateDefaults({ orientation: 'inward' })}
                    className={`rounded border py-1.5 text-xs font-bold ${
                      draft.defaults.orientation === 'inward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    Quay Trong
                  </button>
                </div>
              </div>

              <div>
                <label className={labelCls}>Hệ ống mặc định</label>
                <select
                  value={draft.defaults.ductType}
                  onChange={(e) => updateDefaults({ ductType: e.target.value as DuctType })}
                  className={inputCls}
                >
                  {DUCT_OPTIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelCls}>Liên kết ghép khung mặc định</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateDefaults({ connectionMode: 'weld' })}
                    className={`rounded border py-1.5 text-xs font-bold ${
                      draft.defaults.connectionMode === 'weld'
                        ? 'border-emerald-400 bg-emerald-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    Hàn góc
                  </button>
                  <button
                    type="button"
                    onClick={() => updateDefaults({ connectionMode: 'rivet' })}
                    className={`rounded border py-1.5 text-xs font-bold ${
                      draft.defaults.connectionMode === 'rivet'
                        ? 'border-emerald-400 bg-emerald-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    Tán đinh
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.defaults.holesEnabled}
                    onChange={(e) => updateDefaults({ holesEnabled: e.target.checked })}
                    className="accent-sky-500"
                  />
                  Bật lỗ đột bulong mặc định khi tạo mục mới
                </label>
              </div>

              <div>
                <label className={labelCls}>Chế độ chia lỗ mặc định</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'standard', lbl: 'Tiêu chuẩn' },
                      { id: 'custom', lbl: 'Theo yêu cầu' },
                      { id: 'center-one', lbl: '1 lỗ giữa' },
                    ] as Array<{ id: HoleMode; lbl: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateDefaults({ holeMode: m.id })}
                      className={`rounded border py-1.5 text-xs font-bold ${
                        draft.defaults.holeMode === m.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {m.lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Hình dạng lỗ mặc định</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateDefaults({ holeShape: 'oval' })}
                      className={`rounded border py-1.5 text-xs font-bold ${
                        draft.defaults.holeShape === 'oval'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      Oval
                    </button>
                    <button
                      type="button"
                      onClick={() => updateDefaults({ holeShape: 'round' })}
                      className={`rounded border py-1.5 text-xs font-bold ${
                        draft.defaults.holeShape === 'round'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      Tròn
                    </button>
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Cỡ bulong mặc định</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(['D8', 'D10', 'D12'] as BoltSizeCode[]).map((bs) => (
                      <button
                        key={bs}
                        type="button"
                        onClick={() => updateDefaults({ boltSize: bs })}
                        className={`rounded border py-1.5 text-xs font-bold ${
                          draft.defaults.boltSize === bs
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {bs}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: BẢNG QUY CHUẨN LỖ ĐỘT */}
          {activeTab === 'holes' && (
            <div className="space-y-5">
              <div className="overflow-hidden rounded-lg border border-slate-700 bg-slate-950/60">
                <div className="border-b border-slate-800 px-3 py-2 text-xs font-bold text-sky-300">
                  Bảng kích thước lỗ đột động theo cỡ Bulong (Ø8 / Ø10 / Ø12)
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900 text-[11px] text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Cỡ Bulong</th>
                      <th className="px-3 py-2">Oval Rộng (mm)</th>
                      <th className="px-3 py-2">Oval Dài (mm)</th>
                      <th className="px-3 py-2">Lỗ Tròn Ø (mm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {(['D8', 'D10', 'D12'] as BoltSizeCode[]).map((code) => {
                      const ov = draft.holes.ovalSizes[code];
                      const rd = draft.holes.roundSizes[code];
                      return (
                        <tr key={code}>
                          <td className="px-3 py-2 font-bold text-slate-200">
                            {code === 'D8' ? 'Ø8 (D8)' : code === 'D10' ? 'Ø10 (D10)' : 'Ø12 (D12)'}
                          </td>
                          <td className="px-3 py-2">
                            <NumericDraftInput
                              value={ov.width}
                              min={2}
                              max={40}
                              onCommit={(v) => {
                                if (v === null) return;
                                updateHoles({
                                  ovalSizes: {
                                    ...draft.holes.ovalSizes,
                                    [code]: {
                                      width: v,
                                      length: Math.max(v, ov.length),
                                    },
                                  },
                                });
                              }}
                              className={inputCls}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <NumericDraftInput
                              value={ov.length}
                              min={ov.width}
                              max={80}
                              onCommit={(v) => {
                                if (v === null) return;
                                updateHoles({
                                  ovalSizes: {
                                    ...draft.holes.ovalSizes,
                                    [code]: {
                                      ...ov,
                                      length: Math.max(ov.width, v),
                                    },
                                  },
                                });
                              }}
                              className={inputCls}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <NumericDraftInput
                              value={rd}
                              min={2}
                              max={60}
                              onCommit={(v) => {
                                if (v === null) return;
                                updateHoles({
                                  roundSizes: {
                                    ...draft.holes.roundSizes,
                                    [code]: v,
                                  },
                                });
                              }}
                              className={inputCls}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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

          {/* TAB 3: HÌNH HỌC & GIA CÔNG */}
          {activeTab === 'geometry' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Bù lắp ghép Quay Ngoài Thường (+mm)</label>
                  <NumericDraftInput
                    value={draft.geometry.outwardWrapOffset}
                    min={-50}
                    max={50}
                    onCommit={(v) => v !== null && updateGeometry({ outwardWrapOffset: v })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Bù lắp ghép Quay Trong / EI (mm)</label>
                  <NumericDraftInput
                    value={draft.geometry.inwardInsertOffset}
                    min={-50}
                    max={50}
                    onCommit={(v) => v !== null && updateGeometry({ inwardInsertOffset: v })}
                    className={inputCls}
                  />
                </div>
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
                <div className="mb-1 text-xs font-bold text-indigo-300">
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

              {/* Dấu chấn chữ V */}
              <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-300">
                    Dấu chấn cắt chữ V trên biên phôi
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.geometry.bendNotchEnabled}
                      onChange={(e) => updateGeometry({ bendNotchEnabled: e.target.checked })}
                      className="accent-amber-500"
                    />
                    Bật dấu chấn mặc định
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Rộng miệng V (mm)</label>
                    <NumericDraftInput
                      value={draft.geometry.bendNotchWidth}
                      min={0.2}
                      max={5}
                      onCommit={(v) => v !== null && updateGeometry({ bendNotchWidth: v })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Chiều sâu khía V (mm)</label>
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
                  <div className="mb-2 text-xs font-bold text-sky-300">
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
                  <div className="mb-2 text-xs font-bold text-sky-300">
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
                <div className="mb-2 text-xs font-bold text-sky-300">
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
                    className="rounded border border-sky-500/60 bg-sky-700/70 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-600"
                  >
                    + Thêm khổ tôn
                  </button>
                </div>
              </div>

              {/* Tham số Nesting */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Lề biên tấm tôn (mm)</label>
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
                  Bật cắt chung cạnh (Co-Edge) mặc định
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.output.nestingSmartRotate}
                    onChange={(e) => updateOutput({ nestingSmartRotate: e.target.checked })}
                    className="accent-sky-500"
                  />
                  Cho phép xoay linh hoạt phôi (90°/180°)
                </label>
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
                  <div>
                    <div className="text-[11px] font-bold text-slate-200">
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
                        className={`rounded border px-2.5 py-1 text-[11px] font-bold ${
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

              {/* Khắc Laser MARK & PDF */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2.5 rounded-lg border border-slate-700 bg-slate-950/60 p-3">
                  <div className="text-xs font-bold text-amber-300">Khắc số mục Laser MARK</div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.output.markDefaultEnabled}
                      onChange={(e) => updateOutput({ markDefaultEnabled: e.target.checked })}
                      className="accent-amber-500"
                    />
                    Mặc định BẬT xuất layer MARK trong DXF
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
                  <div className="text-xs font-bold text-sky-300">Bản vẽ Đột PDF A4</div>
                  <div>
                    <label className={labelCls}>Bố cục trang mặc định</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateOutput({ pdfItemsPerPage: 1 })}
                        className={`rounded border py-1 text-xs font-bold ${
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
                        className={`rounded border py-1 text-xs font-bold ${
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
                    Làm tròn bước lỗ đối xứng (72.5 → 72 - 72)
                  </label>
                </div>
              </div>

              {/* Bảng màu Layer DXF (Bodor Thinker 3.0) */}
              <div className="space-y-2.5 rounded-lg border border-yellow-500/30 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-yellow-300">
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
                        label: 'Layer MARK (Khắc laser)',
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
              Xuất JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 font-semibold text-emerald-300 hover:bg-slate-700"
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập JSON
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
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 font-bold text-white shadow hover:bg-sky-500"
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
