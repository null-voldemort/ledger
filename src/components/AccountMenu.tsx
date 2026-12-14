import React, { useEffect, useRef } from 'react';
import { UserCircle2, KeyRound, LogOut, ShieldCheck, UserCheck } from 'lucide-react';
import { initialsOf } from '../utils/image';
import { roleLabel } from '../utils/roles';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import type { LedgerView } from './Sidebar';

interface AccountMenuProps {
  open: boolean;
  collapsed?: boolean;
  currentView: LedgerView;
  onClose: () => void;
  userName: string;
  userRole: string;
  userPhotoUrl?: string;
  isFather?: boolean;
  onViewProfile: () => void;
  onChangePassword: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const AccountMenu: React.FC<AccountMenuProps> = ({
  open,
  currentView,
  onClose,
  userName,
  userRole,
  userPhotoUrl,
  isFather = false,
  onViewProfile,
  onChangePassword,
  onLogout,
  children,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const item =
    'w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  return (
    <div ref={ref} className="relative">
      {children}
      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-full mt-2 w-60 bg-surface rounded-xl border border-slate-200 dark:border-slate-700 shadow-lg overflow-hidden z-50"
        >
          <div className="px-3.5 py-3 bg-canvas dark:bg-surface-alt/60 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2.5">
            {userPhotoUrl ? (
              <img src={userPhotoUrl} alt="" className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-600 shrink-0" />
            ) : (
              <div className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center text-xs font-bold shrink-0">
                {initialsOf(userName)}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ink truncate">{userName}</div>
              <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                {userRole === 'admin' ? (
                  <ShieldCheck className="w-3 h-3 text-primary" />
                ) : (
                  <UserCheck className="w-3 h-3 text-accent" />
                )}
                {roleLabel(userRole)}
              </div>
            </div>
          </div>

          <div className="p-1.5 space-y-0.5">
            <a
              href={modalHash(currentView, 'profile')}
              role="menuitem"
              className={`${item} text-slate-700 dark:text-slate-200 hover:bg-accent-soft dark:hover:bg-primary/20 hover:text-primary`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) {
                  onClose();
                  return;
                }
                e.preventDefault();
                onClose();
                onViewProfile();
              }}
            >
              <UserCircle2 className="w-4 h-4 text-slate-400" />
              <span>View profile</span>
            </a>
            {!isFather && (
              <a
                href={modalHash(currentView, 'change-password')}
                role="menuitem"
                className={`${item} text-slate-700 dark:text-slate-200 hover:bg-accent-soft dark:hover:bg-primary/20 hover:text-primary`}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) {
                    onClose();
                    return;
                  }
                  e.preventDefault();
                  onClose();
                  onChangePassword();
                }}
              >
                <KeyRound className="w-4 h-4 text-slate-400" />
                <span>Change password</span>
              </a>
            )}
            <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
            <button
              type="button"
              role="menuitem"
              className={`${item} text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40`}
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              <LogOut className="w-4 h-4" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
