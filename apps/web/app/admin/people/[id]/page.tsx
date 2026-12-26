'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { FiAlertTriangle, FiCheck, FiClock, FiInbox, FiKey, FiLogOut, FiMoreHorizontal, FiRepeat, FiSend, FiShield, FiSlash, FiTool, FiUnlock, FiUsers } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import { Alert, Button, ButtonLink, Card, ConfirmDialog, DropdownMenu, EmptyState, ErrorState, IconButton, PageHeader, SkeletonList, StatCard, StatusBadge, Tabs, Timeline, showToast } from '@/components/ui';
import { AccessBadge, OffSheet, PasswordDialog, RoleSheet } from '@/components/civique/people-forms';
import type { Issued } from '@/components/civique/people-forms';
import { ReasonDialog } from '@/components/civique/reason-dialog';
import { apiFetch } from '@/lib/api/client';
import { incidentTitle, useCategoryLabel, useLoaded } from '@/lib/incidents';
import { shortDate, shortDateTime } from '@/lib/locale';
import { nameOf, placeOf } from '@/lib/people';
import type { PersonPage as Page, Work } from '@/lib/people';
import { useAdminUser } from '../../admin-user';

const EVENTS = ['ACCOUNT_CREATED', 'PASSWORD_ISSUED', 'INVITED', 'INVITED_AGAIN', 'ACCESS_OFF', 'ACCESS_ON', 'ROLE_CHANGED', 'SIGNED_OUT', 'TWO_STEP_RESET', 'INVITATION_ACCEPTED', 'MFA_ENROLLMENT_COMPLETED', 'PASSWORD_RESET', 'RECOVERY_CODE_USED', 'RECOVERY_CODES_REPLACED', 'GOOGLE_LINKED', 'LOGIN_FAILURE'] as const;
type Event = (typeof EVENTS)[number];
const ICON: Record<Event, IconType> = { ACCOUNT_CREATED: FiSend, PASSWORD_ISSUED: FiKey, INVITED: FiSend, INVITED_AGAIN: FiSend, ACCESS_OFF: FiSlash, ACCESS_ON: FiUnlock, ROLE_CHANGED: FiRepeat, SIGNED_OUT: FiLogOut, TWO_STEP_RESET: FiKey, INVITATION_ACCEPTED: FiCheck, MFA_ENROLLMENT_COMPLETED: FiShield, PASSWORD_RESET: FiKey, RECOVERY_CODE_USED: FiKey, RECOVERY_CODES_REPLACED: FiKey, GOOGLE_LINKED: FiCheck, LOGIN_FAILURE: FiAlertTriangle };
const PROOF = ['PENDING', 'VERIFIED_BY_OFFICIAL', 'REJECTED_BY_OFFICIAL'] as const;
const ASSIGNMENTS = ['WORKER_ASSIGNED', 'PLAN_CHANGED'] as const;
type Open = 'role' | 'off' | 'on' | 'reset' | 'out' | 'password' | '';

export default function PersonPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('people');
  const roles = useTranslations('role');
  const incidents = useTranslations('incidents');
  const label = useCategoryLabel();
  const locale = useLocale();
  const me = useAdminUser();
  const { data, state, missing, stale, reload, refresh } = useLoaded<Page>(`/users/${id}`);
  const [open, setOpen] = useState<Open>('');
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState('');
  const [issued, setIssued] = useState<Issued | null>(null);
  const crumbs = (name: string) => [{ label: t('title'), href: '/admin/people' }, { label: name }];
  if (!data) return <div className="cq-content"><PageHeader crumbs={crumbs(t('person'))} title={t('person')} /><Card>{state === 'loading' ? <SkeletonList rows={6} /> : missing ? <EmptyState icon={FiUsers} title={t('missingTitle')} action={<ButtonLink href="/admin/people" variant="secondary">{t('title')}</ButtonLink>}>{t('missingText')}</EmptyState> : <ErrorState kind={state === 'denied' ? 'denied' : 'error'} onRetry={reload} />}</Card></div>;

  const { person, counts, department, mayManage } = data;
  const name = nameOf(person), worker = person.role === 'FIELD_WORKER', officer = person.role === 'WARD_OFFICER';
  const done = (message: string) => { setOpen(''); showToast(message); void refresh(); };
  const send = async (path: string, body: object, message: (answer: { devices?: number }) => string) => { const answer = await apiFetch<{ devices?: number }>(`/users/${id}${path}`, { method: path === '/status' ? 'PATCH' : 'POST', body: JSON.stringify(body) }); done(message(answer)); };
  const direct = async (path: string, message: (answer: { devices?: number }) => string) => { setBusy(true); try { await send(path, {}, message); } catch (error) { setOpen(''); showToast((error as Error).message, 'danger'); } finally { setBusy(false); } };
  const newPassword = async () => {
    setBusy(true);
    try { setIssued(await apiFetch<Issued>(`/users/${id}/temporary-password`, { method: 'POST', body: '{}' })); setOpen(''); void refresh(); } catch (error) { setOpen(''); showToast((error as Error).message, 'danger'); } finally { setBusy(false); }
  };
  // Someone who has not signed in yet needs a password before anything else.
  const waiting = person.access === 'invited' || person.access === 'expired';
  const main = !mayManage ? null : waiting ? <Button type="button" variant={person.access === 'expired' ? 'primary' : 'secondary'} icon={FiKey} onClick={() => setOpen('password')}>{t('newPassword')}</Button>
    : person.access === 'off' ? <Button type="button" icon={FiUnlock} onClick={() => setOpen('on')}>{t('turnOn')}</Button> : null;
  const opened = person.access === 'active' || person.access === 'off';
  const facts: Array<[string, string, boolean?]> = [
    [t('email'), person.email ?? '', true], [t('role'), roles(person.role)], [t('department'), person.department ?? t('allDepartments')], [t('worksIn'), placeOf(person) ?? t('everywhere')],
    ...(person.phoneNumber ? [[t('phone'), person.phoneNumber] as [string, string]] : []), [t('twoStep'), person.twoStep ? t('on') : t('atFirstSignIn')], [t('lastSeen'), person.lastSeenAt ? shortDateTime(person.lastSeenAt, locale) : t('never')],
    ...(mayManage && opened ? [[t('devices'), String(person.sessions)] as [string, string]] : []), ...(person.invitationEndsAt ? [[t('passwordWorksUntil'), shortDateTime(person.invitationEndsAt, locale)] as [string, string]] : []),
    [t('since'), shortDate(person.createdAt, locale)], ...(person.role !== 'SUPER_ADMIN' ? [[t('canDo'), t(`does.${person.role}`), true] as [string, string, boolean]] : []),
  ];
  const history = data.history.map((event) => {
    const known = EVENTS.find((item) => item === event.action), { details } = event;
    const who = event.kind === 'security' ? [details.device, details.ip].filter(Boolean).join(', ') : [event.actorRole && roles(event.actorRole), event.actorId === me.id && t('you')].filter(Boolean).join(', ');
    const moved = [details.jobs ? t('movedJobs', { count: details.jobs }) : '', details.problems ? t('movedProblems', { count: details.problems }) : ''].filter(Boolean).join(' ');
    return { title: known === 'ROLE_CHANGED' && details.after?.role ? t('event.ROLE_CHANGED_TO', { role: roles(details.after.role) }) : known ? t(`event.${known}`) : event.action, icon: known ? ICON[known] : FiClock, time: shortDateTime(event.createdAt, locale), detail: [event.reason ? `${who}: “${event.reason}”` : who, moved].filter(Boolean).join('. ') };
  });
  if (person.access === 'expired') history.unshift({ title: t('event.EXPIRED'), icon: FiClock, time: '', detail: t('passwordNotUsed') });

  const row = (work: Work, key: string, detail: string, badge = <StatusBadge status={work.status} />) => <li key={key}><Link href={`/admin/incidents/${work.id}`} className="cq-listrow"><span className="cq-grow"><span className="cq-cardtitle block">{incidentTitle(work, label)}</span><span className="cq-small cq-muted block">{[work.ward, work.publicTrackingId].filter(Boolean).join(', ')}</span>{detail && <span className="cq-small block">{detail}</span>}</span>{badge}</Link></li>;
  const at = (iso: string | null, key: 'given' | 'started' | 'finished' | 'due') => (iso ? t(`when.${key}`, { date: key === 'due' ? shortDate(iso, locale) : shortDateTime(iso, locale) }) : '');
  const lists = [
    ...(worker || data.jobs.length ? [{ id: 'jobs', label: t('list.jobs'), rows: data.jobs.map((job) => row(job.incident, job.id, [at(job.assignedAt, 'given'), at(job.startedAt, 'started'), at(job.completedAt, 'finished'), job.completedAt ? '' : at(job.dueAt, 'due')].filter(Boolean).join(' · '))) }] : []),
    ...(officer || data.owned.length ? [{ id: 'owned', label: t('list.owned'), rows: data.owned.map((work) => row(work, work.id, work.deadlinePausedAt ? t('paused') : at(work.slaDeadline, 'due'))) }] : []),
    ...(worker || data.repairs.length ? [{ id: 'repairs', label: t('list.repairs'), rows: data.repairs.map((repair) => { const proof = PROOF.find((item) => item === repair.verificationStatus); return row(repair.incident, repair.id, [shortDateTime(repair.submittedAt, locale), proof && t(`proof.${proof}`), repair.notes && `“${repair.notes}”`].filter(Boolean).join(' · ')); }) }] : []),
    ...(worker || data.assignments.length ? [{ id: 'assignments', label: t('list.assignments'), rows: data.assignments.map((item) => { const known = ASSIGNMENTS.find((action) => action === item.action); return row(item.incident, item.id, [shortDateTime(item.createdAt, locale), known ? t(`assignment.${known}`) : item.action.replaceAll('_', ' ').toLowerCase(), item.reason && `“${item.reason}”`].filter(Boolean).join(' · ')); }) }] : []),
  ];
  const shown = lists.find((item) => item.id === list) ?? lists[0];
  return (
    <div className="cq-content">
      <PageHeader crumbs={crumbs(name)} title={name} actions={<>{main}{mayManage && person.access === 'active' && <>
        <Button type="button" variant="secondary" onClick={() => setOpen('role')}>{t('changeRole')}</Button>
        <DropdownMenu label={t('more')} trigger={<IconButton type="button" bordered icon={FiMoreHorizontal} label={t('more')} />} items={[{ icon: FiKey, label: t('newPassword'), onSelect: () => setOpen('password') }, { icon: FiLogOut, label: t('signOutAll'), onSelect: () => setOpen('out') }, { icon: FiKey, label: t('resetTwoStep'), disabled: !person.twoStep, onSelect: () => setOpen('reset') }, '-', { icon: FiSlash, label: t('turnOff'), destructive: true, onSelect: () => setOpen('off') }]} />
      </>}</>} />
      <div className="cq-row"><AccessBadge access={person.access} /><span className="cq-muted">{roles(person.role)}</span></div>
      {stale && <Alert tone="warning">{incidents('stale')}</Alert>}
      {(worker || officer) && <div className="cq-stats" data-three={officer || undefined}>{worker ? <><StatCard label={t('openJobs')} value={counts.openJobs} /><StatCard label={t('sentRepairs')} value={counts.repairs} /></> : <StatCard label={t('ownedNow')} value={counts.owned} />}<StatCard label={t('lateNow')} value={counts.late} tone={counts.late ? 'danger' : undefined} /><StatCard label={t('fixedBy')} value={counts.fixed} /></div>}
      <div className="cq-two">
        <div className="cq-stack" data-gap="6">
          <Card title={t('details')}><dl className="cq-dl">{facts.map(([term, value, wide]) => <div key={term} style={wide ? { gridColumn: '1 / -1' } : undefined}><dt>{term}</dt><dd>{value}</dd></div>)}</dl></Card>
          {department && <Card title={department.name}><dl className="cq-dl"><div><dt>{t('timeToFix')}</dt><dd>{t('hours', { count: department.defaultSlaHours })}</dd></div><div><dt>{t('getsTypes')}</dt><dd>{department.types.map((type) => label(type)).join(', ') || t('noTypes')}</dd></div></dl></Card>}
        </div>
        <Card title={t('historyTitle')}>{history.length ? <Timeline items={history} /> : <p className="cq-muted">{t('noHistory')}</p>}</Card>
      </div>
      {shown && <div className="cq-stack">{lists.length > 1 && <Tabs label={t('work')} value={shown.id} onChange={setList} items={lists.map(({ id: key, label: text }) => ({ id: key, label: text }))} />}
        <Card title={lists.length === 1 ? shown.label : undefined} flush>{shown.rows.length ? <ul className="cq-list">{shown.rows}</ul> : <EmptyState icon={shown.id === 'repairs' ? FiTool : FiInbox} title={t(`none.${shown.id as 'jobs'}`)} />}</Card>
        {shown.rows.length === 25 && <p className="cq-small cq-muted">{t('latestOnly')}</p>}</div>}

      {open === 'role' && <RoleSheet person={person} jobs={counts.openJobs} owned={counts.owned} mine={me.role} onClose={() => setOpen('')} onDone={(role) => done(t('roleDone', { name, role: roles(role) }))} />}
      {open === 'off' && <OffSheet person={person} jobs={counts.openJobs} owned={counts.owned} onClose={() => setOpen('')} onDone={() => done(t('offDone', { name }))} />}
      {open === 'on' && <ReasonDialog title={t('turnOn')} description={t('onText')} label={t('why')} hint={t('kept')} confirm={t('turnOn')} onClose={() => setOpen('')} onConfirm={(reason) => send('/status', { active: true, reason }, () => t('onDone', { name }))} />}
      {open === 'reset' && <ReasonDialog title={t('resetTwoStep')} description={t('resetText')} label={t('why')} hint={t('kept')} placeholder={t('resetExample')} confirm={t('reset')} destructive onClose={() => setOpen('')} onConfirm={(reason) => send('/reset-two-step', { reason }, () => t('resetDone'))} />}
      <ConfirmDialog open={open === 'password'} title={t('newPassword')} description={t('newPasswordText', { name })} confirmLabel={t('makePassword')} isLoading={busy} onClose={() => setOpen('')} onConfirm={() => void newPassword()} />
      {issued && <PasswordDialog name={name} issued={issued} onClose={() => setIssued(null)} />}
      <ConfirmDialog open={open === 'out'} title={t('signOutAll')} description={t('signOutText', { name })} confirmLabel={t('signOut')} isLoading={busy} onClose={() => setOpen('')} onConfirm={() => void direct('/sign-out', ({ devices }) => t('signedOut', { count: devices ?? 0 }))} />
    </div>
  );
}
