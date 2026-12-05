import React from 'react';
import { THICKNESS_PRESETS } from '../thicknessGeometry';

interface ThicknessPickerProps {
  value: number;
  onChange: (next: number) => void;
}

export const ThicknessPicker: React.FC<ThicknessPickerProps> = ({ value, onChange }) => {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-600">Độ dày tôn (t)</span>
        <span className="text-[10px] text-slate-400">Chuẩn 1.5 – 5 mm</span>
      </div>
      <div className="flex items-center gap-1.5">
        <div className="grid flex-1 grid-cols-5 gap-1">
          {THICKNESS_PRESETS.map((preset) => {
            const active = Math.abs(value - preset) < 1e-6;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onChange(preset)}
                className={`rounded-md border px-1.5 py-1.5 text-xs font-semibold tabular-nums transition-all ${
                  active
                    ? 'border-sky-700 bg-sky-700 text-white shadow-xs'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                {preset}
              </button>
            );
          })}
        </div>
        <div className="relative w-20">
          <input
            type="number"
            min={0.5}
            max={12}
            step={0.1}
            value={value}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) onChange(v);
            }}
            aria-label="Độ dày tôn tự do (mm)"
            className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-2 pr-7 text-xs font-semibold text-slate-900 tabular-nums focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
          />
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
            mm
          </span>
        </div>
      </div>
    </div>
  );
};
