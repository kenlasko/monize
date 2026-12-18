import { useTranslations } from 'next-intl';
import { isKnownProvider } from './document-groups';

/** A storage provider's translated name; a provider the catalog lacks is shown as the server named it. */
export function useProviderLabel(): (provider: string) => string {
  const t = useTranslations('settings.documents');
  return (provider) => (isKnownProvider(provider) ? t(`providers.${provider}`) : provider);
}
