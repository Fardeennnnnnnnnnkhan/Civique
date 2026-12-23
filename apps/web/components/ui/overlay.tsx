'use client';

import { useId, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Dialog as RadixDialog, DropdownMenu as RadixMenu, Popover as RadixPopover, Tooltip as RadixTooltip } from 'radix-ui';
import type { IconType } from 'react-icons';
import { FiFileText, FiMoreHorizontal, FiSearch, FiX } from 'react-icons/fi';
import { Button, IconButton } from './button';
import { Icon, cx } from './icon';

/*
 * Dialog: a short decision. Sheet: view or edit one record without leaving the list. Full page: long work.
 * Never open one on top of another.
 */
type OverlayProps = { open: boolean; title: ReactNode; description?: ReactNode; onClose: () => void; children?: ReactNode };

function Head({ title, description }: Pick<OverlayProps, 'title' | 'description'>) {
  const t = useTranslations('common');
  return (
    <header className="cq-overlayhead">
      <div className="cq-stack" data-gap="1"><RadixDialog.Title className="cq-section">{title}</RadixDialog.Title>{description && <RadixDialog.Description asChild><div className="cq-muted">{description}</div></RadixDialog.Description>}</div>
      <RadixDialog.Close asChild><IconButton icon={FiX} label={t('close')} /></RadixDialog.Close>
    </header>
  );
}

export function Dialog({ open, title, description, onClose, children, actions }: OverlayProps & { actions?: ReactNode }) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal><RadixDialog.Overlay className="cq-ui cq-backdrop">
        <RadixDialog.Content className="cq-dialog" {...(description ? {} : { 'aria-describedby': undefined })}>
          <Head title={title} description={description} />
          {children && <div>{children}</div>}
          {actions && <div className="cq-actions">{actions}</div>}
        </RadixDialog.Content>
      </RadixDialog.Overlay></RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** Before anything hard to undo. The button repeats the action and the text says who is affected. */
export function ConfirmDialog({ confirmLabel, destructive, isLoading, onConfirm, ...props }: Omit<OverlayProps, 'children'> & { confirmLabel: string; destructive?: boolean; isLoading?: boolean; onConfirm: () => void }) {
  const t = useTranslations('common');
  return <Dialog {...props} actions={<><Button type="button" variant="secondary" onClick={props.onClose}>{t('cancel')}</Button><Button type="button" variant={destructive ? 'destructive' : 'primary'} isLoading={isLoading} onClick={onConfirm}>{confirmLabel}</Button></>} />;
}

export function Sheet({ open, title, description, onClose, children, footer, side = 'right' }: OverlayProps & { footer?: ReactNode; side?: 'left' | 'right' }) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal><RadixDialog.Overlay className="cq-ui cq-backdrop" data-side={side}>
        <RadixDialog.Content className="cq-sheet" data-side={side} {...(description ? {} : { 'aria-describedby': undefined })}>
          <Head title={title} description={description} />
          <div>{children}</div>
          {footer && <footer className="cq-actions">{footer}</footer>}
        </RadixDialog.Content>
      </RadixDialog.Overlay></RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Popover({ trigger, label, align = 'end', width = 340, open, onOpenChange, children }: { trigger: ReactElement; label: string; align?: 'start' | 'end'; width?: number; open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal><RadixPopover.Content aria-label={label} align={align} sideOffset={6} collisionPadding={8} className="cq-ui cq-floating" style={{ width }}>{children}</RadixPopover.Content></RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

export type MenuItem = '-' | { icon?: IconType; label: string; onSelect?: () => void; disabled?: boolean; destructive?: boolean };
/** Secondary actions. Destructive items come last, after a line. */
export function DropdownMenu({ label, items, trigger, align = 'end' }: { label: string; items: MenuItem[]; trigger?: ReactElement; align?: 'start' | 'end' }) {
  return (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger asChild onClick={(event) => event.stopPropagation()}>{trigger ?? <IconButton icon={FiMoreHorizontal} label={label} size="sm" />}</RadixMenu.Trigger>
      <RadixMenu.Portal><RadixMenu.Content aria-label={label} align={align} sideOffset={6} collisionPadding={8} className="cq-ui cq-floating cq-menu" onClick={(event) => event.stopPropagation()}>
        {items.map((item, index) => item === '-' ? <RadixMenu.Separator key={index} className="cq-menusep" />
          : <RadixMenu.Item key={item.label} className="cq-menuitem" disabled={item.disabled} data-destructive={item.destructive || undefined} onSelect={item.onSelect}>{item.icon && <Icon as={item.icon} small />}{item.label}</RadixMenu.Item>)}
      </RadixMenu.Content></RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

/** Names an icon or explains a short term. Never the only place for important text. */
export function Tooltip({ text, children }: { text: string; children: ReactElement }) {
  return (
    <RadixTooltip.Provider delayDuration={200}><RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal><RadixTooltip.Content sideOffset={6} collisionPadding={8} className="cq-ui cq-floating cq-tip">{text}</RadixTooltip.Content></RadixTooltip.Portal>
    </RadixTooltip.Root></RadixTooltip.Provider>
  );
}

export type CommandGroup = { label: string; items: Array<{ id: string; label: string; hint?: string; icon?: IconType; onSelect: () => void }> };
export function CommandMenu({ open, onClose, groups }: { open: boolean; onClose: () => void; groups: CommandGroup[] }) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal><RadixDialog.Overlay className="cq-ui cq-backdrop"><RadixDialog.Content className="cq-dialog cq-command" aria-describedby={undefined}><CommandBody onClose={onClose} groups={groups} /></RadixDialog.Content></RadixDialog.Overlay></RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
function CommandBody({ onClose, groups }: { onClose: () => void; groups: CommandGroup[] }) {
  const t = useTranslations('search');
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const found = groups.map((group) => ({ ...group, items: group.items.filter((item) => `${item.label} ${item.hint ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 6) })).filter((group) => group.items.length);
  const flat = found.flatMap((group) => group.items);
  const run = (index: number) => { const item = flat[index]; if (item) { onClose(); item.onSelect(); } };
  return (
    <>
      <RadixDialog.Title className="cq-sr">{t('title')}</RadixDialog.Title>
      <div className="cq-control"><Icon as={FiSearch} />
        <input role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={flat[active] ? `${id}-${active}` : undefined} aria-label={t('placeholder')} placeholder={t('placeholder')} value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % (flat.length || 1)); }
            if (event.key === 'Enter') { event.preventDefault(); run(active); }
          }} />
        <RadixDialog.Close asChild><IconButton icon={FiX} label={t('close')} size="sm" /></RadixDialog.Close></div>
      <div id={id} role="listbox" aria-label={t('results')} className="cq-menu" style={{ maxHeight: 380 }}>
        {found.map((group) => <div key={group.label} role="group" aria-label={group.label}><div className="cq-group">{group.label}</div>{group.items.map((item) => { const index = flat.indexOf(item); return <div key={item.id} id={`${id}-${index}`} role="option" aria-selected={index === active} className={cx('cq-menuitem')} onMouseEnter={() => setActive(index)} onClick={() => run(index)}><Icon as={item.icon ?? FiFileText} small /><span className="cq-grow cq-truncate">{item.label}</span>{item.hint && <span className="cq-small cq-muted">{item.hint}</span>}</div>; })}</div>)}
        {!flat.length && <p className="cq-muted p-6 text-center">{t('none', { query })}</p>}
      </div>
    </>
  );
}
