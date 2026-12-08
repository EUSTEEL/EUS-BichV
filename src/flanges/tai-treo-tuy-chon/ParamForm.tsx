import React from 'react';
import { CircleDot, CircleOff, RotateCcw } from 'lucide-react';
import { HoleSpecEditor } from '../../core/components/HoleSpecEditor';
import { NumberInput } from '../../core/components/NumberInput';
import { ThicknessPicker } from '../../core/components/ThicknessPicker';
import { ValidationBanner } from '../../core/components/ValidationBanner';
import { formatCleanNumber } from '../../core/holeDistribution';
import type { FlangeParamFormProps, TaiTreoTuyChonParams } from '../../core/types';

export const TaiTreoTuyChonParamForm: React.FC<FlangeParamFormProps<TaiTreoTuyChonParams>> = ({
  params,
  computed,
  onChange,
}) => {
  const isU = params.baseShape === 'u';
  const defaultKc = Number((params.L1 / 2).toFixed(1));
  const holesOn = params.holesEnabled !== false;
  const tr = params.tailRivets;

  return (
    <div className="space-y-2.5">
      <ValidationBanner messages={computed.messages} />

      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          1. Dáng nền & Kích thước Tai Treo tùy chọn
        </h3>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...params, baseShape: 'v' })}
            className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
              !isU
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Dáng V (chữ L)
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...params, baseShape: 'u' })}
            className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
              isU
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Dáng U (chữ U)
          </button>
        </div>

        <div className={`grid gap-2 ${isU ? 'grid-cols-2' : 'grid-cols-3'}`}>
          <NumberInput
            label="Phần lỗ (L1)"
            value={params.L1}
            min={10}
            max={300}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L1: Math.max(10, v) })}
          />
          <NumberInput
            label={isU ? 'Cổ giữa (L2)' : 'Cánh ôm (L2)'}
            value={params.L2}
            min={isU ? 2 : 10}
            max={300}
            suffix="mm"
            onChange={(v) => v !== null && onChange({ ...params, L2: Math.max(isU ? 2 : 10, v) })}
          />
          {isU && (
            <NumberInput
              label="Cánh ôm (L3)"
              value={params.L3}
              min={10}
              max={300}
              suffix="mm"
              onChange={(v) => v !== null && onChange({ ...params, L3: Math.max(10, v) })}
            />
          )}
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
      </section>

      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          2. Lỗ đinh tán cánh ôm thân ống
        </h3>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="mb-1 text-[10.5px] font-semibold text-slate-600">Đường kính (Ø)</div>
            <div className="mb-1 flex gap-1">
              {[5, 6, 7].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onChange({ ...params, tailRivets: { ...tr, diameter: d } })}
                  className={`flex-1 rounded border py-1 text-[11px] font-medium ${
                    Math.abs(tr.diameter - d) < 1e-4
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  D{d}
                </button>
              ))}
            </div>
            <NumberInput
              label="Ø tự do"
              value={tr.diameter}
              min={2}
              max={20}
              suffix="mm"
              onChange={(v) => v !== null && onChange({ ...params, tailRivets: { ...tr, diameter: v } })}
            />
          </div>

          <div>
            <div className="mb-1 text-[10.5px] font-semibold text-slate-600">Số lỗ (&gt;= 2)</div>
            <div className="mb-1 flex gap-1">
              {[2, 3, 4].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onChange({ ...params, tailRivets: { ...tr, count: c } })}
                  className={`flex-1 rounded border py-1 text-[11px] font-medium ${
                    tr.count === c
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <NumberInput
              label="Số lượng"
              value={tr.count}
              min={2}
              max={12}
              integer
              onChange={(v) =>
                v !== null && onChange({ ...params, tailRivets: { ...tr, count: Math.max(2, v) } })
              }
            />
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={tr.symmetricWidth}
            onChange={(e) =>
              onChange({
                ...params,
                tailRivets: {
                  ...tr,
                  symmetricWidth: e.target.checked,
                  edgeRight: e.target.checked ? tr.edgeLeft : tr.edgeRight,
                },
              })
            }
            className="accent-sky-600"
          />
          Khoảng cách mép trái/phải đối xứng (W)
        </label>

        <div className={`grid gap-2 ${tr.symmetricWidth ? 'grid-cols-1' : 'grid-cols-2'}`}>
          <NumberInput
            label={tr.symmetricWidth ? 'Cách 2 mép chiều W' : 'Cách mép trái'}
            value={tr.edgeLeft}
            min={1}
            max={150}
            suffix="mm"
            onChange={(v) =>
              v !== null &&
              onChange({
                ...params,
                tailRivets: {
                  ...tr,
                  edgeLeft: v,
                  edgeRight: tr.symmetricWidth ? v : tr.edgeRight,
                },
              })
            }
          />
          {!tr.symmetricWidth && (
            <NumberInput
              label="Cách mép phải"
              value={tr.edgeRight}
              min={1}
              max={150}
              suffix="mm"
              onChange={(v) =>
                v !== null && onChange({ ...params, tailRivets: { ...tr, edgeRight: v } })
              }
            />
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ ...params, tailRivets: { ...tr, lengthAnchor: 'from-end' } })}
            className={`rounded border py-1 text-[11px] font-medium ${
              tr.lengthAnchor === 'from-end'
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            Từ mép đầu cánh
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...params, tailRivets: { ...tr, lengthAnchor: 'from-bend' } })}
            className={`rounded border py-1 text-[11px] font-medium ${
              tr.lengthAnchor === 'from-bend'
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            Từ đường chấn
          </button>
        </div>

        <NumberInput
          label="Khoảng cách dọc cánh ôm"
          value={tr.lengthOffset}
          min={2}
          max={300}
          suffix="mm"
          onChange={(v) =>
            v !== null && onChange({ ...params, tailRivets: { ...tr, lengthOffset: v } })
          }
        />
      </section>

      <section className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          3. Lỗ treo tyren (trên L1)
        </h3>

        <button
          type="button"
          onClick={() => onChange({ ...params, holesEnabled: !holesOn })}
          className={`flex w-full items-center justify-between rounded-xl border-2 px-3 py-2 text-left transition-all ${
            holesOn
              ? 'border-sky-600 bg-sky-50 text-sky-950'
              : 'border-amber-400 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {holesOn ? (
              <CircleDot className="h-4.5 w-4.5 text-sky-700" />
            ) : (
              <CircleOff className="h-4.5 w-4.5 text-amber-700" />
            )}
            <span className="text-xs font-semibold">
              {holesOn ? 'ĐỘT LỖ TREO: ĐANG BẬT' : 'KHÔNG ĐỘT LỖ TREO'}
            </span>
          </div>
        </button>

        {holesOn && (
          <>
            <div>
              <NumberInput
                label="Cách đỉnh lỗ treo (kc_dinh)"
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
