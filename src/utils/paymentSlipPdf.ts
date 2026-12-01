import type { PaymentSlip } from '../types';
import logoUrl from '../logo/logo-statement.png';
import { describeSlip, slipMoney } from './paymentSlip';

type RGB = [number, number, number];
const INK: RGB = [27, 42, 78];
const GREEN: RGB = [47, 143, 58];
const MUTED: RGB = [91, 102, 120];
const LINE: RGB = [213, 219, 228];
const AMBER: RGB = [180, 83, 9];
const WHITE: RGB = [255, 255, 255];

const PX_PER_MM = 12; // canvas resolution for non-Latin text
// jsPDF's built-in fonts cover Latin-1 only. Anything else (Bengali names, notes) is drawn by the browser
// onto a canvas, which shapes Bengali correctly, and placed as an image.
const NEEDS_CANVAS = /[^\u0000-ÿ–—‘’“”•]/;

async function loadLogo(): Promise<string | null> {
  try {
    const blob = await fetch(logoUrl).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('logo'))));
    return await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

interface TextOpts { size?: number; bold?: boolean; color?: RGB; align?: 'left' | 'right' | 'center'; maxW?: number }

export async function createPaymentSlipPdf(slip: PaymentSlip): Promise<{ blob: Blob; fileName: string }> {
  const [{ default: jsPDF }, logo] = await Promise.all([import('jspdf'), loadLogo()]);
  const v = describeSlip(slip);
  const d = slip.data;
  const isVoid = slip.status === 'void';

  try {
    await Promise.all([document.fonts.load('400 16px Fustat'), document.fonts.load('700 16px Fustat'), document.fonts.load('400 16px Kalpurush'), document.fonts.load('700 16px Kalpurush')]);
  } catch { /* fall back to system fonts */ }

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5', compress: true });
  const W = 148;
  const MX = 10;
  const CW = W - MX * 2;
  const PT = 0.3528; // mm per point

  const text = (str: string, x: number, y: number, o: TextOpts = {}) => {
    const size = o.size ?? 9;
    const color = o.color ?? INK;
    const align = o.align ?? 'left';
    const bold = o.bold ?? false;
    const s = String(str ?? '');
    if (!s) return;
    if (!NEEDS_CANVAS.test(s)) {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      doc.setTextColor(color[0], color[1], color[2]);
      let out = s;
      if (o.maxW && doc.getTextWidth(out) > o.maxW) {
        while (out.length > 1 && doc.getTextWidth(`${out}...`) > o.maxW) out = out.slice(0, -1);
        out = `${out}...`;
      }
      doc.text(out, x, y, { align });
      return;
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const fontPx = size * PT * PX_PER_MM;
    const font = `${bold ? 700 : 400} ${fontPx}px Fustat, Kalpurush, system-ui, sans-serif`;
    ctx.font = font;
    let wMm = ctx.measureText(s).width / PX_PER_MM;
    let scale = 1;
    if (o.maxW && wMm > o.maxW) { scale = o.maxW / wMm; wMm = o.maxW; }
    const hMm = size * PT * 1.5;
    canvas.width = Math.max(1, Math.ceil(wMm * PX_PER_MM));
    canvas.height = Math.max(1, Math.ceil(hMm * PX_PER_MM));
    const c2 = canvas.getContext('2d')!;
    c2.scale(scale, 1);
    c2.font = font;
    c2.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
    c2.textBaseline = 'alphabetic';
    c2.fillText(s, 0, canvas.height * 0.72);
    const left = align === 'right' ? x - wMm : align === 'center' ? x - wMm / 2 : x;
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', left, y - hMm * 0.72, wMm, hMm);
  };

  const fill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]);
  const stroke = (c: RGB, w = 0.2) => { doc.setDrawColor(c[0], c[1], c[2]); doc.setLineWidth(w); };

  // Header
  if (logo) doc.addImage(logo, 'PNG', MX, 9.5, 12.5, 13);
  text('PACE IT', MX + 15, 16.5, { size: 17, bold: true });
  text('Solution For Technology', MX + 15, 20.8, { size: 7, color: MUTED });
  text('SALARY PAYMENT SLIP', W - MX, 14, { size: 11, bold: true, align: 'right' });
  text(slip.slipNo, W - MX, 18.8, { size: 8.5, bold: true, color: GREEN, align: 'right' });
  text(`Issued ${v.issued}`, W - MX, 22.6, { size: 7.5, color: MUTED, align: 'right' });
  fill(GREEN);
  doc.rect(MX, 26, CW, 0.9, 'F');

  const COL = (CW - 6) / 2;
  const rows = (title: string, items: [string, string][], x: number, y: number, strongLast = false): number => {
    text(title, x, y, { size: 7.5, bold: true, color: GREEN });
    let cy = y + 1.2;
    items.forEach(([k, val], i) => {
      const strong = strongLast && i === items.length - 1;
      cy += 5.2;
      text(k, x, cy, { size: 8.5, bold: strong, color: strong ? INK : MUTED, maxW: COL * 0.58 });
      text(val, x + COL, cy, { size: 8.5, bold: strong, align: 'right', maxW: COL * 0.5 });
      stroke(LINE);
      doc.line(x, cy + 1.6, x + COL, cy + 1.6);
    });
    return cy + 1.6;
  };

  const y1 = 33;
  const a = rows('EMPLOYEE', v.person, MX, y1);
  const b = rows('PAYMENT', v.info, MX + COL + 6, y1);
  let y = Math.max(a, b) + 6;

  const earnings: [string, string][] = [...v.earnings.map((l): [string, string] => [l.label, slipMoney(l.paisa, 'BDT ')]), ['Gross', slipMoney(v.gross, 'BDT ')]];
  const deductions: [string, string][] = [
    ...(v.deductions.length ? v.deductions.map((l): [string, string] => [l.label, slipMoney(l.paisa, 'BDT ')]) : [['None', slipMoney(0, 'BDT ')] as [string, string]]),
    ['Total deductions', slipMoney(v.totalDeductions, 'BDT ')],
  ];
  const e1 = rows('EARNINGS', earnings, MX, y, true);
  const e2 = rows('DEDUCTIONS', deductions, MX + COL + 6, y, true);
  y = Math.max(e1, e2) + 6;

  // Net paid
  fill(INK);
  doc.roundedRect(MX, y, CW, 11, 1.5, 1.5, 'F');
  text('NET AMOUNT PAID', MX + 4, y + 6.9, { size: 9, bold: true, color: WHITE });
  text(slipMoney(d.netPaidPaisa, 'BDT '), W - MX - 4, y + 7.3, { size: 14, bold: true, color: WHITE, align: 'right' });
  y += 16;
  text(v.words, MX, y, { size: 7.8, color: MUTED, maxW: CW });
  y += 5;

  // Status
  const sc = v.partial ? AMBER : GREEN;
  stroke(sc, 0.3);
  doc.roundedRect(MX, y, CW, 9, 1.5, 1.5, 'S');
  text(v.statusText, MX + 3.5, y + 5.6, { size: 7.8, bold: true, color: sc, maxW: CW * 0.45 });
  text(`Paid this month ${slipMoney(d.monthPaidToDatePaisa, 'BDT ')}  |  Balance ${slipMoney(d.balanceAfterPaisa, 'BDT ')}`, W - MX - 3.5, y + 5.6, { size: 7.5, color: MUTED, align: 'right', maxW: CW * 0.55 });
  y += 13;

  if (d.notes) {
    text(`Note: ${d.notes}`, MX, y, { size: 7.8, color: MUTED, maxW: CW });
    y += 5;
  }

  // Signatures
  const sy = Math.max(y + 16, 160);
  stroke(INK, 0.3);
  doc.line(MX, sy, MX + 52, sy);
  doc.line(W - MX - 52, sy, W - MX, sy);
  text('Paid by', MX + 26, sy + 4.2, { size: 7.5, color: MUTED, align: 'center' });
  text(d.paidByName || '', MX + 26, sy + 8.4, { size: 8.5, bold: true, align: 'center', maxW: 52 });
  text('Received by', W - MX - 26, sy + 4.2, { size: 7.5, color: MUTED, align: 'center' });
  text(d.employee.name, W - MX - 26, sy + 8.4, { size: 8.5, bold: true, align: 'center', maxW: 52 });

  // Footer
  stroke(LINE);
  doc.line(MX, 196, W - MX, 196);
  text(`Computer-generated slip | ${slip.slipNo} | rev ${slip.revision} | check code ${v.integrity}${isVoid ? ` | VOIDED ${slip.voidedAt.slice(0, 10)}` : ''}`, W / 2, 200.5, { size: 6.5, color: MUTED, align: 'center' });

  if (isVoid) {
    doc.saveGraphicsState();
    doc.setGState(new (doc as any).GState({ opacity: 0.16 }));
    doc.setTextColor(220, 38, 38);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(80);
    doc.text('VOID', W / 2, 115, { align: 'center', angle: 28 });
    doc.restoreGraphicsState();
  }

  return { blob: doc.output('blob'), fileName: v.fileName };
}

export async function downloadPaymentSlipPdf(slip: PaymentSlip): Promise<void> {
  const { blob, fileName } = await createPaymentSlipPdf(slip);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
