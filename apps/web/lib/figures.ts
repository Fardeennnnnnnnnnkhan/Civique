export type Figures = { reported: number | null; fixed: number | null; timed: number | null; onTime: number | null; medianHours: number | null };
export type Group = Figures & { key: string; name: string | null };
export type FigureSet = {
  city?: string | null; period: { days: 30 | 90; from: string; to: string; sliceDays: number }; minimum: number; enough: boolean; total: Figures & { reports: number | null };
  slices: Array<{ from: string; reported: number; fixed: number }>; types: Group[]; departments: Group[]; wards: Group[];
};
export type StaffFigures = FigureSet & {
  area: { type: string; name: string } | null; now: { open: number; late: number; unchecked: number; levels: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number> };
  ai: { answered: number; decided: number; agreed: number | null; doubted: number };
};
/** Null when the group is too small to show a share. */
export const share = (part: number | null, whole: number | null) => (part === null || !whole ? null : `${Math.round((part / whole) * 100)}%`);
