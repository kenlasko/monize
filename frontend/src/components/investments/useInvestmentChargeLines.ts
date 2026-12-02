'use client';

import { useState } from 'react';
import type {
  CreateInvestmentTransactionData,
  InvestmentAction,
  InvestmentTransaction,
} from '@/types/investment';
import { actionTakesChargeLines, actionTakesIncomeCategory } from '@/lib/investment-actions';
import { roundToDecimals } from '@/lib/format';
import {
  CHARGE_ENTRY_DECIMALS,
  chargeLinesChanged,
  chargeLinesFromTransaction,
  chargeLinesNeedReview,
  chargeTotals,
  chargesPayload,
  statedChargeLines,
  copiedChargeLines,
  type ChargeLineDraft,
  type ChargeTotals,
} from '@/lib/investment-charges';

type ChargeFields = Pick<CreateInvestmentTransactionData, 'charges' | 'incomeCategoryId'>;

/**
 * What the hook reads of a stored row: a posted investment transaction, or a
 * scheduled trade's template in the same shape (its lines, their sum and its
 * income category).
 */
export type ChargeSource = Pick<InvestmentTransaction, 'charges' | 'commission' | 'incomeCategoryId'>;

export interface InvestmentChargeLinesState {
  lines: ChargeLineDraft[];
  setLines: (lines: ChargeLineDraft[]) => void;
  /** The lines' fees, taxes and sum, as the editor shows them. */
  totals: ChargeTotals;
  /**
   * What the row's arithmetic takes off or adds on: the lines' sum, plus a
   * stored commission no line can state while the lines are as loaded (a
   * negative rebate an import recorded, spec 11.2). Every total, gross and net
   * on screen reads this, so an unedited save sends back the total it loaded.
   */
  commission: number;
  /**
   * The part of `commission` no line states: the stored rebate while the
   * lines are as loaded, else 0. Restating the lines drops it, as the server
   * does.
   */
  rebate: number;
  /**
   * The rebate `lines` would carry once on screen: the stored one when they
   * are the lines as loaded, else 0. For a handler that computes a figure
   * from the lines it is about to write, not the ones it is replacing.
   */
  rebateFor: (lines: readonly ChargeLineDraft[]) => number;
  incomeCategoryId: string | null;
  setIncomeCategoryId: (id: string | null) => void;
  /** Whether the lines or the income category differ from what the form opened with. */
  changed: boolean;
  /**
   * The edited row's lines carry the migration's review marker and nothing on
   * screen restates them yet (`docs/specs/investment-charges.md` section 11.3).
   */
  awaitingReview: boolean;
  /** "Keep it": the lines are restated as they are, which clears the marker on save. */
  markReviewed: () => void;
  /** Replace the lines and the income category with a copy of `source`'s (the history quick-fill). */
  copyFrom: (source: ChargeSource) => void;
  /** The request's `charges` and `incomeCategoryId` for a row saved as `action`. */
  payloadFor: (action: InvestmentAction) => ChargeFields;
}

/**
 * The state behind the investment form's Fees and Taxes editor and its Income
 * Category picker: what the row opened with, what is on screen, and what the
 * request says about them.
 *
 * An edit opens on the row's own lines (a row with a commission and no lines,
 * as one uncategorized Fee line); a duplicate on a copy of its source's; a new
 * entry on none. The request states the lines only when they say something
 * the row does not: an unedited save sends neither `charges` nor `commission`,
 * so the server leaves the lines exactly as they are, review marker included,
 * and a stored figure with more places than a request can state is never
 * rounded by a save that did not touch it (spec 7.2).
 */
export function useInvestmentChargeLines({
  transaction,
  duplicateFrom,
}: {
  transaction?: ChargeSource;
  duplicateFrom?: ChargeSource;
}): InvestmentChargeLinesState {
  const [loaded] = useState<ChargeLineDraft[]>(() =>
    transaction ? chargeLinesFromTransaction(transaction) : [],
  );
  const loadedIncomeCategoryId = transaction?.incomeCategoryId ?? null;
  // What the form opened with: the row's own, a copy of the duplicated row's,
  // or nothing. A form is dirty once the screen differs from it.
  const [initialLines] = useState<ChargeLineDraft[]>(() =>
    transaction ? loaded : duplicateFrom ? copiedChargeLines(duplicateFrom) : [],
  );
  const [initialIncomeCategoryId] = useState<string | null>(() =>
    transaction ? loadedIncomeCategoryId : (duplicateFrom?.incomeCategoryId ?? null),
  );
  const [lines, setLines] = useState<ChargeLineDraft[]>(initialLines);
  const [incomeCategoryId, setIncomeCategoryId] = useState<string | null>(initialIncomeCategoryId);
  const [reviewed, setReviewed] = useState(false);

  // Against the stored row: what the request has to state.
  // What a save states: an empty line the person added and left says nothing.
  const stated = statedChargeLines(lines);
  const linesChanged = reviewed || chargeLinesChanged(loaded, stated);
  const incomeChanged = incomeCategoryId !== loadedIncomeCategoryId;
  const awaitingReview =
    !!transaction && chargeLinesNeedReview(loaded) && !linesChanged;
  // A negative commission (a rebate an import recorded) owns no line, and the
  // row keeps it while its lines are not restated (spec 11.2).
  const storedCommission = Number(transaction?.commission);
  const rebate =
    loaded.length === 0 && Number.isFinite(storedCommission) && storedCommission < 0
      ? storedCommission
      : 0;
  const totals = chargeTotals(lines);
  const activeRebate = linesChanged ? 0 : rebate;
  const commission = roundToDecimals(totals.total + activeRebate, CHARGE_ENTRY_DECIMALS);

  // Against what the form opened with: whether there is anything to lose.
  const dirty =
    reviewed ||
    chargeLinesChanged(initialLines, lines) ||
    incomeCategoryId !== initialIncomeCategoryId;

  const payloadFor = (action: InvestmentAction): ChargeFields => {
    const fields: ChargeFields = {};
    if (actionTakesChargeLines(action)) {
      if (transaction ? linesChanged : stated.length > 0) {
        fields.charges = chargesPayload(stated);
      }
    } else if (transaction?.charges?.length) {
      // A row edited into an action that takes no fees or taxes gives up the
      // ones it held; the server refuses the change otherwise.
      fields.charges = [];
    }
    if (actionTakesIncomeCategory(action)) {
      if (transaction ? incomeChanged : incomeCategoryId !== null) {
        fields.incomeCategoryId = incomeCategoryId;
      }
    } else if (transaction?.incomeCategoryId) {
      fields.incomeCategoryId = null;
    }
    return fields;
  };

  return {
    lines,
    setLines,
    totals,
    commission,
    rebate: activeRebate,
    rebateFor: (next) =>
      reviewed || chargeLinesChanged(loaded, statedChargeLines(next)) ? 0 : rebate,
    incomeCategoryId,
    setIncomeCategoryId,
    changed: dirty,
    awaitingReview,
    markReviewed: () => setReviewed(true),
    copyFrom: (source) => {
      setLines(copiedChargeLines(source));
      setIncomeCategoryId(source.incomeCategoryId ?? null);
    },
    payloadFor,
  };
}
