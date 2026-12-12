import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  User,
  Phone,
  Mail,
  Camera,
  ShieldCheck,
  UserCheck,
  KeyRound,
  LogOut,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Pencil,
  ArrowLeft,
  AtSign,
  CalendarDays,
  Maximize2,
} from 'lucide-react';
import { AppUser } from '../types';
import { updateUserProfile } from '../utils/auth';
import { compressImage, initialsOf } from '../utils/image';
import { ImageLightbox } from './ImageLightbox';
import { ScrollLock } from './ScrollLock';
import { roleLabel } from '../utils/roles';
import { isPlainLeftClick, modalHash } from '../utils/appRoutes';
import type { LedgerView } from './Sidebar';

interface ProfileModalProps {
  isOpen: boolean;
  currentView: LedgerView;
  initialMode?: 'view' | 'edit';
  routeSyncId?: number;
  user: AppUser;
  onClose: () => void;
  onUpdateUser: (updatedUser: AppUser) => void;
  onLogout: () => void;
  onChangePassword?: () => void;
}

const inputCls =
  'w-full pl-9 pr-3 py-2.5 text-sm text-ink bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:border-accent focus:bg-surface dark:focus:bg-slate-900 focus:ring-2 focus:ring-accent/20 placeholder:text-slate-400 dark:placeholder:text-slate-500';

const formatJoined = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
};

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  currentView,
  initialMode = 'view',
  routeSyncId,
  user,
  onClose,
  onUpdateUser,
  onLogout,
  onChangePassword,
}) => {
  const [mode, setMode] = useState<'view' | 'edit'>(initialMode);
  const [username, setUsername] = useState(user.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber || '');
  const [email, setEmail] = useState(user.email || '');
  const [photoUrl, setPhotoUrl] = useState(user.photoUrl || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setSuccess(false);
      setLightbox(false);
      setCurrentPassword('');
    }
  }, [isOpen, initialMode, routeSyncId]);

  useEffect(() => {
    if (mode === 'view') {
      setUsername(user.username || '');
      setCurrentPassword('');
      setDisplayName(user.displayName || '');
      setPhoneNumber(user.phoneNumber || '');
      setEmail(user.email || '');
      setPhotoUrl(user.photoUrl || '');
    }
  }, [mode, user]);

  if (!isOpen) return null;

  const isAdmin = user.role === 'admin';
  const isFather = Boolean(user.isFather);
  const initials = initialsOf(user.displayName || user.username);
  const joined = formatJoined(user.createdAt);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select an image file (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError('Photo size should be less than 12MB.');
      return;
    }
    try {
      setPhotoUrl(await compressImage(file, 900));
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Could not use this photo.');
    }
  };

  const normalizedInputUsername = username.trim().toLowerCase().replace(/\s+/g, '_');
  const usernameChanged = normalizedInputUsername !== user.username;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Display name is required.');
      return;
    }
    if (usernameChanged && !currentPassword) {
      setError('Enter your current password to confirm a username change.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await updateUserProfile({
        ...(usernameChanged ? { username: normalizedInputUsername, currentPassword } : {}),
        displayName: displayName.trim(),
        phoneNumber: phoneNumber.trim(),
        email: email.trim(),
        photoUrl: photoUrl.trim(),
      });
      onUpdateUser(updated);
      setCurrentPassword('');
      setSuccess(true);
      setMode('view');
      setTimeout(() => setSuccess(false), 3000);
    } catch (err: any) {
      setError(err?.message || 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = () => {
    setError(null);
    setSuccess(false);
    setMode('edit');
  };

  const cancelEdit = () => {
    setError(null);
    setMode('view');
  };

  const roleBadge = (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-xs font-semibold text-white ring-1 ring-white/20">
      {isAdmin ? <ShieldCheck className="w-3.5 h-3.5 text-accent" /> : <UserCheck className="w-3.5 h-3.5 text-accent" />}
      {roleLabel(user.role)}
    </span>
  );
  const avatarCls = 'w-28 h-28 rounded-2xl ring-4 ring-white/20 shadow-lg';

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-6"
      >
        <ScrollLock />
        <div
          role="dialog" aria-modal="true" aria-label="Profile"
          data-pace-route={mode === 'edit' ? 'profile/edit' : 'profile'}
          className="relative w-full max-w-3xl bg-surface rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden my-auto md:flex md:max-h-[90vh]"
        >
          <aside className="relative md:w-72 shrink-0 bg-panel text-white px-6 py-8 flex flex-col items-center text-center">
            {mode === 'edit' && (
              <button type="button" onClick={cancelEdit}
                className="absolute top-4 left-4 inline-flex items-center gap-1 pl-2 pr-3 py-1.5 text-xs font-medium text-white/90 hover:text-white bg-white/15 hover:bg-white/25 rounded-full transition-colors">
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            )}
            <button type="button" onClick={onClose} title="Close" aria-label="Close"
              className="md:hidden absolute top-4 right-4 p-1.5 text-white/85 hover:text-white bg-white/15 hover:bg-white/25 rounded-full transition-colors">
              <X className="w-4 h-4" />
            </button>

            <div className={`relative shrink-0 ${mode === 'edit' ? 'mt-6 md:mt-8' : ''}`}>
              {mode === 'edit' ? (
                photoUrl ? (
                  <img src={photoUrl} alt={displayName} className={`${avatarCls} object-cover bg-slate-100`} />
                ) : (
                  <div className={`${avatarCls} bg-white/15 text-white flex items-center justify-center font-display font-bold text-4xl`}>
                    {initialsOf(displayName || user.username)}
                  </div>
                )
              ) : user.photoUrl ? (
                <button type="button" onClick={() => setLightbox(true)} title="View photo" aria-label="View profile photo"
                  className={`group relative block ${avatarCls} overflow-hidden bg-slate-100 cursor-zoom-in focus:outline-none focus-visible:ring-white`}>
                  <img src={user.photoUrl} alt={user.displayName} className="w-full h-full object-cover" />
                  <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/40 flex items-center justify-center transition-colors">
                    <Maximize2 className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                  </span>
                </button>
              ) : (
                <div className={`${avatarCls} bg-white/15 text-white flex items-center justify-center font-display font-bold text-4xl`}>{initials}</div>
              )}
              {mode === 'edit' && (
                <button type="button" onClick={() => fileInputRef.current?.click()} title="Change photo" aria-label="Change photo"
                  className="absolute -bottom-2 -right-2 p-2.5 bg-white text-slate-900 rounded-full shadow-lg hover:bg-slate-100 transition-colors">
                  <Camera className="w-4 h-4" />
                </button>
              )}
              <input ref={fileInputRef} type="file" accept="image/*" onChange={handlePhotoSelect} className="hidden" />
            </div>

            <div className="relative mt-5 min-w-0 max-w-full">
              <h2 className="text-xl font-bold tracking-tight break-words">{mode === 'edit' ? (displayName || user.username) : (user.displayName || user.username)}</h2>
              <p className="mt-0.5 text-sm text-panel-ink/85 font-mono">@{user.username}</p>
              <div className="mt-3">{roleBadge}</div>
            </div>

            <div className="relative mt-6 md:mt-auto pt-6 w-full">
              {mode === 'view' ? (
                !isFather && (
                  <a
                    href={modalHash(currentView, 'profile', 'edit')}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      startEdit();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 h-10 text-sm font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-xl shadow-xs transition-colors">
                    <Pencil className="w-4 h-4" />Edit profile
                  </a>
                )
              ) : photoUrl ? (
                <button type="button" onClick={() => setPhotoUrl('')}
                  className="w-full h-10 text-sm font-medium text-white/90 hover:text-white bg-white/10 hover:bg-white/20 rounded-xl transition-colors">
                  Remove photo
                </button>
              ) : null}
            </div>
          </aside>

          <div className="relative flex-1 min-w-0 md:overflow-y-auto">
            <button type="button" onClick={onClose} title="Close" aria-label="Close"
              className="hidden md:grid absolute top-4 right-4 z-10 place-items-center w-9 h-9 rounded-lg text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
              <X className="w-4 h-4" />
            </button>

            <div className="p-6 sm:p-8">
              {success && mode === 'view' && (
                <div className="mb-5 flex items-center gap-2 p-3 text-sm bg-accent-soft dark:bg-primary/15 border border-accent-border dark:border-brand-800/70 text-primary rounded-xl">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-accent" />
                  <span>Profile updated and saved.</span>
                </div>
              )}

              {mode === 'view' ? (
                <>
                  <h3 className="text-base font-bold text-ink">Contact</h3>
                  <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <InfoRow icon={<Phone className="w-4 h-4" />} label="Phone" value={user.phoneNumber} href={user.phoneNumber ? `tel:${user.phoneNumber}` : undefined} />
                    <InfoRow icon={<Mail className="w-4 h-4" />} label="Email" value={user.email} href={user.email ? `mailto:${user.email}` : undefined} />
                  </dl>

                  <h3 className="mt-7 text-base font-bold text-ink">Account</h3>
                  <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <InfoRow icon={<AtSign className="w-4 h-4" />} label="Username" value={user.username} mono />
                    <InfoRow icon={isAdmin ? <ShieldCheck className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />} label="Role" value={roleLabel(user.role)} />
                    {joined && <InfoRow icon={<CalendarDays className="w-4 h-4" />} label="Member since" value={joined} />}
                  </dl>

                  <div className="mt-8 pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                    {!isFather && onChangePassword && (
                      <a
                        href={modalHash(currentView, 'change-password')}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          onClose();
                          onChangePassword();
                        }}
                        className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-surface dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl transition-colors">
                        <KeyRound className="w-4 h-4" />Change password
                      </a>
                    )}
                    <button type="button" onClick={() => { onClose(); onLogout(); }}
                      className="ml-auto inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-800/60 rounded-xl transition-colors">
                      <LogOut className="w-4 h-4" />Log out
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-bold text-ink">Edit profile</h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Changes are saved as soon as you press Save.</p>

                  {error && (
                    <div role="alert" className="mt-4 flex items-center gap-2 p-3 text-sm text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Display name" required>
                        <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="text" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. John Doe" className={inputCls} />
                      </Field>
                      <Field label="Username" required>
                        <AtSign className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="text" required minLength={3} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. john_doe" className={`${inputCls} font-mono`} />
                      </Field>
                    </div>
                    {usernameChanged && (
                      <Field label="Current password (required to change username)" required>
                        <KeyRound className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Enter current password" className={inputCls} />
                      </Field>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Phone number">
                        <Phone className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="e.g. +880 1711-234567" className={inputCls} />
                      </Field>
                      <Field label="Email address">
                        <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. accounts@paceit.com" className={inputCls} />
                      </Field>
                    </div>

                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
                      <button type="button" onClick={cancelEdit}
                        className="h-10 px-5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-ink bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors">Cancel</button>
                      <button type="submit" disabled={saving}
                        className="inline-flex items-center gap-2 h-10 px-5 text-sm font-semibold text-on-primary bg-primary hover:bg-primary-hover rounded-xl transition-colors disabled:opacity-50">
                        {saving ? (<><Loader2 className="w-4 h-4 animate-spin" /><span>Saving…</span></>) : (<><Save className="w-4 h-4" /><span>Save changes</span></>)}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {lightbox && user.photoUrl && (
        <ImageLightbox src={user.photoUrl} alt={user.displayName || user.username} caption={user.displayName || user.username} onClose={() => setLightbox(false)} />
      )}
    </>
  );
};

const Field: React.FC<{ label: string; required?: boolean; children: React.ReactNode }> = ({ label, required, children }) => (
  <div>
    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
      {label} {required && <span className="text-rose-500">*</span>}
    </label>
    <div className="relative">{children}</div>
  </div>
);

const InfoRow: React.FC<{ icon: React.ReactNode; label: string; value?: string; href?: string; mono?: boolean }> = ({ icon, label, value, href, mono }) => (
  <div className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-700/70">
    <div className="w-9 h-9 rounded-lg bg-primary/10 dark:bg-primary/15 text-primary flex items-center justify-center shrink-0">{icon}</div>
    <div className="min-w-0">
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-sm font-semibold break-words ${mono ? 'font-mono' : ''}`}>
        {value ? (
          href ? <a href={href} className="text-ink hover:text-primary hover:underline">{value}</a>
               : <span className="text-ink">{value}</span>
        ) : (
          <span className="text-slate-400 italic text-xs font-normal">Not added yet</span>
        )}
      </dd>
    </div>
  </div>
);
