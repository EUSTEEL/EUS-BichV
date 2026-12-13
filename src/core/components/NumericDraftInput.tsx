import React, { useEffect, useState } from 'react';

export interface NumericDraftInputProps {
  value: number | null;
  onCommit: (val: number | null) => void;
  onLiveValid?: (val: number) => void;
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
  className?: string;
  ariaLabel?: string;
}

function formatCommitted(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '';
  return String(val);
}

/**
 * Ô nhập số dùng chuỗi nháp (draft string):
 * - Cho phép xóa trắng, gõ dấu âm/thập phân tự do không bị nhảy con trỏ hay khóa phím.
 * - Chỉ parse và lưu giá trị hợp lệ khi bấm Enter hoặc rời ô (onBlur).
 * - Tùy chọn onLiveValid giúp cập nhật bản vẽ trực tiếp khi số đang gõ đã nằm trong vùng hợp lệ.
 * - Bấm Escape để hoàn tác về giá trị đã lưu trước đó.
 */
export const NumericDraftInput: React.FC<NumericDraftInputProps> = ({
  value,
  onCommit,
  onLiveValid,
  allowEmpty = false,
  min,
  max,
  integer = false,
  placeholder,
  disabled = false,
  autoFocus = false,
  onCancel,
  className = '',
  ariaLabel,
}) => {
  const [draft, setDraft] = useState<string>(() => formatCommitted(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatCommitted(value));
    }
  }, [value, focused]);

  const commitDraft = () => {
    const trimmed = draft.trim().replace(/,/g, '.');
    if (trimmed === '') {
      if (allowEmpty) {
        setDraft('');
        if (value !== null) onCommit(null);
      } else {
        setDraft(formatCommitted(value));
      }
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatCommitted(value));
      return;
    }

    let next = integer ? Math.round(parsed) : parsed;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;

    setDraft(formatCommitted(next));
    if (value === null || Math.abs(next - value) > 1e-9) {
      onCommit(next);
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      autoFocus={autoFocus}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      onFocus={(e) => {
        setFocused(true);
        if (autoFocus) {
          e.currentTarget.select();
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (onLiveValid) {
          const trimmed = raw.trim().replace(/,/g, '.');
          if (trimmed !== '' && !trimmed.endsWith('.')) {
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed)) {
              const cand = integer ? Math.round(parsed) : parsed;
              const minOk = min === undefined || cand >= min;
              const maxOk = max === undefined || cand <= max;
              if (minOk && maxOk) {
                onLiveValid(cand);
              }
            }
          }
        }
      }}
      onBlur={() => {
        setFocused(false);
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(formatCommitted(value));
          setFocused(false);
          onCancel?.();
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};
