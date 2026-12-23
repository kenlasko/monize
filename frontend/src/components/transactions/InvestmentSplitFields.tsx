'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ACTION_LABEL_KEYS } from '@/components/securities/detail/bond-labels';
import { Select } from '@/components/ui/Select';
import { Combobox } from '@/components/ui/Combobox';
import { NumericInput } from '@/components/ui/NumericInput';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { InvestmentChargesEditor } from '@/components/investments/InvestmentChargesEditor';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import { investmentsApi } from '@/lib/investments';
import { EMBEDDED_INVESTMENT_SPLIT_ACTIONS } from '@/lib/investmentCashImpact';
import {
  FX_RATE_DISPLAY_DECIMALS,
  roundToDecimals,
  roundFxRate,
  getCurrencySymbol,
} from '@/lib/format';
import { roundPrice } from '@/lib/investmentFold';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { InvestmentAction, Security } from '@/types/investment';
import { InvestmentSplitDetails } from '@/types/transaction';
import { Category } from '@/types/category';
import type { Account } from '@/types/account';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  baseInvestmentAction,
} from '@/lib/investment-actions';
import { chargeTotals, type ChargeLineDraft } from '@/lib/investment-charges';
import { investmentLineCommission, type LoadedInvestmentLine } from './split-rows';
import { grossQuantity, investmentLineAmount, type InvestmentLineEdit } from './investment-line-amount';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import type { CategoryHolder } from '@/lib/category-type';

interface InvestmentSplitFieldsProps {
  value: InvestmentSplitDetails | undefined;
  onChange: (
    next: InvestmentSplitDetails,
    computedAmount: number,
    // Real intent for the FX rate on this emit (issue #1167 R9): `rateEdited` when
    // the user changed the rate input, `securityChanged` when the selected
    // security (and thus the settlement pair) changed. The parent turns these
    // into the row's `exchangeRateEdited` latch.
    // `chargeLines` are the line's fees and taxes after this emit, on a host
    // that edits them (`chargeLines` below); absent elsewhere.
    // `edit` says which field moved, for a row that holds its amount
    // (`afterInvestmentEdit`).
    meta: {
      rateEdited: boolean;
      securityChanged: boolean;
      chargeLines?: ChargeLineDraft[];
      edit: InvestmentLineEdit;
    },
  ) => void;
  /** The reader's accounts, for the brokerage account picker. */
  accounts?: Account[];
  /**
   * The brokerage account linked to the split's own account, an investment
   * cash account; null on any other, where the line must name one. The line
   * stores nothing for the linked one, so the picker shows it for an unset value.
   */
  linkedBrokerageId?: string | null;
  disabled?: boolean;
  currencyCode?: string;
  /**
   * The parent transaction's date (`YYYY-MM-DD`). The rate prefills from the rate
   * for THIS day (INV-FX-001), never the latest; without a date nothing is
   * looked up and the rate stays unresolved until the person types one.
   */
  transactionDate?: string;
  /**
   * The row's `exchangeRateEdited` latch: the person typed this rate, so a pair
   * or date change does not ask again.
   */
  rateEdited?: boolean;
  /**
   * The line's fees and taxes, on a host that edits them: the transaction
   * form (`docs/specs/investment-charges.md` section 7.4). Given, the editor
   * of the investment form takes the place of the one commission field, on
   * every action, and a distribution offers its income category; the
   * commission is the lines' sum and a distribution's amount is its gross
   * less them. Absent (the scheduled surfaces, until their phase), the line
   * keeps its one commission field.
   */
  chargeLines?: ChargeLineDraft[];
  /** Every category the reader has; the pickers offer the Expense or Income ones. */
  categories?: Category[];
  /** Create a category from typed text, of the type its picker takes. */
  onCreateCategory?: (
    name: string,
    holder: CategoryHolder,
  ) => Promise<Category | null | undefined>;
  /**
   * What the stored line opened with: while its action, security and lines
   * are as loaded, its amount is worked out from the stored commission, the
   * one a save resends (`investmentLineCommission`). Also names the stored
   * income category before the list answers.
   */
  loadedInvestment?: LoadedInvestmentLine;
}

const ACTIONS_NEEDING_SECURITY: ReadonlySet<InvestmentAction> = new Set([
  'BUY',
  'SELL',
  'REINVEST',
  'DIVIDEND',
  'CAPITAL_GAIN',
  'RETURN_OF_CAPITAL',
]);

/** Actions the investment form offers a security on without requiring one. */
const ACTIONS_OFFERING_SECURITY: ReadonlySet<InvestmentAction> = new Set([
  'INTEREST',
  'MISC_EXPENSE',
]);

const NO_ACCOUNTS: Account[] = [];

const ACTIONS_NEEDING_QUANTITY_PRICE: ReadonlySet<InvestmentAction> = new Set([
  'BUY',
  'SELL',
  'REINVEST',
]);

export function InvestmentSplitFields({
  value,
  onChange,
  accounts = NO_ACCOUNTS,
  linkedBrokerageId = null,
  disabled = false,
  currencyCode = 'CAD',
  transactionDate,
  rateEdited = false,
  chargeLines,
  categories = [],
  onCreateCategory,
  loadedInvestment,
}: InvestmentSplitFieldsProps) {
  const t = useTranslations('transactions');
  const tInvestments = useTranslations('investments');
  const [securities, setSecurities] = useState<Security[]>([]);
  // An income category this line just created, named until the list has it.
  const [createdIncomeCategory, setCreatedIncomeCategory] = useState<Category | null>(null);
  const chargesEnabled = chargeLines !== undefined;

  // Any open brokerage account, and a closed one only while this line names it.
  const accountOptionLabel = useAccountOptionLabel();
  const brokerageAccountId = value?.brokerageAccountId ?? linkedBrokerageId ?? '';
  const brokerageOptions = useMemo(
    () =>
      buildAccountDropdownOptions(
        accounts,
        (a) =>
          a.accountSubType === 'INVESTMENT_BROKERAGE' &&
          (!a.isClosed || a.id === brokerageAccountId),
        accountOptionLabel,
      ),
    [accounts, brokerageAccountId, accountOptionLabel],
  );

  useEffect(() => {
    investmentsApi
      // Deactivated ones too: a stored line's prices are in its security's
      // currency, whatever became of the security. The picker lists the active.
      .getSecurities(true)
      .then(setSecurities)
      .catch(() => {
        /* fail silently - editor stays usable without the dropdown */
      });
  }, []);

  const action: InvestmentAction = value?.action ?? 'BUY';
  const quantity = value?.quantity ?? 0;
  const price = value?.price ?? 0;
  const commission = value?.commission ?? 0;

  /**
   * Quantity, price and commission are all in the SECURITY's currency -- that is
   * how the backend reads them, and `exchangeRate` is what converts the resulting
   * cash impact into the cash account's currency. These inputs used to be
   * labelled with the *account's* symbol, so a USD security bought from a CAD
   * account asked for its price under a CAD sign and got a number the server then
   * read as USD.
   */
  /**
   * The currency a line's figures are in: its security's, or for a line that
   * takes none (interest, an other expense) its brokerage account's, as the
   * server settles it. Until a security is picked, or while the list loads,
   * the split's own, so no rate is asked for a pair nobody chose.
   */
  const currencyOf = (
    details: Pick<InvestmentSplitDetails, 'action' | 'securityId' | 'brokerageAccountId'>,
  ): string => {
    if (details.securityId) {
      return securities.find((s) => s.id === details.securityId)?.currencyCode ?? currencyCode;
    }
    if (ACTIONS_NEEDING_SECURITY.has(baseInvestmentAction(details.action))) return currencyCode;
    const tradesIn = details.brokerageAccountId ?? linkedBrokerageId;
    return accounts.find((a) => a.id === tradesIn)?.currencyCode ?? currencyCode;
  };
  const securityCurrency = currencyOf({
    action,
    securityId: value?.securityId,
    brokerageAccountId: value?.brokerageAccountId,
  });
  const symbol = getCurrencySymbol(securityCurrency);
  const crossCurrency = securityCurrency !== currencyCode;

  /**
   * The rate the split will be converted at.
   *
   * It used to default to 1 with no input to change it, so a cross-currency
   * investment split recorded the unconverted figure as its cash impact -- and
   * the investment row written beside it used the server-resolved rate, so the
   * two halves of one split described different amounts of money. 1 is only the
   * answer when the two currencies match.
   */
  const statedRate = value?.exchangeRate;
  // While the security is not in the list yet the pair is not known, so the
  // line keeps the rate it states instead of claiming 1.
  const pairKnown = value?.securityId
    ? securities.some((s) => s.id === value.securityId)
    : !ACTIONS_NEEDING_SECURITY.has(baseInvestmentAction(action)) &&
      accounts.some((a) => a.id === (value?.brokerageAccountId ?? linkedBrokerageId));
  const effectiveRate =
    crossCurrency || (value?.securityId && !pairKnown) ? (statedRate ?? undefined) : 1;
  const rateUnresolved = crossCurrency && !(Number(effectiveRate) > 0);

  const needsQtyPrice = ACTIONS_NEEDING_QUANTITY_PRICE.has(baseInvestmentAction(action));

  const updateField = <K extends keyof InvestmentSplitDetails>(
    field: K,
    fieldValue: InvestmentSplitDetails[K],
    // A prefilled rate is not the person's edit: it must not latch. `lines`
    // are the fees and taxes this edit sets, on a host that edits them.
    // `pairMoved`: the split's own currency changed under the line.
    intent: { prefill?: boolean; lines?: ChargeLineDraft[]; pairMoved?: boolean } = {},
  ) => {
    const securityChanged =
      field === 'securityId' && fieldValue !== value?.securityId;
    const next: InvestmentSplitDetails = {
      action,
      brokerageAccountId: value?.brokerageAccountId,
      securityId: value?.securityId,
      quantity,
      price,
      commission,
      // Carry the rate in force, so the payload states the conversion the
      // computed amount was derived from rather than leaving the server to
      // resolve a possibly different one.
      exchangeRate: effectiveRate,
      // Preserve the server-recorded currency pair across every field edit
      // (issue #1167 F2): dropping it made an edited rate arrive with no
      // provenance, so the server treated it as unknown and re-resolved -- losing
      // the user's figure. Kept here, an unchanged rate still reads as still-valid
      // and only a genuinely edited one is re-derived (by id, server-side).
      exchangeRateFromCurrency: value?.exchangeRateFromCurrency,
      exchangeRateToCurrency: value?.exchangeRateToCurrency,
      description: value?.description,
      incomeCategoryId: value?.incomeCategoryId,
      ...(field === 'action' ? { action: fieldValue as InvestmentAction } : {}),
      [field]: fieldValue,
    };

    // The line's cash amount is its gross less its commission, on a
    // distribution too. An amount-only action shows no commission field, so a
    // commission typed for the action the line had before must not come off
    // the new action's amount unseen: switching to one clears it. A line that
    // was loaded as a distribution keeps the charges it stored. An other
    // expense is its charges, so it shows and keeps them. The shares typed for
    // a trade fold into the gross: unseen, they would multiply the next one.
    if (
      field === 'action' &&
      !ACTIONS_NEEDING_QUANTITY_PRICE.has(baseInvestmentAction(next.action))
    ) {
      if (!chargesEnabled && next.action !== 'MISC_EXPENSE') next.commission = 0;
      if (needsQtyPrice && quantity > 0) {
        next.price = roundPrice(quantity * price);
        next.quantity = 0;
      }
    }
    if (field === 'price' && !needsQtyPrice) next.quantity = grossQuantity(quantity);

    // With charge lines the commission is their sum, on a distribution too:
    // the editor shows them on every action that takes them. An action that
    // takes none, or no income category, gives up what the line held.
    const nextLines = chargesEnabled
      ? !actionTakesChargeLines(next.action)
        ? []
        : (intent.lines ?? chargeLines)
      : undefined;
    if (nextLines !== undefined) {
      next.commission = investmentLineCommission(loadedInvestment, next, nextLines);
      if (!actionTakesIncomeCategory(next.action)) next.incomeCategoryId = undefined;
    }

    // A security change moves the settlement pair, so the rate in force (which may
    // be the same-currency 1, or a rate resolved for the *old* pair) must not
    // carry over onto the new pair (issue #1167 R9-F3): a stale 1 blessed as the
    // new pair's rate books the trade unconverted. Leave it unresolved
    // (undefined) for a cross-currency pair, or 1 when the new pair is
    // same-currency; the dated lookup below fills the rate in for the trade date.
    // Clear the recorded pair too, so no stale scalar is blessed for a pair it
    // was not resolved for.
    // Another action or brokerage moves the pair the same way on a line that
    // takes its brokerage's currency.
    const nextCurrency = currencyOf(next);
    const pairChanged =
      securityChanged || nextCurrency !== securityCurrency || intent.pairMoved === true;
    if (pairChanged) {
      next.exchangeRate = nextCurrency !== currencyCode ? undefined : 1;
      next.exchangeRateFromCurrency = undefined;
      next.exchangeRateToCurrency = undefined;
    }

    const amount = investmentLineAmount(next);
    onChange(next, amount, {
      rateEdited: field === 'exchangeRate' && !intent.prefill,
      securityChanged: pairChanged,
      edit: { field, prefill: intent.prefill === true, pairChanged },
      ...(nextLines !== undefined ? { chargeLines: nextLines } : {}),
    });
  };

  const updateChargeLines = (lines: ChargeLineDraft[]) =>
    updateField('commission', chargeTotals(lines).total, { lines });

  // Prefill the rate for the PARENT'S DATE (INV-FX-001), never the latest. Keyed
  // on pair and day: a change of either asks again unless the person typed the
  // rate (`rateEdited`). A rate the row already carried on load is kept for the
  // pair and day it was committed for. The answer is adopted only while its
  // request is current (the cleanup cancels a superseded one), and a null answer
  // or a failed request leaves the rate unresolved rather than falling back.
  const latest = useRef({ updateField, statedRate });
  useEffect(() => {
    latest.current = { updateField, statedRate };
  });
  const keptRateKeyRef = useRef<string | null | undefined>(undefined);
  // Moving the split to an account in another currency moves every line's pair:
  // the rate in force, typed or looked up, answered the old one, so the line
  // starts over at 1 (one currency) or unresolved, for the lookup below to
  // fill. A same-currency line stored without a rate is stated at 1 here too,
  // or an amount entered on it could not be turned into shares.
  const pairRef = useRef<{ from: string | null; to: string }>({ from: null, to: currencyCode });
  const recordedPair = value?.exchangeRateFromCurrency;
  useEffect(() => {
    if (!pairKnown) return;
    const was = pairRef.current;
    const moved =
      was.to !== currencyCode || (was.from !== null && was.from !== securityCurrency);
    pairRef.current = { from: securityCurrency, to: currencyCode };
    if (moved) keptRateKeyRef.current = null;
    const stale = crossCurrency
      ? moved && (statedRate !== undefined || rateEdited || !!recordedPair)
      : Number(statedRate) !== 1;
    if (!stale) return;
    latest.current.updateField('exchangeRate', crossCurrency ? undefined : 1, {
      prefill: true,
      pairMoved: moved,
    });
  }, [
    pairKnown,
    crossCurrency,
    securityCurrency,
    currencyCode,
    statedRate,
    rateEdited,
    recordedPair,
  ]);
  useEffect(() => {
    if (!crossCurrency || rateEdited) return;
    if (!transactionDate || !/^\d{4}-\d{2}-\d{2}$/.test(transactionDate)) return;
    const rateKey = `${securityCurrency}->${currencyCode}@${transactionDate}`;
    if (keptRateKeyRef.current === undefined) {
      const stated = latest.current.statedRate;
      keptRateKeyRef.current = stated !== undefined && stated > 0 ? rateKey : null;
    }
    if (keptRateKeyRef.current === rateKey) return;
    keptRateKeyRef.current = null;
    let cancelled = false;
    // The rate in force answered another pair or day; do not leave it standing
    // while the new one is in flight.
    if (latest.current.statedRate !== undefined) {
      latest.current.updateField('exchangeRate', undefined, { prefill: true });
    }
    exchangeRatesApi
      .getRateForDate(securityCurrency, currencyCode, transactionDate)
      .then((rate) => {
        if (cancelled || rate === null || !(rate > 0)) return;
        latest.current.updateField('exchangeRate', roundFxRate(rate), { prefill: true });
      })
      .catch(() => {
        /* unresolved: the alert below says so */
      });
    return () => {
      cancelled = true;
    };
  }, [crossCurrency, rateEdited, transactionDate, securityCurrency, currencyCode]);

  // Base-normalized so the Money-vocabulary refinements behave as their base.
  const needsSecurity = ACTIONS_NEEDING_SECURITY.has(baseInvestmentAction(action));
  const showsSecurity = needsSecurity || ACTIONS_OFFERING_SECURITY.has(action);
  // An other expense is nothing but its charges: their editor, or on a host
  // without it the one commission field, is its whole amount.
  const isOtherExpense = action === 'MISC_EXPENSE';
  const showsCharges = chargesEnabled && actionTakesChargeLines(action);
  const showsIncomeCategory = chargesEnabled && actionTakesIncomeCategory(action);

  const incomeCategoryId = value?.incomeCategoryId ?? null;
  const incomeCategoryOptions = buildCategoryPickerOptions(
    categories,
    'investmentIncome',
    (category, label) => ({ value: category.id, label, icon: categoryPickerIcon(category) }),
  );
  // The listed category's name, else the one this line just created, else
  // the one the stored line came with.
  const incomeCategoryName = ((): string => {
    if (!incomeCategoryId) return '';
    const listed = categories.find((c) => c.id === incomeCategoryId);
    if (listed) return listed.name;
    if (createdIncomeCategory?.id === incomeCategoryId) return createdIncomeCategory.name;
    if (loadedInvestment?.incomeCategoryId === incomeCategoryId) {
      return loadedInvestment.incomeCategoryName ?? '';
    }
    return '';
  })();

  return (
    <div className="space-y-2 p-2 bg-gray-50 dark:bg-gray-800 rounded">
      {(brokerageOptions.length > 0 || value?.brokerageAccountId) && (
        <AccountSelect
          options={[
            // Only the account's own linked brokerage is a default to fall back to.
            ...(linkedBrokerageId
              ? []
              : [{ value: '', label: t('investmentSplit.selectBrokerage') }]),
            ...brokerageOptions,
          ]}
          value={brokerageAccountId}
          onChange={(e) =>
            updateField(
              'brokerageAccountId',
              e.target.value && e.target.value !== linkedBrokerageId ? e.target.value : undefined,
            )
          }
          disabled={disabled}
          aria-label={tInvestments('transactionForm.brokerageAccount')}
          className="w-full"
        />
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <Select
          options={EMBEDDED_INVESTMENT_SPLIT_ACTIONS.map((a) => ({
            value: a,
            label: tInvestments(`transactionList.${ACTION_LABEL_KEYS[a]}`),
          }))}
          value={action}
          onChange={(e) => updateField('action', e.target.value as InvestmentAction)}
          disabled={disabled}
          aria-label={t('investmentSplit.ariaAction')}
        />
        {showsSecurity && (
          <Select
            options={[
              {
                value: '',
                label: needsSecurity
                  ? t('investmentSplit.selectSecurity')
                  : t('investmentSplit.optionalSecurity'),
              },
              ...securities
                .filter((s) => s.isActive !== false || s.id === value?.securityId)
                .map((s) => ({
                  value: s.id,
                  label: `${s.symbol} - ${s.name}`,
                })),
            ]}
            value={value?.securityId ?? ''}
            onChange={(e) => updateField('securityId', e.target.value || undefined)}
            disabled={disabled}
            aria-label={t('investmentSplit.ariaSecurity')}
          />
        )}
      </div>
      {needsQtyPrice && (
        <div className={`grid gap-2 ${chargesEnabled ? 'grid-cols-2' : 'grid-cols-3'}`}>
          <NumericInput
            value={quantity || undefined}
            onChange={(v) => updateField('quantity', Number(v ?? 0))}
            decimalPlaces={8}
            min={0}
            disabled={disabled}
            placeholder={t('investmentSplit.quantityPlaceholder')}
          />
          <NumericInput
            value={price || undefined}
            onChange={(v) => updateField('price', Number(v ?? 0))}
            decimalPlaces={6}
            min={0}
            disabled={disabled}
            placeholder={t('investmentSplit.pricePlaceholder')}
            prefix={symbol}
          />
          {!chargesEnabled && (
            <CurrencyInput
              value={commission || undefined}
              onChange={(v) => updateField('commission', Number(v ?? 0))}
              disabled={disabled}
              placeholder={t('investmentSplit.commissionPlaceholder')}
              prefix={symbol}
              allowNegative={false}
            />
          )}
        </div>
      )}
      {isOtherExpense && !chargesEnabled && (
        <CurrencyInput
          value={commission || undefined}
          onChange={(v) => updateField('commission', Number(v ?? 0))}
          disabled={disabled}
          placeholder={t('investmentSplit.expensePlaceholder')}
          aria-label={t('investmentSplit.expensePlaceholder')}
          prefix={symbol}
          allowNegative={false}
        />
      )}
      {!needsQtyPrice && !isOtherExpense && (
        // A distribution's amount is its gross; with fees and taxes the line's
        // cash is that less them.
        <CurrencyInput
          value={price || undefined}
          onChange={(v) => updateField('price', Number(v ?? 0))}
          disabled={disabled}
          placeholder={
            chargesEnabled
              ? t('investmentSplit.grossPlaceholder')
              : t('investmentSplit.amountOnlyPlaceholder')
          }
          aria-label={chargesEnabled ? t('investmentSplit.grossPlaceholder') : undefined}
          prefix={symbol}
          allowNegative={false}
        />
      )}
      {showsIncomeCategory && (
        <Combobox
          aria-label={tInvestments('transactionForm.incomeCategory')}
          placeholder={tInvestments('transactionForm.incomeCategoryPlaceholder')}
          options={incomeCategoryOptions}
          value={incomeCategoryId ?? ''}
          initialDisplayValue={incomeCategoryName}
          onChange={(id) => updateField('incomeCategoryId', id || null)}
          onCreateNew={
            onCreateCategory
              ? async (name) => {
                  const created = await onCreateCategory(name, 'investmentIncome');
                  if (!created) return;
                  setCreatedIncomeCategory(created);
                  latest.current.updateField('incomeCategoryId', created.id);
                }
              : undefined
          }
          allowCustomValue={!!onCreateCategory}
          valueIsId
          usePortal
          disabled={disabled}
        />
      )}
      {showsCharges && (
        <InvestmentChargesEditor
          lines={chargeLines ?? []}
          onChange={updateChargeLines}
          categories={categories}
          onCreateCategory={
            onCreateCategory
              ? async (name) => (await onCreateCategory(name, 'investmentCharge')) ?? null
              : undefined
          }
          currencyCode={securityCurrency}
          disabled={disabled}
          stacked
          offersRemainder={false}
        />
      )}
      {crossCurrency && (
        <div className="space-y-1">
          <NumericInput
            value={effectiveRate}
            onChange={(v) => {
              const incoming = v !== undefined && v > 0 ? v : undefined;
              // The field shows 6dp but a rate -- market-derived OR stored -- can
              // carry up to 10dp, so a blur on the untouched field re-reports the
              // 6dp rounding of it. `NumericInput` suppresses a no-op only when the
              // re-parsed text equals its value, which a display-truncated >6dp
              // rate never does, so the re-report arrives here. Do not turn it into
              // a user edit: that would latch `rateEdited` and stamp the current
              // settlement pair onto a truncated, possibly stale-pair scalar --
              // reopening the #1167 bug class through a no-typing focus+blur. Ignore
              // any incoming value equal to the effective rate at display precision,
              // whether the rate came from the market or from a stored override.
              if (
                incoming !== undefined &&
                roundToDecimals(Number(effectiveRate) || 0, FX_RATE_DISPLAY_DECIMALS) ===
                  roundToDecimals(incoming, FX_RATE_DISPLAY_DECIMALS)
              ) {
                return;
              }
              updateField('exchangeRate', incoming);
            }}
            decimalPlaces={FX_RATE_DISPLAY_DECIMALS}
            min={0}
            disabled={disabled}
            placeholder={t('investmentSplit.ratePlaceholder', {
              from: securityCurrency,
              to: currencyCode,
            })}
            aria-label={t('investmentSplit.ariaRate', {
              from: securityCurrency,
              to: currencyCode,
            })}
          />
          {rateUnresolved ? (
            <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
              {t('investmentSplit.rateUnresolved', {
                from: securityCurrency,
                to: currencyCode,
              })}
            </p>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t(chargesEnabled ? 'investmentSplit.rateHintCharges' : 'investmentSplit.rateHint', {
                from: securityCurrency,
                to: currencyCode,
              })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
