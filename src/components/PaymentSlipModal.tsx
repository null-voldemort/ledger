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

  // Print copy lives in #print-root, a direct child of <body>, which the print stylesheet shows on its own.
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
    // Capture phase + stopImmediatePropagation: Escape closes only the slip, not the profile window behind it.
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
      <div className="no-print fixed inset-0 z-[90] flex items-center justify-center p-2 sm:p-6 bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Payment slip">
        <ScrollLock />
        <div className="bg-slate-100 w-full max-w-[640px] max-h-full rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-100 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-[#1b2a4e] truncate">Payment Slip{slip ? ` · ${slip.slipNo}` : ''}</h2>
              {slip && <p className="text-[11px] text-slate-500 truncate">{slip.data.employee.name}</p>}
            </div>
            <button type="button" disabled={!slip} onClick={handlePrint} className={`${btn} bg-[#1b2a4e] hover:bg-slate-800 text-white`}>
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button type="button" disabled={!slip || downloading} onClick={() => void handleDownload()} className={`${btn} border border-slate-200 bg-white hover:bg-slate-50 text-[#1b2a4e]`}>
              <Download className="w-3.5 h-3.5 text-rose-600" /> {downloading ? 'Preparing…' : 'PDF'}
            </button>
            <button type="button" onClick={onClose} className="w-8 h-8 rounded-full grid place-items-center text-slate-400 hover:bg-slate-100" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-auto p-3 sm:p-5 flex justify-center">
            {error ? (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700 font-medium">{error}</div>
            ) : !slip ? (
              <div className="p-10 text-xs text-slate-500">Preparing payment slip…</div>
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
