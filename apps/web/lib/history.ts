import { useTranslations } from 'next-intl';
import { INCIDENT_STATUSES } from '@/components/ui';
import { useCategoryLabel } from './incidents';
import { shortDate } from './locale';

export const KINDS = ['incident', 'people', 'settings', 'automatic'] as const;
export type Change = { group: 'type' | 'route' | 'hours' | 'rule' | 'staff' | 'citizens' | 'right'; key: string; part: 'active' | 'aiSuggests' | 'app' | 'email' | null; from: string | number | boolean | null; to: string | number | boolean | null };
export type Entry = {
  id: string; number: string; kind: (typeof KINDS)[number]; event: string; at: string; seal: string; sealBefore: string | null;
  who: { type: 'staff' | 'citizen' | 'system' | 'former'; name: string | null; role: 'FIELD_WORKER' | null };
  about: { type: 'incident' | 'person' | 'settings'; id: string | null; name: string | null };
  facts: { status?: string; category?: string; previousCategory?: string; level?: string; previousLevel?: string; department?: string; worker?: string; ward?: string; role?: string; toldRole?: string; dueAt?: string; until?: string; name?: string; file?: string; fromName?: string; toName?: string; type?: string; confidence?: number; jobs?: number; problems?: number; devices?: number; count?: number; moved?: number; added?: number; removed?: number };
  changes: Change[]; reason: string | null;
};
const RULES = ['warningHours', 'zoneLateHours', 'cityLateHours', 'stopOnDaysOff', 'holidays'] as const;
const arrow = (from: string | undefined, to: string) => (from && from !== to ? `${from} → ${to}` : to);

/** Every sentence of the history in the reader's language. An event that is new to this page keeps its own name. */
export function useHistoryText(locale: string) {
  const t = useTranslations('history');
  const roles = useTranslations('role');
  const status = useTranslations('status');
  const priority = useTranslations('priority');
  const alerts = useTranslations('settings.alertsPart');
  const label = useCategoryLabel();
  const rights = useTranslations('rights');
  const level = (value: string) => (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(value) ? priority(value as 'LOW') : value);
  const plain = (value: Change['from']) => (value === null || value === '' ? t('nothing') : typeof value === 'boolean' ? t(value ? 'on' : 'off') : String(value));
  const title = (entry: Entry) => { const key = `event.${entry.event}` as 'event.INCIDENT_CREATED'; return t.has(key) ? t(key) : entry.event.replaceAll('_', ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase()); };
  const change = ({ group, key, part, from, to }: Change) => {
    const name = group === 'type' || group === 'route' ? label(key) : group === 'staff' || group === 'citizens' ? alerts(`row.${key as 'job'}`) : group === 'right' ? rights(`right.${key.replace('.', '_') as 'audit_read'}`) : group === 'rule' && RULES.some((rule) => rule === key) ? t(`rule.${key as 'warningHours'}`) : key;
    return { name: part ? `${name}, ${t(`part.${part}`)}` : name, value: `${plain(from)} → ${plain(to)}` };
  };
  const detail = ({ event, facts, changes }: Entry) => {
    if (changes.length) { const [first] = changes.map(change); return changes.length === 1 ? `${first.name}: ${first.value}` : t('changes', { count: changes.length }); }
    const known = event === 'INCIDENT_STATUS_CHANGED' && INCIDENT_STATUSES.find((item) => item === facts.status);
    return [
      facts.level && arrow(facts.previousLevel && level(facts.previousLevel), level(facts.level)), facts.category && arrow(facts.previousCategory && label(facts.previousCategory), label(facts.category)), facts.confidence !== undefined && t('sure', { share: Math.round(facts.confidence * 100) }),
      known && status(known), facts.type && label(facts.type), facts.worker, facts.department, facts.ward, facts.role && roles(facts.role as 'FIELD_WORKER'), facts.toldRole && t('told', { role: roles(facts.toldRole as 'FIELD_WORKER') }),
      facts.until ? t('until', { date: shortDate(facts.until, locale) }) : facts.dueAt && t('due', { date: shortDate(facts.dueAt, locale) }), facts.file, facts.fromName && facts.toName ? arrow(facts.fromName, facts.toName) : facts.name,
      facts.jobs ? t('jobs', { count: facts.jobs }) : '', facts.problems ? t('problems', { count: facts.problems }) : '', facts.count !== undefined && t('messages', { count: facts.count }),
    ].filter(Boolean).join(', ');
  };
  const who = ({ who: person }: Entry) => ({ name: person.type === 'staff' ? person.name ?? '' : t(`who.${person.type}`), role: person.role ? roles(person.role) : '' });
  const about = ({ about: thing }: Entry) => (thing.type === 'settings' ? t('settings') : thing.name ?? t('who.former'));
  return { title, detail, change, who, about };
}
