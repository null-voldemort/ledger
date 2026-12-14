import React, { useCallback, useEffect, useState } from 'react';
import { Sidebar, type SidebarProps } from './Sidebar';
import { DevelopedBy } from './DevelopedBy';

const DESKTOP_QUERY = '(min-width: 1024px)';

type ShellSidebarProps = Omit<SidebarProps, 'visible' | 'isDesktop' | 'onClose' | 'onToggle'>;

interface AppShellProps extends ShellSidebarProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children, ...sidebarProps }) => {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const sync = () => {
      setIsDesktop(mq.matches);
      if (mq.matches) setMobileOpen(false);
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const toggle = useCallback(() => setMobileOpen((v) => !v), []);
  const close = useCallback(() => setMobileOpen(false), []);

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      <Sidebar
        {...sidebarProps}
        visible={mobileOpen}
        isDesktop={isDesktop}
        onClose={close}
        onToggle={toggle}
      />

      <div className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col @container/main">
        {children}
      </div>

      <DevelopedBy />
    </div>
  );
};
