import React, { useState } from 'react';
import {
  LayoutDashboard,
  FileSpreadsheet,
  Table,
  Building2,
  Users,
  Banknote,
  HandCoins,
  ShieldCheck,
  Settings,
  X,
  Menu,
  User,
  ChevronDown,
  Plus,
} from 'lucide-react';
import { AccountMenu } from './AccountMenu';
import { ScrollLock } from './ScrollLock';
import { ThemePicker } from './ThemePicker';
import { type Theme, type ThemeOrigin } from '../utils/theme';
import { canViewAuditRole, roleLabel } from '../utils/roles';
import { isPlainLeftClick, modalHash, pageHashForView } from '../utils/appRoutes';
import { BRAND_NAME } from '../brand';
import logoMark from '../logo/logo-statement.png';

export type LedgerView = 'home' | 'ledger' | 'sheet' | 'rent' | 'employees' | 'salary' | 'loans' | 'audit';

export interface SidebarProps {
  visible: boolean;
  isDesktop: boolean;
  onClose: () => void;
  onToggle: () => void;
  onGoHome: () => void;
  currentView: LedgerView;
  onNavigate: (view: LedgerView) => void;
  userName: string;
  userRole: string;
  userPhotoUrl?: string;
  isFather?: boolean;
  onOpenProfile?: () => void;
  onLogout?: () => void;
  onChangePassword: () => void;
  onOpenAdmin?: () => void;
  /** Opens the New Entry form. Hidden on the Dashboard. */
  onNewEntry?: () => void;
  flaggedCount?: number;
  activeLoansCount?: number;
  onSelectTheme?: (theme: Theme, origin?: ThemeOrigin) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  visible,
  isDesktop,
  onClose,
  onToggle,
  onGoHome,
  currentView,
  onNavigate,
  userName,
  userRole,
  userPhotoUrl,
  isFather = false,
  onOpenProfile,
  onLogout,
  onChangePassword,
  onOpenAdmin,
  onNewEntry,
  flaggedCount = 0,
  activeLoansCount = 0,
  onSelectTheme,
}) => {
  const [accountOpen, setAccountOpen] = useState(false);

  const navItems = ([
    { id: 'home', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'ledger', label: 'Daily Ledger', icon: Table },
    { id: 'sheet', label: 'Sheet', icon: FileSpreadsheet },
    { id: 'rent', label: 'Rent', icon: Building2 },
    { id: 'employees', label: 'Employees', icon: Users },
    { id: 'salary', label: 'Salary', icon: Banknote },
    { id: 'loans', label: 'Loans', icon: HandCoins, count: activeLoansCount },
    { id: 'audit', label: 'Audit', icon: ShieldCheck, count: flaggedCount, alert: true },
  ] as const).filter((item) => item.id !== 'audit' || canViewAuditRole(userRole));

  const userInitials = (userName || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0].toUpperCase())
    .join('');

  return (
    <>
      <header className="no-print sticky top-0 z-40 h-14 lg:h-16 bg-surface/95 border-b border-slate-200 dark:border-slate-800 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 lg:gap-8">
          {/* Zone 1: Brand wordmark + logo */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggle}
              aria-label="Open navigation menu"
              className="lg:hidden w-10 h-10 -ml-1.5 rounded-xl text-ink hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <a
              href={pageHashForView('home')}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onGoHome();
              }}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
              aria-label="Pace IT Ledger home"
            >
              <img src={logoMark} alt="" className="h-8 w-auto select-none drop-shadow-[0_1px_1px_rgba(15,23,42,0.16)]" />
              <span className="font-display text-lg font-bold tracking-tight text-ink">
                {BRAND_NAME}
              </span>
            </a>
          </div>

          {/* Zone 2: Horizontal centered navigation links (Desktop) */}
          <nav aria-label="Primary" className="hidden lg:flex items-center justify-center gap-1 xl:gap-2 flex-1 min-w-0">
            {navItems.map((item) => {
              const isActive = currentView === item.id;
              const hasCount = 'count' in item && item.count !== undefined && item.count > 0;
              return (
                <a
                  key={item.id}
                  href={pageHashForView(item.id)}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    onNavigate(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative h-16 px-3 inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isActive
                      ? 'text-primary'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#1E293B] dark:hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {hasCount && (
                    <span
                      className={`text-[11px] font-mono font-bold tabular-nums ${
                        'alert' in item && item.alert
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-primary'
                      }`}
                    >
                      ({item.count})
                    </span>
                  )}
                  {isActive && (
                    <span className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-t-full bg-accent" aria-hidden="true" />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Theme, Admin, and Account trigger */}
          <div className="flex items-center gap-2 shrink-0">
            {onNewEntry && currentView !== 'home' && (
              <button
                type="button"
                onClick={onNewEntry}
                title="Add a new income or expense entry"
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold shadow-sm transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New entry</span>
              </button>
            )}

            {onSelectTheme && <ThemePicker onSelectTheme={onSelectTheme} />}

            {onOpenAdmin && (
              <a
                href={modalHash(currentView, 'admin')}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onOpenAdmin();
                }}
                title="Admin Control Panel"
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-canvas hover:border-accent text-xs font-semibold text-ink whitespace-nowrap shrink-0 transition-colors"
              >
                <Settings className="w-3.5 h-3.5 text-primary" />
                <span>Admin</span>
              </a>
            )}

            <AccountMenu
              open={accountOpen}
              currentView={currentView}
              onClose={() => setAccountOpen(false)}
              userName={userName}
              userRole={userRole}
              userPhotoUrl={userPhotoUrl}
              isFather={isFather}
              onViewProfile={() => onOpenProfile?.()}
              onChangePassword={onChangePassword}
              onLogout={() => onLogout?.()}
            >
              <button
                type="button"
                onClick={() => setAccountOpen((o) => !o)}
                className="h-9 pl-1.5 pr-2.5 flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-surface dark:bg-surface-alt hover:border-accent transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                title={`Signed in as ${userName}`}
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={accountOpen}
              >
                {userPhotoUrl ? (
                  <img src={userPhotoUrl} alt={userName} className="w-6 h-6 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-primary text-on-primary flex items-center justify-center text-[10px] font-bold shrink-0">
                    {userInitials || <User className="w-3 h-3" />}
                  </div>
                )}
                <span className="hidden sm:inline text-xs font-semibold text-ink max-w-[110px] truncate">
                  {userName}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${accountOpen ? 'rotate-180' : ''}`} />
              </button>
            </AccountMenu>
          </div>
        </div>
      </header>

      {/* Mobile slide-over navigation drawer */}
      {!isDesktop && (
        <div
          id="app-sidebar"
          className={`no-print fixed inset-0 z-50 flex ${visible ? '' : 'pointer-events-none'}`}
          aria-hidden={!visible}
          style={{ visibility: visible ? 'visible' : 'hidden', transition: `visibility 0s linear ${visible ? 0 : 200}ms` }}
        >
          {visible && <ScrollLock />}
          <div
            className={`fixed inset-0 bg-slate-950/50 transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}
            onClick={onClose}
          />
          <aside
            className={`relative z-10 w-72 max-w-[82vw] h-full bg-surface border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl transition-transform duration-200 ease-out ${
              visible ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img src={logoMark} alt="" className="h-8 w-auto select-none drop-shadow-[0_1px_1px_rgba(15,23,42,0.16)]" />
                <span className="font-display text-lg font-bold text-ink">{BRAND_NAME}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="w-10 h-10 -mr-2 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 grid place-items-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {onNewEntry && currentView !== 'home' && (
              <div className="p-3 pb-0">
                <button
                  type="button"
                  onClick={() => { onNewEntry(); onClose(); }}
                  className="w-full h-11 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  New entry
                </button>
              </div>
            )}

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentView === item.id;
                const hasCount = 'count' in item && item.count !== undefined && item.count > 0;
                return (
                  <a
                    key={item.id}
                    href={pageHashForView(item.id)}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      onNavigate(item.id);
                      onClose();
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`h-11 px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-primary text-on-primary'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="flex-1">{item.label}</span>
                    {hasCount && (
                      <span className="font-mono text-xs font-bold tabular-nums opacity-90">{item.count}</span>
                    )}
                  </a>
                );
              })}

              {onOpenAdmin && (
                <a
                  href={modalHash(currentView, 'admin')}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) {
                      onClose();
                      return;
                    }
                    e.preventDefault();
                    onOpenAdmin();
                    onClose();
                  }}
                  className="w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold text-primary hover:bg-accent-soft dark:hover:bg-primary/25 transition-colors mt-3"
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  <span>Admin Control Panel</span>
                </a>
              )}
            </nav>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-canvas dark:bg-surface-alt/60">
              <div className="text-xs font-semibold text-ink truncate">{userName}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{roleLabel(userRole)}</div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
