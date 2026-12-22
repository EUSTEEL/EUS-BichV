import React, { useEffect, useState } from 'react';
import { type OvalPreset, formatCleanNumber } from '../holeDistribution';
import type { HoleSpec } from '../types';
import { NumericDraftInput } from './NumericDraftInput';

interface HoleSpecEditorProps {
  title: string;
  value: HoleSpec;
  mode?: 'rect' | 'circular' | 'accessory';
  disabled?: boolean;
  theme?: 'light' | 'dark';
  /** Chuẩn nhà máy cho nút Tiêu chuẩn EUS (mặc định 10×14 mm) */
  eusStandardOval?: { width: number; length: number };
  /** @deprecated Giữ prop tương thích ngược */
  ovalPresets?: OvalPreset[];
  /** @deprecated Giữ prop tương thích ngược */
  roundPresets?: Array<{ id: string; label: string; diameter: number }>;
  quickSmallRoundSizes?: number[];
  selectedShape?: 'oval' | 'round' | null;
  sizeSelected?: boolean;
  compact?: boolean;
  onSelectShape?: (shape: 'oval' | 'round') => void;
  onChange: (next: HoleSpec, source?: 'preset' | 'manual' | 'shape') => void;
}

export const HoleSpecEditor: React.FC<HoleSpecEditorProps> = ({
  title,
  value,
  disabled = false,
  theme = 'light',
  eusStandardOval = { width: 10, length: 14 },
  quickSmallRoundSizes,
  selectedShape,
  sizeSelected,
  compact = false,
  onSelectShape,
  onChange,
}) => {
  const [customOvalMode, setCustomOvalMode] = useState(false);

  const effectiveShape = selectedShape !== undefined ? selectedShape : value.shape;
  const effectiveSizeSelected = sizeSelected ?? true;
  const dark = theme === 'dark';

  useEffect(() => {
    if (effectiveShape !== 'oval') {
      setCustomOvalMode(false);
    }
  }, [effectiveShape]);

  const matchesEusDims =
    effectiveSizeSelected &&
    effectiveShape === 'oval' &&
    Math.abs(value.ovalWidth - eusStandardOval.width) < 1e-6 &&
    Math.abs(value.ovalLength - eusStandardOval.length) < 1e-6;
  const isEusActive = !customOvalMode && matchesEusDims;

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
    setCustomOvalMode(shape === 'oval');
    if (onSelectShape) {
      onSelectShape(shape);
    } else {
      onChange({ ...value, shape }, 'shape');
    }
  };

  return (
    <div className={`rounded-lg border transition-opacity ${compact ? 'p-2' : 'p-2.5'} ${cardCls}`}>
      {title && (
        <div className={`${compact ? 'mb-1.5' : 'mb-2'} flex items-center justify-between gap-2`}>
          <span className={`text-xs font-semibold ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
            {title}
          </span>
        </div>
      )}

      {/* 3 kiểu lỗ đột: Tiêu chuẩn EUS | Oval | Tròn */}
      <div className="mb-2 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => {
            setCustomOvalMode(false);
            onChange(
              {
                ...value,
                shape: 'oval',
                ovalWidth: eusStandardOval.width,
                ovalLength: eusStandardOval.length,
                ovalOrientation: 'along',
              },
              'preset',
            );
          }}
          className={`rounded border px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
            isEusActive
              ? 'border-sky-400 bg-sky-600 text-white'
              : dark
                ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
          }`}
        >
          Tiêu chuẩn EUS
        </button>
        <button
          type="button"
          onClick={() => handleShapeClick('oval')}
          className={`rounded border px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
            effectiveShape === 'oval' && !isEusActive
              ? 'border-sky-400 bg-sky-600 text-white'
              : dark
                ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
          }`}
        >
          Oval
        </button>
        <button
          type="button"
          onClick={() => handleShapeClick('round')}
          className={`rounded border px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
            effectiveShape === 'round'
              ? 'border-sky-400 bg-sky-600 text-white'
              : dark
                ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
          }`}
        >
          Tròn
        </button>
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
          Chọn Tiêu chuẩn EUS (Oval {formatCleanNumber(eusStandardOval.width)}×
          {formatCleanNumber(eusStandardOval.length)}), Oval hoặc Tròn.
        </p>
      ) : isEusActive ? (
        <div
          className={`rounded border px-2 py-1 text-[11px] font-medium ${
            dark
              ? 'border-sky-500/35 bg-sky-950/35 text-sky-200'
              : 'border-sky-200 bg-sky-50 text-sky-800'
          }`}
        >
          Chuẩn nhà máy: Oval {formatCleanNumber(eusStandardOval.width)}×
          {formatCleanNumber(eusStandardOval.length)} mm
        </div>
      ) : effectiveShape === 'oval' ? (
        <div className="grid grid-cols-2 gap-1.5">
          <label className="block">
            <span className={`mb-0.5 block text-[10px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
              Rộng (mm)
            </span>
            <NumericDraftInput
              value={effectiveSizeSelected ? value.ovalWidth : null}
              allowEmpty
              min={2}
              max={40}
              placeholder="Nhập rộng"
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
              allowEmpty
              min={2}
              max={80}
              placeholder="Nhập dài"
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
      ) : (
        <div className="relative">
          <label className="block">
            <span className={`mb-0.5 block text-[10px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
              Đường kính D (mm)
            </span>
            <div className="relative">
              <NumericDraftInput
                value={effectiveSizeSelected ? value.diameter : null}
                allowEmpty
                min={2}
                max={60}
                placeholder="Nhập đường kính D"
                onCommit={(v) => {
                  if (v !== null) {
                    onChange({ ...value, shape: 'round', diameter: v }, 'manual');
                  }
                }}
                ariaLabel={`${title} đường kính`}
                className={`${inputCls} pr-8`}
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
                mm
              </span>
            </div>
          </label>
        </div>
      )}
    </div>
  );
};

