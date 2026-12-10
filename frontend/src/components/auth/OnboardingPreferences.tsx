'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import Cookies from 'js-cookie';
import toast from 'react-hot-toast';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { userSettingsApi } from '@/lib/user-settings';
import { exchangeRatesApi, CurrencyLookupResult } from '@/lib/exchange-rates';
import { usePreferencesStore } from '@/store/preferencesStore';
import {
  LOCALE_COOKIE,
  HAS_LANGUAGE_CHOICE,
  SUPPORTED_LOCALES,
  detectBrowserLocale,
  resolveLocale,
} from '@/i18n/config';
import { FALLBACK_CURRENCY } from '@/lib/locale-currency';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { preferenceCookieAttributes } from '@/lib/preference-cookie';

const logger = createLogger('OnboardingPreferences');

interface OnboardingPreferencesProps {
  /**
   * Initial language (e.g. the locale resolved for the page, which the server
   * already derives from the locale cookie or the Accept-Language header).
   * Falls back to the browser's own language list when omitted.
   */
  initialLanguage?: string;
  /**
   * Called once the user saves or skips, to continue the sign-up flow.
   * When `localeChanged` is true the caller must perform a full page
   * navigation (not a client-side push): the root layout's translation
   * catalogs are only re-fetched on a real document load, and a competing
   * router.push would reuse the cached layout in the old language.
   */
  onComplete: (result?: { localeChanged: boolean }) => void;
}

/**
 * Post-registration step prompting the user to confirm their language and
 * default currency. Both selectors start from what we can detect about the
 * user -- the language from the resolved page locale (cookie or
 * Accept-Language) and the currency from the region in the browser's language
 * list -- so the common case is a single "Continue" click. Both stay editable,
 * and both are saved in one preferences update; skipping keeps the account
 * defaults the backend already wrote at registration.
 */
export function OnboardingPreferences({
  initialLanguage,
  onComplete,
}: OnboardingPreferencesProps) {
  const t = useTranslations('auth.register.preferences');
  const activeLocale = useLocale();
  const updatePreferencesStore = usePreferencesStore((s) => s.updatePreferences);

  const [language, setLanguage] = useState(() =>
    resolveLocale(initialLanguage ?? detectBrowserLocale()),
  );
  // monizeAUD starts every new account on AUD rather than guessing from the
  // browser locale; the picker stays editable.
  const [defaultCurrency, setDefaultCurrency] = useState(FALLBACK_CURRENCY);
  const [currencies, setCurrencies] = useState<CurrencyLookupResult[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Currencies are created on demand (the chosen one is created when saved), so
  // the picker is populated from the full known-currency catalog rather than the
  // installed list, which is empty on a fresh instance.
  useEffect(() => {
    exchangeRatesApi
      .getCurrencyCatalog()
      .then((catalog) => {
        setCurrencies(catalog);
        // The detected currency is a guess against a catalog we had not loaded
        // yet; if this instance does not offer it, drop back to the default so
        // the picker never displays a code it cannot list.
        setDefaultCurrency((current) =>
          catalog.some((c) => c.code === current) ? current : FALLBACK_CURRENCY,
        );
      })
      .catch((error) => logger.error(error));
  }, []);

  const languageOptions = useMemo(
    () => SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.label })),
    [],
  );

  const currencyOptions = useMemo(
    () =>
      currencies.map((c) => ({
        value: c.code,
        label: `${c.symbol} - ${c.name} (${c.code})`,
      })),
    [currencies],
  );

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const updated = await userSettingsApi.updatePreferences({
        language,
        defaultCurrency,
      });
      updatePreferencesStore(updated);
      Cookies.set(LOCALE_COOKIE, language, preferenceCookieAttributes());
      onComplete({ localeChanged: language !== activeLocale });
    } catch (error) {
      toast.error(getErrorMessage(error, t('saveFailed')));
      logger.error(error);
      setIsSaving(false);
    }
  }, [language, defaultCurrency, updatePreferencesStore, onComplete, activeLocale, t]);

  return (
    <div className="space-y-6">
      {HAS_LANGUAGE_CHOICE && (
        <Select
          label={t('languageLabel')}
          options={languageOptions}
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          disabled={isSaving}
        />
      )}
      <Select
        label={t('currencyLabel')}
        options={currencyOptions}
        value={defaultCurrency}
        onChange={(e) => setDefaultCurrency(e.target.value)}
        disabled={isSaving || currencyOptions.length === 0}
      />
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onComplete()}
          disabled={isSaving}
          className="text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
        >
          {t('skip')}
        </button>
        <Button onClick={handleSave} isLoading={isSaving}>
          {t('continue')}
        </Button>
      </div>
    </div>
  );
}
