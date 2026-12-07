import React, { useEffect, useMemo, useRef } from 'react';
import {
  ChevronDown,
  Circle,
  CircleOff,
  Scissors,
  Sliders,
  Wrench,
} from 'lucide-react';
import {
  getDynamicOvalPresets,
  getDynamicRoundPresets,
} from '../globalSettings';
import {
  DEFAULT_OVAL_HOLE,
  DEFAULT_ROUND_HOLE,
  formatCleanNumber,
} from '../holeDistribution';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  isRectFlangeId,
  STANDARD_V_PRESETS,
  THICKNESS_PRESETS,
} from '../thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ComputedFlangeResult,
  DuctType,
  FlangeItemMeta,
  GlobalSettings,
  HoleSpec,
  RibbonPopoverId,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../types';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumericDraftInput } from './NumericDraftInput';

interface TopParamRibbonProps {
  lsx: string;
  activeItem: BatchFlangeItem;
  computed: ComputedFlangeResult;
  globalSettings: GlobalSettings;
  openPopover: RibbonPopoverId;
  onChangePopover: (next: RibbonPopoverId) => void;
  onUpdateParams: (next: AnyFlangeParams) => void;
  onUpdateMeta: (patch: Partial<FlangeItemMeta>) => void;
}

const DUCT_TYPES: Array<{ id: DuctType; label: string }> = [
  { id: 'normal', label: 'Thường' },
  { id: 'EI-30', label: 'EI-30' },
  { id: 'EI-45', label: 'EI-45' },
  { id: 'EI-60', label: 'EI-60' },
  { id: 'EI-120', label: 'EI-120' },
];

export const TopParamRibbon: React.FC<TopParamRibbonProps> = ({
  lsx,
  activeItem,
  computed,
  globalSettings,
  openPopover,
  onChangePopover,
  onUpdateParams,
  onUpdateMeta,
}) => {
  const ribbonRef = useRef<HTMLDivElement | null>(null);
  const fType = activeItem.flangeType;
  const isRect = isRectFlangeId(fType);
  const isCircular = fType === 'vanh-v-tron';
  const isTaiV = fType === 'tai-treo-v';
  const isTaiU = fType === 'tai-treo-u';
  const isAccessory = isTaiV || isTaiU;
  const showOrientAndDuct = fType === 'bich-v-vuong' || fType === 'bich-v-tuy-chon';

  const dynamicOvalPresets = useMemo(
    () => getDynamicOvalPresets(globalSettings),
    [globalSettings],
  );
  const dynamicRoundPresets = useMemo(
    () => getDynamicRoundPresets(globalSettings),
    [globalSettings],
  );

  // Click ra ngoài hoặc nhấn ESC đóng popover
  useEffect(() => {
    if (!openPopover) return;
    const onDown = (e: PointerEvent) => {
      if (ribbonRef.current && !ribbonRef.current.contains(e.target as Node)) {
        onChangePopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onChangePopover(null);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openPopover, onChangePopover]);

  const togglePopover = (id: Exclude<RibbonPopoverId, null>) => {
    onChangePopover(openPopover === id ? null : id);
  };

  // Helper đọc cấu hình lỗ & tóm tắt sống cho Popover 1
  const holeState = useMemo(() => {
    if (isRect) {
      const p = activeItem.params as BichVParams;
      return { enabled: p.holes.enabled, spec: p.holes.bodyHole };
    }
    if (isCircular) {
      const p = activeItem.params as VanhVTronParams;
      return { enabled: p.holesEnabled !== false, spec: p.holeSpec };
    }
    const p = activeItem.params as TaiTreoVParams | TaiTreoUParams;
    return { enabled: p.holesEnabled !== false, spec: p.holeSpec };
  }, [activeItem, isRect, isCircular]);

  const holeButtonSummary = useMemo(() => {
    if (!holeState.enabled) return 'Không đột';
    const s = holeState.spec;
    if (s.shape === 'round') {
      return `Tròn Ø${formatCleanNumber(s.diameter)}`;
    }
    const matched = dynamicOvalPresets.find(
      (ov) =>
        Math.abs(ov.ovalWidth - s.ovalWidth) < 1e-4 &&
        Math.abs(ov.ovalLength - s.ovalLength) < 1e-4,
    );
    if (matched) {
      return `Oval ${matched.boltLabel} (${formatCleanNumber(s.ovalWidth)}×${formatCleanNumber(s.ovalLength)})`;
    }
    return `Oval ${formatCleanNumber(s.ovalWidth)}×${formatCleanNumber(s.ovalLength)}`;
  }, [holeState, dynamicOvalPresets]);

  // Tóm tắt sống Popover 2: Quy cách V & Độ dày t
  const specButtonSummary = useMemo(() => {
    const thk = formatCleanNumber(activeItem.params.thickness);
    if (fType === 'bich-v-vuong') {
      const p = activeItem.params as BichVParams;
      const vName =
        p.wingA === 30 && p.wingB === 30
          ? 'V3'
          : p.wingA === 50 && p.wingB === 50
            ? 'V5'
            : p.wingA === 40 && p.wingB === 40
              ? 'V4'
              : `V${p.wingA}×${p.wingB}`;
      return `${vName} · t${thk}`;
    }
    if (fType === 'bich-v8') {
      return `80×30 · t${thk}`;
    }
    if (fType === 'bich-u-vuong') {
      const p = activeItem.params as BichUParams;
      return `U${p.wingA}×${p.wingB}×${p.lipG} · t${thk}`;
    }
    if (fType === 'bich-v-tuy-chon') {
      const p = activeItem.params as BichVParams;
      return `V${p.wingA}×${p.wingB} · t${thk}`;
    }
    if (isCircular) {
      const p = activeItem.params as VanhVTronParams;
      const bcd = p.bcd ?? p.dIn + p.rimWidth;
      return `Ø${formatCleanNumber(bcd)} · ${p.segments} mảnh · t${thk}`;
    }
    return `t${thk} · R5/5×5`;
  }, [activeItem, fType, isCircular]);

  // Tóm tắt sống Popover 3: Gia công & Chia mảnh
  const fabButtonSummary = useMemo(() => {
    if (isCircular) {
      const p = activeItem.params as VanhVTronParams;
      const mk = p.mark?.enabled;
      return `MARK: ${mk === true ? 'Bật' : mk === false ? 'Tắt' : 'Tự động'}`;
    }
    if (isRect) {
      const p = activeItem.params as BichVParams;
      const conn = p.rivet.mode === 'weld' ? 'Hàn' : `Tán Ø${formatCleanNumber(p.rivet.diameter)}`;
      const splitCnt = p.moduleSplit?.count ?? 1;
      return `${conn} · ${splitCnt >= 2 ? `Chia ${splitCnt}` : 'Nguyên'}`;
    }
    return '';
  }, [activeItem, isCircular, isRect]);

  const applyHoleSpec = (nextSpec: HoleSpec, enableHoles = true) => {
    if (isRect) {
      const p = activeItem.params as BichVParams;
      onUpdateParams({
        ...p,
        holes: {
          ...p.holes,
          enabled: enableHoles,
          bodyHole: { ...p.holes.bodyHole, ...nextSpec },
          cornerHole: p.holes.independentCornerHoles
            ? p.holes.cornerHole
            : { ...p.holes.bodyHole, ...nextSpec },
        },
      });
    } else if (isCircular) {
      const p = activeItem.params as VanhVTronParams;
      onUpdateParams({
        ...p,
        holesEnabled: enableHoles,
        holeSpec: { ...p.holeSpec, ...nextSpec },
      });
    } else {
      const p = activeItem.params as TaiTreoVParams | TaiTreoUParams;
      onUpdateParams({
        ...p,
        holesEnabled: enableHoles,
        holeSpec: { ...p.holeSpec, ...nextSpec },
      });
    }
  };

  const applyModuleSplitCount = (nextCount: number) => {
    if (!isRect) return;
    const p = activeItem.params as BichVParams;
    const prevCount = p.moduleSplit?.count ?? 1;
    const turningOn = prevCount <= 1 && nextCount >= 2;
    onUpdateParams({
      ...p,
      swapOuterBars: turningOn ? true : p.swapOuterBars,
      moduleSplit: {
        count: nextCount,
        customLengths: [],
      },
    });
  };

  const rectParams = isRect ? (activeItem.params as BichVParams) : null;
  const circParams = isCircular ? (activeItem.params as VanhVTronParams) : null;
  const taiVParams = isTaiV ? (activeItem.params as TaiTreoVParams) : null;
  const taiUParams = isTaiU ? (activeItem.params as TaiTreoUParams) : null;

  return (
    <div
      ref={ribbonRef}
      className="relative z-30 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-slate-700/80 bg-[#171C23] px-3 py-1.5 text-[11px] text-slate-200"
    >
      {/* 1. CỤM ĐƠN HÀNG (LSX | Mục | SL) */}
      <div className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#1E242B] px-1.5 py-0.5">
        <span className="text-[10px] font-semibold text-slate-400">LSX</span>
        <input
          type="text"
          value={activeItem.meta.lsx ?? lsx}
          placeholder="—"
          onChange={(e) => onUpdateMeta({ lsx: e.target.value })}
          aria-label="Số LSX"
          className="w-14 rounded border border-slate-700 bg-slate-900/90 px-1.5 py-0.5 text-center font-mono text-[11px] font-bold text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
        />
        <span className="text-[10px] font-semibold text-slate-400">Mục</span>
        <input
          type="text"
          value={activeItem.meta.itemNo}
          placeholder="—"
          onChange={(e) => onUpdateMeta({ itemNo: e.target.value })}
          aria-label="Mục số"
          className="w-10 rounded border border-slate-700 bg-slate-900/90 px-1 py-0.5 text-center text-[11px] font-bold text-white placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
        />
        <span className="text-[10px] font-semibold text-slate-400">SL</span>
        <NumericDraftInput
          value={activeItem.meta.quantity}
          min={1}
          max={9999}
          integer
          ariaLabel="Số lượng"
          onCommit={(q) => q !== null && q >= 1 && onUpdateMeta({ quantity: q })}
          className="w-11 rounded border border-slate-700 bg-slate-900/90 px-1 py-0.5 text-center text-[11px] font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
        />
      </div>

      {/* 2. CỤM KÍCH THƯỚC CHÍNH (thích ứng theo loại) */}
      <div className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-[#1E242B] px-2 py-0.5">
        {rectParams && (
          <>
            <span className="text-[10px] font-bold text-sky-400">L</span>
            <NumericDraftInput
              value={rectParams.L}
              min={80}
              max={12000}
              ariaLabel="Chiều dài L"
              onCommit={(L) => L !== null && onUpdateParams({ ...rectParams, L })}
              className="w-14 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <span className="text-[10px] font-bold text-sky-400">W</span>
            <NumericDraftInput
              value={rectParams.W}
              min={80}
              max={8000}
              ariaLabel="Chiều rộng W"
              onCommit={(W) => W !== null && onUpdateParams({ ...rectParams, W })}
              className="w-14 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
          </>
        )}

        {circParams && (
          <>
            <span className="text-[10px] font-bold text-sky-400">Ø trong</span>
            <NumericDraftInput
              value={circParams.dIn}
              min={50}
              max={5000}
              ariaLabel="Đường kính trong"
              onCommit={(dIn) => dIn !== null && onUpdateParams({ ...circParams, dIn })}
              className="w-14 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-500">·</span>
            <span className="text-[10px] font-bold text-sky-400">Bản vành</span>
            <NumericDraftInput
              value={circParams.rimWidth}
              min={15}
              max={300}
              ariaLabel="Bản vành"
              onCommit={(rimWidth) =>
                rimWidth !== null && onUpdateParams({ ...circParams, rimWidth })
              }
              className="w-12 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
          </>
        )}

        {taiVParams && (
          <>
            <span className="text-[10px] font-bold text-amber-400">L1</span>
            <NumericDraftInput
              value={taiVParams.L1}
              min={10}
              max={500}
              ariaLabel="Phần lỗ L1"
              onCommit={(L1) => L1 !== null && onUpdateParams({ ...taiVParams, L1 })}
              className="w-12 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <span className="text-[10px] font-bold text-amber-400">L2</span>
            <NumericDraftInput
              value={taiVParams.L2}
              min={10}
              max={500}
              ariaLabel="Đuôi hàn L2"
              onCommit={(L2) => L2 !== null && onUpdateParams({ ...taiVParams, L2 })}
              className="w-12 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <span className="text-[10px] font-bold text-amber-400">W</span>
            <NumericDraftInput
              value={taiVParams.W}
              min={12}
              max={300}
              ariaLabel="Rộng tai W"
              onCommit={(W) => W !== null && onUpdateParams({ ...taiVParams, W })}
              className="w-12 rounded border border-slate-600 bg-slate-900 px-1.5 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
          </>
        )}

        {taiUParams && (
          <>
            <span className="text-[10px] font-bold text-amber-400">L1</span>
            <NumericDraftInput
              value={taiUParams.L1}
              min={10}
              max={500}
              ariaLabel="Phần lỗ L1"
              onCommit={(L1) => L1 !== null && onUpdateParams({ ...taiUParams, L1 })}
              className="w-11 rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
            <span className="text-[10px] font-bold text-amber-400">L2</span>
            <NumericDraftInput
              value={taiUParams.L2}
              min={2}
              max={500}
              ariaLabel="Cổ giữa L2"
              onCommit={(L2) => L2 !== null && onUpdateParams({ ...taiUParams, L2 })}
              className="w-11 rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
            <span className="text-[10px] font-bold text-amber-400">L3</span>
            <NumericDraftInput
              value={taiUParams.L3}
              min={10}
              max={500}
              ariaLabel="Đuôi hàn L3"
              onCommit={(L3) => L3 !== null && onUpdateParams({ ...taiUParams, L3 })}
              className="w-11 rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
            <span className="text-[10px] font-bold text-amber-400">W</span>
            <NumericDraftInput
              value={taiUParams.W}
              min={12}
              max={300}
              ariaLabel="Rộng tai W"
              onCommit={(W) => W !== null && onUpdateParams({ ...taiUParams, W })}
              className="w-11 rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-right text-xs font-extrabold tabular-nums text-white focus:border-amber-400 focus:outline-none"
            />
          </>
        )}
      </div>

      {/* 3. HƯỚNG QUAY & HỆ ỐNG (1 chạm — chỉ hiện ở V Chuẩn & V Tự Chọn) */}
      {showOrientAndDuct && rectParams && (
        <div className="flex items-center gap-1.5">
          {/* Ngoài bên trái | Trong bên phải */}
          <div className="inline-flex rounded-md border border-slate-700 bg-[#1E242B] p-0.5">
            <button
              type="button"
              onClick={() => onUpdateParams({ ...rectParams, orientation: 'outward' })}
              className={`rounded px-2 py-0.5 font-bold transition-colors ${
                rectParams.orientation === 'outward'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Ngoài
            </button>
            <button
              type="button"
              onClick={() => onUpdateParams({ ...rectParams, orientation: 'inward' })}
              className={`rounded px-2 py-0.5 font-bold transition-colors ${
                rectParams.orientation === 'inward'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Trong
            </button>
          </div>

          {/* Hệ ống Thường / EI-30 / EI-45 / EI-60 / EI-120 */}
          <div className="inline-flex rounded-md border border-slate-700 bg-[#1E242B] p-0.5">
            {DUCT_TYPES.map((dt) => {
              const active = rectParams.ductType === dt.id;
              const isV3OutwardEi120 =
                fType === 'bich-v-vuong' &&
                dt.id === 'EI-120' &&
                rectParams.orientation === 'outward' &&
                !(rectParams.wingA === 40 && rectParams.wingB === 40) &&
                !(rectParams.wingA === 50 && rectParams.wingB === 50);
              return (
                <button
                  key={dt.id}
                  type="button"
                  disabled={isV3OutwardEi120}
                  title={
                    isV3OutwardEi120
                      ? 'EI-120 Quay Ngoài chỉ hỗ trợ quy cách V4 (40×40) hoặc V5 (50×50)'
                      : dt.label
                  }
                  onClick={() => onUpdateParams({ ...rectParams, ductType: dt.id })}
                  className={`rounded px-2 py-0.5 font-bold transition-colors ${
                    active
                      ? dt.id === 'EI-120'
                        ? 'bg-amber-600 text-white'
                        : 'bg-sky-600 text-white'
                      : isV3OutwardEi120
                        ? 'cursor-not-allowed text-slate-600 opacity-50'
                        : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {dt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. CHẾ ĐỘ CHIA LỖ (1 chạm — cho 4 loại Bích V / Bích U) */}
      {rectParams && (
        <div className="inline-flex rounded-md border border-slate-700 bg-[#1E242B] p-0.5">
          {(
            [
              { id: 'standard', label: 'Tiêu chuẩn' },
              { id: 'custom', label: 'Theo yêu cầu' },
              { id: 'center-one', label: '1 lỗ giữa' },
            ] as const
          ).map((m) => {
            const active = rectParams.holes.enabled && rectParams.holes.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() =>
                  onUpdateParams({
                    ...rectParams,
                    holes: { ...rectParams.holes, enabled: true, mode: m.id },
                  })
                }
                className={`rounded px-2 py-0.5 font-bold transition-colors ${
                  active
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      )}

      {/* 5, 6, 7. CÁC MENU POPOVER (Lỗ & Cách xếp | Quy cách & t | Gia công & Chia mảnh) */}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {/* === POPOVER 1: LỖ & CÁCH XẾP LỖ === */}
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover('holes')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-bold transition-colors ${
              openPopover === 'holes'
                ? 'border-sky-400 bg-sky-700 text-white'
                : holeState.enabled
                  ? 'border-slate-600 bg-[#1E242B] text-amber-300 hover:border-slate-500'
                  : 'border-amber-700/70 bg-amber-950/50 text-amber-200 hover:border-amber-500'
            }`}
          >
            {holeState.enabled ? (
              <Circle className="h-3 w-3 text-amber-400" />
            ) : (
              <CircleOff className="h-3 w-3 text-amber-300" />
            )}
            <span>{holeButtonSummary}</span>
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {openPopover === 'holes' && (
            <div className="absolute right-0 top-full z-50 mt-1.5 w-[335px] max-w-[94vw] space-y-2.5 rounded-xl border border-slate-300 bg-white p-3 text-slate-800 shadow-2xl">
              {/* Công tắc lớn Bật / Tắt lỗ đột */}
              <button
                type="button"
                onClick={() => {
                  if (rectParams) {
                    onUpdateParams({
                      ...rectParams,
                      holes: { ...rectParams.holes, enabled: !rectParams.holes.enabled },
                    });
                  } else if (circParams) {
                    onUpdateParams({ ...circParams, holesEnabled: !holeState.enabled });
                  } else if (taiVParams) {
                    onUpdateParams({ ...taiVParams, holesEnabled: !holeState.enabled });
                  } else if (taiUParams) {
                    onUpdateParams({ ...taiUParams, holesEnabled: !holeState.enabled });
                  }
                }}
                className={`flex w-full items-center justify-between rounded-lg border-2 px-3 py-2 text-xs font-extrabold transition-colors ${
                  holeState.enabled
                    ? 'border-sky-600 bg-sky-50 text-sky-900'
                    : 'border-amber-400 bg-amber-50 text-amber-900'
                }`}
              >
                <span>{holeState.enabled ? 'ĐANG BẬT ĐỘT LỖ' : 'KHÔNG ĐỘT LỖ'}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold text-white ${
                    holeState.enabled ? 'bg-sky-700' : 'bg-amber-600'
                  }`}
                >
                  {holeState.enabled ? 'BẬT' : 'TẮT'}
                </span>
              </button>

              {/* Chọn nhanh D8 / D10 / D12 dùng kích thước từ GlobalSettings */}
              <div className={!holeState.enabled ? 'pointer-events-none opacity-45' : 'space-y-2'}>
                <div className="grid grid-cols-4 gap-1">
                  {dynamicOvalPresets.map((ov) => {
                    const active =
                      holeState.spec.shape === 'oval' &&
                      Math.abs(holeState.spec.ovalWidth - ov.ovalWidth) < 1e-4 &&
                      Math.abs(holeState.spec.ovalLength - ov.ovalLength) < 1e-4;
                    return (
                      <button
                        key={ov.id}
                        type="button"
                        onClick={() =>
                          applyHoleSpec({
                            ...DEFAULT_OVAL_HOLE,
                            ovalWidth: ov.ovalWidth,
                            ovalLength: ov.ovalLength,
                          })
                        }
                        className={`rounded border px-1.5 py-1 text-[10.5px] font-bold ${
                          active
                            ? 'border-sky-600 bg-sky-50 text-sky-900'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Oval {ov.boltLabel}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      applyHoleSpec({
                        ...DEFAULT_ROUND_HOLE,
                        diameter: globalSettings.holes.roundSizes.D10,
                      })
                    }
                    className={`rounded border px-1.5 py-1 text-[10.5px] font-bold ${
                      holeState.spec.shape === 'round' &&
                      Math.abs(holeState.spec.diameter - globalSettings.holes.roundSizes.D10) < 1e-4
                        ? 'border-sky-600 bg-sky-50 text-sky-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Tròn Ø{globalSettings.holes.roundSizes.D10}
                  </button>
                </div>

                {/* Chế độ Bích vuông: Theo yêu cầu, Bỏ 4 lỗ góc & Tách riêng 4 lỗ góc */}
                {rectParams && (
                  <>
                    {rectParams.holes.mode === 'custom' && (
                      <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-sky-200 bg-sky-50/60 p-2">
                        <label className="block">
                          <span className="mb-0.5 block text-[10px] font-medium text-slate-600">
                            Bước lỗ
                          </span>
                          <NumericDraftInput
                            value={rectParams.holes.customStep}
                            min={20}
                            max={500}
                            ariaLabel="Bước lỗ"
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateParams({
                                ...rectParams,
                                holes: { ...rectParams.holes, customStep: v },
                              })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-right text-xs font-bold tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-0.5 block text-[10px] font-medium text-slate-600">
                            Mép Min
                          </span>
                          <NumericDraftInput
                            value={rectParams.holes.edgeMin}
                            min={0}
                            max={300}
                            ariaLabel="Mép Min"
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateParams({
                                ...rectParams,
                                holes: { ...rectParams.holes, edgeMin: v },
                              })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-right text-xs font-bold tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-0.5 block text-[10px] font-medium text-slate-600">
                            Mép Max
                          </span>
                          <NumericDraftInput
                            value={rectParams.holes.edgeMax}
                            min={rectParams.holes.edgeMin}
                            max={400}
                            ariaLabel="Mép Max"
                            onCommit={(v) =>
                              v !== null &&
                              onUpdateParams({
                                ...rectParams,
                                holes: { ...rectParams.holes, edgeMax: v },
                              })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-right text-xs font-bold tabular-nums"
                          />
                        </label>
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs">
                      <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={rectParams.holes.skipCornerHoles}
                          onChange={(e) =>
                            onUpdateParams({
                              ...rectParams,
                              holes: { ...rectParams.holes, skipCornerHoles: e.target.checked },
                            })
                          }
                          className="accent-sky-700"
                        />
                        Bỏ 4 lỗ góc (chỉ đột lỗ thân)
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={rectParams.holes.independentCornerHoles}
                          onChange={(e) =>
                            onUpdateParams({
                              ...rectParams,
                              holes: {
                                ...rectParams.holes,
                                independentCornerHoles: e.target.checked,
                                cornerHole: e.target.checked
                                  ? rectParams.holes.cornerHole
                                  : { ...rectParams.holes.bodyHole },
                              },
                            })
                          }
                          className="accent-sky-700"
                        />
                        Tách riêng 4 lỗ góc (khác lỗ thân)
                      </label>
                    </div>

                    {rectParams.holes.independentCornerHoles ? (
                      <div className="space-y-2">
                        <HoleSpecEditor
                          title="4 Lỗ góc"
                          value={rectParams.holes.cornerHole}
                          ovalPresets={dynamicOvalPresets}
                          roundPresets={dynamicRoundPresets}
                          onChange={(next) =>
                            onUpdateParams({
                              ...rectParams,
                              holes: { ...rectParams.holes, cornerHole: next },
                            })
                          }
                        />
                        <HoleSpecEditor
                          title="Lỗ thân"
                          value={rectParams.holes.bodyHole}
                          ovalPresets={dynamicOvalPresets}
                          roundPresets={dynamicRoundPresets}
                          onChange={(next) =>
                            onUpdateParams({
                              ...rectParams,
                              holes: { ...rectParams.holes, bodyHole: next },
                            })
                          }
                        />
                      </div>
                    ) : (
                      <HoleSpecEditor
                        title="Kích thước lỗ (đổi đồng loạt)"
                        value={rectParams.holes.bodyHole}
                        ovalPresets={dynamicOvalPresets}
                        roundPresets={dynamicRoundPresets}
                        onChange={(next) => applyHoleSpec(next, rectParams.holes.enabled)}
                      />
                    )}
                  </>
                )}

                {circParams && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-0.5 block text-[10px] font-semibold text-slate-600">
                          Số lỗ (trống = tự gợi ý)
                        </span>
                        <NumericDraftInput
                          value={circParams.holeCount}
                          min={2}
                          max={200}
                          integer
                          allowEmpty
                          placeholder="Tự động"
                          ariaLabel="Số lỗ vành tròn"
                          onCommit={(v) =>
                            onUpdateParams({ ...circParams, holeCount: v })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-[10px] font-semibold text-slate-600">
                          ĐK vòng lỗ Ø (trống = giữa)
                        </span>
                        <NumericDraftInput
                          value={circParams.bcd}
                          min={circParams.dIn + 4}
                          max={circParams.dIn + 2 * circParams.rimWidth - 4}
                          allowEmpty
                          placeholder={String(circParams.dIn + circParams.rimWidth)}
                          ariaLabel="Đường kính vòng lỗ"
                          onCommit={(v) => onUpdateParams({ ...circParams, bcd: v })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                        />
                      </label>
                    </div>
                    <HoleSpecEditor
                      title="Kích thước lỗ vành tròn"
                      value={circParams.holeSpec}
                      mode="circular"
                      ovalPresets={dynamicOvalPresets}
                      roundPresets={dynamicRoundPresets}
                      onChange={(next) => applyHoleSpec(next, holeState.enabled)}
                    />
                  </>
                )}

                {isAccessory && (taiVParams || taiUParams) && (
                  <>
                    <label className="block">
                      <span className="mb-0.5 block text-[10.5px] font-semibold text-slate-600">
                        KC đỉnh → tâm lỗ (mm, trống = L1/2)
                      </span>
                      <NumericDraftInput
                        value={(taiVParams ?? taiUParams)!.kcDinh}
                        min={4}
                        max={200}
                        allowEmpty
                        placeholder={formatCleanNumber((taiVParams ?? taiUParams)!.L1 / 2)}
                        ariaLabel="Khoảng cách đỉnh tới tâm lỗ"
                        onCommit={(kcDinh) => {
                          if (taiVParams) onUpdateParams({ ...taiVParams, kcDinh });
                          else if (taiUParams) onUpdateParams({ ...taiUParams, kcDinh });
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                      />
                    </label>
                    <HoleSpecEditor
                      title="Lỗ đột tai treo"
                      value={(taiVParams ?? taiUParams)!.holeSpec}
                      mode="accessory"
                      ovalPresets={dynamicOvalPresets}
                      roundPresets={dynamicRoundPresets}
                      onChange={(next) => applyHoleSpec(next, holeState.enabled)}
                    />
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* === POPOVER 2: QUY CÁCH V & ĐỘ DÀY T === */}
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover('spec')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-bold transition-colors ${
              openPopover === 'spec'
                ? 'border-sky-400 bg-sky-700 text-white'
                : 'border-slate-600 bg-[#1E242B] text-sky-300 hover:border-slate-500'
            }`}
          >
            <Sliders className="h-3 w-3 text-sky-400" />
            <span>{specButtonSummary}</span>
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {openPopover === 'spec' && (
            <div className="absolute right-0 top-full z-50 mt-1.5 w-[320px] max-w-[94vw] space-y-2.5 rounded-xl border border-slate-300 bg-white p-3 text-slate-800 shadow-2xl">
              {/* Quy cách theo từng loại sản phẩm */}
              {fType === 'bich-v-vuong' && rectParams && (
                <div>
                  <span className="mb-1 block text-[11px] font-bold text-slate-700">
                    Quy cách V chuẩn
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {STANDARD_V_PRESETS.map((wp) => {
                      const active =
                        rectParams.wingA === wp.wingA && rectParams.wingB === wp.wingB;
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() =>
                            onUpdateParams({
                              ...rectParams,
                              wingA: wp.wingA,
                              wingB: wp.wingB,
                            })
                          }
                          className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                            active
                              ? 'border-sky-600 bg-sky-50 text-sky-900'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {wp.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {fType === 'bich-v-tuy-chon' && rectParams && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-0.5 block text-[10.5px] font-semibold text-slate-600">
                      Cánh ôm ống A (mm)
                    </span>
                    <NumericDraftInput
                      value={rectParams.wingA}
                      min={15}
                      max={150}
                      ariaLabel="Cánh ôm A"
                      onCommit={(wingA) =>
                        wingA !== null && onUpdateParams({ ...rectParams, wingA })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-0.5 block text-[10.5px] font-semibold text-slate-600">
                      Cánh đột lỗ B (mm)
                    </span>
                    <NumericDraftInput
                      value={rectParams.wingB}
                      min={15}
                      max={150}
                      ariaLabel="Cánh lỗ B"
                      onCommit={(wingB) =>
                        wingB !== null && onUpdateParams({ ...rectParams, wingB })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </label>
                </div>
              )}

              {fType === 'bich-u-vuong' && rectParams && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1">
                    {STANDARD_V_PRESETS.map((wp) => {
                      const active =
                        rectParams.wingA === wp.wingA && rectParams.wingB === wp.wingB;
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() =>
                            onUpdateParams({
                              ...rectParams,
                              wingA: wp.wingA,
                              wingB: wp.wingB,
                            })
                          }
                          className={`rounded border px-2 py-1 text-[11px] font-bold ${
                            active
                              ? 'border-sky-600 bg-sky-50 text-sky-900'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          U{wp.wingA}×{wp.wingB}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="mb-0.5 block text-[10.5px] font-semibold text-slate-600">
                        Gờ bẻ ngoài G (mm)
                      </span>
                      <NumericDraftInput
                        value={(rectParams as BichUParams).lipG}
                        min={5}
                        max={50}
                        ariaLabel="Gờ G"
                        onCommit={(lipG) =>
                          lipG !== null &&
                          onUpdateParams({ ...(rectParams as BichUParams), lipG })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                      />
                    </label>
                    <div className="flex flex-col justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateParams({
                            ...(rectParams as BichUParams),
                            closedCorners: !(rectParams as BichUParams).closedCorners,
                          })
                        }
                        className={`rounded border px-2 py-1.5 text-[11px] font-bold ${
                          (rectParams as BichUParams).closedCorners
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                            : 'border-slate-300 bg-slate-50 text-slate-700'
                        }`}
                      >
                        {(rectParams as BichUParams).closedCorners
                          ? 'Kín 4 góc ngoài'
                          : 'Hở 4 góc ngoài'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {(fType === 'bich-v8' || fType === 'bich-u-vuong') && rectParams && (
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <span className="text-[11px] font-semibold text-slate-600">Chiều quay:</span>
                  <div className="inline-flex rounded border border-slate-300 bg-white p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onUpdateParams({ ...rectParams, orientation: 'outward' })}
                      className={`rounded px-2 py-0.5 font-bold ${
                        rectParams.orientation === 'outward'
                          ? 'bg-sky-700 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      Ngoài
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateParams({ ...rectParams, orientation: 'inward' })}
                      className={`rounded px-2 py-0.5 font-bold ${
                        rectParams.orientation === 'inward'
                          ? 'bg-sky-700 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      Trong
                    </button>
                  </div>
                </div>
              )}

              {circParams && (
                <div className="space-y-2">
                  <div>
                    <span className="mb-1 block text-[11px] font-bold text-slate-700">
                      Chia mảnh khớp nối Lego
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {([1, 2, 3, 4] as const).map((seg) => (
                        <button
                          key={seg}
                          type="button"
                          onClick={() => onUpdateParams({ ...circParams, segments: seg })}
                          className={`rounded border px-2 py-1 text-xs font-bold ${
                            circParams.segments === seg
                              ? 'border-sky-600 bg-sky-50 text-sky-900'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          {seg === 1 ? 'Nguyên' : `${seg} mảnh`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="mb-0.5 block text-[10.5px] text-slate-600">
                        Khe hở Lego (mm)
                      </span>
                      <NumericDraftInput
                        value={circParams.legoClearance}
                        min={0}
                        max={2}
                        ariaLabel="Khe Lego"
                        onCommit={(legoClearance) =>
                          legoClearance !== null &&
                          onUpdateParams({ ...circParams, legoClearance })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-0.5 block text-[10.5px] text-slate-600">
                        Rộng mộng (trống = tự động)
                      </span>
                      <NumericDraftInput
                        value={circParams.legoTabWidth}
                        min={4}
                        max={80}
                        allowEmpty
                        placeholder="W/3"
                        ariaLabel="Rộng mộng Lego"
                        onCommit={(legoTabWidth) =>
                          onUpdateParams({ ...circParams, legoTabWidth })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Độ dày tôn t (dùng chung mọi sản phẩm) */}
              <div>
                <span className="mb-1 block text-[11px] font-bold text-slate-700">
                  Độ dày tôn t (mm) — gom nhóm Trải tấm theo t
                </span>
                <div className="flex items-center gap-1">
                  {THICKNESS_PRESETS.map((thk) => {
                    const active = Math.abs(activeItem.params.thickness - thk) < 1e-6;
                    return (
                      <button
                        key={thk}
                        type="button"
                        onClick={() =>
                          onUpdateParams({ ...activeItem.params, thickness: thk })
                        }
                        className={`flex-1 rounded border px-1.5 py-1 text-xs font-bold tabular-nums ${
                          active
                            ? 'border-sky-600 bg-sky-50 text-sky-900'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {thk}
                      </button>
                    );
                  })}
                  <NumericDraftInput
                    value={activeItem.params.thickness}
                    min={0.5}
                    max={20}
                    ariaLabel="Độ dày tôn tự do"
                    onCommit={(thickness) =>
                      thickness !== null &&
                      onUpdateParams({ ...activeItem.params, thickness })
                    }
                    className="w-14 rounded border border-slate-300 px-1.5 py-1 text-right text-xs font-bold tabular-nums"
                  />
                </div>
              </div>

              {/* Chỉnh tay Bù trừ & Tim lỗ cho Bích chữ nhật */}
              {rectParams && (
                <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-2">
                  <label className="block">
                    <span className="mb-0.5 block text-[10px] font-semibold text-slate-600">
                      Bù trừ lắp ghép (mm)
                    </span>
                    <NumericDraftInput
                      value={rectParams.customOffset}
                      min={-50}
                      max={50}
                      allowEmpty
                      placeholder={String(computed.summary.metrics.geometryMode === 'outward-wrap' ? '+5' : '-3')}
                      ariaLabel="Hệ số bù trừ"
                      onCommit={(customOffset) =>
                        onUpdateParams({ ...rectParams, customOffset })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-0.5 block text-[10px] font-semibold text-slate-600">
                      Tim lỗ mép ngoài (mm)
                    </span>
                    <NumericDraftInput
                      value={rectParams.holeEdgeOffset}
                      min={3}
                      max={100}
                      allowEmpty
                      placeholder={String(computed.summary.metrics.holeEdgeOffset ?? '')}
                      ariaLabel="Tim lỗ mép ngoài"
                      onCommit={(holeEdgeOffset) =>
                        onUpdateParams({ ...rectParams, holeEdgeOffset })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        {/* === POPOVER 3: GIA CÔNG & CHIA MẢNH (ẩn ở Tai V / Tai U) === */}
        {!isAccessory && (
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover('fab')}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-bold transition-colors ${
                openPopover === 'fab'
                  ? 'border-sky-400 bg-sky-700 text-white'
                  : 'border-slate-600 bg-[#1E242B] text-emerald-300 hover:border-slate-500'
              }`}
            >
              {rectParams?.moduleSplit?.count && rectParams.moduleSplit.count >= 2 ? (
                <Scissors className="h-3 w-3 text-amber-400" />
              ) : (
                <Wrench className="h-3 w-3 text-emerald-400" />
              )}
              <span>{fabButtonSummary}</span>
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>

            {openPopover === 'fab' && (
              <div className="absolute right-0 top-full z-50 mt-1.5 w-[335px] max-w-[94vw] space-y-2.5 rounded-xl border border-slate-300 bg-white p-3 text-slate-800 shadow-2xl">
                {rectParams && (
                  <>
                    {/* Liên kết Hàn | Tán đinh */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-700">
                          Liên kết đuôi bích
                        </span>
                        <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateParams({
                                ...rectParams,
                                rivet: { ...rectParams.rivet, mode: 'weld' },
                              })
                            }
                            className={`rounded px-2.5 py-0.5 font-bold ${
                              rectParams.rivet.mode === 'weld'
                                ? 'bg-sky-700 text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            Hàn
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateParams({
                                ...rectParams,
                                rivet: { ...rectParams.rivet, mode: 'rivet' },
                              })
                            }
                            className={`rounded px-2.5 py-0.5 font-bold ${
                              rectParams.rivet.mode === 'rivet'
                                ? 'bg-sky-700 text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            Tán đinh
                          </button>
                        </div>
                      </div>

                      {rectParams.rivet.mode === 'rivet' && (
                        <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                          <label className="block">
                            <span className="mb-0.5 block text-[10px] text-slate-600">
                              ĐK tán (mm)
                            </span>
                            <NumericDraftInput
                              value={rectParams.rivet.diameter}
                              min={2}
                              max={20}
                              ariaLabel="Đường kính tán"
                              onCommit={(diameter) =>
                                diameter !== null &&
                                onUpdateParams({
                                  ...rectParams,
                                  rivet: { ...rectParams.rivet, diameter },
                                })
                              }
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[10px] text-slate-600">
                              Bước tối đa (mm)
                            </span>
                            <NumericDraftInput
                              value={rectParams.rivet.maxStep}
                              min={20}
                              max={300}
                              ariaLabel="Bước tán max"
                              onCommit={(maxStep) =>
                                maxStep !== null &&
                                onUpdateParams({
                                  ...rectParams,
                                  rivet: { ...rectParams.rivet, maxStep },
                                })
                              }
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs font-bold tabular-nums"
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Chia mảnh chiều L */}
                    <div className="space-y-1.5 border-t border-slate-200 pt-2">
                      <span className="block text-[11px] font-bold text-slate-700">
                        Chia module theo chiều L
                      </span>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { c: 1, lbl: 'Nguyên' },
                          { c: 2, lbl: 'Chia 2' },
                          { c: 3, lbl: 'Chia 3' },
                          { c: 4, lbl: 'Chia 4' },
                        ].map((m) => {
                          const cur = rectParams.moduleSplit?.count ?? 1;
                          return (
                            <button
                              key={m.c}
                              type="button"
                              onClick={() => applyModuleSplitCount(m.c)}
                              className={`rounded border px-1.5 py-1 text-[11px] font-bold ${
                                cur === m.c
                                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              {m.lbl}
                            </button>
                          );
                        })}
                      </div>

                      {(rectParams.moduleSplit?.count ?? 1) >= 2 && (
                        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 p-2">
                          <div className="flex flex-wrap gap-1.5">
                            {Array.from(
                              { length: (rectParams.moduleSplit?.count ?? 2) - 1 },
                              (_, idx) => {
                                const segCount = rectParams.moduleSplit?.count ?? 2;
                                const custom = rectParams.moduleSplit?.customLengths ?? [];
                                const val =
                                  custom[idx] ??
                                  Math.round((rectParams.L / segCount) * 10) / 10;
                                return (
                                  <label key={idx} className="block flex-1 min-w-[70px]">
                                    <span className="mb-0.5 block text-[10px] text-amber-900">
                                      Đoạn {idx + 1} (ống)
                                    </span>
                                    <NumericDraftInput
                                      value={val}
                                      min={40}
                                      max={rectParams.L - 40}
                                      ariaLabel={`Đoạn ${idx + 1}`}
                                      onCommit={(newLen) => {
                                        if (newLen === null) return;
                                        const curArr = [
                                          ...(rectParams.moduleSplit?.customLengths ??
                                            Array.from(
                                              { length: segCount },
                                              () => rectParams.L / segCount,
                                            )),
                                        ];
                                        curArr[idx] = newLen;
                                        onUpdateParams({
                                          ...rectParams,
                                          moduleSplit: {
                                            count: segCount,
                                            customLengths: curArr,
                                          },
                                        });
                                      }}
                                      className="w-full rounded border border-amber-300 bg-white px-1.5 py-1 text-right text-xs font-bold tabular-nums"
                                    />
                                  </label>
                                );
                              },
                            )}
                          </div>
                          {typeof computed.summary.metrics.moduleOffsetNote === 'string' &&
                            computed.summary.metrics.moduleOffsetNote && (
                              <p className="text-[10px] leading-snug text-amber-900">
                                {computed.summary.metrics.moduleOffsetNote}
                              </p>
                            )}
                        </div>
                      )}
                    </div>

                    {/* Đảo phủ bì/lọt lòng & Dấu chấn V */}
                    <div className="space-y-1.5 border-t border-slate-200 pt-2 text-xs">
                      <label className="flex cursor-pointer items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <span className="font-semibold text-slate-700">
                          Đảo Dài phủ bì ↔ Ngắn phủ bì
                        </span>
                        <input
                          type="checkbox"
                          checked={rectParams.swapOuterBars}
                          onChange={(e) =>
                            onUpdateParams({ ...rectParams, swapOuterBars: e.target.checked })
                          }
                          className="accent-sky-700"
                        />
                      </label>

                      <label className="flex cursor-pointer items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <span className="font-semibold text-slate-700">
                          Dấu chấn chữ V ({formatCleanNumber(rectParams.bendNotch?.width ?? DEFAULT_BEND_NOTCH.width)}×
                          {formatCleanNumber(rectParams.bendNotch?.depth ?? DEFAULT_BEND_NOTCH.depth)} mm)
                        </span>
                        <input
                          type="checkbox"
                          checked={rectParams.bendNotch?.enabled ?? DEFAULT_BEND_NOTCH.enabled}
                          onChange={(e) =>
                            onUpdateParams({
                              ...rectParams,
                              bendNotch: {
                                ...(rectParams.bendNotch ?? DEFAULT_BEND_NOTCH),
                                enabled: e.target.checked,
                              },
                            })
                          }
                          className="accent-sky-700"
                        />
                      </label>
                    </div>
                  </>
                )}

                {/* Khắc MARK 1 nét txt.shx */}
                <div className="space-y-1.5 border-t border-slate-200 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-700">
                      Khắc MARK (1 nét)
                    </span>
                    <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-[10.5px]">
                      {(
                        [
                          { val: null, lbl: 'Tự động' },
                          { val: true, lbl: 'Bật' },
                          { val: false, lbl: 'Tắt' },
                        ] as const
                      ).map((opt) => {
                        const cur =
                          (isRect
                            ? (rectParams!.mark ?? DEFAULT_MARK_CONFIG).enabled
                            : (circParams!.mark ?? DEFAULT_MARK_CONFIG).enabled) ?? null;
                        return (
                          <button
                            key={String(opt.val)}
                            type="button"
                            onClick={() => {
                              if (rectParams) {
                                onUpdateParams({
                                  ...rectParams,
                                  mark: {
                                    ...(rectParams.mark ?? DEFAULT_MARK_CONFIG),
                                    enabled: opt.val,
                                  },
                                });
                              } else if (circParams) {
                                onUpdateParams({
                                  ...circParams,
                                  mark: {
                                    ...(circParams.mark ?? DEFAULT_MARK_CONFIG),
                                    enabled: opt.val,
                                  },
                                });
                              }
                            }}
                            className={`rounded px-2 py-0.5 font-bold ${
                              cur === opt.val ? 'bg-sky-700 text-white' : 'text-slate-600'
                            }`}
                          >
                            {opt.lbl}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
