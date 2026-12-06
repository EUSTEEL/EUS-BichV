import React from 'react';
import { NumericDraftInput } from './NumericDraftInput';

interface NumberInputProps {
  label: string;
  value: number | null;
  placeholder?: string;
  suffix?: string;
  min?: number;
  max?: number;
  integer?: boolean;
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
  integer = false,
  allowEmpty = false,
  disabled = false,
  hint,
  onChange,
}) => {
  return (
    <label className="block">
      <div className="mb-1 flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-slate-600">{label}</span>
        {hint && <span className="text-[10px] text-slate-400">{hint}</span>}
      </div>
      <div className="relative flex items-center">
        <NumericDraftInput
          value={value}
          onCommit={onChange}
          allowEmpty={allowEmpty}
          min={min}
          max={max}
          integer={integer}
          placeholder={placeholder}
          disabled={disabled}
          ariaLabel={label}
          className={`w-full rounded-md border border-slate-300 bg-white py-1.5 pl-2.5 text-sm font-medium text-slate-900 tabular-nums transition-colors focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20 disabled:bg-slate-100 disabled:text-slate-400 ${
            suffix ? 'pr-9' : 'pr-2.5'
          }`}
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
