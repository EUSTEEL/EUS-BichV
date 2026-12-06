import React from 'react';
import { OVAL_PRESETS } from '../holeDistribution';
import type { HoleSpec } from '../types';
import { NumericDraftInput } from './NumericDraftInput';

interface HoleSpecEditorProps {
  title: string;
  value: HoleSpec;
  mode: 'rect' | 'circular';
  disabled?: boolean;
  onChange: (next: HoleSpec) => void;
}

export const HoleSpecEditor: React.FC<HoleSpecEditorProps> = ({
  title,
  value,
  mode,
  disabled = false,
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

      {isOval ? (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1">
            {OVAL_PRESETS.map((p) => {
              const active =
                Math.abs(value.ovalWidth - p.ovalWidth) < 1e-6 &&
                Math.abs(value.ovalLength - p.ovalLength) < 1e-6;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onChange({ ...value, ovalWidth: p.ovalWidth, ovalLength: p.ovalLength })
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
          <div className="grid grid-cols-3 gap-1.5">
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
                    onChange({ ...value, ovalLength: Math.max(value.ovalWidth, l) });
                  }
                }}
                ariaLabel={`${title} dài oval`}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold tabular-nums focus:border-sky-600 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-[10px] text-slate-500">Hướng rãnh</span>
              {mode === 'rect' ? (
                <select
                  value={value.ovalOrientation ?? 'along'}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      ovalOrientation: e.target.value as 'along' | 'across',
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs font-medium focus:border-sky-600 focus:outline-none"
                >
                  <option value="along">Dọc cạnh</option>
                  <option value="across">Ngang cạnh</option>
                </select>
              ) : (
                <select
                  value={value.circularOvalOrientation ?? 'tangential'}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      circularOvalOrientation: e.target.value as 'tangential' | 'radial',
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs font-medium focus:border-sky-600 focus:outline-none"
                >
                  <option value="tangential">Tiếp tuyến</option>
                  <option value="radial">Hướng tâm</option>
                </select>
              )}
            </label>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          {[4, 8, 10, 12, 14].map((d) => {
            const active = Math.abs(value.diameter - d) < 1e-6;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onChange({ ...value, diameter: d })}
                className={`rounded border px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                  active
                    ? 'border-sky-700 bg-sky-50 text-sky-800'
                    : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                }`}
              >
                D{d}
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
