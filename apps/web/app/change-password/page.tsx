'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FiKey } from 'react-icons/fi';
import { AuthPage, BackToSignIn } from '@/components/account/auth-page';
import { PasswordForm } from '@/components/account/password-form';
import { useOnOpen } from '@/components/account/use-link';
import { ErrorState, SkeletonList } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';

type Me = { user: { email: string | null; mustChangePassword: boolean } };

/** The first sign-in with a temporary password ends here. Nothing else opens until it is replaced. */
export default function ChangePasswordPage() {
  const t = useTranslations('account');
  const router = useRouter();
  const { data, error, retry } = useOnOpen(async () => {
    const me = await apiFetch<Me>('/auth/me');
    if (!me.user.mustChangePassword) router.replace('/admin');
    return me;
  });
  const save = async (password: string) => {
    const { nextStep } = await apiFetch<{ nextStep: string | null }>('/auth/password/first', { method: 'POST', body: JSON.stringify({ password }) });
    router.replace(nextStep === 'TWO_STEP_SETUP' ? '/two-step-setup' : '/admin');
  };
  return (
    <AuthPage title={t('firstTitle')} intro={t('firstText')} line="official" icon={FiKey}>
      {error ? <><ErrorState onRetry={retry} /><BackToSignIn /></> : !data?.user.mustChangePassword ? <SkeletonList rows={3} /> : <PasswordForm button={t('firstSave')} email={data.user.email} onSave={save} />}
    </AuthPage>
  );
}
