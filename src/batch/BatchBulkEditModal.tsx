import React, { useEffect, useMemo, useState } from 'react';
import { Check, SlidersHorizontal, X } from 'lucide-react';
import type { BulkEditPatch } from '../core/batchOperations';
import { HoleSpecEditor } from '../core/components/HoleSpecEditor';
import { NumericDraftInput } from '../core/components/NumericDraftInput';
import { getEusStandardOvalSpec } from '../core/globalSettings';
import { DEFAULT_OVAL_HOLE, formatCleanNumber } from '../core/holeDistribution';
import { isAccessoryId, isRectFlangeId } from '../core/thicknessGeometry';
import type {
  BatchFlangeItem,
  ConnectionMode,
  DuctType,
  FlangeOrientation,
  GlobalSettings,
  HoleSpec,
  OuterBarMode,
  VMaterial,
} from '../core/types';
import { V_MATERIAL_OPTIONS } from '../core/vMaterial';

export interface BatchBulkEditModalProps {
  open: boolean;
  items: BatchFlangeItem[];
  selectedIds: string[];
  defaultLsx: string;
  globalSettings: GlobalSettings;
  onApply: (targetIds: string[], patch: BulkEditPatch) => void;
  onClose: () => void;
}

const INPUT_DARK =
  'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium text-white tabular-nums placeholder:text-slate-500 focus:border-sky-400 focus:outline-none';
const LBL_DARK = 'mb-1 block text-[10.5px] font-medium text-slate-400';

interface FieldToggleCardProps {
  enabled: boolean;
  onToggle: (next: boolean) => void;
  title: string;
  scopeBadge?: string;
  children: React.ReactNode;
}

const FieldToggleCard: React.FC<FieldToggleCardProps> = ({
  enabled,
  onToggle,
  title,
  scopeBadge,
  children,
}) => (
  <div
    className={`rounded-lg border transition-colors ${
      enabled
        ? 'border-sky-500/75 bg-sky-950/20'
        : 'border-slate-800 bg-[#0F1318] opacity-85 hover:border-slate-700'
    }`}
  >
    <label className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2">
      <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-3.5 w-3.5 accent-sky-500"
        />
        <span>{title}</span>
      </span>
      {scopeBadge && (
        <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
          {scopeBadge}
        </span>
      )}
    </label>
    {enabled && (
      <div className="border-t border-slate-800/80 px-3 py-2.5">{children}</div>
    )}
  </div>
);

/**
 * Modal Sửa hàng loạt trong Vẽ Hàng Loạt:
 * - Chọn phạm vi: Các mục đang tích | Tất cả các mục.
 * - Tick trường nào mới áp dụng trường đó bằng bộ chọn trực quan chuẩn "Vẽ là phải chọn".
 * - Giữ nguyên 100% Số mục, L×W, D_in, SL và mọi trường không tick; bỏ qua an toàn trường không tương thích họ.
 */
export const BatchBulkEditModal: React.FC<BatchBulkEditModalProps> = ({
  open,
  items,
  selectedIds,
  defaultLsx,
  globalSettings,
  onApply,
  onClose,
}) => {
  const eusOvalSpec = useMemo(
    () => getEusStandardOvalSpec(globalSettings),
    [globalSettings],
  );

  const [scope, setScope] = useState<'selected' | 'all'>('all');

  // Cờ bật/tắt từng trường (mặc định tắt 100%)
  const [enLsx, setEnLsx] = useState(false);
  const [enThickness, setEnThickness] = useState(false);
  const [enVMaterial, setEnVMaterial] = useState(false);
  const [enOrientation, setEnOrientation] = useState(false);
  const [enDuctType, setEnDuctType] = useState(false);
  const [enStdWing, setEnStdWing] = useState(false);
  const [enUSpec, setEnUSpec] = useState(false);
  const [enUWings, setEnUWings] = useState(false);
  const [enULipG, setEnULipG] = useState(false);
  const [enUCorners, setEnUCorners] = useState(false);
  const [enHolesEnabled, setEnHolesEnabled] = useState(false);
  const [enHoleSpec, setEnHoleSpec] = useState(false);
  const [enHoleDist, setEnHoleDist] = useState(false);
  const [enSpecialHoles, setEnSpecialHoles] = useState(false);
  const [enHoleEdgeOffset, setEnHoleEdgeOffset] = useState(false);
  const [enOuterBar, setEnOuterBar] = useState(false);
  const [enRivet, setEnRivet] = useState(false);
  const [enBendNotch, setEnBendNotch] = useState(false);
  const [enSplitL, setEnSplitL] = useState(false);
  const [enCircSegments, setEnCircSegments] = useState(false);
  const [enNote, setEnNote] = useState(false);

  // Giá trị chọn trực quan
  const [lsxVal, setLsxVal] = useState('');
  const [thicknessVal, setThicknessVal] = useState<number>(2);
  const [vMaterialVal, setVMaterialVal] = useState<VMaterial>('default');
  const [orientationVal, setOrientationVal] = useState<FlangeOrientation>('outward');
  const [ductTypeVal, setDuctTypeVal] = useState<DuctType>('normal');
  const [stdWingVal, setStdWingVal] = useState<'v3' | 'v4' | 'v5'>('v4');
  const [uWingA, setUWingA] = useState<number>(40);
  const [uWingB, setUWingB] = useState<number>(40);
  const [uLipG, setULipG] = useState<number>(10);
  const [uClosedCorners, setUClosedCorners] = useState<boolean>(false);

  const [holesEnabledVal, setHolesEnabledVal] = useState<boolean>(true);
  const [holeSpecVal, setHoleSpecVal] = useState<HoleSpec>({ ...DEFAULT_OVAL_HOLE });
  const [holeDistMode, setHoleDistMode] = useState<'standard' | 'custom' | 'center-out'>('standard');
  const [holeCustomStep, setHoleCustomStep] = useState<number | null>(null);
  const [holeEdgeMin, setHoleEdgeMin] = useState<number | null>(null);
  const [holeEdgeMax, setHoleEdgeMax] = useState<number | null>(null);

  const [spSkipCorner, setSpSkipCorner] = useState(false);
  const [spIndepCorner, setSpIndepCorner] = useState(false);
  const [spCornerHole, setSpCornerHole] = useState<HoleSpec>({ ...DEFAULT_OVAL_HOLE });
  const [spCenterOne, setSpCenterOne] = useState(false);
  const [spCornerOnly, setSpCornerOnly] = useState(false);

  const [holeEdgeOffsetMode, setHoleEdgeOffsetMode] = useState<'default' | 'custom'>('default');
  const [holeEdgeOffsetVal, setHoleEdgeOffsetVal] = useState<number>(15);

  const [outerBarVal, setOuterBarVal] = useState<OuterBarMode>('auto');
  const [rivetModeVal, setRivetModeVal] = useState<ConnectionMode>('weld');
  const [rivetDiaVal, setRivetDiaVal] = useState<number>(globalSettings.holes.rivetDiameter ?? 4);
  const [bendNotchVal, setBendNotchVal] = useState<boolean>(true);
  const [splitLVal, setSplitLVal] = useState<number>(1);
  const [circSegVal, setCircSegVal] = useState<1 | 2 | 3 | 4>(1);
  const [noteModeVal, setNoteModeVal] = useState<'replace' | 'append'>('append');
  const [noteTextVal, setNoteTextVal] = useState('');

  // Reset mọi cờ về tắt khi mở hộp thoại
  useEffect(() => {
    if (!open) return;
    setScope(selectedIds.length > 0 ? 'selected' : 'all');
    setEnLsx(false);
    setEnThickness(false);
    setEnVMaterial(false);
    setEnOrientation(false);
    setEnDuctType(false);
    setEnStdWing(false);
    setEnUSpec(false);
    setEnUWings(false);
    setEnULipG(false);
    setEnUCorners(false);
    setEnHolesEnabled(false);
    setEnHoleSpec(false);
    setEnHoleDist(false);
    setEnSpecialHoles(false);
    setEnHoleEdgeOffset(false);
    setEnOuterBar(false);
    setEnRivet(false);
    setEnBendNotch(false);
    setEnSplitL(false);
    setEnCircSegments(false);
    setEnNote(false);

    setLsxVal(defaultLsx);
    setHoleSpecVal({ ...eusOvalSpec });
    setSpCornerHole({ ...eusOvalSpec });
    setRivetDiaVal(globalSettings.holes.rivetDiameter ?? 4);
    setNoteTextVal('');
  }, [open, selectedIds.length, defaultLsx, eusOvalSpec, globalSettings.holes.rivetDiameter]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const targetItems = useMemo(() => {
    if (scope === 'selected') {
      const set = new Set(selectedIds);
      return items.filter((it) => set.has(it.id));
    }
    return items;
  }, [scope, selectedIds, items]);

  const familyStats = useMemo(() => {
    let vCount = 0;
    let uCount = 0;
    let barVCount = 0;
    let barUCount = 0;
    let circCount = 0;
    let ttCount = 0;
    let rectCount = 0;
    for (const it of targetItems) {
      if (isRectFlangeId(it.flangeType)) rectCount += 1;
      if (it.flangeType === 'bich-u-vuong') uCount += 1;
      else if (it.flangeType === 'thanh-v-u') {
        const bp = it.params as { barShape?: string };
        if (bp.barShape === 'u') barUCount += 1;
        else barVCount += 1;
      } else if (it.flangeType === 'vanh-v-tron') circCount += 1;
      else if (isAccessoryId(it.flangeType)) ttCount += 1;
      else vCount += 1;
    }
    const parts: string[] = [];
    if (vCount > 0) parts.push(`${vCount} Bích V`);
    if (uCount > 0) parts.push(`${uCount} Bích U`);
    if (barVCount > 0) parts.push(`${barVCount} Thanh V`);
    if (barUCount > 0) parts.push(`${barUCount} Thanh U`);
    if (circCount > 0) parts.push(`${circCount} Vành V tròn`);
    if (ttCount > 0) parts.push(`${ttCount} Tai Treo`);
    return {
      vCount,
      uCount,
      barVCount,
      barUCount,
      circCount,
      ttCount,
      rectCount,
      summary: parts.length > 0 ? parts.join(' · ') : 'Chưa có mục nào',
    };
  }, [targetItems]);

  const activeFieldCount = useMemo(() => {
    let cnt = 0;
    if (enLsx) cnt += 1;
    if (enThickness) cnt += 1;
    if (enVMaterial) cnt += 1;
    if (enOrientation) cnt += 1;
    if (enDuctType) cnt += 1;
    if (enStdWing) cnt += 1;
    if (enUSpec && (enUWings || enULipG || enUCorners)) cnt += 1;
    if (enHolesEnabled) cnt += 1;
    if (enHoleSpec) cnt += 1;
    if (enHoleDist) cnt += 1;
    if (enSpecialHoles) cnt += 1;
    if (enHoleEdgeOffset) cnt += 1;
    if (enOuterBar) cnt += 1;
    if (enRivet) cnt += 1;
    if (enBendNotch) cnt += 1;
    if (enSplitL) cnt += 1;
    if (enCircSegments) cnt += 1;
    if (enNote) cnt += 1;
    return cnt;
  }, [
    enLsx,
    enThickness,
    enVMaterial,
    enOrientation,
    enDuctType,
    enStdWing,
    enUSpec,
    enUWings,
    enULipG,
    enUCorners,
    enHolesEnabled,
    enHoleSpec,
    enHoleDist,
    enSpecialHoles,
    enHoleEdgeOffset,
    enOuterBar,
    enRivet,
    enBendNotch,
    enSplitL,
    enCircSegments,
    enNote,
  ]);

  if (!open) return null;

  const handleSubmit = () => {
    if (targetItems.length === 0 || activeFieldCount === 0) return;

    const patch: BulkEditPatch = {};
    if (enLsx) patch.lsx = lsxVal;
    if (enThickness) patch.thickness = thicknessVal;
    if (enVMaterial) patch.vMaterial = vMaterialVal;
    if (enOrientation) patch.orientation = orientationVal;
    if (enDuctType) patch.ductType = ductTypeVal;
    if (enStdWing) patch.standardWingPreset = stdWingVal;
    if (enUSpec && (enUWings || enULipG || enUCorners)) {
      patch.uSpec = {
        ...(enUWings ? { wingA: uWingA, wingB: uWingB } : {}),
        ...(enULipG ? { lipG: uLipG } : {}),
        ...(enUCorners ? { closedCorners: uClosedCorners } : {}),
      };
    }
    if (enHolesEnabled) patch.holesEnabled = holesEnabledVal;
    if (enHoleSpec) patch.holeSpec = { ...holeSpecVal };
    if (enHoleDist) {
      patch.rectHoleDistribution = {
        mode: holeDistMode,
        customStep: holeDistMode === 'standard' ? null : holeCustomStep,
        edgeMin: holeDistMode === 'standard' ? null : holeEdgeMin,
        edgeMax: holeDistMode === 'standard' ? null : holeEdgeMax,
      };
    }
    if (enSpecialHoles) {
      patch.rectSpecialHoles = {
        skipCornerHoles: spSkipCorner,
        independentCornerHoles: spIndepCorner,
        cornerHole: spIndepCorner ? { ...spCornerHole } : undefined,
        centerOne: spCenterOne,
        cornerHolesOnly: spCornerOnly,
      };
    }
    if (enHoleEdgeOffset) {
      patch.holeEdgeOffset = holeEdgeOffsetMode === 'default' ? null : holeEdgeOffsetVal;
    }
    if (enOuterBar) patch.outerBarMode = outerBarVal;
    if (enRivet) {
      patch.rivet = {
        mode: rivetModeVal,
        diameter: rivetModeVal === 'rivet' ? rivetDiaVal : undefined,
      };
    }
    if (enBendNotch) patch.bendNotchEnabled = bendNotchVal;
    if (enSplitL) patch.moduleSplitLCount = splitLVal;
    if (enCircSegments) patch.circularSegments = circSegVal;
    if (enNote) {
      patch.note = { mode: noteModeVal, text: noteTextVal };
    }

    onApply(
      targetItems.map((it) => it.id),
      patch,
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Sửa hàng loạt các mục trong Vẽ Hàng Loạt"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#141920] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#0F1318] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Sửa hàng loạt</h2>
              <p className="text-[11px] text-slate-400">
                Chỉ áp dụng những trường bạn tích chọn. Giữ nguyên 100% Số mục, L×W, ĐK trong, SL và tự bỏ qua an toàn mục khác họ.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
            aria-label="Đóng cửa sổ Sửa hàng loạt"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Phạm vi áp dụng */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#111720] px-5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-300">Phạm vi áp dụng:</span>
            <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => setScope('selected')}
                className={`rounded px-3 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  scope === 'selected'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Các mục đang tích ({selectedIds.length})
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`rounded px-3 py-1 text-[11px] font-semibold transition-colors ${
                  scope === 'all'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Tất cả các mục ({items.length})
              </button>
            </div>
          </div>
          <span className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-sky-300">
            Gồm: {familyStats.summary}
          </span>
        </div>

        {/* Danh sách các nhóm trường có checkbox */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* CỘT 1: CHUNG & QUY CÁCH BÍCH */}
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Thông tin chung &amp; Quy cách
              </div>

              <FieldToggleCard
                enabled={enLsx}
                onToggle={setEnLsx}
                title="Mã LSX"
                scopeBadge="Mọi họ"
              >
                <input
                  type="text"
                  value={lsxVal}
                  onChange={(e) => setLsxVal(e.target.value)}
                  placeholder="VD: 10016"
                  className={INPUT_DARK}
                />
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enThickness}
                onToggle={setEnThickness}
                title="Độ Dày (mm)"
                scopeBadge="Mọi họ"
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-5 gap-1">
                    {[1.5, 2, 3, 4, 5].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setThicknessVal(t)}
                        className={`rounded border py-1 text-[11px] font-medium tabular-nums ${
                          thicknessVal === t
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {t}mm
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">Nhập tay:</span>
                    <NumericDraftInput
                      value={thicknessVal}
                      min={0.5}
                      max={20}
                      onCommit={(v) => v !== null && setThicknessVal(v)}
                      className={`${INPUT_DARK} w-24 text-right`}
                    />
                    <span className="text-[11px] text-slate-400">mm</span>
                  </div>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enVMaterial}
                onToggle={setEnVMaterial}
                title="Vật Liệu V"
                scopeBadge="Nhóm Bích V & Vành tròn"
              >
                <div className="grid grid-cols-3 gap-1.5">
                  {V_MATERIAL_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVMaterialVal(opt.id)}
                      className={`rounded border py-1.5 text-[11px] font-medium ${
                        vMaterialVal === opt.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enOrientation}
                onToggle={setEnOrientation}
                title="Chiều quay"
                scopeBadge="Bích vuông"
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOrientationVal('outward')}
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      orientationVal === 'outward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Quay Ngoài
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrientationVal('inward')}
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      orientationVal === 'inward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Quay Trong
                  </button>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enDuctType}
                onToggle={setEnDuctType}
                title="Hệ bích"
                scopeBadge="Bích V chuẩn & V tùy chọn"
              >
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'normal', lbl: 'Thường' },
                      { id: 'EI-30', lbl: 'EI-30' },
                      { id: 'EI-45', lbl: 'EI-45' },
                      { id: 'EI-60', lbl: 'EI-60' },
                      { id: 'EI-120', lbl: 'EI-120' },
                    ] as Array<{ id: DuctType; lbl: string }>
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDuctTypeVal(d.id)}
                      className={`rounded border py-1.5 text-[11px] font-medium ${
                        ductTypeVal === d.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {d.lbl}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enStdWing}
                onToggle={setEnStdWing}
                title="Quy cách cánh V chuẩn"
                scopeBadge="Bích V3 / V4 / V5"
              >
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'v3', lbl: 'V3 (30×30)' },
                      { id: 'v4', lbl: 'V4 (40×40)' },
                      { id: 'v5', lbl: 'V5 (50×50)' },
                    ] as const
                  ).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setStdWingVal(v.id)}
                      className={`rounded border py-1.5 text-[11px] font-medium ${
                        stdWingVal === v.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {v.lbl}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enUSpec}
                onToggle={setEnUSpec}
                title="Quy cách Bích U (A×B · Gờ G · Góc)"
                scopeBadge="Chỉ Bích U"
              >
                <div className="space-y-2.5">
                  {/* Nút chọn nhanh U3 / U4 / U5 */}
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      { lbl: 'U3 (30×30×10)', a: 30, b: 30, g: 10 },
                      { lbl: 'U4 (40×40×10)', a: 40, b: 40, g: 10 },
                      { lbl: 'U5 (50×50×10)', a: 50, b: 50, g: 10 },
                    ].map((u) => (
                      <button
                        key={u.lbl}
                        type="button"
                        onClick={() => {
                          setEnUWings(true);
                          setEnULipG(true);
                          setUWingA(u.a);
                          setUWingB(u.b);
                          setULipG(u.g);
                        }}
                        className={`rounded border px-1 py-1 text-[10.5px] font-medium ${
                          enUWings && uWingA === u.a && uWingB === u.b && (!enULipG || uLipG === u.g)
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {u.lbl}
                      </button>
                    ))}
                  </div>

                  {/* Tick sửa cánh A × B */}
                  <div className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-200">
                      <input
                        type="checkbox"
                        checked={enUWings}
                        onChange={(e) => setEnUWings(e.target.checked)}
                        className="accent-sky-400"
                      />
                      <span>Đổi kích thước cánh A × B (mm)</span>
                    </label>
                    {enUWings && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className={LBL_DARK}>Cánh ôm A</label>
                          <NumericDraftInput
                            value={uWingA}
                            min={15}
                            max={200}
                            onCommit={(v) => v !== null && setUWingA(v)}
                            className={INPUT_DARK}
                          />
                        </div>
                        <div>
                          <label className={LBL_DARK}>Cánh lỗ B</label>
                          <NumericDraftInput
                            value={uWingB}
                            min={15}
                            max={200}
                            onCommit={(v) => v !== null && setUWingB(v)}
                            className={INPUT_DARK}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tick sửa Gờ bẻ G */}
                  <div className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-200">
                      <input
                        type="checkbox"
                        checked={enULipG}
                        onChange={(e) => setEnULipG(e.target.checked)}
                        className="accent-sky-400"
                      />
                      <span>Đổi Gờ bẻ G (mm)</span>
                    </label>
                    {enULipG && (
                      <NumericDraftInput
                        value={uLipG}
                        min={4}
                        max={50}
                        onCommit={(v) => v !== null && setULipG(v)}
                        className={`${INPUT_DARK} w-28`}
                      />
                    )}
                  </div>

                  {/* Tick sửa Hở / Kín 4 góc ngoài */}
                  <div className="space-y-1.5 rounded border border-slate-800 bg-slate-950/60 p-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-200">
                      <input
                        type="checkbox"
                        checked={enUCorners}
                        onChange={(e) => setEnUCorners(e.target.checked)}
                        className="accent-sky-400"
                      />
                      <span>Đổi kiểu 4 góc ngoài</span>
                    </label>
                    {enUCorners && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setUClosedCorners(false)}
                          className={`rounded border py-1 text-[11px] font-medium ${
                            !uClosedCorners
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          Hở 4 góc ngoài
                        </button>
                        <button
                          type="button"
                          onClick={() => setUClosedCorners(true)}
                          className={`rounded border py-1 text-[11px] font-medium ${
                            uClosedCorners
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          Kín 4 góc ngoài
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enNote}
                onToggle={setEnNote}
                title="Ghi chú"
                scopeBadge="Mọi họ"
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setNoteModeVal('append')}
                      className={`rounded border py-1 text-[11px] font-medium ${
                        noteModeVal === 'append'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Nối thêm vào cuối
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteModeVal('replace')}
                      className={`rounded border py-1 text-[11px] font-medium ${
                        noteModeVal === 'replace'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Thay thế toàn bộ
                    </button>
                  </div>
                  <input
                    type="text"
                    value={noteTextVal}
                    onChange={(e) => setNoteTextVal(e.target.value)}
                    placeholder={
                      noteModeVal === 'replace'
                        ? 'Để trống để xóa ghi chú...'
                        : 'Nhập nội dung ghi chú cần thêm...'
                    }
                    className={INPUT_DARK}
                  />
                </div>
              </FieldToggleCard>
            </div>

            {/* CỘT 2: ĐỘT LỖ & GIA CÔNG */}
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Đột Lỗ, Tim lỗ &amp; Gia Công
              </div>

              <FieldToggleCard
                enabled={enHolesEnabled}
                onToggle={setEnHolesEnabled}
                title="Bật / Tắt Đột Lỗ"
                scopeBadge="Mọi họ"
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setHolesEnabledVal(true)}
                    className={`rounded border py-1.5 text-[11px] font-semibold ${
                      holesEnabledVal
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200'
                    }`}
                  >
                    Đột Lỗ
                  </button>
                  <button
                    type="button"
                    onClick={() => setHolesEnabledVal(false)}
                    className={`rounded border py-1.5 text-[11px] font-semibold ${
                      !holesEnabledVal
                        ? 'border-amber-400 bg-amber-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200'
                    }`}
                  >
                    Không Đột
                  </button>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enHoleSpec}
                onToggle={setEnHoleSpec}
                title="Loại lỗ đột (Tiêu chuẩn EUS / Oval / Tròn)"
                scopeBadge="Mọi họ"
              >
                <HoleSpecEditor
                  theme="dark"
                  compact
                  title=""
                  value={holeSpecVal}
                  eusStandardOval={{
                    width: eusOvalSpec.ovalWidth,
                    length: eusOvalSpec.ovalLength,
                  }}
                  onChange={(spec) => setHoleSpecVal(spec)}
                />
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enHoleDist}
                onToggle={(next) => {
                  setEnHoleDist(next);
                  if (next && spCornerOnly) {
                    setSpCornerOnly(false);
                  }
                }}
                title="Kiểu chia lỗ"
                scopeBadge="Bích vuông"
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'standard', lbl: 'Tiêu chuẩn' },
                        { id: 'custom', lbl: 'Theo yêu cầu' },
                        { id: 'center-out', lbl: 'Từ tâm ra biên' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setHoleDistMode(m.id)}
                        className={`rounded border py-1.5 text-[10.5px] font-medium ${
                          holeDistMode === m.id
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200'
                        }`}
                      >
                        {m.lbl}
                      </button>
                    ))}
                  </div>
                  {(holeDistMode === 'custom' || holeDistMode === 'center-out') && (
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className={LBL_DARK}>
                          {holeDistMode === 'center-out' ? 'Bước P' : 'Bước lỗ'}
                        </label>
                        <NumericDraftInput
                          value={holeCustomStep}
                          allowEmpty
                          min={20}
                          max={600}
                          placeholder="Trống"
                          onCommit={(v) => setHoleCustomStep(v)}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Mép Min</label>
                        <NumericDraftInput
                          value={holeEdgeMin}
                          allowEmpty
                          min={0}
                          max={300}
                          placeholder="Trống"
                          onCommit={(v) => setHoleEdgeMin(v)}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Mép Max</label>
                        <NumericDraftInput
                          value={holeEdgeMax}
                          allowEmpty
                          min={0}
                          max={500}
                          placeholder="Trống"
                          onCommit={(v) => setHoleEdgeMax(v)}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enSpecialHoles}
                onToggle={(next) => {
                  setEnSpecialHoles(next);
                  if (next && spCornerOnly) {
                    setEnHoleDist(false);
                  }
                }}
                title="Lỗ tùy chọn (Góc / Giữa)"
                scopeBadge="Bích vuông"
              >
                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200">
                    <input
                      type="checkbox"
                      checked={spSkipCorner}
                      onChange={(e) => {
                        setSpSkipCorner(e.target.checked);
                        if (e.target.checked) setSpCornerOnly(false);
                      }}
                      className="accent-sky-400"
                    />
                    <span>Bỏ 4 lỗ góc</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200">
                    <input
                      type="checkbox"
                      checked={spIndepCorner}
                      onChange={(e) => {
                        setSpIndepCorner(e.target.checked);
                        if (e.target.checked) setSpCornerOnly(false);
                      }}
                      className="accent-sky-400"
                    />
                    <span>Lỗ góc khác lỗ còn lại</span>
                  </label>
                  {spIndepCorner && !spCornerOnly && (
                    <HoleSpecEditor
                      theme="dark"
                      compact
                      title="Cỡ 4 lỗ góc riêng"
                      value={spCornerHole}
                      eusStandardOval={{
                        width: eusOvalSpec.ovalWidth,
                        length: eusOvalSpec.ovalLength,
                      }}
                      disabled={spSkipCorner}
                      onChange={setSpCornerHole}
                    />
                  )}
                  <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200">
                    <input
                      type="checkbox"
                      checked={spCenterOne}
                      onChange={(e) => {
                        setSpCenterOne(e.target.checked);
                        if (e.target.checked) setSpCornerOnly(false);
                      }}
                      className="accent-sky-400"
                    />
                    <span>Lỗ chính giữa (1 lỗ tâm mỗi cạnh)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] text-slate-200">
                    <input
                      type="checkbox"
                      checked={spCornerOnly}
                      onChange={(e) => {
                        setSpCornerOnly(e.target.checked);
                        if (e.target.checked) {
                          setSpSkipCorner(false);
                          setSpIndepCorner(false);
                          setSpCenterOne(false);
                          setEnHoleDist(false);
                        }
                      }}
                      className="accent-sky-400"
                    />
                    <span>Chỉ có lỗ góc (4 lỗ góc cạnh phủ)</span>
                  </label>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enHoleEdgeOffset}
                onToggle={setEnHoleEdgeOffset}
                title="Vị trí tim lỗ"
                scopeBadge="Bích vuông"
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHoleEdgeOffsetMode('default')}
                      className={`rounded border py-1 text-[11px] font-medium ${
                        holeEdgeOffsetMode === 'default'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Mặc định theo loại bích
                    </button>
                    <button
                      type="button"
                      onClick={() => setHoleEdgeOffsetMode('custom')}
                      className={`rounded border py-1 text-[11px] font-medium ${
                        holeEdgeOffsetMode === 'custom'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Lỗ cách mép (mm)
                    </button>
                  </div>
                  {holeEdgeOffsetMode === 'custom' && (
                    <NumericDraftInput
                      value={holeEdgeOffsetVal}
                      min={5}
                      max={100}
                      onCommit={(v) => v !== null && setHoleEdgeOffsetVal(v)}
                      className={`${INPUT_DARK} w-28`}
                    />
                  )}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enRivet}
                onToggle={setEnRivet}
                title="Gia Công (Hàn / Tán đinh)"
                scopeBadge="Bích vuông"
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRivetModeVal('weld')}
                      className={`rounded border py-1.5 text-[11px] font-semibold ${
                        rivetModeVal === 'weld'
                          ? 'border-emerald-400 bg-emerald-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200'
                      }`}
                    >
                      Hàn
                    </button>
                    <button
                      type="button"
                      onClick={() => setRivetModeVal('rivet')}
                      className={`rounded border py-1.5 text-[11px] font-semibold ${
                        rivetModeVal === 'rivet'
                          ? 'border-emerald-400 bg-emerald-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200'
                      }`}
                    >
                      Tán đinh (Ø{formatCleanNumber(rivetDiaVal)})
                    </button>
                  </div>
                  {rivetModeVal === 'rivet' && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-400">Đường kính Ø:</span>
                      <NumericDraftInput
                        value={rivetDiaVal}
                        min={2}
                        max={16}
                        onCommit={(v) => v !== null && setRivetDiaVal(v)}
                        className={`${INPUT_DARK} w-20 text-right`}
                      />
                      <span className="text-[11px] text-slate-400">mm</span>
                    </div>
                  )}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enOuterBar}
                onToggle={setEnOuterBar}
                title="Cạnh phủ"
                scopeBadge="Bích vuông"
              >
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'auto', lbl: 'Tự động' },
                      { id: 'long', lbl: 'Cạnh dài phủ' },
                      { id: 'short', lbl: 'Cạnh ngắn phủ' },
                    ] as Array<{ id: OuterBarMode; lbl: string }>
                  ).map((ob) => (
                    <button
                      key={ob.id}
                      type="button"
                      onClick={() => setOuterBarVal(ob.id)}
                      className={`rounded border py-1.5 text-[10.5px] font-medium ${
                        outerBarVal === ob.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {ob.lbl}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enSplitL}
                onToggle={setEnSplitL}
                title="Chia mảnh chiều L (chia đều)"
                scopeBadge="Bích vuông"
              >
                <div className="grid grid-cols-4 gap-1">
                  {[
                    { c: 1, lbl: 'Không chia' },
                    { c: 2, lbl: '2 đoạn' },
                    { c: 3, lbl: '3 đoạn' },
                    { c: 4, lbl: '4 đoạn' },
                  ].map((m) => (
                    <button
                      key={m.c}
                      type="button"
                      onClick={() => setSplitLVal(m.c)}
                      className={`rounded border py-1.5 text-[10.5px] font-medium ${
                        splitLVal === m.c
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {m.lbl}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enBendNotch}
                onToggle={setEnBendNotch}
                title="Khấu Chấn (1×2 mm)"
                scopeBadge="Bích vuông"
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBendNotchVal(true)}
                    className={`rounded border py-1 text-[11px] font-medium ${
                      bendNotchVal
                        ? 'border-amber-400 bg-amber-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    Bật Khấu Chấn
                  </button>
                  <button
                    type="button"
                    onClick={() => setBendNotchVal(false)}
                    className={`rounded border py-1 text-[11px] font-medium ${
                      !bendNotchVal
                        ? 'border-slate-500 bg-slate-700 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    Tắt Khấu Chấn
                  </button>
                </div>
              </FieldToggleCard>

              <FieldToggleCard
                enabled={enCircSegments}
                onToggle={setEnCircSegments}
                title="Chia mảnh khớp nối Lego"
                scopeBadge="Chỉ Vành V tròn"
              >
                <div className="grid grid-cols-4 gap-1">
                  {([1, 2, 3, 4] as const).map((seg) => (
                    <button
                      key={seg}
                      type="button"
                      onClick={() => setCircSegVal(seg)}
                      className={`rounded border py-1.5 text-[10.5px] font-medium ${
                        circSegVal === seg
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {seg === 1 ? 'Nguyên vành' : `${seg} mảnh`}
                    </button>
                  ))}
                </div>
              </FieldToggleCard>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#0F1318] px-5 py-3 text-xs">
          <div className="text-slate-400">
            Đã tích <strong className="text-sky-300">{activeFieldCount}</strong> trường · Áp dụng cho{' '}
            <strong className="text-emerald-300">{targetItems.length}</strong> mục
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={targetItems.length === 0 || activeFieldCount === 0}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 font-semibold text-white shadow hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-4 w-4" />
              <span>Áp dụng cho {targetItems.length} mục</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
