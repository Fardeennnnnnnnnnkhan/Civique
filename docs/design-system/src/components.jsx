const { useState, useEffect, useLayoutEffect, useRef, useContext, createContext, useId, useMemo } = React;
const RootContext = createContext(null);
const cx = (...names) => names.filter(Boolean).join(' ');

/** Layout root: components respond to this box, and overlays stay inside it. */
function Viewport({ children, app, style }) {
  const [root, setRoot] = useState(null);
  return <div className="cq-viewport" data-app={app || undefined} ref={setRoot} style={style}><RootContext.Provider value={root}>{children}</RootContext.Provider></div>;
}
function Layer({ children }) {
  const root = useContext(RootContext);
  return root ? ReactDOM.createPortal(children, root) : null;
}
function Icon({ name, small }) {
  return <svg className={cx('cq-ic', small && 'cq-ic-sm')} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] || '' }} />;
}

/* ---------- Actions ---------- */
const Button = React.forwardRef(function Button({ variant = 'primary', size = 'default', isLoading, icon, iconEnd, block, children, disabled, type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className="cq-btn" data-variant={variant} data-size={size} data-block={block || undefined} disabled={disabled || isLoading} aria-busy={isLoading || undefined} {...props}>
    {isLoading ? <span className="cq-spin" /> : icon && <Icon name={icon} />}<span>{children}</span>{iconEnd && <Icon name={iconEnd} />}
  </button>;
});
const IconButton = React.forwardRef(function IconButton({ icon, label, size, bordered, dot, className, ...props }, ref) {
  return <button ref={ref} type="button" className={cx('cq-iconbtn', className)} data-size={size} data-bordered={bordered || undefined} aria-label={label} title={label} {...props}><Icon name={icon} />{dot && <i className="cq-dot" />}</button>;
});

/* ---------- Overlay behaviour ---------- */
function useFocusTrap(ref, onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    if (node && !node.contains(document.activeElement)) (node.querySelector('[data-autofocus]') || node).focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close.current(); }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter((item) => !item.disabled && item.offsetParent !== null);
      if (!items.length) return;
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || document.activeElement === node) { event.preventDefault(); (event.shiftKey ? items[items.length - 1] : items[0]).focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); if (previous && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
}
function Floating({ anchor, align = 'start', side = 'bottom', onClose, className, children, matchWidth, ...props }) {
  const root = useContext(RootContext);
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: 0, top: 0, visibility: 'hidden' });
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (!root || !anchor.current || !ref.current) return undefined;
    const place = () => {
      if (!anchor.current || !ref.current) return;
      const scale = root.getBoundingClientRect().width / root.offsetWidth || 1;
      const a = anchor.current.getBoundingClientRect(), r = root.getBoundingClientRect();
      const box = { left: (a.left - r.left) / scale, top: (a.top - r.top) / scale, width: a.width / scale, height: a.height / scale };
      const w = ref.current.offsetWidth, h = ref.current.offsetHeight;
      const wanted = align === 'end' ? box.left + box.width - w : align === 'center' ? box.left + box.width / 2 - w / 2 : box.left;
      const below = box.top + box.height + 6, above = box.top - h - 6;
      const top = side === 'top' ? (above < 4 ? below : above) : below + h > root.offsetHeight && above > 4 ? above : below;
      setPosition({ left: Math.max(8, Math.min(wanted, root.offsetWidth - w - 8)), top, ...(matchWidth ? { width: box.width } : {}) });
    };
    place();
    const outside = (event) => { if (close.current && !ref.current?.contains(event.target) && !anchor.current?.contains(event.target)) close.current(); };
    const onKey = (event) => { if (event.key === 'Escape' && close.current) { event.stopImmediatePropagation(); close.current(); anchor.current?.focus?.(); } };
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', onKey, true); };
  }, [root]);
  return <Layer><div ref={ref} className={cx('cq-floating', className)} style={position} {...props}>{children}</div></Layer>;
}
function DropdownMenu({ label, items, trigger, align = 'end' }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const menu = useRef(null);
  useEffect(() => { if (open) menu.current?.querySelector('button')?.focus({ preventScroll: true }); }, [open]);
  const move = (event) => {
    const buttons = [...menu.current.querySelectorAll('button:not(:disabled)')], at = buttons.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) { if (event.key === 'Tab') setOpen(false); return; }
    event.preventDefault(); buttons[(next + buttons.length) % buttons.length].focus();
  };
  const toggle = { ref: anchor, 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: (event) => { event.stopPropagation(); setOpen(!open); } };
  return <>{trigger ? trigger(toggle) : <IconButton icon="more-horizontal" label={label} size="sm" {...toggle} />}
    {open && <Floating anchor={anchor} align={align} onClose={() => setOpen(false)}><div ref={menu} role="menu" aria-label={label} className="cq-menu" onKeyDown={move} onClick={(event) => event.stopPropagation()}>
      {items.map((item, index) => item === '-' ? <div key={index} className="cq-menusep" role="separator" /> : <button key={item.label} type="button" role="menuitem" className="cq-menuitem" data-destructive={item.destructive || undefined} disabled={item.disabled} onClick={() => { setOpen(false); anchor.current?.focus(); item.onSelect?.(); }}>{item.icon && <Icon name={item.icon} small />}{item.label}</button>)}
    </div></Floating>}</>;
}
function Popover({ label, trigger, children, align = 'end', width = 340 }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  return <>{trigger({ ref: anchor, 'aria-haspopup': 'dialog', 'aria-expanded': open, onClick: () => setOpen(!open) })}
    {open && <Floating anchor={anchor} align={align} onClose={() => setOpen(false)} role="dialog" aria-label={label}><div style={{ width, maxWidth: '100%' }}>{typeof children === 'function' ? children(() => setOpen(false)) : children}</div></Floating>}</>;
}
function Tooltip({ text, children }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const id = useId();
  return <span ref={anchor} style={{ display: 'inline-flex' }} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} aria-describedby={open ? id : undefined}>{children}
    {open && <Floating anchor={anchor} align="center" side="top" onClose={() => setOpen(false)} className="cq-tip" role="tooltip" id={id}>{text}</Floating>}</span>;
}
function Dialog({ open, title, description, onClose, children, actions }) {
  return open ? <Layer><DialogBody {...{ title, description, onClose, children, actions }} /></Layer> : null;
}
function DialogBody({ title, description, onClose, children, actions }) {
  const ref = useRef(null), id = useId();
  useFocusTrap(ref, onClose);
  return <div className="cq-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className="cq-dialog">
      <div className="cq-overlayhead"><div className="cq-stack" data-gap="1"><h2 className="cq-section" id={id}>{title}</h2>{description && <p className="cq-muted">{description}</p>}</div><IconButton icon="x" label="Close" onClick={onClose} /></div>
      {children}{actions && <div className="cq-actions">{actions}</div>}
    </div></div>;
}
function ConfirmDialog({ open, title, description, confirmLabel, destructive, onConfirm, onClose, isLoading }) {
  return <Dialog {...{ open, title, description, onClose }} actions={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={destructive ? 'destructive' : 'primary'} isLoading={isLoading} onClick={onConfirm}>{confirmLabel}</Button></>} />;
}
function Sheet({ open, title, description, onClose, children, footer, side = 'right' }) {
  return open ? <Layer><SheetBody {...{ title, description, onClose, children, footer, side }} /></Layer> : null;
}
function SheetBody({ title, description, onClose, children, footer, side }) {
  const ref = useRef(null), id = useId();
  useFocusTrap(ref, onClose);
  return <div className="cq-backdrop" data-side={side} onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
    <section ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className="cq-sheet" data-side={side}>
      <header className="cq-overlayhead"><div className="cq-stack" data-gap="1"><h2 className="cq-section" id={id}>{title}</h2>{description && <div className="cq-muted cq-small">{description}</div>}</div><IconButton icon="x" label="Close" onClick={onClose} /></header>
      <div>{children}</div>{footer && <footer className="cq-actions">{footer}</footer>}
    </section></div>;
}
function CommandMenu({ open, onClose, groups }) { return open ? <Layer><CommandBody {...{ onClose, groups }} /></Layer> : null; }
function CommandBody({ onClose, groups }) {
  const ref = useRef(null), id = useId();
  const [query, setQuery] = useState(''), [active, setActive] = useState(0);
  useFocusTrap(ref, onClose);
  const found = groups.map((group) => ({ ...group, items: group.items.filter((item) => `${item.label} ${item.hint || ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 5) })).filter((group) => group.items.length);
  const flat = found.flatMap((group) => group.items);
  const run = (item) => { onClose(); item.onSelect?.(); };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % (flat.length || 1)); }
    if (event.key === 'Enter' && flat[active]) { event.preventDefault(); run(flat[active]); }
  };
  return <div className="cq-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Search" className="cq-dialog cq-command">
      <div className="cq-control"><Icon name="search" /><input data-autofocus role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={flat[active] ? `${id}-${active}` : undefined} aria-label="Search incidents and pages" placeholder="Search incidents, people and pages" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} /><IconButton icon="x" label="Close search" size="sm" onClick={onClose} /></div>
      <div id={id} role="listbox" aria-label="Results" className="cq-menu" style={{ maxHeight: 380 }}>
        {found.map((group) => <div key={group.label} role="group" aria-label={group.label}><div className="cq-group">{group.label}</div>{group.items.map((item) => { const index = flat.indexOf(item); return <div key={item.label} id={`${id}-${index}`} role="option" aria-selected={index === active} className="cq-menuitem" style={{ cursor: 'pointer' }} onMouseEnter={() => setActive(index)} onClick={() => run(item)}><Icon name={item.icon || 'file-text'} small /><span className="cq-grow cq-truncate">{item.label}</span>{item.hint && <span className="cq-small cq-muted">{item.hint}</span>}</div>; })}</div>)}
        {!flat.length && <p className="cq-muted" style={{ padding: 24, textAlign: 'center' }}>Nothing matches “{query}”.</p>}
      </div></div></div>;
}

/* ---------- Forms ---------- */
function FormField({ label, hint, error, optional, children }) {
  const id = useId(), describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return <div className="cq-field"><label className="cq-label" htmlFor={id}>{label}{optional && <span className="cq-muted" style={{ fontWeight: 500 }}> (optional)</span>}</label>
    {React.cloneElement(children, { id, error: Boolean(error), 'aria-describedby': describedBy })}
    {hint && !error && <p className="cq-hint" id={`${id}-hint`}>{hint}</p>}{error && <p className="cq-error" id={`${id}-error`}><Icon name="alert-circle" small />{error}</p>}</div>;
}
function Input({ icon, error, endAdornment, size, className, ...props }) {
  return <div className={cx('cq-control', className)} data-size={size} data-invalid={error || undefined} data-disabled={props.disabled || undefined}>{icon && <Icon name={icon} />}<input type="text" aria-invalid={error || undefined} {...props} />{endAdornment}</div>;
}
function Textarea({ error, ...props }) { return <div className="cq-control" data-area data-invalid={error || undefined}><textarea rows={4} aria-invalid={error || undefined} {...props} /></div>; }
function Select({ options, error, size, icon, ...props }) {
  return <div className="cq-control" data-size={size} data-invalid={error || undefined}>{icon && <Icon name={icon} />}<select aria-invalid={error || undefined} {...props}>{options.map((option) => { const item = typeof option === 'string' ? { value: option, label: option } : option; return <option key={item.value} value={item.value}>{item.label}</option>; })}</select><Icon name="chevron-down" small /></div>;
}
function Combobox({ id, options, value, onChange, placeholder, error, ...props }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(null), [active, setActive] = useState(0);
  const anchor = useRef(null), listId = useId();
  const found = options.filter((option) => !query || `${option.label} ${option.hint || ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 30);
  const choose = (option) => { onChange(option.value); setQuery(null); setOpen(false); };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1)); }
    if (event.key === 'Enter' && open && found[active]) { event.preventDefault(); choose(found[active]); }
    if (event.key === 'Tab') { setOpen(false); setQuery(null); }
  };
  return <><div ref={anchor} className="cq-control" data-invalid={error || undefined}><Icon name="search" /><input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && found[active] ? `${listId}-${active}` : undefined} autoComplete="off" placeholder={placeholder} value={query ?? options.find((option) => option.value === value)?.label ?? ''} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }} onKeyDown={onKeyDown} {...props} /><Icon name="chevron-down" small /></div>
    {open && <Floating anchor={anchor} matchWidth onClose={() => { setOpen(false); setQuery(null); }}><div className="cq-menu" id={listId} role="listbox" style={{ maxHeight: 250 }}>{found.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} data-active={index === active || undefined} className="cq-menuitem" style={{ cursor: 'pointer' }} onPointerDown={(event) => { event.preventDefault(); choose(option); }}><span className="cq-grow">{option.label}</span>{option.hint && <span className="cq-small cq-muted">{option.hint}</span>}</div>)}{!found.length && <p className="cq-muted cq-small" style={{ padding: 14 }}>No match. Check the spelling.</p>}</div></Floating>}</>;
}
function Check({ type, role, label, hint, className, end, ...props }) {
  return <label className={cx('cq-check', className)} data-end={end || undefined}><input type={type} role={role} {...props} /><span className="cq-stack" data-gap="1" style={{ gap: 0 }}><span style={{ fontWeight: 600 }}>{label}</span>{hint && <span className="cq-hint">{hint}</span>}</span></label>;
}
const Checkbox = (props) => <Check type="checkbox" {...props} />;
const Switch = (props) => <Check type="checkbox" role="switch" end {...props} />;
function RadioGroup({ label, options, value, onChange, cards }) {
  const name = useId();
  return <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}><legend className="cq-label" style={{ marginBottom: 8, padding: 0 }}>{label}</legend><div className={cards ? 'cq-options' : ''}>{options.map((option) => <Check key={option.value} type="radio" name={name} label={option.label} hint={option.hint} className={cards ? 'cq-option' : ''} checked={option.value === value} onChange={() => onChange(option.value)} />)}</div></fieldset>;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function DatePicker({ id, value, onChange, min, today = '2026-12-23', placeholder = 'Choose a date', error, ...props }) {
  const parse = (text) => { const [y, m, d] = text.split('-').map(Number); return { y, m: m - 1, d }; };
  const text = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const [open, setOpen] = useState(false), [view, setView] = useState(() => parse(value || today));
  const anchor = useRef(null), chosen = value && parse(value);
  const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7, total = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: total }, (_, index) => index + 1)];
  const shift = (step) => setView(({ y, m }) => ({ y: y + Math.floor((m + step) / 12), m: (m + step + 12) % 12 }));
  return <><button ref={anchor} id={id} type="button" className="cq-control" data-invalid={error || undefined} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} {...props}><Icon name="calendar" /><span className={cx('cq-grow', !chosen && 'cq-muted')}>{chosen ? `${chosen.d} ${MONTHS[chosen.m]} ${chosen.y}` : placeholder}</span><Icon name="chevron-down" small /></button>
    {open && <Floating anchor={anchor} role="dialog" aria-label="Choose a date" onClose={() => setOpen(false)}><div className="cq-cal"><div className="cq-row" data-between><IconButton icon="chevron-left" label="Previous month" size="sm" onClick={() => shift(-1)} /><strong aria-live="polite">{MONTHS[view.m]} {view.y}</strong><IconButton icon="chevron-right" label="Next month" size="sm" onClick={() => shift(1)} /></div>
      <table><thead><tr>{['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => <th key={day}>{day}</th>)}</tr></thead><tbody>{Array.from({ length: Math.ceil(cells.length / 7) }, (_, week) => <tr key={week}>{Array.from({ length: 7 }, (_, day) => { const date = cells[week * 7 + day], iso = date && text(view.y, view.m, date); return <td key={day}>{date && <button type="button" aria-label={`${date} ${MONTHS[view.m]} ${view.y}`} aria-pressed={iso === value} data-today={iso === today || undefined} disabled={Boolean(min && iso < min)} onClick={() => { onChange(iso); setOpen(false); anchor.current?.focus(); }}>{date}</button>}</td>; })}</tr>)}</tbody></table></div></Floating>}</>;
}
function FileUpload({ id, file, onChange, hint = 'JPEG, PNG or WebP, up to 5 MB', art }) {
  const own = useId(), input = id || own, [over, setOver] = useState(false), [problem, setProblem] = useState('');
  const accept = (next) => {
    if (!next) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(next.type)) { setProblem('That file is not a photo. Choose a JPEG, PNG or WebP image.'); return; }
    if (next.size > 5 * 1024 * 1024) { setProblem('That photo is larger than 5 MB. Choose a smaller one.'); return; }
    setProblem(''); onChange({ name: next.name, size: `${(next.size / 1048576).toFixed(1)} MB` });
  };
  if (file) return <div className="cq-file"><span className="cq-photo cq-thumb">{art || <RoadArt />}</span><div className="cq-grow"><p className="cq-strong cq-truncate">{file.name}</p><p className="cq-small cq-muted">{file.size}. Ready to send</p></div><IconButton icon="trash-2" label={`Remove ${file.name}`} onClick={() => onChange(null)} /></div>;
  return <div className="cq-stack" data-gap="2"><div className="cq-drop" data-over={over || undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); accept(event.dataTransfer.files[0]); }}><Icon name="camera" /><div><p className="cq-strong">Take or choose a photo</p><p className="cq-hint">{hint}</p></div><Button variant="secondary" icon="upload" onClick={() => document.getElementById(input).click()}>Choose photo</Button><input id={input} className="cq-sr" tabIndex={-1} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose photo" onChange={(event) => accept(event.target.files[0])} /></div>{problem && <p className="cq-error" role="alert"><Icon name="alert-circle" small />{problem}</p>}</div>;
}

/* ---------- Status ---------- */
const STATUS = {
  REPORTED: ['Reported', 'neutral', 'inbox'], AI_REVIEW: ['Being reviewed', 'warning', 'eye'], OPEN: ['Open', 'info', 'circle'], ACKNOWLEDGED: ['Acknowledged', 'info', 'check'], ASSIGNED: ['Assigned', 'info', 'user-check'], IN_PROGRESS: ['In progress', 'info', 'tool'], RESOLUTION_SUBMITTED: ['Evidence sent', 'warning', 'camera'], AI_VERIFICATION: ['Checking evidence', 'warning', 'search'], CITIZEN_CONFIRMATION: ['Waiting for citizen', 'warning', 'clock'], RESOLVED: ['Resolved', 'success', 'check-circle'], DUPLICATE: ['Duplicate', 'neutral', 'copy'], REJECTED: ['Rejected', 'danger', 'slash'], ESCALATED: ['Escalated', 'danger', 'arrow-up-circle'], DISPUTED: ['Disputed', 'danger', 'flag'], REOPENED: ['Reopened', 'warning', 'rotate-ccw'],
};
const PRIORITY = { CRITICAL: ['Critical', 'danger', 'chevrons-up'], HIGH: ['High', 'warning', 'chevron-up'], MEDIUM: ['Medium', 'neutral', 'minus'], LOW: ['Low', 'neutral', 'chevron-down'] };
function Badge({ tone = 'neutral', icon, children }) { return <span className={`cq-badge cq-tone-${tone}`} data-plain={!icon || undefined}>{icon && <Icon name={icon} small />}{children}</span>; }
function StatusBadge({ status }) { const [label, tone, icon] = STATUS[status] || [status, 'neutral']; return <Badge {...{ tone, icon }}>{label}</Badge>; }
function PriorityBadge({ priority }) { const [label, tone, icon] = PRIORITY[priority] || PRIORITY.LOW; return <Badge {...{ tone, icon }}>{label}</Badge>; }
function span(minutes) { const m = Math.abs(minutes); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; }
function SlaClock({ minutes, paused, met }) {
  const [text, tone, icon] = met ? ['Done on time', 'neutral', 'check'] : paused ? ['Paused', 'neutral', 'pause'] : minutes < 0 ? [`${span(minutes)} overdue`, 'danger', 'alert-triangle'] : minutes <= 240 ? [`${span(minutes)} left`, 'warning', 'clock'] : [`${span(minutes)} left`, 'neutral', 'clock'];
  return <span className="cq-sla" data-tone={tone}><Icon name={icon} small />{text}</span>;
}
function Alert({ tone = 'info', title, children, onDismiss, action }) {
  const icon = { info: 'info', success: 'check-circle', warning: 'alert-triangle', danger: 'alert-circle', neutral: 'info' }[tone];
  return <div className={`cq-alert cq-tone-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}><Icon name={icon} /><div className="cq-grow cq-stack" data-gap="1">{title && <strong>{title}</strong>}<p>{children}</p>{action}</div>{onDismiss && <IconButton icon="x" label="Dismiss" size="sm" onClick={onDismiss} />}</div>;
}
function Toaster({ toasts, onDismiss }) { return <Layer><div className="cq-toasts" role="status" aria-live="polite">{toasts.map((toast) => <Toast key={toast.id} {...toast} onDismiss={() => onDismiss(toast.id)} />)}</div></Layer>; }
function Toast({ message, action, onAction, onDismiss, tone = 'success' }) { return <div className="cq-toast"><span style={{ color: `var(--cf-${tone})`, display: 'flex' }}><Icon name={tone === 'danger' ? 'alert-circle' : 'check-circle'} /></span><p className="cq-grow" style={{ fontWeight: 600 }}>{message}</p>{action && <Button size="sm" variant="ghost" onClick={onAction}>{action}</Button>}<IconButton icon="x" label="Dismiss" size="sm" onClick={onDismiss} /></div>; }
function useToasts() {
  const [toasts, setToasts] = useState([]);
  const dismiss = (id) => setToasts((list) => list.filter((toast) => toast.id !== id));
  const show = (message, options = {}) => { const id = Math.random(); setToasts((list) => [...list.slice(-2), { id, message, ...options }]); setTimeout(() => dismiss(id), 6000); };
  return [show, <Toaster toasts={toasts} onDismiss={dismiss} />];
}
function Progress({ value, label }) { return <div className="cq-stack" data-gap="1"><div className="cq-row cq-small" data-between><span className="cq-strong">{label}</span><span className="cq-muted">{value}%</span></div><div className="cq-progress" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin="0" aria-valuemax="100"><i style={{ width: `${value}%` }} /></div></div>; }

/* ---------- Data ---------- */
function Card({ title, description, action, children, flush }) { return <section className="cq-card">{(title || action) && <div className="cq-card-head"><div><h2 className="cq-section">{title}</h2>{description && <p className="cq-small cq-muted" style={{ marginTop: 2 }}>{description}</p>}</div>{action}</div>}{flush ? <div style={{ paddingTop: title ? 12 : 0 }}>{children}</div> : <div className="cq-card-body">{children}</div>}</section>; }
function StatCard({ label, value, note, tone, onClick }) {
  const body = <><span className="cq-label">{label}</span><b>{value}</b><span className="cq-small" style={{ color: tone ? `var(--cf-${tone})` : 'var(--muted-foreground)', fontWeight: tone ? 700 : 500 }}>{note}</span></>;
  return onClick ? <button type="button" className="cq-card cq-stat" onClick={onClick}>{body}</button> : <div className="cq-card cq-stat">{body}</div>;
}
function Timeline({ items }) { return <ol className="cq-timeline">{items.map((item, index) => <li key={index} data-state={item.state} aria-current={item.state === 'current' ? 'step' : undefined}><span className="cq-node"><Icon name={item.icon || 'check'} small /></span><div style={{ paddingTop: 2 }}><p className="cq-strong">{item.title}</p>{item.detail && <p className="cq-small">{item.detail}</p>}{item.time && <p className="cq-small cq-muted">{item.time}</p>}</div></li>)}</ol>; }
/** One question per chart, with the same numbers as a table. */
function ChartCard({ title, description, data, unit, by = 'Category' }) {
  const [table, setTable] = useState(false), max = Math.max(...data.map((row) => row.value));
  return <Card title={title} description={description} action={<Button size="sm" variant="ghost" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</Button>}>
    {table ? <table className="cq-table"><thead><tr><th>{by}</th><th className="cq-num">{unit}</th></tr></thead><tbody>{data.map((row) => <tr key={row.label}><td>{row.label}</td><td className="cq-num">{row.value}</td></tr>)}</tbody></table>
      : <div className="cq-bars" role="img" aria-label={`${title}. ${data.map((row) => `${row.label} ${row.value}`).join(', ')}.`}>{data.map((row) => <div key={row.label} className="cq-bar" title={`${row.label}: ${row.value} ${unit.toLowerCase()}`}><span className="cq-small">{row.label}</span><span className="cq-track"><i className="cq-fill" style={{ width: `${(row.value / max) * 84}%` }} /><span className="cq-small cq-strong">{row.value}</span></span></div>)}</div>}
  </Card>;
}
/** columns: key, header, render, sort, numeric, hideMedium. mobile(row) draws the phone card. */
function DataTable({ label, rows, columns, getRowId = (row) => row.id, onRowClick, rowMenu, selectedId, search, filters, pageSize = 8, mobile, state = 'ready', onRetry, empty }) {
  const [query, setQuery] = useState(''), [chosen, setChosen] = useState({}), [sort, setSort] = useState(null), [page, setPage] = useState(0);
  useEffect(() => setPage(0), [rows, query, chosen]);
  const active = Boolean(query || Object.values(chosen).some(Boolean));
  const shown = useMemo(() => {
    const list = rows.filter((row) => (!query || search(row).toLowerCase().includes(query.toLowerCase())) && (filters || []).every((filter) => !chosen[filter.key] || row[filter.key] === chosen[filter.key]));
    const column = sort && columns.find((item) => item.key === sort.key);
    return column ? [...list].sort((a, b) => { const x = column.sort(a), y = column.sort(b); return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1); }) : list;
  }, [rows, query, chosen, sort]);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize)), visible = shown.slice(page * pageSize, (page + 1) * pageSize);
  const clear = () => { setQuery(''); setChosen({}); };
  const body = state === 'loading' ? <div style={{ padding: 20 }} className="cq-stack" aria-busy="true" aria-label="Loading">{[72, 58, 80, 64, 70, 52].map((width, index) => <Skeleton key={index} width={`${width}%`} />)}</div>
    : state === 'error' ? <ErrorState onRetry={onRetry} /> : state === 'denied' ? <ErrorState kind="denied" />
    : !shown.length ? active ? <EmptyState icon="search" title="Nothing matches these filters" action={<Button variant="secondary" onClick={clear}>Clear filters</Button>}>Try a different word, or remove a filter.</EmptyState> : empty
    : <><div className="cq-tablescroll"><table className="cq-table" aria-label={label}><thead><tr>{columns.map((column) => { const on = sort?.key === column.key; return <th key={column.key} className={cx(column.numeric && 'cq-num', column.hideMedium && 'cq-hide-md')} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : undefined}>{column.sort ? <button type="button" onClick={() => setSort(on ? (sort.down ? null : { key: column.key, down: true }) : { key: column.key })}>{column.header}<Icon name={on ? (sort.down ? 'arrow-down' : 'arrow-up') : 'chevron-down'} small /></button> : column.header}</th>; })}{rowMenu && <th><span className="cq-sr">Actions</span></th>}</tr></thead>
      <tbody>{visible.map((row) => <tr key={getRowId(row)} data-click={onRowClick ? '' : undefined} data-selected={getRowId(row) === selectedId || undefined} onClick={() => onRowClick?.(row)}>{columns.map((column) => <td key={column.key} className={cx(column.numeric && 'cq-num', column.hideMedium && 'cq-hide-md')}>{column.render ? column.render(row) : row[column.key]}</td>)}{rowMenu && <td style={{ width: 48, padding: '6px 8px' }}><DropdownMenu label={`Actions for ${getRowId(row)}`} items={rowMenu(row)} /></td>}</tr>)}</tbody></table></div>
      <ul className="cq-cards" aria-label={label}>{visible.map((row) => <li key={getRowId(row)}><div className="cq-grow">{mobile(row)}</div>{rowMenu && <DropdownMenu label={`Actions for ${getRowId(row)}`} items={rowMenu(row)} />}</li>)}</ul></>;
  return <div className="cq-tablewrap">
    {search && <div className="cq-toolbar"><Input className="cq-search" size="sm" icon="search" aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />{(filters || []).map((filter) => <Select key={filter.key} size="sm" aria-label={filter.label} value={chosen[filter.key] || ''} onChange={(event) => setChosen({ ...chosen, [filter.key]: event.target.value })} options={[{ value: '', label: filter.label }, ...filter.options]} />)}{active && <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>}</div>}
    {body}
    {state === 'ready' && shown.length > 0 && <div className="cq-tablefoot"><span aria-live="polite">{page * pageSize + 1} to {Math.min(shown.length, (page + 1) * pageSize)} of {shown.length}</span><div className="cq-row" data-nowrap><IconButton icon="chevron-left" label="Previous page" size="sm" disabled={!page} style={{ opacity: page ? 1 : .35 }} onClick={() => setPage(page - 1)} /><IconButton icon="chevron-right" label="Next page" size="sm" disabled={page >= pages - 1} style={{ opacity: page < pages - 1 ? 1 : .35 }} onClick={() => setPage(page + 1)} /></div></div>}
  </div>;
}

/* ---------- States ---------- */
function Skeleton({ width = '100%', height = 14 }) { return <span className="cq-skel" style={{ width, height }} />; }
function EmptyState({ title, children, action, icon, art }) { return <div className="cq-state">{art ? <span className="cq-art"><Skyline /></span> : <span className="cq-badgeicon cq-tone-neutral"><Icon name={icon || 'inbox'} /></span>}<h3 className="cq-section">{title}</h3><p className="cq-muted">{children}</p>{action && <div className="cq-row">{action}</div>}</div>; }
function ErrorState({ kind = 'error', onRetry }) {
  const denied = kind === 'denied';
  return <div className="cq-state" role="alert"><span className={`cq-badgeicon cq-tone-${denied ? 'neutral' : 'danger'}`}><Icon name={denied ? 'lock' : 'alert-circle'} /></span><h3 className="cq-section">{denied ? 'You do not have access to this' : 'This did not load'}</h3><p className="cq-muted">{denied ? 'Your role covers a different ward or department. Ask your city admin if you need it.' : 'The connection dropped before the list arrived. Nothing was lost.'}</p>{!denied && <div className="cq-row"><Button variant="secondary" icon="rotate-cw" onClick={onRetry}>Try again</Button></div>}</div>;
}
function OfflineBanner({ pending = 0 }) { return <div className="cq-offline" role="status"><Icon name="wifi-off" small />You are offline.{pending ? ` ${pending} update${pending > 1 ? 's' : ''} will send when you reconnect.` : ' Showing the last saved list.'}</div>; }

/* ---------- Navigation ---------- */
const Wordmark = () => <span className="cq-wordmark">Civique</span>;
function NavItem({ item, current, onSelect, collapsed }) { return <button type="button" className="cq-nav" aria-current={current ? 'page' : undefined} aria-label={collapsed ? item.label : undefined} title={collapsed ? item.label : undefined} onClick={() => onSelect(item.id)}>{item.icon && <Icon name={item.icon} />}<span className="cq-navlabel">{item.label}</span>{item.count ? <span className="cq-count">{item.count}</span> : null}</button>; }
function Sidebar({ groups, current, onSelect, collapsed, onToggle, plain }) {
  return <nav className="cq-sidebar" aria-label="Main" data-collapsed={collapsed || undefined} data-plain={plain || undefined}>{!plain && <div className="cq-brand">{collapsed ? <span className="cq-wordmark">C</span> : <Wordmark />}</div>}
    {groups.map((group) => <div key={group.label} role="group" aria-label={group.label}><div className="cq-group">{group.label}</div>{group.items.map((item) => <NavItem key={item.id} {...{ item, collapsed, onSelect }} current={item.id === current} />)}</div>)}
    {onToggle && <div style={{ marginTop: 'auto', paddingTop: 12 }}><NavItem item={{ id: 'toggle', icon: collapsed ? 'chevrons-right' : 'chevrons-left', label: collapsed ? 'Expand menu' : 'Collapse menu' }} collapsed={collapsed} onSelect={onToggle} /></div>}</nav>;
}
function TopBar({ onMenu, onSearch, language, onLanguage, notifications, person, start, onProfile, onNotices }) {
  return <header className="cq-topbar">{onMenu && <IconButton className="cq-only-mobile" icon="menu" label="Open menu" onClick={onMenu} />}{start}
    {onSearch && <button type="button" className="cq-topsearch" aria-label="Search" onClick={onSearch}><Icon name="search" /><span>Search</span><kbd>Ctrl K</kbd></button>}<span className="cq-grow" />
    <Button size="sm" variant="ghost" onClick={onLanguage} lang={language === 'en' ? 'hi' : 'en'} aria-label={language === 'en' ? 'हिन्दी में बदलें' : 'Switch to English'}>{language === 'en' ? 'हिन्दी' : 'English'}</Button>
    <Popover label="Notifications" trigger={(props) => <IconButton icon="bell" label="Notifications, 2 unread" dot {...props} />}>{(close) => <><div className="cq-row" data-between style={{ padding: '14px 16px 6px' }}><strong>Notifications</strong><Button size="sm" variant="ghost" onClick={close}>Mark all read</Button></div><ul className="cq-list">{notifications.map((item) => <li key={item.title}><button type="button" className="cq-listrow" style={{ padding: '12px 16px' }} onClick={close}><span className="cq-grow"><span className="cq-strong" style={{ display: 'block' }}>{item.title}</span><span className="cq-small cq-muted">{item.time}</span></span>{item.unread && <i style={{ width: 9, height: 9, borderRadius: 9, background: 'var(--highlight)' }}><span className="cq-sr">Unread</span></i>}</button></li>)}</ul>{onNotices && <div style={{ padding: 8 }}><Button block size="sm" variant="ghost" onClick={() => { close(); onNotices(); }}>See all notifications</Button></div>}</>}</Popover>
    <DropdownMenu label="Account" trigger={(props) => <button type="button" aria-label={`Account: ${person.name}`} style={{ borderRadius: 40, padding: 5 }} {...props}><span className="cq-avatar">{person.initials}</span></button>} items={[{ icon: 'user', label: 'Profile and privacy', onSelect: onProfile }, { icon: 'bell', label: 'Notification settings' }, '-', { icon: 'log-out', label: 'Sign out' }]} />
  </header>;
}
function Breadcrumb({ items }) { return <nav aria-label="Breadcrumb"><ol className="cq-crumbs">{items.map((item, index) => <li key={item.label} className="cq-row" style={{ gap: 6 }}>{index > 0 && <Icon name="chevron-right" small />}{item.onSelect ? <button type="button" onClick={item.onSelect}>{item.label}</button> : <span aria-current="page" className="cq-strong" style={{ color: 'var(--foreground)' }}>{item.label}</span>}</li>)}</ol></nav>; }
function Tabs({ label, items, value, onChange }) {
  const onKeyDown = (event) => { const at = items.findIndex((item) => item.id === value), next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key]; if (next === undefined) return; event.preventDefault(); const index = (next + items.length) % items.length; onChange(items[index].id); event.currentTarget.children[index].focus(); };
  return <div className="cq-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>{items.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === value} tabIndex={item.id === value ? 0 : -1} onClick={() => onChange(item.id)}>{item.label}{item.count !== undefined && <span className="cq-small">{item.count}</span>}</button>)}</div>;
}
function Stepper({ steps, current }) { return <><ol className="cq-steps" aria-label="Progress">{steps.map((step, index) => <li key={step} data-state={index < current ? 'done' : undefined} aria-current={index === current ? 'step' : undefined}>{step}</li>)}</ol><span className="cq-sr" role="status">Step {current + 1} of {steps.length}: {steps[current]}</span></>; }
function BottomBar({ items, current, onSelect }) { return <nav className="cq-bottombar" aria-label="Main">{items.map((item) => <button key={item.id} type="button" aria-current={item.id === current ? 'page' : undefined} onClick={() => onSelect(item.id)}><span><Icon name={item.icon} /></span>{item.label}</button>)}</nav>; }

/* ---------- Illustration ---------- */
function RoadArt({ fixed }) {
  return <svg viewBox="0 0 320 200" role="img" aria-label={fixed ? 'Drawing: the same road, repaired' : 'Drawing: a road with a pothole'} fill="none" stroke="#143527" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"><path fill="#eaf4ee" stroke="none" d="M0 0h320v200H0z" /><path fill="#ffffff" d="M14 92V44l38-20v68M52 92V34h44v58M232 92V28l46-14v78M278 92V46h36v46" /><path d="M66 50v30M82 50v30M246 42v38M262 38v42" strokeWidth="2" strokeDasharray="5 5" /><path fill="#fae4dd" d="M104 92V64l34-14 34 14v28" /><path d="M-4 92h328" /><path fill="#f7f6ec" d="M120 92 24 204h272L200 92z" /><path stroke="#ea580c" strokeDasharray="14 12" d="M160 100v96" />{fixed ? <path fill="#d8ece4" d="m112 146 62-6 22 22-24 16-66-6z" /> : <><path fill="#35483e" d="m108 152 18-14 28 4 22-6 24 14-8 18-32 10-36-4z" /><path stroke="#dce2d6" strokeWidth="2" d="m122 156 20-6 20 6 18-6" /><path strokeWidth="2" d="m108 152-18-4M200 150l20-8M160 178l2 14" /></>}</svg>;
}
