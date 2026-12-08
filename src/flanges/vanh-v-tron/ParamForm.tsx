import React from 'react';
import { CircleDot, CircleOff, RotateCcw, Sparkles } from 'lucide-react';
import { HoleSpecEditor } from '../../core/components/HoleSpecEditor';
import { NumberInput } from '../../core/components/NumberInput';
import { ThicknessPicker } from '../../core/components/ThicknessPicker';
import { ValidationBanner } from '../../core/components/ValidationBanner';
import { formatCleanNumber } from '../../core/holeDistribution';
import type { FlangeParamFormProps, VanhVTronParams } from '../../core/types';
import { suggestCircularHoleCount } from './calculator';

export const VanhVTronParamForm: React.FC<FlangeParamFormProps<VanhVTronParams>> = ({
  params,
  computed,
  onChange,
}) => {
  const dOut = params.dIn + 2 * params.rimWidth;
  const defaultBcd = params.dIn + params.rimWidth;
  const activeBcd = params.bcd ?? defaultBcd;
  const suggestedHoles = suggestCircularHoleCount(activeBcd);
  const activeHoleCount = params.holeCount ?? suggestedHoles;
  const defaultTab = Number((params.rimWidth / 3).toFixed(1));
  const holesEnabled = params.holesEnabled !== false;

  const nearestDivisibleUp =
    params.segments > 1
      ? Math.ceil(activeHoleCount / params.segments) * params.segments
      : activeHoleCount;
  const isNotDivisible =
    holesEnabled &&
    params.segments > 1 &&
    activeHoleCount > 0 &&
    activeHoleCount % params.segments !== 0;

  return (
    <div className="space-y-3.5">
      <ValidationBanner messages={computed.messages} />

      {/* 1. Kích thước vành phẳng */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          1. Kích thước Vành phẳng & Tôn
        </h3>

        <div className="grid grid-cols-3 gap-2">
          <NumberInput
            label="ĐK trong"
            value={params.dIn}
            min={40}
            max={4000}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, dIn: Math.max(40, v) })}
          />
          <NumberInput
            label="Rộng vành"
            value={params.rimWidth}
            min={12}
            max={250}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, rimWidth: Math.max(12, v) })}
          />
          <NumberInput
            label="ĐK ngoài"
            value={dOut}
            min={params.dIn + 24}
            max={5000}
            suffix="mm"
            onChange={(v) => {
              if (v !== null && v > params.dIn + 20) {
                onChange({ ...params, rimWidth: (v - params.dIn) / 2 });
              }
            }}
          />
        </div>

        <ThicknessPicker
          value={params.thickness}
          onChange={(thickness) => onChange({ ...params, thickness })}
        />
      </section>

      {/* 2. Chia mảnh & Khớp nối Lego hình thang loe */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          2. Chia mảnh & Khớp nối Lego
        </h3>

        <div className="grid grid-cols-4 gap-1.5">
          {([1, 2, 3, 4] as const).map((seg) => {
            const active = params.segments === seg;
            return (
              <button
                key={seg}
                type="button"
                onClick={() => onChange({ ...params, segments: seg })}
                className={`rounded-lg border px-2 py-2 text-xs font-medium transition-all ${
                  active
                    ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {seg === 1 ? '1 mảnh' : `${seg} mảnh`}
              </button>
            );
          })}
        </div>

        {params.segments > 1 && (
          <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <NumberInput
              label="Rộng mộng"
              value={params.legoTabWidth}
              placeholder={`${defaultTab}`}
              suffix="mm"
              allowEmpty
              min={3}
              onChange={(v) => onChange({ ...params, legoTabWidth: v })}
            />
            <NumberInput
              label="Sâu mộng"
              value={params.legoTabDepth}
              placeholder={`${defaultTab}`}
              suffix="mm"
              allowEmpty
              min={3}
              onChange={(v) => onChange({ ...params, legoTabDepth: v })}
            />
            <NumberInput
              label="Khe hở"
              value={params.legoClearance}
              suffix="mm"
              min={0}
              max={2}
              onChange={(v) =>
                v !== null && onChange({ ...params, legoClearance: Math.max(0, v) })
              }
            />
          </div>
        )}
      </section>

      {/* 3. Lỗ đột trên vành */}
      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          3. Lỗ đột vòng tròn
        </h3>

        {/* Công tắc Bật / Tắt lỗ đột cỡ lớn */}
        <button
          type="button"
          onClick={() => onChange({ ...params, holesEnabled: !holesEnabled })}
          className={`flex w-full items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-left transition-all ${
            holesEnabled
              ? 'border-sky-600 bg-sky-50 text-sky-950 hover:bg-sky-100/80'
              : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100/70'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {holesEnabled ? (
              <CircleDot className="h-5 w-5 text-sky-700" />
            ) : (
              <CircleOff className="h-5 w-5 text-amber-700" />
            )}
            <div>
              <div className="text-xs font-semibold tracking-tight">
                {holesEnabled ? 'ĐỘT LỖ: ĐANG BẬT' : 'KHÔNG ĐỘT LỖ (ĐANG TẮT)'}
              </div>
              <div className="text-[11px] opacity-80">
                {holesEnabled
                  ? 'Bấm để tắt toàn bộ lỗ trên 3D, DXF & PDF'
                  : 'Bấm để bật lại lỗ đột'}
              </div>
            </div>
          </div>
          <span
            className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              holesEnabled ? 'bg-sky-700' : 'bg-slate-400'
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                holesEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        {holesEnabled && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <NumberInput
                  label="Đường kính vòng lỗ"
                  value={params.bcd}
                  placeholder={`Ø${formatCleanNumber(defaultBcd)}`}
                  suffix="mm"
                  allowEmpty
                  min={params.dIn + 6}
                  max={dOut - 6}
                  onChange={(v) => onChange({ ...params, bcd: v })}
                />
                {params.bcd !== null && (
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, bcd: null })}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Giữa vành (Ø{formatCleanNumber(defaultBcd)})
                  </button>
                )}
              </div>
              <div>
                <NumberInput
                  label="Số lỗ"
                  value={params.holeCount}
                  placeholder={`Gợi ý ${suggestedHoles}`}
                  suffix="lỗ"
                  allowEmpty
                  integer
                  min={0}
                  max={120}
                  onChange={(v) =>
                    onChange({ ...params, holeCount: v !== null ? Math.max(0, Math.round(v)) : null })
                  }
                />
                {params.holeCount !== null && (
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, holeCount: null })}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Gợi ý ({suggestedHoles} lỗ)
                  </button>
                )}
              </div>
            </div>

            {isNotDivisible && (
              <button
                type="button"
                onClick={() => onChange({ ...params, holeCount: nearestDivisibleUp })}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Đổi nhanh sang {nearestDivisibleUp} lỗ để ×{params.segments} mảnh giống nhau
              </button>
            )}

            <HoleSpecEditor
              title="Quy cách lỗ đột"
              mode="circular"
              value={params.holeSpec}
              onChange={(holeSpec) => onChange({ ...params, holeSpec })}
            />
          </>
        )}
      </section>

      {/* 4. Khắc số phôi 1 nét (Layer MARK) */}
      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          4. Khắc số phôi (Layer MARK)
        </h3>
        <div className="grid grid-cols-3 gap-1">
          {([
            { val: null, label: 'Tự động' },
            { val: true, label: 'Luôn bật' },
            { val: false, label: 'Tắt' },
          ] as const).map((opt) => {
            const cur = params.mark?.enabled ?? null;
            const active = cur === opt.val;
            return (
              <button
                key={String(opt.val)}
                type="button"
                onClick={() =>
                  onChange({
                    ...params,
                    mark: { enabled: opt.val, height: params.mark?.height ?? null },
                  })
                }
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-sky-700 bg-sky-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {(params.mark?.enabled ?? null) !== false && (
          <NumberInput
            label="Chiều cao chữ MARK"
            value={params.mark?.height ?? null}
            placeholder="Tự động 6–10"
            suffix="mm"
            allowEmpty
            min={5}
            max={10}
            onChange={(v) =>
              onChange({
                ...params,
                mark: {
                  enabled: params.mark?.enabled ?? null,
                  height: v !== null ? Math.max(5, Math.min(10, v)) : null,
                },
              })
            }
          />
        )}
      </section>
    </div>
  );
};
