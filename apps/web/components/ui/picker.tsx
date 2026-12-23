'use client';

import { useEffect, useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Popover as RadixPopover } from 'radix-ui';
import { FiAlertCircle, FiCalendar, FiCamera, FiChevronDown, FiChevronLeft, FiChevronRight, FiSearch, FiTrash2, FiUpload } from 'react-icons/fi';
import { Button, IconButton } from './button';
import { Icon, cx } from './icon';
import type { Option } from './input';

type FieldProps = { id?: string; invalid?: boolean; 'aria-describedby'?: string };

/** For long lists such as wards and people. Type to filter. With `onSearch` the caller finds the options for each query instead. */
export function Combobox({ id, options, value, onChange, placeholder, invalid, onSearch, emptyText, ...props }: FieldProps & { options: Option[]; value: string; onChange: (value: string) => void; placeholder?: string; onSearch?: (query: string) => void; emptyText?: string }) {
  const t = useTranslations('common');
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const found = options.filter((option) => onSearch || !query || `${option.label} ${option.hint ?? ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 30);
  const change = (next: boolean) => { setOpen(next); if (!next) setQuery(null); };
  const choose = (option: Option) => { onChange(option.value); change(false); };
  return (
    <RadixPopover.Root open={open} onOpenChange={change}>
      <RadixPopover.Anchor asChild><div className="cq-ui cq-control" data-invalid={invalid || undefined}><Icon as={FiSearch} />
        <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid || undefined} aria-activedescendant={open && found[active] ? `${listId}-${active}` : undefined} autoComplete="off" placeholder={placeholder} value={query ?? options.find((option) => option.value === value)?.label ?? ''} {...props}
          onClick={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); onSearch?.(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1)); }
            if (event.key === 'Enter' && open && found[active]) { event.preventDefault(); choose(found[active]); }
            if (event.key === 'Tab') change(false);
          }} /><Icon as={FiChevronDown} small /></div></RadixPopover.Anchor>
      <RadixPopover.Content sideOffset={6} collisionPadding={8} className="cq-ui cq-floating" style={{ width: 'var(--radix-popover-trigger-width)' }} onOpenAutoFocus={(event) => event.preventDefault()} onInteractOutside={(event) => { if ((event.target as HTMLElement).id === id) event.preventDefault(); }}>
        <div className="cq-menu" id={listId} role="listbox" style={{ maxHeight: 250 }}>
          {found.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} data-active={index === active || undefined} className="cq-menuitem" onPointerDown={(event) => { event.preventDefault(); choose(option); }}><span className="cq-grow">{option.label}</span>{option.hint && <span className="cq-small cq-muted">{option.hint}</span>}</div>)}
          {!found.length && <p className="cq-muted cq-small p-3.5">{emptyText ?? t('noMatch')}</p>}
        </div>
      </RadixPopover.Content>
    </RadixPopover.Root>
  );
}

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const fromIso = (text: string) => { const [year, month, day] = text.split('-').map(Number); return new Date(year, month - 1, day); };

/** One day. `value` and `min` are YYYY-MM-DD. */
export function DatePicker({ id, value, onChange, min, invalid, ...props }: FieldProps & { value: string; onChange: (value: string) => void; min?: string }) {
  const t = useTranslations('date');
  const locale = useLocale();
  // Calendar days belong to no time zone, so they are not shifted to the city's zone like timestamps are.
  const text = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(`${locale}-IN`, options).format(date);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => { const start = value ? fromIso(value) : new Date(); return new Date(start.getFullYear(), start.getMonth(), 1); });
  const long = (date: Date) => text(date, { day: 'numeric', month: 'long', year: 'numeric' });
  const lead = (view.getDay() + 6) % 7;
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, index) => { const day = index - lead + 1; return day > 0 && day <= days ? new Date(view.getFullYear(), view.getMonth(), day) : null; });
  const shift = (step: number) => setView(new Date(view.getFullYear(), view.getMonth() + step, 1));
  const today = iso(new Date());
  return (
    <RadixPopover.Root open={open} onOpenChange={setOpen}>
      <RadixPopover.Trigger asChild><button id={id} type="button" className="cq-ui cq-control" data-invalid={invalid || undefined} {...props}><Icon as={FiCalendar} /><span className={cx('cq-grow text-left', !value && 'cq-muted')}>{value ? long(fromIso(value)) : t('choose')}</span><Icon as={FiChevronDown} small /></button></RadixPopover.Trigger>
      <RadixPopover.Content align="start" sideOffset={6} collisionPadding={8} aria-label={t('choose')} className="cq-ui cq-floating"><div className="cq-cal">
        <div className="cq-row" data-between><IconButton icon={FiChevronLeft} label={t('previous')} size="sm" onClick={() => shift(-1)} /><strong aria-live="polite">{text(view, { month: 'long', year: 'numeric' })}</strong><IconButton icon={FiChevronRight} label={t('next')} size="sm" onClick={() => shift(1)} /></div>
        <table><thead><tr>{Array.from({ length: 7 }, (_, day) => <th key={day}>{text(new Date(2024, 0, day + 1), { weekday: 'narrow' })}</th>)}</tr></thead>
          <tbody>{Array.from({ length: cells.length / 7 }, (_, week) => <tr key={week}>{cells.slice(week * 7, week * 7 + 7).map((date, day) => <td key={day}>{date && <button type="button" aria-label={long(date)} aria-pressed={iso(date) === value} data-today={iso(date) === today || undefined} disabled={Boolean(min && iso(date) < min)} onClick={() => { onChange(iso(date)); setOpen(false); }}>{date.getDate()}</button>}</td>)}</tr>)}</tbody></table>
      </div></RadixPopover.Content>
    </RadixPopover.Root>
  );
}

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** One photo. Checks type and size here; the API checks again. */
export function FileUpload({ id, file, onChange, maxMegabytes = 5 }: FieldProps & { file: File | null; onChange: (file: File | null) => void; maxMegabytes?: number }) {
  const t = useTranslations('upload');
  const own = useId(), input = id ?? own;
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState('');
  const accept = (next?: File) => {
    if (!next) return;
    const wrong = !PHOTO_TYPES.includes(next.type) ? t('wrongType') : next.size > maxMegabytes * 1024 * 1024 ? t('tooLarge', { max: maxMegabytes }) : '';
    setProblem(wrong);
    if (!wrong) onChange(next);
  };
  if (file) return <div className="cq-ui cq-file"><Thumbnail file={file} /><div className="cq-grow"><p className="cq-strong cq-truncate">{file.name}</p><p className="cq-small cq-muted">{t('ready', { size: (file.size / 1048576).toFixed(1) })}</p></div><IconButton icon={FiTrash2} label={t('remove')} onClick={() => onChange(null)} /></div>;
  return (
    <div className="cq-ui cq-stack" data-gap="2">
      <div className="cq-drop" data-over={over || undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); accept(event.dataTransfer.files[0]); }}>
        <Icon as={FiCamera} /><div><p className="cq-strong">{t('title')}</p><p className="cq-hint">{t('hint', { max: maxMegabytes })}</p></div>
        <Button type="button" variant="secondary" icon={FiUpload} onClick={() => document.getElementById(input)?.click()}>{t('choose')}</Button>
        <input id={input} className="cq-sr" tabIndex={-1} type="file" accept={PHOTO_TYPES.join(',')} aria-label={t('choose')} onChange={(event) => accept(event.target.files?.[0])} />
      </div>
      {problem && <p className="cq-error" role="alert"><Icon as={FiAlertCircle} small />{problem}</p>}
    </div>
  );
}
function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the object URL must be created and released together
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- a local object URL cannot be optimised
  return <span className="cq-photo cq-thumb">{url && <img src={url} alt="" className="aspect-[8/5] w-full object-cover" />}</span>;
}
