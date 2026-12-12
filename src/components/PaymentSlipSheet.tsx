import React from 'react';
import type { PaymentSlip } from '../types';
import logo from '../logo/logo-statement.png';
import { describeSlip, slipMoney } from '../utils/paymentSlip';

const INK = '#1E293B';
const BRAND = '#345B36';
const ACCENT = '#059669';
const MUTED = '#64748B';
const LINE = '#E2E8F0';

/**
 * The payment slip as printed. All colours are inline so it always looks like paper
 * (dark mode must not recolour it) and prints identically to the on-screen preview.
 */
export const PaymentSlipSheet: React.FC<{ slip: PaymentSlip }> = ({ slip }) => {
  const d = slip.data;
  const v = describeSlip(slip);
  const isVoid = slip.status === 'void';

  const row = (label: string, value: string, strong = false) => (
    <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '1.6mm 0', borderBottom: `0.2mm solid ${LINE}`, fontSize: '3.3mm', fontWeight: strong ? 700 : 400 }}>
      <span style={{ color: strong ? INK : MUTED }}>{label}</span>
      <span style={{ color: INK, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{value}</span>
    </div>
  );

  return (
    <div
      className="slip-sheet"
      style={{ position: 'relative', background: '#fff', color: INK, padding: '10mm', fontFamily: "Fustat,'Kalpurush',system-ui,sans-serif", boxShadow: '0 2px 14px rgba(15,23,42,.18)' }}
    >
      {isVoid && (
        <div aria-hidden style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
          <span style={{ transform: 'rotate(-28deg)', fontSize: '26mm', fontWeight: 800, color: 'rgba(52,91,54,.16)', border: '1.2mm solid rgba(52,91,54,.16)', padding: '0 5mm', borderRadius: '4mm' }}>VOID</span>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '3mm' }}>
          <img src={logo} alt="" style={{ height: '13mm', width: 'auto' }} />
          <div>
            <div style={{ fontSize: '6mm', fontWeight: 800, letterSpacing: '.02em', lineHeight: 1 }}>PACE IT</div>
            <div style={{ fontSize: '2.6mm', color: MUTED, marginTop: '1mm' }}>Solution For Technology</div>
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '4.2mm', fontWeight: 800 }}>SALARY PAYMENT SLIP</div>
          <div style={{ fontSize: '3mm', color: BRAND, fontWeight: 700, marginTop: '.8mm' }}>{slip.slipNo}</div>
          <div style={{ fontSize: '2.7mm', color: MUTED }}>Issued {v.issued}</div>
        </div>
      </div>
      <div style={{ height: '0.9mm', background: BRAND, margin: '3.5mm 0 4mm' }} />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '6mm' }}>
        <div>
          <div style={{ fontSize: '2.8mm', fontWeight: 800, color: BRAND, letterSpacing: '.06em' }}>EMPLOYEE</div>
          {v.person.map(([k, val]) => row(k, val))}
        </div>
        <div>
          <div style={{ fontSize: '2.8mm', fontWeight: 800, color: BRAND, letterSpacing: '.06em' }}>PAYMENT</div>
          {v.info.map(([k, val]) => row(k, val))}
        </div>
      </div>

      <div style={{ marginTop: '5mm', display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '6mm' }}>
        <div>
          <div style={{ fontSize: '2.8mm', fontWeight: 800, color: BRAND, letterSpacing: '.06em' }}>EARNINGS</div>
          {v.earnings.map((l) => row(l.label, slipMoney(l.paisa)))}
          {row('Gross', slipMoney(v.gross), true)}
        </div>
        <div>
          <div style={{ fontSize: '2.8mm', fontWeight: 800, color: BRAND, letterSpacing: '.06em' }}>DEDUCTIONS</div>
          {v.deductions.length === 0 ? row('None', slipMoney(0)) : v.deductions.map((l) => row(l.label, slipMoney(l.paisa)))}
          {row('Total deductions', slipMoney(v.totalDeductions), true)}
        </div>
      </div>

      <div style={{ marginTop: '5mm', background: INK, color: '#fff', borderRadius: '2mm', padding: '3.2mm 4mm', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '3.4mm', fontWeight: 700 }}>NET AMOUNT PAID</span>
        <span style={{ fontSize: '6mm', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{slipMoney(d.netPaidPaisa)}</span>
      </div>
      <div style={{ fontSize: '3mm', color: MUTED, marginTop: '1.6mm', fontStyle: 'italic' }}>{v.words}</div>

      <div style={{ marginTop: '4mm', border: `0.3mm solid ${v.partial ? '#059669' : BRAND}`, borderRadius: '2mm', padding: '2.2mm 3.5mm', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '1mm 8px', fontSize: '3.1mm' }}>
        <span style={{ fontWeight: 800, color: v.partial ? ACCENT : BRAND, whiteSpace: 'nowrap' }}>{v.statusText}</span>
        <span style={{ color: MUTED }}>
          Paid this month: <b style={{ color: INK }}>{slipMoney(d.monthPaidToDatePaisa)}</b>
          {' · '}Balance due: <b style={{ color: v.partial ? ACCENT : INK }}>{slipMoney(d.balanceAfterPaisa)}</b>
        </span>
      </div>

      {d.notes && <div style={{ marginTop: '3.5mm', fontSize: '3mm', color: MUTED }}><b style={{ color: INK }}>Note: </b>{d.notes}</div>}

      <div style={{ marginTop: '12mm', display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '14mm', fontSize: '3mm', color: MUTED }}>
        <div style={{ borderTop: `0.3mm solid ${INK}`, paddingTop: '1.4mm', textAlign: 'center' }}>
          Paid by<div style={{ color: INK, fontWeight: 700 }}>{d.paidByName || ' '}</div>
        </div>
        <div style={{ borderTop: `0.3mm solid ${INK}`, paddingTop: '1.4mm', textAlign: 'center' }}>
          Received by<div style={{ color: INK, fontWeight: 700 }}>{d.employee.name}</div>
        </div>
      </div>

      <div style={{ marginTop: '5mm', fontSize: '2.4mm', color: MUTED, textAlign: 'center', borderTop: `0.2mm solid ${LINE}`, paddingTop: '2mm' }}>
        Computer-generated slip · {slip.slipNo} · rev {slip.revision} · check code {v.integrity}
        {isVoid && <> · VOIDED {slip.voidedAt.slice(0, 10)}</>}
      </div>
    </div>
  );
};
