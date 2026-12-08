import React from 'react';
import { OVAL_PRESETS, type OvalPreset } from '../holeDistribution';
import type { HoleSpec } from '../types';
import { NumericDraftInput } from './NumericDraftInput';

interface HoleSpecEditorProps {
  title: string;
  value: HoleSpec;
  mode?: 'rect' | 'circular' | 'accessory';
  disabled?: boolean;
  theme?: 'light' | 'dark';
  ovalPresets?: OvalPreset[];
  roundPresets?: Array<{ id: string; label: string; diameter: number }>;
  quickSmallRoundSizes?: number[];
  selectedShape?: 'oval' | 'round' | null;
  sizeSelected?: boolean;
  onSelectShape?: (shape: 'oval' | 'round') => void;
  onChange: (next: HoleSpec, source?: 'preset' | 'manual' | 'shape') => void;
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
  theme = 'light',
  ovalPresets = OVAL_PRESETS,
  roundPresets = FALLBACK_ROUND,
  quickSmallRoundSizes,
  selectedShape,
  sizeSelected,
  onSelectShape,
  onChange,
}) => {
  const effectiveShape = selectedShape !== undefined ? selectedShape : value.shape;
  const effectiveSizeSelected = sizeSelected ?? true;
  const dark = theme === 'dark';

  const cardCls = dark
    ? disabled
      ? 'pointer-events-none border-slate-800 bg-[#0F141B] opacity-45'
      : 'border-slate-700/80 bg-[#0F141B]'
    : disabled
      ? 'pointer-events-none border-slate-200 bg-slate-50 opacity-50'
      : 'border-slate-200 bg-slate-50/70';

  const inputCls = dark
    ? 'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium tabular-nums text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none'
    : 'w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium tabular-nums placeholder:text-slate-400 focus:border-sky-600 focus:outline-none';

  const handleShapeClick = (shape: 'oval' | 'round') => {
    if (onSelectShape) {
      onSelectShape(shape);
    } else {
      onChange({ ...value, shape }, 'shape');
    }
  };

  return (
    <div className={`rounded-lg border p-2.5 transition-opacity ${cardCls}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
          {title}
        </span>
        {/* Luôn đặt Oval bên trái, Tròn bên phải */}
        <div
          className={`inline-flex rounded-md border p-0.5 text-[11px] ${
            dark ? 'border-slate-700 bg-slate-900' : 'border-slate-300 bg-white'
          }`}
        >
          <button
            type="button"
            onClick={() => handleShapeClick('oval')}
            className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
              effectiveShape === 'oval'
                ? 'bg-sky-600 text-white'
                : dark
                  ? 'text-slate-400 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Oval
          </button>
          <button
            type="button"
            onClick={() => handleShapeClick('round')}
            className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
              effectiveShape === 'round'
                ? 'bg-sky-600 text-white'
                : dark
                  ? 'text-slate-400 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tròn
          </button>
        </div>
      </div>

      {effectiveShape !== null && quickSmallRoundSizes && quickSmallRoundSizes.length > 0 && (
        <div
          className={`mb-2 flex flex-wrap items-center gap-1 rounded border px-2 py-1 ${
            dark
              ? 'border-emerald-500/40 bg-emerald-950/35'
              : 'border-emerald-200 bg-emerald-50/70'
          }`}
        >
          <span
            className={`mr-1 text-[10px] font-medium ${
              dark ? 'text-emerald-300' : 'text-emerald-800'
            }`}
          >
            Lỗ nhỏ nhanh:
          </span>
          {quickSmallRoundSizes.map((d) => {
            const active =
              effectiveSizeSelected &&
              value.shape === 'round' &&
              Math.abs(value.diameter - d) < 1e-6;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onChange({ ...value, shape: 'round', diameter: d }, 'preset')}
                className={`rounded border px-2 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors ${
                  active
                    ? 'border-emerald-500 bg-emerald-600 text-white'
                    : dark
                      ? 'border-emerald-600/50 bg-slate-900 text-emerald-300 hover:bg-emerald-900/50'
                      : 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                Ø{d}
              </button>
            );
          })}
        </div>
      )}

      {effectiveShape === null ? (
        <p className={`text-[11px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
          Chọn dạng lỗ Oval hoặc Tròn để chọn cỡ lỗ.
        </p>
      ) : effectiveShape === 'oval' ? (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1">
            {ovalPresets.map((p) => {
              const active =
                effectiveSizeSelected &&
                Math.abs(value.ovalWidth - p.ovalWidth) < 1e-6 &&
                Math.abs(value.ovalLength - p.ovalLength) < 1e-6;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onChange(
                      {
                        ...value,
                        shape: 'oval',
                        ovalWidth: p.ovalWidth,
                        ovalLength: p.ovalLength,
                        ovalOrientation: 'along',
                      },
                      'preset',
                    )
                  }
                  className={`rounded border px-1.5 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? dark
                        ? 'border-sky-400 bg-sky-900/60 text-sky-200'
                        : 'border-sky-700 bg-sky-50 text-sky-800'
                      : dark
                        ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <label className="block">
              <span className={`mb-0.5 block text-[10px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
                Rộng (mm)
              </span>
              <NumericDraftInput
                value={effectiveSizeSelected ? value.ovalWidth : null}
                min={2}
                max={40}
                placeholder={String(value.ovalWidth)}
                onCommit={(w) => {
                  if (w !== null) {
                    onChange(
                      {
                        ...value,
                        shape: 'oval',
                        ovalWidth: w,
                        ovalLength: Math.max(w, value.ovalLength),
                        ovalOrientation: 'along',
                      },
                      'manual',
                    );
                  }
                }}
                ariaLabel={`${title} rộng oval`}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className={`mb-0.5 block text-[10px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
                Dài (mm)
              </span>
              <NumericDraftInput
                value={effectiveSizeSelected ? value.ovalLength : null}
                min={value.ovalWidth}
                max={80}
                placeholder={String(value.ovalLength)}
                onCommit={(l) => {
                  if (l !== null) {
                    onChange(
                      {
                        ...value,
                        shape: 'oval',
                        ovalLength: Math.max(value.ovalWidth, l),
                        ovalOrientation: 'along',
                      },
                      'manual',
                    );
                  }
                }}
                ariaLabel={`${title} dài oval`}
                className={inputCls}
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {roundPresets.map((rp) => {
            const active =
              effectiveSizeSelected && Math.abs(value.diameter - rp.diameter) < 1e-6;
            return (
              <button
                key={rp.id}
                type="button"
                onClick={() =>
                  onChange({ ...value, shape: 'round', diameter: rp.diameter }, 'preset')
                }
                className={`rounded border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                  active
                    ? dark
                      ? 'border-sky-400 bg-sky-900/60 text-sky-200'
                      : 'border-sky-700 bg-sky-50 text-sky-800'
                    : dark
                      ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                      : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                }`}
              >
                {rp.label}
              </button>
            );
          })}
          <div className="relative ml-auto w-20">
            <NumericDraftInput
              value={effectiveSizeSelected ? value.diameter : null}
              min={1}
              max={60}
              placeholder="Ø"
              onCommit={(v) => {
                if (v !== null) {
                  onChange({ ...value, shape: 'round', diameter: v }, 'manual');
                }
              }}
              ariaLabel={`${title} đường kính`}
              className={`${inputCls} pr-6`}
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
