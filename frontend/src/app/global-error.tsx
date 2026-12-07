'use client';

import { useSyncExternalStore } from 'react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  getLocaleDir,
  resolveLocale,
} from '@/i18n/config';
import enCommon from '@/i18n/messages/en/common.json';

// global-error replaces the root layout, so the NextIntlClientProvider that
// normally supplies translations is gone. We bundle the `common` catalog
// statically and resolve the locale from the cookie ourselves. monizeAUD is
// English only, so every locale reads the English catalog.
const COMMON_MESSAGES: Record<string, typeof enCommon> = {
  en: enCommon,
};

const subscribeNoop = () => () => {};

function getClientLocale(): string {
  const match = document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${LOCALE_COOKIE}=`));
  const value = match
    ? decodeURIComponent(match.slice(LOCALE_COOKIE.length + 1))
    : '';
  return resolveLocale(value);
}

function getServerLocale(): string {
  return DEFAULT_LOCALE;
}

function GlobalErrorContent({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('common.errorPage');

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '1rem',
      backgroundColor: '#f9fafb',
    }}>
      <div style={{ maxWidth: '28rem', width: '100%', textAlign: 'center' }}>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#111827', marginBottom: '1rem' }}>
          {t('title')}
        </h1>
        <p style={{ color: '#6b7280', marginBottom: '2rem' }}>
          {t('description')}
        </p>
        {error.digest && (
          <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '1rem' }}>
            {t('errorId', { digest: error.digest })}
          </p>
        )}
        <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
          <button
            onClick={reset}
            style={{
              padding: '0.75rem 1.5rem',
              border: 'none',
              borderRadius: '0.375rem',
              backgroundColor: '#2563eb',
              color: '#fff',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            {t('tryAgain')}
          </button>
          <a
            href="/dashboard"
            style={{
              padding: '0.75rem 1.5rem',
              border: '1px solid #d1d5db',
              borderRadius: '0.375rem',
              backgroundColor: '#fff',
              color: '#374151',
              fontWeight: 500,
              textDecoration: 'none',
            }}
          >
            {t('goToDashboard')}
          </a>
        </div>
      </div>
    </div>
  );
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const locale = useSyncExternalStore(subscribeNoop, getClientLocale, getServerLocale);
  const messages = COMMON_MESSAGES[locale] ?? COMMON_MESSAGES[DEFAULT_LOCALE];

  return (
    <html lang={locale} dir={getLocaleDir(locale)}>
      <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <NextIntlClientProvider locale={locale} messages={{ common: messages }}>
          <GlobalErrorContent error={error} reset={reset} />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
