'use client';

import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { formatNameList } from '@/lib/helpers/format-name-list';
import type { WhatIfScenario, WhatIfWithheld } from '@/lib/what-if/scenario';
import { BelowZeroSentence } from '../BelowZeroNotes';

const BOX_CLASS = 'space-y-1 rounded-md border px-3 py-2 text-sm';
const WARNING_CLASS =
  'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200';
const GOOD_CLASS =
  'border-green-300 bg-green-50 text-green-800 dark:border-green-700 dark:bg-green-900/30 dark:text-green-200';

function Line({ good = false, children }: { good?: boolean; children: ReactNode }) {
  const Icon = good ? CheckCircleIcon : ExclamationTriangleIcon;
  return (
    <li className="flex items-start gap-2">
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <span>{children}</span>
    </li>
  );
}

/** Why there is no scenario line, and what would bring it back. */
function WithheldNote({ withheld, currencyCode }: { withheld: WhatIfWithheld; currencyCode: string }) {
  const t = useTranslations('bills.whatIf.withheld');
  const locale = useLocale();
  switch (withheld.reason) {
    case 'baseline':
      return t('baseline');
    case 'loan':
      return t('loan', { names: formatNameList(locale, withheld.names) });
    case 'missingRates':
      return t('missingRates', { currencies: formatNameList(locale, withheld.currencies), displayCurrency: currencyCode });
    case 'crossCurrency':
      return t('crossCurrency', { names: formatNameList(locale, withheld.names) });
    case 'unknownAmounts':
      return t('unknownAmounts', { names: formatNameList(locale, withheld.names) });
  }
}

interface WhatIfProblemsProps {
  scenario: WhatIfScenario;
  currencyCode: string;
  onShowAccount: (accountId: string) => void;
}

/**
 * What the scenario does to the accounts bills are paid from
 * (docs/specs/bills-what-if.md section 5): the ones it takes below zero, or
 * further below, and the shortfalls it solves.
 */
export function WhatIfProblems({ scenario, currencyCode, onShowAccount }: WhatIfProblemsProps) {
  const t = useTranslations('bills');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const { added, worse, still, solved, unchecked, clear } = scenario.belowZero;
  const nameOf = (account: { accountId: string; name: string }) => (
    <button
      type="button"
      onClick={() => onShowAccount(account.accountId)}
      aria-label={t('forecast.belowZero.show', { account: account.name })}
      className="rounded-sm font-semibold underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {account.name}
    </button>
  );
  const hasProblems = 
    scenario.withheld !== null || added.length + worse.length + still.length + unchecked.length > 0;

  return (
    <div className="space-y-2" aria-live="polite">
      {hasProblems && (
        <ul aria-label={t('whatIf.problems.label')} className={`${BOX_CLASS} ${WARNING_CLASS}`}>
          {scenario.withheld && (
            <Line>
              <WithheldNote withheld={scenario.withheld} currencyCode={currencyCode} />
            </Line>
          )}
          {added.map((a) => (
            <Line key={a.accountId}>
              <BelowZeroSentence account={a} name={nameOf(a)} />
            </Line>
          ))}
          {worse.map(({ account: a, lowestBefore }) => (
            <Line key={a.accountId}>
              {t.rich('whatIf.problems.worse', {
                account: () => nameOf(a),
                amount: formatCurrency(a.lowestBalance, a.currencyCode),
                date: formatDate(a.lowestDate),
                before: formatCurrency(lowestBefore, a.currencyCode),
              })}
            </Line>
          ))}
          {still.map((a) => (
            <Line key={a.accountId}>
              <BelowZeroSentence account={a} name={nameOf(a)} />
            </Line>
          ))}
          {unchecked.map((a) => (
            <Line key={a.accountId}>
              {t.rich('forecast.belowZero.unchecked', { account: () => nameOf(a) })}
            </Line>
          ))}
        </ul>
      )}
      {(solved.length > 0 || clear) && (
        <ul aria-label={t('whatIf.problems.goodLabel')} className={`${BOX_CLASS} ${GOOD_CLASS}`}>
          {solved.length > 0 ? (
            solved.map((a) => (
              <Line key={a.accountId} good>
                {t.rich('whatIf.problems.solved', { account: () => nameOf(a) })}
              </Line>
            ))
          ) : (
            <Line good>{t('whatIf.problems.clear')}</Line>
          )}
        </ul>
      )}
    </div>
  );
}
