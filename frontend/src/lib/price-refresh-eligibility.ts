import type { Security } from '@/types/investment';
import { isGicSecurityType } from '@/lib/term-deposit';

/**
 * Whether a price refresh can do anything for this security: the backend's
 * `isRefreshEligible`, less the bond link, which each caller decides for itself
 * (a person's Refresh reads a linked bond's issuer; the automatic one does not).
 *
 * `skipPriceUpdates` is the user's "disable price updates" switch, and a
 * provider override or MSN Instrument ID saved beside it does not turn it back
 * on (picking a new one clears the flag server-side when the security is saved).
 * A GIC has no market price, so there is nothing to ask for (INV-GIC-003).
 */
export function canRefreshPrice(
  security: Pick<Security, 'isActive' | 'skipPriceUpdates' | 'securityType'>,
): boolean {
  return (
    security.isActive &&
    !security.skipPriceUpdates &&
    !isGicSecurityType(security.securityType)
  );
}
