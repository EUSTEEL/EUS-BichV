import React, { useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  CircleDot,
  CircleOff,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_OVAL_HOLE,
  DEFAULT_ROUND_HOLE,
  formatCleanNumber,
  OVAL_PRESETS,
} from '../holeDistribution';
import {
  computeRectAssemblyDimensions,
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
  DUCT_TYPE_LABELS,
  getDefaultAssemblyOffset,
  getDefaultHoleEdgeOffset,
  resolveModuleSplitPlan,
  STANDARD_V_PRESETS,
  WING_PRESETS,
} from '../thicknessGeometry';
import { getAutoMarkHeight } from '../txtFontVector';
import type {
  BichUParams,
  BichVParams,
  ComputedFlangeResult,
  DuctType,
  HoleSpec,
  RectFlangeId,
} from '../types';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumberInput } from './NumberInput';
import { NumericDraftInput } from './NumericDraftInput';
import { ThicknessPicker } from './ThicknessPicker';
import { ValidationBanner } from './ValidationBanner';

export type RectFormVariant = 'v-chuan' | 'v8' | 'u' | 'v-custom';

interface RectFlangeParamFieldsProps<T extends BichVParams> {
  variant: RectFormVariant;
  params: T;
  computed: ComputedFlangeResult;
  onChange: (next: T) => void;
}

const DUCT_OPTIONS: DuctType[] = ['normal', 'EI-30', 'EI-45', 'EI-60', 'EI-120'];

function variantToFlangeId(variant: RectFormVariant): RectFlangeId {
  if (variant === 'u') return 'bich-u-vuong';
  if (variant === 'v8') return 'bich-v8';
  if (variant === 'v-custom') return 'bich-v-tuy-chon';
  return 'bich-v-vuong';
}

export function RectFlangeParamFields<T extends BichVParams>({
  variant,
  params,
  computed,
  onChange,
}: RectFlangeParamFieldsProps<T>): React.ReactElement {
  const [openHoleSection, setOpenHoleSection] = useState(false);
  const [openFabSection, setOpenFabSection] = useState(false);

  const flangeType = variantToFlangeId(variant);
  const isUFlange = variant === 'u';
  const isV8 = variant === 'v8';
  const isVChuan = variant === 'v-chuan';
  const hideDuctTypeSelector = isUFlange || isV8;

  const effA = isV8 ? 30 : params.wingA;
  const effB = isV8 ? 80 : params.wingB;
  const effDuct = hideDuctTypeSelector ? 'normal' : params.ductType;

  const defaultOffset = getDefaultAssemblyOffset(
    flangeType,
    effDuct,
    params.orientation,
    effA,
    effB,
  );
  const defaultHoleEdge = getDefaultHoleEdgeOffset(
    flangeType,
    effA,
    effB,
    effDuct,
    params.orientation,
  );

  const dims = computeRectAssemblyDimensions({
    flangeType,
    L: params.L,
    W: params.W,
    wingA: effA,
    wingB: effB,
    thickness: params.thickness,
    ductType: effDuct,
    orientation: params.orientation,
    customOffset: params.customOffset,
    holeEdgeOffset: params.holeEdgeOffset,
    swapOuterBars: params.swapOuterBars,
  });

  const uParams = params as unknown as BichUParams;
  const bendNotch = params.bendNotch ?? DEFAULT_BEND_NOTCH;
  const markCfg = params.mark ?? DEFAULT_MARK_CONFIG;
  const moduleSplit = params.moduleSplit ?? DEFAULT_MODULE_SPLIT;
  const splitPlan = resolveModuleSplitPlan({
    L: params.L,
    L_in: dims.L_in,
    L_CAD: dims.L_CAD,
    wingB: effB,
    offsetUsed: dims.offsetUsed,
    geometryMode: dims.geometryMode,
    split: moduleSplit,
  });
  const autoMarkH = getAutoMarkHeight(effA);

  // Tự động đặt cạnh L thành thanh lọt lòng (`swapOuterBars = true`) khi bật chia module chiều L!
  const setModuleCount = (nextCount: number) => {
    const c = Math.max(1, Math.min(12, Math.round(nextCount)));
    const wasSplit = (moduleSplit.count ?? 1) > 1;
    let nextSwap = params.swapOuterBars;
    if (!wasSplit && c > 1) {
      nextSwap = true; // Mặc định L lọt lòng (tổng đúng = L_in)
    } else if (wasSplit && c === 1) {
      nextSwap = false;
    }
    onChange({
      ...params,
      swapOuterBars: nextSwap,
      moduleSplit: { count: c, customLengths: [] },
    });
  };

  const updateCustomDuctSegLength = (idx: number, val: number) => {
    const nextNoms = [...splitPlan.nominalDuctLengths];
    nextNoms[idx] = val;
    onChange({
      ...params,
      moduleSplit: { count: splitPlan.count, customLengths: nextNoms.slice(0, -1) },
    });
  };

  const applyQuickHoleSpec = (spec: HoleSpec) => {
    onChange({
      ...params,
      holes: {
        ...params.holes,
        enabled: true,
        bodyHole: { ...params.holes.bodyHole, ...spec },
        cornerHole: params.holes.independentCornerHoles
          ? params.holes.cornerHole
          : { ...params.holes.bodyHole, ...spec },
      },
    });
  };

  const bodyHole = params.holes.bodyHole;
  const holeModeLabel =
    params.holes.mode === 'center-one'
      ? 'Lỗ chính giữa'
      : params.holes.mode === 'center-out'
        ? params.holes.customStep
          ? `Từ tâm P=${params.holes.customStep}`
          : 'Từ tâm ra biên'
        : params.holes.mode === 'custom'
          ? params.holes.customStep
            ? `Bước ${params.holes.customStep}`
            : 'Theo yêu cầu'
          : 'Tiêu chuẩn';
  const rivetSummaryBadge =
    params.rivet.mode === 'weld' ? 'Hàn' : `Tán Ø${formatCleanNumber(params.rivet.diameter)}`;
  const holeAccordionSummary = params.holes.enabled
    ? `${holeModeLabel} · ${rivetSummaryBadge}`
    : `Tắt lỗ · ${rivetSummaryBadge}`;

  const fabAccordionSummary = splitPlan.isSplit
    ? `Chia ${splitPlan.count} đoạn L (${params.swapOuterBars ? 'L lọt lòng' : 'L cạnh phủ'})`
    : `${bendNotch.enabled ? `Dấu V ${formatCleanNumber(bendNotch.width)}×${formatCleanNumber(bendNotch.depth)}` : 'Tắt dấu V'}${params.swapOuterBars ? ' · Cạnh ngắn phủ' : ''}`;

  return (
    <div className="space-y-2.5">
      <ValidationBanner messages={computed.messages} />

      {/* =================================================================== */}
      {/* TẦNG 1 (LUÔN MỞ — 80% THAO TÁC THƯỜNG DÙNG): KT, QUAY, HỆ, CÁNH, LỖ */}
      {/* =================================================================== */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <div className="grid grid-cols-2 gap-2">
          <NumberInput
            label="Chiều dài (L)"
            value={params.L}
            min={50}
            max={12000}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L: Math.max(50, v) })}
          />
          <NumberInput
            label="Chiều rộng (W)"
            value={params.W}
            min={50}
            max={6000}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, W: Math.max(50, v) })}
          />
        </div>

        {/* Quay Ngoài bên trái | Quay Trong bên phải */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...params, orientation: 'outward' })}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all ${
              params.orientation === 'outward'
                ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Quay Ngoài
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...params, orientation: 'inward' })}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all ${
              params.orientation === 'inward'
                ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Quay Trong
          </button>
        </div>

        {/* Hệ ống: chỉ hiện cho V Chuẩn & V Tùy chọn (ẩn cho V8 & Bích U) */}
        {!hideDuctTypeSelector && (
          <div className="grid grid-cols-5 gap-1">
            {DUCT_OPTIONS.map((dt) => {
              const active = params.ductType === dt;
              const isEi120 = dt === 'EI-120';
              return (
                <button
                  key={dt}
                  type="button"
                  onClick={() => onChange({ ...params, ductType: dt, holeEdgeOffset: null })}
                  className={`rounded-md border px-1 py-1.5 text-[11px] font-semibold transition-all ${
                    active
                      ? isEi120
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-sky-700 bg-sky-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {dt === 'normal' ? 'Thường' : DUCT_TYPE_LABELS[dt]}
                </button>
              );
            })}
          </div>
        )}

        {/* Quy cách cánh theo từng phân hệ */}
        {isVChuan && (
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600">Quy cách V chuẩn</span>
            <div className="grid grid-cols-3 gap-1.5">
              {STANDARD_V_PRESETS.map((p) => {
                const active = params.wingA === p.wingA && params.wingB === p.wingB;
                const lockedByEi120 =
                  params.ductType === 'EI-120' &&
                  params.orientation === 'outward' &&
                  p.wingA === 30;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...params,
                        wingA: p.wingA,
                        wingB: p.wingB,
                        holeEdgeOffset: null,
                      })
                    }
                    className={`rounded-md border px-2 py-1.5 text-xs font-medium tabular-nums transition-all ${
                      active
                        ? lockedByEi120
                          ? 'border-red-600 bg-red-600 text-white shadow-xs'
                          : 'border-sky-700 bg-sky-700 text-white shadow-xs'
                        : lockedByEi120
                          ? 'border-red-200 bg-red-50/60 text-red-400 hover:border-red-300'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isV8 && (
          <div className="flex items-center justify-between rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-xs">
            <span className="font-medium text-sky-900">Quy cách cố định: V80×30</span>
            <span className="text-[11px] font-medium text-sky-700">Ôm A=30 · Lỗ B=80 mm</span>
          </div>
        )}

        {(isUFlange || variant === 'v-custom') && (
          <div className="space-y-2">
            <div className="grid grid-cols-4 gap-1">
              {WING_PRESETS.map((p) => {
                const active = params.wingA === p.wingA && params.wingB === p.wingB;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...params,
                        wingA: p.wingA,
                        wingB: p.wingB,
                        holeEdgeOffset: null,
                      })
                    }
                    className={`rounded-md border px-1.5 py-1 text-[11px] font-semibold tabular-nums transition-all ${
                      active
                        ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {isUFlange ? p.label.replace('V', 'U') : p.label}
                  </button>
                );
              })}
            </div>
            <div className={`grid gap-2 ${isUFlange ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <NumberInput
                label="Cánh ôm (A)"
                value={params.wingA}
                min={10}
                max={150}
                suffix="mm"
                onChange={(v) => v !== null && onChange({ ...params, wingA: Math.max(10, v) })}
              />
              <NumberInput
                label="Cánh lỗ (B)"
                value={params.wingB}
                min={10}
                max={150}
                suffix="mm"
                onChange={(v) =>
                  v !== null &&
                  onChange({ ...params, wingB: Math.max(10, v), holeEdgeOffset: null })
                }
              />
              {isUFlange && (
                <NumberInput
                  label="Gờ ngoài (G)"
                  value={uParams.lipG}
                  min={4}
                  max={60}
                  suffix="mm"
                  onChange={(v) =>
                    v !== null && onChange({ ...params, lipG: Math.max(0, v) } as T)
                  }
                />
              )}
            </div>
            {isUFlange && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onChange({ ...params, closedCorners: false } as T)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition-all ${
                    !uParams.closedCorners
                      ? 'border-sky-700 bg-sky-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Hở 4 góc (Mặc định)
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...params, closedCorners: true } as T)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition-all ${
                    uParams.closedCorners
                      ? 'border-sky-700 bg-sky-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Kín 4 góc
                </button>
              </div>
            )}
          </div>
        )}

        <ThicknessPicker
          value={params.thickness}
          onChange={(thickness) => onChange({ ...params, thickness })}
        />

        {/* Công tắc cỡ lớn Bật / Tắt lỗ đột + 4 nút chọn nhanh Oval D8/D10/D12 & Tròn Ø12 */}
        <div className="space-y-1.5 pt-0.5">
          <button
            type="button"
            onClick={() =>
              onChange({
                ...params,
                holes: { ...params.holes, enabled: !params.holes.enabled },
              })
            }
            className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-2 text-left transition-all ${
              params.holes.enabled
                ? 'border-sky-600 bg-sky-50 text-sky-950 hover:bg-sky-100/80'
                : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100/70'
            }`}
          >
            <div className="flex items-center gap-2">
              {params.holes.enabled ? (
                <CircleDot className="h-4.5 w-4.5 text-sky-700" />
              ) : (
                <CircleOff className="h-4.5 w-4.5 text-amber-700" />
              )}
              <div>
                <div className="text-xs font-semibold tracking-tight">
                  {params.holes.enabled ? 'ĐỘT LỖ: ĐANG BẬT' : 'KHÔNG ĐỘT LỖ (ĐANG TẮT)'}
                </div>
              </div>
            </div>
            <span
              className={`inline-flex h-5.5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                params.holes.enabled ? 'bg-sky-700' : 'bg-slate-400'
              }`}
            >
              <span
                className={`h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                  params.holes.enabled ? 'translate-x-4.5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          {params.holes.enabled && (
            <div className="grid grid-cols-4 gap-1">
              {OVAL_PRESETS.map((preset) => {
                const active =
                  bodyHole.shape === 'oval' &&
                  Math.abs(bodyHole.ovalWidth - preset.ovalWidth) < 1e-6 &&
                  Math.abs(bodyHole.ovalLength - preset.ovalLength) < 1e-6;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={`${preset.label} mm`}
                    onClick={() =>
                      applyQuickHoleSpec({
                        ...DEFAULT_OVAL_HOLE,
                        ovalWidth: preset.ovalWidth,
                        ovalLength: preset.ovalLength,
                      })
                    }
                    className={`rounded-md border px-1 py-1.5 text-[11px] font-medium transition-all ${
                      active
                        ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
              <button
                type="button"
                title="Lỗ tròn Ø12 mm"
                onClick={() => applyQuickHoleSpec({ ...DEFAULT_ROUND_HOLE, diameter: 12 })}
                className={`rounded-md border px-1 py-1.5 text-[11px] font-medium transition-all ${
                  bodyHole.shape === 'round' && Math.abs(bodyHole.diameter - 12) < 1e-6
                    ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Tròn Ø12
              </button>
            </div>
          )}
        </div>
      </section>

      {/* =================================================================== */}
      {/* TẦNG 2 — ACCORDION 1 (MẶC ĐỊNH THU GỌN): TÙY CHỈNH LỖ & LIÊN KẾT   */}
      {/* =================================================================== */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <button
          type="button"
          onClick={() => setOpenHoleSection((o) => !o)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
        >
          <span className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
            {openHoleSection ? (
              <ChevronDown className="h-3.5 w-3.5 text-sky-700" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            )}
            Tùy chỉnh lỗ & Gia Công
          </span>
          <span className="truncate rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
            {holeAccordionSummary}
          </span>
        </button>

        {openHoleSection && (
          <div className="space-y-2.5 border-t border-slate-100 p-3">
            {params.holes.enabled && (
              <>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'standard', label: 'Tiêu chuẩn' },
                      { id: 'custom', label: 'Theo yêu cầu' },
                      { id: 'center-out', label: 'Từ tâm ra biên' },
                      { id: 'center-one', label: '1 lỗ giữa cạnh' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        onChange({ ...params, holes: { ...params.holes, mode: m.id } })
                      }
                      className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-semibold transition-all ${
                        params.holes.mode === m.id
                          ? 'border-sky-700 bg-sky-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {(params.holes.mode === 'custom' || params.holes.mode === 'center-out') && (
                  <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-sky-200 bg-sky-50/60 p-2">
                    <NumberInput
                      label="Bước lỗ"
                      value={params.holes.customStep}
                      min={15}
                      max={400}
                      suffix="mm"
                      allowEmpty
                      placeholder="Nhập..."
                      onChange={(v) =>
                        onChange({
                          ...params,
                          holes: { ...params.holes, customStep: v === null ? null : Math.max(15, v) },
                        })
                      }
                    />
                    <NumberInput
                      label="Mép Min"
                      value={params.holes.edgeMin}
                      min={5}
                      max={300}
                      suffix="mm"
                      allowEmpty
                      placeholder="Nhập..."
                      onChange={(v) =>
                        onChange({
                          ...params,
                          holes: { ...params.holes, edgeMin: v === null ? null : Math.max(5, v) },
                        })
                      }
                    />
                    <NumberInput
                      label="Mép Max"
                      value={params.holes.edgeMax}
                      min={10}
                      max={400}
                      suffix="mm"
                      allowEmpty
                      placeholder="Nhập..."
                      onChange={(v) =>
                        onChange({
                          ...params,
                          holes: { ...params.holes, edgeMax: v === null ? null : Math.max(10, v) },
                        })
                      }
                    />
                  </div>
                )}

                {!params.holes.independentCornerHoles ? (
                  <HoleSpecEditor
                    title="Quy cách tất cả lỗ đột"
                    mode="rect"
                    value={params.holes.bodyHole}
                    onChange={(spec) =>
                      onChange({
                        ...params,
                        holes: { ...params.holes, bodyHole: spec, cornerHole: { ...spec } },
                      })
                    }
                  />
                ) : (
                  <div className="space-y-2">
                    <HoleSpecEditor
                      title="4 Lỗ góc"
                      mode="rect"
                      value={params.holes.cornerHole}
                      disabled={params.holes.skipCornerHoles}
                      onChange={(cornerHole) =>
                        onChange({ ...params, holes: { ...params.holes, cornerHole } })
                      }
                    />
                    <HoleSpecEditor
                      title="Các lỗ thân"
                      mode="rect"
                      value={params.holes.bodyHole}
                      onChange={(bodyHole) =>
                        onChange({ ...params, holes: { ...params.holes, bodyHole } })
                      }
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
                    <span className="font-medium text-slate-700">Tách riêng 4 lỗ góc</span>
                    <input
                      type="checkbox"
                      checked={params.holes.independentCornerHoles}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        onChange({
                          ...params,
                          holes: {
                            ...params.holes,
                            independentCornerHoles: checked,
                            cornerHole: checked
                              ? { ...params.holes.cornerHole }
                              : { ...params.holes.bodyHole },
                          },
                        });
                      }}
                      className="h-4 w-4 accent-sky-700"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
                    <span className="font-medium text-slate-700">Bỏ 4 lỗ góc</span>
                    <input
                      type="checkbox"
                      checked={params.holes.skipCornerHoles}
                      onChange={(e) =>
                        onChange({
                          ...params,
                          holes: { ...params.holes, skipCornerHoles: e.target.checked },
                        })
                      }
                      className="h-4 w-4 accent-sky-700"
                    />
                  </label>
                </div>
              </>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">Gia Công</span>
                <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, rivet: { ...params.rivet, mode: 'weld' } })}
                    className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
                      params.rivet.mode === 'weld'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Hàn
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, rivet: { ...params.rivet, mode: 'rivet' } })}
                    className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
                      params.rivet.mode === 'rivet'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tán đinh
                  </button>
                </div>
              </div>

              {params.rivet.mode === 'rivet' && (
                <div className="grid grid-cols-2 gap-2">
                  <NumberInput
                    label="Đường kính lỗ tán"
                    value={params.rivet.diameter}
                    min={2}
                    max={16}
                    suffix="mm"
                    onChange={(v) =>
                      v !== null &&
                      onChange({ ...params, rivet: { ...params.rivet, diameter: Math.max(2, v) } })
                    }
                  />
                  <NumberInput
                    label="Bước tối đa"
                    value={params.rivet.maxStep}
                    min={30}
                    max={150}
                    suffix="mm"
                    onChange={(v) =>
                      v !== null &&
                      onChange({ ...params, rivet: { ...params.rivet, maxStep: Math.max(30, v) } })
                    }
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* =================================================================== */}
      {/* TẦNG 2 — ACCORDION 2 (MẶC ĐỊNH THU GỌN): CHIA MODULE L & GIA CÔNG   */}
      {/* =================================================================== */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <button
          type="button"
          onClick={() => setOpenFabSection((o) => !o)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
        >
          <span className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
            {openFabSection ? (
              <ChevronDown className="h-3.5 w-3.5 text-sky-700" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            )}
            Chia module L & Gia công
          </span>
          <span className="truncate rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
            {fabAccordionSummary}
          </span>
        </button>

        {openFabSection && (
          <div className="space-y-2.5 border-t border-slate-100 p-3">
            {/* Chia mảnh chiều L */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">Chia module chiều L</span>
                <span className="text-[10px] text-slate-500">
                  L ống {formatCleanNumber(params.L)} · L lọt lòng {formatCleanNumber(dims.L_in)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="grid flex-1 grid-cols-4 gap-1">
                  {[
                    { n: 1, label: 'Nguyên' },
                    { n: 2, label: 'Chia 2' },
                    { n: 3, label: 'Chia 3' },
                    { n: 4, label: 'Chia 4' },
                  ].map((opt) => {
                    const active = splitPlan.count === opt.n;
                    return (
                      <button
                        key={opt.n}
                        type="button"
                        onClick={() => setModuleCount(opt.n)}
                        className={`rounded-md border px-1 py-1 text-[11px] font-semibold transition-all ${
                          active
                            ? 'border-sky-700 bg-sky-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="w-12">
                  <NumericDraftInput
                    value={splitPlan.count}
                    min={1}
                    max={12}
                    integer
                    ariaLabel="Số đoạn chia chiều L"
                    onCommit={(v) => v !== null && setModuleCount(v)}
                    className="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1 text-center text-xs font-medium tabular-nums focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>

              {splitPlan.isSplit && (
                <div className="mt-2 space-y-1.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {splitPlan.nominalDuctLengths.map((nomLen, idx) => {
                      const isLast = idx === splitPlan.count - 1;
                      return (
                        <div key={idx}>
                          <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                            Ống Đ{idx + 1} {isLast ? '(tự cân)' : ''}
                          </span>
                          {isLast ? (
                            <div className="rounded border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-medium tabular-nums text-slate-700">
                              {formatCleanNumber(nomLen, 1)}
                            </div>
                          ) : (
                            <NumericDraftInput
                              value={nomLen}
                              min={40}
                              max={Math.max(40, params.L - 40)}
                              ariaLabel={`Chiều dài đoạn ống ${idx + 1}`}
                              onCommit={(v) => v !== null && updateCustomDuctSegLength(idx, v)}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-sky-600 focus:outline-none"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {splitPlan.offsetNote && (
                    <p className="rounded-md border border-sky-200 bg-sky-50/80 px-2 py-1 text-[10.5px] leading-snug text-sky-900">
                      {splitPlan.offsetNote}
                    </p>
                  )}

                  {moduleSplit.customLengths.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...params,
                          moduleSplit: { count: splitPlan.count, customLengths: [] },
                        })
                      }
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Đặt lại chia đều {splitPlan.count} đoạn
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Đảo Cạnh phủ / Cạnh lọt lòng */}
            <button
              type="button"
              onClick={() => onChange({ ...params, swapOuterBars: !params.swapOuterBars })}
              className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <span className="inline-flex items-center gap-1.5">
                <ArrowLeftRight className="h-3.5 w-3.5 text-sky-700" />
                Ghép 4 thanh:
              </span>
              <strong className="text-sky-800">
                {params.swapOuterBars
                  ? '2 Ngắn cạnh phủ – 2 Dài lọt lòng'
                  : '2 Dài cạnh phủ – 2 Ngắn lọt lòng'}
              </strong>
            </button>

            {/* Bù trừ tay & Tim lỗ */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <NumberInput
                  label="Bù trừ lắp ghép"
                  value={params.customOffset}
                  placeholder={`${defaultOffset >= 0 ? `+${defaultOffset}` : defaultOffset}`}
                  suffix="mm"
                  allowEmpty
                  onChange={(v) => onChange({ ...params, customOffset: v })}
                />
                {params.customOffset !== null && (
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, customOffset: null })}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Mặc định ({defaultOffset >= 0 ? `+${defaultOffset}` : defaultOffset})
                  </button>
                )}
              </div>
              <div>
                <NumberInput
                  label="Tim lỗ từ mép ngoài"
                  value={params.holeEdgeOffset}
                  placeholder={`${defaultHoleEdge}`}
                  suffix="mm"
                  allowEmpty
                  min={3}
                  max={Math.max(10, effB - 3)}
                  onChange={(v) => onChange({ ...params, holeEdgeOffset: v })}
                />
                {params.holeEdgeOffset !== null && (
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, holeEdgeOffset: null })}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Mặc định ({defaultHoleEdge} mm)
                  </button>
                )}
              </div>
            </div>

            {/* Khấu Chấn 1.0 × 2.0 mm */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
              <label className="flex cursor-pointer items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Khấu Chấn tại đường chấn</span>
                <input
                  type="checkbox"
                  checked={bendNotch.enabled}
                  onChange={(e) =>
                    onChange({
                      ...params,
                      bendNotch: { ...bendNotch, enabled: e.target.checked },
                    })
                  }
                  className="h-4 w-4 accent-sky-700"
                />
              </label>
              {bendNotch.enabled && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <NumberInput
                    label="Rộng miệng V"
                    value={bendNotch.width}
                    min={0.4}
                    max={6}
                    suffix="mm"
                    onChange={(v) =>
                      v !== null &&
                      onChange({ ...params, bendNotch: { ...bendNotch, width: Math.max(0.4, v) } })
                    }
                  />
                  <NumberInput
                    label="Sâu mũi V"
                    value={bendNotch.depth}
                    min={0.5}
                    max={8}
                    suffix="mm"
                    onChange={(v) =>
                      v !== null &&
                      onChange({ ...params, bendNotch: { ...bendNotch, depth: Math.max(0.5, v) } })
                    }
                  />
                </div>
              )}
            </div>

            {/* Khắc số 1 nét font txt.shx (layer MARK cho DXF lẻ) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">Khắc Số Mục</span>
                <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[10.5px]">
                  {(
                    [
                      { v: null, label: 'Tự động' },
                      { v: true, label: 'Bật' },
                      { v: false, label: 'Tắt' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={String(opt.v)}
                      type="button"
                      onClick={() =>
                        onChange({ ...params, mark: { ...markCfg, enabled: opt.v } })
                      }
                      className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                        markCfg.enabled === opt.v
                          ? 'bg-sky-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {markCfg.enabled !== false && (
                <div className="mt-2">
                  <NumberInput
                    label="Chiều cao số khắc (5–10 mm)"
                    value={markCfg.height}
                    placeholder={`Tự động ${autoMarkH} mm`}
                    min={5}
                    max={10}
                    allowEmpty
                    suffix="mm"
                    onChange={(v) =>
                      onChange({ ...params, mark: { ...markCfg, height: v } })
                    }
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
