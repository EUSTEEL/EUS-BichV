import React from 'react';
import { ArrowLeftRight, CircleDot, CircleOff, RotateCcw } from 'lucide-react';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumberInput } from './NumberInput';
import { NumericDraftInput } from './NumericDraftInput';
import { ThicknessPicker } from './ThicknessPicker';
import { ValidationBanner } from './ValidationBanner';
import { formatCleanNumber } from '../holeDistribution';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
  DUCT_TYPE_LABELS,
  getDefaultAssemblyOffset,
  getDefaultHoleEdgeOffset,
  isV80x30Spec,
  resolveModuleSegmentLengths,
  WING_PRESETS,
} from '../thicknessGeometry';
import { getAutoMarkHeight } from '../txtFontVector';
import type { BichUParams, BichVParams, ComputedFlangeResult, DuctType } from '../types';

interface RectFlangeParamFieldsProps<T extends BichVParams> {
  isUFlange: boolean;
  params: T;
  computed: ComputedFlangeResult;
  onChange: (next: T) => void;
}

const DUCT_OPTIONS: DuctType[] = ['normal', 'EI-30', 'EI-45', 'EI-60', 'EI-120'];

export function RectFlangeParamFields<T extends BichVParams>({
  isUFlange,
  params,
  computed,
  onChange,
}: RectFlangeParamFieldsProps<T>): React.ReactElement {
  const flangeType = isUFlange ? 'bich-u-vuong' : 'bich-v-vuong';
  const isV80x30 = !isUFlange && isV80x30Spec(params.wingA, params.wingB);
  const hideDuctTypeSelector = isUFlange || isV80x30;

  const defaultOffset = getDefaultAssemblyOffset(
    flangeType,
    params.ductType,
    params.orientation,
    params.wingA,
    params.wingB,
  );
  const defaultHoleEdge = getDefaultHoleEdgeOffset(
    flangeType,
    params.wingA,
    params.wingB,
    params.ductType,
    params.orientation,
  );

  const uParams = params as unknown as BichUParams;
  const bendNotch = params.bendNotch ?? DEFAULT_BEND_NOTCH;
  const markCfg = params.mark ?? DEFAULT_MARK_CONFIG;
  const moduleSplit = params.moduleSplit ?? DEFAULT_MODULE_SPLIT;
  const L_CAD = Number(computed.summary.metrics.L_CAD ?? params.L);
  const segLengths = resolveModuleSegmentLengths(L_CAD, moduleSplit);
  const autoMarkH = getAutoMarkHeight(params.wingA);

  const setModuleCount = (nextCount: number) => {
    const c = Math.max(1, Math.min(12, Math.round(nextCount)));
    onChange({
      ...params,
      moduleSplit: { count: c, customLengths: [] },
    });
  };

  const updateCustomSegLength = (idx: number, val: number) => {
    const nextLens = [...segLengths];
    nextLens[idx] = val;
    onChange({
      ...params,
      moduleSplit: { count: segLengths.length, customLengths: nextLens.slice(0, -1) },
    });
  };

  return (
    <div className="space-y-3.5">
      <ValidationBanner messages={computed.messages} />

      {/* 1. Kích thước ống & Chiều quay */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500">
          1. Kích thước ống & Chiều quay
        </h3>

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

        {/* Quay Ngoài bên trái, Quay Trong bên phải */}
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...params, orientation: 'outward' })}
            className={`rounded-lg border px-2.5 py-2 text-xs font-bold transition-all ${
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
            className={`rounded-lg border px-2.5 py-2 text-xs font-bold transition-all ${
              params.orientation === 'inward'
                ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Quay Trong
          </button>
        </div>

        {!hideDuctTypeSelector && (
          <div className="mt-2.5">
            <span className="mb-1 block text-[11px] font-medium text-slate-600">
              Phân loại ống
            </span>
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
          </div>
        )}

        <div className="mt-2.5 grid grid-cols-2 gap-2">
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
              max={Math.max(10, params.wingB - 3)}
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

        <button
          type="button"
          onClick={() => onChange({ ...params, swapOuterBars: !params.swapOuterBars })}
          className="mt-2.5 flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <span className="inline-flex items-center gap-1.5">
            <ArrowLeftRight className="h-3.5 w-3.5 text-sky-700" />
            Ghép 4 thanh:
          </span>
          <strong className="text-sky-800">
            {params.swapOuterBars ? '2 Ngắn phủ bì – 2 Dài lọt lòng' : '2 Dài phủ bì – 2 Ngắn lọt lòng'}
          </strong>
        </button>
      </section>

      {/* 2. Quy cách cánh V / U & Độ dày tôn */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          2. Quy cách {isUFlange ? 'cánh U (A×B×G)' : 'cánh V (A×B)'} & Tôn
        </h3>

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
                className={`rounded-md border px-1.5 py-1.5 text-xs font-semibold tabular-nums transition-all ${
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
              v !== null && onChange({ ...params, wingB: Math.max(10, v), holeEdgeOffset: null })
            }
          />
          {isUFlange && (
            <NumberInput
              label="Gờ ngoài (G)"
              value={uParams.lipG}
              min={4}
              max={60}
              suffix="mm"
              onChange={(v) => v !== null && onChange({ ...params, lipG: Math.max(0, v) } as T)}
            />
          )}
        </div>

        {isUFlange && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <span className="mb-1.5 block text-[11px] font-semibold text-slate-700">
              Kiểu 4 góc gờ bẻ G
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChange({ ...params, closedCorners: false } as T)}
                className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-all ${
                  !uParams.closedCorners
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                Hở 4 góc (Mặc định)
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...params, closedCorners: true } as T)}
                className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-all ${
                  uParams.closedCorners
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                Kín 4 góc
              </button>
            </div>
          </div>
        )}

        <ThicknessPicker
          value={params.thickness}
          onChange={(thickness) => onChange({ ...params, thickness })}
        />
      </section>

      {/* 3. Lỗ đột & Liên kết */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          3. Lỗ đột & Liên kết
        </h3>

        <button
          type="button"
          onClick={() =>
            onChange({
              ...params,
              holes: { ...params.holes, enabled: !params.holes.enabled },
            })
          }
          className={`flex w-full items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-left transition-all ${
            params.holes.enabled
              ? 'border-sky-600 bg-sky-50 text-sky-950 hover:bg-sky-100/80'
              : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100/70'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {params.holes.enabled ? (
              <CircleDot className="h-5 w-5 text-sky-700" />
            ) : (
              <CircleOff className="h-5 w-5 text-amber-700" />
            )}
            <div>
              <div className="text-xs font-extrabold tracking-tight">
                {params.holes.enabled ? 'ĐỘT LỖ: ĐANG BẬT' : 'KHÔNG ĐỘT LỖ (ĐANG TẮT)'}
              </div>
              <div className="text-[11px] opacity-80">
                {params.holes.enabled ? 'Bấm để tắt toàn bộ lỗ' : 'Bấm để bật lại lỗ đột'}
              </div>
            </div>
          </div>
          <span
            className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              params.holes.enabled ? 'bg-sky-700' : 'bg-slate-400'
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                params.holes.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        {params.holes.enabled && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChange({ ...params, holes: { ...params.holes, mode: 'standard' } })
                }
                className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-all ${
                  params.holes.mode === 'standard'
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Tiêu chuẩn (&lt;150)
              </button>
              <button
                type="button"
                onClick={() =>
                  onChange({ ...params, holes: { ...params.holes, mode: 'custom' } })
                }
                className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-all ${
                  params.holes.mode === 'custom'
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Theo yêu cầu
              </button>
            </div>

            {params.holes.mode === 'custom' && (
              <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-sky-200 bg-sky-50/60 p-2">
                <NumberInput
                  label="Bước lỗ"
                  value={params.holes.customStep}
                  min={15}
                  max={400}
                  suffix="mm"
                  onChange={(v) =>
                    v !== null &&
                    onChange({
                      ...params,
                      holes: { ...params.holes, customStep: Math.max(15, v) },
                    })
                  }
                />
                <NumberInput
                  label="Mép Min"
                  value={params.holes.edgeMin}
                  min={5}
                  max={300}
                  suffix="mm"
                  onChange={(v) =>
                    v !== null &&
                    onChange({ ...params, holes: { ...params.holes, edgeMin: Math.max(5, v) } })
                  }
                />
                <NumberInput
                  label="Mép Max"
                  value={params.holes.edgeMax}
                  min={10}
                  max={400}
                  suffix="mm"
                  onChange={(v) =>
                    v !== null &&
                    onChange({ ...params, holes: { ...params.holes, edgeMax: Math.max(10, v) } })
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
                <span className="font-medium text-slate-700">
                  Tách riêng 4 lỗ góc độc lập với lỗ thân
                </span>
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
            <span className="text-xs font-semibold text-slate-800">Liên kết</span>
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
      </section>

      {/* 4. Chia mảnh (Module chiều L), Dấu chấn V & Khắc số MARK */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          4. Chia mảnh chiều L & Gia công CNC
        </h3>

        {/* Chia mảnh chiều L (2 thanh cạnh W luôn giữ nguyên) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">Chia mảnh (Module chiều L)</span>
            <span className="text-[10px] text-slate-500">Tổng {formatCleanNumber(L_CAD)} mm</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="grid flex-1 grid-cols-4 gap-1">
              {[
                { n: 1, label: 'Nguyên (1)' },
                { n: 2, label: 'Chia 2' },
                { n: 3, label: 'Chia 3' },
                { n: 4, label: 'Chia 4' },
              ].map((opt) => {
                const active = segLengths.length === opt.n;
                return (
                  <button
                    key={opt.n}
                    type="button"
                    onClick={() => setModuleCount(opt.n)}
                    className={`rounded-md border px-1.5 py-1 text-[11px] font-semibold transition-all ${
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
            <div className="w-14">
              <NumericDraftInput
                value={segLengths.length}
                min={1}
                max={12}
                integer
                ariaLabel="Số đoạn chia chiều L"
                onCommit={(v) => v !== null && setModuleCount(v)}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-center text-xs font-bold tabular-nums focus:border-sky-600 focus:outline-none"
              />
            </div>
          </div>

          {segLengths.length > 1 && (
            <div className="mt-2 space-y-1.5">
              <div className="grid grid-cols-3 gap-1.5">
                {segLengths.map((len, idx) => {
                  const isLast = idx === segLengths.length - 1;
                  return (
                    <div key={idx}>
                      <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                        Đoạn {idx + 1} {isLast ? '(tự cân)' : ''}
                      </span>
                      {isLast ? (
                        <div className="rounded border border-slate-200 bg-slate-100 px-2 py-1 text-xs font-bold tabular-nums text-slate-700">
                          {formatCleanNumber(len, 1)} mm
                        </div>
                      ) : (
                        <NumericDraftInput
                          value={len}
                          min={40}
                          max={Math.max(40, L_CAD - 40)}
                          ariaLabel={`Chiều dài đoạn ${idx + 1}`}
                          onCommit={(v) => v !== null && updateCustomSegLength(idx, v)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-sky-600 focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              {moduleSplit.customLengths.length > 0 && (
                <button
                  type="button"
                  onClick={() => setModuleCount(segLengths.length)}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                >
                  <RotateCcw className="h-2.5 w-2.5" /> Chia đều {segLengths.length} đoạn
                </button>
              )}
            </div>
          )}
        </div>

        {/* Dấu chấn chữ V 1.0 × 2.0 mm */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
          <label className="flex cursor-pointer items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">Dấu chấn V tại đường chấn</span>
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

        {/* Khắc số 1 nét font txt.shx (layer MARK) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">Khắc số phôi (MARK)</span>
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
      </section>
    </div>
  );
}
