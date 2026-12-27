import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  Copy,
  Download,
  FolderKey,
  FolderOpen,
  GitBranchPlus,
  HardDrive,
  Layers,
  Lock,
  Pencil,
  PencilRuler,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { computeNextBranchItemNo, findBranchInsertIndex } from '../batchOperations';
import { triggerFileDownload } from '../fileNaming';
import {
  formatLocalDateYYYYMMDD,
  getHistoryStorageStatus,
  reconnectPcHistoryDirectoryPermission,
} from '../historyStorage';
import { isAccessoryId, isRectFlangeId, isStandaloneBarId } from '../thicknessGeometry';
import {
  buildBatchItemsFromTemplate,
  buildDrawingTemplateRecord,
  buildTemplateFileName,
  createEmptyQuickBatchRow,
  DEFAULT_TEMPLATE_CATEGORIES,
  deleteDrawingTemplate,
  detectTemplateWarnings,
  duplicateDrawingTemplate,
  exportTemplatesBundleJson,
  formatTemplateSpecDetails,
  getTemplateProductLabel,
  importTemplatesToStorage,
  listDrawingTemplates,
  normalizeTemplateKey,
  parseTemplateImportPayload,
  saveDrawingTemplate,
  serializeTemplateRecordJson,
  sortTemplatesDefault,
  suggestNextTemplateName,
  suggestTemplateCategoryFromItem,
  suggestTemplateNameFromItem,
  TEMPLATE_SUBDIR_NAME,
  updateDrawingTemplate,
  validateQuickBatchRow,
} from '../templateStorage';
import type {
  BatchFlangeItem,
  DrawingTemplateRecord,
  HistoryStorageBackend,
  HistoryStorageStatus,
  TaiTreoTuyChonParams,
  TemplateQuickBatchRow,
  TemplateSpecWarningCode,
} from '../types';

type ProductFilterId =
  | 'all'
  | 'bich-v'
  | 'bich-v8'
  | 'bich-v-tuy-chon'
  | 'bich-u-vuong'
  | 'thanh-v-u'
  | 'vanh-v-tron'
  | 'tai-treo';

type TemplateSortMode = 'pinned-usage' | 'updated' | 'name';

interface QuickBatchDraftRow {
  rowId: string;
  itemNo: string;
  L: string;
  W: string;
  dIn: string;
  taiL1: string;
  taiL2: string;
  taiL3: string;
  quantity: string;
  note: string;
}

export interface TemplatesModalProps {
  open: boolean;
  defaultLsx: string;
  nextAutoItemNo: number;
  initialHintBatchMode?: boolean;
  onApplySingle: (template: DrawingTemplateRecord) => void;
  onApplyBatch: (items: BatchFlangeItem[], template: DrawingTemplateRecord) => void;
  onOpenFolderSettings: () => void;
  onStorageStatusChanged?: (status: HistoryStorageStatus) => void;
  onClose: () => void;
}

export interface SaveTemplateDialogProps {
  open: boolean;
  sourceItem: BatchFlangeItem | null;
  onSaved: (record: DrawingTemplateRecord, locationLabel: string) => void;
  onClose: () => void;
}

function makeRowId(): string {
  return `qrow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseDraftNumber(raw: string): number | null {
  const clean = raw.trim().replace(/,/g, '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

function nextItemNoFromPrevious(prevItemNo: string, fallbackIndex: number): string {
  const trimmed = prevItemNo.trim();
  if (/^\d+$/.test(trimmed)) {
    return String(Number(trimmed) + 1);
  }
  const m = trimmed.match(/^(.*?)(\d+)$/);
  if (m) {
    return `${m[1]}${Number(m[2]) + 1}`;
  }
  return String(fallbackIndex);
}

function toDraftRow(row: TemplateQuickBatchRow): QuickBatchDraftRow {
  return {
    rowId: row.rowId,
    itemNo: row.itemNo,
    L: row.L === null ? '' : String(row.L),
    W: row.W === null ? '' : String(row.W),
    dIn: row.dIn === null ? '' : String(row.dIn),
    taiL1: row.taiL1 === null ? '' : String(row.taiL1),
    taiL2: row.taiL2 === null ? '' : String(row.taiL2),
    taiL3: row.taiL3 === null ? '' : String(row.taiL3),
    quantity: String(row.quantity),
    note: row.note,
  };
}

function toNumericRow(row: QuickBatchDraftRow): TemplateQuickBatchRow {
  return {
    rowId: row.rowId,
    itemNo: row.itemNo,
    L: parseDraftNumber(row.L),
    W: parseDraftNumber(row.W),
    dIn: parseDraftNumber(row.dIn),
    taiL1: parseDraftNumber(row.taiL1),
    taiL2: parseDraftNumber(row.taiL2),
    taiL3: parseDraftNumber(row.taiL3),
    quantity: Math.max(0, Math.round(parseDraftNumber(row.quantity) ?? 0)),
    note: row.note,
  };
}

function isRowTouched(template: DrawingTemplateRecord, row: QuickBatchDraftRow): boolean {
  if (isStandaloneBarId(template.flangeType)) {
    return row.L.trim() !== '' || row.note.trim() !== '';
  }
  if (isRectFlangeId(template.flangeType)) {
    return row.L.trim() !== '' || row.W.trim() !== '' || row.note.trim() !== '';
  }
  if (template.flangeType === 'vanh-v-tron') {
    return row.dIn.trim() !== '' || row.note.trim() !== '';
  }
  return true;
}

function formatWarningLabel(code: TemplateSpecWarningCode): string {
  if (code === 'fixed-free-holes') {
    return 'Có sửa lỗ tự do (tọa độ cố định)';
  }
  if (code === 'fixed-free-notches') {
    return 'Có vết khấu theo tọa độ X cố định';
  }
  return 'Có chia đoạn không đều (kích thước cố định)';
}

function matchesProductFilter(
  rec: DrawingTemplateRecord,
  filter: ProductFilterId,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'bich-v') return rec.flangeType === 'bich-v-vuong';
  if (filter === 'tai-treo') return isAccessoryId(rec.flangeType);
  return rec.flangeType === filter;
}

// ============================================================================
// 1. CỬA SỔ CHÍNH: MẪU HAY DÙNG (THƯ VIỆN MẪU + BẢNG NHẬP NHANH CÁCH 1)
// ============================================================================

export const TemplatesModal: React.FC<TemplatesModalProps> = ({
  open,
  defaultLsx,
  nextAutoItemNo,
  initialHintBatchMode = false,
  onApplySingle,
  onApplyBatch,
  onOpenFolderSettings,
  onStorageStatusChanged,
  onClose,
}) => {
  const [records, setRecords] = useState<DrawingTemplateRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [storageStatus, setStorageStatus] = useState<HistoryStorageStatus | null>(null);
  const [activeBackend, setActiveBackend] = useState<HistoryStorageBackend>('indexeddb');
  const [activeLocationName, setActiveLocationName] = useState('');

  // Bộ lọc thư viện mẫu
  const [searchQuery, setSearchQuery] = useState('');
  const [productFilter, setProductFilter] = useState<ProductFilterId>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortMode, setSortMode] = useState<TemplateSortMode>('pinned-usage');

  // Trạng thái thao tác thư viện
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<DrawingTemplateRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editConflict, setEditConflict] = useState<{
    suggestedRename: string;
  } | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  // Chế độ Vẽ hàng loạt (Cách 1)
  const [batchTemplate, setBatchTemplate] = useState<DrawingTemplateRecord | null>(null);
  const [batchLsx, setBatchLsx] = useState('');
  const [batchRows, setBatchRows] = useState<QuickBatchDraftRow[]>([]);
  const [pendingFocusRowId, setPendingFocusRowId] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const primaryInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  const loadTemplates = useCallback(
    async (interactivePermission = false) => {
      setLoading(true);
      setStatusMessage(null);
      try {
        const [st, listed] = await Promise.all([
          getHistoryStorageStatus(),
          listDrawingTemplates({ interactivePermission }),
        ]);
        setStorageStatus(st);
        onStorageStatusChanged?.(st);
        setRecords(listed.records);
        setActiveBackend(listed.backend);
        setActiveLocationName(listed.locationName);
      } catch (err) {
        setStatusMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Không thể đọc danh sách Mẫu hay dùng.',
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
    setEditingTemplate(null);
    setEditConflict(null);
    setEditError(null);
    setBatchTemplate(null);
    setBatchRows([]);
    setBatchLsx(defaultLsx);
    void loadTemplates(false);
  }, [open, defaultLsx, loadTemplates]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingTemplate) {
        setEditingTemplate(null);
        setEditConflict(null);
        setEditError(null);
      } else if (batchTemplate) {
        setBatchTemplate(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, editingTemplate, batchTemplate, onClose]);

  // Tự focus vào ô chính (L / ĐK trong / SL) khi vừa mở bảng Cách 1 hoặc vừa bấm Enter thêm dòng mới
  useEffect(() => {
    if (!open || !batchTemplate || !pendingFocusRowId) return;
    const targetId = pendingFocusRowId;
    const raf = window.requestAnimationFrame(() => {
      const el = primaryInputRefs.current.get(targetId);
      if (el) {
        el.focus();
        el.select();
      }
      setPendingFocusRowId(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, batchTemplate, pendingFocusRowId, batchRows]);

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) {
      if (r.category.trim()) set.add(r.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = records.filter((rec) => {
      if (pinnedOnly && !rec.pinned) return false;
      if (!matchesProductFilter(rec, productFilter)) return false;
      if (categoryFilter !== 'all' && rec.category !== categoryFilter) return false;
      if (!q) return true;
      if (rec.name.toLowerCase().includes(q)) return true;
      if (rec.category.toLowerCase().includes(q)) return true;
      if ((rec.note ?? '').toLowerCase().includes(q)) return true;
      if (getTemplateProductLabel(rec).toLowerCase().includes(q)) return true;
      const details = formatTemplateSpecDetails(rec);
      return details.some(
        (d) => d.label.toLowerCase().includes(q) || d.value.toLowerCase().includes(q),
      );
    });

    if (sortMode === 'updated') {
      return [...list].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
    }
    if (sortMode === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    }
    return sortTemplatesDefault(list);
  }, [records, searchQuery, productFilter, categoryFilter, pinnedOnly, sortMode]);

  const batchValidation = useMemo(() => {
    if (!batchTemplate) {
      return { validCount: 0, totalQty: 0, results: [] as Array<{ valid: boolean; reason?: string }> };
    }
    const results = batchRows.map((dr) => validateQuickBatchRow(batchTemplate, toNumericRow(dr)));
    let validCount = 0;
    let totalQty = 0;
    batchRows.forEach((dr, idx) => {
      if (results[idx]?.valid) {
        validCount += 1;
        totalQty += Math.max(1, Math.round(parseDraftNumber(dr.quantity) ?? 1));
      }
    });
    return { validCount, totalQty, results };
  }, [batchTemplate, batchRows]);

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
        await loadTemplates(false);
        setStatusMessage({
          kind: 'info',
          text: `Đã kết nối lại thư mục "${nextStatus.folderName}\\${TEMPLATE_SUBDIR_NAME}".`,
        });
      } else {
        setStatusMessage({
          kind: 'error',
          text: 'Trình duyệt chưa được cấp quyền truy cập thư mục trên máy tính. Đang hiển thị mẫu trong Bộ nhớ trình duyệt.',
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

  const handleTogglePin = async (rec: DrawingTemplateRecord) => {
    const res = await updateDrawingTemplate(
      rec,
      { pinned: !rec.pinned },
      { interactivePermission: true },
    );
    if (res.status === 'saved') {
      await loadTemplates(false);
    } else if (res.status === 'error') {
      setStatusMessage({ kind: 'error', text: res.error });
    }
  };

  const handleDuplicate = async (rec: DrawingTemplateRecord) => {
    const res = await duplicateDrawingTemplate(rec, { interactivePermission: true });
    if (res.status === 'saved') {
      await loadTemplates(false);
      setStatusMessage({ kind: 'info', text: `Đã nhân bản thành mẫu "${res.record.name}".` });
    } else if (res.status === 'error') {
      setStatusMessage({ kind: 'error', text: res.error });
    }
  };

  const handleDelete = async (rec: DrawingTemplateRecord) => {
    const res = await deleteDrawingTemplate(rec.fileName, { interactivePermission: true });
    setConfirmDeleteKey(null);
    if (!res.ok) {
      setStatusMessage({
        kind: 'error',
        text: res.error ?? `Không thể xóa mẫu "${rec.name}".`,
      });
      return;
    }
    setStatusMessage({ kind: 'info', text: `Đã xóa mẫu "${rec.name}".` });
    await loadTemplates(false);
  };

  const handleExportOne = (rec: DrawingTemplateRecord) => {
    const content = serializeTemplateRecordJson(rec);
    triggerFileDownload(content, rec.fileName, 'application/json');
    setStatusMessage({ kind: 'info', text: `Đã tải File Mẫu "${rec.name}".` });
  };

  const handleExportAll = () => {
    if (records.length === 0) return;
    const bundle = exportTemplatesBundleJson(records);
    const fn = `EUS-BichV-MauHayDung-${formatLocalDateYYYYMMDD()}.json`;
    triggerFileDownload(bundle, fn, 'application/json');
    setStatusMessage({
      kind: 'info',
      text: `Đã xuất bộ ${records.length} File Mẫu thành công.`,
    });
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const collected: DrawingTemplateRecord[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = parseTemplateImportPayload(text, file.name);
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
        text: errors[0] ?? 'Không tìm thấy File Mẫu hợp lệ.',
      });
      return;
    }

    try {
      const res = await importTemplatesToStorage(collected, {
        overwrite: false,
        interactivePermission: true,
      });
      await loadTemplates(false);
      const renameNote =
        res.renamedCount > 0 ? ` (${res.renamedCount} mẫu trùng tên đã tự đổi tên)` : '';
      const errNote = errors.length > 0 ? ` · bỏ qua ${errors.length} tệp lỗi` : '';
      setStatusMessage({
        kind: 'info',
        text: `Đã nhập ${res.importedCount} File Mẫu vào ${
          res.backend === 'pc-folder' ? `Thư mục lưu trên máy tính (${res.locationName})` : 'Bộ nhớ trình duyệt'
        }${renameNote}${errNote}.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không thể nhập File Mẫu.',
      });
    }
  };

  const openEditMeta = (rec: DrawingTemplateRecord) => {
    setEditingTemplate(rec);
    setEditName(rec.name);
    setEditCategory(rec.category);
    setEditNote(rec.note ?? '');
    setEditError(null);
    setEditConflict(null);
  };

  const submitEditMeta = async (overwrite = false, overrideName?: string) => {
    if (!editingTemplate) return;
    const targetName = (overrideName ?? editName).trim();
    if (!buildTemplateFileName(targetName)) {
      setEditError('Tên mẫu không hợp lệ. Vui lòng nhập ít nhất 1 ký tự chữ hoặc số.');
      return;
    }
    setEditBusy(true);
    setEditError(null);
    try {
      const res = await updateDrawingTemplate(
        editingTemplate,
        { name: targetName, category: editCategory, note: editNote },
        { overwrite, interactivePermission: true },
      );
      if (res.status === 'conflict') {
        setEditConflict({ suggestedRename: res.suggestedRename });
        return;
      }
      if (res.status === 'error') {
        setEditError(res.error);
        return;
      }
      setEditingTemplate(null);
      setEditConflict(null);
      await loadTemplates(false);
      setStatusMessage({ kind: 'info', text: `Đã cập nhật mẫu "${res.record.name}".` });
    } finally {
      setEditBusy(false);
    }
  };

  // === LUỒNG VẼ HÀNG LOẠT (CÁCH 1) ===
  const openQuickBatch = (rec: DrawingTemplateRecord) => {
    const firstId = makeRowId();
    const firstRow = toDraftRow(
      createEmptyQuickBatchRow(rec, firstId, String(Math.max(1, nextAutoItemNo))),
    );
    setBatchTemplate(rec);
    setBatchLsx(defaultLsx);
    setBatchRows([firstRow]);
    setPendingFocusRowId(firstId);
    setStatusMessage(null);
  };

  const appendBatchRows = (count = 1, focusFirstAdded = true) => {
    if (!batchTemplate) return;
    const added: QuickBatchDraftRow[] = [];
    let lastItemNo =
      batchRows.length > 0 ? batchRows[batchRows.length - 1].itemNo : String(Math.max(0, nextAutoItemNo - 1));
    for (let i = 0; i < count; i += 1) {
      const nextNo = nextItemNoFromPrevious(lastItemNo, nextAutoItemNo + batchRows.length + i);
      lastItemNo = nextNo;
      const rowId = makeRowId();
      added.push(toDraftRow(createEmptyQuickBatchRow(batchTemplate, rowId, nextNo)));
    }
    setBatchRows((prev) => [...prev, ...added]);
    if (focusFirstAdded && added[0]) {
      setPendingFocusRowId(added[0].rowId);
    }
  };

  const updateBatchRowField = (
    rowId: string,
    field: keyof Omit<QuickBatchDraftRow, 'rowId'>,
    val: string,
  ) => {
    setBatchRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, [field]: val } : r)),
    );
  };

  const removeBatchRow = (rowId: string) => {
    setBatchRows((prev) => {
      if (prev.length <= 1 && batchTemplate) {
        const freshId = makeRowId();
        setPendingFocusRowId(freshId);
        return [
          toDraftRow(
            createEmptyQuickBatchRow(batchTemplate, freshId, String(Math.max(1, nextAutoItemNo))),
          ),
        ];
      }
      return prev.filter((r) => r.rowId !== rowId);
    });
  };

  const addBranchBatchRow = (sourceRowId: string) => {
    const srcIdx = batchRows.findIndex((r) => r.rowId === sourceRowId);
    if (srcIdx < 0) return;
    const src = batchRows[srcIdx];
    const fallbackBase = String(nextAutoItemNo + srcIdx);
    const existingNos = batchRows.map((r) => r.itemNo);
    const nextBranchNo = computeNextBranchItemNo(src.itemNo, existingNos, fallbackBase);
    const insertIdx = findBranchInsertIndex(existingNos, srcIdx, fallbackBase);
    const newRowId = makeRowId();
    const clonedRow: QuickBatchDraftRow = {
      ...src,
      rowId: newRowId,
      itemNo: nextBranchNo,
    };
    setBatchRows((prev) => [
      ...prev.slice(0, insertIdx),
      clonedRow,
      ...prev.slice(insertIdx),
    ]);
    setPendingFocusRowId(newRowId);
  };

  const handleBatchCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    isLastCellOfRow: boolean,
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (rowIndex === batchRows.length - 1) {
        appendBatchRows(1, true);
      } else {
        const nextRow = batchRows[rowIndex + 1];
        if (nextRow) {
          setPendingFocusRowId(nextRow.rowId);
        }
      }
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && isLastCellOfRow && rowIndex === batchRows.length - 1) {
      e.preventDefault();
      appendBatchRows(1, true);
    }
  };

  const handleCommitQuickBatch = () => {
    if (!batchTemplate) return;
    const numericRows = batchRows.map(toNumericRow);
    const built = buildBatchItemsFromTemplate(batchTemplate, numericRows, {
      lsx: batchLsx,
      makeId: () => `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    });
    if (built.length === 0) {
      setStatusMessage({
        kind: 'error',
        text: 'Chưa có dòng nào đủ thông số hợp lệ để đưa vào Vẽ Hàng Loạt.',
      });
      return;
    }
    onApplyBatch(built, batchTemplate);
  };

  const batchIsRect = batchTemplate ? isRectFlangeId(batchTemplate.flangeType) : false;
  const batchIsBar = batchTemplate ? isStandaloneBarId(batchTemplate.flangeType) : false;
  const batchIsCirc = batchTemplate?.flangeType === 'vanh-v-tron';
  const batchIsTaiCustom = batchTemplate?.flangeType === 'tai-treo-tuy-chon';
  const batchTaiCustomShape =
    batchIsTaiCustom && batchTemplate
      ? (batchTemplate.spec as TaiTreoTuyChonParams).baseShape
      : 'v';

  const cellInputCls =
    'w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-white tabular-nums placeholder:text-slate-600 focus:border-sky-400 focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex h-[92vh] w-[96vw] max-w-[1680px] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        {/* Header — Tiêu đề bên trái, nút Đóng (×) ghim độc lập góc phải trên cùng */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-700 bg-slate-950 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            {batchTemplate ? (
              <>
                <button
                  type="button"
                  onClick={() => setBatchTemplate(null)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Danh sách mẫu</span>
                </button>
                <Layers className="h-5 w-5 text-emerald-400" />
                <h2 className="text-base font-semibold text-white">
                  Vẽ hàng loạt từ mẫu: <span className="text-amber-300">{batchTemplate.name}</span>
                </h2>
              </>
            ) : (
              <>
                <Bookmark className="h-5 w-5 text-amber-400" />
                <h2 className="text-base font-semibold text-white">Mẫu hay dùng</h2>
                {initialHintBatchMode && (
                  <span className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-0.5 text-xs text-emerald-200">
                    Chọn mẫu rồi bấm &ldquo;Vẽ hàng loạt&rdquo; để nhập nhanh nhiều mục
                  </span>
                )}
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
            aria-label="Đóng cửa sổ Mẫu hay dùng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* ================================================================
            CHẾ ĐỘ 1: THƯ VIỆN MẪU HAY DÙNG
           ================================================================ */}
        {!batchTemplate && (
          <>
            <div className="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-950/60 px-5 py-3 text-xs">
              {/* Dòng 1: Vị trí lưu + Nhập/Xuất File Mẫu */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {activeBackend === 'pc-folder' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/45 bg-emerald-950/40 px-2.5 py-1.5 text-xs font-medium text-emerald-200">
                      <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
                      <span>
                        Thư mục lưu trên máy tính:{' '}
                        {activeLocationName ||
                          `${storageStatus?.folderName ?? ''}\\${TEMPLATE_SUBDIR_NAME}`}
                      </span>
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
                    onClick={() => void loadTemplates(false)}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    title="Đọc lại danh sách File Mẫu"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Làm mới</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-950/60 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900"
                    title="Nhập 1 hoặc nhiều File Mẫu từ máy tính"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Nhập File Mẫu</span>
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
                    title="Xuất toàn bộ mẫu hiện có thành 1 bộ File Mẫu để sao lưu hoặc chia sẻ"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Xuất bộ mẫu</span>
                  </button>
                </div>
              </div>

              {/* Dòng 2: Tìm kiếm + Lọc Loại / Nhóm / Đã ghim + Sắp xếp */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm theo tên mẫu, nhóm, quy cách hoặc ghi chú..."
                    className="w-full rounded-md border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400"
                  />
                </div>

                <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-slate-700 bg-slate-900 p-0.5 text-xs">
                  {(
                    [
                      { id: 'all', lbl: 'Tất cả' },
                      { id: 'bich-v', lbl: 'Bích V' },
                      { id: 'bich-v8', lbl: 'V8' },
                      { id: 'bich-v-tuy-chon', lbl: 'V tùy chọn' },
                      { id: 'bich-u-vuong', lbl: 'Bích U' },
                      { id: 'thanh-v-u', lbl: 'Thanh V / U' },
                      { id: 'vanh-v-tron', lbl: 'Vành tròn' },
                      { id: 'tai-treo', lbl: 'Tai Treo' },
                    ] as Array<{ id: ProductFilterId; lbl: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setProductFilter(opt.id)}
                      className={`rounded px-2.5 py-1.5 font-medium transition-colors ${
                        productFilter === opt.id
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      {opt.lbl}
                    </button>
                  ))}
                </div>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Lọc theo nhóm phân loại"
                  className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-sky-400"
                >
                  <option value="all">Tất cả nhóm</option>
                  {allCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setPinnedOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                    pinnedOnly
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${pinnedOnly ? 'fill-amber-400 text-amber-300' : ''}`} />
                  <span>Đã ghim</span>
                </button>

                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as TemplateSortMode)}
                  aria-label="Sắp xếp mẫu"
                  className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-sky-400"
                >
                  <option value="pinned-usage">Ghim &amp; Dùng nhiều</option>
                  <option value="updated">Mới cập nhật</option>
                  <option value="name">Tên A–Z</option>
                </select>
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

            {/* Danh sách thẻ mẫu */}
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {loading ? (
                <div className="flex h-56 items-center justify-center text-sm text-slate-400">
                  Đang tải danh sách Mẫu hay dùng...
                </div>
              ) : filteredRecords.length === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
                  <Bookmark className="h-8 w-8 text-slate-600" />
                  <div className="text-sm font-medium text-slate-300">
                    {records.length === 0
                      ? 'Chưa có Mẫu hay dùng nào.'
                      : 'Không có mẫu nào khớp bộ lọc đang chọn.'}
                  </div>
                  <div className="max-w-lg text-xs text-slate-500">
                    Chọn đủ quy cách trong <strong className="text-slate-300">Bản Vẽ</strong> rồi bấm{' '}
                    <strong className="text-slate-300">Lưu làm mẫu</strong>, hoặc bấm biểu tượng lưu mẫu trên từng dòng trong{' '}
                    <strong className="text-slate-300">Vẽ Hàng Loạt</strong>, hoặc bấm{' '}
                    <strong className="text-slate-300">Nhập File Mẫu</strong>.
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {filteredRecords.map((rec) => {
                    const warnings = detectTemplateWarnings(rec);
                    const details = formatTemplateSpecDetails(rec);
                    const productLabel = getTemplateProductLabel(rec);
                    const isConfirmingDelete = confirmDeleteKey === rec.templateKey;

                    return (
                      <div
                        key={rec.templateKey}
                        className={`flex flex-col justify-between overflow-hidden rounded-xl border bg-slate-950/75 shadow-sm transition-colors ${
                          rec.pinned
                            ? 'border-amber-500/55 ring-1 ring-amber-500/20'
                            : 'border-slate-700/80 hover:border-slate-600'
                        }`}
                      >
                        <div className="space-y-3 p-4">
                          {/* Đầu thẻ */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-start gap-2">
                              <button
                                type="button"
                                onClick={() => void handleTogglePin(rec)}
                                className={`mt-0.5 rounded p-1 transition-colors ${
                                  rec.pinned
                                    ? 'text-amber-300 hover:bg-amber-500/15'
                                    : 'text-slate-500 hover:bg-slate-800 hover:text-amber-300'
                                }`}
                                title={rec.pinned ? 'Bỏ ghim mẫu này' : 'Ghim mẫu lên đầu'}
                              >
                                <Star
                                  className={`h-4 w-4 ${rec.pinned ? 'fill-amber-400 text-amber-300' : ''}`}
                                />
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h3 className="truncate text-sm font-semibold text-white" title={rec.name}>
                                    {rec.name}
                                  </h3>
                                  <span className="rounded border border-sky-500/45 bg-sky-600/20 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                                    {productLabel}
                                  </span>
                                  <span className="rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-300">
                                    {rec.category}
                                  </span>
                                </div>
                                {rec.note && (
                                  <p className="mt-1 text-xs text-amber-200/90">
                                    Ghi chú: {rec.note}
                                  </p>
                                )}
                              </div>
                            </div>

                            <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium tabular-nums text-emerald-300">
                              Đã dùng {rec.usageCount} lần
                            </span>
                          </div>

                          {/* Nhãn nhắc nhẹ nếu có sửa lỗ tự do / chia không đều */}
                          {warnings.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {warnings.map((w) => (
                                <span
                                  key={w}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-950/50 px-2 py-0.5 text-[11px] font-medium text-amber-200"
                                >
                                  <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
                                  <span>{formatWarningLabel(w)}</span>
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Chi tiết quy cách kỹ thuật */}
                          <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-slate-800/90 bg-slate-900/70 p-2.5 text-xs sm:grid-cols-2">
                            {details.map((d) => (
                              <div key={d.label} className="flex items-baseline gap-1.5">
                                <span className="shrink-0 text-slate-400">{d.label}:</span>
                                <span className="font-medium text-slate-100">{d.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Hàng nút thao tác cuối thẻ */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/80 px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onApplySingle(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-sky-500"
                              title="Nạp sẵn quy cách vào Bản Vẽ, để trống L×W / L / ĐK trong để bạn tự nhập"
                            >
                              <PencilRuler className="h-3.5 w-3.5" />
                              <span>Vẽ 1 mục</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openQuickBatch(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-emerald-500"
                              title="Mở bảng nhập nhanh nhiều mục cùng quy cách này"
                            >
                              <Layers className="h-3.5 w-3.5" />
                              <span>Vẽ hàng loạt</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(rec)}
                                  className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-500"
                                >
                                  Xác nhận xóa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="rounded-md border border-slate-600 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                                >
                                  Hủy
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditMeta(rec)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                                  title="Sửa tên mẫu, nhóm phân loại hoặc ghi chú"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span>Sửa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDuplicate(rec)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                                  title="Nhân bản mẫu này"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Nhân bản</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleExportOne(rec)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500 hover:text-sky-300"
                                  title="Tải File Mẫu về máy tính"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>Tải File Mẫu</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(rec.templateKey)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-red-500/60 hover:bg-red-950/60 hover:text-red-300"
                                  title="Xóa mẫu này"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer Thư viện */}
            <div className="flex shrink-0 items-center justify-between border-t border-slate-800 bg-slate-950 px-5 py-3 text-xs text-slate-400">
              <span>
                Hiển thị <strong className="text-slate-200">{filteredRecords.length}</strong> /{' '}
                {records.length} mẫu
              </span>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Đóng
              </button>
            </div>
          </>
        )}

        {/* ================================================================
            CHẾ ĐỘ 2: BẢNG NHẬP NHANH VẼ HÀNG LOẠT (CÁCH 1)
           ================================================================ */}
        {batchTemplate && (
          <>
            {/* Khối khóa quy cách mẫu ở trên */}
            <div className="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-950/75 px-5 py-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-200">
                    <Lock className="h-3.5 w-3.5" />
                    <span>Quy cách mẫu đang khóa: {getTemplateProductLabel(batchTemplate)}</span>
                  </span>
                  <span className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300">
                    {batchTemplate.category}
                  </span>
                  {detectTemplateWarnings(batchTemplate).map((w) => (
                    <span
                      key={w}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-950/50 px-2 py-1 text-[11px] font-medium text-amber-200"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      <span>{formatWarningLabel(w)}</span>
                    </span>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-400" htmlFor="tpl-batch-lsx">
                    Mã LSX áp dụng:
                  </label>
                  <input
                    id="tpl-batch-lsx"
                    type="text"
                    value={batchLsx}
                    onChange={(e) => setBatchLsx(e.target.value)}
                    placeholder="VD: 10016"
                    className="w-32 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs font-semibold text-sky-300 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
                {formatTemplateSpecDetails(batchTemplate).map((d) => (
                  <div key={d.label} className="inline-flex items-baseline gap-1">
                    <span className="text-slate-400">{d.label}:</span>
                    <span className="font-medium text-slate-100">{d.value}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-slate-400">
                  Mẹo nhập nhanh: bấm <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200">Tab</kbd> chuyển ô, bấm{' '}
                  <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200">Enter</kbd> để tự thêm dòng mới bên dưới.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => appendBatchRows(1, true)}
                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/50 bg-sky-950/50 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-900"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Thêm dòng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => appendBatchRows(5, true)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Thêm 5 dòng</span>
                  </button>
                </div>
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

            {/* Bảng nhập gọn chỉ hiện các ô thay đổi */}
            <div className="min-h-0 flex-1 overflow-auto p-5">
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/70">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-800 bg-slate-900 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="w-12 px-3 py-2.5 text-center">#</th>
                      <th className="w-40 px-2 py-2.5">Số mục</th>
                      {batchIsRect && (
                        <>
                          <th className="w-36 px-2 py-2.5">Dài L (mm)</th>
                          <th className="w-36 px-2 py-2.5">Rộng W (mm)</th>
                        </>
                      )}
                      {batchIsBar && (
                        <th className="w-44 px-2 py-2.5">Dài phôi L (mm)</th>
                      )}
                      {batchIsCirc && (
                        <th className="w-44 px-2 py-2.5">ĐK trong D_in (mm)</th>
                      )}
                      {batchIsTaiCustom && (
                        <>
                          <th className="w-24 px-2 py-2.5">L1 (mm)</th>
                          <th className="w-24 px-2 py-2.5">
                            {batchTaiCustomShape === 'u' ? 'Cổ L2' : 'L2 (mm)'}
                          </th>
                          {batchTaiCustomShape === 'u' && (
                            <th className="w-24 px-2 py-2.5">L3 (mm)</th>
                          )}
                        </>
                      )}
                      <th className="w-24 px-2 py-2.5">SL</th>
                      <th className="min-w-[200px] px-2 py-2.5">Ghi chú</th>
                      <th className="w-14 px-2 py-2.5 text-center">Xóa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {batchRows.map((row, idx) => {
                      const valRes = batchValidation.results[idx];
                      const touched = isRowTouched(batchTemplate, row);
                      const showInvalid = touched && valRes && !valRes.valid;
                      const isBranchRow = /^\d+\.\d+$/.test(row.itemNo.trim());

                      return (
                        <tr
                          key={row.rowId}
                          className={
                            showInvalid
                              ? 'bg-red-950/20'
                              : isBranchRow
                                ? 'border-l-2 border-l-emerald-400 bg-emerald-950/20 hover:bg-emerald-950/35'
                                : 'hover:bg-slate-900/50'
                          }
                        >
                          <td className="px-3 py-2 text-center font-mono text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={row.itemNo}
                                onChange={(e) => updateBatchRowField(row.rowId, 'itemNo', e.target.value)}
                                onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                placeholder={String(nextAutoItemNo + idx)}
                                aria-label={`Số mục dòng ${idx + 1}`}
                                className={`${cellInputCls} min-w-[54px]`}
                              />
                              <button
                                type="button"
                                onClick={() => addBranchBatchRow(row.rowId)}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-emerald-500/50 bg-emerald-950/60 px-1.5 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-900/80"
                                title="Tạo nhánh kế tiếp (5 → 5.1 → 5.2...) ngay bên dưới, giữ nguyên SL & tự focus ô kích thước"
                              >
                                <GitBranchPlus className="h-3 w-3" />
                                <span>+ Nhánh</span>
                              </button>
                            </div>
                          </td>

                          {batchIsRect && (
                            <>
                              <td className="px-2 py-2">
                                <input
                                  ref={(el) => {
                                    if (el) primaryInputRefs.current.set(row.rowId, el);
                                    else primaryInputRefs.current.delete(row.rowId);
                                  }}
                                  type="text"
                                  inputMode="decimal"
                                  value={row.L}
                                  onChange={(e) => updateBatchRowField(row.rowId, 'L', e.target.value)}
                                  onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                  placeholder="VD: 1000"
                                  aria-label={`Chiều dài L dòng ${idx + 1}`}
                                  className={`${cellInputCls} ${
                                    showInvalid && (parseDraftNumber(row.L) ?? 0) < 80
                                      ? 'border-red-500/70'
                                      : ''
                                  }`}
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={row.W}
                                  onChange={(e) => updateBatchRowField(row.rowId, 'W', e.target.value)}
                                  onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                  placeholder="VD: 500"
                                  aria-label={`Chiều rộng W dòng ${idx + 1}`}
                                  className={`${cellInputCls} ${
                                    showInvalid && (parseDraftNumber(row.W) ?? 0) < 80
                                      ? 'border-red-500/70'
                                      : ''
                                  }`}
                                />
                              </td>
                            </>
                          )}

                          {batchIsBar && (
                            <td className="px-2 py-2">
                              <input
                                ref={(el) => {
                                  if (el) primaryInputRefs.current.set(row.rowId, el);
                                  else primaryInputRefs.current.delete(row.rowId);
                                }}
                                type="text"
                                inputMode="decimal"
                                value={row.L}
                                onChange={(e) => updateBatchRowField(row.rowId, 'L', e.target.value)}
                                onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                placeholder="VD: 1000"
                                aria-label={`Chiều dài phôi L dòng ${idx + 1}`}
                                className={`${cellInputCls} ${
                                  showInvalid && (parseDraftNumber(row.L) ?? 0) < 40
                                    ? 'border-red-500/70'
                                    : ''
                                }`}
                              />
                            </td>
                          )}

                          {batchIsCirc && (
                            <td className="px-2 py-2">
                              <input
                                ref={(el) => {
                                  if (el) primaryInputRefs.current.set(row.rowId, el);
                                  else primaryInputRefs.current.delete(row.rowId);
                                }}
                                type="text"
                                inputMode="decimal"
                                value={row.dIn}
                                onChange={(e) => updateBatchRowField(row.rowId, 'dIn', e.target.value)}
                                onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                placeholder="VD: 500"
                                aria-label={`Đường kính trong dòng ${idx + 1}`}
                                className={`${cellInputCls} ${
                                  showInvalid && (parseDraftNumber(row.dIn) ?? 0) < 50
                                    ? 'border-red-500/70'
                                    : ''
                                }`}
                              />
                            </td>
                          )}

                          {batchIsTaiCustom && (
                            <>
                              <td className="px-2 py-2">
                                <input
                                  ref={(el) => {
                                    if (el) primaryInputRefs.current.set(row.rowId, el);
                                    else primaryInputRefs.current.delete(row.rowId);
                                  }}
                                  type="text"
                                  inputMode="decimal"
                                  value={row.taiL1}
                                  onChange={(e) => updateBatchRowField(row.rowId, 'taiL1', e.target.value)}
                                  onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                  aria-label={`L1 dòng ${idx + 1}`}
                                  className={cellInputCls}
                                />
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={row.taiL2}
                                  onChange={(e) => updateBatchRowField(row.rowId, 'taiL2', e.target.value)}
                                  onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                  aria-label={`L2 dòng ${idx + 1}`}
                                  className={cellInputCls}
                                />
                              </td>
                              {batchTaiCustomShape === 'u' && (
                                <td className="px-2 py-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={row.taiL3}
                                    onChange={(e) => updateBatchRowField(row.rowId, 'taiL3', e.target.value)}
                                    onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                                    aria-label={`L3 dòng ${idx + 1}`}
                                    className={cellInputCls}
                                  />
                                </td>
                              )}
                            </>
                          )}

                          <td className="px-2 py-2">
                            <input
                              ref={(el) => {
                                if (!batchIsRect && !batchIsBar && !batchIsCirc && !batchIsTaiCustom) {
                                  if (el) primaryInputRefs.current.set(row.rowId, el);
                                  else primaryInputRefs.current.delete(row.rowId);
                                }
                              }}
                              type="text"
                              inputMode="numeric"
                              value={row.quantity}
                              onChange={(e) => updateBatchRowField(row.rowId, 'quantity', e.target.value)}
                              onKeyDown={(e) => handleBatchCellKeyDown(e, idx, false)}
                              aria-label={`Số lượng dòng ${idx + 1}`}
                              className={`${cellInputCls} text-right text-emerald-300`}
                            />
                          </td>

                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={row.note}
                              onChange={(e) => updateBatchRowField(row.rowId, 'note', e.target.value)}
                              onKeyDown={(e) => handleBatchCellKeyDown(e, idx, true)}
                              placeholder="Ghi chú riêng (tùy chọn)..."
                              aria-label={`Ghi chú dòng ${idx + 1}`}
                              className={cellInputCls}
                            />
                            {showInvalid && valRes?.reason && (
                              <div className="mt-0.5 text-[10.5px] text-red-300">
                                {valRes.reason}
                              </div>
                            )}
                          </td>

                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeBatchRow(row.rowId)}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-500/20 hover:text-red-300"
                              title="Xóa dòng này"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer bảng nhập nhanh */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-5 py-3 text-xs">
              <div className="text-slate-400">
                Hợp lệ:{' '}
                <strong className="text-emerald-300 tabular-nums">
                  {batchValidation.validCount}
                </strong>{' '}
                / {batchRows.length} dòng · Tổng SL:{' '}
                <strong className="text-sky-300 tabular-nums">{batchValidation.totalQty}</strong>{' '}
                chi tiết
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBatchTemplate(null)}
                  className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  disabled={batchValidation.validCount === 0}
                  onClick={handleCommitQuickBatch}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Layers className="h-4 w-4" />
                  <span>Đưa vào Vẽ Hàng Loạt ({batchValidation.validCount} mục)</span>
                </button>
              </div>
            </div>
          </>
        )}

        {/* Popup con: Sửa Tên / Nhóm / Ghi chú mẫu */}
        {editingTemplate && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Sửa thông tin mẫu</h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTemplate(null);
                    setEditConflict(null);
                    setEditError(null);
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-slate-300">Tên mẫu</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => {
                      setEditName(e.target.value);
                      setEditConflict(null);
                      setEditError(null);
                    }}
                    className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-300">Nhóm phân loại</label>
                  <input
                    type="text"
                    list="eus-edit-template-categories"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    placeholder="VD: Chống cháy EI, Ống thường..."
                    className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                  <datalist id="eus-edit-template-categories">
                    {Array.from(new Set([...DEFAULT_TEMPLATE_CATEGORIES, ...allCategories])).map(
                      (c) => (
                        <option key={c} value={c} />
                      ),
                    )}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-300">Ghi chú mẫu</label>
                  <input
                    type="text"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    placeholder="Ghi chú công trình hoặc lưu ý gia công..."
                    className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>

                {editError && (
                  <div className="rounded-md border border-red-500/60 bg-red-950/60 px-3 py-2 text-red-200">
                    {editError}
                  </div>
                )}

                {editConflict && (
                  <div className="space-y-2 rounded-md border border-amber-500/60 bg-amber-950/50 p-3 text-amber-100">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      <span>
                        Đã có mẫu trùng tên này. Bạn muốn ghi đè mẫu cũ hay đổi tên sang{' '}
                        <strong>&ldquo;{editConflict.suggestedRename}&rdquo;</strong>?
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        disabled={editBusy}
                        onClick={() => void submitEditMeta(false, editConflict.suggestedRename)}
                        className="rounded-md border border-sky-500/60 bg-sky-950/70 px-2.5 py-1 font-medium text-sky-200 hover:bg-sky-900"
                      >
                        Đổi sang &ldquo;{editConflict.suggestedRename}&rdquo;
                      </button>
                      <button
                        type="button"
                        disabled={editBusy}
                        onClick={() => void submitEditMeta(true)}
                        className="rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
                      >
                        Ghi đè mẫu cũ
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setEditingTemplate(null);
                    setEditConflict(null);
                    setEditError(null);
                  }}
                  className="rounded-md border border-slate-600 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={editBusy}
                  onClick={() => void submitEditMeta(false)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{editBusy ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 2. HỘP THOẠI LƯU LÀM MẪU (TỪ BẢN VẼ HOẶC TỪ 1 DÒNG VẼ HÀNG LOẠT)
// ============================================================================

export const SaveTemplateDialog: React.FC<SaveTemplateDialogProps> = ({
  open,
  sourceItem,
  onSaved,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [pinned, setPinned] = useState(false);
  const [existingRecords, setExistingRecords] = useState<DrawingTemplateRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    suggestedRename: string;
    locationLabel: string;
  } | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !sourceItem) return;
    setName(suggestTemplateNameFromItem(sourceItem));
    setCategory(suggestTemplateCategoryFromItem(sourceItem));
    setNote((sourceItem.meta.note ?? '').trim());
    setPinned(false);
    setErrorMsg(null);
    setConflictState(null);
    setBusy(false);

    void listDrawingTemplates({ interactivePermission: false })
      .then((res) => setExistingRecords(res.records))
      .catch(() => setExistingRecords([]));

    const raf = window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, sourceItem]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const previewRecord = useMemo(() => {
    if (!sourceItem) return null;
    try {
      return buildDrawingTemplateRecord({
        name: name.trim() || 'Mẫu tạm',
        category: category.trim() || undefined,
        pinned,
        note,
        sourceItem,
      });
    } catch {
      return null;
    }
  }, [sourceItem, name, category, pinned, note]);

  const liveDuplicateMatch = useMemo(() => {
    const key = normalizeTemplateKey(name);
    if (!key) return null;
    return existingRecords.find((r) => r.templateKey === key) ?? null;
  }, [name, existingRecords]);

  const categoryChoices = useMemo(() => {
    const set = new Set<string>([...DEFAULT_TEMPLATE_CATEGORIES]);
    existingRecords.forEach((r) => {
      if (r.category.trim()) set.add(r.category.trim());
    });
    return Array.from(set);
  }, [existingRecords]);

  if (!open || !sourceItem) return null;

  const details = previewRecord ? formatTemplateSpecDetails(previewRecord) : [];
  const warnings = previewRecord ? detectTemplateWarnings(previewRecord) : [];
  const suggestedNoDup = suggestNextTemplateName(
    name,
    existingRecords.flatMap((r) => [r.name, r.fileName]),
  );

  const runSave = async (overwrite = false, overrideName?: string) => {
    const targetName = (overrideName ?? name).trim();
    if (!buildTemplateFileName(targetName)) {
      setErrorMsg('Tên mẫu không hợp lệ. Vui lòng nhập ít nhất 1 ký tự chữ hoặc số.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const outcome = await saveDrawingTemplate(
        {
          name: targetName,
          category: category.trim() || undefined,
          pinned,
          note,
          sourceItem,
        },
        { overwrite, interactivePermission: true },
      );

      if (outcome.status === 'conflict') {
        setConflictState({
          suggestedRename: outcome.suggestedRename,
          locationLabel: outcome.locationLabel,
        });
        return;
      }

      if (outcome.status === 'error') {
        setErrorMsg(outcome.error);
        return;
      }

      onSaved(outcome.record, outcome.locationLabel);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookmarkPlus className="h-5 w-5 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">Lưu làm Mẫu hay dùng</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Đóng hộp thoại Lưu làm mẫu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 p-5 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-300" htmlFor="save-tpl-name">
              Tên mẫu
            </label>
            <input
              ref={nameInputRef}
              id="save-tpl-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setConflictState(null);
                setErrorMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void runSave(false);
                }
              }}
              placeholder="VD: V4 Quay Ngoài EI-60 Dày 2mm · Tán đinh"
              className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            {liveDuplicateMatch && !conflictState && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Tên này trùng với mẫu &ldquo;{liveDuplicateMatch.name}&rdquo; đã có. Khi bấm Lưu bạn có thể chọn Ghi đè hoặc Đổi tên.
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-slate-300" htmlFor="save-tpl-cat">
                Nhóm phân loại
              </label>
              <input
                id="save-tpl-cat"
                type="text"
                list="eus-save-template-categories"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="VD: Chống cháy EI"
                className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
              <datalist id="eus-save-template-categories">
                {categoryChoices.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div className="flex items-end">
              <label className="inline-flex w-full cursor-pointer items-center gap-2 rounded-md border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/50">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="accent-amber-500"
                />
                <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-amber-400 text-amber-300' : 'text-slate-400'}`} />
                <span>Ghim lên đầu danh sách</span>
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-300" htmlFor="save-tpl-note">
              Ghi chú mẫu <span className="font-normal text-slate-500">(tùy chọn)</span>
            </label>
            <input
              id="save-tpl-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Chuẩn dự án nhà xưởng, đột lỗ tiêu chuẩn EUS..."
              className="w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          {/* Tóm tắt quy cách sẽ lưu */}
          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-sky-300">
                Quy cách sẽ lưu ({previewRecord ? getTemplateProductLabel(previewRecord) : ''})
              </span>
              <span className="text-slate-400">
                Không lưu L×W, ĐK trong, SL, Số mục, LSX
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1 text-[11.5px] sm:grid-cols-2">
              {details.map((d) => (
                <div key={d.label} className="flex items-baseline gap-1">
                  <span className="text-slate-400">{d.label}:</span>
                  <span className="font-medium text-slate-100">{d.value}</span>
                </div>
              ))}
            </div>
            {warnings.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {warnings.map((w) => (
                  <span
                    key={w}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/45 bg-amber-950/50 px-2 py-0.5 text-[11px] text-amber-200"
                  >
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                    <span>{formatWarningLabel(w)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-md border border-red-500/60 bg-red-950/60 px-3 py-2 text-red-200">
              {errorMsg}
            </div>
          )}

          {conflictState && (
            <div className="space-y-2 rounded-md border border-amber-500/60 bg-amber-950/50 p-3 text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <div className="font-semibold">Đã tồn tại File Mẫu trùng tên!</div>
                  <div className="mt-0.5 text-[11px] text-amber-200/90">
                    Vị trí: {conflictState.locationLabel}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const nextName = conflictState.suggestedRename || suggestedNoDup;
                    setName(nextName);
                    setConflictState(null);
                    void runSave(false, nextName);
                  }}
                  className="rounded-md border border-sky-500/60 bg-sky-950/70 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-900"
                >
                  Đổi tên thành &ldquo;{conflictState.suggestedRename}&rdquo;
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runSave(true)}
                  className="rounded-md bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-500"
                >
                  Ghi đè mẫu cũ
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950 px-5 py-3 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={busy || !name.trim()}
            onClick={() => void runSave(false)}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-4 py-1.5 font-semibold text-white hover:bg-amber-500 disabled:opacity-40"
          >
            <BookmarkPlus className="h-4 w-4" />
            <span>{busy ? 'Đang lưu...' : 'Lưu mẫu'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
