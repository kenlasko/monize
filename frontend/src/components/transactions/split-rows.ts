import { CreateSplitData, InvestmentSplitDetails } from '@/types/transaction';
import { moneyDecimalsForCurrency, roundMoney, roundToDecimals } from '@/lib/format';
import { isUuid } from '@/lib/uuid';
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  embeddedLineEntryPrice,
} from '@/lib/investment-actions';
import {
  CHARGE_ENTRY_DECIMALS,
  chargeLinesChanged,
  chargeLinesFromTransaction,
  chargeTotals,
  chargesPayload,
  copiedChargeLines,
  statedChargeLines,
  type ChargeLineDraft,
} from '@/lib/investment-charges';
import { linkedBrokerageId } from '@/lib/brokerage-split';
import type { Account } from '@/types/account';
import type { InvestmentAction, InvestmentTransactionCharge } from '@/types/investment';
import type { ScheduledInvestmentCharge } from '@/types/scheduled-transaction';

// A split editor's rows and their conversion to and from the API: the
// serializers every split surface (transactions, scheduled transactions,
// overrides, posting) shares. `SplitEditor` re-exports them.

export type SplitType = 'category' | 'transfer' | 'investment';

export interface SplitRow extends CreateSplitData {
  id: string; // Temporary ID for React keys
  splitType: SplitType;
  // Real user intent (issue #1167 R9-F2): true once the user edits this line's FX
  // rate input, so a re-entered rate on a *continuing* investment line is honoured
  // for the current pair even when its value equals the stale stored one. Reset
  // when the security (and thus the pair) changes. UI-only -- the serializer turns
  // it into `rateExplicit`; it never reaches an ordinary transaction DTO.
  exchangeRateEdited?: boolean;
  // The parent currency `transferTargetAmount` was stated against. UI-only: a
  // figure for another parent currency is stale, so it is neither shown nor
  // sent (`receivedAmountToSend`).
  transferTargetFromCurrency?: string;
  // UI-only: the received amount was derived from a rate by the editor, not
  // typed or loaded (`useSplitTransferFxAutofill`). Never sent.
  transferTargetDerived?: boolean;
  /**
   * What an investment line's figures follow: its amount, so another price,
   * fee or rate re-works the shares, or (absent) its shares, so it re-works
   * the amount (`investment-line-amount.ts`). `stated` once the person entered
   * the amount or changed the price of a line opened with `opened`, which is
   * how an occurrence's dialog opens a stored line. UI-only: never sent.
   */
  amountHeld?: 'opened' | 'stated';
  /**
   * An investment line's fees and taxes as the editor shows them
   * (`docs/specs/investment-charges.md` section 7.4). UI-only: the serializer
   * turns them into the line's `charges` (`investmentSplitPayload`). Read only
   * where the host edits charge lines (the transaction and schedule forms).
   */
  chargeLines?: ChargeLineDraft[];
  /**
   * What a stored investment line opened with, so a save states its lines and
   * income category only when they say something the row does not. UI-only;
   * undefined for a line the person added and for a copied one.
   */
  loadedInvestment?: LoadedInvestmentLine;
}

/** A stored investment line as the split editor opened it. */
export interface LoadedInvestmentLine {
  action: InvestmentAction;
  securityId: string | undefined;
  commission: number;
  lines: ChargeLineDraft[];
  incomeCategoryId: string | null;
  /** The stored income category's name, for the picker before the list answers. */
  incomeCategoryName: string | null;
  /**
   * The split opened with another investment line of the same action and
   * security. The server's carry cannot tell the two rows apart, so the line
   * states its lines and income category on every save, even once the other
   * line is gone.
   */
  sharesCarryKey: boolean;
}

/**
 * The category a split's total is signed by: the first line's, when that line
 * is not a transfer line. A transfer line's category, of any type, says what
 * the transfer is for, never which way the money runs.
 */
export function splitTotalSigningCategoryId(
  splits: readonly Pick<SplitRow, 'splitType' | 'categoryId'>[],
): string | undefined {
  const first = splits[0];
  return first && first.splitType !== 'transfer' ? first.categoryId || undefined : undefined;
}

/**
 * Two new split rows halving `transactionAmount`, at the money precision of
 * the account currency `currencyCode` (four for fiat, a coin's eight), the
 * second taking the rounding so the pair sums to the total.
 */
export function createEmptySplits(
  transactionAmount: number,
  currencyCode?: string | null,
): SplitRow[] {
  const money = moneyDecimalsForCurrency(currencyCode);
  const halfAmount = roundMoney(Number(transactionAmount) / 2, money);
  const otherHalf = roundMoney(Number(transactionAmount) - halfAmount, money);

  return [
    {
      id: `temp-${Date.now()}-1`,
      splitType: 'category',
      categoryId: undefined,
      transferAccountId: undefined,
      amount: halfAmount,
      memo: '',
    },
    {
      id: `temp-${Date.now()}-2`,
      splitType: 'category',
      categoryId: undefined,
      transferAccountId: undefined,
      amount: otherHalf,
      memo: '',
    },
  ];
}

// Convert API splits to SplitRow format. Accepts both transaction splits (with
// `investmentTransaction` relation) and scheduled-transaction splits (with the
// investment payload denormalized as `investment*` columns on the row itself).
// A real server-issued split id is a UUID. A synthetic React key (a
// pre-migration override's `override-N`, or a `temp-...` row the user just
// added) is not, and must never be treated as source identity (issue #1167
// R8-F1) -- it would be rejected by the DTO's `@IsUUID` and could masquerade as
// a persistent id, so it is checked with `isUuid`.
// `options.receivedAmountsIn` is the parent currency of the row being edited:
// a transfer line's received amount is loaded from its counterpart only then,
// tagged with that currency. A duplicate or a quick fill names none, so the
// new row's received amounts come from the rate for its own date rather than
// copying a conversion made on another day.
export function toSplitRows(splits: {
  id?: string;
  kind?: 'category' | 'transfer' | 'investment';
  categoryId?: string | null;
  transferAccountId?: string | null;
  amount: number;
  memo?: string | null;
  tags?: { id: string }[];
  // A transfer line's counterpart: what arrived, in the target's currency.
  linkedTransaction?: { amount: number } | null;
  // An occurrence override line's stated received amount and the parent
  // currency it was stated for (`overrideSplitsForEditing` passes only a
  // figure whose pair still holds).
  transferTargetAmount?: number | null;
  transferTargetFromCurrency?: string | null;
  investmentTransaction?: {
    // The brokerage account the stored row trades in.
    accountId?: string;
    action: string;
    securityId: string | null;
    quantity: number | null;
    price: number | null;
    commission: number;
    totalAmount?: number | null;
    exchangeRate: number;
    charges?: InvestmentTransactionCharge[];
    incomeCategoryId?: string | null;
    incomeCategory?: { id: string; name: string } | null;
  } | null;
  // Scheduled-transaction-split shape
  investmentAction?: string | null;
  investmentBrokerageAccountId?: string | null;
  investmentSecurityId?: string | null;
  investmentQuantity?: number | null;
  investmentPrice?: number | null;
  investmentCommission?: number | null;
  investmentExchangeRate?: number | null;
  investmentExchangeRateFromCurrency?: string | null;
  investmentExchangeRateToCurrency?: string | null;
  // A scheduled investment line's template (docs/specs/investment-charges.md 2.4).
  investmentCharges?: ScheduledInvestmentCharge[];
  investmentIncomeCategoryId?: string | null;
  investmentIncomeCategory?: { id: string; name: string } | null;
  // Override JSON shape
  splitKind?: 'category' | 'transfer' | 'investment';
  investment?: {
    action: string;
    brokerageAccountId?: string | null;
    securityId?: string;
    quantity?: number;
    price?: number;
    commission?: number;
    exchangeRate?: number;
    exchangeRateFromCurrency?: string;
    exchangeRateToCurrency?: string;
  };
}[], options: {
  receivedAmountsIn?: string;
  editing?: boolean;
  /**
   * Open investment lines with their amount held (`SplitRow.amountHeld`): an
   * occurrence's dialogs, where the money is agreed and only the price moves.
   */
  holdInvestmentAmounts?: boolean;
  /**
   * The account the rows' split is on. A line trading in the brokerage linked
   * to it opens naming none (`linkedBrokerageId`), as the server stores a
   * schedule's, so it follows the split to another investment cash account.
   */
  splitAccount?: Pick<Account, 'accountSubType' | 'linkedAccountId'> | null;
} = {}): SplitRow[] {
  const carryKey = (stored: { action: string; securityId: string | null }) =>
    `${stored.action}|${stored.securityId ?? ''}`;
  const storedCarryKeys = splits
    .map((split) => split.investmentTransaction)
    .filter((stored): stored is NonNullable<typeof stored> => !!stored)
    .reduce(
      (counts, stored) => counts.set(carryKey(stored), (counts.get(carryKey(stored)) ?? 0) + 1),
      new Map<string, number>(),
    );
  return splits.map((split, index) => {
    const kind: SplitType =
      split.kind === 'investment' ||
      split.splitKind === 'investment' ||
      split.investmentTransaction ||
      split.investmentAction ||
      split.investment
        ? 'investment'
        : split.transferAccountId
          ? 'transfer'
          : 'category';
    let investment: InvestmentSplitDetails | undefined;
    let chargeLines: ChargeLineDraft[] | undefined;
    let loadedInvestment: LoadedInvestmentLine | undefined;
    if (split.investmentTransaction) {
      const stored = split.investmentTransaction;
      const action = stored.action as InvestmentAction;
      const storedIncomeCategoryId = actionTakesIncomeCategory(action)
        ? (stored.incomeCategoryId ?? null)
        : null;
      // The row's own lines when it is being edited; a copy of them, none
      // marked for review, for a new entry (a duplicate, a quick fill).
      const lineSource = { charges: stored.charges, commission: Number(stored.commission ?? 0) };
      chargeLines = actionTakesChargeLines(action)
        ? options.editing
          ? chargeLinesFromTransaction(lineSource)
          : copiedChargeLines(lineSource)
        : [];
      if (options.editing) {
        loadedInvestment = {
          action,
          securityId: stored.securityId ?? undefined,
          commission: Number(stored.commission ?? 0),
          lines: chargeLines,
          incomeCategoryId: storedIncomeCategoryId,
          incomeCategoryName:
            storedIncomeCategoryId && stored.incomeCategory?.id === storedIncomeCategoryId
              ? stored.incomeCategory.name
              : null,
          sharesCarryKey: (storedCarryKeys.get(carryKey(stored)) ?? 0) > 1,
        };
      }
      investment = {
        action: split.investmentTransaction.action as InvestmentSplitDetails['action'],
        brokerageAccountId:
          split.investmentTransaction.accountId === linkedBrokerageId(options.splitAccount)
            ? undefined
            : split.investmentTransaction.accountId,
        securityId: split.investmentTransaction.securityId ?? undefined,
        quantity: Number(split.investmentTransaction.quantity ?? 0),
        price: embeddedLineEntryPrice({
          ...split.investmentTransaction,
          action: split.investmentTransaction.action as InvestmentAction,
        }),
        commission: Number(split.investmentTransaction.commission ?? 0),
        ...(storedIncomeCategoryId ? { incomeCategoryId: storedIncomeCategoryId } : {}),
        // A persisted rate of null is unknown FX, not 1 (issue #1167 R10-F1):
        // coercing it to 1 lets the server bless a synthetic 1 as the current
        // pair. Preserve undefined so the split carries no rate. A copy (a
        // duplicate, a recent row, a template) carries none either: the stored
        // one answered another day and maybe another account's currency, so the
        // editor asks for its own.
        exchangeRate:
          options.editing && split.investmentTransaction.exchangeRate != null
            ? Number(split.investmentTransaction.exchangeRate)
            : undefined,
      };
    } else if (split.investmentAction) {
      // A scheduled line's template lines and income category, edited by the
      // rules a stored row is (`investmentSplitPayload`). The server carries a
      // line's template by the split it continues (`sourceSplitId`), so no
      // two lines are ambiguous to it.
      const action = split.investmentAction as InvestmentAction;
      const storedIncomeCategoryId = actionTakesIncomeCategory(action)
        ? (split.investmentIncomeCategoryId ?? null)
        : null;
      const lineSource = {
        charges: split.investmentCharges?.map((line) => ({ ...line, needsReview: false })),
        commission: Number(split.investmentCommission ?? 0),
      };
      chargeLines = actionTakesChargeLines(action)
        ? options.editing
          ? chargeLinesFromTransaction(lineSource)
          : copiedChargeLines(lineSource)
        : [];
      if (options.editing) {
        loadedInvestment = {
          action,
          securityId: split.investmentSecurityId ?? undefined,
          commission: lineSource.commission,
          lines: chargeLines,
          incomeCategoryId: storedIncomeCategoryId,
          incomeCategoryName:
            storedIncomeCategoryId && split.investmentIncomeCategory?.id === storedIncomeCategoryId
              ? split.investmentIncomeCategory.name
              : null,
          sharesCarryKey: false,
        };
      }
      investment = {
        ...(storedIncomeCategoryId ? { incomeCategoryId: storedIncomeCategoryId } : {}),
        action: split.investmentAction as InvestmentSplitDetails['action'],
        brokerageAccountId: split.investmentBrokerageAccountId ?? undefined,
        securityId: split.investmentSecurityId ?? undefined,
        quantity: Number(split.investmentQuantity ?? 0),
        price: Number(split.investmentPrice ?? 0),
        commission: Number(split.investmentCommission ?? 0),
        // A persisted scheduled rate of null is unknown FX, not 1 (issue #1167
        // R10-F1): coercing it to 1 lets a cosmetic edit bless a synthetic 1 as
        // the current cross-currency pair. Preserve undefined -- the cross-currency
        // field then resolves the real rate, and a matched null-rate source is not
        // stamped unless the user actually enters one.
        exchangeRate:
          split.investmentExchangeRate != null
            ? Number(split.investmentExchangeRate)
            : undefined,
        // Carry the server-recorded currency pair (issue #1167 F5-1) so a Post
        // that resends this line unchanged lets the server tell a still-valid
        // rate from a since-stale one, rather than trusting the scalar blindly.
        exchangeRateFromCurrency:
          split.investmentExchangeRateFromCurrency ?? undefined,
        exchangeRateToCurrency:
          split.investmentExchangeRateToCurrency ?? undefined,
      };
    } else if (split.investment) {
      investment = {
        action: split.investment.action as InvestmentSplitDetails['action'],
        brokerageAccountId: split.investment.brokerageAccountId ?? undefined,
        securityId: split.investment.securityId,
        quantity: split.investment.quantity,
        price: split.investment.price,
        commission: split.investment.commission,
        exchangeRate: split.investment.exchangeRate,
        exchangeRateFromCurrency: split.investment.exchangeRateFromCurrency,
        exchangeRateToCurrency: split.investment.exchangeRateToCurrency,
      };
    }
    return {
      id: split.id || `temp-${Date.now()}-${index}`,
      // The source split's real id (undefined for a row the user just added), so
      // an edit/post can name it as `sourceSplitId` and the server decides FX
      // provenance by identity (issue #1167 F4). Only a real server id (a UUID)
      // may become source identity: a synthetic React key (a pre-migration
      // override's `override-N`, or a `temp-` row) is UI-only and would be
      // rejected by the DTO's `@IsUUID` and, worse, could masquerade as a
      // persistent id (issue #1167 R8-F1). Anything else stays undefined, which
      // the server reads as "new/unidentified line".
      sourceSplitId: isUuid(split.id) ? split.id : undefined,
      splitType: kind,
      categoryId: split.categoryId || undefined,
      transferAccountId: split.transferAccountId || undefined,
      investment,
      // A copied trade keeps its money, so the split it is part of still adds
      // up, and the rate looked up for its own day re-works its shares.
      ...(split.investmentTransaction && !options.editing
        ? { amountHeld: 'stated' as const }
        : options.holdInvestmentAmounts && kind === 'investment'
          ? { amountHeld: 'opened' as const }
          : {}),
      amount: Number(split.amount),
      // Loaded from the leg it describes, at its stored precision, so an
      // unedited save sends back what arrived rather than re-converting it.
      ...(options.receivedAmountsIn && kind === 'transfer' && split.linkedTransaction
        ? {
            transferTargetAmount: Math.abs(Number(split.linkedTransaction.amount)),
            transferTargetFromCurrency: options.receivedAmountsIn,
          }
        : kind === 'transfer' &&
            split.transferTargetAmount !== undefined &&
            split.transferTargetAmount !== null &&
            split.transferTargetFromCurrency
          ? {
              transferTargetAmount: Number(split.transferTargetAmount),
              transferTargetFromCurrency: split.transferTargetFromCurrency,
            }
          : {}),
      memo: split.memo || '',
      tagIds: split.tags?.map(t => t.id) || [],
      ...(chargeLines ? { chargeLines } : {}),
      ...(loadedInvestment ? { loadedInvestment } : {}),
    };
  });
}

/**
 * Whether an investment line still is the stored row it opened as, with its
 * fees and taxes as they were: the same action and security, and lines equal
 * by value to the ones loaded. Such a line resends the stored commission and
 * no lines, and the server keeps them as they are, categories and review
 * marker included (`docs/specs/investment-charges.md` section 7.2); the
 * line's amount is worked out from that same commission, so the two agree.
 */
export function keepsStoredCharges(
  loaded: LoadedInvestmentLine | undefined,
  investment: Pick<InvestmentSplitDetails, 'action' | 'securityId'>,
  lines: readonly ChargeLineDraft[],
): loaded is LoadedInvestmentLine {
  return (
    !!loaded &&
    loaded.action === investment.action &&
    (loaded.securityId ?? undefined) === (investment.securityId ?? undefined) &&
    !chargeLinesChanged(loaded.lines, statedChargeLines(lines))
  );
}

/**
 * The commission an investment line's amount is worked out from: the stored
 * one while the line keeps its stored charges (`keepsStoredCharges`), else
 * the sum of the lines on screen.
 */
export function investmentLineCommission(
  loaded: LoadedInvestmentLine | undefined,
  investment: Pick<InvestmentSplitDetails, 'action' | 'securityId'>,
  lines: readonly ChargeLineDraft[],
): number {
  return keepsStoredCharges(loaded, investment, lines)
    ? loaded.commission
    : chargeTotals(lines).total;
}

/**
 * An investment line's payload as a save sends it. The UI-only fields never
 * travel. On a surface that edits charge lines (`withCharges`), the line
 * states its fees and taxes and its income category only where they say
 * something the stored row does not, because the server resolves what is
 * omitted against the row the line replaces (`docs/specs/investment-charges.md`
 * section 7.2):
 *
 * - The lines are sent unless the line keeps its stored charges
 *   (`keepsStoredCharges`): when they differ by value from what the line
 *   opened with, or when the line is new, copied, or moved to another action
 *   or security, an empty list included (the server carries a removed row's
 *   lines to a successor of the same security and action, which such a line
 *   must not inherit). The legacy `commission` is left out beside them.
 *   Otherwise the stored commission is resent unchanged.
 * - The income category is sent on an income action unless the line is the
 *   stored row and leaves it as it was, null included, for the same reason.
 * - `restate` sends both whatever they are: for a line that shares its
 *   security and action with another line of the split, or opened sharing
 *   them (`sharesCarryKey`), which the server's carry cannot tell apart.
 *   Lines it cannot restate exactly (a stored commission with more places
 *   than a request carries, or a rebate no line holds) are still resent as
 *   the stored commission, which the line's amount was worked out from.
 *
 * Elsewhere the line states only its `commission`, as it always did.
 */
export function investmentSplitPayload(
  split: Pick<SplitRow, 'investment' | 'chargeLines' | 'loadedInvestment'>,
  withCharges: boolean,
  restate = false,
  // False for a new transaction: no stored row can be carried onto a line,
  // so empty lines and an unset income category are left unsaid (a server
  // of the previous release refuses fields it does not know).
  rowsMayCarry = true,
): InvestmentSplitDetails | undefined {
  if (!split.investment) return undefined;
  const { charges: _charges, incomeCategoryId, ...base } = split.investment;
  if (!withCharges || split.chargeLines === undefined) return base;

  const loaded = split.loadedInvestment;
  const restates = restate || loaded?.sharesCarryKey === true;
  const sameRow =
    !restates &&
    !!loaded &&
    loaded.action === base.action &&
    (loaded.securityId ?? undefined) === (base.securityId ?? undefined);
  const { commission: _commission, ...withoutCommission } = base;

  const chargeFields = ((): Pick<InvestmentSplitDetails, 'charges' | 'commission'> => {
    if (!actionTakesChargeLines(base.action)) return { commission: 0 };
    const stated = statedChargeLines(split.chargeLines);
    // Restated, lines that keep the stored ones must sum to the stored
    // commission the line's amount was worked out from; one they cannot
    // state (more places than a request carries, or a rebate no line holds)
    // is resent instead. At the four places a request states: the server
    // reads that as the stored figure, every place of it (spec 7.2).
    if (
      keepsStoredCharges(loaded, base, stated) &&
      (!restates || chargeTotals(stated).total !== loaded.commission)
    ) {
      return { commission: roundToDecimals(loaded.commission, CHARGE_ENTRY_DECIMALS) };
    }
    // Every other line states its lines, an empty list included: the server
    // carries a removed row's lines to a successor of its security and
    // action, which a new line, or one moved onto another row's, must not
    // inherit.
    if (stated.length === 0 && !rowsMayCarry) return { commission: 0 };
    return { charges: chargesPayload(stated) };
  })();

  // The same for the income category: stated unless the line is the stored
  // row and leaves it as it was.
  const next = incomeCategoryId ?? null;
  const incomeChanged = sameRow
    ? next !== loaded.incomeCategoryId
    : next !== null || rowsMayCarry;
  const incomeFields =
    actionTakesIncomeCategory(base.action) && incomeChanged ? { incomeCategoryId: next } : {};

  return { ...withoutCommission, ...chargeFields, ...incomeFields };
}

// Convert SplitRow to API format (removes temporary id and splitType)
// Convert SplitRow to API format (removes temporary id and splitType).
//
// `includeSourceIdentity` is opt-in and OFF by default: `sourceSplitId` is a
// scheduled-transaction correlation field (issue #1167 F4) that the ordinary
// transaction DTO does not accept, so emitting it there fails validation under
// `forbidNonWhitelisted` (R7-F1). Only the scheduled create/update surface passes
// it true.
//
// `transferTargetAmountOf` gives each line's received amount to send: the
// transaction form passes `receivedAmountToSend` (as the Post and override
// dialogs do through `toOverrideSplits`); the schedule form omits it, so no
// template line carries one and the server converts at the market rate.
//
// `investmentCharges` is the transaction and schedule forms': an investment
// line then states its fees, taxes and income category
// (`investmentSplitPayload`). The Post and override dialogs leave it off and
// send the commission alone (`toOverrideSplits`).
export function toCreateSplitData(
  splits: SplitRow[],
  options: {
    includeSourceIdentity?: boolean;
    transferTargetAmountOf?: (split: SplitRow) => number | undefined;
    investmentCharges?: boolean;
    /**
     * Whether the transaction already exists, so the server may carry a
     * stored investment row onto a line (`investmentSplitPayload`).
     * Defaults to true, the safe answer; a new transaction passes false.
     */
    editing?: boolean;
  } = {},
): CreateSplitData[] {
  // Investment lines the server's carry cannot tell apart: the same security
  // and action twice in one split. Each states its lines and income category.
  const investmentKey = (split: SplitRow) =>
    `${split.investment?.action}|${split.investment?.securityId ?? ''}`;
  const investmentKeyCounts = splits
    .filter((split) => split.splitType === 'investment' && split.investment)
    .reduce(
      (counts, split) => counts.set(investmentKey(split), (counts.get(investmentKey(split)) ?? 0) + 1),
      new Map<string, number>(),
    );
  return splits.map((split) => ({
    splitKind: split.splitType,
    // A category line's category, and a transfer line's of any type, which
    // the row it links holds too (INV-CATEGORY-002); an investment line none.
    categoryId: split.splitType === 'investment' ? undefined : split.categoryId,
    transferAccountId: split.splitType === 'transfer' ? split.transferAccountId : undefined,
    investment:
      split.splitType === 'investment'
        ? investmentSplitPayload(
            split,
            options.investmentCharges === true,
            (investmentKeyCounts.get(investmentKey(split)) ?? 0) > 1,
            options.editing !== false,
          )
        : undefined,
    amount: split.amount,
    transferTargetAmount:
      split.splitType === 'transfer' ? options.transferTargetAmountOf?.(split) : undefined,
    memo: split.memo || undefined,
    tagIds: split.tagIds && split.tagIds.length > 0 ? split.tagIds : undefined,
    // Carry the source split id only for scheduled surfaces that decide FX
    // provenance by identity; undefined for a row the user added.
    sourceSplitId: options.includeSourceIdentity
      ? split.sourceSplitId
      : undefined,
    // The line's FX rate is a deliberate value for the current settlement pair,
    // so the server stamps that pair rather than treating the line as an
    // unidentified legacy row (issue #1167 R8-F2/R9-F2). True for a genuinely new
    // investment line (no source identity), or a continuing one whose rate the
    // user actually edited (`exchangeRateEdited`) -- the latter closes the
    // same-value re-entry edge where the re-typed value equals the stale stored
    // one. Scheduled surfaces only, alongside the source-identity opt-in.
    rateExplicit:
      options.includeSourceIdentity &&
      split.splitType === 'investment' &&
      (!split.sourceSplitId || split.exchangeRateEdited === true)
        ? true
        : undefined,
  }));
}
