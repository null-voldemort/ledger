import React, { useEffect, useState } from 'react';
import { X, UserPlus, Shield, KeyRound, UserX, UserCheck, RefreshCw, RotateCcw, Shuffle, Users, Archive, Lock, Eye, EyeOff, Edit3, FileSpreadsheet, SlidersHorizontal, History, Database, Palette } from 'lucide-react';
import { ActivityEvent, AppUser, AdminUserSummary, DepartmentRecord, LedgerHead, LedgerTransaction, SecurityEvent, UserRole } from '../types';
import { USER_ROLES, ROLE_DESCRIPTIONS, normalizeRole, roleLabel, roleOptionLabel } from '../utils/roles';
import { changePassword } from '../utils/auth';
import {
  adminUpdateUser,
  createUserAccount,
  disableUserAccount,
  listUsers,
  resetUserPassword,
  loadBin,
  restoreTransaction,
  loadSecurityLog,
} from '../utils/cloud';
import { formatStamp } from '../utils/activity';
import { formatBDT } from '../utils/money';
import { ScrollLock } from './ScrollLock';
import { ImportWizard } from './ImportWizard';
import { ActivityModal } from './ActivityModal';
import { BackupModal } from './BackupModal';
import { HeadsModal } from './HeadsModal';
import { LoginThemeSetting } from './LoginThemeSetting';
import { appendModalHash, isPlainLeftClick, modalHash } from '../utils/appRoutes';
import type { LedgerView } from './Sidebar';

import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_MESSAGE } from '../utils/passwordRules';
import { Select } from './Select';
const makePassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(12);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
};

const EVENT_LABELS: Record<string, string> = {
  setup_admin: 'Initial Admin setup',
  login_ok: 'Signed in',
  login_failed: 'Wrong password',
  login_locked: 'Locked out',
  login_disabled: 'Disabled account tried',
  logout: 'Signed out',
  password_changed: 'Password changed',
  password_change_failed: 'Password change refused',
  password_reset: 'Password reset by admin',
  admin_confirm_failed: 'Wrong admin password',
  user_created: 'Account created',
  user_updated: 'Account updated by admin',
  username_changed: 'Username changed',
  user_disabled: 'Account disabled',
  user_enabled: 'Account enabled',
  restore: 'Backup restored',
  login_theme_changed: 'Login page theme changed',
  import_previewed: 'Excel import previewed',
  import_committed: 'Excel import completed',
  database_wiped: 'Database wiped (fresh start)',
};

export type AdminTabId = 'accounts' | 'bin' | 'channels' | 'activity' | 'backup' | 'security' | 'import' | 'appearance';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentView: LedgerView;
  initialTab?: AdminTabId;
  initialImportOpen?: boolean;
  routeSyncId?: number;
  currentUser: AppUser;
  onToast: (message: string) => void;
  onBinChanged: () => void;
  onUsersChanged?: () => void;
  onFactoryReset?: () => void;
  heads: LedgerHead[];
  departments: DepartmentRecord[];
  onHeadsChanged: () => void;
  onDepartmentsChanged: () => void;
  activity: ActivityEvent[];
  avatars: Record<string, string>;
  onRestored: () => void;
}

export const AdminPanel: React.FC<Props> = ({
  isOpen,
  onClose,
  currentView,
  initialTab = 'accounts',
  initialImportOpen = false,
  routeSyncId,
  currentUser,
  onToast,
  onBinChanged,
  onUsersChanged,
  onFactoryReset,
  heads,
  departments,
  onHeadsChanged,
  onDepartmentsChanged,
  activity,
  avatars,
  onRestored,
}) => {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showCreatePwd, setShowCreatePwd] = useState(false);
  const [role, setRole] = useState<UserRole>('user');
  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetPwd, setResetPwd] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('user');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [bin, setBin] = useState<LedgerTransaction[]>([]);
  const [binTotalCount, setBinTotalCount] = useState(0);
  const [binNextCursor, setBinNextCursor] = useState<string | null>(null);
  const [binMoreLoading, setBinMoreLoading] = useState(false);
  const [tab, setTab] = useState<AdminTabId>(initialTab);
  const [importOpen, setImportOpen] = useState(initialImportOpen);
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setImportOpen(initialImportOpen);
  }, [isOpen, initialTab, initialImportOpen, routeSyncId]);

  const load = async () => {
    try { setUsers(await listUsers()); } catch (e: any) { setError(e?.message || 'Could not load users.'); }
  };
  const loadTheBin = async () => {
    try {
      const page = await loadBin({ limit: 50 });
      setBin(page.items || []);
      setBinTotalCount(page.totalCount || 0);
      setBinNextCursor(page.nextCursor || null);
    } catch (e: any) { setError(e?.message || 'Could not load the bin.'); }
  };
  const loadMoreBin = async () => {
    if (!binNextCursor || binMoreLoading) return;
    setBinMoreLoading(true);
    try {
      const page = await loadBin({ limit: 50, cursor: binNextCursor });
      setBin((current) => [...current, ...page.items]);
      setBinTotalCount(page.totalCount || 0);
      setBinNextCursor(page.nextCursor || null);
    } catch (e: any) { setError(e?.message || 'Could not load more voided entries.'); }
    finally { setBinMoreLoading(false); }
  };
  const loadEvents = async () => {
    try { setEvents(await loadSecurityLog()); } catch (e: any) { setError(e?.message || 'Could not load security log.'); }
  };

  useEffect(() => {
    if (isOpen && currentUser.role === 'admin') { load(); loadTheBin(); }
  }, [isOpen, currentUser.role]);

  useEffect(() => {
    if (isOpen && currentUser.role === 'admin' && tab === 'security') loadEvents();
  }, [isOpen, currentUser.role, tab]);

  if (!isOpen || currentUser.role !== 'admin') return null;

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return setError('Enter a username for the new account.');
    if (password.length < MIN_PASSWORD_LENGTH) return setError(PASSWORD_LENGTH_MESSAGE);
    setBusy(true); setError('');
    try {
      await createUserAccount('', username.trim(), password, (displayName || username).trim(), role);
      setUsername(''); setDisplayName(''); setPassword(''); setShowCreatePwd(false); setRole('user');
      await load();
      onToast('Account created');
    } catch (e: any) { setError(e?.message || 'Could not create user.'); }
    finally { setBusy(false); }
  };

  const toggle = async (u: AdminUserSummary) => {
    setBusy(true); setError('');
    try {
      await disableUserAccount('', u.id, !u.disabled);
      await load();
      onToast(u.disabled ? `${u.username} enabled` : `${u.username} disabled`);
    } catch (e: any) { setError(e?.message || 'Could not update account.'); }
    finally { setBusy(false); }
  };

  const doReset = async (u: AdminUserSummary) => {
    if (resetPwd.length < MIN_PASSWORD_LENGTH) return setError(PASSWORD_LENGTH_MESSAGE);
    setBusy(true); setError('');
    try {
      await resetUserPassword(u.id, resetPwd);
      setResetId(null); setResetPwd('');
      await load();
      onToast(`Password reset for ${u.username}`);
    } catch (e: any) { setError(e?.message || 'Could not reset password.'); }
    finally { setBusy(false); }
  };

  const startEditUser = (u: AdminUserSummary) => {
    setResetId(null);
    setEditId(editId === u.id ? null : u.id);
    setEditUsername(u.username);
    setEditDisplayName(u.displayName);
    setEditRole(normalizeRole(u.role));
    setEditPhone(u.phoneNumber || '');
    setEditEmail(u.email || '');
    setError('');
  };

  const doEditUser = async (u: AdminUserSummary) => {
    if (editUsername.trim().length < 3) return setError('Username must be at least 3 characters.');
    if (!editDisplayName.trim()) return setError('Display name is required.');
    setBusy(true); setError('');
    try {
      await adminUpdateUser(u.id, {
        username: editUsername.trim(),
        displayName: editDisplayName.trim(),
        role: editRole,
        phoneNumber: editPhone.trim(),
        email: editEmail.trim(),
      });
      setEditId(null);
      await load();
      onUsersChanged?.();
      onToast(`Updated account ${editUsername.trim()}`);
    } catch (e: any) { setError(e?.message || 'Could not update account.'); }
    finally { setBusy(false); }
  };

  const doRestore = async (tx: LedgerTransaction) => {
    setBusy(true); setError('');
    try {
      await restoreTransaction(tx.id);
      await loadTheBin();
      onBinChanged();
      onToast(`${tx.voucherNo} restored`);
    } catch (e: any) { setError(e?.message || 'Restore failed.'); }
    finally { setBusy(false); }
  };

  const changeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentAdminPassword) return setError('Enter your current password.');
    if (adminPassword.length < MIN_PASSWORD_LENGTH) return setError(PASSWORD_LENGTH_MESSAGE);
    if (adminPassword !== confirm) return setError('Passwords do not match.');
    setBusy(true); setError('');
    try {
      await changePassword(currentAdminPassword, adminPassword);
      setCurrentAdminPassword(''); setAdminPassword(''); setConfirm('');
      loadEvents();
      onToast('Admin password changed');
    } catch (e: any) { setError(e?.message || 'Could not change admin password.'); }
    finally { setBusy(false); }
  };

  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
  const field = 'h-9 px-3 text-[13px] text-ink bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 placeholder:text-slate-400 dark:placeholder:text-slate-500';
  const ghostBtn = 'inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
  const dangerBtn = 'inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold rounded-md border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 bg-surface dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
  const primaryBtn = 'bg-primary hover:bg-primary-hover text-on-primary font-semibold transition-colors disabled:opacity-50';
  const card = 'rounded-xl border border-slate-200/70 dark:border-slate-700/70 bg-surface';

  const TABS = [
    { id: 'accounts' as const, group: 'People', label: 'Accounts', icon: Users, count: users.length, description: 'Create accounts, manage roles and passwords.' },
    { id: 'security' as const, group: 'People', label: 'Security', icon: Lock, count: undefined, description: 'Your admin password and the sign-in history.' },
    { id: 'bin' as const, group: 'Data', label: 'Voided Bin', icon: Archive, count: binTotalCount, description: 'Voided entries stay here with their reason and remain in the audit trail.' },
    { id: 'import' as const, group: 'Data', label: 'Excel Import', icon: FileSpreadsheet, count: undefined, description: 'Bring in existing records from an Excel workbook.' },
    { id: 'backup' as const, group: 'Data', label: 'Backup & Reset', icon: Database, count: undefined, description: 'Download or restore a backup. The only place to wipe the database.' },
    { id: 'channels' as const, group: 'Setup', label: 'Channels & Offices', icon: SlidersHorizontal, count: undefined, description: 'The lists every entry must be picked from.' },
    { id: 'appearance' as const, group: 'Setup', label: 'Appearance', icon: Palette, count: undefined, description: 'Choose how the sign-in page looks for everyone.' },
    { id: 'activity' as const, group: 'Setup', label: 'Activity Log', icon: History, count: undefined, description: 'Record of ledger updates, approvals and locks.' },
  ];
  const GROUPS = ['People', 'Data', 'Setup'];

  const activeTab = TABS.find((t) => t.id === tab) || TABS[0];

  return (
    <div className="no-print fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-slate-950/60 backdrop-blur-sm">
      <ScrollLock />
      <div role="dialog" aria-modal="true" aria-label="Administrator" data-pace-route={`admin/${tab}`}
        className="bg-surface w-full max-w-none rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden h-full flex flex-col">
        <div className="shrink-0 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
          <span className="grid place-items-center w-8 h-8 rounded-lg bg-primary/10 dark:bg-primary/15 text-primary shrink-0">
            <Shield className="w-4 h-4" />
          </span>
          <h2 className="text-sm font-bold text-ink">Administrator</h2>
          <button onClick={onClose} aria-label="Close" className="ml-auto grid place-items-center w-8 h-8 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <nav aria-label="Admin sections" className="shrink-0 md:w-48 border-b md:border-b-0 md:border-r border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2 flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto">
            {GROUPS.map((g) => (
              <React.Fragment key={g}>
                <div className="hidden md:block px-2.5 pt-2 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 first:pt-0.5">{g}</div>
                {TABS.filter((t) => t.group === g).map((t) => {
                  const active = tab === t.id;
                  return (
                    <a
                      key={t.id}
                      href={modalHash(currentView, 'admin', t.id)}
                      onClick={(e) => {
                        if (!isPlainLeftClick(e)) return;
                        e.preventDefault();
                        setTab(t.id);
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2 px-2.5 h-8 rounded-lg text-[13px] whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-primary text-on-primary font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-surface dark:hover:bg-slate-800'
                      }`}>
                      <t.icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="flex-1 text-left">{t.label}</span>
                      {t.count !== undefined && (
                        <span className={`text-[10px] tabular-nums px-1.5 rounded-full ${
                          active
                            ? 'bg-white/20 dark:bg-slate-950/15 text-white dark:text-slate-950'
                            : 'bg-surface dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700'
                        }`}>{t.count}</span>
                      )}
                    </a>
                  );
                })}
              </React.Fragment>
            ))}
          </nav>

          <div className={`flex-1 min-w-0 min-h-0 p-4 ${tab === 'channels' ? 'overflow-hidden flex flex-col gap-3' : 'overflow-y-auto space-y-3'}`}>
            {error && (
              <div role="alert" className="shrink-0 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-lg px-3 py-2">
                <span className="flex-1">{error}</span>
                <button onClick={() => setError('')} aria-label="Dismiss" className="text-rose-400 hover:text-rose-700 dark:hover:text-rose-200"><X className="w-3.5 h-3.5" /></button>
              </div>
            )}

            <div className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="text-sm font-bold text-ink">{activeTab.label}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 flex-1 min-w-[12rem]">{activeTab.description}</p>
              {tab === 'accounts' && (
                <button type="button" onClick={() => setShowCreate((v) => !v)} className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs ${primaryBtn}`}>
                  <UserPlus className="w-3.5 h-3.5" /> {showCreate ? 'Close form' : 'New account'}
                </button>
              )}
              {tab === 'bin' && (
                <button type="button" onClick={loadTheBin} className={ghostBtn}><RefreshCw className="w-3 h-3" />Refresh</button>
              )}
            </div>

            {tab === 'accounts' && (
              <>
                {showCreate && (
                  <form onSubmit={create} className={`${card} bg-slate-50/60 dark:bg-slate-900/50 p-3 space-y-2.5`}>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input value={username} onChange={e => setUsername(e.target.value)} required autoFocus placeholder="Username *" aria-label="Username" className={`${field} w-full`} />
                      <input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Display name" aria-label="Display name" className={`${field} w-full`} />
                      <Select value={role} onChange={e => setRole(e.target.value as UserRole)} aria-label="Role" className={`${field} w-full`}>
                        {USER_ROLES.map((r) => <option key={r} value={r}>{roleOptionLabel(r)}</option>)}
                      </Select>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{ROLE_DESCRIPTIONS[role]}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[14rem]">
                        <input
                          type={showCreatePwd ? 'text' : 'password'}
                          value={password}
                          onChange={e => setPassword(e.target.value)}
                          required
                          autoComplete="new-password"
                          placeholder={`Initial password * (${MIN_PASSWORD_LENGTH}+ characters)`}
                          aria-label="Initial password"
                          className={`${field} w-full pr-9 font-mono`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowCreatePwd(v => !v)}
                          aria-label={showCreatePwd ? 'Hide password' : 'Show password'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md grid place-items-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showCreatePwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      <button type="button" onClick={() => { setPassword(makePassword()); setShowCreatePwd(true); }} className={`${ghostBtn} h-9`}>
                        <Shuffle className="w-3.5 h-3.5" /> Generate
                      </button>
                      <button type="submit" disabled={busy} className={`h-9 px-4 inline-flex items-center gap-1.5 rounded-lg text-xs ${primaryBtn}`}>
                        <UserPlus className="w-3.5 h-3.5" /> Create
                      </button>
                    </div>
                  </form>
                )}

                <ul className={`divide-y divide-slate-100 dark:divide-slate-800 ${card}`}>
                  {users.map(u => {
                    const me = u.id === currentUser.id;
                    return (
                      <li key={u.id}>
                        <div className="px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                          <span className={`grid place-items-center w-8 h-8 rounded-full text-[11px] font-bold shrink-0 ${
                            u.disabled
                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                              : 'bg-primary/10 dark:bg-primary/15 text-primary'
                          }`}>{initials(u.displayName)}</span>
                          <div className="min-w-0 flex-1 basis-40">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-semibold text-ink truncate">{u.displayName}</span>
                              {me && <span className="text-[10px] font-semibold text-primary">You</span>}
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">· {roleLabel(u.role)}{u.disabled ? ' · Disabled' : ''}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">{u.username} · {u.txCount || 0} entries</div>
                          </div>
                          <div className="flex gap-1 ml-auto">
                            <button disabled={busy} onClick={() => startEditUser(u)} className={ghostBtn}><Edit3 className="w-3 h-3" />Edit</button>
                            <button disabled={busy || me} onClick={() => { setEditId(null); setResetId(resetId === u.id ? null : u.id); setResetPwd(''); }} className={ghostBtn}><KeyRound className="w-3 h-3" />Reset</button>
                            <button disabled={busy || me} onClick={() => toggle(u)} className={u.disabled ? ghostBtn : dangerBtn}>
                              {u.disabled ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}{u.disabled ? 'Enable' : 'Disable'}
                            </button>
                          </div>
                        </div>
                        {editId === u.id && (
                          <div className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input value={editUsername} onChange={(e) => setEditUsername(e.target.value)} placeholder="Username" aria-label="Edit username" className={`${field} font-mono w-full`} />
                              <input value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} placeholder="Display name" aria-label="Edit display name" className={`${field} w-full`} />
                              <Select value={editRole} disabled={me} onChange={(e) => setEditRole(e.target.value as UserRole)} aria-label="Edit role" className={`${field} w-full disabled:opacity-60`}>
                                {USER_ROLES.map((r) => <option key={r} value={r}>{roleOptionLabel(r)}</option>)}
                              </Select>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="Phone (optional)" aria-label="Edit phone" className={`${field} flex-1 min-w-[140px]`} />
                              <input value={editEmail} onChange={(e) => setEditEmail(e.target.value)} placeholder="Email (optional)" aria-label="Edit email" className={`${field} flex-1 min-w-[160px]`} />
                              <button type="button" disabled={busy} onClick={() => doEditUser(u)} className={`h-9 px-3.5 rounded-lg text-xs ${primaryBtn}`}>Save</button>
                              <button type="button" onClick={() => setEditId(null)} className="h-9 px-2 text-xs text-slate-500 hover:text-ink">Cancel</button>
                            </div>
                          </div>
                        )}
                        {resetId === u.id && (
                          <div className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 bg-slate-50/70 dark:bg-slate-900/50">
                            <input value={resetPwd} onChange={e => setResetPwd(e.target.value)} placeholder={`New password (${MIN_PASSWORD_LENGTH}+ characters)`} aria-label="New password" className={`${field} w-60 font-mono`} />
                            <button type="button" onClick={() => setResetPwd(makePassword())} className={ghostBtn}><Shuffle className="w-3 h-3" />Generate</button>
                            <button type="button" disabled={busy} onClick={() => doReset(u)} className={`h-7 px-3 rounded-md text-[11px] ${primaryBtn}`}>Set password</button>
                            <button type="button" onClick={() => setResetId(null)} className="h-7 px-2 text-[11px] text-slate-500 hover:text-ink">Cancel</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {tab === 'bin' && (
              <section>
                {bin.length === 0 ? (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-700/70 px-4 py-10 text-center">
                    <Archive className="w-5 h-5 mx-auto mb-1.5 text-slate-300 dark:text-slate-600" />
                    <p className="text-[13px] font-semibold text-slate-600 dark:text-slate-300">No voided entries</p>
                  </div>
                ) : (
                  <>
                    <ul className={`divide-y divide-slate-100 dark:divide-slate-800 ${card}`}>
                      {bin.map(tx => (
                        <li key={tx.id} className="px-3 py-2 flex flex-wrap items-center gap-3">
                          <div className="flex-1 basis-64 min-w-0">
                            <div className="text-[13px] font-semibold text-ink truncate">{tx.voucherNo} · {tx.head} · {formatBDT(tx.amountPaisa)}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Voided by {tx.deletedBy} ({formatStamp(tx.deletedAt)}) — {tx.deleteReason}</div>
                          </div>
                          <button disabled={busy} onClick={() => doRestore(tx)} className={ghostBtn}><RotateCcw className="w-3 h-3" />Restore</button>
                        </li>
                      ))}
                    </ul>
                    {binNextCursor && (
                      <div className="flex items-center justify-between gap-3 mt-2 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">Showing {bin.length} of {binTotalCount}</span>
                        <button type="button" disabled={binMoreLoading} onClick={() => void loadMoreBin()} className={ghostBtn}>
                          {binMoreLoading ? 'Loading…' : 'Load more'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            )}

            {tab === 'import' && (
              <section className={`${card} p-4 space-y-3`}>
                <p className="text-[13px] text-slate-600 dark:text-slate-300">
                  Upload your Income &amp; Expense workbook and review a full preview first. Correct anything in place, then confirm with your admin password.
                  Nothing is saved before that, and a confirmed import is saved all together or not at all.
                </p>
                <ul className="text-xs text-slate-600 dark:text-slate-300 list-disc pl-5 space-y-0.5">
                  <li>Salary, advance and loan payments that also appear in the cash book are counted once.</li>
                  <li>Anything the sheet does not say (category, method, payee) is suggested and highlighted for you to confirm.</li>
                  <li>Every record goes through the normal audit trail, and the same file cannot be imported twice.</li>
                </ul>
                <a
                  href={appendModalHash(modalHash(currentView, 'admin', 'import'), 'admin-import')}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    setImportOpen(true);
                  }}
                  className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs ${primaryBtn}`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Start an import
                </a>
              </section>
            )}

            {tab === 'channels' && (
              <div className="flex-1 min-h-0">
              <HeadsModal
                embedded
                isOpen
                onClose={onClose}
                heads={heads}
                departments={departments}
                isAdmin
                onChanged={onHeadsChanged}
                onDepartmentsChanged={onDepartmentsChanged}
                onToast={onToast}
              />
              </div>
            )}

            {tab === 'appearance' && <LoginThemeSetting onToast={onToast} />}

            {tab === 'activity' && (
              <ActivityModal embedded isOpen onClose={onClose} events={activity} avatars={avatars} />
            )}

            {/* The wipe control lives only here (inside BackupModal), never on another tab. */}
            {tab === 'backup' && (
              <BackupModal
                embedded
                isOpen
                onClose={onClose}
                isAdmin
                onRestored={onRestored}
                onFactoryReset={() => {
                  onClose();
                  onFactoryReset?.();
                }}
                onToast={onToast}
              />
            )}

            {tab === 'security' && (
              <div className="space-y-3">
                <form onSubmit={changeAdminPassword} className={`${card} p-3`}>
                  <div className="text-[13px] font-bold text-ink flex items-center gap-1.5 mb-0.5"><KeyRound className="w-3.5 h-3.5 text-primary" />Change admin password</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2.5">After changing, all other sessions for this account are signed out.</p>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <input value={currentAdminPassword} onChange={e => setCurrentAdminPassword(e.target.value)} type="password" autoComplete="current-password" required placeholder="Current password" className={`${field} w-full`} />
                    <input value={adminPassword} onChange={e => setAdminPassword(e.target.value)} type="password" minLength={MIN_PASSWORD_LENGTH} required placeholder="New password" className={`${field} w-full`} />
                    <input value={confirm} onChange={e => setConfirm(e.target.value)} type="password" minLength={MIN_PASSWORD_LENGTH} required placeholder="Repeat new password" className={`${field} w-full`} />
                    <button disabled={busy} className={`w-full h-9 rounded-lg text-xs ${primaryBtn}`}>Change password</button>
                  </div>
                </form>

                <section className={`${card} p-3`}>
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div className="text-[13px] font-bold text-ink flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-primary" />Sign-in history</div>
                    <button type="button" onClick={loadEvents} className={ghostBtn}><RefreshCw className="w-3 h-3" />Refresh</button>
                  </div>
                  {events.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">Nothing recorded yet.</p>
                  ) : (
                    <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200/70 dark:border-slate-700/70">
                      <table className="m-stack w-full text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-left text-slate-500 dark:text-slate-400">
                          <tr><th className="px-3 py-1.5 font-semibold">When</th><th className="px-3 py-1.5 font-semibold">Event</th><th className="px-3 py-1.5 font-semibold">Account</th><th className="px-3 py-1.5 font-semibold">IP</th><th className="px-3 py-1.5 font-semibold">Detail</th></tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {events.map((ev) => (
                            <tr key={ev.id} className="align-top">
                              <td className="px-3 py-1.5 whitespace-nowrap text-slate-600 dark:text-slate-300">{formatStamp(ev.at)}</td>
                              <td data-label="Event" className={`px-3 py-1.5 whitespace-nowrap font-semibold ${/failed|locked|disabled/.test(ev.type) ? 'text-rose-700 dark:text-rose-400' : 'text-ink'}`}>{EVENT_LABELS[ev.type] || ev.type}</td>
                              <td data-label="Account" className="px-3 py-1.5 text-slate-700 dark:text-slate-300">{ev.username || '-'}</td>
                              <td data-label="IP" className="px-3 py-1.5 text-slate-600 dark:text-slate-400 whitespace-nowrap font-mono">{ev.ip || '-'}</td>
                              <td data-label="Detail" className="px-3 py-1.5 text-slate-500 dark:text-slate-400">{ev.detail}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
      {importOpen && <ImportWizard onClose={() => setImportOpen(false)} onDone={() => { onToast('Excel import complete.'); onBinChanged(); }} />}
    </div>
  );
};
