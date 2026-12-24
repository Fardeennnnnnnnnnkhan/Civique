import { redirect } from 'next/navigation';

export default function MovedPage() {
  redirect('/admin/settings/areas');
}
