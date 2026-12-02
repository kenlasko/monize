'use client';

import { useState } from 'react';
import type {
  CreateInvestmentTransactionData,
  InvestmentAction,
  InvestmentTransaction,
} from '@/types/investment';
import { actionTakesChargeLines, actionTakesIncomeCategory } from '@/lib/investment-actions';
import {
  chargeLinesChanged,
  chargeLinesFromTransaction,
  chargeLinesNeedReview,
  chargeTotals,
  chargesPayload,
  copiedChargeLines,
  type ChargeLineDraft,
  type ChargeTotals,
} from '@/lib/investment-charges';

type ChargeFields = Pick<CreateInvestmentTransactionData, 'charges' | 'incomeCategoryId'>;

export interface InvestmentChargeLinesState {
  lines: ChargeLineDraft[];
  setLines: (lines: ChargeLineDraft[]) => void;
  totals: ChargeTotals;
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
  copyFrom: (source: InvestmentTransaction) => void;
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
  transaction?: InvestmentTransaction;
  duplicateFrom?: InvestmentTransaction;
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
  const linesChanged = reviewed || chargeLinesChanged(loaded, lines);
  const incomeChanged = incomeCategoryId !== loadedIncomeCategoryId;
  const awaitingReview =
    !!transaction && chargeLinesNeedReview(loaded) && !linesChanged;
  // Against what the form opened with: whether there is anything to lose.
  const dirty =
    reviewed ||
    chargeLinesChanged(initialLines, lines) ||
    incomeCategoryId !== initialIncomeCategoryId;

  const payloadFor = (action: InvestmentAction): ChargeFields => {
    const fields: ChargeFields = {};
    if (actionTakesChargeLines(action)) {
      if (transaction ? linesChanged : lines.length > 0) {
        fields.charges = chargesPayload(lines);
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
    totals: chargeTotals(lines),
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
