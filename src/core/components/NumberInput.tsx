import React from 'react';

interface NumberInputProps {
  label: string;
  value: number | null;
  placeholder?: string;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  allowEmpty?: boolean;
  disabled?: boolean;
  hint?: string;
  onChange: (val: number | null) => void;
}

export const NumberInput: React.FC<NumberInputProps> = ({
  label,
  value,
  placeholder,
  suffix,
  min,
  max,
  step = 1,
  allowEmpty = false,
  disabled = false,
  hint,
  onChange,
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.trim();
    if (raw === '') {
      if (allowEmpty) onChange(null);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    onChange(parsed);
  };

  return (
    <label className="block">
      <div className="mb-1 flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-slate-600">{label}</span>
        {hint && <span className="text-[10px] text-slate-400">{hint}</span>}
      </div>
      <div className="relative flex items-center">
        <input
          type="number"
          value={value === null ? '' : value}
          placeholder={placeholder}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={handleChange}
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-900 tabular-nums transition-colors focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20 disabled:bg-slate-100 disabled:text-slate-400"
        />
        {suffix && (
          <span className="pointer-events-none absolute right-2.5 text-[11px] font-medium text-slate-400">
            {suffix}
          </span>
        )}
      </div>
    </label>
  );
};
