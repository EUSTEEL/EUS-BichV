import React from 'react';
import { OVAL_PRESETS, type OvalPreset } from '../holeDistribution';
import type { HoleSpec } from '../types';
import { NumericDraftInput } from './NumericDraftInput';

interface HoleSpecEditorProps {
  title: string;
  value: HoleSpec;
  mode?: 'rect' | 'circular' | 'accessory';
  disabled?: boolean;
  ovalPresets?: OvalPreset[];
  roundPresets?: Array<{ id: string; label: string; diameter: number }>;
  quickSmallRoundSizes?: number[];
  onChange: (next: HoleSpec) => void;
}

const FALLBACK_ROUND = [
  { id: '8', label: 'Ø8', diameter: 8 },
  { id: '10', label: 'Ø10', diameter: 10 },
  { id: '12', label: 'Ø12', diameter: 12 },
  { id: '14', label: 'Ø14', diameter: 14 },
];

export const HoleSpecEditor: React.FC<HoleSpecEditorProps> = ({
  title,
  value,
  disabled = false,
  ovalPresets = OVAL_PRESETS,
  roundPresets = FALLBACK_ROUND,
  quickSmallRoundSizes,
  onChange,
}) => {
  const isOval = value.shape === 'oval';

  return (
    <div
      className={`rounded-lg border p-2.5 transition-opacity ${
        disabled
          ? 'pointer-events-none border-slate-200 bg-slate-50 opacity-50'
          : 'border-slate-200 bg-slate-50/70'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{title}</span>
        {/* Luôn đặt Oval bên trái, Tròn bên phải */}
        <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => onChange({ ...value, shape: 'oval' })}
            className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
              isOval ? 'bg-sky-700 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Oval
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...value, shape: 'round' })}
            className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
              !isOval ? 'bg-sky-700 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tròn
          </button>
        </div>
      </div>

      {quickSmallRoundSizes && quickSmallRoundSizes.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1 rounded border border-emerald-200 bg-emerald-50/70 px-2 py-1">
          <span className="mr-1 text-[10px] font-bold text-emerald-800">Lỗ nhỏ nhanh:</span>
          {quickSmallRoundSizes.map((d) => {
            const active = value.shape === 'round' && Math.abs(value.diameter - d) < 1e-6;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onChange({ ...value, shape: 'round', diameter: d })}
                className={`rounded border px-2 py-0.5 text-[10.5px] font-bold tabular-nums transition-colors ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                Ø{d}
              </button>
            );
          })}
        </div>
      )}

      {isOval ? (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1">
            {ovalPresets.map((p) => {
              const active =
                Math.abs(value.ovalWidth - p.ovalWidth) < 1e-6 &&
                Math.abs(value.ovalLength - p.ovalLength) < 1e-6;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...value,
                      ovalWidth: p.ovalWidth,
                      ovalLength: p.ovalLength,
                      ovalOrientation: 'along',
                    })
                  }
                  className={`rounded border px-1.5 py-1 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'border-sky-700 bg-sky-50 text-sky-800'
                      : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          {/* Đã bỏ hoàn toàn dropdown Hướng rãnh — lỗ Oval luôn dọc thanh phôi (hoặc ngang W trên tai treo) */}
          <div className="grid grid-cols-2 gap-1.5">
            <label className="block">
              <span className="mb-0.5 block text-[10px] text-slate-500">Rộng (mm)</span>
              <NumericDraftInput
                value={value.ovalWidth}
                min={2}
                max={40}
                onCommit={(w) => {
                  if (w !== null) {
                    onChange({
                      ...value,
                      ovalWidth: w,
                      ovalLength: Math.max(w, value.ovalLength),
                      ovalOrientation: 'along',
                    });
                  }
                }}
                ariaLabel={`${title} rộng oval`}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-sky-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-[10px] text-slate-500">Dài (mm)</span>
              <NumericDraftInput
                value={value.ovalLength}
                min={value.ovalWidth}
                max={80}
                onCommit={(l) => {
                  if (l !== null) {
                    onChange({
                      ...value,
                      ovalLength: Math.max(value.ovalWidth, l),
                      ovalOrientation: 'along',
                    });
                  }
                }}
                ariaLabel={`${title} dài oval`}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-sky-600 focus:outline-none"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {roundPresets.map((rp) => {
            const active = Math.abs(value.diameter - rp.diameter) < 1e-6;
            return (
              <button
                key={rp.id}
                type="button"
                onClick={() => onChange({ ...value, diameter: rp.diameter })}
                className={`rounded border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                  active
                    ? 'border-sky-700 bg-sky-50 text-sky-800'
                    : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                }`}
              >
                {rp.label}
              </button>
            );
          })}
          <div className="relative ml-auto w-20">
            <NumericDraftInput
              value={value.diameter}
              min={1}
              max={60}
              onCommit={(v) => {
                if (v !== null) onChange({ ...value, diameter: v });
              }}
              ariaLabel={`${title} đường kính`}
              className="w-full rounded border border-slate-300 bg-white py-1 pl-2 pr-6 text-xs font-semibold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
            />
            <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
              mm
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
