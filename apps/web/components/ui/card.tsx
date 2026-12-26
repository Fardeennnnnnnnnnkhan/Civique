'use client';

import { forwardRef, useState } from 'react';
import type { HTMLAttributes, ReactNode } from 'react';
import Link from 'next/link';
import type { IconType } from 'react-icons';
import { FiCheck } from 'react-icons/fi';
import { Button } from './button';
import { Icon, cx } from './icon';

type CardProps = Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  /** With a title the card draws its own header and padding. Without one it is a plain bordered box. */
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** For lists and tables that touch the card's edges. */
  flush?: boolean;
};
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card({ title, description, action, flush, className, children, ...props }, ref) {
  if (!title) return <div ref={ref} className={cx('cq-ui cq-card', className)} {...props}>{children}</div>;
  return (
    <section ref={ref} className={cx('cq-ui cq-card', className)} {...props}>
      <div className="cq-card-head"><div><h2 className="cq-section">{title}</h2>{description && <p className="cq-small cq-muted">{description}</p>}</div>{action}</div>
      <div className={flush ? 'pt-3' : 'cq-card-body'}>{children}</div>
    </section>
  );
});

export function StatCard({ label, value, note, tone, href, icon }: { icon?: IconType; label: string; value: ReactNode; note?: ReactNode; tone?: 'danger' | 'warning' | 'success'; href?: string }) {
  const body = <>{icon && <span className="cq-staticon"><Icon as={icon} /></span>}<span className="cq-label">{label}</span><b>{value}</b><span className="cq-small" style={{ color: tone ? `var(--cf-${tone})` : 'var(--muted-foreground)', fontWeight: tone ? 700 : 500 }}>{note}</span></>;
  return href ? <Link href={href} data-tone={tone} className="cq-ui cq-card cq-stat">{body}</Link> : <div data-tone={tone} className="cq-ui cq-card cq-stat">{body}</div>;
}

export type TimelineItem = { title: string; detail?: string; time?: string; icon?: IconType; state?: 'current' | 'next' };
export function Timeline({ items }: { items: TimelineItem[] }) {
  return <ol className="cq-ui cq-timeline">{items.map((item, index) => <li key={index} data-state={item.state} aria-current={item.state === 'current' ? 'step' : undefined}><span className="cq-node"><Icon as={item.icon ?? FiCheck} small /></span><div className="pt-0.5"><p className="cq-strong">{item.title}</p>{item.detail && <p className="cq-small">{item.detail}</p>}{item.time && <p className="cq-small cq-muted">{item.time}</p>}</div></li>)}</ol>;
}

/** One question per chart, one colour, with the same numbers as a table. */
export function ChartCard({ title, description, unit, data, labels, empty }: { title: string; description?: string; unit: string; data: Array<{ label: string; value: number }>; labels: { chart: string; table: string; item: string }; empty?: ReactNode }) {
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.map((row) => row.value));
  return (
    <Card title={title} description={description} action={data.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setTable(!table)}>{table ? labels.chart : labels.table}</Button>}>
      {!data.length ? empty : table
        ? <table className="cq-table"><thead><tr><th>{labels.item}</th><th className="cq-num">{unit}</th></tr></thead><tbody>{data.map((row) => <tr key={row.label}><td>{row.label}</td><td className="cq-num">{row.value}</td></tr>)}</tbody></table>
        : <div className="cq-bars" role="img" aria-label={`${title}. ${data.map((row) => `${row.label} ${row.value}`).join(', ')}.`}>{data.map((row) => <div key={row.label} className="cq-bar" title={`${row.label}: ${row.value}`}><span className="cq-small">{row.label}</span><span className="cq-track"><i className="cq-fill" style={{ width: `${(row.value / max) * 84}%` }} /><span className="cq-small cq-strong">{row.value}</span></span></div>)}</div>}
    </Card>
  );
}

/* Older parts, used by pages that have not been rebuilt yet. */
const part = (name: string, base: string) => {
  const Part = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => <div ref={ref} className={cx(base, className)} {...props} />);
  Part.displayName = name;
  return Part;
};
export const CardHeader = part('CardHeader', 'p-6 pb-4 space-y-1.5');
export const CardTitle = part('CardTitle', 'cq-section');
export const CardDescription = part('CardDescription', 'cq-small cq-muted');
export const CardContent = part('CardContent', 'p-6 pt-2');
export const CardFooter = part('CardFooter', 'p-6 pt-0 flex items-center');
