import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FatherModeModal } from './components/FatherModeModal';
import { LoginScreen } from './components/LoginScreen';
import { AppUser } from './types';
import { getCurrentUser, onAuthChange, signOut } from './utils/auth';
import { hideSplash } from './utils/splash';
import { applyTheme, initialTheme, setThemeOwner } from './utils/theme';
import { applyLoginTheme } from './utils/loginTheme';
import { initStackTables } from './utils/stackTables';
import { canonicalHashForAuthenticatedUser, viewFromHash } from './utils/appRoutes';
import './index.css';

const App = lazy(() => import('./App.tsx'));

function Root() {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatherOpen, setFatherOpen] = useState(false);
  const intendedHashRef = useRef<string | null>(
    window.location.hash && window.location.hash.toLowerCase() !== '#login'
      ? window.location.hash
      : null,
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && (e.key === '1' || e.code === 'Digit1')) {
        e.preventDefault();
        setFatherOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let mounted = true;
    getCurrentUser()
      .then((current) => {
        if (mounted) {
          setUser(current);
          setThemeOwner(current?.id ?? null);
          if (current?.theme) applyTheme(current.theme);
          else if (!current) void applyLoginTheme();
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const unsubscribe = onAuthChange((current) => {
      // Theme is applied only on session restore / sign-in (never on profile or other
      // account updates), so saving a profile photo can't flip the theme.
      if (mounted) {
        if (!current) setThemeOwner(null);
        setUser(current);
      }
    });

    return () => {
      mounted = false;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    if (!loading && !user) hideSplash();
  }, [loading, user]);

  // Authentication owns the public entry URL: logged-out sessions always use #login,
  // while signed-in sessions restore any requested deep-link or start on #dashboard.
  // Replace (rather than push) so signing in/out does not leave the opposite auth screen
  // behind in the browser's Back stack.
  useEffect(() => {
    if (loading) return;

    const syncAuthRoute = () => {
      let destination: string;
      if (user) {
        const pending = intendedHashRef.current;
        intendedHashRef.current = null;
        destination = canonicalHashForAuthenticatedUser(pending || window.location.hash);
      } else {
        if (window.location.hash && window.location.hash.toLowerCase() !== '#login') {
          intendedHashRef.current = window.location.hash;
        }
        destination = '#login';
      }
      if (window.location.hash === destination) return;

      const currentState = window.history.state && typeof window.history.state === 'object'
        ? window.history.state as Record<string, unknown>
        : {};
      const signedInView = viewFromHash(destination) || 'home';
      window.history.replaceState(
        {
          ...currentState,
          __paceView: user ? signedInView : 'login',
          __paceModalDepth: 0,
          __paceModalPushed: 0,
          __paceModalRoutes: [],
        },
        '',
        destination,
      );
    };

    syncAuthRoute();
    window.addEventListener('hashchange', syncAuthRoute);
    window.addEventListener('popstate', syncAuthRoute);
    return () => {
      window.removeEventListener('hashchange', syncAuthRoute);
      window.removeEventListener('popstate', syncAuthRoute);
    };
  }, [loading, user?.id]);

  if (loading) return null;

  const handleSignOut = async () => {
    intendedHashRef.current = null;
    await signOut();
    setThemeOwner(null);
    applyTheme(initialTheme());
    void applyLoginTheme();
    setUser(null);
  };

  return (
    <>
      {!user ? (
        <LoginScreen onUnlock={(u) => { setThemeOwner(u.id); if (u.theme) applyTheme(u.theme); setUser(u); }} />
      ) : (
        <Suspense fallback={null}>
          <App
            currentUser={user}
            onLock={handleSignOut}
          />
        </Suspense>
      )}
      <FatherModeModal
        isOpen={fatherOpen}
        currentUser={user}
        onClose={() => setFatherOpen(false)}
        onUnlocked={(u) => {
          setThemeOwner(u.id);
          if (u.theme) applyTheme(u.theme);
          setUser(u);
          setFatherOpen(false);
        }}
        onSignOut={async () => {
          await handleSignOut();
          setFatherOpen(false);
        }}
      />
    </>
  );
}

initStackTables();
createRoot(document.getElementById('root')!).render(<Root />);
