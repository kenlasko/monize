'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MatchTraceView } from '@/components/email-receipts/MatchTraceView';
import { ParsedReceiptView } from '@/components/email-receipts/ParsedReceiptView';
import { ParserTraceList } from '@/components/email-receipts/ParserTraceList';
import { TradeReadingView } from '@/components/email-receipts/TradeReadingView';
import { Button } from '@/components/ui/Button';
import { useDateFormat } from '@/hooks/useDateFormat';
import type { ReceiptParserAccountOption } from '@/hooks/useReceiptParserLookups';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { getErrorMessage } from '@/lib/errors';
import type {
  EmailReceiptListItem,
  EmailReceiptParserTestResult,
  ReceiptParserDefinition,
} from '@/types/email-receipts';

interface ParserTestPanelProps {
  /** The definition as the form or the JSON editor holds it now, saved or not; null when the JSON does not parse. */
  definition: ReceiptParserDefinition | null;
  payeeId: string;
  /** The stored email chosen in the editor's preview; '' for none. */
  receiptId: string;
  /** That email as the list gives it, for the date a trade falls back to. */
  receipt?: EmailReceiptListItem;
  categoryLabels: ReadonlyMap<string, string>;
  /** The user's accounts, so a trade profile's test names the account it would book to. */
  accounts?: readonly ReceiptParserAccountOption[];
}

/**
 * Reads the email chosen in the editor's preview with the definition on the
 * form (`POST /email-receipt-parsers/test`, which writes nothing) and shows
 * what the parser found and which transaction the matcher would pick. The
 * definition is read when Test is pressed, so the answer is always about what
 * is on screen at that moment; a result is kept with the email it is about, so
 * choosing another email clears it.
 */
export function ParserTestPanel({ definition, payeeId, receiptId, receipt, categoryLabels, accounts }: ParserTestPanelProps) {
  const t = useTranslations('emailReceipts.test');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();

  // The email a test is running on, so its spinner never shows against another one.
  const [testingId, setTestingId] = useState<string | null>(null);
  // `namesForwarder`: whether the tested definition has a rule with a "Forwarded by" address.
  const [answer, setAnswer] = useState<{ receiptId: string; namesForwarder: boolean; result: EmailReceiptParserTestResult } | null>(null);
  const [failure, setFailure] = useState<{ receiptId: string; message: string } | null>(null);
  // Another email clears what was shown: coming back to one must not bring back a result
  // for a definition that may have changed since.
  const [shownFor, setShownFor] = useState(receiptId);
  if (shownFor !== receiptId) {
    setShownFor(receiptId);
    setAnswer(null);
    setFailure(null);
  }
  // The email chosen now, for a reply that arrives after the choice moved on.
  const chosenRef = useRef(receiptId);
  useEffect(() => {
    chosenRef.current = receiptId;
  }, [receiptId]);
  const result = answer !== null && answer.receiptId === receiptId ? answer.result : null;
  const error = failure !== null && failure.receiptId === receiptId ? failure.message : null;
  const isTesting = testingId !== null && testingId === receiptId;

  const handleTest = async () => {
    if (receiptId === '' || definition === null) return;
    const tested = receiptId;
    // JSON edits have not passed server validation yet.
    const rules = definition.trade?.accountRules;
    const namesForwarder = Array.isArray(rules) && rules.some((rule) => Boolean(rule?.forwardedBy));
    setTestingId(tested);
    setFailure(null);
    setAnswer(null);
    try {
      const reply = await emailReceiptsApi.parsers.test({
        definition,
        receiptId: tested,
        ...(payeeId !== '' ? { payeeId } : {}),
      });
      // A reply for an email no longer chosen would replace that email's own answer: it is dropped.
      if (chosenRef.current === tested) setAnswer({ receiptId: tested, namesForwarder, result: reply });
    } catch (err) {
      if (chosenRef.current === tested) setFailure({ receiptId: tested, message: getErrorMessage(err, t('failed')) });
    } finally {
      setTestingId((current) => (current === tested ? null : current));
    }
  };

  const match = result?.match;
  const forwarder = result?.trade?.autoForwardedBy;
  // "None found" only matters to a rule that names one; a server that predates the field sends nothing.
  const showForwarder = typeof forwarder === 'string' || (forwarder === null && answer?.namesForwarder === true);

  return (
    <section aria-labelledby="parser-test-heading" className="space-y-3">
      <div>
        <h3 id="parser-test-heading" className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          {t('heading')}
        </h3>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('help')}</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="min-w-0 flex-1 break-words text-sm text-gray-700 dark:text-gray-300">
          {receiptId === ''
            ? t('chooseInPreview')
            : receipt
              ? t('testing', { subject: receipt.subject, sender: receipt.fromAddress, date: formatDate(receipt.effectiveDate) })
              : null}
        </p>
        <Button
          type="button"
          variant="outline"
          isLoading={isTesting}
          disabled={receiptId === '' || definition === null}
          onClick={() => void handleTest()}
        >
          {t('button')}
        </Button>
      </div>

      {definition === null && <p className="text-sm text-gray-500 dark:text-gray-400">{t('jsonInvalid')}</p>}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {result && (
        <div className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          {result.outcome !== undefined && result.outcome !== 'read' && (
            <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              {t(`outcome.${result.outcome}`)}
            </p>
          )}
          {result.trade ? (
            // A trade profile creates an investment transaction: there is no bank transaction to match.
            <>
              <TradeReadingView
                trade={result.trade.parsed}
                fallbackDate={receipt?.effectiveDate ?? null}
                accounts={accounts}
                showReason
              />
              {showForwarder && (
                <p role="status" className="text-sm text-gray-700 dark:text-gray-300">
                  {typeof forwarder === 'string' ? t('forwardedBy', { address: forwarder }) : t('noForwarder')}
                </p>
              )}
              {result.trade.trace && <ParserTraceList trace={result.trade.trace} />}
            </>
          ) : (
            <>
              <ParsedReceiptView parsed={result.parsed} categoryLabels={categoryLabels} parts={result.links} />
              {result.trace && <ParserTraceList trace={result.trace} />}
              {result.component ? (
                // A component is stored, never matched to a transaction: it says which settlements wait for it.
                (result.outcome === undefined || result.outcome === 'read') && (
                  <div role="status" className="text-sm text-gray-700 dark:text-gray-300">
                    <p className="font-medium text-gray-900 dark:text-gray-100">
                      {result.component.linkKey === null
                        ? t('component.noLinkKey')
                        : t('component.heading', { linkKey: result.component.linkKey })}
                    </p>
                    {result.component.linkKey !== null &&
                      (result.component.waitingSettlements.length === 0 ? (
                        <p>{t('component.noneWaiting')}</p>
                      ) : (
                        <>
                          <p>{t('component.waiting', { count: result.component.waitingSettlements.length })}</p>
                          <ul className="ml-4 list-disc break-words">
                            {result.component.waitingSettlements.map((settlement) => (
                              <li key={settlement.id}>
                                {t('component.settlement', { subject: settlement.subject, date: formatDate(settlement.effectiveDate) })}
                              </li>
                            ))}
                          </ul>
                        </>
                      ))}
                  </div>
                )
              ) : (
                <>
                  <div role="status" className="text-sm text-gray-700 dark:text-gray-300">
                    <p className="font-medium text-gray-900 dark:text-gray-100">{t('matchHeading')}</p>
                    {match?.kind === 'matched' && result.transaction && (
                      <p>
                        {t('matched', {
                          date: formatDate(result.transaction.date),
                          amount: formatCurrency(result.transaction.amount),
                          payee: result.transaction.payeeName ?? t('noPayee'),
                          how: t(`matchKinds.${match.matchKind}`),
                        })}
                      </p>
                    )}
                    {match?.kind === 'ambiguous' && <p>{t('ambiguous', { count: match.candidateIds.length })}</p>}
                    {match?.kind === 'unmatched' && <p>{t('unmatched', { count: result.candidateCount })}</p>}
                  </div>
                  {result.matchTrace && <MatchTraceView trace={result.matchTrace} />}
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
