import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  Edit3,
  FileCheck2,
  FolderLock,
  IdCard,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Upload,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { DepartmentRecord, Employee, EmployeeSpendStat, LedgerHead } from '../types';
import { dhakaToday } from '../utils/ledger';
import { formatBDT, fromPaisa, sanitizePositiveAmountInput, toPaisa } from '../utils/money';
import { createEmployee, loadEmployee, updateEmployee } from '../utils/cloud';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ComboInput } from './ComboInput';
import { ScrollLock } from './ScrollLock';

import { DatePicker } from './DatePicker';
import { Select } from './Select';
interface Props {
  employees: Employee[];
  employeeStats: EmployeeSpendStat[];
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  isAdmin: boolean;
  onOpenEmployee: (emp: Employee) => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
  editingEmployee?: Employee | null;
  onClearEditingEmployee?: () => void;
  routeLayers?: string[];
  routeSyncId?: number;
}

const INK = 'text-ink';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SURFACE =
  'bg-surface rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'];

function resizeAvatarDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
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
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image file.'));
    };
    img.src = url;
  });
}

export const EmployeesTab: React.FC<Props> = ({
  employees,
  employeeStats,
  departments,
  isAdmin,
  onOpenEmployee,
  onChanged,
  onToast,
  editingEmployee,
  onClearEditingEmployee,
  routeLayers,
  routeSyncId,
}) => {
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'inactive'>('active');

  const [modalOpen, setModalOpen] = useState(false);
  const [formSection, setFormSection] = useState<'identity' | 'official' | 'contact' | 'banking'>('identity');
  const [editing, setEditing] = useState<Employee | null>(null);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [role, setRole] = useState('');
  const [department, setDepartment] = useState('');
  const [branch, setBranch] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [monthlySalary, setMonthlySalary] = useState('');
  const [loanLimit, setLoanLimit] = useState('');
  const [joinedDate, setJoinedDate] = useState(dhakaToday());
  const [active, setActive] = useState(true);
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');

  // Identification & personal vault fields
  const [nidNumber, setNidNumber] = useState('');
  const [passportNumber, setPassportNumber] = useState('');
  const [tinNumber, setTinNumber] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [presentAddress, setPresentAddress] = useState('');
  const [permanentAddress, setPermanentAddress] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [emergencyContactRelation, setEmergencyContactRelation] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bkashNagadNo, setBkashNagadNo] = useState('');

  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [loanLimitTarget, setLoanLimitTarget] = useState<Employee | null>(null);
  const [loanLimitValue, setLoanLimitValue] = useState('');
  const [loanLimitBusy, setLoanLimitBusy] = useState(false);
  const [loanLimitError, setLoanLimitError] = useState('');

  React.useEffect(() => {
    if (editingEmployee) {
      openEditModal(editingEmployee);
      onClearEditingEmployee?.();
    }
  }, [editingEmployee, onClearEditingEmployee]);

  // The Employee directory must use the same Admin → Channels & Offices list
  // used by payroll, loans, and expense workflows. Expense ledger heads are
  // not departments/offices and must never be used as a substitute.
  const activeDepartments = useMemo(
    () => departments.filter((item) => item.active && item.division !== 'ict').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [departments],
  );
  const departmentOptions = useMemo(() => activeDepartments.map((item) => item.name), [activeDepartments]);

  const branchOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of activeDepartments) {
      if (!seen.has(item.name)) {
        seen.add(item.name);
        out.push(item.name);
      }
    }
    for (const e of employees) {
      if (e.branch && !seen.has(e.branch)) {
        seen.add(e.branch);
        out.push(e.branch);
      }
    }
    return out;
  }, [activeDepartments, employees]);

  const stats = employeeStats;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stats.filter((s) => {
      if (statusFilter === 'active' && !s.employee.active) return false;
      if (statusFilter === 'inactive' && s.employee.active) return false;
      if (branchFilter !== 'all' && s.employee.branch !== branchFilter) return false;
      if (!q) return true;
      return [
        s.employee.code,
        s.employee.name,
        s.employee.role,
        s.employee.department,
        s.employee.branch,
        s.employee.phone,
        s.employee.email,
        s.employee.nidNumber,
        s.employee.passportNumber,
        s.employee.tinNumber,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [stats, search, branchFilter, statusFilter]);

  const totals = useMemo(() => {
    const activeList = stats.filter((s) => s.employee.active);
    const payrollBase = activeList.reduce((sum, s) => sum + s.employee.monthlySalaryPaisa, 0);
    const totalLoan = activeList.reduce((sum, s) => sum + s.activeLoanPaisa, 0);
    const totalVaultDocs = employees.reduce((sum, e) => sum + (e.documentCount || 0), 0);
    const nidVerifiedCount = employees.filter((e) => Boolean(e.nidNumber?.trim())).length;
    return {
      activeCount: activeList.length,
      payrollBase,
      totalLoan,
      totalVaultDocs,
      nidVerifiedCount,
    };
  }, [stats, employees]);

  const openAddModal = () => {
    setEditing(null);
    setFormSection('identity');
    setName('');
    setCode('');
    setRole('');
    setDepartment('');
    setBranch('');
    setPhone('');
    setEmail('');
    setMonthlySalary('');
    setLoanLimit('');
    setJoinedDate(dhakaToday());
    setActive(true);
    setNotes('');
    setPhotoUrl('');
    setNidNumber('');
    setPassportNumber('');
    setTinNumber('');
    setDateOfBirth('');
    setBloodGroup('');
    setFatherName('');
    setMotherName('');
    setPresentAddress('');
    setPermanentAddress('');
    setEmergencyContactName('');
    setEmergencyContactPhone('');
    setEmergencyContactRelation('');
    setBankName('');
    setBankAccountNo('');
    setBkashNagadNo('');
    setError('');
    setModalOpen(true);
  };

  function openEditModal(emp: Employee) {
    setEditing(emp);
    setFormSection('identity');
    setName(emp.name);
    setCode(emp.code);
    setRole(emp.role);
    // Older employee records only populated `branch`; when that value now
    // matches an active saved department, use it as the department as well.
    const matchingOffice = activeDepartments.find(
      (item) => item.name.trim().toLowerCase() === String(emp.branch || '').trim().toLowerCase(),
    );
    setDepartment(emp.department || matchingOffice?.name || '');
    setBranch(emp.branch || '');
    setPhone(emp.phone);
    setEmail(emp.email || '');
    setMonthlySalary(fromPaisa(emp.monthlySalaryPaisa));
    setLoanLimit(emp.loanLimitPaisa > 0 ? fromPaisa(emp.loanLimitPaisa) : '');
    setJoinedDate(emp.joinedDate || dhakaToday());
    setActive(emp.active);
    setNotes(emp.notes || '');
    setPhotoUrl(emp.photoUrl || '');
    setNidNumber(emp.nidNumber || '');
    setPassportNumber(emp.passportNumber || '');
    setTinNumber(emp.tinNumber || '');
    setDateOfBirth(emp.dateOfBirth || '');
    setBloodGroup(emp.bloodGroup || '');
    setFatherName(emp.fatherName || '');
    setMotherName(emp.motherName || '');
    setPresentAddress(emp.presentAddress || '');
    setPermanentAddress(emp.permanentAddress || '');
    setEmergencyContactName(emp.emergencyContactName || '');
    setEmergencyContactPhone(emp.emergencyContactPhone || '');
    setEmergencyContactRelation(emp.emergencyContactRelation || '');
    setBankName(emp.bankName || '');
    setBankAccountNo(emp.bankAccountNo || '');
    setBkashNagadNo(emp.bkashNagadNo || '');
    setError('');
    setModalOpen(true);
  }

  const openLoanLimitModal = (emp: Employee) => {
    setLoanLimitTarget(emp);
    setLoanLimitValue(emp.loanLimitPaisa > 0 ? fromPaisa(emp.loanLimitPaisa) : '');
    setLoanLimitError('');
  };

  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const openAddRef = useRef(openAddModal);
  openAddRef.current = openAddModal;
  const openEditRef = useRef(openEditModal);
  openEditRef.current = openEditModal;
  const openLimitRef = useRef(openLoanLimitModal);
  openLimitRef.current = openLoanLimitModal;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const hydratedSyncIdRef = useRef(0);
  const empLookupSeqRef = useRef(0);

  useEffect(() => {
    if (!routeSyncId || hydratedSyncIdRef.current === routeSyncId) return;
    hydratedSyncIdRef.current = routeSyncId;
    const reqSeq = ++empLookupSeqRef.current;

    if (!isAdmin) {
      setModalOpen(false);
      setLoanLimitTarget(null);
      return;
    }

    const editLayer = routeLayers?.find((l) => l.startsWith('edit-employee/'));
    const addLayer = Boolean(routeLayers?.includes('add-employee'));
    const limitLayer = routeLayers?.find((l) => l.startsWith('loan-limit/'));

    if (editLayer) {
      const empId = editLayer.slice('edit-employee/'.length);
      const cached = employeesRef.current.find((e) => e.id === empId);
      if (cached) openEditRef.current(cached);
      else if (empId) {
        loadEmployee(empId)
          .then((emp) => { if (empLookupSeqRef.current === reqSeq) openEditRef.current(emp); })
          .catch(() => { if (empLookupSeqRef.current === reqSeq) onToastRef.current('Employee record could not be found.'); });
      }
    } else if (addLayer) {
      openAddRef.current();
    } else {
      setModalOpen(false);
    }

    if (limitLayer) {
      const empId = limitLayer.slice('loan-limit/'.length);
      const cached = employeesRef.current.find((e) => e.id === empId);
      if (cached) openLimitRef.current(cached);
      else if (empId) {
        loadEmployee(empId)
          .then((emp) => { if (empLookupSeqRef.current === reqSeq) openLimitRef.current(emp); })
          .catch(() => { if (empLookupSeqRef.current === reqSeq) onToastRef.current('Employee record could not be found.'); });
      }
    } else {
      setLoanLimitTarget(null);
    }
  }, [routeLayers, routeSyncId, isAdmin]);

  const handleSaveLoanLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanLimitTarget) return;
    const raw = loanLimitValue.trim();
    const limitPaisa = raw === '' ? 0 : toPaisa(raw);
    if (limitPaisa === null || limitPaisa < 0) {
      setLoanLimitError('Enter a valid non-negative loan limit (0 for no limit).');
      return;
    }
    setLoanLimitBusy(true);
    setLoanLimitError('');
    try {
      await updateEmployee(loanLimitTarget.id, { loanLimit: raw === '' ? '0' : raw });
      onToast(
        limitPaisa > 0
          ? `Loan limit for ${loanLimitTarget.name} set to ${formatBDT(limitPaisa)}`
          : `Loan limit removed for ${loanLimitTarget.name}`,
      );
      setLoanLimitTarget(null);
      onChanged();
    } catch (err: any) {
      setLoanLimitError(err?.message || 'Could not update loan limit.');
    } finally {
      setLoanLimitBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormSection('identity');
      setError('Employee name is required.');
      return;
    }
    if (!department.trim()) {
      setFormSection('identity');
      setError('Select a department / office from Admin → Channels & Offices.');
      return;
    }
    const departmentIsActive = activeDepartments.some(
      (item) => item.name.trim().toLowerCase() === department.trim().toLowerCase(),
    );
    const keepingArchivedDepartment = Boolean(
      editing?.department && editing.department.trim().toLowerCase() === department.trim().toLowerCase(),
    );
    if (!departmentIsActive && !keepingArchivedDepartment) {
      setFormSection('identity');
      setError('Choose an active department / office from the saved list.');
      return;
    }
    if (!editing && !role.trim()) {
      setFormSection('identity');
      setError('Role / Designation is required.');
      return;
    }
    if (monthlySalary.trim()) {
      const salPaisa = toPaisa(monthlySalary);
      if (salPaisa === null || salPaisa < 0) {
        setFormSection('identity');
        setError('Monthly salary cannot be negative.');
        return;
      }
    }
    if (loanLimit.trim()) {
      const limPaisa = toPaisa(loanLimit);
      if (limPaisa === null || limPaisa < 0) {
        setFormSection('identity');
        setError('Loan limit cannot be negative.');
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const vaultFields = {
        nidNumber: nidNumber.trim(),
        passportNumber: passportNumber.trim(),
        tinNumber: tinNumber.trim(),
        dateOfBirth: dateOfBirth.trim(),
        bloodGroup: bloodGroup.trim(),
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        presentAddress: presentAddress.trim(),
        permanentAddress: permanentAddress.trim(),
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        emergencyContactRelation: emergencyContactRelation.trim(),
        bankName: bankName.trim(),
        bankAccountNo: bankAccountNo.trim(),
        bkashNagadNo: bkashNagadNo.trim(),
      };

      if (editing) {
        await updateEmployee(editing.id, {
          name: name.trim(),
          role: role.trim(),
          department,
          branch,
          phone: phone.trim(),
          email: email.trim(),
          monthlySalary: monthlySalary || undefined,
          loanLimit: loanLimit.trim() || '0',
          joinedDate,
          active,
          notes: notes.trim(),
          photoUrl,
          ...vaultFields,
        });
        onToast(`${name.trim()} profile updated`);
      } else {
        await createEmployee({
          code: code.trim() || undefined,
          name: name.trim(),
          role: role.trim(),
          department,
          branch,
          phone: phone.trim(),
          email: email.trim(),
          monthlySalary: monthlySalary || undefined,
          loanLimit: loanLimit.trim() || '0',
          joinedDate,
          notes: notes.trim(),
          photoUrl,
          ...vaultFields,
        });
        onToast(`${name.trim()} added to Employee Data Center`);
      }
      onChanged();
      setModalOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Could not save employee profile.');
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const resized = await resizeAvatarDataUrl(file);
      setPhotoUrl(resized);
    } catch (err: any) {
      setError(err?.message || 'Could not process photo.');
    }
  };

  const selectCls =
    'h-9 px-3 text-xs font-semibold text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent';
  const fieldCls =
    'w-full h-10 px-3 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent';
  const labelCls = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1';

  return (
    <div className="space-y-3">
            {/* Symmetric 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Staff Records</span>
            <Users className="w-4 h-4 text-primary" />
          </div>
          <div className={`text-xl font-extrabold font-display tabular-nums mt-1 ${INK}`}>{totals.activeCount}</div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>{employees.length} total dossiers</div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Vault Documents</span>
            <FolderLock className="w-4 h-4 text-accent" />
          </div>
          <div className="text-xl font-extrabold font-display tabular-nums text-primary mt-2">
            {totals.totalVaultDocs}
          </div>
          <div className={`text-xs mt-0.5 tabular-nums ${MUTED}`}>
            {totals.nidVerifiedCount} with NID on file
          </div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Monthly Payroll Base</span>
            <Wallet className="w-4 h-4 text-primary" />
          </div>
          <div className={`text-xl font-extrabold font-display tabular-nums mt-1 ${INK}`}>
            {formatBDT(totals.payrollBase)}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>Scheduled active salaries</div>
        </div>

        <div className={`${SURFACE} px-4 py-3`}>
          <div className={`flex items-center justify-between text-xs font-semibold uppercase tracking-wide ${MUTED}`}>
            <span>Active Loan Balance</span>
            <Building2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl font-extrabold font-display tabular-nums text-amber-600 dark:text-amber-400 mt-2">
            {formatBDT(totals.totalLoan)}
          </div>
          <div className={`text-xs mt-0.5 ${MUTED}`}>Outstanding staff loans</div>
        </div>
      </div>

      {/* Employee Data Center Directory */}
      <section className={`${SURFACE} overflow-hidden`}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, NID, passport, role, phone..."
              className="w-full h-9 pl-9 pr-3 text-xs text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
            />
          </div>
          <Select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className={selectCls}>
            <option value="all">All Offices &amp; Projects</option>
            {branchOptions.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>
          <Select resetValue="active" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} className={selectCls}>
            <option value="active">Active Only</option>
            <option value="all">All Staff</option>
            <option value="inactive">Inactive</option>
          </Select>
        <div className="ml-auto flex items-center gap-2 shrink-0">
{isAdmin && (
          <a
            href={modalHash('employees', 'add-employee')}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              openAddModal();
            }}
            className="h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4" /> Add Employee
          </a>
        )}
</div>
</div>

        {filtered.length === 0 ? (
          <div className={`px-6 py-12 text-center text-sm ${MUTED}`}>No employees match your filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="m-stack w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-700/80 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Role &amp; Office</th>
                  <th className="px-4 py-3">Identification</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3 text-right">Base Salary</th>
                  <th className="px-4 py-3 text-right">Loan Limit</th>
                  <th className="px-4 py-3 text-right">Vault Files</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((s) => {
                  const emp = s.employee;
                  const initials = emp.name
                    .split(' ')
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((p) => p[0].toUpperCase())
                    .join('');
                  const docCount = emp.documentCount || 0;
                  const empHref = modalHash('employees', 'employee', emp.id);
                  const limitHref = modalHash('employees', 'loan-limit', emp.id);
                  const editHref = modalHash('employees', 'edit-employee', emp.id);
                  const handleEmpClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    onOpenEmployee(emp);
                  };
                  return (
                    <tr
                      key={emp.id}
                      className="hover:bg-slate-50/90 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <a href={empHref} onClick={handleEmpClick} className="block min-w-0">
                          <div className="flex items-center gap-3">
                            {emp.photoUrl ? (
                              <img
                                src={emp.photoUrl}
                                alt={emp.name}
                                className="w-9 h-9 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-xl bg-primary text-on-primary grid place-items-center text-[11px] font-bold shrink-0">
                                {initials || <User className="w-4 h-4" />}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className={`font-bold truncate ${INK}`}>{emp.name}</div>
                              <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                {emp.code}
                                {!emp.active && <span className="ml-1.5 text-rose-500 font-sans">· Inactive</span>}
                              </div>
                            </div>
                          </div>
                        </a>
                      </td>
                      <td className="px-4 py-3">
                        <a href={empHref} onClick={handleEmpClick} className="block min-w-0">
                          <div className={`font-semibold ${INK}`}>{emp.role}</div>
                          <div className={`text-[11px] ${MUTED}`}>{emp.branch || 'Unassigned'}</div>
                        </a>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <a href={empHref} onClick={handleEmpClick} className="block min-w-0">
                          {emp.nidNumber ? (
                            <div className={`font-mono font-semibold flex items-center gap-1.5 ${INK}`}>
                              <IdCard className="w-3.5 h-3.5 text-primary shrink-0" />
                              <span>NID {emp.nidNumber}</span>
                            </div>
                          ) : emp.passportNumber ? (
                            <div className={`font-mono font-semibold ${INK}`}>PP {emp.passportNumber}</div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">No ID on file</span>
                          )}
                          {emp.bloodGroup && (
                            <div className={`text-[11px] mt-0.5 ${MUTED}`}>Blood: {emp.bloodGroup}</div>
                          )}
                        </a>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                        <a href={empHref} onClick={handleEmpClick} className="block min-w-0">
                          {emp.phone ? (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3 h-3 text-slate-400" /> {emp.phone}
                            </span>
                          ) : (
                            '—'
                          )}
                          {emp.email && (
                            <div className={`text-[11px] truncate max-w-[160px] ${MUTED}`}>{emp.email}</div>
                          )}
                        </a>
                      </td>
                      <td className={`px-4 py-3 text-right font-bold tabular-nums ${INK}`}>
                        <a href={empHref} onClick={handleEmpClick} className="block">
                          {formatBDT(emp.monthlySalaryPaisa)}
                        </a>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="inline-flex flex-col items-end gap-0.5">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`font-bold ${
                                emp.loanLimitPaisa > 0
                                  ? s.activeLoanPaisa >= emp.loanLimitPaisa
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : INK
                                  : 'text-slate-400 dark:text-slate-500 font-medium'
                              }`}
                            >
                              {emp.loanLimitPaisa > 0 ? formatBDT(emp.loanLimitPaisa) : 'No limit'}
                            </span>
                            {isAdmin && (
                              <a
                                href={limitHref}
                                onClick={(e) => {
                                  if (!isPlainLeftClick(e)) return;
                                  e.preventDefault();
                                  openLoanLimitModal(emp);
                                }}
                                className="h-6 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:border-accent text-[10.5px] font-semibold text-primary inline-flex items-center"
                                title={`Set loan limit for ${emp.name}`}
                              >
                                {emp.loanLimitPaisa > 0 ? 'Edit' : 'Set'}
                              </a>
                            )}
                          </div>
                          {s.activeLoanPaisa > 0 && (
                            <div
                              className={`text-[10.5px] ${
                                emp.loanLimitPaisa > 0 && s.activeLoanPaisa >= emp.loanLimitPaisa
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : MUTED
                              }`}
                            >
                              Active: {formatBDT(s.activeLoanPaisa)}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <a
                          href={empHref}
                          onClick={handleEmpClick}
                          className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                            docCount > 0
                              ? 'text-primary'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          {docCount} {docCount === 1 ? 'file' : 'files'}
                        </a>
                      </td>
                      <td data-role="actions" className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={empHref}
                            onClick={handleEmpClick}
                            className="h-7 px-2.5 rounded-lg border border-accent-border dark:border-brand-800/70 bg-accent-soft/80 dark:bg-primary/15 text-primary hover:bg-accent-soft dark:hover:bg-primary/25 text-[11px] font-bold inline-flex items-center transition-colors"
                          >
                            Open Vault
                          </a>
                          {isAdmin && (
                            <a
                              href={editHref}
                              onClick={(e) => {
                                if (!isPlainLeftClick(e)) return;
                                e.preventDefault();
                                openEditModal(emp);
                              }}
                              className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#1E293B] dark:hover:text-white inline-grid place-items-center"
                              title="Edit profile"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit employee profile' : 'Add employee profile'}
          data-pace-route={editing ? `edit-employee/${editing.id}` : 'add-employee'}
          className="no-print fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-sm"
        >
          <ScrollLock />
          <div className="bg-surface w-full max-w-3xl max-h-[92vh] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className={`text-base font-bold ${INK}`}>
                  {editing ? `Edit Employee Dossier · ${editing.code}` : 'New Employee Dossier'}
                </h2>
                <p className={`text-[11px] ${MUTED}`}>
                  Stored directly in the server database. Upload ID scans &amp; photos inside the employee vault after saving.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-50/70 dark:bg-slate-900/40">
              {([
                { id: 'identity', label: '1. Role & Photo' },
                { id: 'official', label: '2. Official IDs' },
                { id: 'contact', label: '3. Address & Emergency' },
                { id: 'banking', label: '4. Banking & Notes' },
              ] as const).map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setFormSection(sec.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-bold transition-colors ${
                    formSection === sec.id
                      ? 'bg-primary text-on-primary'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-surface dark:hover:bg-slate-800'
                  }`}
                >
                  {sec.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto flex-1">
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {error}
                </div>
              )}

              {formSection === 'identity' && (
                <div className="space-y-4">
                  <div className="flex items-center gap-4">
                    {photoUrl ? (
                      <img
                        src={photoUrl}
                        alt="Avatar"
                        className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 grid place-items-center shrink-0">
                        <User className="w-6 h-6" />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCameraOpen(true)}
                        className="h-9 px-3 rounded-xl border border-accent-border dark:border-brand-800/70 bg-accent-soft dark:bg-primary/15 text-xs font-semibold text-primary hover:bg-brand-100 dark:hover:bg-primary/25 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5" /> Take Photo
                      </button>
                      <label className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-surface dark:hover:bg-slate-800 text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" /> Upload
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                      </label>
                      {photoUrl && (
                        <button
                          type="button"
                          onClick={() => setPhotoUrl('')}
                          className="text-xs text-rose-600 dark:text-rose-400 hover:underline px-2"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Full Name *</label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Employee full name"
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Staff Code (Auto if blank)</label>
                      <input
                        type="text"
                        disabled={Boolean(editing)}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder="EMP-001"
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Role / Designation *</label>
                      <input
                        type="text"
                        required
                        value={role}
                        onChange={(e) => setRole(e.target.value)}
                        placeholder="e.g. Field Engineer"
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Department / Office *</label>
                      <Select
                        required
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className={fieldCls}
                        aria-label="Employee department or office"
                      >
                        <option value="">{activeDepartments.length ? 'Select department / office' : 'No saved departments / offices'}</option>
                        {departmentOptions.map((item) => (
                          <option key={item} value={item}>{item}</option>
                        ))}
                        {/* Preserve an existing assignment if an administrator has since archived it. */}
                        {department && !departmentOptions.some((item) => item.toLowerCase() === department.toLowerCase()) && (
                          <option value={department}>{department} (archived)</option>
                        )}
                      </Select>
                      {!activeDepartments.length && (
                        <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                          Add an active department or office in Admin → Channels &amp; Offices first.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Branch / Project (optional)</label>
                      <ComboInput
                        value={branch}
                        onChange={setBranch}
                        options={branchOptions}
                        placeholder="Select or enter branch/project..."
                        ariaLabel="Branch or project"
                        className={fieldCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>Monthly Base Salary (BDT ৳)</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={monthlySalary}
                        onChange={(e) => setMonthlySalary(sanitizePositiveAmountInput(e.target.value))}
                        placeholder="Enter monthly salary"
                        className={`${fieldCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Loan Limit (BDT ৳)</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={loanLimit}
                        onChange={(e) => setLoanLimit(sanitizePositiveAmountInput(e.target.value))}
                        placeholder="0 = No limit"
                        className={`${fieldCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Joined Date</label>
                      <DatePicker value={joinedDate} onChange={setJoinedDate} ariaLabel="Joined date" className={fieldCls} />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Phone</label>
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Enter phone number"
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Email</label>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Enter email address"
                        className={fieldCls}
                      />
                    </div>
                  </div>

                  {editing && (
                    <div className="flex items-center pt-1">
                      <label className={`inline-flex items-center gap-2 text-xs font-semibold cursor-pointer ${INK}`}>
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="w-4 h-4 accent-primary"
                        />
                        Active Staff Member
                      </label>
                    </div>
                  )}
                </div>
              )}

              {formSection === 'official' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>NID / Smart Card No.</label>
                      <input
                        type="text"
                        value={nidNumber}
                        onChange={(e) => setNidNumber(e.target.value)}
                        placeholder="10 or 17 digit NID"
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Passport No.</label>
                      <input
                        type="text"
                        value={passportNumber}
                        onChange={(e) => setPassportNumber(e.target.value)}
                        placeholder="Passport number"
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>e-TIN Number</label>
                      <input
                        type="text"
                        value={tinNumber}
                        onChange={(e) => setTinNumber(e.target.value)}
                        placeholder="Tax ID number"
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Date of Birth</label>
                      <DatePicker value={dateOfBirth} onChange={setDateOfBirth} ariaLabel="Date of birth" className={fieldCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Blood Group</label>
                      <Select value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className={fieldCls}>
                        <option value="">Select blood group</option>
                        {BLOOD_GROUPS.map((bg) => (
                          <option key={bg} value={bg}>
                            {bg}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Father&apos;s Name</label>
                      <input
                        type="text"
                        value={fatherName}
                        onChange={(e) => setFatherName(e.target.value)}
                        placeholder="Father's full name"
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Mother&apos;s Name</label>
                      <input
                        type="text"
                        value={motherName}
                        onChange={(e) => setMotherName(e.target.value)}
                        placeholder="Mother's full name"
                        className={fieldCls}
                      />
                    </div>
                  </div>
                </div>
              )}

              {formSection === 'contact' && (
                <div className="space-y-4">
                  <div>
                    <label className={labelCls}>Present Address</label>
                    <input
                      type="text"
                      value={presentAddress}
                      onChange={(e) => setPresentAddress(e.target.value)}
                      placeholder="Current residential address"
                      className={fieldCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Permanent Address</label>
                    <input
                      type="text"
                      value={permanentAddress}
                      onChange={(e) => setPermanentAddress(e.target.value)}
                      placeholder="Permanent / NID address"
                      className={fieldCls}
                    />
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className={`text-xs font-bold uppercase tracking-wider mb-3 ${MUTED}`}>
                      Emergency Contact
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className={labelCls}>Contact Name</label>
                        <input
                          type="text"
                          value={emergencyContactName}
                          onChange={(e) => setEmergencyContactName(e.target.value)}
                          placeholder="Full name"
                          className={fieldCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Relationship</label>
                        <input
                          type="text"
                          value={emergencyContactRelation}
                          onChange={(e) => setEmergencyContactRelation(e.target.value)}
                          placeholder="Spouse, Parent, Sibling..."
                          className={fieldCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Emergency Phone</label>
                        <input
                          type="text"
                          value={emergencyContactPhone}
                          onChange={(e) => setEmergencyContactPhone(e.target.value)}
                          placeholder="Phone number"
                          className={fieldCls}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {formSection === 'banking' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Bank Name</label>
                      <input
                        type="text"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        placeholder="e.g. BRAC Bank, Dutch-Bangla Bank"
                        className={fieldCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Bank Account No.</label>
                      <input
                        type="text"
                        value={bankAccountNo}
                        onChange={(e) => setBankAccountNo(e.target.value)}
                        placeholder="Account number"
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>bKash / Nagad No.</label>
                    <input
                      type="text"
                      value={bkashNagadNo}
                      onChange={(e) => setBkashNagadNo(e.target.value)}
                      placeholder="Mobile wallet number"
                      className={`${fieldCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>HR / Vault Notes</label>
                    <textarea
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional dossier remarks..."
                      className="w-full p-3 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 px-4 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold disabled:opacity-60"
                >
                  {busy ? 'Saving...' : editing ? 'Save Changes' : 'Create Dossier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CameraCaptureModal
        isOpen={cameraOpen}
        title="Take Employee Photo"
        maxWidth={320}
        quality={0.85}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => setPhotoUrl(file.data)}
      />

      {loanLimitTarget && isAdmin && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Set employee loan limit"
          data-pace-route={`loan-limit/${loanLimitTarget.id}`}
          className="no-print fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm"
        >
          <ScrollLock />
          <div className="bg-surface w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className={`text-sm font-bold ${INK}`}>Loan Limit · {loanLimitTarget.name}</h2>
                <p className={`text-[11px] ${MUTED}`}>{loanLimitTarget.code} · {loanLimitTarget.role}</p>
              </div>
              <button
                type="button"
                onClick={() => setLoanLimitTarget(null)}
                className="w-8 h-8 rounded-lg grid place-items-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveLoanLimit} className="p-5 space-y-4">
              {loanLimitError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{loanLimitError}</span>
                </div>
              )}
              <div>
                <label className={labelCls}>Maximum Active Loan Limit (BDT ৳)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={loanLimitValue}
                  onChange={(e) => setLoanLimitValue(sanitizePositiveAmountInput(e.target.value))}
                  placeholder="0 = No limit"
                  className={`${fieldCls} font-mono font-bold tabular-nums`}
                />
                <p className={`text-[11px] mt-1.5 ${MUTED}`}>
                  Leave blank or enter 0 to allow unlimited loans. Active loans exceeding this limit cannot be issued.
                </p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                {loanLimitTarget.loanLimitPaisa > 0 ? (
                  <button
                    type="button"
                    disabled={loanLimitBusy}
                    onClick={() => setLoanLimitValue('0')}
                    className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    Remove limit
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLoanLimitTarget(null)}
                    className="h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loanLimitBusy}
                    className="h-9 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold disabled:opacity-60"
                  >
                    {loanLimitBusy ? 'Saving...' : 'Save Limit'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
