import { createContext, useContext, useState } from 'react';
import { showToast } from '@/components/ui';
import { apiFetch } from './api/client';
import type { Feature } from './site';

export type Department = { id: string; name: string; hours: number; heads: string[]; crew: number };
export type WardRow = { id: string; number: string | null; name: string; zoneId: string; zone: string; officers: string[]; invited: string[]; zonal: string[] };
export type Channel = { app: boolean; email: boolean };
export type Rules = { hours: Record<string, number>; warningHours: number; zoneLateHours: number; cityLateHours: number; stopOnDaysOff: boolean; holidays: string[] };
export type Alerts = { staff: Record<'newReport' | 'repair' | 'job' | 'hold' | 'deadline', Channel>; citizens: Record<'received' | 'started' | 'fixed', Channel> };
type Sealed = { mark: string };
export type CitySettings = {
  city: { id: string; name: string }; emailReady: boolean;
  areas: { wards: WardRow[]; map: { file: string; at: string; mayUndo: boolean; undoDays: number } | null; maps: Array<{ id: string; file: string; at: string; undoneAt: string | null }> };
  departments: Department[]; types: Sealed & { types: Array<{ key: string; active: boolean; aiSuggests: boolean }> };
  routing: Sealed & { usual: Record<string, string | null>; exceptions: Array<{ id: string; type: string; wardId: string; ward: string; departmentId: string }> };
  rules: Sealed & Rules; alerts: Sealed & Alerts; contact: Sealed & { supportEmail: string | null; keepMonths: number | null }; features: Sealed & Record<Feature, boolean>;
};
export type Drafts = Record<string, unknown>;
type Shared = { settings: CitySettings; refresh: () => Promise<void>; drafts: Drafts; setDrafts: (change: (old: Drafts) => Drafts) => void };
export const SettingsContext = createContext<Shared | null>(null);
export function useSettings() {
  const shared = useContext(SettingsContext);
  if (!shared) throw new Error('useSettings must be used inside the settings layout');
  return shared;
}

export const send = (path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: object) => apiFetch(`/settings${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

/** An edited copy beside the saved one. It outlives a visit to another section, and stays when saving fails. */
export function useDraft<T extends object>(part: string, saved: T, save: (draft: T) => Promise<unknown>, message: string) {
  const { drafts, setDrafts, refresh } = useSettings();
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState('');
  const draft = (drafts[part] as T | undefined) ?? saved;
  const without = (old: Drafts) => Object.fromEntries(Object.entries(old).filter(([key]) => key !== part));
  const drop = () => { setFailed(''); setDrafts(without); };
  // Changing something back is not a change.
  const set = (next: T) => setDrafts((old) => (JSON.stringify(next) === JSON.stringify(saved) ? without(old) : { ...old, [part]: next }));
  const onSave = async () => {
    setSaving(true);
    setFailed('');
    try { await save(draft); await refresh(); drop(); showToast(message); } catch (error) { setFailed((error as Error).message); } finally { setSaving(false); }
  };
  return { draft, set, bar: { dirty: JSON.stringify(draft) !== JSON.stringify(saved), saving, failed, onSave: () => void onSave(), onDiscard: drop } };
}
