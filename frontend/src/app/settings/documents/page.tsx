'use client';

import { useTranslations } from 'next-intl';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageLayout } from '@/components/layout/PageLayout';
import { BackToSettingsLink } from '@/components/settings/BackToSettingsLink';
import { DocumentsLibrary } from '@/components/settings/documents/DocumentsLibrary';

export default function DocumentsSettingsPage() {
  return (
    <ProtectedRoute>
      <DocumentsSettingsContent />
    </ProtectedRoute>
  );
}

function DocumentsSettingsContent() {
  const t = useTranslations('settings.documents');

  return (
    <PageLayout>
      <main className="ui-settings-main mx-auto max-w-7xl px-4 pt-6 pb-8 sm:px-6 lg:px-12">
        <BackToSettingsLink label={t('backLink')} />
        <PageHeader title={t('title')} subtitle={t('subtitle')} help="documents" />
        <DocumentsLibrary />
      </main>
    </PageLayout>
  );
}
