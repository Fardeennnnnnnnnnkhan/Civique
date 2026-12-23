import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react';
import Link from 'next/link';
import type { IconType } from 'react-icons';
import { Icon, cx } from './icon';

/** `default`, `outline` and `accent` are older names, kept for pages that have not been rebuilt yet. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'default' | 'outline' | 'accent';
export type ButtonSize = 'sm' | 'default' | 'lg' | 'icon';

type Look = { variant?: ButtonVariant; size?: ButtonSize; icon?: IconType; iconEnd?: IconType; block?: boolean };
const older: Partial<Record<ButtonVariant, string>> = { default: 'primary', outline: 'secondary', accent: 'secondary' };
const look = ({ variant = 'primary', size = 'default', block }: Look, className?: string) => ({
  className: cx('cq-ui cq-btn', className),
  'data-variant': older[variant] ?? variant,
  'data-size': size,
  'data-block': block || undefined,
});

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, Look {
  isLoading?: boolean;
  children: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, icon, iconEnd, block, isLoading = false, className, disabled, children, ...props }, ref,
) {
  return (
    <button ref={ref} disabled={disabled || isLoading} aria-busy={isLoading || undefined} {...look({ variant, size, block }, className)} {...props}>
      {isLoading ? <span className="cq-spin" aria-hidden="true" /> : icon && <Icon as={icon} />}
      {children}
      {iconEnd && <Icon as={iconEnd} />}
    </button>
  );
});

/** A link that looks like a button. Use it for navigation. */
export function ButtonLink({ variant, size, icon, iconEnd, block, className, children, ...props }: ComponentProps<typeof Link> & Look) {
  return <Link {...look({ variant, size, block }, className)} {...props}>{icon && <Icon as={icon} />}{children}{iconEnd && <Icon as={iconEnd} />}</Link>;
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconType;
  /** Read by screen readers and shown on hover. */
  label: string;
  size?: 'sm' | 'default';
  bordered?: boolean;
  dot?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size, bordered, dot, className, ...props }, ref,
) {
  return <button ref={ref} type="button" className={cx('cq-ui cq-iconbtn', className)} data-size={size} data-bordered={bordered || undefined} aria-label={label} title={label} {...props}><Icon as={icon} />{dot && <i className="cq-dot" />}</button>;
});
