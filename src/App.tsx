import React, { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import type {
  ActivityEvent,
  AppUser,
  AuditChainEntry,
  ChainVerificationResult,
  DepartmentRecord,
  Employee,
  EmployeeLoan,
  EmployeeSpendStat,
  EmployeeAdvance,
  LedgerHead,
  LedgerKind,
  LedgerTransaction,
  PeriodLock,
  RentItem,
  RentPayment,
  SalaryPayment,
} from './types';
import { type LedgerView } from './components/Sidebar';
import { AppShell } from './components/AppShell';
import { Dashboard } from './components/Dashboard';
import { StatementSheet } from './components/StatementSheet';
import { TransactionsLedger } from './components/TransactionsLedger';
import { RentTab } from './components/RentTab';
import { EmployeesTab } from './components/EmployeesTab';
import { EmployeeProfileModal } from './components/EmployeeProfileModal';
import { SalaryTab } from './components/SalaryTab';
import { LoansTab } from './components/LoansTab';
import { AuditIntegrityTab } from './components/AuditIntegrityTab';
import { TransactionModal } from './components/TransactionModal';
import { EntryWizardModal } from './components/EntryWizard';
import { TransactionDetailModal } from './components/TransactionDetailModal';
import { MaintenanceOverlay } from './components/MaintenanceOverlay';
import { PaymentSlipModal } from './components/PaymentSlipModal';
import type { AdminTabId } from './components/AdminPanel';
import {
  loadActivity,
  loadAuditChain,
  loadDepartments,
  loadEmployee,
  loadEmployees,
  loadAdvances,
  loadHeads,
  loadLoans,
  loadEmployeeSpendStats,
  loadTransaction,
  loadPeriodLocks,
  loadRentItems,
  loadRentPayments,
  loadSalaries,
  loadTransactions,
  loadUserAvatars,
  subscribeToCloud,
  verifyAuditChain,
} from './utils/cloud';
import { changePassword, getCurrentUser, updatePreferences } from './utils/auth';
import { canEditRole, canViewAuditRole } from './utils/roles';
import { hideSplash } from './utils/splash';
import { applyTheme, type Theme, type ThemeOrigin } from './utils/theme';
import { createLatestSaver } from './utils/latestSaver';
import { lazyNamed } from './utils/lazyNamed';
import { installModalBackNavigation } from './utils/modalHistory';
import { extractModalLayers, pageHashForView, viewFromHash as resolveViewFromHash } from './utils/appRoutes';

const AdminPanel = lazyNamed(() => import('./components/AdminPanel'), 'AdminPanel');
const ChangePasswordModal = lazyNamed(() => import('./components/ChangePasswordModal'), 'ChangePasswordModal');
const ProfileModal = lazyNamed(() => import('./components/ProfileModal'), 'ProfileModal');

const VIEWS: LedgerView[] = ['home', 'ledger', 'sheet', 'rent', 'employees', 'salary', 'loans', 'audit'];
const ADMIN_TABS: readonly AdminTabId[] = ['accounts', 'bin', 'channels', 'activity', 'backup', 'security', 'import', 'appearance'];
const EMP_TABS = ['vault', 'vouchers', 'salaries', 'loans'] as const;
type EmpTabId = (typeof EMP_TABS)[number];

// The current page is reflected in a descriptive hash URL; nested modal paths still map
// to their parent tab so refreshes never accidentally switch the underlying page.
function viewFromHash(): LedgerView {
  const view = resolveViewFromHash(window.location.hash);
  return view && VIEWS.includes(view) ? view : 'home';
}

interface AppProps {
  currentUser: AppUser;
  onLock: () => void;
}

export default function App({ currentUser, onLock }: AppProps) {
  const [user, setUser] = useState<AppUser>(currentUser);
  useEffect(() => setUser(currentUser), [currentUser]);

  const isAdmin = user.role === 'admin';
  // Admin and accountant may enter, edit and void. Every other role is read-only.
  const canEdit = canEditRole(user.role);
  const canSeeAudit = canViewAuditRole(user.role);

  const [currentView, setCurrentView] = useState<LedgerView>(viewFromHash);
  const activeView: LedgerView = VIEWS.includes(currentView) && (currentView !== 'audit' || canSeeAudit) ? currentView : 'home';
  const [routeState, setRouteState] = useState<{ layers: string[]; syncId: number }>(() => ({
    layers: extractModalLayers(window.location.hash),
    syncId: 1,
  }));

  useEffect(() => {
    if (canSeeAudit || currentView !== 'audit') return;
    const state = window.history.state && typeof window.history.state === 'object'
      ? window.history.state as Record<string, unknown>
      : {};
    window.history.replaceState({ ...state, __paceView: 'home', __paceModalDepth: 0, __paceModalPushed: 0, __paceModalRoutes: [] }, '', pageHashForView('home'));
    setCurrentView('home');
  }, [canSeeAudit, currentView]);

  // Every tab starts at the top instantly, before paint. Otherwise the previous tab's scroll
  // offset carries over and html's smooth scrolling animates it, which looks like a shake.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeView]);

  // Modal layers get their own history entries, so browser Back dismisses an
  // overlay before navigating away from the current tab.
  useEffect(() => installModalBackNavigation(), []);

  const navigateTo = useCallback((view: LedgerView) => {
    if (!VIEWS.includes(view) || view === activeView) return;
    if (view === 'audit' && !canSeeAudit) return;

    const currentState = window.history.state && typeof window.history.state === 'object'
      ? window.history.state as Record<string, unknown>
      : {};
    const modalOpen = Boolean(document.querySelector(
      '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
    ));
    const nextState = { ...currentState, __paceView: view, __paceModalDepth: 0, __paceModalPushed: 0, __paceModalRoutes: [] };

    // If a modal action changes tabs (for example, editing an employee), replace
    // the modal entry with the destination page instead of leaving a stale layer.
    const destination = pageHashForView(view);
    if (modalOpen) window.history.replaceState(nextState, '', destination);
    else window.history.pushState(nextState, '', destination);
    setCurrentView(view);
  }, [activeView, canSeeAudit]);

  useEffect(() => {
    const onHash = () => {
      // A signed-in user should never land on the public login route.
      if (window.location.hash === '#login') {
        const state = window.history.state && typeof window.history.state === 'object'
          ? window.history.state as Record<string, unknown>
          : {};
        window.history.replaceState({ ...state, __paceView: 'home', __paceModalDepth: 0, __paceModalPushed: 0, __paceModalRoutes: [] }, '', pageHashForView('home'));
        setCurrentView('home');
        setRouteState((prev) => ({ layers: [], syncId: prev.syncId + 1 }));
        return;
      }
      setCurrentView(viewFromHash());
      setRouteState((prev) => ({
        layers: extractModalLayers(window.location.hash),
        syncId: prev.syncId + 1,
      }));
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  const lastUserIdRef = useRef(user.id);
  useEffect(() => {
    if (lastUserIdRef.current === user.id) return;
    lastUserIdRef.current = user.id;
    const state = window.history.state && typeof window.history.state === 'object'
      ? window.history.state as Record<string, unknown>
      : {};
    window.history.replaceState({ ...state, __paceView: 'home', __paceModalDepth: 0, __paceModalPushed: 0, __paceModalRoutes: [] }, '', pageHashForView('home'));
    setCurrentView('home');
    setRouteState((prev) => ({ layers: [], syncId: prev.syncId + 1 }));
  }, [user.id]);

  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [employeeStats, setEmployeeStats] = useState<EmployeeSpendStat[]>([]);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const [loadedDetailTx, setLoadedDetailTx] = useState<LedgerTransaction | null>(null);
  const [heads, setHeads] = useState<LedgerHead[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [locks, setLocks] = useState<PeriodLock[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [salaries, setSalaries] = useState<SalaryPayment[]>([]);
  const [loans, setLoans] = useState<EmployeeLoan[]>([]);
  const [advances, setAdvances] = useState<EmployeeAdvance[]>([]);
  const [rentItems, setRentItems] = useState<RentItem[]>([]);
  const [rentPayments, setRentPayments] = useState<RentPayment[]>([]);
  const [audit, setAudit] = useState<AuditChainEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [verification, setVerification] = useState<ChainVerificationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [maintenance, setMaintenance] = useState<{ on: boolean; since?: number }>({ on: false });

  useEffect(() => {
    if (!loading) hideSplash();
  }, [loading]);

  const [txModal, setTxModal] = useState<{
    open: boolean;
    kind: LedgerKind;
    head?: string;
    editing: LedgerTransaction | null;
    duplicating: LedgerTransaction | null;
  }>({
    open: false,
    kind: 'expense',
    editing: null,
    duplicating: null,
  });
  const [detailTxId, setDetailTxId] = useState<string | null>(null);
  const [profileEmpId, setProfileEmpId] = useState<string | null>(null);
  const [loadedProfileEmp, setLoadedProfileEmp] = useState<Employee | null>(null);
  const [employeeRouteTab, setEmployeeRouteTab] = useState<EmpTabId>('vault');
  const [employeeRouteSlipId, setEmployeeRouteSlipId] = useState<string | null>(null);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [adminRouteTab, setAdminRouteTab] = useState<AdminTabId>('accounts');
  const [adminRouteImportOpen, setAdminRouteImportOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [profileRouteMode, setProfileRouteMode] = useState<'view' | 'edit'>('view');
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [globalSlipId, setGlobalSlipId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const saveTheme = useMemo(
    () => createLatestSaver<Theme>(updatePreferences, (e) => showToast((e as Error)?.message || 'Could not save theme preference')),
    [showToast],
  );
  const handleSelectTheme = useCallback((next: Theme, origin?: ThemeOrigin) => {
    applyTheme(next, origin ? { origin } : undefined);
    saveTheme(next);
  }, [saveTheme]);

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  // The Daily Ledger fetches its own filtered page, so it needs a nudge when ledger data changes.
  const [ledgerRevision, setLedgerRevision] = useState(0);
  const bumpLedger = useCallback(() => setLedgerRevision((n) => n + 1), []);
  const txSignature = useRef('');

  const refreshTransactions = useCallback(async () => {
    try {
      const d = await loadTransactions({ limit: 50 });
      const signature = JSON.stringify([d.totalCount, d.items]);
      if (signature !== txSignature.current) {
        const firstLoad = txSignature.current === '';
        txSignature.current = signature;
        if (!firstLoad) bumpLedger();
      }
      setTransactions((prev) => (same(prev, d.items) ? prev : d.items));
    } catch {   }
  }, [bumpLedger]);

  const refreshHeads = useCallback(async () => {
    try {
      const d = await loadHeads();
      setHeads((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshDepartments = useCallback(async () => {
    try {
      const d = await loadDepartments();
      setDepartments((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshLocks = useCallback(async () => {
    try {
      const d = await loadPeriodLocks();
      setLocks((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshEmployees = useCallback(async () => {
    try {
      const d = await loadEmployees();
      setEmployees((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshEmployeeStats = useCallback(async () => {
    try {
      const d = await loadEmployeeSpendStats();
      setEmployeeStats((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshFlaggedCount = useCallback(async () => {
    if (!canSeeAudit) { setFlaggedCount(0); return; }
    try {
      const d = await loadTransactions({ limit: 1, auditFilter: 'flagged_or_changed' });
      setFlaggedCount(d.totalCount);
    } catch {   }
  }, [canSeeAudit]);

  const refreshSalaries = useCallback(async () => {
    try {
      const d = await loadSalaries();
      setSalaries((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshLoans = useCallback(async () => {
    try {
      const d = await loadLoans();
      setLoans((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshAdvances = useCallback(async () => {
    try {
      const d = await loadAdvances();
      setAdvances((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshRentItems = useCallback(async () => {
    try {
      const d = await loadRentItems();
      setRentItems((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshRentPayments = useCallback(async () => {
    try {
      const d = await loadRentPayments();
      setRentPayments((prev) => (same(prev, d) ? prev : d));
    } catch {   }
  }, []);

  const refreshAuditList = useCallback(async () => {
    if (!canSeeAudit) { setAudit([]); setVerification(null); return; }
    try {
      const chain = await loadAuditChain();
      setAudit((prev) => (same(prev, chain) ? prev : chain));
      setVerification(null);
    } catch {   }
  }, [canSeeAudit]);

  const refreshAudit = useCallback(async () => {
    if (!canSeeAudit) return;
    try {
      const [chain, check] = await Promise.all([loadAuditChain(), verifyAuditChain()]);
      setAudit((prev) => (same(prev, chain) ? prev : chain));
      setVerification((prev) => (same(prev, check) ? prev : check));
    } catch {   }
  }, [canSeeAudit]);

  const refreshActivity = useCallback(async () => {
    if (!isAdmin) { setActivity([]); return; }
    try {
      const [act, av] = await Promise.all([loadActivity(), loadUserAvatars().catch(() => ({}))]);
      setActivity((prev) => (same(prev, act) ? prev : act));
      setAvatars((prev) => (same(prev, av) ? prev : av));
    } catch {   }
  }, [isAdmin]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      refreshTransactions(),
      refreshHeads(),
      refreshDepartments(),
      refreshLocks(),
      refreshEmployees(),
      refreshEmployeeStats(),
      refreshFlaggedCount(),
      refreshSalaries(),
      refreshLoans(),
      refreshAdvances(),
      refreshRentItems(),
      refreshRentPayments(),
      refreshActivity(),
    ]);
  }, [
    refreshTransactions,
    refreshHeads,
    refreshDepartments,
    refreshLocks,
    refreshEmployees,
    refreshEmployeeStats,
    refreshFlaggedCount,
    refreshSalaries,
    refreshLoans,
    refreshAdvances,
    refreshRentItems,
    refreshRentPayments,
    refreshActivity,
  ]);

  useEffect(() => {
    let alive = true;
    refreshAll()
      .catch((e: any) => {
        if (alive) showToast(e?.message || 'Could not load ledger data');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    const onMaintenance = (m: { on: boolean; since?: number }) => {
      if (!alive) return;
      setMaintenance((prev) => {
        if (prev.on && !m.on) void refreshAll();
        return m.on ? { on: true, since: m.since ?? prev.since ?? Date.now() } : { on: false };
      });
    };
    const onBlocked = () => onMaintenance({ on: true, since: Date.now() });
    window.addEventListener('pace-maintenance', onBlocked);

    const unsubscribe = subscribeToCloud({
      transactions: async () => { await Promise.all([refreshTransactions(), refreshEmployeeStats(), refreshFlaggedCount()]); },
      heads: refreshHeads,
      departments: refreshDepartments,
      locks: refreshLocks,
      employees: async () => { await Promise.all([refreshEmployees(), refreshEmployeeStats()]); },
      salaries: refreshSalaries,
      loans: refreshLoans,
      advances: refreshAdvances,
      rentItems: refreshRentItems,
      rentPayments: refreshRentPayments,
      audit: refreshAuditList,
      activity: refreshActivity,
      me: async () => {
        const me = await getCurrentUser();
        if (!me) return;
        setUser((prev) => (prev.id === me.id && prev.role === me.role && prev.displayName === me.displayName ? prev : me));
      },
      maintenance: onMaintenance,
    });

    return () => {
      alive = false;
      window.removeEventListener('pace-maintenance', onBlocked);
      unsubscribe();
    };
  }, [
    refreshAll,
    refreshTransactions,
    refreshHeads,
    refreshDepartments,
    refreshLocks,
    refreshEmployees,
    refreshEmployeeStats,
    refreshFlaggedCount,
    refreshSalaries,
    refreshLoans,
    refreshAdvances,
    refreshRentItems,
    refreshRentPayments,
    refreshAuditList,
    refreshActivity,
    showToast,
  ]);

  useEffect(() => {
    if (activeView === 'audit' && canSeeAudit) void refreshAudit();
  }, [activeView, canSeeAudit, refreshAudit]);

  useEffect(() => {
    let active = true;
    if (!detailTxId) { setLoadedDetailTx(null); return; }
    const cached = transactions.find((tx) => tx.id === detailTxId);
    if (cached) { setLoadedDetailTx(cached); return; }
    setLoadedDetailTx(null);
    loadTransaction(detailTxId).then((tx) => { if (active) setLoadedDetailTx(tx); }).catch(() => { if (active) setLoadedDetailTx(null); });
    return () => { active = false; };
  }, [detailTxId, transactions]);

  const detailTx = useMemo(
    () => (detailTxId ? transactions.find((t) => t.id === detailTxId) || loadedDetailTx : null),
    [detailTxId, transactions, loadedDetailTx],
  );

  useEffect(() => {
    let active = true;
    if (!profileEmpId) { setLoadedProfileEmp(null); return; }
    const cached = employees.find((e) => e.id === profileEmpId);
    if (cached) { setLoadedProfileEmp(cached); return; }
    setLoadedProfileEmp(null);
    loadEmployee(profileEmpId)
      .then((emp) => { if (active) setLoadedProfileEmp(emp); })
      .catch(() => { if (active) setLoadedProfileEmp(null); });
    return () => { active = false; };
  }, [profileEmpId, employees]);

  const profileEmp = useMemo(
    () => (profileEmpId ? employees.find((e) => e.id === profileEmpId) || loadedProfileEmp : null),
    [profileEmpId, employees, loadedProfileEmp],
  );

  const employeeStatsMap = useMemo(
    () => new Map(employeeStats.map((stat) => [stat.employee.id, stat])),
    [employeeStats],
  );
  const activeLoansCount = useMemo(
    () => loans.filter((l) => l.status === 'active').length,
    [loans],
  );

  const openNewTx = useCallback((kind: LedgerKind, head?: string) => {
    setTxModal({ open: true, kind, head, editing: null, duplicating: null });
  }, []);

  const openEditTx = useCallback((tx: LedgerTransaction) => {
    setTxModal({ open: true, kind: tx.kind, editing: tx, duplicating: null });
  }, []);

  const openDuplicateTx = useCallback((tx: LedgerTransaction) => {
    if ((tx.categoryGroup || 'general') !== 'general') {
      showToast('Salary, loan and rent entries cannot be repeated. Add a new entry instead.');
      return;
    }
    setTxModal({ open: true, kind: tx.kind, editing: null, duplicating: tx });
  }, [showToast]);

  const transactionsRef = useRef(transactions);
  transactionsRef.current = transactions;
  const hydratedSyncIdRef = useRef(0);
  const txLookupSeqRef = useRef(0);

  useEffect(() => {
    if (loading) return;
    if (hydratedSyncIdRef.current === routeState.syncId) return;
    hydratedSyncIdRef.current = routeState.syncId;
    const layers = routeState.layers;
    const reqSeq = ++txLookupSeqRef.current;

    const detailLayer = layers.find((l) => l.startsWith('transaction/'));
    setDetailTxId(detailLayer ? detailLayer.slice('transaction/'.length) || null : null);

    const editLayer = canEdit ? layers.find((l) => l.startsWith('edit-entry/')) : undefined;
    const dupLayer = canEdit ? layers.find((l) => l.startsWith('duplicate-entry/')) : undefined;
    const newLayer = canEdit && layers.includes('new-entry');

    if (editLayer) {
      const id = editLayer.slice('edit-entry/'.length);
      const cached = transactionsRef.current.find((t) => t.id === id);
      if (cached) openEditTx(cached);
      else if (id) {
        loadTransaction(id)
          .then((tx) => { if (txLookupSeqRef.current === reqSeq) openEditTx(tx); })
          .catch(() => { if (txLookupSeqRef.current === reqSeq) showToast('Ledger entry could not be found.'); });
      }
    } else if (dupLayer) {
      const id = dupLayer.slice('duplicate-entry/'.length);
      const cached = transactionsRef.current.find((t) => t.id === id);
      if (cached) openDuplicateTx(cached);
      else if (id) {
        loadTransaction(id)
          .then((tx) => { if (txLookupSeqRef.current === reqSeq) openDuplicateTx(tx); })
          .catch(() => { if (txLookupSeqRef.current === reqSeq) showToast('Ledger entry could not be found.'); });
      }
    } else if (newLayer) {
      openNewTx('expense');
    } else {
      setTxModal((m) => (m.open ? { ...m, open: false, editing: null, duplicating: null } : m));
    }

    const empLayer = layers.find((l) => l.startsWith('employee/'));
    if (empLayer) {
      const [, empId = '', tabCandidate = ''] = empLayer.split('/');
      setProfileEmpId(empId || null);
      setEmployeeRouteTab(EMP_TABS.includes(tabCandidate as EmpTabId) ? (tabCandidate as EmpTabId) : 'vault');
      const stackedSlip = layers.find((l) => l.startsWith('payment-slip/'));
      setEmployeeRouteSlipId(stackedSlip ? stackedSlip.slice('payment-slip/'.length) || null : null);
    } else {
      setProfileEmpId(null);
      setEmployeeRouteTab('vault');
      setEmployeeRouteSlipId(null);
    }

    const adminLayer = isAdmin ? layers.find((l) => l === 'admin' || l.startsWith('admin/')) : undefined;
    if (adminLayer) {
      const tabPart = adminLayer.startsWith('admin/') ? adminLayer.slice('admin/'.length) : 'accounts';
      setAdminRouteTab(ADMIN_TABS.includes(tabPart as AdminTabId) ? (tabPart as AdminTabId) : 'accounts');
      setAdminRouteImportOpen(layers.includes('admin-import'));
      setIsAdminOpen(true);
    } else {
      setIsAdminOpen(false);
      setAdminRouteImportOpen(false);
    }

    const profileLayer = layers.find((l) => l === 'profile' || l === 'profile/edit');
    if (profileLayer) {
      setProfileRouteMode(profileLayer === 'profile/edit' ? 'edit' : 'view');
      setIsProfileOpen(true);
    } else {
      setIsProfileOpen(false);
    }

    setIsPasswordOpen(layers.includes('change-password'));

    const topSlipLayer = !empLayer && activeView !== 'salary'
      ? layers.find((l) => l.startsWith('payment-slip/'))
      : undefined;
    setGlobalSlipId(topSlipLayer ? topSlipLayer.slice('payment-slip/'.length) || null : null);
  }, [loading, routeState, canEdit, isAdmin, activeView, openEditTx, openDuplicateTx, openNewTx, showToast]);

  if (loading) return null;

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      {maintenance.on && <MaintenanceOverlay since={maintenance.since} />}

      <AppShell
        onGoHome={() => navigateTo('home')}
        currentView={activeView}
        onNavigate={navigateTo}
        userName={user.displayName}
        userRole={user.role}
        userPhotoUrl={user.photoUrl}
        isFather={Boolean(user.isFather)}
        onOpenProfile={() => setIsProfileOpen(true)}
        onLogout={onLock}
        onChangePassword={() => setIsPasswordOpen(true)}
        onOpenAdmin={isAdmin ? () => setIsAdminOpen(true) : undefined}
        onNewEntry={canEdit ? () => openNewTx('' as unknown as LedgerKind) : undefined}
        flaggedCount={flaggedCount}
        activeLoansCount={activeLoansCount}
        onSelectTheme={handleSelectTheme}
      >
          <main key={activeView} className="flex-1 min-w-0 min-h-[60vh] page-switch-in">
            {activeView === 'home' && (
              <Dashboard
                userName={user.displayName}
                onOpenEmployee={(emp) => setProfileEmpId(emp.id)}
                onGoSheet={() => navigateTo('sheet')}
                onGoEmployees={() => navigateTo('employees')}
              />
            )}

            {activeView === 'ledger' && (
              <TransactionsLedger
                transactions={transactions}
                refreshKey={ledgerRevision}
                heads={heads}
                departments={departments}
                employees={employees}
                rentItems={rentItems}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onEditTx={canEdit ? openEditTx : undefined}
                onDuplicateTx={canEdit ? openDuplicateTx : undefined}
                canEdit={canEdit}
                onOpenEmployee={(emp) => setProfileEmpId(emp.id)}
                onToast={showToast}
              />
            )}

            {activeView === 'sheet' && (
              <StatementSheet
                transactions={transactions}
                heads={heads}
                locks={locks}
                isAdmin={isAdmin}
                userName={user.displayName}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onEditTx={canEdit ? openEditTx : undefined}
                onDuplicateTx={canEdit ? openDuplicateTx : undefined}
                onLocksChanged={() => { void refreshLocks(); void refreshAuditList(); void refreshActivity(); }}
                onToast={showToast}
                routeLayers={routeState.layers}
                routeSyncId={routeState.syncId}
              />
            )}

            {activeView === 'rent' && (
              <RentTab
                rentItems={rentItems}
                rentPayments={rentPayments}
                departments={departments}
                transactions={transactions}
                isAdmin={isAdmin}
                canEdit={false}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onOpenTxId={(id) => setDetailTxId(id)}
                onChanged={() => void refreshAll()}
                onToast={showToast}
                routeLayers={routeState.layers}
                routeSyncId={routeState.syncId}
              />
            )}

            {activeView === 'employees' && (
              <EmployeesTab
                employees={employees}
                employeeStats={employeeStats}
                heads={heads}
                departments={departments}
                isAdmin={isAdmin}
                onOpenEmployee={(emp) => setProfileEmpId(emp.id)}
                onChanged={() => void refreshAll()}
                onToast={showToast}
                editingEmployee={editingEmp}
                onClearEditingEmployee={() => setEditingEmp(null)}
                routeLayers={routeState.layers}
                routeSyncId={routeState.syncId}
              />
            )}

            {activeView === 'salary' && (
              <SalaryTab
                employees={employees}
                salaries={salaries}
                loans={loans}
                advances={advances}
                heads={heads}
                departments={departments}
                transactions={transactions}
                isAdmin={false}
                canEdit={false}
                onOpenEmployee={(emp) => setProfileEmpId(emp.id)}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onOpenTxId={(id) => setDetailTxId(id)}
                onChanged={() => void refreshAll()}
                onToast={showToast}
                routeLayers={routeState.layers}
                routeSyncId={routeState.syncId}
              />
            )}

            {activeView === 'loans' && (
              <LoansTab
                employees={employees}
                loans={loans}
                heads={heads}
                departments={departments}
                transactions={transactions}
                isAdmin={false}
                canEdit={false}
                onOpenEmployee={(emp) => setProfileEmpId(emp.id)}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onOpenTxId={(id) => setDetailTxId(id)}
                onChanged={() => void refreshAll()}
                onToast={showToast}
                routeLayers={routeState.layers}
                routeSyncId={routeState.syncId}
              />
            )}

            {activeView === 'audit' && canSeeAudit && (
              <AuditIntegrityTab
                audit={audit}
                verification={verification}
                locks={locks}
                transactions={transactions}
                isAdmin={isAdmin}
                onVerifyNow={refreshAudit}
                onLocksChanged={() => { void refreshLocks(); void refreshAuditList(); void refreshActivity(); }}
                onOpenTx={(tx) => setDetailTxId(tx.id)}
                onOpenTxId={(id) => setDetailTxId(id)}
                onToast={showToast}
              />
            )}
          </main>
      </AppShell>

      <EntryWizardModal
        isOpen={txModal.open && !txModal.editing && !txModal.duplicating}
        onCancel={() => setTxModal((m) => ({ ...m, open: false }))}
        initialKind={txModal.kind}
        initialHead={txModal.head}
        heads={heads}
        departments={departments}
        employees={employees}
        rentItems={rentItems}
        transactions={transactions}
        onSaved={() => { bumpLedger(); void refreshAll(); }}
        onToast={showToast}
      />

      <TransactionModal
        isOpen={txModal.open && Boolean(txModal.editing || txModal.duplicating)}
        onClose={() => setTxModal((m) => ({ ...m, open: false, editing: null, duplicating: null }))}
        initialKind={txModal.kind}
        initialHead={txModal.head}
        editingTx={txModal.editing}
        duplicatingTx={txModal.duplicating}
        heads={heads}
        departments={departments}
        employees={employees}
        recentTransactions={transactions}
        isAdmin={isAdmin}
        isFather={Boolean(user.isFather)}
        onSaved={(saved, isEdit) => {
          showToast(
            isEdit
              ? user.isFather
                ? `${saved.voucherNo} updated`
                : `${saved.voucherNo} updated (edit logged)`
              : `${saved.voucherNo} saved`,
          );
          bumpLedger();
          void refreshAll();
        }}
      />

      <TransactionDetailModal
        tx={detailTx}
        currentView={activeView}
        isAdmin={isAdmin}
        isFather={Boolean(user.isFather)}
        canEdit={canEdit}
        onClose={() => setDetailTxId(null)}
        onEdit={(tx) => openEditTx(tx)}
        onDuplicate={canEdit ? (tx) => openDuplicateTx(tx) : undefined}
        onChanged={() => { bumpLedger(); void refreshAll(); }}
        onToast={showToast}
      />

      <EmployeeProfileModal
        refreshKey={ledgerRevision}
        employee={profileEmp}
        currentView={activeView}
        initialTab={employeeRouteTab}
        initialSlipId={employeeRouteSlipId}
        routeSyncId={routeState.syncId}
        stat={profileEmp ? employeeStatsMap.get(profileEmp.id) : undefined}
        salaries={salaries}
        loans={loans}
        advances={advances}
        isAdmin={isAdmin}
        onClose={() => setProfileEmpId(null)}
        onEditEmployee={(emp) => {
          setProfileEmpId(null);
          navigateTo('employees');
          // Closing the profile may step browser history back one entry. That step's
          // popstate re-syncs the modal layers, so open the edit form only afterwards;
          // otherwise the freshly opened form is closed again (it flickers and vanishes).
          const state = window.history.state && typeof window.history.state === 'object'
            ? window.history.state as Record<string, unknown>
            : {};
          const historyWillStepBack = Number(state.__paceModalPushed || 0) > 0;
          if (!historyWillStepBack) {
            setEditingEmp(emp);
            return;
          }
          let opened = false;
          const openEdit = () => {
            if (opened) return;
            opened = true;
            window.removeEventListener('popstate', openEdit);
            window.clearTimeout(fallback);
            setEditingEmp(emp);
          };
          const fallback = window.setTimeout(openEdit, 600);
          window.addEventListener('popstate', openEdit);
        }}
        onOpenTx={(tx) => setDetailTxId(tx.id)}
        onOpenTxId={(id) => setDetailTxId(id)}
        onChanged={() => void refreshAll()}
        onToast={showToast}
      />

      <AdminPanel
        isOpen={isAdminOpen}
        onClose={() => setIsAdminOpen(false)}
        currentView={activeView}
        initialTab={adminRouteTab}
        initialImportOpen={adminRouteImportOpen}
        routeSyncId={routeState.syncId}
        currentUser={user}
        onToast={showToast}
        onBinChanged={() => void refreshAll()}
        onUsersChanged={async () => {
          const me = await getCurrentUser();
          if (me) setUser(me);
          void refreshActivity();
        }}
        onFactoryReset={onLock}
        heads={heads}
        departments={departments}
        onHeadsChanged={() => { void refreshHeads(); void refreshActivity(); }}
        onDepartmentsChanged={() => { void refreshDepartments(); void refreshActivity(); }}
        activity={activity}
        avatars={avatars}
        onRestored={() => void refreshAll()}
      />

      <ProfileModal
        isOpen={isProfileOpen}
        currentView={activeView}
        initialMode={profileRouteMode}
        routeSyncId={routeState.syncId}
        user={user}
        onClose={() => {
          setIsProfileOpen(false);
          setProfileRouteMode('view');
        }}
        onUpdateUser={(u) => { setUser(u); void refreshActivity(); }}
        onLogout={onLock}
        onChangePassword={() => setIsPasswordOpen(true)}
      />

      <ChangePasswordModal
        isOpen={isPasswordOpen}
        onClose={() => setIsPasswordOpen(false)}
        onSave={async (cur, next) => {
          await changePassword(cur, next);
          setIsPasswordOpen(false);
          showToast('Password updated');
        }}
      />

      {globalSlipId && (
        <PaymentSlipModal
          salaryPaymentId={globalSlipId}
          onClose={() => setGlobalSlipId(null)}
          onToast={showToast}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-[110] rounded-xl bg-slate-900 dark:bg-primary text-white dark:text-on-primary px-4 py-3 text-xs font-semibold shadow-lg border border-slate-700/40 dark:border-brand-400/30"
        >
          {toast}
        </div>
      )}
    </div>
  );
}