import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Calendar,
  Camera,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderLock,
  IdCard,
  Landmark,
  Mail,
  MapPin,
  Paperclip,
  Phone,
  ShieldAlert,
  Trash2,
  Upload,
  User,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Employee,
  EmployeeAdvance,
  EmployeeDocument,
  EmployeeDocumentCategory,
  EmployeeLoan,
  EmployeeSpendStat,
  LedgerTransaction,
  SalaryPayment,
} from '../types';
import { formatBDT } from '../utils/money';
import { formatShortDate } from '../utils/ledger';
import { ScrollLock } from './ScrollLock';
import { PaymentSlipModal } from './PaymentSlipModal';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ImageLightbox } from './ImageLightbox';
import {
  deleteEmployeeDocument,
  employeeDocumentFileUrl,
  loadEmployee,
  loadEmployeeDocuments,
  loadTransactions,
  updateEmployee,
  uploadEmployeeDocument,
  type TransactionPage,
} from '../utils/cloud';
import { appendModalHash, isPlainLeftClick, modalHash } from '../utils/appRoutes';
import type { LedgerView } from './Sidebar';

import { Select } from './Select';
interface Props {
  refreshKey?: number;
  employee: Employee | null;
  currentView?: LedgerView;
  initialTab?: 'vault' | 'vouchers' | 'salaries' | 'loans';
  initialSlipId?: string | null;
  routeSyncId?: number;
  stat?: EmployeeSpendStat;
  salaries: SalaryPayment[];
  loans: EmployeeLoan[];
  advances: EmployeeAdvance[];
  isAdmin: boolean;
  onClose: () => void;
  onEditEmployee: (emp: Employee) => void;
  onOpenTx: (tx: LedgerTransaction) => void;
  onOpenTxId: (id: string) => void;
  onChanged?: () => void;
  onToast?: (msg: string) => void;
}

const DOC_CATEGORIES: { id: EmployeeDocumentCategory; label: string }[] = [
  { id: 'photo', label: 'Staff Photo' },
  { id: 'nid_front', label: 'NID Front' },
  { id: 'nid_back', label: 'NID Back' },
  { id: 'passport', label: 'Passport' },
  { id: 'cv', label: 'CV / Resume' },
  { id: 'contract', label: 'Contract / Appointment' },
  { id: 'certificate', label: 'Certificate' },
  { id: 'other', label: 'Other Document' },
];

const CATEGORY_LABEL: Record<EmployeeDocumentCategory, string> = Object.fromEntries(
  DOC_CATEGORIES.map((c) => [c.id, c.label]),
) as Record<EmployeeDocumentCategory, string>;

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

function imageUrlToAvatarDataUrl(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const max = 320;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas error'));
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Could not load image for avatar.'));
    img.src = url;
  });
}

export const EmployeeProfileModal: React.FC<Props> = ({
  refreshKey = 0,
  employee,
  currentView = 'employees',
  initialTab = 'vault',
  initialSlipId = null,
  routeSyncId,
  stat,
  salaries,
  loans,
  advances,
  isAdmin,
  onClose,
  onEditEmployee,
  onOpenTx,
  onOpenTxId,
  onChanged,
  onToast,
}) => {
  const [tab, setTab] = useState<'vault' | 'vouchers' | 'salaries' | 'loans'>(initialTab);
  const [slipForId, setSlipForId] = useState<string | null>(initialSlipId);

  const [freshEmployee, setFreshEmployee] = useState<Employee | null>(null);
  const [profileLoadError, setProfileLoadError] = useState('');
  const [docs, setDocs] = useState<EmployeeDocument[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsLoadError, setDocsLoadError] = useState('');
  const [docFilter, setDocFilter] = useState<'all' | EmployeeDocumentCategory>('all');
  const [uploadCategory, setUploadCategory] = useState<EmployeeDocumentCategory>('nid_front');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string; caption?: string } | null>(null);

  const [linkedTxPage, setLinkedTxPage] = useState<TransactionPage | null>(null);
  const [linkedTxLoading, setLinkedTxLoading] = useState(false);
  const [linkedTxLoadError, setLinkedTxLoadError] = useState('');

  useEffect(() => {
    setDocFilter('all');
    setUploadError('');
    setConfirmDeleteId(null);
  }, [employee?.id]);

  useEffect(() => {
    setTab(initialTab);
    setSlipForId(initialSlipId);
  }, [employee?.id, initialTab, initialSlipId, routeSyncId]);

  useEffect(() => {
    let active = true;
    if (!employee) {
      setFreshEmployee(null);
      setProfileLoadError('');
      setDocs([]);
      setDocsLoading(false);
      setDocsLoadError('');
      setLinkedTxPage(null);
      setLinkedTxLoading(false);
      setLinkedTxLoadError('');
      return;
    }

    // Do not let the previous employee's vault or vouchers remain visible while a new
    // profile is loading. Each API request resolves independently so a slow endpoint
    // does not block the other profile sections from becoming useful.
    setDocs([]);
    setLinkedTxPage(null);
    setProfileLoadError('');
    setDocsLoadError('');
    setLinkedTxLoadError('');
    setDocsLoading(true);
    setLinkedTxLoading(true);

    void loadEmployee(employee.id)
      .then((result) => { if (active) setFreshEmployee(result); })
      .catch((err: any) => { if (active) setProfileLoadError(err?.message || 'Could not refresh employee details from the server.'); });

    void loadEmployeeDocuments(employee.id)
      .then((result) => { if (active) setDocs(result); })
      .catch((err: any) => { if (active) setDocsLoadError(err?.message || 'Could not load employee vault documents.'); })
      .finally(() => { if (active) setDocsLoading(false); });

    void loadTransactions({ employeeId: employee.id, limit: 50 })
      .then((result) => { if (active) setLinkedTxPage(result); })
      .catch((err: any) => { if (active) setLinkedTxLoadError(err?.message || 'Could not load employee transactions.'); })
      .finally(() => { if (active) setLinkedTxLoading(false); });

    return () => { active = false; };
  }, [employee?.id, refreshKey]);

  const currentEmp = freshEmployee && freshEmployee.id === employee?.id ? freshEmployee : employee;

  const reloadEmployeeDetails = async () => {
    if (!employee) return;
    setProfileLoadError('');
    try {
      setFreshEmployee(await loadEmployee(employee.id));
    } catch (err: any) {
      setProfileLoadError(err?.message || 'Could not refresh employee details from the server.');
    }
  };

  const linkedTx = linkedTxPage?.items || [];
  const reloadEmployeeDocuments = async () => {
    if (!currentEmp || docsLoading) return;
    setDocsLoading(true);
    setDocsLoadError('');
    try {
      setDocs(await loadEmployeeDocuments(currentEmp.id));
    } catch (err: any) {
      setDocsLoadError(err?.message || 'Could not load employee vault documents.');
    } finally {
      setDocsLoading(false);
    }
  };
  const reloadEmployeeTransactions = async () => {
    if (!currentEmp || linkedTxLoading) return;
    setLinkedTxLoading(true);
    setLinkedTxLoadError('');
    try {
      setLinkedTxPage(await loadTransactions({ employeeId: currentEmp.id, limit: 50 }));
    } catch (err: any) {
      setLinkedTxLoadError(err?.message || 'Could not load employee transactions.');
    } finally {
      setLinkedTxLoading(false);
    }
  };
  const loadMoreEmployeeTransactions = async () => {
    if (!currentEmp || !linkedTxPage?.nextCursor || linkedTxLoading) return;
    setLinkedTxLoading(true);
    setLinkedTxLoadError('');
    try {
      const next = await loadTransactions({ employeeId: currentEmp.id, limit: 50, cursor: linkedTxPage.nextCursor });
      setLinkedTxPage((current) => (current ? { ...next, items: [...current.items, ...next.items] } : next));
    } catch (err: any) {
      setLinkedTxLoadError(err?.message || 'Could not load more employee transactions.');
    } finally {
      setLinkedTxLoading(false);
    }
  };

  const empSalaries = useMemo(
    () => (currentEmp ? salaries.filter((s) => s.employeeId === currentEmp.id) : []),
    [currentEmp, salaries],
  );

  const empLoans = useMemo(
    () => (currentEmp ? loans.filter((l) => l.employeeId === currentEmp.id) : []),
    [currentEmp, loans],
  );

  const empAdvances = useMemo(
    () => (currentEmp ? advances.filter((advance) => advance.employeeId === currentEmp.id) : []),
    [currentEmp, advances],
  );

  const filteredDocs = useMemo(
    () => (docFilter === 'all' ? docs : docs.filter((d) => d.category === docFilter)),
    [docs, docFilter],
  );

  if (!currentEmp) return null;

  const initials = currentEmp.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  const handleUploadPayload = async (fileData: string, fileName: string) => {
    const title = uploadTitle.trim() || CATEGORY_LABEL[uploadCategory];
    setUploading(true);
    setUploadError('');
    try {
      const created = await uploadEmployeeDocument(currentEmp.id, {
        category: uploadCategory,
        title,
        fileData,
        fileName,
        notes: uploadNotes.trim(),
      });
      setDocs((prev) => [created, ...prev]);
      setUploadTitle('');
      setUploadNotes('');
      onToast?.(`${created.title} saved to vault`);
      onChanged?.();
    } catch (err: any) {
      setUploadError(err?.message || 'Could not upload file to vault.');
    } finally {
      setUploading(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File must be under 10 MB.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await handleUploadPayload(dataUrl, file.name);
    } catch (err: any) {
      setUploadError(err?.message || 'Could not read selected file.');
    }
  };

  const handleDeleteDoc = async (doc: EmployeeDocument) => {
    if (confirmDeleteId !== doc.id) {
      setConfirmDeleteId(doc.id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await deleteEmployeeDocument(currentEmp.id, doc.id);
      setDocs((prev) => prev.filter((d) => d.id !== doc.id));
      onToast?.(`${doc.title} removed from vault`);
      onChanged?.();
    } catch (err: any) {
      setUploadError(err?.message || 'Could not delete document.');
    }
  };

  const handleSetAsAvatar = async (doc: EmployeeDocument) => {
    try {
      const url = employeeDocumentFileUrl(currentEmp.id, doc.id);
      const avatarDataUrl = await imageUrlToAvatarDataUrl(url);
      const updated = await updateEmployee(currentEmp.id, { photoUrl: avatarDataUrl });
      setFreshEmployee(updated);
      onToast?.('Profile photo updated');
      onChanged?.();
    } catch (err: any) {
      setUploadError(err?.message || 'Could not set profile photo.');
    }
  };

  const DossierRow = ({ label, value, mono }: { label: string; value?: string; mono?: boolean }) => (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80 last:border-b-0 text-xs">
      <span className="text-slate-500 dark:text-slate-400 shrink-0">{label}</span>
      <span className={`font-semibold text-right break-words ${mono ? 'font-mono tabular-nums' : ''} ${value ? 'text-ink' : 'text-slate-400 dark:text-slate-600'}`}>
        {value || '—'}
      </span>
    </div>
  );

  const modalRoute = `employee/${currentEmp.id}${tab === 'vault' ? '' : `/${tab}`}`;
  const currentModalBase = modalHash(currentView, modalRoute);

  return (
    <div className="no-print fixed inset-0 z-[70] flex items-stretch justify-center p-0 sm:items-center sm:p-4 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Employee data center ${currentEmp.name}`}
        data-pace-route={modalRoute}
        className="relative bg-surface w-full h-[100dvh] max-w-5xl sm:h-auto sm:max-h-[calc(100dvh-2rem)] rounded-none sm:rounded-2xl shadow-xl border-0 sm:border border-slate-200/80 dark:border-slate-700/80 overflow-hidden flex flex-col"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close employee profile"
          title="Close"
          className="absolute top-3 right-3 z-30 grid place-items-center w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface/95 text-slate-500 shadow-sm hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="w-4 h-4" />
        </button>
        {/* Header */}
        <div className="relative shrink-0 px-4 pr-14 sm:px-6 sm:pr-16 py-4 sm:py-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-3 bg-surface">
          {currentEmp.photoUrl ? (
            <button
              type="button"
              onClick={() =>
                setLightbox({
                  src: currentEmp.photoUrl!,
                  alt: currentEmp.name,
                  caption: `${currentEmp.code} · ${currentEmp.name}`,
                })
              }
              className="shrink-0 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              title="View full photo"
            >
              <img
                src={currentEmp.photoUrl}
                alt={currentEmp.name}
                className="w-14 h-14 rounded-2xl object-cover border border-accent-border dark:border-brand-800/70"
              />
            </button>
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-primary text-on-primary grid place-items-center font-display text-lg font-extrabold shrink-0">
              {initials || <User className="w-6 h-6" />}
            </div>
          )}

          <div className="min-w-[12rem] flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-primary">{currentEmp.code}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <h2 className="text-lg font-extrabold text-ink break-words sm:truncate min-w-0">
                {currentEmp.name}
              </h2>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className={`text-xs font-semibold ${currentEmp.active ? 'text-primary' : 'text-slate-400'}`}>
                {currentEmp.active ? 'Active' : 'Inactive'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mt-1">
              <span>{currentEmp.role}{currentEmp.department ? ` · ${currentEmp.department}` : ''}</span>
              {currentEmp.branch && (
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" /> {currentEmp.branch}
                </span>
              )}
              {currentEmp.phone && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Phone className="w-3.5 h-3.5 text-slate-400" /> {currentEmp.phone}
                </span>
              )}
              {currentEmp.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" /> {currentEmp.email}
                </span>
              )}
              {currentEmp.joinedDate && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" /> Joined {formatShortDate(currentEmp.joinedDate)}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {isAdmin && (
              <a
                href={modalHash('employees', 'edit-employee', currentEmp.id)}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onClose();
                  onEditEmployee(currentEmp);
                }}
                className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-surface dark:hover:bg-slate-700 text-xs font-semibold text-ink inline-flex items-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5 text-primary" /> Edit Dossier
              </a>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5">
          {profileLoadError && (
            <div role="alert" className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>Employee details could not be refreshed from the server: {profileLoadError}. Showing the latest employee data already loaded in this tab.</span>
              <button type="button" onClick={() => void reloadEmployeeDetails()} className="shrink-0 font-bold underline">Retry</button>
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
            <a
              href={modalHash(currentView, 'employee', currentEmp.id)}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                setTab('vault');
              }}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center transition-colors ${
                tab === 'vault'
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-ink'
              }`}
            >
              Identity &amp; Vault ({docs.length})
            </a>
            <a
              href={modalHash(currentView, 'employee', currentEmp.id, 'vouchers')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                setTab('vouchers');
              }}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center transition-colors ${
                tab === 'vouchers'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-ink'
              }`}
            >
              Ledger Vouchers ({linkedTx.length})
            </a>
            <a
              href={modalHash(currentView, 'employee', currentEmp.id, 'salaries')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                setTab('salaries');
              }}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center transition-colors ${
                tab === 'salaries'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-ink'
              }`}
            >
              Salary History ({empSalaries.length})
            </a>
            <a
              href={modalHash(currentView, 'employee', currentEmp.id, 'loans')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                setTab('loans');
              }}
              className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center transition-colors ${
                tab === 'loans'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-ink'
              }`}
            >
              Loans &amp; Advances ({empLoans.length + empAdvances.length})
            </a>
          </div>

          {tab === 'vault' && (
            <div className="space-y-5">
              {/* 3-Column Identity & Contact Dossier */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-900/40 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary mb-2.5">
                    <IdCard className="w-4 h-4" />
                    <span>Official Identification</span>
                  </div>
                  <DossierRow label="NID / Smart Card" value={currentEmp.nidNumber} mono />
                  <DossierRow label="Passport No." value={currentEmp.passportNumber} mono />
                  <DossierRow label="e-TIN" value={currentEmp.tinNumber} mono />
                  <DossierRow
                    label="Date of Birth"
                    value={currentEmp.dateOfBirth ? formatShortDate(currentEmp.dateOfBirth) : ''}
                    mono
                  />
                  <DossierRow label="Blood Group" value={currentEmp.bloodGroup} />
                  <DossierRow label="Father's Name" value={currentEmp.fatherName} />
                  <DossierRow label="Mother's Name" value={currentEmp.motherName} />
                </section>

                <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-900/40 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary mb-2.5">
                    <MapPin className="w-4 h-4" />
                    <span>Addresses &amp; Emergency</span>
                  </div>
                  <DossierRow label="Phone" value={currentEmp.phone} mono />
                  <DossierRow label="Email" value={currentEmp.email} />
                  <DossierRow label="Present Address" value={currentEmp.presentAddress} />
                  <DossierRow label="Permanent Address" value={currentEmp.permanentAddress} />
                  <DossierRow label="Emergency Contact" value={currentEmp.emergencyContactName} />
                  <DossierRow label="Relationship" value={currentEmp.emergencyContactRelation} />
                  <DossierRow label="Emergency Phone" value={currentEmp.emergencyContactPhone} mono />
                </section>

                <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-900/40 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary mb-2.5">
                    <Landmark className="w-4 h-4" />
                    <span>Payroll &amp; Banking</span>
                  </div>
                  <DossierRow label="Monthly Salary" value={formatBDT(currentEmp.monthlySalaryPaisa)} mono />
                  <DossierRow label="Total Salary Paid" value={formatBDT(stat?.salaryPaisa || 0)} mono />
                  <DossierRow label="Operational Taken" value={formatBDT(stat?.operationalTakenPaisa || 0)} mono />
                  <DossierRow label="Active Loan" value={formatBDT(stat?.activeLoanPaisa || 0)} mono />
                  <DossierRow
                    label="Loan Limit"
                    value={currentEmp.loanLimitPaisa > 0 ? formatBDT(currentEmp.loanLimitPaisa) : 'No limit'}
                    mono
                  />
                  {currentEmp.loanLimitPaisa > 0 && (
                    <DossierRow
                      label="Available Loan Limit"
                      value={formatBDT(Math.max(0, currentEmp.loanLimitPaisa - (stat?.activeLoanPaisa || 0)))}
                      mono
                    />
                  )}
                  <DossierRow label="Bank Name" value={currentEmp.bankName} />
                  <DossierRow label="Bank Account" value={currentEmp.bankAccountNo} mono />
                  <DossierRow label="bKash / Nagad" value={currentEmp.bkashNagadNo} mono />
                </section>
              </div>

              {currentEmp.notes && (
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/50 dark:bg-slate-900/40 px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-ink">Notes:</span> {currentEmp.notes}
                </div>
              )}

              {/* Photo & Document Vault */}
              <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200/70 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FolderLock className="w-4 h-4 text-primary" />
                    <h3 className="text-sm font-bold text-ink">
                      Photo &amp; Document Vault
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      ({docs.length} stored)
                    </span>
                  </div>
                  <Select
                    value={docFilter}
                    onChange={(e) => setDocFilter(e.target.value as any)}
                    aria-label="Filter vault documents"
                    className="h-8 px-2.5 text-xs font-semibold text-ink bg-surface dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-accent"
                  >
                    <option value="all">All Categories</option>
                    {DOC_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>

                {isAdmin && (
                  <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-accent-soft/45 dark:bg-brand-950/20 space-y-3">
                    {uploadError && (
                      <div className="rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>{uploadError}</span>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Category
                        </label>
                        <Select
                          value={uploadCategory}
                          onChange={(e) => setUploadCategory(e.target.value as EmployeeDocumentCategory)}
                          className="w-full h-9 px-2.5 text-xs font-semibold text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
                        >
                          {DOC_CATEGORIES.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          value={uploadTitle}
                          onChange={(e) => setUploadTitle(e.target.value)}
                          placeholder={CATEGORY_LABEL[uploadCategory]}
                          className="w-full h-9 px-3 text-xs text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          Notes (Optional)
                        </label>
                        <input
                          type="text"
                          value={uploadNotes}
                          onChange={(e) => setUploadNotes(e.target.value)}
                          placeholder="Expiry, ID ref..."
                          className="w-full h-9 px-3 text-xs text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div className="sm:col-span-3 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => setCameraOpen(true)}
                          className="flex-1 h-9 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-surface dark:bg-slate-900 hover:bg-accent-soft dark:hover:bg-brand-950/40 text-xs font-semibold text-primary inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Camera className="w-3.5 h-3.5" /> Capture
                        </button>
                        <label
                          className={`flex-1 h-9 px-3 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                            uploading ? 'opacity-50 pointer-events-none' : ''
                          }`}
                        >
                          <Upload className="w-3.5 h-3.5" /> {uploading ? 'Saving...' : 'Upload'}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                            onChange={handleFileSelected}
                            disabled={uploading}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {docsLoadError && (
                  <div role="alert" className="mx-4 mt-3 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <span>Vault API error: {docsLoadError}</span>
                    <button type="button" onClick={() => void reloadEmployeeDocuments()} disabled={docsLoading} className="font-bold underline disabled:opacity-50">Retry</button>
                  </div>
                )}
                <div className="p-4">
                  {docsLoading ? (
                    <div className="py-10 text-center text-xs text-slate-400">Loading employee vault…</div>
                  ) : filteredDocs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      {docs.length === 0
                        ? 'No photos or identification documents stored in this vault yet.'
                        : 'No documents in this category.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      {filteredDocs.map((doc) => {
                        const fileUrl = employeeDocumentFileUrl(currentEmp.id, doc.id);
                        const isImage = doc.mimeType.startsWith('image/');
                        return (
                          <div
                            key={doc.id}
                            className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-surface dark:bg-slate-900/60 overflow-hidden flex flex-col"
                          >
                            {isImage ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    src: fileUrl,
                                    alt: doc.title,
                                    caption: `${CATEGORY_LABEL[doc.category]} · ${doc.title}`,
                                  })
                                }
                                className="relative h-40 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden group focus:outline-none"
                              >
                                <img
                                  src={fileUrl}
                                  alt={doc.title}
                                  className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                                />
                              </button>
                            ) : (
                              <a
                                href={fileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="h-40 w-full bg-slate-50 dark:bg-slate-800/70 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                <FileText className="w-9 h-9 text-primary" />
                                <span className="text-xs font-bold">PDF Document</span>
                                <span className="text-[11px] text-primary inline-flex items-center gap-1">
                                  Open PDF <ExternalLink className="w-3 h-3" />
                                </span>
                              </a>
                            )}

                            <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                              <div>
                                <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
                                  {CATEGORY_LABEL[doc.category] || doc.category}
                                </div>
                                <div className="text-xs font-bold text-ink truncate mt-0.5" title={doc.title}>
                                  {doc.title}
                                </div>
                                <div className="text-[11px] text-slate-400 tabular-nums truncate mt-0.5">
                                  {formatBytes(doc.size)} · {formatShortDate(doc.createdAt.slice(0, 10))}
                                  {doc.uploadedByName ? ` · ${doc.uploadedByName}` : ''}
                                </div>
                                {doc.notes && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-300 mt-1 line-clamp-2">
                                    {doc.notes}
                                  </div>
                                )}
                              </div>

                              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <div className="flex items-center gap-2.5">
                                  <a
                                    href={fileUrl}
                                    download={doc.fileName}
                                    className="font-semibold text-slate-600 dark:text-slate-300 hover:text-primary inline-flex items-center gap-1"
                                  >
                                    <Download className="w-3 h-3" /> Download
                                  </a>
                                  {isAdmin && isImage && (
                                    <button
                                      type="button"
                                      onClick={() => void handleSetAsAvatar(doc)}
                                      className="font-semibold text-primary hover:underline inline-flex items-center gap-1"
                                      title="Use this image as profile avatar"
                                    >
                                      <UserCheck className="w-3 h-3" /> Set Avatar
                                    </button>
                                  )}
                                </div>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteDoc(doc)}
                                    className={`font-semibold inline-flex items-center gap-1 ${
                                      confirmDeleteId === doc.id
                                        ? 'text-rose-700 dark:text-rose-300 underline'
                                        : 'text-rose-600 dark:text-rose-400 hover:underline'
                                    }`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    {confirmDeleteId === doc.id ? 'Confirm?' : 'Delete'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {tab === 'vouchers' && (
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 overflow-hidden">
              {linkedTxLoadError && (
                <div role="alert" className="m-3 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>Transaction API error: {linkedTxLoadError}</span>
                  <button type="button" onClick={() => linkedTxPage?.nextCursor ? void loadMoreEmployeeTransactions() : void reloadEmployeeTransactions()} disabled={linkedTxLoading} className="font-bold underline disabled:opacity-50">Retry</button>
                </div>
              )}
              {linkedTx.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  {linkedTxLoading ? 'Loading employee transactions…' : 'No ledger transactions linked to this employee yet.'}
                </div>
              ) : (
                <table className="m-stack w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-700/70 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Voucher &amp; Date</th>
                      <th className="px-4 py-2.5">Head &amp; Category</th>
                      <th className="px-4 py-2.5">Purpose</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {linkedTx.map((t) => {
                      const txHref = appendModalHash(currentModalBase, 'transaction', t.id);
                      const handleOpenRowTx = (e: React.MouseEvent<HTMLAnchorElement>) => {
                        if (!isPlainLeftClick(e)) return;
                        e.preventDefault();
                        onOpenTx(t);
                      };
                      return (
                        <tr
                          key={t.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                        >
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <a href={txHref} onClick={handleOpenRowTx} className="block min-w-0">
                              <div className="flex items-center gap-1.5 font-mono font-bold text-ink">
                                {t.kind === 'income' ? (
                                  <ArrowDownLeft className="w-3.5 h-3.5 text-accent" />
                                ) : (
                                  <ArrowUpRight className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                                )}
                                {t.voucherNo}
                              </div>
                              <div className="text-[11px] text-slate-400 pl-5 tabular-nums">{formatShortDate(t.txDate)}</div>
                            </a>
                          </td>
                          <td className="px-4 py-2.5" data-label="Head & Category">
                            <a href={txHref} onClick={handleOpenRowTx} className="block min-w-0">
                              <div className="font-semibold text-ink">{t.head}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                <span>{t.subCategory}</span>
                                {t.receiptSha && <Paperclip className="w-3 h-3 text-primary" />}
                              </div>
                            </a>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-sm truncate" data-label="Purpose">
                            <a href={txHref} onClick={handleOpenRowTx} className="block truncate">
                              {t.purpose}
                            </a>
                          </td>
                          <td
                            data-role="amount"
                            className={`px-4 py-2.5 text-right font-extrabold tabular-nums whitespace-nowrap ${
                              t.kind === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            <a href={txHref} onClick={handleOpenRowTx} className="block">
                              {t.kind === 'income' ? '+' : '-'}
                              {formatBDT(t.amountPaisa)}
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {linkedTxPage?.hasMore && (
                <div className="p-3 border-t border-slate-100 dark:border-slate-800 text-center">
                  <button
                    type="button"
                    onClick={() => void loadMoreEmployeeTransactions()}
                    disabled={linkedTxLoading}
                    className="text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                  >
                    {linkedTxLoading ? 'Loading…' : `Load more transactions (${linkedTx.length} of ${linkedTxPage.totalCount})`}
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'salaries' && (
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 overflow-hidden">
              {empSalaries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">No salary payments recorded yet.</div>
              ) : (
                <table className="m-stack w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/70 dark:border-slate-700/70 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Month</th>
                      <th className="px-4 py-2.5">Paid Date &amp; Voucher</th>
                      <th className="px-4 py-2.5 text-right">Base + Bonus</th>
                      <th className="px-4 py-2.5 text-right">Deductions</th>
                      <th className="px-4 py-2.5 text-right">Net Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {empSalaries.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="px-4 py-2.5 font-mono font-bold text-ink">{s.monthKey}</td>
                        <td className="px-4 py-2.5" data-label="Paid Date & Voucher">
                          <div className="text-ink font-medium tabular-nums">
                            {formatShortDate(s.paidDate)}
                            {s.department ? <span className="text-slate-400 font-normal"> · {s.department}</span> : null}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono flex flex-wrap items-center gap-2">
                            <span>{s.linkedVoucherNo || s.referenceNo || s.paymentMethod}</span>
                            {s.receiptSha && (
                              <a
                                href={`/api/receipts/${s.receiptSha}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-sans text-primary hover:underline inline-flex items-center gap-0.5"
                              >
                                <Paperclip className="w-3 h-3" /> Slip
                              </a>
                            )}
                            <a
                              href={appendModalHash(currentModalBase, 'payment-slip', s.id)}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                setSlipForId(s.id);
                              }}
                              className="font-sans font-semibold text-primary hover:underline inline-flex items-center gap-0.5"
                              title="View, print or download the payment slip"
                            >
                              <FileText className="w-3 h-3" /> {s.slipNo || 'Payment slip'}
                            </a>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300" data-label="Base + Bonus">
                          {formatBDT(s.baseSalaryPaisa + s.bonusPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-amber-700 dark:text-amber-300" data-label="Deductions">
                          {formatBDT(s.loanDeductionPaisa + s.advanceDeductionPaisa + s.otherDeductionPaisa)}
                        </td>
                        <td data-role="amount" className="px-4 py-2.5 text-right font-extrabold tabular-nums text-primary">
                          {formatBDT(s.netPaidPaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === 'loans' && (
            <div className="space-y-3">
              {currentEmp.loanLimitPaisa > 0 && (() => {
                const activeLoanPaisa = empLoans
                  .filter((l) => l.status === 'active')
                  .reduce((sum, l) => sum + l.remainingPaisa, 0);
                const availablePaisa = Math.max(0, currentEmp.loanLimitPaisa - activeLoanPaisa);
                const atLimit = activeLoanPaisa >= currentEmp.loanLimitPaisa;
                return (
                  <div
                    className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                      atLimit
                        ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                        : 'bg-accent-soft dark:bg-primary/10 border-accent-border dark:border-brand-800/70 text-primary'
                    }`}
                  >
                    <div className="font-semibold">
                      Employee Loan Limit: <span className="font-mono font-bold tabular-nums">{formatBDT(currentEmp.loanLimitPaisa)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                      <span>Active: <strong>{formatBDT(activeLoanPaisa)}</strong></span>
                      <span>Available: <strong>{formatBDT(availablePaisa)}</strong></span>
                    </div>
                  </div>
                );
              })()}
              {empLoans.length === 0 && empAdvances.length === 0 ? (
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 p-8 text-center text-xs text-slate-400">
                  No loans or advances issued to this employee.
                </div>
              ) : (
                <>
                  {empAdvances.map((advance) => {
                    const tx = linkedTx.find((item) => item.id === advance.linkedTxId);
                    return (
                      <div key={advance.id} className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/40 dark:bg-slate-900/40 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            <span className="font-mono font-bold text-xs text-ink">{advance.advanceNo}</span>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">{formatShortDate(advance.issuedDate)}</span>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className={`text-xs font-bold ${advance.status === 'active' ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`}>
                              {advance.status === 'active' ? 'Outstanding' : 'Settled'}
                            </span>
                          </div>
                          <div className="text-xs font-extrabold tabular-nums text-ink">
                            Remaining: {formatBDT(advance.remainingPaisa)} / {formatBDT(advance.principalPaisa)}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <span>{advance.purpose} · Fund: {advance.fundSourceName || 'Legacy Unassigned'}</span>
                          {advance.linkedTxId && (
                            <a
                              href={appendModalHash(currentModalBase, 'transaction', advance.linkedTxId)}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                tx ? onOpenTx(tx) : onOpenTxId(advance.linkedTxId);
                              }}
                              className="font-semibold text-primary hover:underline"
                            >
                              Open ledger entry
                            </a>
                          )}
                        </div>
                        {advance.repayments.length > 0 && (
                          <div className="space-y-1 border-t border-slate-200/60 dark:border-slate-700/60 pt-2">
                            {advance.repayments.map((repayment) => (
                              <div key={repayment.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span>{formatShortDate(repayment.paidDate)} · Salary recovery</span>
                                <span className="font-bold tabular-nums text-primary">
                                  -{formatBDT(repayment.amountPaisa)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {empLoans.map((l) => (
                    <div key={l.id} className="rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/40 dark:bg-slate-900/40 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Wallet className="w-4 h-4 text-primary" />
                          <span className="font-mono font-bold text-xs text-ink">{l.loanNo}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">{formatShortDate(l.issuedDate)}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className={`text-xs font-bold ${l.status === 'active' ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`}>
                            {l.status === 'active' ? 'Active' : 'Settled'}
                          </span>
                        </div>
                        <div className="text-xs font-extrabold tabular-nums text-ink">
                          Remaining: {formatBDT(l.remainingPaisa)} / {formatBDT(l.principalPaisa)}
                        </div>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2">
                        <span>{l.purpose}</span>
                        {l.receiptSha && (
                          <a
                            href={`/api/receipts/${l.receiptSha}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary hover:underline inline-flex items-center gap-0.5 font-medium"
                          >
                            <Paperclip className="w-3 h-3" /> Receipt
                          </a>
                        )}
                        {l.linkedTxId && (
                          <a
                            href={appendModalHash(currentModalBase, 'transaction', l.linkedTxId)}
                            onClick={(e) => {
                              if (!isPlainLeftClick(e)) return;
                              e.preventDefault();
                              const linkedTxId = l.linkedTxId;
                              if (!linkedTxId) return;
                              const linked = linkedTx.find((item) => item.id === linkedTxId);
                              linked ? onOpenTx(linked) : onOpenTxId(linkedTxId);
                            }}
                            className="font-semibold text-primary hover:underline"
                          >
                            Open ledger entry
                          </a>
                        )}
                      </div>
                      {l.repayments.length > 0 && (
                        <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-1">
                          {l.repayments.map((rp) => (
                            <div key={rp.id} className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 gap-2">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  {formatShortDate(rp.paidDate)} · {rp.source === 'historical' ? 'Historical adjustment' : rp.source === 'salary_deduction' ? 'Salary deduction' : 'Cash return'}
                                  {rp.linkedVoucherNo ? ` (${rp.linkedVoucherNo})` : rp.referenceNo ? ` (${rp.referenceNo})` : ''}
                                </span>
                                {rp.receiptSha && (
                                  <a
                                    href={`/api/receipts/${rp.receiptSha}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-primary hover:underline inline-flex items-center gap-0.5"
                                  >
                                    <Paperclip className="w-3 h-3" /> Slip
                                  </a>
                                )}
                              </span>
                              <span className="font-bold text-primary tabular-nums">-{formatBDT(rp.amountPaisa)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {slipForId && <PaymentSlipModal salaryPaymentId={slipForId} onClose={() => setSlipForId(null)} />}

      <CameraCaptureModal
        isOpen={cameraOpen}
        title={`Capture · ${CATEGORY_LABEL[uploadCategory]}`}
        maxWidth={1600}
        quality={0.9}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => void handleUploadPayload(file.data, file.name)}
      />

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          caption={lightbox.caption}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
};
