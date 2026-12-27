import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FolderKey,
  FolderOpen,
  HardDrive,
  History,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getProductDisplayLabel } from '../drawingWizard';
import { triggerFileDownload } from '../fileNaming';
import {
  deleteDrawingHistory,
  exportHistoryBundleJson,
  formatLocalDateYYYYMMDD,
  getHistoryCategoryLabel,
  getHistoryStorageStatus,
  importHistoryRecordsToStorage,
  listDrawingHistory,
  parseHistoryImportPayload,
  reconnectPcHistoryDirectoryPermission,
  resolveHistoryCategory,
  serializeHistoryRecordJson,
  type HistoryCategory,
} from '../historyStorage';
import { formatCleanNumber, formatHoleSpecShort } from '../holeDistribution';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DrawingHistoryRecord,
  HistoryStorageBackend,
  HistoryStorageStatus,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
} from '../types';
import { formatVMaterialLabel } from '../vMaterial';

interface HistoryModalProps {
  open: boolean;
  currentBatchCount: number;
  onRestoreRecord: (record: DrawingHistoryRecord, mode: 'replace' | 'append') => void;
  onOpenFolderSettings: () => void;
  onStorageStatusChanged?: (status: HistoryStorageStatus) => void;
  onClose: () => void;
}

type DateFilterPreset = 'all' | 'today' | '7days' | 'custom';
type HistoryCategoryFilter = 'all' | HistoryCategory;

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

interface HistoryItemDetailRow {
  itemNo: string;
  product: string;
  dimensions: string;
  thickness: string;
  vMaterial: string;
  orientation: string;
  ductSystem: string;
  fabrication: string;
  holes: string;
  quantity: number;
  note: string;
}

function formatHistoryItemDetail(item: BatchFlangeItem, idx: number): HistoryItemDetailRow {
  const product = getProductDisplayLabel(item.flangeType, item.params);
  const itemNo = item.meta.itemNo.trim() || `#${idx + 1}`;
  const thickness = `${formatCleanNumber(item.params.thickness)} mm`;
  const vMaterial =
    item.meta.vMaterial && item.meta.vMaterial !== 'default'
      ? formatVMaterialLabel(item.meta.vMaterial)
      : '—';
  const note = (item.meta.note ?? '').trim() || '—';
  const quantity = Math.max(1, Number(item.meta.quantity) || 1);

  if (item.flangeType === 'thanh-v-u') {
    const p = item.params as ThanhVUParams;
    const specTxt =
      p.barShape === 'u'
        ? `U${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}×${formatCleanNumber(p.lipG)}`
        : `V${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}`;
    const fabParts: string[] = [
      p.rivet?.mode === 'rivet' ? `Tán đinh Ø${formatCleanNumber(p.rivet.diameter)}` : 'Hàn',
    ];
    if (p.bendNotch?.enabled) fabParts.push('Khấu chấn');
    const chCount = (p.endChamfers?.left?.enabled ? 1 : 0) + (p.endChamfers?.right?.enabled ? 1 : 0);
    if (chCount > 0) fabParts.push(chCount === 2 ? 'Vát 2 đầu' : 'Vát 1 đầu');
    if (p.freeNotches?.length) fabParts.push(`${p.freeNotches.length} vết khấu`);

    let holesText = 'Không đột';
    if (p.holes?.enabled) {
      const specH = formatHoleSpecShort(p.holes.bodyHole);
      holesText = p.holes.cornerHolesOnly
        ? `Chỉ 2 lỗ góc (${specH})`
        : `${specH} · ${p.holes.mode === 'custom' ? `Bước ${p.holes.customStep ?? '?'}` : p.holes.mode === 'center-out' ? 'Từ tâm ra biên' : p.holes.mode === 'center-one' ? '1 lỗ giữa' : 'Tiêu chuẩn'}`;
    }

    return {
      itemNo,
      product,
      dimensions: `L=${formatCleanNumber(p.L)} mm · ${specTxt}`,
      thickness,
      vMaterial: p.barShape === 'v' ? vMaterial : '—',
      orientation: '—',
      ductSystem: 'Thanh rời',
      fabrication: fabParts.join(' · '),
      holes: holesText,
      quantity,
      note,
    };
  }

  if (item.flangeType === 'vanh-v-tron') {
    const p = item.params as VanhVTronParams;
    const dimensions = `Ø${formatCleanNumber(p.dIn)} · Bản ${formatCleanNumber(p.rimWidth)}`;
    const fabrication = p.segments > 1 ? `Chia ${p.segments} mảnh Lego` : 'Nguyên vành (1 mảnh)';
    const holes = p.holesEnabled
      ? `${formatHoleSpecShort(p.holeSpec)}${p.holeCount ? ` (${p.holeCount} lỗ)` : ''}`
      : 'Không đột';
    return {
      itemNo,
      product,
      dimensions,
      thickness,
      vMaterial,
      orientation: '—',
      ductSystem: 'Ống tròn',
      fabrication,
      holes,
      quantity,
      note,
    };
  }

  if (item.flangeType === 'tai-treo-v') {
    const p = item.params as TaiTreoVParams;
    return {
      itemNo,
      product,
      dimensions: `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)} × W${formatCleanNumber(p.W)}`,
      thickness,
      vMaterial: '—',
      orientation: '—',
      ductSystem: 'Phụ kiện',
      fabrication: 'Chấn V 90°',
      holes: p.holesEnabled ? formatHoleSpecShort(p.holeSpec) : 'Không đột',
      quantity,
      note,
    };
  }

  if (item.flangeType === 'tai-treo-u') {
    const p = item.params as TaiTreoUParams;
    return {
      itemNo,
      product,
      dimensions: `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)} × W${formatCleanNumber(p.W)}`,
      thickness,
      vMaterial: '—',
      orientation: '—',
      ductSystem: 'Phụ kiện',
      fabrication: 'Chấn U 90°',
      holes: p.holesEnabled ? formatHoleSpecShort(p.holeSpec) : 'Không đột',
      quantity,
      note,
    };
  }

  if (item.flangeType === 'tai-treo-tuy-chon') {
    const p = item.params as TaiTreoTuyChonParams;
    const dims =
      p.baseShape === 'u'
        ? `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)}+${formatCleanNumber(p.L3)} × W${formatCleanNumber(p.W)}`
        : `${formatCleanNumber(p.L1)}+${formatCleanNumber(p.L2)} × W${formatCleanNumber(p.W)}`;
    return {
      itemNo,
      product: `${product} (${p.baseShape.toUpperCase()})`,
      dimensions: dims,
      thickness,
      vMaterial: '—',
      orientation: '—',
      ductSystem: 'Phụ kiện',
      fabrication: `Đinh tán cánh ôm: ${p.tailRivets.count}×Ø${formatCleanNumber(p.tailRivets.diameter)}`,
      holes: p.holesEnabled ? formatHoleSpecShort(p.holeSpec) : 'Không đột',
      quantity,
      note,
    };
  }

  // Nhóm Bích chữ nhật (V3/V4/V5, V8, V tùy chọn, Bích U)
  const p = item.params as BichVParams | BichUParams;
  const wingText =
    item.flangeType === 'bich-u-vuong'
      ? ` · ${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}×G${formatCleanNumber((p as BichUParams).lipG)}`
      : item.flangeType === 'bich-v-tuy-chon'
        ? ` · V${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}`
        : '';
  const dimensions = `${formatCleanNumber(p.L)} × ${formatCleanNumber(p.W)}${wingText}`;
  const orientation = p.orientation === 'inward' ? 'Quay Trong' : 'Quay Ngoài';
  const ductSystem = p.ductType === 'normal' ? 'Ống thường' : p.ductType;

  const fabParts: string[] = [];
  fabParts.push(p.rivet?.mode === 'rivet' ? `Tán đinh Ø${formatCleanNumber(p.rivet.diameter)}` : 'Hàn');
  if (item.flangeType === 'bich-u-vuong') {
    fabParts.push((p as BichUParams).closedCorners ? 'Kín 4 góc' : 'Hở 4 góc');
  }
  const splitL = p.moduleSplit?.count ?? 1;
  const splitW = p.moduleSplit?.countW ?? 1;
  if (splitL > 1 && splitW > 1) {
    fabParts.push(`Chia ${splitL}L × ${splitW}W`);
  } else if (splitL > 1) {
    fabParts.push(`Chia ${splitL} đoạn L`);
  } else if (splitW > 1) {
    fabParts.push(`Chia ${splitW} đoạn W`);
  }

  let holesText = 'Không đột';
  if (p.holes?.enabled) {
    const specTxt = formatHoleSpecShort(p.holes.bodyHole);
    if (p.holes.cornerHolesOnly) {
      holesText = `Chỉ 4 lỗ góc (${specTxt})`;
    } else {
      const modeLbl =
        p.holes.mode === 'center-out'
          ? 'Từ tâm ra biên'
          : p.holes.mode === 'custom'
            ? `Bước ${p.holes.customStep ?? 'tùy chỉnh'}`
            : p.holes.mode === 'center-one'
              ? '1 lỗ giữa'
              : 'Tiêu chuẩn';
      const hasCustomEdges =
        Boolean(p.holes.customEdgeHoles) &&
        Object.keys(p.holes.customEdgeHoles ?? {}).length > 0;
      holesText = `${specTxt} · ${modeLbl}${hasCustomEdges ? ' · Từng cạnh' : ''}`;
    }
  }

  return {
    itemNo,
    product,
    dimensions,
    thickness,
    vMaterial,
    orientation,
    ductSystem,
    fabrication: fabParts.join(' · '),
    holes: holesText,
    quantity,
    note,
  };
}

export const HistoryModal: React.FC<HistoryModalProps> = ({
  open,
  currentBatchCount,
  onRestoreRecord,
  onOpenFolderSettings,
  onStorageStatusChanged,
  onClose,
}) => {
  const [records, setRecords] = useState<DrawingHistoryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [storageStatus, setStorageStatus] = useState<HistoryStorageStatus | null>(null);
  const [activeBackend, setActiveBackend] = useState<HistoryStorageBackend>('indexeddb');
  const [activeLocationName, setActiveLocationName] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<HistoryCategoryFilter>('all');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('all');
  const [customDate, setCustomDate] = useState('');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [restoreChoiceRecord, setRestoreChoiceRecord] = useState<DrawingHistoryRecord | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const loadHistory = useCallback(
    async (interactivePermission = false) => {
      setLoading(true);
      setStatusMessage(null);
      try {
        const [st, listed] = await Promise.all([
          getHistoryStorageStatus(),
          listDrawingHistory({ interactivePermission }),
        ]);
        setStorageStatus(st);
        onStorageStatusChanged?.(st);
        setRecords(listed.records);
        setActiveBackend(listed.backend);
        setActiveLocationName(listed.locationName);
      } catch (err) {
        setStatusMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Không thể đọc danh sách lịch sử vẽ.',
        });
      } finally {
        setLoading(false);
      }
    },
    [onStorageStatusChanged],
  );

  useEffect(() => {
    if (!open) return;
    setConfirmDeleteKey(null);
    setRestoreChoiceRecord(null);
    setExpandedKeys(new Set());
    void loadHistory(false);
  }, [open, loadHistory]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (restoreChoiceRecord) {
          setRestoreChoiceRecord(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, restoreChoiceRecord, onClose]);

  const categoryCounts = useMemo(() => {
    let drawing = 0;
    let nesting = 0;
    for (const rec of records) {
      if (resolveHistoryCategory(rec.saveSource, rec.fileName) === 'nesting') {
        nesting += 1;
      } else {
        drawing += 1;
      }
    }
    return { all: records.length, drawing, nesting };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const todayStr = formatLocalDateYYYYMMDD(new Date());
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    const sevenDaysStr = formatLocalDateYYYYMMDD(sevenDaysAgo);

    return records.filter((rec) => {
      if (categoryFilter !== 'all') {
        const recCat = resolveHistoryCategory(rec.saveSource, rec.fileName);
        if (recCat !== categoryFilter) return false;
      }
      if (datePreset === 'today' && rec.savedDate !== todayStr) return false;
      if (datePreset === '7days' && rec.savedDate < sevenDaysStr) return false;
      if (datePreset === 'custom' && customDate && rec.savedDate !== customDate) return false;

      if (!q) return true;
      if (rec.lsx.toLowerCase().includes(q)) return true;
      if (rec.savedDate.includes(q)) return true;
      if ((rec.note ?? '').toLowerCase().includes(q)) return true;
      if (rec.summary.productLabels.some((lbl) => lbl.toLowerCase().includes(q))) return true;
      if (
        rec.items.some(
          (it) =>
            it.meta.itemNo.toLowerCase().includes(q) ||
            (it.meta.note ?? '').toLowerCase().includes(q) ||
            (it.meta.lsx ?? '').toLowerCase().includes(q),
        )
      ) {
        return true;
      }
      return false;
    });
  }, [records, searchQuery, categoryFilter, datePreset, customDate]);

  const allExpanded = useMemo(
    () =>
      filteredRecords.length > 0 &&
      filteredRecords.every((rec) => expandedKeys.has(rec.recordKey)),
    [filteredRecords, expandedKeys],
  );

  if (!open) return null;

  const needsPcPermission =
    storageStatus?.hasConfiguredFolder &&
    (storageStatus.permission === 'prompt' || storageStatus.permission === 'denied');

  const handleGrantPcPermission = async () => {
    setLoading(true);
    setStatusMessage(null);
    try {
      const nextStatus = await reconnectPcHistoryDirectoryPermission();
      setStorageStatus(nextStatus);
      onStorageStatusChanged?.(nextStatus);
      if (nextStatus.permission === 'granted') {
        await loadHistory(false);
        setStatusMessage({
          kind: 'info',
          text: `Đã kết nối lại thư mục "${nextStatus.folderName}".`,
        });
      } else {
        setStatusMessage({
          kind: 'error',
          text: 'Trình duyệt chưa được cấp quyền truy cập thư mục trên máy tính. Đang hiển thị danh sách trong Bộ nhớ trình duyệt.',
        });
      }
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không thể cấp lại quyền truy cập thư mục.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRecord = async (record: DrawingHistoryRecord) => {
    const recCat = resolveHistoryCategory(record.saveSource, record.fileName);
    const res = await deleteDrawingHistory(record.fileName, {
      interactivePermission: true,
      category: recCat,
    });
    setConfirmDeleteKey(null);
    if (!res.ok) {
      setStatusMessage({
        kind: 'error',
        text: res.error ?? `Không thể xóa File Vẽ LSX ${record.lsx}.`,
      });
      return;
    }
    setStatusMessage({
      kind: 'info',
      text: `Đã xóa ${getHistoryCategoryLabel(recCat)} LSX ${record.lsx}.`,
    });
    await loadHistory(false);
  };

  const handleExportOne = (record: DrawingHistoryRecord) => {
    const json = serializeHistoryRecordJson(record);
    triggerFileDownload(json, record.fileName, 'application/json');
    setStatusMessage({ kind: 'info', text: `Đã tải File Vẽ LSX ${record.lsx}.` });
  };

  const handleExportAll = () => {
    if (records.length === 0) return;
    const bundle = exportHistoryBundleJson(records);
    const fn = `EUS-BichV-LichSu-${formatLocalDateYYYYMMDD()}.json`;
    triggerFileDownload(bundle, fn, 'application/json');
    setStatusMessage({ kind: 'info', text: `Đã sao lưu ${records.length} File Vẽ thành công.` });
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const collected: DrawingHistoryRecord[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = parseHistoryImportPayload(text, file.name);
        if (parsed.error) {
          errors.push(`${file.name}: ${parsed.error}`);
        } else {
          collected.push(...parsed.records);
        }
      } catch (err) {
        errors.push(
          `${file.name}: ${err instanceof Error ? err.message : 'Không đọc được nội dung.'}`,
        );
      }
    }

    if (collected.length === 0) {
      setStatusMessage({
        kind: 'error',
        text: errors[0] ?? 'Không tìm thấy File Vẽ hợp lệ.',
      });
      return;
    }

    try {
      const res = await importHistoryRecordsToStorage(collected, {
        overwrite: false,
        interactivePermission: true,
      });
      await loadHistory(false);
      const renameNote = res.renamedCount > 0 ? ` (${res.renamedCount} mục trùng tự đổi tên)` : '';
      const errNote = errors.length > 0 ? ` · bỏ qua ${errors.length} tệp lỗi` : '';
      setStatusMessage({
        kind: 'info',
        text: `Đã nhập ${res.importedCount} File Vẽ vào ${
          res.backend === 'pc-folder' ? `thư mục "${res.locationName}"` : 'Bộ nhớ trình duyệt'
        }${renameNote}${errNote}.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không thể nhập File Vẽ.',
      });
    }
  };

  const handleClickRestore = (record: DrawingHistoryRecord) => {
    if (currentBatchCount > 0) {
      setRestoreChoiceRecord(record);
    } else {
      onRestoreRecord(record, 'replace');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex h-[92vh] w-[96vw] max-w-[1680px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        {/* Header — Tiêu đề bên trái, nút Đóng (×) ghim độc lập đúng góc phải trên cùng */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-700 bg-slate-950 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <History className="h-5 w-5 text-sky-400" />
            <h2 className="text-base font-semibold text-white">Lịch sử vẽ</h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
            aria-label="Đóng cửa sổ Lịch sử vẽ"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Thanh công cụ vị trí lưu, nhập/sao lưu & bộ lọc tìm kiếm */}
        <div className="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-950/60 px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {activeBackend === 'pc-folder' ? (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-950/40 px-2.5 py-1.5 text-xs font-medium text-emerald-200">
                  <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Thư mục lưu trên máy tính: {activeLocationName || storageStatus?.folderName}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-950/40 px-2.5 py-1.5 text-xs font-medium text-sky-200">
                  <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                  <span>Bộ nhớ trình duyệt</span>
                </span>
              )}

              {needsPcPermission && (
                <button
                  type="button"
                  onClick={() => void handleGrantPcPermission()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-amber-600/20 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-600/35"
                >
                  <FolderKey className="h-3.5 w-3.5 text-amber-300" />
                  <span>Cấp quyền đọc thư mục &ldquo;{storageStatus?.folderName}&rdquo;</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenFolderSettings}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-sky-500 hover:text-sky-300"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Cài đặt thư mục</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadHistory(false)}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                title="Đọc lại danh sách File Vẽ"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Làm mới</span>
              </button>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-950/60 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900"
                title="Nhập 1 hoặc nhiều File Vẽ từ máy tính"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Nhập File Vẽ</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                multiple
                onChange={(e) => void handleImportFiles(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={records.length === 0}
                onClick={handleExportAll}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-950/60 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-900 disabled:opacity-40"
                title="Tải xuống toàn bộ lịch sử thành 1 tệp sao lưu"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Sao lưu lịch sử</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo mã LSX, số mục, loại sản phẩm hoặc ghi chú..."
                className="w-full rounded-md border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400"
              />
            </div>

            <div className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 p-0.5 text-xs">
              {(
                [
                  { id: 'all', lbl: `Tất cả (${categoryCounts.all})` },
                  { id: 'drawing', lbl: `Bản vẽ (${categoryCounts.drawing})` },
                  { id: 'nesting', lbl: `Trải tấm (${categoryCounts.nesting})` },
                ] as Array<{ id: HistoryCategoryFilter; lbl: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryFilter(c.id)}
                  className={`rounded px-2.5 py-1.5 font-medium transition-colors ${
                    categoryFilter === c.id
                      ? c.id === 'nesting'
                        ? 'bg-violet-600 text-white'
                        : 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {c.lbl}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 p-0.5 text-xs">
              {(
                [
                  { id: 'all', lbl: 'Mọi ngày' },
                  { id: 'today', lbl: 'Hôm nay' },
                  { id: '7days', lbl: '7 ngày' },
                ] as Array<{ id: DateFilterPreset; lbl: string }>
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setDatePreset(p.id);
                    if (p.id !== 'custom') setCustomDate('');
                  }}
                  className={`rounded px-2.5 py-1.5 font-medium transition-colors ${
                    datePreset === p.id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {p.lbl}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="date"
                value={customDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setCustomDate(v);
                  setDatePreset(v ? 'custom' : 'all');
                }}
                className="bg-transparent text-xs text-slate-200 outline-none"
                title="Lọc chính xác theo ngày lưu"
              />
            </div>

            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={() => {
                if (allExpanded) {
                  setExpandedKeys(new Set());
                } else {
                  setExpandedKeys(new Set(filteredRecords.map((r) => r.recordKey)));
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
              title={
                allExpanded
                  ? 'Thu gọn toàn bộ bảng chi tiết về dạng tóm tắt 1 dòng'
                  : 'Mở rộng bảng chi tiết của tất cả File Vẽ đang hiển thị'
              }
            >
              {allExpanded ? (
                <>
                  <ChevronsDownUp className="h-3.5 w-3.5 text-sky-400" />
                  <span>Thu gọn tất cả</span>
                </>
              ) : (
                <>
                  <ChevronsUpDown className="h-3.5 w-3.5 text-sky-400" />
                  <span>Mở rộng tất cả</span>
                </>
              )}
            </button>
          </div>

          {statusMessage && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                statusMessage.kind === 'error'
                  ? 'border-red-500/60 bg-red-950/60 text-red-200'
                  : 'border-sky-500/50 bg-sky-950/50 text-sky-200'
              }`}
            >
              {statusMessage.text}
            </div>
          )}
        </div>

        {/* Danh sách từng File Vẽ đã lưu (mặc định thu gọn 1 dòng tóm tắt) */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-400">
              Đang tải danh sách lịch sử vẽ...
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
              <History className="h-8 w-8 text-slate-600" />
              <div className="text-sm font-medium text-slate-300">
                {records.length === 0
                  ? 'Chưa có File Vẽ nào trong lịch sử.'
                  : 'Không có File Vẽ nào khớp bộ lọc nhóm / LSX / ngày.'}
              </div>
              <div className="text-xs text-slate-500">
                Bấm <strong className="text-slate-300">Lưu lịch sử</strong> trên thanh công cụ hoặc tải PDF để tự động lưu File Vẽ,
                hoặc bấm <strong className="text-slate-300">Nhập File Vẽ</strong>.
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRecords.map((rec) => {
                const isConfirmingDelete = confirmDeleteKey === rec.recordKey;
                const isExpanded = expandedKeys.has(rec.recordKey);
                const recCategory = resolveHistoryCategory(rec.saveSource, rec.fileName);
                const detailRows = isExpanded
                  ? rec.items.map((it, i) => formatHistoryItemDetail(it, i))
                  : [];
                const toggleRecordExpanded = () => {
                  setExpandedKeys((prev) => {
                    const next = new Set(prev);
                    if (next.has(rec.recordKey)) next.delete(rec.recordKey);
                    else next.add(rec.recordKey);
                    return next;
                  });
                };

                return (
                  <div
                    key={rec.recordKey}
                    className="overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950/75 shadow-sm"
                  >
                    {/* Thanh tóm tắt 1 dòng của từng File Vẽ */}
                    <div
                      className={`flex flex-wrap items-center justify-between gap-3 bg-slate-900/90 px-4 py-2.5 ${
                        isExpanded ? 'border-b border-slate-800' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={toggleRecordExpanded}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                          title={
                            isExpanded
                              ? 'Thu gọn bảng chi tiết File Vẽ này'
                              : `Xem chi tiết ${rec.summary.itemCount} mục trong File Vẽ này`
                          }
                        >
                          {isExpanded ? (
                            <>
                              <ChevronDown className="h-3.5 w-3.5 text-sky-400" />
                              <span>Thu gọn</span>
                            </>
                          ) : (
                            <>
                              <ChevronRight className="h-3.5 w-3.5 text-sky-400" />
                              <span>Xem chi tiết ({rec.summary.itemCount} mục)</span>
                            </>
                          )}
                        </button>

                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            recCategory === 'nesting'
                              ? 'border-violet-500/50 bg-violet-950/60 text-violet-200'
                              : 'border-sky-500/40 bg-sky-950/50 text-sky-200'
                          }`}
                          title={
                            recCategory === 'nesting'
                              ? 'Lưu trong nhóm Trải tấm (TraiTam)'
                              : 'Lưu trong nhóm Bản vẽ (BanVe)'
                          }
                        >
                          {getHistoryCategoryLabel(recCategory)}
                        </span>

                        <span className="rounded-md border border-sky-500/45 bg-sky-600/25 px-2.5 py-1 text-xs font-bold text-sky-200">
                          LSX {rec.lsx}
                        </span>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-medium tabular-nums text-emerald-300">
                          {rec.summary.itemCount} mục · Tổng SL {rec.summary.totalQuantity}
                        </span>
                        {rec.summary.productLabels.length > 0 && (
                          <span
                            className="max-w-[300px] truncate rounded border border-slate-800 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-300"
                            title={rec.summary.productLabels.join(', ')}
                          >
                            {rec.summary.productLabels.join(' · ')}
                          </span>
                        )}
                        <span className="text-xs tabular-nums text-slate-400">
                          Lưu lúc {formatTimestamp(rec.updatedAt)}
                        </span>
                        {rec.note && rec.note.trim() && (
                          <span className="max-w-[260px] truncate rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200" title={rec.note.trim()}>
                            Ghi chú: {rec.note.trim()}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isConfirmingDelete ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRecord(rec)}
                              className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
                            >
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="rounded-md border border-slate-600 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                            >
                              Hủy
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleClickRestore(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white shadow hover:bg-sky-500"
                              title="Mở lại toàn bộ các mục trong File Vẽ này"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              <span>Mở lại</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportOne(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                              title="Tải File Vẽ về máy tính"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Tải File Vẽ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(rec.recordKey)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-red-500/60 hover:bg-red-950/60 hover:text-red-300"
                              title="Xóa File Vẽ này khỏi lịch sử"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Xóa</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Bảng chi tiết từng mục bên trong File Vẽ (chỉ mở khi người dùng bấm Xem chi tiết) */}
                    {isExpanded && (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-800 bg-slate-950/90 text-[11px] font-semibold text-slate-400">
                              <th className="px-3 py-2">Mục</th>
                              <th className="px-3 py-2">Loại sản phẩm</th>
                              <th className="px-3 py-2">Kích thước</th>
                              <th className="px-3 py-2">Độ dày</th>
                              <th className="px-3 py-2">Vật liệu V</th>
                              <th className="px-3 py-2">Chiều quay</th>
                              <th className="px-3 py-2">Hệ bích</th>
                              <th className="px-3 py-2">Gia công / Chia module</th>
                              <th className="px-3 py-2">Đột lỗ</th>
                              <th className="px-3 py-2 text-right">SL</th>
                              <th className="px-3 py-2">Ghi chú</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70">
                            {detailRows.map((row, idx) => (
                              <tr
                                key={`${rec.recordKey}-${idx}`}
                                className="hover:bg-slate-900/60"
                              >
                                <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-amber-300">
                                  {row.itemNo}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 font-semibold text-white">
                                  {row.product}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-sky-200">
                                  {row.dimensions}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-200">
                                  {row.thickness}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-slate-300">
                                  {row.vMaterial}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-slate-300">
                                  {row.orientation}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-slate-300">
                                  {row.ductSystem}
                                </td>
                                <td className="px-3 py-2 text-slate-300">{row.fabrication}</td>
                                <td className="px-3 py-2 text-slate-300">{row.holes}</td>
                                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-emerald-300">
                                  {row.quantity}
                                </td>
                                <td className="max-w-[200px] truncate px-3 py-2 text-slate-400" title={row.note}>
                                  {row.note}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-slate-800 bg-slate-950 px-5 py-3 text-xs text-slate-400">
          <span>
            Hiển thị <strong className="text-slate-200">{filteredRecords.length}</strong> /{' '}
            {records.length} File Vẽ
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Đóng
          </button>
        </div>

        {/* Popup xác nhận khi Mở lại trong lúc đang có các mục đang vẽ */}
        {restoreChoiceRecord && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
              <h3 className="text-sm font-semibold text-white">
                Mở lại LSX {restoreChoiceRecord.lsx} ({restoreChoiceRecord.summary.itemCount} mục)
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Hiện đang có các mục đang vẽ ({currentBatchCount} mục). Bạn muốn thay thế hay gộp thêm vào cuối?
              </p>
              <div className="mt-4 flex flex-wrap justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setRestoreChoiceRecord(null)}
                  className="rounded-md border border-slate-600 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rec = restoreChoiceRecord;
                    setRestoreChoiceRecord(null);
                    onRestoreRecord(rec, 'append');
                  }}
                  className="rounded-md border border-emerald-500/60 bg-emerald-950/60 px-3 py-1.5 font-medium text-emerald-200 hover:bg-emerald-900"
                >
                  Gộp thêm vào cuối
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rec = restoreChoiceRecord;
                    setRestoreChoiceRecord(null);
                    onRestoreRecord(rec, 'replace');
                  }}
                  className="rounded-md bg-sky-600 px-3.5 py-1.5 font-medium text-white hover:bg-sky-500"
                >
                  Thay thế
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
