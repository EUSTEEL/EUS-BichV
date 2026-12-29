import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  GitBranchPlus,
  Layers,
  MessageSquareText,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { extractBranchRoot, type BulkEditPatch } from '../core/batchOperations';
import { NumericDraftInput } from '../core/components/NumericDraftInput';
import {
  createParamsFromProductPreset,
  getProductPresetFromItem,
  isVMaterialFlangeType,
} from '../core/drawingWizard';
import {
  formatCleanNumber,
  formatHoleSpecShort,
  hasActiveCustomEdgeHoles,
} from '../core/holeDistribution';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  isRectFlangeId,
  isStandaloneBarId,
} from '../core/thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DuctType,
  FlangeOrientation,
  GlobalSettings,
  ProductAddPresetId,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
  VMaterial,
} from '../core/types';
import { V_MATERIAL_OPTIONS } from '../core/vMaterial';
import { BatchBulkEditModal } from './BatchBulkEditModal';
import { BatchRowSpecModal, type BatchRowSpecSection } from './BatchRowSpecModal';
import { parseExcelWorkbookFile } from './excelFileImporter';

export interface BatchTableViewportProps {
  lsx: string;
  items: BatchFlangeItem[];
  editingItemId: string | null;
  globalSettings: GlobalSettings;
  onEditItem: (id: string) => void;
  onUpdateItem: (id: string, updater: (item: BatchFlangeItem) => BatchFlangeItem) => void;
  onBulkApplyPatch: (targetIds: string[], patch: BulkEditPatch) => void;
  onAddPreset: (preset: ProductAddPresetId) => void;
  onAddBranch: (sourceId: string) => string | null;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onRemoveMany: (ids: string[]) => void;
  onImportExcel: (imported: BatchFlangeItem[], mode: 'append' | 'replace', errors: string[]) => void;
  onOpenDxfBatch: () => void;
  onOpenPdfBatch: () => void;
  onOpenTemplates?: () => void;
  onSaveItemAsTemplate?: (item: BatchFlangeItem) => void;
  onOpenEdgeHoleEditor?: (itemId: string) => void;
}

const FLANGE_GROUP_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'v3', label: 'V3 (30×30)' },
  { id: 'v4', label: 'V4 (40×40)' },
  { id: 'v5', label: 'V5 (50×50)' },
  { id: 'bich-v8', label: 'V8 (80×30)' },
  { id: 'bich-v-tuy-chon', label: 'Bích V tùy chọn' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'vanh-v-tron', label: 'Vành V tròn' },
];

const BAR_GROUP_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'thanh-v', label: 'Thanh V rời' },
  { id: 'thanh-u', label: 'Thanh U rời' },
];

const ACCESSORY_GROUP_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
  { id: 'tai-treo-tuy-chon', label: 'Tai Treo tùy chọn' },
];

const ALL_PRODUCT_PRESETS: Array<{ id: ProductAddPresetId; label: string }> = [
  { id: 'v3', label: 'V3' },
  { id: 'v4', label: 'V4' },
  { id: 'v5', label: 'V5' },
  { id: 'bich-v8', label: 'V8' },
  { id: 'bich-v-tuy-chon', label: 'Bích V tùy chọn' },
  { id: 'bich-u-vuong', label: 'Bích U' },
  { id: 'thanh-v', label: 'Thanh V rời' },
  { id: 'thanh-u', label: 'Thanh U rời' },
  { id: 'vanh-v-tron', label: 'Vành V tròn' },
  { id: 'tai-treo-v', label: 'Tai V' },
  { id: 'tai-treo-u', label: 'Tai U' },
  { id: 'tai-treo-tuy-chon', label: 'Tai Treo tùy chọn' },
];

const CELL_INPUT =
  'w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] font-medium text-white tabular-nums placeholder:text-slate-600 focus:border-sky-400 focus:outline-none';
const CELL_SELECT =
  'w-full rounded border border-slate-700 bg-slate-900 px-1 py-1 text-[11px] font-medium text-white focus:border-sky-400 focus:outline-none';

function isBranchItemNo(itemNo: string): boolean {
  return /^.+\.\d+$/.test(itemNo.trim());
}

function formatEdgeMinMaxShort(
  edgeMin: number | null | undefined,
  edgeMax: number | null | undefined,
): string {
  const hasMin = edgeMin !== null && edgeMin !== undefined;
  const hasMax = edgeMax !== null && edgeMax !== undefined;
  if (hasMin && hasMax) {
    return `Min ${formatCleanNumber(edgeMin)}–${formatCleanNumber(edgeMax)}`;
  }
  if (hasMin) return `Min ${formatCleanNumber(edgeMin)}`;
  if (hasMax) return `Max ${formatCleanNumber(edgeMax)}`;
  return '';
}

function summarizeShapeCell(item: BatchFlangeItem): { primary: string; secondary?: string } {
  if (item.flangeType === 'bich-v-vuong') {
    const p = item.params as BichVParams;
    return { primary: `${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}` };
  }
  if (item.flangeType === 'bich-v8') {
    return { primary: '80×30' };
  }
  if (item.flangeType === 'bich-v-tuy-chon') {
    const p = item.params as BichVParams;
    return { primary: `${formatCleanNumber(p.wingA)}×${formatCleanNumber(p.wingB)}`, secondary: 'Cánh tự do' };
  }
  if (item.flangeType === 'bich-u-vuong') {
    const u = item.params as BichUParams;
    return {
      primary: `${formatCleanNumber(u.wingA)}×${formatCleanNumber(u.wingB)}×G${formatCleanNumber(u.lipG)}`,
      secondary: u.closedCorners ? 'Kín 4 góc' : 'Hở 4 góc',
    };
  }
  if (item.flangeType === 'thanh-v-u') {
    const b = item.params as ThanhVUParams;
    if (b.barShape === 'u') {
      return {
        primary: `U${formatCleanNumber(b.wingA)}×${formatCleanNumber(b.wingB)}×G${formatCleanNumber(b.lipG)}`,
        secondary: 'Thanh U rời',
      };
    }
    return {
      primary: `V${formatCleanNumber(b.wingA)}×${formatCleanNumber(b.wingB)}`,
      secondary: 'Thanh V rời',
    };
  }
  if (item.flangeType === 'vanh-v-tron') {
    const c = item.params as VanhVTronParams;
    return {
      primary: c.segments === 1 ? 'Nguyên vành' : `${c.segments} mảnh Lego`,
      secondary: `Bản ${formatCleanNumber(c.rimWidth)}mm`,
    };
  }
  if (item.flangeType === 'tai-treo-v') {
    const t = item.params as TaiTreoVParams;
    return { primary: 'Dáng V (1 chấn)', secondary: `L2=${formatCleanNumber(t.L2)}` };
  }
  if (item.flangeType === 'tai-treo-u') {
    const t = item.params as TaiTreoUParams;
    return {
      primary: 'Dáng U (2 chấn)',
      secondary: `${formatCleanNumber(t.L2)}+${formatCleanNumber(t.L3)}`,
    };
  }
  const tc = item.params as TaiTreoTuyChonParams;
  return {
    primary: tc.baseShape === 'u' ? 'Dáng U tùy chọn' : 'Dáng V tùy chọn',
    secondary: `Tán ${tc.tailRivets.count}×Ø${formatCleanNumber(tc.tailRivets.diameter)}`,
  };
}

function summarizeHoleCell(item: BatchFlangeItem): {
  primary: string;
  secondary?: string;
  disabled?: boolean;
  highlight?: boolean;
} {
  if (isRectFlangeId(item.flangeType) || isStandaloneBarId(item.flangeType)) {
    const isBar = isStandaloneBarId(item.flangeType);
    const rp = item.params as BichVParams | ThanhVUParams;
    if (!rp.holes.enabled) {
      return { primary: 'Không đột lỗ', disabled: true };
    }
    const specTxt = formatHoleSpecShort(rp.holes.bodyHole);
    const badges: string[] = [];
    if (rp.holes.cornerHolesOnly) {
      badges.push(isBar ? 'Chỉ 2 lỗ góc' : 'Chỉ 4 lỗ góc');
    } else {
      const minMaxTxt = formatEdgeMinMaxShort(rp.holes.edgeMin, rp.holes.edgeMax);
      if (rp.holes.mode === 'center-out') {
        const pPart = rp.holes.customStep ? ` P${formatCleanNumber(rp.holes.customStep)}` : '';
        badges.push(`Từ tâm${pPart}${minMaxTxt ? ` · ${minMaxTxt}` : ''}`);
      } else if (rp.holes.mode === 'custom') {
        const pPart = rp.holes.customStep ? ` P${formatCleanNumber(rp.holes.customStep)}` : '';
        badges.push(`Yêu cầu${pPart}${minMaxTxt ? ` · ${minMaxTxt}` : ''}`);
      } else if (rp.holes.mode === 'center-one') {
        badges.push('1 lỗ giữa');
      } else {
        badges.push('Tiêu chuẩn');
      }
      if (rp.holes.skipCornerHoles) badges.push('Bỏ góc');
      if (rp.holes.independentCornerHoles) {
        badges.push(`Góc ${formatHoleSpecShort(rp.holes.cornerHole)}`);
      }
    }
    if (rp.holeEdgeOffset !== null) {
      badges.push(`Tim ${formatCleanNumber(rp.holeEdgeOffset)}mm`);
    }
    const customEdges = hasActiveCustomEdgeHoles(rp.holes);
    if (customEdges) {
      badges.push(isBar ? 'Sửa lỗ tự do' : 'Sửa từng cạnh');
    }
    return {
      primary: specTxt,
      secondary: badges.join(' · '),
      highlight: customEdges || rp.holes.mode === 'center-out' || rp.holeEdgeOffset !== null,
    };
  }

  if (item.flangeType === 'vanh-v-tron') {
    const cp = item.params as VanhVTronParams;
    if (!cp.holesEnabled) return { primary: 'Không đột lỗ', disabled: true };
    const sub: string[] = [cp.holeCount ? `${cp.holeCount} lỗ` : 'Tự chia'];
    if (cp.bcd) sub.push(`BCD ${formatCleanNumber(cp.bcd)}`);
    return { primary: formatHoleSpecShort(cp.holeSpec), secondary: sub.join(' · ') };
  }

  const tp = item.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
  if (!tp.holesEnabled) return { primary: 'Không đột lỗ', disabled: true };
  const sub: string[] = [];
  if (tp.kcDinh !== null) sub.push(`Cách đỉnh ${formatCleanNumber(tp.kcDinh)}mm`);
  if (item.flangeType === 'tai-treo-tuy-chon') {
    const tc = item.params as TaiTreoTuyChonParams;
    sub.push(`Cánh ôm ${tc.tailRivets.count}×Ø${formatCleanNumber(tc.tailRivets.diameter)}`);
  }
  return {
    primary: formatHoleSpecShort(tp.holeSpec),
    secondary: sub.length > 0 ? sub.join(' · ') : 'Tâm mặc định',
  };
}

function summarizeFabCell(item: BatchFlangeItem): { primary: string; secondary?: string } {
  if (isRectFlangeId(item.flangeType)) {
    const rp = item.params as BichVParams;
    const conn =
      rp.rivet?.mode === 'rivet'
        ? `Tán Ø${formatCleanNumber(rp.rivet.diameter)}`
        : 'Hàn';
    const obMode = rp.outerBarMode ?? (rp.swapOuterBars ? 'short' : 'auto');
    const obLbl = obMode === 'long' ? 'Dài phủ' : obMode === 'short' ? 'Ngắn phủ' : 'Tự động';
    const sub: string[] = [obLbl];
    const splitL = rp.moduleSplit?.count ?? 1;
    const splitW = rp.moduleSplit?.countW ?? 1;
    if (splitL > 1 && splitW > 1) sub.push(`Chia ${splitL}L×${splitW}W`);
    else if (splitL > 1) sub.push(`Chia ${splitL}L`);
    else if (splitW > 1) sub.push(`Chia ${splitW}W`);
    if (!(rp.bendNotch ?? DEFAULT_BEND_NOTCH).enabled) {
      sub.push('Tắt khấu chấn');
    }
    return { primary: conn, secondary: sub.join(' · ') };
  }
  if (item.flangeType === 'thanh-v-u') {
    const bp = item.params as ThanhVUParams;
    const conn =
      bp.rivet?.mode === 'rivet'
        ? `Tán Ø${formatCleanNumber(bp.rivet.diameter)}`
        : 'Hàn';
    const sub: string[] = [];
    const chL = bp.endChamfers?.left?.enabled;
    const chR = bp.endChamfers?.right?.enabled;
    if (chL && chR) sub.push('Vát 2 đầu');
    else if (chL) sub.push('Vát trái');
    else if (chR) sub.push('Vát phải');
    const nCount = bp.freeNotches?.length ?? 0;
    if (nCount > 0) sub.push(`${nCount} khấu`);
    if (!(bp.bendNotch ?? DEFAULT_BEND_NOTCH).enabled) {
      sub.push('Tắt khấu chấn');
    }
    return { primary: conn, secondary: sub.length > 0 ? sub.join(' · ') : 'Thanh phẳng' };
  }
  if (item.flangeType === 'vanh-v-tron') {
    const cp = item.params as VanhVTronParams;
    return {
      primary: cp.segments === 1 ? 'Cắt nguyên' : 'Khớp Lego',
      secondary: cp.segments > 1 ? `Khe ${formatCleanNumber(cp.legoClearance)}mm` : undefined,
    };
  }
  return { primary: 'Chấn 90°' };
}

export const BatchTableViewport: React.FC<BatchTableViewportProps> = ({
  lsx,
  items,
  editingItemId,
  globalSettings,
  onEditItem,
  onUpdateItem,
  onBulkApplyPatch,
  onAddPreset,
  onAddBranch,
  onDuplicate,
  onRemove,
  onRemoveMany,
  onImportExcel,
  onOpenDxfBatch,
  onOpenPdfBatch,
  onOpenTemplates,
  onSaveItemAsTemplate,
  onOpenEdgeHoleEditor,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<null | { mode: 'selected' | 'all'; count: number }>(null);
  const [addDropdownOpen, setAddDropdownOpen] = useState(false);
  const [excelMode, setExcelMode] = useState<'append' | 'replace'>('append');
  const [importing, setImporting] = useState(false);

  // Hộp chỉnh thông số trực quan từng dòng (Hạng mục [3])
  const [specModalState, setSpecModalState] = useState<{
    open: boolean;
    itemId: string | null;
    section: BatchRowSpecSection;
  }>({ open: false, itemId: null, section: 'holes' });

  // Modal Sửa hàng loạt (Hạng mục [4])
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  // Popup xem/sửa đầy đủ Ghi chú (Hạng mục [3])
  const [noteDialogState, setNoteDialogState] = useState<{
    itemId: string;
    itemLabel: string;
    draft: string;
  } | null>(null);

  // Tự focus ô L / D_in / L1 ngay sau khi bấm + Nhánh (Hạng mục [2])
  const [pendingFocusRowId, setPendingFocusRowId] = useState<string | null>(null);

  const tableHostRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // Đồng bộ selectedIds khi danh sách items đổi
  useEffect(() => {
    const valid = new Set(items.map((it) => it.id));
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [items]);

  // Đóng dropdown "+ Thêm dòng" khi click ngoài
  useEffect(() => {
    if (!addDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [addDropdownOpen]);

  // Tự focus vào ô L / D_in / L1 của dòng nhánh vừa tạo
  useEffect(() => {
    if (!pendingFocusRowId) return;
    const targetId = pendingFocusRowId;
    const raf = window.requestAnimationFrame(() => {
      const host = tableHostRef.current;
      if (host) {
        const cell = host.querySelector<HTMLElement>(`[data-branch-focus-id="${targetId}"]`);
        const input = cell?.querySelector<HTMLInputElement>('input');
        if (input) {
          input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          input.focus();
          input.select();
        }
      }
      setPendingFocusRowId(null);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFocusRowId, items]);

  // ESC đóng popup Ghi chú
  useEffect(() => {
    if (!noteDialogState) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNoteDialogState(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [noteDialogState]);

  const totalUnits = useMemo(
    () => items.reduce((acc, it) => acc + Math.max(1, it.meta.quantity || 1), 0),
    [items],
  );

  const specModalItem = useMemo(
    () => (specModalState.itemId ? items.find((it) => it.id === specModalState.itemId) ?? null : null),
    [items, specModalState.itemId],
  );

  // Nhận diện các dòng nhánh (VD: 5.1, 5.2, 7.1) và liên kết LSX với dòng cha ngay phía trên
  const branchRowInfo = useMemo(() => {
    return items.map((item, idx) => {
      const isBranch = isBranchItemNo(item.meta.itemNo);
      if (!isBranch) {
        return { isBranch: false, linkedToParentLsx: false, parentItemNo: '', parentLsx: '' };
      }
      const myRoot = extractBranchRoot(item.meta.itemNo);
      const myLsx = (item.meta.lsx ?? '').trim();
      let parent: BatchFlangeItem | null = null;
      for (let j = idx - 1; j >= 0; j--) {
        const cand = items[j];
        const candRoot = extractBranchRoot(cand.meta.itemNo);
        if (candRoot !== myRoot) break;
        if (!isBranchItemNo(cand.meta.itemNo)) {
          parent = cand;
          break;
        }
      }
      if (!parent) {
        return { isBranch: true, linkedToParentLsx: false, parentItemNo: '', parentLsx: '' };
      }
      const parentLsx = (parent.meta.lsx ?? '').trim();
      return {
        isBranch: true,
        linkedToParentLsx: myLsx === parentLsx,
        parentItemNo: parent.meta.itemNo.trim() || myRoot,
        parentLsx,
      };
    });
  }, [items]);

  const handleLsxChange = (rowIndex: number, nextLsx: string) => {
    const target = items[rowIndex];
    if (!target) return;
    const prevLsxTrimmed = (target.meta.lsx ?? '').trim();
    onUpdateItem(target.id, (prev) => ({
      ...prev,
      meta: { ...prev.meta, lsx: nextLsx },
    }));

    // Nếu là dòng cha, tự đồng bộ LSX cho các dòng nhánh liên tiếp bên dưới đang dùng chung LSX với cha
    if (!isBranchItemNo(target.meta.itemNo)) {
      const parentRoot = extractBranchRoot(target.meta.itemNo);
      if (parentRoot) {
        for (let j = rowIndex + 1; j < items.length; j++) {
          const child = items[j];
          if (!isBranchItemNo(child.meta.itemNo)) break;
          if (extractBranchRoot(child.meta.itemNo) !== parentRoot) break;
          if ((child.meta.lsx ?? '').trim() === prevLsxTrimmed) {
            onUpdateItem(child.id, (prev) => ({
              ...prev,
              meta: { ...prev.meta, lsx: nextLsx },
            }));
          }
        }
      }
    }
  };

  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const toggleAll = () => {
    setSelectedIds(allSelected ? [] : items.map((it) => it.id));
  };
  const toggleRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const startIndex = excelMode === 'replace' ? 1 : items.length + 1;
      const res = await parseExcelWorkbookFile(file, lsx, startIndex);
      onImportExcel(res.items, excelMode, res.errors);
    } catch (err) {
      onImportExcel([], excelMode, [
        err instanceof Error ? err.message : 'Không thể đọc file Excel.',
      ]);
    } finally {
      setImporting(false);
    }
  };

  const handleProductSwitch = (item: BatchFlangeItem, nextPreset: ProductAddPresetId) => {
    const fresh = createParamsFromProductPreset(nextPreset, globalSettings);
    onUpdateItem(item.id, (prev) => {
      const nextMeta = { ...prev.meta };
      if (!isVMaterialFlangeType(fresh.flangeType, fresh.params)) {
        delete nextMeta.vMaterial;
      }
      return {
        ...prev,
        flangeType: fresh.flangeType,
        meta: nextMeta,
        params: {
          ...fresh.params,
          thickness: prev.params.thickness ?? fresh.params.thickness,
        },
      };
    });
  };

  const handleClickAddBranch = (sourceId: string) => {
    const createdId = onAddBranch(sourceId);
    if (createdId) {
      setPendingFocusRowId(createdId);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0B0E14] text-slate-100">
      {/* Toolbar Vẽ Hàng Loạt — 1 hàng duy nhất, tiết chế màu sắc */}
      <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-800 bg-[#111720] px-3 py-1.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex items-center gap-1.5 pr-1">
            <Layers className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h2 className="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-white">
              Vẽ Hàng Loạt
            </h2>
            <span className="whitespace-nowrap rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-sky-300 tabular-nums">
              {items.length} mục · {totalUnits} bộ
            </span>
          </div>

          <div className="h-5 w-px bg-slate-800" />

          {/* Nút + Thêm dòng dạng menu 3 nhóm */}
          <div ref={addMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAddDropdownOpen((v) => !v)}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-sky-600 px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-sky-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Thêm dòng</span>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {addDropdownOpen && (
              <div className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-slate-700 bg-[#111720] p-2 shadow-2xl">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                  Hệ Bích
                </div>
                <div className="mb-2 grid grid-cols-2 gap-1">
                  {FLANGE_GROUP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onAddPreset(p.id);
                        setAddDropdownOpen(false);
                      }}
                      className="rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:border-sky-500 hover:bg-sky-950/60"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="border-t border-slate-800 px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                  Thanh V và Thanh U rời
                </div>
                <div className="mb-2 grid grid-cols-2 gap-1">
                  {BAR_GROUP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onAddPreset(p.id);
                        setAddDropdownOpen(false);
                      }}
                      className="rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:border-amber-500 hover:bg-amber-950/50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="border-t border-slate-800 px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Tai Treo
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {ACCESSORY_GROUP_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onAddPreset(p.id);
                        setAddDropdownOpen(false);
                      }}
                      className="rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] font-medium text-slate-100 hover:border-emerald-500 hover:bg-emerald-950/50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {onOpenTemplates && (
            <button
              type="button"
              onClick={onOpenTemplates}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11.5px] font-medium text-slate-100 transition-colors hover:border-amber-500/60 hover:text-amber-200"
              title="Mở Mẫu hay dùng để thêm nhanh nhiều mục cùng quy cách"
            >
              <Bookmark className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span>Từ mẫu</span>
            </button>
          )}

          {/* Nút Sửa hàng loạt — nổi bật rõ khi đang tích chọn >= 1 mục */}
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setBulkModalOpen(true)}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              selectedIds.length > 0
                ? 'border-sky-400 bg-sky-600/25 text-sky-100 ring-1 ring-sky-400/40 hover:bg-sky-600/40'
                : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:border-slate-500 hover:text-white'
            }`}
            title="Sửa đồng loạt các trường được tích chọn cho các mục đang tích hoặc tất cả các mục"
          >
            <SlidersHorizontal
              className={`h-3.5 w-3.5 ${selectedIds.length > 0 ? 'text-sky-300' : 'text-slate-400'}`}
              aria-hidden="true"
            />
            <span>
              Sửa hàng loạt{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
            </span>
          </button>

          {/* Nhập file Excel thật (.xlsx, .xls, .csv) */}
          <div className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-slate-700 bg-slate-800/90">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              onChange={handleExcelFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => excelInputRef.current?.click()}
              className="inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1 text-[11.5px] font-medium text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-50"
              title="Nhập trực tiếp từ file Excel (.xlsx, .xls, .csv)"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>{importing ? 'Đang nhập...' : 'Nhập Excel'}</span>
            </button>
            <select
              value={excelMode}
              onChange={(e) => setExcelMode(e.target.value as 'append' | 'replace')}
              aria-label="Chế độ nhập Excel"
              className="border-l border-slate-700 bg-[#0D1117] px-1.5 py-1 text-[10.5px] font-medium text-emerald-300 focus:outline-none"
            >
              <option value="append">+ Nối tiếp</option>
              <option value="replace">Thay bảng</option>
            </select>
          </div>
        </div>

        {/* Cụm xóa & xuất DXF / PDF */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() =>
              setConfirmDelete({ mode: 'selected', count: selectedIds.length })
            }
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
              selectedIds.length > 0
                ? 'border-red-500/65 bg-red-950/60 text-red-200 hover:bg-red-900/70'
                : 'border-slate-700 bg-slate-800/80 text-slate-400'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Xóa chọn ({selectedIds.length})</span>
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setConfirmDelete({ mode: 'all', count: items.length })}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11.5px] font-medium text-slate-300 transition-colors hover:border-red-500/50 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <span>Xóa hết</span>
          </button>

          <div className="h-5 w-px bg-slate-800" />

          <button
            type="button"
            disabled={items.length === 0}
            onClick={onOpenDxfBatch}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-yellow-500/55 bg-yellow-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-yellow-200 transition-colors hover:bg-yellow-500/25 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5 text-yellow-300" aria-hidden="true" />
            <span>DXF ({items.length})</span>
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onOpenPdfBatch}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-sky-500/60 bg-sky-600/20 px-2.5 py-1 text-[11.5px] font-semibold text-sky-200 transition-colors hover:bg-sky-600/35 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
            <span>PDF ({items.length})</span>
          </button>
        </div>
      </div>

      {/* Thanh trạng thái gọn khi đang tích chọn >= 1 dòng (không lặp nút Sửa hàng loạt) */}
      {selectedIds.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-sky-500/30 bg-[#102033] px-3 py-1 text-[11.5px]">
          <span className="font-medium text-sky-200">
            Đang chọn <strong className="text-white tabular-nums">{selectedIds.length}</strong> trong{' '}
            <span className="tabular-nums">{items.length}</span> mục · Bấm{' '}
            <strong className="text-sky-300">Sửa hàng loạt</strong> hoặc{' '}
            <strong className="text-red-200">Xóa chọn</strong> ở thanh trên.
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
          >
            Bỏ chọn tất cả
          </button>
        </div>
      )}

      {/* Bảng danh sách gọn tối ưu — vừa khít 1440px, nền đặc cho cột sticky */}
      <div ref={tableHostRef} className="flex-1 overflow-auto">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <div className="max-w-md rounded-2xl border border-slate-800 bg-[#111720] p-6 shadow-xl">
              <Layers className="mx-auto mb-3 h-9 w-9 text-sky-400" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-white">
                Danh sách Vẽ Hàng Loạt đang trống (0 mục)
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Chọn thông số vẽ ở cột trái rồi bấm <span className="font-semibold text-sky-300">Lưu vẽ hàng loạt</span>, hoặc bấm <span className="font-semibold text-emerald-300">+ Thêm dòng</span>, <span className="font-semibold text-amber-300">Từ mẫu</span> hay <span className="font-semibold text-emerald-300">Nhập Excel</span> ở thanh công cụ phía trên.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onAddPreset('v4')}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Thêm nhanh V4
                </button>
                {onOpenTemplates && (
                  <button
                    type="button"
                    onClick={onOpenTemplates}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-slate-700"
                  >
                    <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                    Từ mẫu
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-slate-700"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                  Nhập Excel (.xlsx, .csv)
                </button>
              </div>
            </div>
          </div>
        ) : (
          <table className="w-full table-auto border-collapse text-left text-[11px]">
            <thead className="sticky top-0 z-20 border-b border-slate-800 bg-[#111720] text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
              <tr>
                <th className="sticky left-0 z-30 whitespace-nowrap border-r border-slate-800 bg-[#111720] px-2 py-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      className="accent-sky-500"
                      aria-label="Chọn tất cả"
                    />
                    <span>#</span>
                  </label>
                </th>
                <th className="whitespace-nowrap px-1.5 py-2">LSX</th>
                <th className="whitespace-nowrap px-1.5 py-2">Số mục</th>
                <th className="whitespace-nowrap px-1.5 py-2">Sản phẩm</th>
                <th className="whitespace-nowrap px-1.5 py-2">Chiều quay</th>
                <th className="whitespace-nowrap px-1.5 py-2">Hệ bích</th>
                <th className="whitespace-nowrap px-1.5 py-2">Dày</th>
                <th className="whitespace-nowrap px-1.5 py-2">Vật Liệu V</th>
                <th className="whitespace-nowrap px-1.5 py-2">Kích thước</th>
                <th className="whitespace-nowrap px-1.5 py-2">SL</th>
                <th className="whitespace-nowrap px-1.5 py-2">Cạnh và dáng</th>
                <th className="whitespace-nowrap px-1.5 py-2">Lỗ đột</th>
                <th className="whitespace-nowrap px-1.5 py-2">Gia công</th>
                <th className="w-[106px] max-w-[114px] whitespace-nowrap px-1.5 py-2">Ghi chú</th>
                <th className="sticky right-0 z-30 whitespace-nowrap border-l border-slate-800 bg-[#111720] px-2 py-2 text-center">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {items.map((item, idx) => {
                const checked = selectedIds.includes(item.id);
                const isEditingRow = editingItemId === item.id;
                const branchInfo = branchRowInfo[idx] ?? {
                  isBranch: false,
                  linkedToParentLsx: false,
                  parentItemNo: '',
                  parentLsx: '',
                };
                const isRect = isRectFlangeId(item.flangeType);
                const presetId = getProductPresetFromItem(item);

                const rp = isRect ? (item.params as BichVParams) : null;
                const barP =
                  item.flangeType === 'thanh-v-u' ? (item.params as ThanhVUParams) : null;
                const cp = item.flangeType === 'vanh-v-tron' ? (item.params as VanhVTronParams) : null;
                const tv = item.flangeType === 'tai-treo-v' ? (item.params as TaiTreoVParams) : null;
                const tu = item.flangeType === 'tai-treo-u' ? (item.params as TaiTreoUParams) : null;
                const ttc =
                  item.flangeType === 'tai-treo-tuy-chon'
                    ? (item.params as TaiTreoTuyChonParams)
                    : null;

                const shapeSummary = summarizeShapeCell(item);
                const holeSummary = summarizeHoleCell(item);
                const fabSummary = summarizeFabCell(item);
                const noteText = (item.meta.note ?? '').trim();

                // Màu nền hex ĐẶC 100% (không bán trong suốt) để cột sticky trái & phải không bao giờ bị xuyên chữ
                const solidRowBg = isEditingRow
                  ? 'bg-[#112438]'
                  : checked
                    ? 'bg-[#162231]'
                    : branchInfo.isBranch
                      ? 'bg-[#0E1C1A]'
                      : 'bg-[#0D1117]';
                const rowHoverCls = isEditingRow
                  ? ''
                  : checked
                    ? ''
                    : branchInfo.isBranch
                      ? 'hover:bg-[#132623]'
                      : 'hover:bg-[#141B25]';

                return (
                  <tr
                    key={item.id}
                    data-branch-row={branchInfo.isBranch ? 'true' : undefined}
                    className={`group transition-colors ${solidRowBg} ${rowHoverCls}`}
                  >
                    {/* 1. # */}
                    <td
                      className={`sticky left-0 z-10 whitespace-nowrap border-r border-slate-800 px-2 py-1.5 ${solidRowBg} ${
                        !isEditingRow && !checked
                          ? branchInfo.isBranch
                            ? 'group-hover:bg-[#132623]'
                            : 'group-hover:bg-[#141B25]'
                          : ''
                      } ${branchInfo.isBranch ? 'border-l-2 border-l-emerald-400' : ''}`}
                    >
                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono font-medium text-slate-200">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRow(item.id)}
                          className="accent-sky-500"
                        />
                        <span className={branchInfo.isBranch ? 'text-emerald-300' : undefined}>
                          {idx + 1}
                        </span>
                      </label>
                    </td>

                    {/* 2. LSX — dòng nhánh cùng LSX cha hiển thị mũi tên dẫn xuống ↳ */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      {branchInfo.linkedToParentLsx ? (
                        <div
                          className="flex items-center justify-center gap-1 px-1 py-0.5 text-emerald-300/90"
                          title={
                            branchInfo.parentLsx
                              ? `Nhánh theo mục ${branchInfo.parentItemNo} · Cùng LSX "${branchInfo.parentLsx}" (sửa LSX dòng cha sẽ tự cập nhật)`
                              : `Nhánh theo mục ${branchInfo.parentItemNo} · Cùng LSX với dòng cha`
                          }
                        >
                          <span className="font-mono text-sm leading-none">↳</span>
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={item.meta.lsx ?? ''}
                          onChange={(e) => handleLsxChange(idx, e.target.value)}
                          placeholder="LSX"
                          className={`${CELL_INPUT} !w-[64px]`}
                        />
                      )}
                    </td>

                    {/* 3. Số mục + nút icon thêm nhánh gọn */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={item.meta.itemNo}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              meta: { ...prev.meta, itemNo: e.target.value },
                            }))
                          }
                          placeholder={String(idx + 1)}
                          className={`${CELL_INPUT} !w-[46px] ${
                            branchInfo.isBranch
                              ? '!border-emerald-500/50 !text-emerald-200 font-semibold'
                              : ''
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => handleClickAddBranch(item.id)}
                          aria-label={`Thêm nhánh kế tiếp cho mục ${item.meta.itemNo || idx + 1}`}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-emerald-500/45 bg-emerald-950/50 text-emerald-300 transition-colors hover:border-emerald-400 hover:bg-emerald-900/70"
                          title="Tạo nhánh kế tiếp (5 → 5.1 → 5.2...) ngay bên dưới, giữ nguyên quy cách và số lượng"
                        >
                          <GitBranchPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>

                    {/* 4. Sản phẩm (12 lựa chọn — bỏ dòng lặp mờ bên dưới) */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <select
                        value={presetId}
                        onChange={(e) =>
                          handleProductSwitch(item, e.target.value as ProductAddPresetId)
                        }
                        aria-label="Sản phẩm"
                        className={`${CELL_SELECT} !w-auto min-w-[96px]`}
                      >
                        {ALL_PRODUCT_PRESETS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* 5. Chiều quay */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      {rp ? (
                        <select
                          value={rp.orientation}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as BichVParams),
                                orientation: e.target.value as FlangeOrientation,
                              },
                            }))
                          }
                          aria-label="Chiều quay"
                          className={`${CELL_SELECT} !w-auto`}
                        >
                          <option value="outward">Quay Ngoài</option>
                          <option value="inward">Quay Trong</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 6. Hệ bích */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      {rp &&
                      (item.flangeType === 'bich-v-vuong' ||
                        item.flangeType === 'bich-v-tuy-chon') ? (
                        <select
                          value={rp.ductType}
                          onChange={(e) =>
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              params: {
                                ...(prev.params as BichVParams),
                                ductType: e.target.value as DuctType,
                              },
                            }))
                          }
                          aria-label="Hệ bích"
                          className={`${CELL_SELECT} !w-auto`}
                        >
                          <option value="normal">Thường</option>
                          <option value="EI-30">EI-30</option>
                          <option value="EI-45">EI-45</option>
                          <option value="EI-60">EI-60</option>
                          <option value="EI-120">EI-120</option>
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 7. Độ Dày */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <NumericDraftInput
                        value={item.params.thickness}
                        min={0.5}
                        max={20}
                        ariaLabel={`Độ dày mục ${item.meta.itemNo || idx + 1}`}
                        onCommit={(v) =>
                          v !== null &&
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            params: { ...prev.params, thickness: v },
                          }))
                        }
                        className={`${CELL_INPUT} !w-[44px] text-right`}
                      />
                    </td>

                    {/* 8. Vật Liệu V */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      {isVMaterialFlangeType(item.flangeType, item.params) ? (
                        <select
                          value={item.meta.vMaterial ?? 'default'}
                          onChange={(e) => {
                            const v = e.target.value as VMaterial;
                            onUpdateItem(item.id, (prev) => ({
                              ...prev,
                              meta: {
                                ...prev.meta,
                                vMaterial: v === 'default' ? undefined : v,
                              },
                            }));
                          }}
                          aria-label="Vật Liệu V"
                          className={`${CELL_SELECT} !w-auto`}
                        >
                          {V_MATERIAL_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="block text-center text-slate-600">—</span>
                      )}
                    </td>

                    {/* 9. Kích thước (gắn data-branch-focus-id để + Nhánh tự focus ô đầu) */}
                    <td className="whitespace-nowrap px-1.5 py-1.5" data-branch-focus-id={item.id}>
                      {rp && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={rp.L}
                            min={80}
                            max={12000}
                            ariaLabel={`Dài L mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), L: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[52px]`}
                          />
                          <span className="text-slate-500">×</span>
                          <NumericDraftInput
                            value={rp.W}
                            min={80}
                            max={12000}
                            ariaLabel={`Rộng W mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as BichVParams), W: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[48px]`}
                          />
                        </div>
                      )}
                      {barP && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={barP.L}
                            min={40}
                            max={12000}
                            ariaLabel={`Dài phôi L mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as ThanhVUParams), L: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[72px]`}
                          />
                          <span className="text-[10px] text-slate-400">mm</span>
                        </div>
                      )}
                      {cp && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={cp.dIn}
                            min={50}
                            max={5000}
                            ariaLabel={`ĐK trong mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as VanhVTronParams), dIn: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[52px]`}
                          />
                          <span className="text-slate-500">·</span>
                          <NumericDraftInput
                            value={cp.rimWidth}
                            min={15}
                            max={200}
                            ariaLabel={`Bản vành mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as VanhVTronParams), rimWidth: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[46px]`}
                          />
                        </div>
                      )}
                      {(tv || tu || ttc) && (
                        <div className="flex items-center gap-1">
                          <NumericDraftInput
                            value={(tv ?? tu ?? ttc)!.L1}
                            min={10}
                            max={500}
                            ariaLabel={`L1 mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as TaiTreoVParams), L1: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[48px]`}
                          />
                          <NumericDraftInput
                            value={(tv ?? tu ?? ttc)!.W}
                            min={12}
                            max={300}
                            ariaLabel={`W mục ${item.meta.itemNo || idx + 1}`}
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateItem(item.id, (prev) => ({
                                ...prev,
                                params: { ...(prev.params as TaiTreoVParams), W: v },
                              }))
                            }
                            className={`${CELL_INPUT} !w-[48px]`}
                          />
                        </div>
                      )}
                    </td>

                    {/* 10. SL */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <NumericDraftInput
                        value={item.meta.quantity}
                        min={1}
                        max={9999}
                        integer
                        ariaLabel={`Số lượng mục ${item.meta.itemNo || idx + 1}`}
                        onCommit={(v) =>
                          v !== null &&
                          onUpdateItem(item.id, (prev) => ({
                            ...prev,
                            meta: { ...prev.meta, quantity: Math.max(1, Math.round(v)) },
                          }))
                        }
                        className={`${CELL_INPUT} !w-[42px] text-right`}
                      />
                    </td>

                    {/* 11. Cạnh và dáng — Nút tóm tắt mở Hộp chỉnh trực quan */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSpecModalState({ open: true, itemId: item.id, section: 'shape' })
                        }
                        title="Bấm để mở hộp chỉnh Cạnh và dáng đầy đủ"
                        className="group/btn flex w-full flex-col items-start rounded border border-slate-700/90 bg-slate-900/90 px-2 py-1 text-left transition-colors hover:border-sky-500/80 hover:bg-sky-950/40"
                      >
                        <span className="text-[11px] font-semibold text-slate-100 group-hover/btn:text-sky-200">
                          {shapeSummary.primary}
                        </span>
                        {shapeSummary.secondary && (
                          <span className="text-[9.5px] text-slate-400">
                            {shapeSummary.secondary}
                          </span>
                        )}
                      </button>
                    </td>

                    {/* 12. Lỗ đột — Nút tóm tắt mở Hộp chỉnh trực quan */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSpecModalState({ open: true, itemId: item.id, section: 'holes' })
                        }
                        title="Bấm để mở hộp chỉnh Đột lỗ, Chia lỗ, Lỗ tùy chọn, Tim lỗ và Sửa từng cạnh"
                        className={`group/btn flex w-full flex-col items-start rounded border px-2 py-1 text-left transition-colors ${
                          holeSummary.disabled
                            ? 'border-amber-500/40 bg-amber-950/25 hover:border-amber-400'
                            : holeSummary.highlight
                              ? 'border-sky-500/60 bg-sky-950/35 hover:border-sky-400'
                              : 'border-slate-700/90 bg-slate-900/90 hover:border-sky-500/80 hover:bg-sky-950/40'
                        }`}
                      >
                        <span
                          className={`text-[11px] font-semibold ${
                            holeSummary.disabled
                              ? 'text-amber-300'
                              : 'text-slate-100 group-hover/btn:text-sky-200'
                          }`}
                        >
                          {holeSummary.primary}
                        </span>
                        {holeSummary.secondary && (
                          <span className="text-[9.5px] text-slate-400">
                            {holeSummary.secondary}
                          </span>
                        )}
                      </button>
                    </td>

                    {/* 13. Gia công — Nút tóm tắt mở Hộp chỉnh trực quan */}
                    <td className="whitespace-nowrap px-1.5 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSpecModalState({ open: true, itemId: item.id, section: 'fabrication' })
                        }
                        title="Bấm để mở hộp chỉnh Gia Công, Cạnh phủ, Chia đoạn và Khấu Chấn"
                        className="group/btn flex w-full flex-col items-start rounded border border-slate-700/90 bg-slate-900/90 px-2 py-1 text-left transition-colors hover:border-emerald-500/80 hover:bg-emerald-950/35"
                      >
                        <span className="text-[11px] font-semibold text-emerald-200 group-hover/btn:text-emerald-100">
                          {fabSummary.primary}
                        </span>
                        {fabSummary.secondary && (
                          <span className="text-[9.5px] text-slate-400">
                            {fabSummary.secondary}
                          </span>
                        )}
                      </button>
                    </td>

                    {/* 14. Ghi chú — thu gọn ~106px, hover xem đủ, click mở hộp xem/sửa đầy đủ */}
                    <td className="w-[106px] max-w-[114px] px-1.5 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setNoteDialogState({
                            itemId: item.id,
                            itemLabel: item.meta.itemNo.trim()
                              ? `Mục ${item.meta.itemNo.trim()}`
                              : `Dòng #${idx + 1}`,
                            draft: item.meta.note ?? '',
                          })
                        }
                        title={noteText || 'Bấm để thêm hoặc xem đầy đủ ghi chú'}
                        className="flex w-full max-w-[110px] items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-1.5 py-1 text-left text-[11px] transition-colors hover:border-sky-500/70"
                      >
                        <MessageSquareText
                          className={`h-3 w-3 shrink-0 ${
                            noteText ? 'text-amber-300' : 'text-slate-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`min-w-0 flex-1 truncate ${
                            noteText ? 'text-slate-200' : 'italic text-slate-500'
                          }`}
                        >
                          {noteText || 'Ghi chú...'}
                        </span>
                      </button>
                    </td>

                    {/* 15. Thao tác: nền hex ĐẶC 100% chống xuyên chữ */}
                    <td
                      className={`sticky right-0 z-10 whitespace-nowrap border-l border-slate-800 px-2 py-1.5 ${solidRowBg} ${
                        !isEditingRow && !checked
                          ? branchInfo.isBranch
                            ? 'group-hover:bg-[#132623]'
                            : 'group-hover:bg-[#141B25]'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => onEditItem(item.id)}
                          className={`rounded p-1 transition-colors ${
                            isEditingRow
                              ? 'bg-sky-600 text-white'
                              : 'text-sky-300 hover:bg-sky-500/20'
                          }`}
                          title="Mở mục này trên Bản Vẽ để sửa chi tiết"
                          aria-label="Mở trên Bản Vẽ"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {onSaveItemAsTemplate && (
                          <button
                            type="button"
                            onClick={() => onSaveItemAsTemplate(item)}
                            className="rounded p-1 text-amber-300 transition-colors hover:bg-amber-500/20"
                            title="Lưu quy cách dòng này làm Mẫu hay dùng"
                            aria-label="Lưu làm mẫu"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDuplicate(item.id)}
                          className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-700"
                          title="Nhân bản dòng mới xuống cuối danh sách"
                          aria-label="Nhân bản dòng"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemove(item.id)}
                          className="rounded p-1 text-red-400 transition-colors hover:bg-red-500/20"
                          title="Xóa dòng"
                          aria-label="Xóa dòng"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Hộp chỉnh thông số trực quan cho từng dòng (Hạng mục [3]) */}
      <BatchRowSpecModal
        open={specModalState.open && specModalItem !== null}
        item={specModalItem}
        initialSection={specModalState.section}
        globalSettings={globalSettings}
        onApply={(nextItem) => {
          onUpdateItem(nextItem.id, () => nextItem);
        }}
        onOpenEdgeHoleEditor={onOpenEdgeHoleEditor}
        onClose={() => setSpecModalState((prev) => ({ ...prev, open: false }))}
      />

      {/* Modal Sửa hàng loạt (Hạng mục [4]) */}
      <BatchBulkEditModal
        open={bulkModalOpen}
        items={items}
        selectedIds={selectedIds}
        defaultLsx={lsx}
        globalSettings={globalSettings}
        onApply={onBulkApplyPatch}
        onClose={() => setBulkModalOpen(false)}
      />

      {/* Hộp xem & sửa đầy đủ Ghi chú */}
      {noteDialogState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Xem và sửa ghi chú mục"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setNoteDialogState(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-[#151A22] p-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Ghi chú — {noteDialogState.itemLabel}
              </h3>
              <button
                type="button"
                onClick={() => setNoteDialogState(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={4}
              autoFocus
              value={noteDialogState.draft}
              onChange={(e) =>
                setNoteDialogState((prev) => (prev ? { ...prev, draft: e.target.value } : null))
              }
              placeholder="Nhập nội dung ghi chú cho mục này (đồng bộ 2 chiều với cột trái và PDF)..."
              className="mt-3 w-full rounded-md border border-slate-600 bg-slate-900 p-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteDialogState(null)}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = noteDialogState.itemId;
                  const nextNote = noteDialogState.draft;
                  onUpdateItem(targetId, (prev) => ({
                    ...prev,
                    meta: { ...prev.meta, note: nextNote },
                  }));
                  setNoteDialogState(null);
                }}
                className="rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Lưu ghi chú
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận Xóa mục đã chọn / Xóa hết */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa mục"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-700 bg-[#151A22] p-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">
              {confirmDelete.mode === 'all'
                ? 'Xác nhận xóa toàn bộ danh sách?'
                : `Xác nhận xóa ${confirmDelete.count} mục đã chọn?`}
            </h3>
            <p className="mt-1.5 text-xs text-slate-300">
              {confirmDelete.mode === 'all'
                ? `Thao tác này sẽ xóa toàn bộ ${confirmDelete.count} mục trong Vẽ Hàng Loạt và không thể hoàn tác.`
                : `Thao tác này sẽ xóa ${confirmDelete.count} mục đã đánh dấu khỏi Vẽ Hàng Loạt và không thể hoàn tác.`}
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmDelete.mode === 'all') {
                    onRemoveMany(items.map((it) => it.id));
                  } else {
                    onRemoveMany(selectedIds);
                  }
                  setSelectedIds([]);
                  setConfirmDelete(null);
                }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
              >
                {confirmDelete.mode === 'all' ? 'Xóa hết' : `Xóa (${confirmDelete.count})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Bảo đảm import DEFAULT_MARK_CONFIG không bị unused nếu cần tham chiếu sau
export { DEFAULT_MARK_CONFIG };
