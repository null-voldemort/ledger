import React from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { ScrollLock } from './ScrollLock';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  isDestructive = true,
  onConfirm,
  onCancel,
  children,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div role="alertdialog" aria-modal="true" data-pace-stealth="true" aria-label={title} className="bg-surface w-full max-w-sm rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 p-6 space-y-4">
        <div className="flex items-start gap-3.5">
          <span className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${
            isDestructive
              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
              : 'bg-primary/10 dark:bg-primary/15 text-primary'
          }`}>
            {isDestructive ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-ink">{title}</h3>
            <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-1">{message}</p>
          </div>
        </div>
        {children}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-surface dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-10 px-5 text-xs font-semibold rounded-xl transition-colors ${
              isDestructive
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-primary hover:bg-primary-hover text-on-primary'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
