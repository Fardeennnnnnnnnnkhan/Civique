import { FiDroplet, FiFlag, FiHome, FiMap, FiPackage, FiSun, FiTrash2, FiTriangle } from 'react-icons/fi';
import type { IconType } from 'react-icons';

export const KINDS = ['STREETLIGHT', 'ROAD', 'DRAIN', 'WATER_POINT', 'BIN', 'SIGN', 'PARK', 'BUILDING', 'OTHER'] as const;
export type Kind = (typeof KINDS)[number];
export const CONDITIONS = ['GOOD', 'FAIR', 'POOR', 'BROKEN', 'UNKNOWN'] as const;
export type Condition = (typeof CONDITIONS)[number];
export const WORK = ['INSPECTION', 'REPAIR', 'REPLACEMENT', 'CLEANING', 'NOTE'] as const;
export const KIND_ICON: Record<Kind, IconType> = { STREETLIGHT: FiSun, ROAD: FiMap, DRAIN: FiDroplet, WATER_POINT: FiDroplet, BIN: FiTrash2, SIGN: FiTriangle, PARK: FiFlag, BUILDING: FiHome, OTHER: FiPackage };
export type Asset = { id: string; code: string; name: string; kind: Kind; latitude: number | null; longitude: number | null; condition: Condition; state: 'ACTIVE' | 'RETIRED'; version: number; departmentId: string | null; department: string | null; wardId: string | null; ward: string | null; installedAt: string | null };
export type AssetPage = {
  asset: Asset; mayManage: boolean; hiddenProblems: number;
  problems: Array<{ id: string; publicTrackingId: string; category: string; status: string; title: string | null; createdAt: string }>;
  work: Array<{ id: string; kind: (typeof WORK)[number]; notes: string; condition: Condition | null; at: string; who: string | null; role: 'WARD_OFFICER' | null }>;
};
/** What the code on the thing opens: a report with its place and type filled in. */
export const codeAddress = (id: string) => `${window.location.origin}/report?asset=${id}`;
