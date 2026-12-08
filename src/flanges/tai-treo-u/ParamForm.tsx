import React from 'react';
import { CircleDot, CircleOff, RotateCcw } from 'lucide-react';
import { HoleSpecEditor } from '../../core/components/HoleSpecEditor';
import { NumberInput } from '../../core/components/NumberInput';
import { ThicknessPicker } from '../../core/components/ThicknessPicker';
import { ValidationBanner } from '../../core/components/ValidationBanner';
import { formatCleanNumber } from '../../core/holeDistribution';
import type { FlangeParamFormProps, TaiTreoUParams } from '../../core/types';

export const TaiTreoUParamForm: React.FC<FlangeParamFormProps<TaiTreoUParams>> = ({
  params,
  computed,
  onChange,
}) => {
  const defaultKc = Number((params.L1 / 2).toFixed(1));
  const holesOn = params.holesEnabled !== false;

  return (
    <div className="space-y-2.5">
      <ValidationBanner messages={computed.messages} />

      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          1. Kích thước Tai treo U & Tôn
        </h3>

        <div className="grid grid-cols-2 gap-2">
          <NumberInput
            label="Phần lỗ (L1)"
            value={params.L1}
            min={10}
            max={300}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L1: Math.max(10, v) })}
          />
          <NumberInput
            label="Cổ giữa (L2)"
            value={params.L2}
            min={2}
            max={300}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L2: Math.max(2, v) })}
          />
          <NumberInput
            label="Đuôi hàn (L3)"
            value={params.L3}
            min={10}
            max={300}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L3: Math.max(10, v) })}
          />
          <NumberInput
            label="Rộng tai (W)"
            value={params.W}
            min={12}
            max={250}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, W: Math.max(12, v) })}
          />
        </div>

        <ThicknessPicker
          value={params.thickness}
          onChange={(thickness) => onChange({ ...params, thickness })}
        />

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
          Chuẩn Lisp <strong className="text-slate-800">TAITREOU</strong>: chấn 2 góc 90° dạng chữ
          U (⊂), bo đỉnh R5, vát đuôi hàn 5×5, Khấu Chấn 1×2 mm, không khắc MARK.
        </div>
      </section>

      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          2. Lỗ treo tyren
        </h3>

        <button
          type="button"
          onClick={() => onChange({ ...params, holesEnabled: !holesOn })}
          className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-2 text-left transition-all ${
            holesOn
              ? 'border-sky-600 bg-sky-50 text-sky-950 hover:bg-sky-100/80'
              : 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100/70'
          }`}
        >
          <div className="flex items-center gap-2">
            {holesOn ? (
              <CircleDot className="h-4.5 w-4.5 text-sky-700" />
            ) : (
              <CircleOff className="h-4.5 w-4.5 text-amber-700" />
            )}
            <span className="text-xs font-semibold">
              {holesOn ? 'ĐỘT LỖ: ĐANG BẬT' : 'KHÔNG ĐỘT LỖ'}
            </span>
          </div>
          <span
            className={`inline-flex h-5.5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${
              holesOn ? 'bg-sky-700' : 'bg-slate-400'
            }`}
          >
            <span
              className={`h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                holesOn ? 'translate-x-4.5' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        {holesOn && (
          <>
            <div>
              <NumberInput
                label="Khoảng cách tâm lỗ tới đỉnh (kc_dinh)"
                value={params.kcDinh}
                placeholder={`Mặc định ${formatCleanNumber(defaultKc)}`}
                allowEmpty
                min={5}
                max={Math.max(10, params.L1 - 4)}
                suffix="mm"
                onChange={(v) => onChange({ ...params, kcDinh: v })}
              />
              {params.kcDinh !== null && (
                <button
                  type="button"
                  onClick={() => onChange({ ...params, kcDinh: null })}
                  className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                >
                  <RotateCcw className="h-2.5 w-2.5" /> Mặc định L1/2 ({formatCleanNumber(defaultKc)} mm)
                </button>
              )}
            </div>

            <HoleSpecEditor
              title="Cỡ lỗ treo (mặc định Oval D10)"
              mode="accessory"
              value={params.holeSpec}
              onChange={(holeSpec) => onChange({ ...params, holeSpec })}
            />
          </>
        )}
      </section>
    </div>
  );
};
