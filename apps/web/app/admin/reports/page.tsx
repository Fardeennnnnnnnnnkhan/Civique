import { redirect } from 'next/navigation';

/** Citizen reports and incidents are one queue now. Old links and bookmarks still work. */
export default function ReportsPage() {
  redirect('/admin/incidents');
}
