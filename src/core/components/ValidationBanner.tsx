import React from 'react';
import { AlertCircle, AlertTriangle, Info } from 'lucide-react';
import type { ValidationMessage } from '../types';

interface ValidationBannerProps {
  messages: ValidationMessage[];
}

export const ValidationBanner: React.FC<ValidationBannerProps> = ({ messages }) => {
  if (messages.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {messages.map((msg) => {
        if (msg.severity === 'error') {
          return (
            <div
              key={msg.code + msg.message}
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 shadow-xs"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{msg.message}</span>
            </div>
          );
        }
        if (msg.severity === 'warning') {
          return (
            <div
              key={msg.code + msg.message}
              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{msg.message}</span>
            </div>
          );
        }
        return (
          <div
            key={msg.code + msg.message}
            className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
            <span>{msg.message}</span>
          </div>
        );
      })}
    </div>
  );
};
