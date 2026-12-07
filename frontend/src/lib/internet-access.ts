import type { UserPreferences } from '@/types/auth';

/**
 * Whether the master internet switch (`internetAccessEnabled`) is on. Off by
 * default, and a preferences copy cached before the field existed reads as
 * off. While it is off every internet toggle is shown off and disabled, and
 * the server treats it as off whatever it stores.
 */
export function internetAccessOn(
  preferences: Pick<UserPreferences, 'internetAccessEnabled'> | null | undefined,
): boolean {
  return preferences?.internetAccessEnabled === true;
}

/**
 * Whether the server may fetch prices and exchange rates for this user: the
 * master switch and `allowExternalLookups` both on.
 */
export function externalLookupsOn(
  preferences:
    | Pick<UserPreferences, 'internetAccessEnabled' | 'allowExternalLookups'>
    | null
    | undefined,
): boolean {
  return internetAccessOn(preferences) && preferences?.allowExternalLookups === true;
}
