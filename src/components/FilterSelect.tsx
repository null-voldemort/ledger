import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface FilterOption {
  value: string;
  label: string;
}

interface Props {
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  defaultValue?: string;
  highlight?: boolean;
  placeholderStyle?: boolean;
  searchable?: boolean;
  className?: string;
  wrapperClassName?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string;
  invalid?: boolean;
}

export const FilterSelect: React.FC<Props> = ({
  value,
  options,
  onChange,
  ariaLabel,
  defaultValue = 'all',
  highlight = true,
  placeholderStyle = false,
  searchable,
  className = '',
  wrapperClassName = '',
  icon,
  disabled = false,
  title,
  invalid = false,
}) => {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [query, setQuery] = useState('');
  const [menuPosition, setMenuPosition] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const showSearch = searchable ?? options.length > 10;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const selectedIdx = options.findIndex((o) => o.value === value);
  const label = selectedIdx >= 0 ? options[selectedIdx].label : value || '\u00a0';
  const isDefault = value === defaultValue;
  const active = highlight && !placeholderStyle && !isDefault;

  const close = (refocus = false) => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  };

  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportPadding = 8;
    const width = Math.min(Math.max(rect.width, showSearch ? 240 : 190), window.innerWidth - viewportPadding * 2, 360);
    const left = Math.min(Math.max(viewportPadding, rect.left), window.innerWidth - width - viewportPadding);
    const below = Math.max(0, window.innerHeight - rect.bottom - 14);
    const above = Math.max(0, rect.top - 14);
    const expected = Math.min(280, Math.max(120, visible.length * 34 + (showSearch ? 48 : 12)));
    const flipAbove = below < Math.min(expected, 150) && above > below;
    const available = Math.max(96, Math.min(280, flipAbove ? above : below));
    setMenuPosition({
      left,
      width,
      maxHeight: available,
      ...(flipAbove
        ? { bottom: Math.max(viewportPadding, window.innerHeight - rect.top + 6) }
        : { top: Math.min(window.innerHeight - viewportPadding, rect.bottom + 6) }),
    });
  }, [showSearch, visible.length]);

  useEffect(() => {
    if (disabled && open) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const openList = () => {
    if (disabled) return;
    setQuery('');
    setHi(Math.max(0, selectedIdx));
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (open) positionMenu();
  }, [open, positionMenu]);

  const choose = (v: string) => {
    onChange(v);
    close(true);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onViewportChange = () => positionMenu();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setHi((i) => Math.min(visible.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setHi((i) => Math.max(0, i - 1));
      } else if (e.key === 'Home' || e.key === 'End') {
        if (!showSearch) {
          e.preventDefault();
          e.stopPropagation();
          setHi(e.key === 'Home' ? 0 : Math.max(0, visible.length - 1));
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (visible[hi]) choose(visible[hi].value);
      } else if (e.key === 'Tab') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hi, visible, showSearch]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.children[hi] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, hi]);

  return (
    <div ref={wrapRef} className={`relative ${wrapperClassName}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openList();
          }
        }}
        disabled={disabled}
        title={title}
        aria-invalid={invalid || undefined}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`${className} flex items-center gap-1.5 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
          active
            ? '!border-accent-border dark:!border-brand-700 !bg-accent-soft dark:!bg-brand-950/50 text-primary'
            : disabled ? '' : 'hover:bg-surface dark:hover:bg-slate-800'
        }`}
      >
        {icon}
        <span className={`flex-1 min-w-0 truncate ${placeholderStyle && isDefault ? 'text-slate-400 dark:text-slate-500 font-normal' : ''}`}>
          {label}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && menuPosition && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: menuPosition.left,
            top: menuPosition.top,
            bottom: menuPosition.bottom,
            width: menuPosition.width,
            maxHeight: menuPosition.maxHeight,
          }}
          className="z-[1000] rounded-2xl border border-slate-200 dark:border-slate-700 bg-surface p-1.5 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.35)] overflow-hidden"
        >
          {showSearch && (
            <div className="relative mb-1.5">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHi(0);
                }}
                placeholder="Search..."
                aria-label={`Search ${ariaLabel}`}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-2 text-xs font-medium text-ink placeholder:text-slate-400 focus:outline-none focus:bg-surface dark:focus:bg-slate-900 focus:border-accent"
              />
            </div>
          )}
          <div ref={listRef} role="listbox" aria-label={ariaLabel} style={{ maxHeight: Math.max(64, menuPosition.maxHeight - (showSearch ? 48 : 8)) }} className="overflow-y-auto overscroll-contain">
            {visible.length === 0 && <div className="px-2.5 py-2 text-xs text-slate-400 dark:text-slate-500">No matches</div>}
            {visible.map((o, i) => {
              const selected = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(o.value)}
                  onMouseEnter={() => setHi(i)}
                  className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left text-xs font-semibold transition-colors ${
                    selected
                      ? 'bg-accent-soft dark:bg-brand-950/50 text-primary'
                      : 'text-ink hover:bg-slate-100 dark:hover:bg-slate-800'
                  } ${i === hi && !selected ? 'bg-slate-100 dark:bg-slate-800' : ''}`}
                >
                  <span className="truncate">{o.label}</span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0 text-accent" />}
                </button>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};
