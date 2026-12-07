import { SplitRow } from '@/components/transactions/SplitEditor';
import { OverrideSplit } from '@/types/scheduled-transaction';
import type { Account } from '@/types/account';
import {
  crossCurrencyTransferTarget,
  receivedAmountToSend,
} from '@/components/transactions/split-transfer-currency';

/**
 * Serialize a SplitRow array into the OverrideSplit shape used by both the
 * scheduled-transaction Post and Override APIs. Round-trips the splitKind and
 * embedded investment payload so an investment-kind split survives editing in
 * the post / override dialogs.
 */
export function toOverrideSplits(
  splits: SplitRow[],
  options: {
    /**
     * Each transfer line's received amount to send (`receivedAmountToSend`):
     * only a cross-currency line's, stated against the schedule's currency.
     */
    transferTargetAmountOf?: (split: SplitRow) => number | null | undefined;
  } = {},
): OverrideSplit[] {
  return splits.map((s) => ({
    splitKind: s.splitType,
    // A category line's category, and a transfer line's, of any type, which
    // its linked row holds too (INV-CATEGORY-002); an investment line has none.
    categoryId: s.splitType === 'investment' ? null : (s.categoryId ?? null),
    transferAccountId:
      s.splitType === 'transfer' ? (s.transferAccountId ?? null) : null,
    // The commission alone: an occurrence's dialogs do not edit the lines
    // (docs/specs/investment-charges.md 7.4); the server posts the template's
    // and judges the commission against them.
    investment: s.splitType === 'investment' ? occurrenceInvestment(s.investment) : undefined,
    amount: s.amount,
    transferTargetAmount:
      s.splitType === 'transfer' ? options.transferTargetAmountOf?.(s) : undefined,
    memo: s.memo ?? null,
    // Name the source split so the server decides FX provenance by identity and
    // preserves this split's stable id across the edit (issue #1167 F4).
    sourceSplitId: s.sourceSplitId,
    // The FX rate is a deliberate value for the current settlement pair, so the
    // server stamps that pair instead of re-resolving it as an unidentified legacy
    // row (issue #1167 R8-F2/R9-F2): a genuinely new investment line, or a
    // continuing one whose rate the user actually edited (`exchangeRateEdited`).
    rateExplicit:
      s.splitType === 'investment' &&
      (!s.sourceSplitId || s.exchangeRateEdited === true)
        ? true
        : undefined,
  }));
}

/** An investment line without the template fields a form row may carry. */
function occurrenceInvestment(
  investment: SplitRow['investment'],
): SplitRow['investment'] {
  if (!investment) return investment;
  const { charges: _charges, incomeCategoryId: _incomeCategoryId, ...rest } = investment;
  return rest;
}

/**
 * What an occurrence's dialog sends for a line's received amount: the figure
 * shown on a cross-currency transfer line, `null` when that field is empty
 * (an emptied field asks for the market conversion, and must not be read as
 * "keep the override's figure"), and nothing for every other line.
 */
export function occurrenceReceivedAmount(
  split: SplitRow,
  accounts: Account[],
  scheduleCurrencyCode: string,
  options: {
    /**
     * Send only a figure the user typed or the override already stored, and
     * none for one the editor derived from a rate. The override editor sets
     * it: a figure saved there is used by every later posting of the
     * occurrence, so saving the day's prefill would pin a rate nobody stated.
     * The Post dialog does not: its date is the posting date, and the prefill
     * is what the posting would convert to anyway.
     */
    statedOnly?: boolean;
  } = {},
): number | null | undefined {
  if (!crossCurrencyTransferTarget(split, accounts, scheduleCurrencyCode)) return undefined;
  if (options.statedOnly && split.transferTargetDerived) return null;
  return receivedAmountToSend(split, accounts, scheduleCurrencyCode) ?? null;
}

/**
 * An override's stored lines as the split editor loads them. A line's stated
 * received amount comes with it only while the pair it was stated for is
 * still the pair of the two accounts (INV-SCHEDSPLITFX-002): the server
 * ignores any other at posting, so showing it would promise a figure the
 * posting will not credit. The editor then fills the field from the rate.
 */
export function overrideSplitsForEditing(
  splits: OverrideSplit[],
  accounts: Account[],
  scheduleCurrencyCode: string,
): (OverrideSplit & { id: string })[] {
  return splits.map((split, index) => {
    const {
      transferTargetAmount,
      transferTargetFromCurrency,
      transferTargetToCurrency,
      ...line
    } = split;
    const target = accounts.find((a) => a.id === split.transferAccountId);
    const applies =
      transferTargetAmount !== undefined &&
      transferTargetAmount !== null &&
      transferTargetFromCurrency === scheduleCurrencyCode &&
      !!target &&
      transferTargetToCurrency === target.currencyCode;
    return {
      id: `override-${index}`,
      ...line,
      ...(applies ? { transferTargetAmount, transferTargetFromCurrency } : {}),
    };
  });
}
