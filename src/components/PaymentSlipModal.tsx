import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import type { PaymentSlip } from '../types';
import { loadPaymentSlip } from '../utils/cloud';
import { downloadPaymentSlipPdf } from '../utils/paymentSlipPdf';
import { PaymentSlipSheet } from './PaymentSlipSheet';
import { ScrollLock } from './ScrollLock';

const SHEET_PX = 560; // 148mm at 96dpi, rounded up

interface Props {
  salaryPaymentId: string;
  onClose: () => void;
  onToast?: (message: string) => void;
}

/** Preview of one payment slip with Print and Download PDF. */
export const PaymentSlipModal: React.FC<Props> = ({ salaryPaymentId, onClose, onToast }) => {
  const [slip, setSlip] = useState<PaymentSlip | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [printHost, setPrintHost] = useState<HTMLElement | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let live = true;
    setSlip(null);
    setError('');
    loadPaymentSlip(salaryPaymentId)
      .then((s) => { if (live) setSlip(s); })
      .catch((err) => { if (live) setError(err?.message || 'Could not load the payment slip.'); });
    return () => { live = false; };
  }, [salaryPaymentId]);

  useEffect(() => {
    const host = document.createElement('div');
    host.id = 'print-root';
    document.body.appendChild(host);
    setPrintHost(host);
    return () => { host.remove(); };
  }, []);

  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 32) / SHEET_PX));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handlePrint = useCallback(() => {
    const pageStyle = document.createElement('style');
    pageStyle.textContent = '@page { size: A5 portrait; margin: 0; }';
    document.head.appendChild(pageStyle);
    document.body.classList.add('print-single');
    const cleanup = () => {
      document.body.classList.remove('print-single');
      pageStyle.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
  }, []);

  useEffect(() => () => { document.body.classList.remove('print-single'); }, []);

  const handleDownload = async () => {
    if (!slip || downloading) return;
    setDownloading(true);
    try {
      await downloadPaymentSlipPdf(slip);
    } catch (err: any) {
      onToast?.(err?.message || 'Could not create the PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const btn = 'h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50';

  return (
    <>
      <div className="no-print fixed inset-0 z-[90] flex items-center justify-center p-2 sm:p-6 bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Payment slip" data-pace-route={`payment-slip/${salaryPaymentId}`}>
        <ScrollLock />
        <div className="bg-slate-100 dark:bg-slate-900 w-full max-w-[640px] max-h-full rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
          <div className="px-4 sm:px-5 py-3 bg-surface border-b border-slate-200/80 dark:border-slate-700/80 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-ink truncate">Payment Slip{slip ? ` · ${slip.slipNo}` : ''}</h2>
              {slip && <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{slip.data.employee.name}</p>}
            </div>
            <button type="button" disabled={!slip} onClick={handlePrint} className={`${btn} bg-primary hover:bg-primary-hover text-on-primary`}>
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button type="button" disabled={!slip || downloading} onClick={() => void handleDownload()} className={`${btn} border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-ink`}>
              <Download className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" /> {downloading ? 'Preparing…' : 'PDF'}
            </button>
            <button type="button" onClick={onClose} className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-auto p-3 sm:p-5 flex justify-center">
            {error ? (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 font-medium">{error}</div>
            ) : !slip ? (
              <div className="p-10 text-xs text-slate-500 dark:text-slate-400">Preparing payment slip…</div>
            ) : (
              <div style={{ zoom }}>
                <PaymentSlipSheet slip={slip} />
              </div>
            )}
          </div>
        </div>
      </div>
      {slip && printHost && createPortal(<PaymentSlipSheet slip={slip} />, printHost)}
    </>
  );
};
