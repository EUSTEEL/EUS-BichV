import React, { Component } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  title?: string;
  description?: string;
  /** Khi giá trị này đổi, ErrorBoundary tự reset về trạng thái bình thường */
  resetKey?: string | number | boolean;
  /** Callback tùy chọn khi bấm "Đóng khung lỗi / Thử lại" (VD: đóng Modal đang lỗi) */
  onDismiss?: () => void;
  /** Dùng giao diện gọn cho khung 3D / Modal */
  compact?: boolean;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorName: string;
  errorMessage: string;
}

/**
 * ErrorBoundary chống trắng màn hình toàn App / Modal / 3D.
 * Giữ nguyên dữ liệu Vẽ Hàng Loạt trong state cha và cho phép thử lại ngay.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorName: '',
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const err = error instanceof Error ? error : new Error(String(error ?? 'Lỗi không xác định'));
    return {
      hasError: true,
      errorName: err.name || 'Error',
      errorMessage: err.message || 'Đã phát sinh lỗi khi hiển thị giao diện.',
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorName: '', errorMessage: '' });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorName: '', errorMessage: '' });
    this.props.onDismiss?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = 'Đã xảy ra lỗi hiển thị tạm thời',
      description = 'Dữ liệu đang làm trong Vẽ Hàng Loạt vẫn được giữ nguyên. Bấm nút bên dưới để đóng khung lỗi và tiếp tục.',
      compact = false,
    } = this.props;

    if (compact) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#0D1117] p-4 text-center text-slate-200">
          <div className="w-full max-w-md rounded-xl border border-red-500/50 bg-[#141920] p-4 shadow-2xl">
            <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full border border-red-500/40 bg-red-950/60 text-red-300">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h3 className="text-xs font-semibold text-white">{title}</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{description}</p>
            <div className="mt-2.5 rounded-md border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-left font-mono text-[10.5px] text-red-300 break-words">
              {this.state.errorName}: {this.state.errorMessage}
            </div>
            <button
              type="button"
              onClick={this.handleReset}
              className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đóng khung lỗi / Thử lại</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-[#0B0E14] p-6 text-slate-100">
        <div className="w-full max-w-lg rounded-2xl border border-red-500/50 bg-[#111720] p-6 text-center shadow-2xl">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-red-500/40 bg-red-950/60 text-red-300">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-white">{title}</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{description}</p>
          <div className="mt-3 rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-left font-mono text-[11px] text-red-300 break-words">
            {this.state.errorName}: {this.state.errorMessage}
          </div>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-sky-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đóng khung lỗi / Thử lại</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
