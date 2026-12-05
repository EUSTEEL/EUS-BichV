import React from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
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
  const defaultTab = Number((params.rimWidth / 3).toFixed(2));

  const nearestDivisibleUp =
    params.segments > 1 ? Math.ceil(activeHoleCount / params.segments) * params.segments : activeHoleCount;
  const isNotDivisible =
    params.segments > 1 && activeHoleCount > 0 && activeHoleCount % params.segments !== 0;

  return (
    <div className="space-y-3.5">
      <ValidationBanner messages={computed.messages} />

      {/* 1. Kích thước vành phẳng */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            1. Kích thước Vành phẳng & Tôn
          </h3>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
            Chỉ xuất vành phẳng
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <NumberInput
            label="ĐK trong (D_in)"
            value={params.dIn}
            min={50}
            max={4000}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, dIn: Math.max(40, v) })}
          />
          <NumberInput
            label="Rộng vành (W)"
            value={params.rimWidth}
            min={15}
            max={250}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, rimWidth: Math.max(12, v) })}
          />
          <NumberInput
            label="ĐK ngoài (D_out)"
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

        <div className="grid grid-cols-2 gap-2">
          <div>
            <NumberInput
              label="Vòng chia lỗ (BCD)"
              value={params.bcd}
              placeholder={`Giữa vành Ø${formatCleanNumber(defaultBcd)}`}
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
                <RotateCcw className="h-2.5 w-2.5" /> Về giữa vành (Ø{formatCleanNumber(defaultBcd)})
              </button>
            )}
          </div>
          <div>
            <NumberInput
              label="Số lỗ bulong"
              value={params.holeCount}
              placeholder={`Gợi ý ${suggestedHoles} lỗ (<150mm)`}
              suffix="lỗ"
              allowEmpty
              min={0}
              max={120}
              onChange={(v) => onChange({ ...params, holeCount: v !== null ? Math.max(0, Math.round(v)) : null })}
            />
            {params.holeCount !== null && (
              <button
                type="button"
                onClick={() => onChange({ ...params, holeCount: null })}
                className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
              >
                <RotateCcw className="h-2.5 w-2.5" /> Gợi ý tự động ({suggestedHoles} lỗ)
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
            Đổi nhanh sang {nearestDivisibleUp} lỗ để ×{params.segments} mảnh giống hệt nhau
          </button>
        )}

        <ThicknessPicker
          value={params.thickness}
          onChange={(thickness) => onChange({ ...params, thickness })}
        />
      </section>

      {/* 2. Chia mảnh & Khớp nối Lego */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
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
                className={`rounded-lg border px-2 py-2 text-xs font-bold transition-all ${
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
              step={0.5}
              min={3}
              onChange={(v) => onChange({ ...params, legoTabWidth: v })}
            />
            <NumberInput
              label="Sâu mộng"
              value={params.legoTabDepth}
              placeholder={`${defaultTab}`}
              suffix="mm"
              allowEmpty
              step={0.5}
              min={3}
              onChange={(v) => onChange({ ...params, legoTabDepth: v })}
            />
            <NumberInput
              label="Khe hở laser"
              value={params.legoClearance}
              suffix="mm"
              step={0.05}
              min={0}
              max={2}
              onChange={(v) =>
                v !== null && onChange({ ...params, legoClearance: Math.max(0, v) })
              }
            />
          </div>
        )}
      </section>

      {/* 3. Quy cách lỗ bulong */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          3. Quy cách lỗ bulong (Tròn / Oval)
        </h3>
        <HoleSpecEditor
          title="Lỗ bulong vòng chia"
          mode="circular"
          value={params.holeSpec}
          onChange={(holeSpec) => onChange({ ...params, holeSpec })}
        />
      </section>
    </div>
  );
};
