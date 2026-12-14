import React from 'react';
import { FilterSelect, type FilterOption } from './FilterSelect';

type Props = {
  value: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  children?: React.ReactNode;
  className?: string;
  wrapperClassName?: string;
  required?: boolean;
  disabled?: boolean;
  title?: string;
  placeholder?: boolean;
  resetValue?: string;
  highlight?: boolean;
  searchable?: boolean;
  icon?: React.ReactNode;
  'aria-label'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
};

const textOf = (node: React.ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node.props as { children?: React.ReactNode }).children);
  return '';
};

const collect = (children: React.ReactNode, out: FilterOption[]) => {
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as { value?: string | number; children?: React.ReactNode };
    if (child.type === React.Fragment) collect(props.children, out);
    else if (child.type === 'option') {
      const label = textOf(props.children).replace(/\s+/g, ' ').trim();
      out.push({ value: String(props.value ?? label), label });
    }
  });
  return out;
};

export const Select: React.FC<Props> = ({
  value,
  onChange,
  children,
  className = '',
  wrapperClassName,
  required,
  disabled,
  title,
  placeholder,
  resetValue,
  highlight,
  searchable,
  icon,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
}) => {
  const options = React.useMemo(() => collect(children, []), [children]);
  const current = value ?? '';
  const hasEmpty = options.some((o) => o.value === '');
  const hasAll = options.some((o) => o.value === 'all');
  const reset = resetValue ?? (hasAll ? 'all' : '');
  const shown = options.length && !options.some((o) => o.value === current) ? [{ value: current, label: current || '\u2014' }, ...options] : options;
  const tokens = className.split(/\s+/).filter(Boolean);
  const isLayout = (t: string) => /^(?:[a-z0-9]+:)*(?:w-|max-w-|min-w-|flex-|basis-|grow|shrink|col-span|self-|ml-auto|mr-auto)/.test(t) && !/^(?:[a-z0-9]+:)*(?:flex-col|flex-row|flex-wrap)/.test(t);
  const layout = tokens.filter(isLayout).join(' ');
  const look = tokens.filter((t) => !isLayout(t)).join(' ');
  const wrapper = wrapperClassName ?? (/(^|\s)(?:[a-z0-9]+:)*w-full/.test(layout) || /flex-1/.test(layout) ? layout : `min-w-[9rem] ${layout}`);
  const fire = (v: string) =>
    onChange({ target: { value: v }, currentTarget: { value: v } } as unknown as React.ChangeEvent<HTMLSelectElement>);
  return (
    <div className={`relative ${wrapper}`}>
      <FilterSelect
        value={current}
        options={shown}
        onChange={fire}
        ariaLabel={ariaLabel || title || 'Select'}
        defaultValue={reset}
        highlight={highlight ?? (hasAll || resetValue !== undefined)}
        placeholderStyle={(placeholder ?? hasEmpty) && current === ''}
        searchable={searchable}
        disabled={disabled}
        title={title}
        icon={icon}
        invalid={ariaInvalid === true || ariaInvalid === 'true'}
        className={`${look} w-full border focus:border-accent`}
        wrapperClassName="w-full"
      />
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={current}
          onChange={() => {}}
          onFocus={(e) => (e.currentTarget.previousElementSibling?.querySelector('button') as HTMLElement | null)?.focus()}
          className="absolute inset-x-0 bottom-0 h-px w-full opacity-0 pointer-events-none"
        />
      )}
    </div>
  );
};
