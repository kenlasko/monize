'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { EntitySwitcherItem } from '@/components/ui/EntitySwitcher';
import type { CollapsedHeaderSwitcher } from '@/store/mobileChromeStore';
import { TAX_TOOLS, type TaxToolKey } from '@/components/taxes/tax-tools';

/**
 * The caret beside a tax tool's title that jumps straight to another tax tool
 * (Payroll Deductions, Tax forms & lines, Retirement Accounts) without going
 * back to the Taxes page -- the same control the report pages carry.
 *
 * As on a report, the tool on screen is listed too, highlighted, so the menu
 * reads as the whole Taxes section in the landing page's order.
 *
 * Returns `EntitySwitcher`'s props, memoized, so the page draws the caret with
 * `<EntitySwitcher {...switcher} />` beside its title and hands the very same
 * menu to the app header's collapsed title.
 */
export function useTaxToolSwitcher(currentKey: TaxToolKey): CollapsedHeaderSwitcher {
  const t = useTranslations('taxes.landing');
  const router = useRouter();

  const items = useMemo<EntitySwitcherItem[]>(
    () =>
      TAX_TOOLS.map(({ key }) => ({
        id: key,
        primary: t(`tools.${key}.title`),
      })),
    [t],
  );

  return useMemo(
    () => ({
      currentId: currentKey,
      showCurrent: true,
      items,
      onSelect: (id: string) => {
        const tool = TAX_TOOLS.find((candidate) => candidate.key === id);
        if (tool) router.push(tool.href);
      },
      triggerLabel: t('switcher.switchTool'),
      filterPlaceholder: t('switcher.switchPlaceholder'),
      noMatchesLabel: t('switcher.switchNoMatches'),
    }),
    [currentKey, items, router, t],
  );
}
