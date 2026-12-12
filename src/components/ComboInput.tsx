import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plus } from 'lucide-react';

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  required?: boolean;
  strict?: boolean;
  ariaLabel?: string;
  className?: string;
}

interface Place {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const GAP = 6;
const MAX_LIST = 264;

/**
 * A text box with a floating suggestion list.
 * The list is drawn on the page itself (not inside the dialog that holds the box), so opening it never
 * scrolls or resizes the form, and it flips above the box when there is no room below.
 */
export const ComboInput: React.FC<Props> = ({
  value,
  onChange,
  options,
  placeholder,
  required,
  strict,
  ariaLabel,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [place, setPlace] = useState<Place | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const uniqueOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const opt of options) {
      const clean = opt.trim();
      if (!clean) continue;
      const k = clean.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(clean);
    }
    return out;
  }, [options]);

  const typed = value.trim();
  const filtered = useMemo(() => {
    if (showAll || !typed) return uniqueOptions;
    const q = typed.toLowerCase();
    return uniqueOptions.filter((opt) => opt.toLowerCase().includes(q));
  }, [uniqueOptions, typed, showAll]);

  const isNew = typed !== '' && !uniqueOptions.some((o) => o.toLowerCase() === typed.toLowerCase());
  const showList = open && (filtered.length > 0 || isNew);
  const invalid = strict && isNew;

  const measure = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - GAP - 12;
    const above = r.top - GAP - 12;
    const wanted = Math.min(MAX_LIST, 44 + filtered.length * 36);
    const flip = below < Math.min(wanted, 160) && above > below;
    setPlace(
      flip
        ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + GAP, maxHeight: Math.min(MAX_LIST, above) }
        : { left: r.left, width: r.width, top: r.bottom + GAP, maxHeight: Math.min(MAX_LIST, below) },
    );
  }, [filtered.length]);

  useLayoutEffect(() => {
    if (showList) measure();
  }, [showList, measure]);

  useEffect(() => {
    if (!showList) return;
    const onMove = (e: Event) => {
      // Scrolling the list itself must not move it.
      if (e.target instanceof Node && listRef.current?.contains(e.target)) return;
      measure();
    };
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [showList, measure]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  useEffect(() => {
    setHighlight(-1);
  }, [typed, showAll, open]);

  useEffect(() => {
    if (highlight < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const choose = (opt: string) => {
    onChange(opt);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (open) {
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setShowAll(true);
        setOpen(true);
        return;
      }
      const n = filtered.length;
      if (!n) return;
      setHighlight((h) => (e.key === 'ArrowDown' ? (h + 1) % n : (h - 1 + n) % n));
      return;
    }
    if (e.key === 'Enter' && showList && highlight >= 0 && filtered[highlight]) {
      e.preventDefault();
      choose(filtered[highlight]);
    }
  };

  return (
    <div ref={wrapRef} className="relative w-full">
      <input
        type="text"
        value={value}
        required={required}
        aria-label={ariaLabel}
        aria-expanded={showList}
        aria-invalid={invalid || undefined}
        aria-autocomplete="list"
        role="combobox"
        autoComplete="off"
        placeholder={placeholder}
        onFocus={() => {
          setShowAll(true);
          setOpen(true);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setShowAll(false);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className={`${className} pr-9`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={ariaLabel ? `Show ${ariaLabel} suggestions` : 'Show suggestions'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setShowAll(true);
          setOpen((v) => !v);
        }}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg grid place-items-center text-slate-400 hover:text-ink hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <ChevronDown className={`w-4 h-4 transition-transform ${showList ? 'rotate-180' : ''}`} />
      </button>

      {showList &&
        place &&
        createPortal(
          <ul
            ref={listRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: place.left,
              width: place.width,
              top: place.top,
              bottom: place.bottom,
              maxHeight: place.maxHeight,
            }}
            className="z-[1000] overflow-y-auto overscroll-contain rounded-xl bg-surface border border-slate-200 dark:border-slate-700 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.35)] p-1"
          >
            {invalid && filtered.length === 0 && (
              <li className="px-3 h-9 flex items-center text-[13px] text-slate-400">No match in the list</li>
            )}
            {isNew && !strict && (
              <li role="presentation">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 h-9 rounded-lg text-left text-[13px] font-medium text-primary hover:bg-accent-soft dark:hover:bg-primary/15 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Use “{typed}”
                  </span>
                </button>
              </li>
            )}
            {filtered.map((opt, i) => {
              const selected = opt.toLowerCase() === typed.toLowerCase();
              const active = i === highlight;
              return (
                <li key={opt} role="presentation">
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-i={i}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(opt);
                    }}
                    onMouseEnter={() => setHighlight(i)}
                    className={`w-full flex items-center justify-between gap-3 px-3 h-9 rounded-lg text-left text-[13px] transition-colors ${
                      active
                        ? 'bg-slate-100 dark:bg-slate-800 text-ink'
                        : selected
                          ? 'bg-accent-soft dark:bg-primary/15 text-primary'
                          : 'text-ink'
                    } ${selected ? 'font-semibold' : 'font-medium'}`}
                  >
                    <span className="truncate">{opt}</span>
                    {selected && <Check className="w-3.5 h-3.5 shrink-0 text-primary" />}
                  </button>
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </div>
  );
};
