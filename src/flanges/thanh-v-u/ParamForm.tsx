import React from 'react';
import { NumberInput } from '../../core/components/NumberInput';
import { BAR_U_PRESETS, BAR_V_PRESETS } from '../../core/standaloneBarBase';
import type { FlangeParamFormProps, ThanhVUParams } from '../../core/types';

export const ThanhVUParamForm: React.FC<FlangeParamFormProps<ThanhVUParams>> = ({
  params,
  onChange,
}) => {
  const isU = params.barShape === 'u';

  return (
    <div className="space-y-3 text-xs text-slate-200">
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChange({ ...params, barShape: 'v' })}
          className={`rounded border py-1.5 font-medium ${
            !isU
              ? 'border-sky-400 bg-sky-600 text-white'
              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
          }`}
        >
          Thanh V (A×B)
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...params, barShape: 'u' })}
          className={`rounded border py-1.5 font-medium ${
            isU
              ? 'border-sky-400 bg-sky-600 text-white'
              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
          }`}
        >
          Thanh U (A×B×G)
        </button>
      </div>

      {!isU ? (
        <div className="grid grid-cols-4 gap-1">
          {BAR_V_PRESETS.map((p) => {
            const active = params.wingA === p.wingA && params.wingB === p.wingB;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ ...params, wingA: p.wingA, wingB: p.wingB })}
                className={`rounded border py-1 text-[11px] font-medium ${
                  active
                    ? 'border-sky-400 bg-sky-600 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                }`}
              >
                {p.id}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1">
          {BAR_U_PRESETS.map((p) => {
            const active =
              params.wingA === p.wingA && params.wingB === p.wingB && params.lipG === p.lipG;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  onChange({ ...params, wingA: p.wingA, wingB: p.wingB, lipG: p.lipG })
                }
                className={`rounded border py-1 text-[11px] font-medium ${
                  active
                    ? 'border-sky-400 bg-sky-600 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <NumberInput
          label="Chiều dài L"
          suffix="mm"
          min={40}
          max={12000}
          value={params.L}
          onChange={(L) => L !== null && onChange({ ...params, L })}
        />
        <NumberInput
          label="Độ Dày"
          suffix="mm"
          min={0.5}
          max={20}
          value={params.thickness}
          onChange={(thickness) => thickness !== null && onChange({ ...params, thickness })}
        />
      </div>

      <div className={`grid gap-2 ${isU ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <NumberInput
          label="Cánh A"
          suffix="mm"
          min={15}
          max={200}
          value={params.wingA}
          onChange={(wingA) => wingA !== null && onChange({ ...params, wingA })}
        />
        <NumberInput
          label="Cánh B"
          suffix="mm"
          min={15}
          max={200}
          value={params.wingB}
          onChange={(wingB) => wingB !== null && onChange({ ...params, wingB })}
        />
        {isU && (
          <NumberInput
            label="Gờ G"
            suffix="mm"
            min={4}
            max={100}
            value={params.lipG}
            onChange={(lipG) => lipG !== null && onChange({ ...params, lipG })}
          />
        )}
      </div>
    </div>
  );
};
