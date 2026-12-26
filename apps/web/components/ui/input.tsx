'use client';

import { cloneElement, forwardRef, useId } from 'react';
import type { InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import type { IconType } from 'react-icons';
import { FiAlertCircle, FiChevronDown } from 'react-icons/fi';
import { Icon, cx } from './icon';

type FieldParts = { id?: string; label?: string; hint?: string; error?: string; optional?: boolean };

function Field({ id, label, hint, error, optional, children }: FieldParts & { children: ReactNode }) {
  const t = useTranslations('common');
  return (
    <div className="cq-ui cq-field text-left">
      {label && <label className="cq-label" htmlFor={id}>{label}{optional && <span className="cq-muted font-medium"> {t('optional')}</span>}</label>}
      {children}
      {hint && !error && <p className="cq-hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="cq-error" id={`${id}-error`}><Icon as={FiAlertCircle} small />{error}</p>}
    </div>
  );
}

/** Label, hint and error for any control. The error says how to fix it and replaces the hint. */
export function FormField({ label, hint, error, optional, children }: Omit<FieldParts, 'id'> & { label: string; children: ReactElement<{ id?: string; invalid?: boolean; 'aria-describedby'?: string }> }) {
  const id = useId();
  return <Field {...{ id, label, hint, error, optional }}>{cloneElement(children, { id, invalid: Boolean(error), 'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined })}</Field>;
}

type Shared = { invalid?: boolean; /** Older pages pass these here instead of using FormField. */ label?: string; error?: string };
const wrap = (id: string | undefined, label: string | undefined, error: string | undefined, control: ReactNode) => label || error ? <Field {...{ id, label, error }}>{control}</Field> : control;

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, Shared { icon?: IconType; endAdornment?: ReactNode; size?: 'sm' }
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ icon, endAdornment, size, invalid, label, error, className, id, type = 'text', ...props }, ref) {
  const own = useId(), field = id ?? own, bad = invalid || Boolean(error) || undefined;
  return wrap(field, label, error, <div className={cx('cq-ui cq-control', className)} data-size={size} data-invalid={bad} data-disabled={props.disabled || undefined}>{icon && <Icon as={icon} />}<input ref={ref} id={field} type={type} aria-invalid={bad} aria-describedby={error ? `${field}-error` : undefined} {...props} />{endAdornment}</div>);
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Shared {}
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ invalid, label, error, className, id, rows = 4, ...props }, ref) {
  const own = useId(), field = id ?? own, bad = invalid || Boolean(error) || undefined;
  return wrap(field, label, error, <div className={cx('cq-ui cq-control', className)} data-area data-invalid={bad}><textarea ref={ref} id={field} rows={rows} aria-invalid={bad} aria-describedby={error ? `${field}-error` : undefined} {...props} /></div>);
});

export type Option = { value: string; label: string; hint?: string };
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> { options: Option[]; size?: 'sm'; invalid?: boolean }
/** Up to about ten fixed choices. Uses the phone's own picker. */
export function Select({ options, size, invalid, className, ...props }: SelectProps) {
  return <div className={cx('cq-ui cq-control', className)} data-size={size} data-invalid={invalid || undefined}><select aria-invalid={invalid || undefined} {...props}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><Icon as={FiChevronDown} small /></div>;
}

type CheckProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> & { label: ReactNode; hint?: string };
function Check({ type, role, label, hint, className, ...props }: CheckProps & { type: 'checkbox' | 'radio'; role?: 'switch' }) {
  return <label className={cx('cq-ui cq-check', className)} data-end={role ? '' : undefined}><input type={type} role={role} {...props} /><span><span className="block font-semibold">{label}</span>{hint && <span className="cq-hint block">{hint}</span>}</span></label>;
}
export const Checkbox = (props: CheckProps) => <Check type="checkbox" {...props} />;
/** A setting that is on or off. Not for consent. */
export const Switch = (props: CheckProps) => <Check type="checkbox" role="switch" {...props} />;
export function RadioGroup({ label, options, value, onChange, cards }: { label: string; options: Option[]; value: string; onChange: (value: string) => void; cards?: boolean }) {
  const name = useId();
  return <fieldset className="cq-ui min-w-0"><legend className="cq-label mb-2">{label}</legend><div className={cards ? 'cq-options' : undefined}>{options.map((option) => <Check key={option.value} type="radio" name={name} label={option.label} hint={option.hint} className={cards ? 'cq-option' : undefined} checked={option.value === value} onChange={() => onChange(option.value)} />)}</div></fieldset>;
}
