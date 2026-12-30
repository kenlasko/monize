'use client';

import { useState, useEffect, useMemo, useCallback, useRef, MutableRefObject } from 'react';
import { useTranslations } from 'next-intl';
import { useForm, useWatch, Resolver } from 'react-hook-form';
import '@/lib/zodConfig';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { NumericInput } from '@/components/ui/NumericInput';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { Select } from '@/components/ui/Select';
import { Combobox } from '@/components/ui/Combobox';
import { Modal } from '@/components/ui/Modal';
import { SecurityForm } from '@/components/securities/SecurityForm';
import { securityFormModalProps } from '@/components/securities/security-form-modal';
import {
  BOND_SERIES_ERROR_CODES,
  BondSeriesSelect,
  bondSeriesKind,
  useBondSeriesOptions,
} from './BondSeriesSelect';
import { BondRedemptionInfo } from './BondRedemptionInfo';
import { BondAuctionFinder } from './BondAuctionFinder';
import { BondUnitHint } from './BondUnitHint';
import {
  ExerciseSummary,
  OptionContractsField,
  OptionExpireNote,
  OptionPremiumHint,
} from './OptionTradeFields';
import { OptionStockLegView } from './OptionStockLegView';
import { BasisAdjustmentFields } from './BasisAdjustmentFields';
import { usePositionBasisAt } from './usePositionBasisAt';
import {
  redemptionRequestKey,
  useBondRedemptionSplit,
  type RedemptionSplitRequest,
} from './useBondRedemptionSplit';
import { investmentsApi } from '@/lib/investments';
import {
  LAST_INVESTMENT_TRANSACTION_DATE_KEY,
  getRememberedTransactionDate,
  rememberTransactionDate,
} from '@/lib/lastTransactionDate';
import { Account } from '@/types/account';
import { TransactionStatus } from '@/types/transaction';
import {
  InvestmentAction,
  InvestmentTransaction,
  Security,
  CreateSecurityData,
  Holding,
} from '@/types/investment';
import {
  getCurrencySymbol,
  roundToDecimals,
  roundFxRate,
  FX_RATE_DISPLAY_DECIMALS,
} from '@/lib/format';
import { getErrorCode, getErrorMessage } from '@/lib/errors';
import { offerUnsplitForRefusal } from '@/store/unsplitCashLegStore';
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  baseInvestmentAction,
  cashDistributionGross,
  isBasisAdjustment,
  isOptionEvent,
  OPTION_EVENT_ACTIONS,
  redemptionTotalWithInterest,
  supportsAccruedInterest,
  unreproducedTradeTotal,
} from '@/lib/investment-actions';
import {
  isOptionStockLegAction,
  isOptionStockLegRow,
  isTradedOption,
  isTradedOptionOnlyAction,
  isTradedOptionTrade,
  optionContractSize,
  optionStockLegSummary,
} from '@/lib/option-position';
import { previewBasisAdjustment, type BasisAdjustmentMode } from '@/lib/basis-adjustment';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { storedSplitRatio } from '@/lib/split-ratio';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { useDateFormat } from '@/hooks/useDateFormat';
import { createLogger } from '@/lib/logger';
import { useFormSubmitRef } from '@/hooks/useFormSubmitRef';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { FormActions } from '@/components/ui/FormActions';
import {
  INVESTMENT_TRANSACTION_SUBMIT_MODE_KEY,
  useTransactionSubmitMode,
} from '@/hooks/useTransactionSubmitMode';
import { TRANSACTION_NOTE_MAX_LENGTH } from '@/lib/transaction-note';
import { rowAccountOptions } from './row-account-options';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { useForeignCurrencyLabel } from '@/hooks/useMainAccountName';
import { RecentInvestmentTransactionsPopover } from './RecentInvestmentTransactionsPopover';
import { InvestmentChargesEditor } from './InvestmentChargesEditor';
import { useInvestmentChargeLines } from './useInvestmentChargeLines';
import { useInvestmentCategories } from './useInvestmentCategories';
import { buildCategoryPickerOptions } from '@/lib/categoryUtils';
import { categoryPickerIcon } from '@/components/categories/CategoryPickerIcon';
import {
  chargeTotals,
  statedChargesTotal,
  withRemainderLine,
  withoutRemainderLine,
  type ChargeLineDraft,
} from '@/lib/investment-charges';

const logger = createLogger('InvestmentTxForm');

/**
 * Exported for its own spec. `InvestmentTransactionForm.test.tsx` mocks
 * `zodResolver` away, so nothing in that file exercises a single rule in here;
 * the schema is tested directly instead of through a form that cannot see it.
 */
export const buildInvestmentTransactionSchema = (t: (key: string) => string) => z.object({
  accountId: z.string().min(1, t('validation.accountRequired')),
  // 'TRANSFER' is a UI-only action that creates a TRANSFER_OUT + TRANSFER_IN
  // pair on the backend; it is offered only when creating, not editing.
  action: z.enum([
    'BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'SPLIT',
    'TRANSFER_IN', 'TRANSFER_OUT', 'REINVEST', 'ADD_SHARES', 'REMOVE_SHARES',
    'REINVEST_INTEREST', 'REINVEST_CAPITAL_GAIN_SHORT', 'REINVEST_CAPITAL_GAIN_LONG',
    'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG', 'REDEEM', 'RETURN_OF_CAPITAL',
    'SHORT_SELL', 'BUY_TO_COVER', 'CAPITAL_GAIN_MEDIUM', 'REINVEST_CAPITAL_GAIN_MEDIUM',
    'MISC_INCOME', 'MISC_EXPENSE', 'OPTION_GRANT', 'OPTION_VEST', 'OPTION_EXERCISE',
    'OPTION_EXPIRE', 'BUY_TO_OPEN', 'SELL_TO_CLOSE', 'SELL_TO_OPEN', 'BUY_TO_CLOSE',
    'EXPIRATION', 'EXERCISE', 'ASSIGNMENT', 'ADJUST_COST_BASIS', 'TRANSFER',
  ]),
  transactionDate: z.string().min(1, t('validation.dateRequired')),
  securityId: z.string().optional(),
  // The bond series of a share-moving row of a program-linked security.
  // Undefined is "not chosen" (an acquisition is prefilled from the date); ''
  // is the reader's "determine it" / "oldest first".
  bondInstrumentId: z.string().optional(),
  fundingAccountId: z.string().optional(),
  // EXERCISE and ASSIGNMENT: the investment account the stock settles in. Empty
  // follows `accountId`.
  settlementAccountId: z.string().optional(),
  // EXERCISE and ASSIGNMENT: one commission, carried by the stock row.
  commission: z.coerce.number().min(0).optional(),
  // Destination account for a TRANSFER (the source is `accountId`).
  destinationAccountId: z.string().optional(),
  quantity: z.coerce.number().min(0).optional(),
  price: z.coerce.number().min(0).optional(),
  accruedInterest: z.coerce.number().min(0).optional(),
  exchangeRate: z.coerce.number().gt(0).optional(),
  description: z.string().optional(),
  status: z.nativeEnum(TransactionStatus).default(TransactionStatus.UNRECONCILED),
  // SPLIT-only fields, combined into `quantity` (the ratio) on submit.
  splitNewShares: z.coerce.number().gt(0).optional(),
  splitOldShares: z.coerce.number().gt(0).optional(),
  // ADJUST_COST_BASIS only: the statement's cost basis or the signed change,
  // whichever the mode names; the other is not sent.
  basisAdjustmentMode: z.enum(['target', 'change']).optional(),
  targetCostBasis: z.coerce.number().min(0).optional(),
  basisAdjustment: z.coerce.number().optional(),
}).superRefine((data, ctx) => {
  // An adjustment states one amount: the server refuses none, and a change of
  // zero. A statement may show a cost basis of zero.
  if (isBasisAdjustment(data.action)) {
    if (data.basisAdjustmentMode === 'change') {
      if (!data.basisAdjustment) {
        ctx.addIssue({ code: 'custom', path: ['basisAdjustment'], message: t('validation.basisChangeRequired') });
      }
    } else if (data.targetCostBasis === undefined) {
      ctx.addIssue({ code: 'custom', path: ['targetCostBasis'], message: t('validation.statementBasisRequired') });
    }
    return;
  }
  // An exercise or assignment closes a stated number of contracts; the server
  // would refuse none, and the field says so here instead.
  if (isOptionStockLegAction(data.action) && !(data.quantity !== undefined && data.quantity > 0)) {
    ctx.addIssue({
      code: 'custom',
      path: ['quantity'],
      message: t('validation.contractsRequired'),
    });
    return;
  }
  // An acquisition states what it cost. The backend refuses a BUY or REINVEST
  // priced at zero or left blank on every path that writes one -- a zero-cost
  // purchase is not a concept this application has, and shares that arrived
  // without a cost are ADD_SHARES -- so the field says so here rather than
  // letting the save go out and come back as a generic 400 toast. `price` is
  // shared with actions that legitimately allow zero (a SPLIT's optional new
  // price, the amount-only actions that borrow the field), so the rule is keyed
  // on the action instead of tightened on the field.
  const base = data.action === 'TRANSFER' ? 'TRANSFER' : baseInvestmentAction(data.action);
  if (base !== 'BUY' && base !== 'REINVEST') return;
  if (data.price !== undefined && data.price > 0) return;
  ctx.addIssue({
    code: 'custom',
    path: ['price'],
    message: t('validation.acquisitionPriceRequired'),
  });
});

type InvestmentTransactionFormData = z.infer<ReturnType<typeof buildInvestmentTransactionSchema>>;

interface InvestmentTransactionFormProps {
  accounts: Account[];
  /**
   * Every account, closed ones included, for the funding dropdown (if not
   * provided, uses `accounts`). The form offers a closed one only on a row that
   * names it, so a host never filters them out (issue #3308).
   */
  allAccounts?: Account[];
  transaction?: InvestmentTransaction;
  /**
   * A row to copy into a NEW entry (the register's Duplicate). The form is in
   * create mode: the source row is never written, the date is today and the
   * status starts unreconciled. Ignored when `transaction` is set.
   */
  duplicateFrom?: InvestmentTransaction;
  defaultAccountId?: string;
  /**
   * A security and an action a NEW entry opens on (the holdings' "record an
   * exercise instead"). Read only in create mode, like `defaultAccountId` and
   * `defaultDate`: an edit or a duplicate keeps its row's own.
   */
  defaultSecurityId?: string;
  defaultAction?: InvestmentFormAction;
  /**
   * Opens the option row an exercise or assignment's stock row belongs to, in
   * the host's own edit form. Absent: the read-only stock row offers no link.
   */
  onEditLinked?: (optionRow: InvestmentTransaction) => void;
  /**
   * The day a new trade is filed under, `YYYY-MM-DD`.
   *
   * Read only in create mode, and only when set: the calendar's "New investment
   * transaction on this day" means the day the reader clicked, which is not the
   * date the last entry was filed under. An edit keeps the row's own date, and a
   * form opened anywhere else keeps the remembered one.
   */
  defaultDate?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  onConversionStateChange?: (needsConversion: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
  /**
   * Called after a successful create when the user chose "Create & New": the
   * form has already reset itself for the next entry, so the host keeps the
   * modal open and uses this only to refresh whatever it shows behind. Leave it
   * off and the submit button offers no such option.
   */
  onCreateAndNew?: () => void;
}

/** What the Transaction Type select holds: a stored action, or the create-only 'TRANSFER'. */
type InvestmentFormAction = InvestmentTransactionFormData['action'];

interface InvestmentTransactionFormFieldsProps
  extends InvestmentTransactionFormProps {
  /**
   * Set by the wrapper below; carries the account the entry was filed against
   * and the transaction type it was saved as.
   */
  onCreateAnother?: (accountId: string, action: InvestmentFormAction) => void;
}

/**
 * How a security reads in the Security field and its list: symbol and name,
 * with its currency when that is not the reader's default.
 */
const securityOptionLabel = (
  s: Pick<Security, 'symbol' | 'name' | 'currencyCode'>,
  foreignCurrencyLabel: (label: string, currencyCode: string) => string,
): string => foreignCurrencyLabel(`${s.symbol} - ${s.name}`, s.currencyCode);

/**
 * What a "+ Create" typed into the Security field prefills the new security
 * with: a single word reads as a ticker, anything with a space as its name.
 */
export function securityDefaultsFromTypedText(text: string): Partial<CreateSecurityData> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  return /\s/.test(trimmed) ? { name: trimmed } : { symbol: trimmed.toUpperCase() };
}

// Actions that require a security selection. Transfers (the combined create
// action and the TRANSFER_IN/TRANSFER_OUT edit legs) render their own security
// + quantity + cost fields via `transferMode`, so they're excluded here.
// Every list below is written over base actions and consulted through
// `actionIn`, so a Money-vocabulary refinement (REDEEM, SHORT_SELL,
// BUY_TO_COVER, MISC_INCOME, CAPITAL_GAIN_*, REINVEST_*) behaves exactly as its
// base without each list restating the whole family.
const actionIn = (action: InvestmentAction, list: InvestmentAction[]): boolean =>
  list.includes(baseInvestmentAction(action));

const securityRequiredActions: InvestmentAction[] = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'CAPITAL_GAIN',
  'RETURN_OF_CAPITAL',
  'SPLIT',
  'REINVEST',
  'ADD_SHARES',
  'REMOVE_SHARES',
  // An option event records what happened to one option security.
  ...OPTION_EVENT_ACTIONS,
  // An expiry, an exercise and an assignment close the position in one traded option.
  'EXPIRATION',
  'EXERCISE',
  'ASSIGNMENT',
  // An adjustment corrects what one position cost.
  'ADJUST_COST_BASIS',
];

// Interest may name the security it was paid on, as Microsoft Money does for a
// bond's coupon, and an other expense the security it was paid for. It is
// optional: a row without one stays a plain account-level row.
const optionalSecurityActions: InvestmentAction[] = ['INTEREST', 'MISC_EXPENSE'];

// Actions that require quantity and price
const quantityPriceActions: InvestmentAction[] = ['BUY', 'SELL', 'REINVEST'];

// Actions that only need quantity (no price, no cash effect)
const quantityOnlyActions: InvestmentAction[] = ['ADD_SHARES', 'REMOVE_SHARES'];

// Actions that only need an amount (no quantity/price)
const amountOnlyActions: InvestmentAction[] = ['DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'RETURN_OF_CAPITAL'];

// Actions that can have an external funding account (where funds come from/go
// to). An other expense is paid from one, as a purchase is.
const fundingAccountActions: InvestmentAction[] = ['BUY', 'SELL', 'MISC_EXPENSE'];

// Actions that deposit cash into an account and can target a destination cash
// account other than the brokerage's linked cash account (e.g. a dividend paid
// directly into a chequing account).
const cashDestinationActions: InvestmentAction[] = ['DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'RETURN_OF_CAPITAL'];

// Actions that post a cash transaction against the cash/funding account.
// Only these need exchange rate handling when security and cash currencies differ.
const cashPostingActions: InvestmentAction[] = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'INTEREST',
  'CAPITAL_GAIN',
  'RETURN_OF_CAPITAL',
  'MISC_EXPENSE',
];

/**
 * The SPLIT fields' pre-filled share pair for a stored row: its ratio over one
 * old share, whatever the ratio is. Blank on a row that is not a split, and
 * (with the form's warning) on a split that carries no ratio at all.
 */
function splitSharesDefaults(row: Pick<InvestmentTransaction, 'action' | 'quantity'>): {
  splitNewShares: number | undefined;
  splitOldShares: number | undefined;
} {
  const ratio = row.action === 'SPLIT' ? storedSplitRatio(row.quantity) : null;
  return ratio === null
    ? { splitNewShares: undefined, splitOldShares: undefined }
    : { splitNewShares: ratio, splitOldShares: 1 };
}

/**
 * An adjustment opens on the change it stores, whatever way it was typed: the
 * statement's figure is not kept (`docs/specs/adjust-cost-basis.md`). Any other
 * row leaves a switch to the action on the statement's figure.
 */
function basisAdjustmentDefaults(
  row: Pick<InvestmentTransaction, 'action' | 'basisAdjustment'>,
): {
  basisAdjustmentMode: BasisAdjustmentMode;
  basisAdjustment: number | undefined;
  targetCostBasis: number | undefined;
} {
  return isBasisAdjustment(row.action)
    ? {
        basisAdjustmentMode: 'change',
        basisAdjustment: row.basisAdjustment == null ? undefined : Number(row.basisAdjustment),
        targetCostBasis: undefined,
      }
    : { basisAdjustmentMode: 'target', basisAdjustment: undefined, targetCostBasis: undefined };
}

/**
 * The account a copy takes from a row: its own, or none when that account has
 * since closed, so the person picks where the new entry goes (issue #3308).
 */
function copiedAccountId(source: InvestmentTransaction): string {
  return source.account?.isClosed ? '' : source.accountId;
}

/**
 * What a new entry copies from an existing row, shared by Duplicate and the
 * history button's quick-fill so the two cannot copy different things.
 *
 * Left out on purpose: the account and the date (each caller decides those),
 * the status (a copy starts unreconciled), the exchange rate (it belongs to the
 * source's trade date, so the new date's rate is looked up, INV-FX-001) and the
 * bond series (the form re-derives it from the new date). A transfer leg comes
 * back as the create-only 'TRANSFER', the one way a new transfer is entered.
 */
function copiedFieldsFrom(source: InvestmentTransaction) {
  const isTransferLeg = source.action === 'TRANSFER_IN' || source.action === 'TRANSFER_OUT';
  const amountOnly = actionIn(source.action, amountOnlyActions);
  return {
    action: (isTransferLeg ? 'TRANSFER' : source.action) as InvestmentFormAction,
    securityId: source.securityId || source.security?.id || '',
    // A new entry cannot post to a closed account, so it starts on the default.
    fundingAccountId:
      isTransferLeg || source.fundingAccount?.isClosed ? '' : source.fundingAccountId || '',
    quantity: amountOnly ? undefined : (source.quantity ?? undefined),
    // An amount-only action keeps its gross in the price field. A copy takes
    // its source's fees and taxes as lines of its own
    // (`useInvestmentChargeLines`), so it copies the gross too and deposits
    // what the source did. A negative commission (an imported rebate) is no
    // line and cannot be stated on a new row, so such a copy starts from the
    // deposit.
    price: amountOnly
      ? Number(source.commission) < 0
        ? Math.abs(Number(source.totalAmount) || 0)
        : cashDistributionGross(source)
      : (source.price ?? undefined),
    accruedInterest: supportsAccruedInterest(source.action)
      ? source.accruedInterest
      : undefined,
    description: source.description || '',
    ...splitSharesDefaults(source),
    ...basisAdjustmentDefaults(source),
  };
}

function InvestmentTransactionFormFields({
  accounts,
  allAccounts,
  transaction,
  duplicateFrom: duplicateFromProp,
  defaultAccountId,
  defaultSecurityId,
  defaultAction,
  onEditLinked,
  defaultDate,
  onSuccess,
  onCancel,
  onDirtyChange,
  onConversionStateChange,
  submitRef,
  onCreateAnother,
}: InvestmentTransactionFormFieldsProps) {
  const t = useTranslations('investments');
  const foreignCurrencyLabel = useForeignCurrencyLabel();
  // Status strings are shared with the cash register's form.
  const tStatus = useTranslations('transactions');
  // Embedded inside a split transaction: the parent owns account, date and
  // status; the backend refuses direct changes to them.
  const isEmbedded = !!transaction?.transactionSplitId;
  // Editing wins over duplicating; a duplicate is otherwise a create.
  const duplicateFrom = transaction ? undefined : duplicateFromProp;
  // The row whose security the form opens on, whether edited or copied.
  const initSource = transaction ?? duplicateFrom;
  const actionLabels: Record<InvestmentAction, string> = {
    BUY: t('transactionForm.actionBuy'),
    SELL: t('transactionForm.actionSell'),
    DIVIDEND: t('transactionForm.actionDividend'),
    INTEREST: t('transactionForm.actionInterest'),
    CAPITAL_GAIN: t('transactionForm.actionCapitalGain'),
    SPLIT: t('transactionForm.actionSplit'),
    TRANSFER_IN: t('transactionForm.actionTransferIn'),
    TRANSFER_OUT: t('transactionForm.actionTransferOut'),
    REINVEST: t('transactionForm.actionReinvest'),
    ADD_SHARES: t('transactionForm.actionAddShares'),
    REMOVE_SHARES: t('transactionForm.actionRemoveShares'),
    REINVEST_INTEREST: t('transactionForm.actionReinvestInterest'),
    REINVEST_CAPITAL_GAIN_SHORT: t('transactionForm.actionReinvestCapitalGainShort'),
    REINVEST_CAPITAL_GAIN_MEDIUM: t('transactionForm.actionReinvestCapitalGainMedium'),
    REINVEST_CAPITAL_GAIN_LONG: t('transactionForm.actionReinvestCapitalGainLong'),
    CAPITAL_GAIN_SHORT: t('transactionForm.actionCapitalGainShort'),
    CAPITAL_GAIN_MEDIUM: t('transactionForm.actionCapitalGainMedium'),
    CAPITAL_GAIN_LONG: t('transactionForm.actionCapitalGainLong'),
    REDEEM: t('transactionForm.actionRedeem'),
    SHORT_SELL: t('transactionForm.actionShortSell'),
    BUY_TO_COVER: t('transactionForm.actionBuyToCover'),
    MISC_INCOME: t('transactionForm.actionMiscIncome'),
    RETURN_OF_CAPITAL: t('transactionForm.actionReturnOfCapital'),
    MISC_EXPENSE: t('transactionForm.actionMiscExpense'),
    OPTION_GRANT: t('transactionForm.actionOptionGrant'),
    OPTION_VEST: t('transactionForm.actionOptionVest'),
    OPTION_EXERCISE: t('transactionForm.actionOptionExercise'),
    OPTION_EXPIRE: t('transactionForm.actionOptionExpire'),
    BUY_TO_OPEN: t('transactionForm.actionBuyToOpen'),
    SELL_TO_CLOSE: t('transactionForm.actionSellToClose'),
    SELL_TO_OPEN: t('transactionForm.actionSellToOpen'),
    BUY_TO_CLOSE: t('transactionForm.actionBuyToClose'),
    EXPIRATION: t('transactionForm.actionExpiration'),
    EXERCISE: t('transactionForm.actionExercise'),
    ASSIGNMENT: t('transactionForm.actionAssignment'),
    ADJUST_COST_BASIS: t('transactionForm.actionAdjustCostBasis'),
  };
  const { defaultCurrency, formatCurrency, formatShareQuantity, formatPrice, formatNumber } =
    useNumberFormat();
  const { formatDate } = useDateFormat();
  const userToday = useFinancialToday();
  const [isLoading, setIsLoading] = useState(false);
  // What the submit button does once a *new* transaction has been created.
  // Kept under its own key: entering a batch of trades and entering a batch of
  // everyday transactions are different habits.
  const [submitMode, setSubmitMode] = useTransactionSubmitMode(
    INVESTMENT_TRANSACTION_SUBMIT_MODE_KEY,
  );
  const canCreateAnother = !transaction && !!onCreateAnother;
  // The history button fills a fresh entry; an edit or a duplicate already
  // carries a row of its own, as in the cash form.
  const canQuickFill = !transaction && !duplicateFrom;
  const [showRecentPopover, setShowRecentPopover] = useState(false);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const [securities, setSecurities] = useState<Security[]>([]);
  const [securitiesLoaded, setSecuritiesLoaded] = useState(false);
  // The new-security dialog, opened from the Security field's "+ Create";
  // `null` is closed, otherwise the values the typed text prefills.
  const [newSecurityDefaults, setNewSecurityDefaults] =
    useState<Partial<CreateSecurityData> | null>(null);
  // The server's refusal about the bond series, said under the series select.
  const [bondSeriesError, setBondSeriesError] = useState<string | null>(null);
  // What choosing an auction changed, said under the finder while that series
  // is still the one chosen.
  const [auctionNote, setAuctionNote] = useState<{
    instrumentId: string;
    lines: string[];
  } | null>(null);
  // Holding state replayed up to the SPLIT's transaction date, used for the
  // "Before" line in the holding preview. Null means "no holding history at
  // that date" (don't render the preview).
  const [splitHoldingAt, setSplitHoldingAt] = useState<{
    quantity: number;
    averageCost: number;
  } | null>(null);
  // Current holdings in the TRANSFER source account. Drives the security
  // dropdown (only securities actually held can be transferred) and the
  // cost-per-share prefill + available-quantity check.
  const [transferSourceHoldings, setTransferSourceHoldings] = useState<
    Holding[]
  >([]);
  // When editing a transfer leg, the paired (linked) leg -- so the form can
  // show and edit both the source and destination accounts.
  const [transferLinkedLeg, setTransferLinkedLeg] =
    useState<InvestmentTransaction | null>(null);

  // Filter to only show brokerage accounts (sorted)
  const brokerageAccounts = useMemo(
    () => accounts
      .filter((a) => a.accountSubType === 'INVESTMENT_BROKERAGE')
      .sort((a, b) => a.name.localeCompare(b.name)),
    [accounts]
  );

  // All accounts that can be used as funding source/destination (sorted)
  // Excludes brokerage accounts, cash accounts, asset accounts and crypto
  // wallets (a coin is not the fiat a trade settles in)
  const fundingAccounts = useMemo(
    () => [...(allAccounts || accounts)]
      .filter((a) =>
        a.accountSubType !== 'INVESTMENT_BROKERAGE' &&
        a.accountType !== 'CASH' &&
        a.accountType !== 'ASSET' &&
        a.accountType !== 'CRYPTO'
      )
      .sort((a, b) => a.name.localeCompare(b.name)),
    [allAccounts, accounts]
  );

  // Accounts that can receive cash deposits (dividend, interest, capital gain)
  const cashDestinationAccountsList = useMemo(
    () => [...(allAccounts || accounts)]
      .filter((a) =>
        a.accountType === 'CHEQUING' ||
        a.accountType === 'SAVINGS' ||
        a.accountType === 'CASH' ||
        a.accountSubType === 'INVESTMENT_CASH'
      )
      .sort((a, b) => a.name.localeCompare(b.name)),
    [allAccounts, accounts]
  );

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<InvestmentTransactionFormData>({
    resolver: zodResolver(buildInvestmentTransactionSchema(t)) as Resolver<InvestmentTransactionFormData>,
    defaultValues: transaction
      ? {
          accountId: transaction.accountId,
          action: transaction.action,
          transactionDate: transaction.transactionDate,
          securityId: transaction.securityId || transaction.security?.id || '',
          bondInstrumentId: transaction.bondInstrumentId ?? '',
          fundingAccountId: transaction.fundingAccountId || '',
          // An exercise's settlement account and cash side are the stock row's:
          // they load from it once it arrives (below).
          settlementAccountId: '',
          commission: isOptionStockLegAction(transaction.action)
            ? Number(transaction.commission) || undefined
            : undefined,
          // The destination account for a transfer leg is resolved from the
          // paired (linked) leg once it loads; start empty so the field is
          // known to react-hook-form from the first render.
          destinationAccountId: '',
          quantity: transaction.quantity ?? 0,
          // An amount-only action keeps its amount in the price field: the
          // gross, which is what the server derives the net from by taking the
          // row's charges off it. Loading the stored total (the net) here would
          // take the charges off a second time on the next save.
          price: actionIn(transaction.action, amountOnlyActions)
            ? cashDistributionGross(transaction)
            : (transaction.price ?? 0),
          accruedInterest: transaction.accruedInterest ?? 0,
          exchangeRate: transaction.exchangeRate ?? 1,
          description: transaction.description || '',
          // Rows from a backend that predates the column have no status;
          // absent means "no information", shown as the default.
          status: transaction.status || TransactionStatus.UNRECONCILED,
          ...splitSharesDefaults(transaction),
          ...basisAdjustmentDefaults(transaction),
        }
      : duplicateFrom
        ? {
            ...copiedFieldsFrom(duplicateFrom),
            // A transfer is entered from its source: the OUT leg's account is
            // the source, the IN leg's the destination; the other side is read
            // from the paired leg once it loads.
            accountId: duplicateFrom.action === 'TRANSFER_IN' ? '' : copiedAccountId(duplicateFrom),
            destinationAccountId:
              duplicateFrom.action === 'TRANSFER_IN' ? copiedAccountId(duplicateFrom) : '',
            transactionDate: userToday,
            exchangeRate: undefined,
            status: TransactionStatus.UNRECONCILED,
          }
        : {
            accountId: defaultAccountId || '',
            action: defaultAction ?? 'BUY',
            securityId: defaultSecurityId || undefined,
            settlementAccountId: '',
            commission: undefined,
            transactionDate:
              defaultDate ||
              getRememberedTransactionDate(LAST_INVESTMENT_TRANSACTION_DATE_KEY, userToday),
            fundingAccountId: '',
            destinationAccountId: '',
            quantity: undefined,
            price: undefined,
            exchangeRate: undefined,
            description: '',
            status: TransactionStatus.UNRECONCILED,
            splitNewShares: undefined,
            splitOldShares: undefined,
            basisAdjustmentMode: 'target',
            targetCostBasis: undefined,
            basisAdjustment: undefined,
          },
  });

  // The fees and taxes, the income category and the categories their pickers
  // offer. Kept beside the form's fields rather than in them: a list of lines
  // is not a field, and what the request states about it is decided by value
  // against the row (`useInvestmentChargeLines`).
  const charges = useInvestmentChargeLines({ transaction, duplicateFrom });
  const { categories: categoryList, createCategory } = useInvestmentCategories();
  const chargesTotal = charges.commission;

  // The person replaced a recorded total the form was keeping (`keptTotal`).
  const [totalRestated, setTotalRestated] = useState(false);

  useFormDirtyNotify(isDirty || charges.changed || totalRestated, onDirtyChange);

  const watchedAccountId = useWatch({ control, name: 'accountId' });
  const watchedAction = useWatch({ control, name: 'action' }) as InvestmentAction;
  // 'TRANSFER' is a UI-only action and is not part of InvestmentAction, so it
  // never matches any of the classification arrays below; transfer fields are
  // rendered from this flag instead.
  const isTransfer = (watchedAction as string) === 'TRANSFER';
  // Editing an existing transfer leg (the action is one of the real
  // TRANSFER_IN/OUT values, not the UI-only 'TRANSFER').
  // An imported TRANSFER_IN with no paired leg is one row, not a pair: it is
  // edited and saved like any single transaction, so it can be given a series.
  const isUnpairedTransferIn =
    !!transaction &&
    transaction.action === 'TRANSFER_IN' &&
    !transaction.linkedTransactionId &&
    (watchedAction as string) === 'TRANSFER_IN';
  const isTransferEditing =
    !!transaction &&
    !isUnpairedTransferIn &&
    ((watchedAction as string) === 'TRANSFER_IN' ||
      (watchedAction as string) === 'TRANSFER_OUT');
  // Source-account holdings are relevant both when creating a transfer and when
  // editing one (to validate the available quantity).
  const transferActive = isTransfer || isTransferEditing;
  const watchedSecurityId = useWatch({ control, name: 'securityId' });
  const watchedBondInstrumentId = useWatch({ control, name: 'bondInstrumentId' });
  const watchedDestinationAccountId = useWatch({ control, name: 'destinationAccountId' });
  const watchedFundingAccountId = useWatch({ control, name: 'fundingAccountId' });
  const watchedSettlementAccountId = useWatch({ control, name: 'settlementAccountId' });
  const watchedCommission = Number(useWatch({ control, name: 'commission' })) || 0;
  const watchedQuantity = Number(useWatch({ control, name: 'quantity' })) || 0;
  const watchedPrice = Number(useWatch({ control, name: 'price' })) || 0;
  const watchedAccruedInterest = Number(useWatch({ control, name: 'accruedInterest' })) || 0;
  const watchedExchangeRate = Number(useWatch({ control, name: 'exchangeRate' })) || 0;
  const watchedTransactionDate = useWatch({ control, name: 'transactionDate' });
  const watchedSplitNewShares = Number(useWatch({ control, name: 'splitNewShares' })) || 0;
  const watchedSplitOldShares = Number(useWatch({ control, name: 'splitOldShares' })) || 0;
  // Undefined is "nothing typed", which a cost basis of zero is not.
  const watchedBasisMode = useWatch({ control, name: 'basisAdjustmentMode' }) ?? 'target';
  const watchedTargetBasis = useWatch({ control, name: 'targetCostBasis' });
  const watchedBasisChange = useWatch({ control, name: 'basisAdjustment' });
  const splitRatio =
    watchedSplitOldShares > 0 ? watchedSplitNewShares / watchedSplitOldShares : 0;

  const allAccountsSource = allAccounts || accounts;
  const accountsById = useMemo(
    () => new Map(allAccountsSource.map((a) => [a.id, a])),
    [allAccountsSource],
  );

  // Derive currency from selected account
  const accountCurrency = useMemo(() => {
    if (watchedAccountId) {
      const account =
        accounts.find(a => a.id === watchedAccountId) ?? accountsById.get(watchedAccountId);
      if (account) return account.currencyCode;
    }
    return defaultCurrency;
  }, [watchedAccountId, accounts, accountsById, defaultCurrency]);

  // Resolve the cash account that will actually receive/provide the funds.
  // For BUY/SELL with a funding account override, or for dividend/interest/
  // capital gain with a destination override, that's the chosen account;
  // otherwise it's the brokerage's linked investment cash account.
  // An exercise or assignment posts its cash on the stock row, so from its
  // funding account or else the settlement account's linked cash.
  const cashAccount = useMemo(() => {
    const stockLeg = isOptionStockLegAction(watchedAction);
    if (
      (actionIn(watchedAction, fundingAccountActions) ||
        actionIn(watchedAction, cashDestinationActions) ||
        stockLeg) &&
      watchedFundingAccountId
    ) {
      return allAccountsSource.find((a) => a.id === watchedFundingAccountId) ?? null;
    }
    const brokerageId = stockLeg ? watchedSettlementAccountId || watchedAccountId : watchedAccountId;
    if (brokerageId) {
      const brokerage = allAccountsSource.find((a) => a.id === brokerageId);
      if (brokerage?.linkedAccountId) {
        return (
          allAccountsSource.find((a) => a.id === brokerage.linkedAccountId) ?? null
        );
      }
      return brokerage ?? null;
    }
    return null;
  }, [watchedAccountId, watchedFundingAccountId, watchedSettlementAccountId, watchedAction, allAccountsSource]);

  // A trade embedded in a split settles in the split's own account, which need
  // not be this brokerage's cash half.
  const cashCurrency =
    transaction?.splitParentAccount?.currencyCode ?? cashAccount?.currencyCode ?? accountCurrency;

  // Use security currency when a security is selected, otherwise fall back to account currency
  const transactionCurrency = useMemo(() => {
    if (watchedSecurityId) {
      const security = securities.find(s => s.id === watchedSecurityId);
      if (security) return security.currencyCode;
    }
    return accountCurrency;
  }, [watchedSecurityId, securities, accountCurrency]);
  const originalSecurityId = transaction?.securityId || transaction?.security?.id;
  // The chosen security, from the loaded list or else the opened row's own.
  const optionSecurity:
    | Pick<Security, 'securityType' | 'contractSize' | 'optionRight' | 'strikePrice' | 'underlyingSecurityId'>
    | undefined =
    securities.find((s) => s.id === watchedSecurityId) ??
    (initSource?.security && initSource.security.id === watchedSecurityId
      ? initSource.security
      : undefined);
  // A traded option (not an employee option): offers the option trades and the
  // expiry, and enters its quantity as contracts.
  const onTradedOption = isTradedOption(optionSecurity);
  const contractSize = optionContractSize(optionSecurity);
  // An exercise or assignment: closes contracts and writes a linked stock row.
  const isStockLegAction = isOptionStockLegAction(watchedAction);
  const enterInContracts = onTradedOption && (isTradedOptionTrade(watchedAction) || isStockLegAction);
  const isExpirationAction = watchedAction === 'EXPIRATION';
  // The stock side the entry writes, from the option's right (spec 6.3).
  const stockLegSummary = optionStockLegSummary({
    action: watchedAction,
    right: optionSecurity?.optionRight,
    units: watchedQuantity,
    strike: optionSecurity?.strikePrice,
    commission: watchedCommission,
  });
  const underlyingSecurity = securities.find((x) => x.id === optionSecurity?.underlyingSecurityId);
  const underlyingSymbol = underlyingSecurity?.symbol ?? null;
  // The currency the cash side is figured in: an exercise's stock row trades
  // the underlying at the strike, so its own currency; every other action the
  // security's.
  const settlementCurrency =
    isStockLegAction && underlyingSecurity ? underlyingSecurity.currencyCode : transactionCurrency;
  const bondKindNow = bondSeriesKind(watchedAction);
  const storedBondKind = transaction ? bondSeriesKind(transaction.action) : null;
  // The edited row's own series counts only while the form is still on the row's
  // security and the kind of action it was saved as.
  const storedBondInstrumentId =
    transaction && watchedSecurityId === originalSecurityId && bondKindNow === storedBondKind
      ? (transaction.bondInstrumentId ?? null)
      : null;
  // A program-linked security's share-moving row names the series it acts on.
  const bondSeries = useBondSeriesOptions(
    securities.find((s) => s.id === watchedSecurityId),
    bondKindNow,
    {
      date: watchedTransactionDate,
      accountId: watchedAccountId,
      excludeTransactionId: transaction?.id,
      storedInstrumentId: storedBondInstrumentId,
    },
  );
  const bondProgramIdNow = securities.find((s) => s.id === watchedSecurityId)?.bondProgramId;
  // The reader's pick; '' is the default of the kind: the series the server
  // infers from the date (an acquisition) or the oldest lots (a removal).
  const bondSeriesValue = watchedBondInstrumentId ?? '';
  // A series belongs to one security and one direction: another security, or a
  // switch between acquiring, removing and transferring in, starts the choice
  // again -- even when editing, where only the row's own kind restores its value.
  useEffect(() => {
    setValue(
      'bondInstrumentId',
      transaction && watchedSecurityId === originalSecurityId && bondKindNow === storedBondKind
        ? (transaction.bondInstrumentId ?? '')
        : undefined,
      { shouldDirty: false },
    );
  }, [watchedSecurityId, bondKindNow, storedBondKind, originalSecurityId, transaction, setValue]);
  // A redemption of a program-linked bond: once series, date and quantity are
  // set, the server splits what it pays into returned principal and interest and
  // the form suggests both. A person's own edit of either field stands.
  const priceEditedByPerson = useRef(false);
  const interestEditedByPerson = useRef(false);
  // What the person typed, kept as typed: the redemption refill recomputes from
  // it and never from a price an earlier refill wrote.
  const typedPriceBasis = useRef<{ kind: 'price' | 'total'; value: number } | null>(null);
  const redemptionRequest: RedemptionSplitRequest | null =
    (watchedAction as string) === 'REDEEM' &&
    bondSeries?.kind === 'remove' &&
    watchedSecurityId &&
    watchedAccountId &&
    bondSeriesValue &&
    /^\d{4}-\d{2}-\d{2}$/.test(watchedTransactionDate) &&
    Number.isInteger(watchedQuantity) &&
    watchedQuantity > 0
      ? {
          securityId: watchedSecurityId,
          accountId: watchedAccountId,
          bondInstrumentId: bondSeriesValue,
          date: watchedTransactionDate,
          quantity: watchedQuantity,
          excludeTransactionId: transaction?.id,
        }
      : null;
  const redemption = useBondRedemptionSplit(redemptionRequest);
  // An existing redemption opens with the values it stored; only a change of
  // series, date, account or quantity suggests new ones.
  const openRedemptionKey =
    transaction && transaction.action === 'REDEEM' && transaction.bondInstrumentId
      ? redemptionRequestKey({
          securityId: originalSecurityId ?? '',
          accountId: transaction.accountId,
          bondInstrumentId: transaction.bondInstrumentId,
          date: transaction.transactionDate,
          quantity: Number(transaction.quantity),
          excludeTransactionId: transaction.id,
        })
      : null;
  // The opened row's own answer is suppressed once (it seeds the ref); every
  // later answer, including a return to the opened quantity, fills.
  const lastFilledKey = useRef<string | null>(openRedemptionKey);
  // The charges as last rendered, for an answer that arrives between renders.
  const chargesTotalRef = useRef(chargesTotal);
  useEffect(() => {
    chargesTotalRef.current = chargesTotal;
  });
  useEffect(() => {
    const { key, split } = redemption;
    if (key === null || split === null) return;
    if (key === lastFilledKey.current) return;
    lastFilledKey.current = key;
    if (split.refusal !== null || split.principalReturned === null || split.interest === null) return;
    const quantity = split.quantity;
    if (!priceEditedByPerson.current) {
      setValue('price', roundToDecimals(Number(split.principalReturned) / quantity, 10), {
        shouldDirty: true,
        shouldValidate: true,
      });
    } else if (!interestEditedByPerson.current) {
      // The person fixed the price or the total: the cash they meant stays, so
      // the engine's interest comes out of it and the price follows, instead of
      // the interest being added on top. A typed price means qty x price in cash.
      const basis = typedPriceBasis.current;
      if (!basis) return;
      const commission = chargesTotalRef.current;
      const gross =
        basis.kind === 'price'
          ? quantity * basis.value - Number(split.interest)
          : basis.value - Number(split.interest) + commission;
      if (!(gross > 0)) return;
      setValue('price', roundToDecimals(gross / quantity, 10), { shouldDirty: true, shouldValidate: true });
    }
    if (!interestEditedByPerson.current) {
      setValue('accruedInterest', Number(split.interest), { shouldDirty: true, shouldValidate: true });
    }
  }, [redemption, setValue, getValues]);
  const currencySymbol = getCurrencySymbol(transactionCurrency);
  const cashCurrencySymbol = getCurrencySymbol(cashCurrency);

  // A cost basis adjustment posts no cash, but its row carries the rate that
  // takes the change into the account's currency for a gain reported there.
  const needsConversion =
    (actionIn(watchedAction, cashPostingActions) || isStockLegAction || isBasisAdjustment(watchedAction)) &&
    !!settlementCurrency &&
    !!cashCurrency &&
    settlementCurrency !== cashCurrency;

  // Notify the parent so it can resize the modal to fit the conversion section
  useEffect(() => {
    onConversionStateChange?.(needsConversion);
  }, [needsConversion, onConversionStateChange]);

  // What the quantity, the price and the charges on screen come to
  const computedTotal = useMemo(() => {
    // An other expense is its fees and taxes and nothing else.
    if (watchedAction === 'MISC_EXPENSE') return chargesTotal;
    // An option event and a cost basis adjustment move no cash.
    if (isBasisAdjustment(watchedAction)) return 0;
    if (isOptionEvent(watchedAction) || watchedAction === 'EXPIRATION' || isOptionStockLegAction(watchedAction)) return 0;
    if (actionIn(watchedAction, quantityPriceActions)) {
      const subtotal = roundToDecimals(watchedQuantity * watchedPrice, 4);
      if (baseInvestmentAction(watchedAction) === 'BUY' || baseInvestmentAction(watchedAction) === 'REINVEST') {
        return roundToDecimals(subtotal + chargesTotal, 4);
      }
      const proceeds = roundToDecimals(subtotal - chargesTotal, 4);
      // The accrued interest arrives with the proceeds, so the figure the user
      // approves is what the cash account will actually receive.
      return supportsAccruedInterest(watchedAction)
        ? redemptionTotalWithInterest(proceeds, watchedAccruedInterest)
        : proceeds;
    }
    // An amount-only action: the gross is what the distribution paid, and
    // the total is the net that arrives, the gross less the fees and taxes.
    return roundToDecimals(watchedPrice - chargesTotal, 4);
  }, [
    watchedAction,
    watchedQuantity,
    watchedPrice,
    chargesTotal,
    watchedAccruedInterest,
  ]);

  /**
   * The recorded total of an edited trade that its own quantity, price and
   * charges do not come to (`unreproducedTradeTotal`). It is the fact
   * (INV-TRADE-001), so it stands until the person changes the quantity, the
   * price, the type or the total itself: computing it here instead moved the
   * linked cash by the whole difference on any save (issue #3427). A changed
   * charge moves it by the change alone, and a redemption's interest is added
   * as it is to a computed total, both as the server does
   * (`resolveEditedInvestmentAmounts`).
   */
  const recordedTotal = transaction ? unreproducedTradeTotal(transaction) : null;
  // What the recorded total comes to on screen with these charges, whether or
  // not it is the one in force; `null` once the type or the quantity differs.
  const recordedTotalWith = (chargesOnScreen: number): number | null => {
    if (
      !transaction ||
      recordedTotal === null ||
      watchedAction !== transaction.action ||
      watchedQuantity !== Number(transaction.quantity ?? 0)
    ) {
      return null;
    }
    const moreCharges = chargesOnScreen - Number(transaction.commission ?? 0);
    const kept = roundToDecimals(
      baseInvestmentAction(transaction.action) === 'BUY'
        ? recordedTotal + moreCharges
        : recordedTotal - moreCharges,
      4,
    );
    return supportsAccruedInterest(transaction.action)
      ? redemptionTotalWithInterest(kept, watchedAccruedInterest)
      : kept;
  };
  const keptTotal =
    totalRestated || watchedPrice !== Number(transaction?.price ?? 0)
      ? null
      : recordedTotalWith(chargesTotal);
  const totalAmount = keptTotal ?? computedTotal;
  // Said on screen when the two are a cent or more apart, and only where the
  // row has a price for the other figure to come from.
  const showsKeptTotalNote =
    keptTotal !== null &&
    watchedPrice > 0 &&
    Math.abs(roundToDecimals(keptTotal - computedTotal, 4)) >= 0.01;

  // Editing an exercise or assignment: the settlement account, the cash side
  // and the commission live on the stock row it wrote, so they load from it. The
  // form cannot be saved until they have, or an unedited save would send the
  // defaults and move the stock.
  const needsStockLeg =
    !!transaction && isOptionStockLegAction(transaction.action) && !!transaction.linkedTransactionId;
  const [stockLegRead, setStockLegRead] = useState<'loading' | 'loaded' | 'failed'>('loading');
  // The rate the stock row posted its cash at, which an edit keeps until the
  // pair or the date changes. The option row itself carries no conversion.
  const [stockLegRate, setStockLegRate] = useState<number | null>(null);
  // The stock row itself, for the closed accounts it stores (issue #3308).
  const [stockLeg, setStockLeg] = useState<InvestmentTransaction | null>(null);
  useEffect(() => {
    if (!needsStockLeg || !transaction?.linkedTransactionId) return;
    let cancelled = false;
    investmentsApi
      .getTransaction(transaction.linkedTransactionId)
      .then((leg) => {
        if (cancelled) return;
        setStockLeg(leg);
        setValue('settlementAccountId', leg.accountId);
        setValue('fundingAccountId', leg.fundingAccountId || '');
        const stockCommission = Number(leg.commission);
        if (Number.isFinite(stockCommission) && stockCommission !== 0) {
          setValue('commission', stockCommission);
        }
        const legRate = leg.exchangeRate === null || leg.exchangeRate === undefined ? null : Number(leg.exchangeRate);
        if (legRate !== null && Number.isFinite(legRate) && legRate > 0 && legRate !== 1) {
          setValue('exchangeRate', legRate, { shouldDirty: false });
          setStockLegRate(legRate);
        }
        setStockLegRead('loaded');
      })
      .catch((error) => {
        if (cancelled) return;
        setStockLegRead('failed');
        logger.error('Failed to load the stock row of an option exercise:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [needsStockLeg, transaction?.linkedTransactionId, setValue]);
  const awaitingStockLeg = needsStockLeg && stockLegRead !== 'loaded';

  // Set when the person types the rate (or the converted total it derives
  // from). A typed rate survives a pair or date change; a prefilled one does
  // not, because it answered a different question.
  const rateEditedRef = useRef(false);

  // Editing keeps the stored rate on load. `undefined` until the first run that
  // can ask; then the pair-and-day key the stored rate belongs to, or `null`
  // once it has been left (a different pair or day asks again).
  const keptRateKeyRef = useRef<string | null | undefined>(undefined);
  const hasStoredRate = needsStockLeg
    ? stockLegRate !== null
    : !!transaction && !!transaction.exchangeRate && transaction.exchangeRate !== 1;

  // When the currencies match there is nothing to convert: keep the rate at 1
  // so the backend falls back cleanly.
  //
  // Wait until securities have loaded before running: otherwise, when editing
  // an existing cross-currency transaction, the security isn't in the list
  // yet so transactionCurrency falls back to the account currency, making
  // needsConversion transiently false. Without this guard we'd clobber the
  // stored exchangeRate to 1 here.
  useEffect(() => {
    if (!securitiesLoaded || needsConversion) return;
    if (watchedExchangeRate !== 1) {
      setValue('exchangeRate', 1, { shouldDirty: false });
    }
    rateEditedRef.current = false;
  }, [securitiesLoaded, needsConversion, watchedExchangeRate, setValue]);

  // Prefill the exchange rate with the rate for the TRADE DATE (INV-FX-001),
  // never the latest: a BUY dated 2025-01-02 entered today commits the 2025-01-02
  // rate. Keyed on pair and date, so a date change asks again unless the person
  // typed a rate. The answer is adopted only while its key is still the current
  // one (the cleanup cancels a superseded request), and a null answer or a failed
  // request leaves the field unresolved -- 0, which blocks the commit -- rather
  // than falling back to the latest rate.
  useEffect(() => {
    if (!securitiesLoaded || !needsConversion) return;
    // An edited exercise's rate is on its stock row: wait for it.
    if (awaitingStockLeg) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(watchedTransactionDate)) return;
    if (rateEditedRef.current) return;
    const rateKey = `${settlementCurrency}->${cashCurrency}@${watchedTransactionDate}`;
    if (keptRateKeyRef.current === undefined) {
      keptRateKeyRef.current = hasStoredRate ? rateKey : null;
    }
    if (keptRateKeyRef.current === rateKey) return;
    keptRateKeyRef.current = null;
    let cancelled = false;
    // The old answer belonged to another pair or day; do not leave it standing
    // while the new one is in flight.
    setValue('exchangeRate', 0, { shouldDirty: false });
    exchangeRatesApi
      .getRateForDate(settlementCurrency, cashCurrency, watchedTransactionDate)
      .then((rate) => {
        if (cancelled || rateEditedRef.current) return;
        if (rate && rate > 0) {
          // Rates are NUMERIC(20,10) and every conversion multiplies at that
          // precision; six is what the field *shows*.
          setValue('exchangeRate', roundFxRate(rate), { shouldDirty: false });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error('Failed to load the exchange rate for the trade date:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [
    securitiesLoaded,
    needsConversion,
    awaitingStockLeg,
    settlementCurrency,
    cashCurrency,
    watchedTransactionDate,
    hasStoredRate,
    setValue,
  ]);

  // What the cash side comes to in the settlement currency: an exercise's is the
  // stock row's (the strike times the units, with the commission), unknown while
  // the strike or the right is.
  const conversionBase = isStockLegAction
    ? stockLegSummary.cash === null
      ? null
      : Math.abs(stockLegSummary.cash)
    : totalAmount;

  /**
   * The cash movement this trade will post, or `null` when the currencies differ
   * and no rate has been resolved.
   *
   * `|| 1` used to stand in for the missing rate, so the preview showed
   * 10 x 100.00 USD as 1,000.00 CAD while the request omitted `exchangeRate`
   * entirely and the server resolved its own dated or latest rate -- persisting
   * 1,350.00 CAD against a preview the user had just confirmed. An unresolved
   * rate is not a rate of one; it is a reason not to commit.
   */
  const convertedAmount = useMemo(() => {
    if (!needsConversion) return totalAmount;
    if (!watchedExchangeRate || watchedExchangeRate <= 0) return null;
    if (conversionBase === null) return null;
    return roundToDecimals(conversionBase * watchedExchangeRate, 4);
  }, [needsConversion, totalAmount, conversionBase, watchedExchangeRate]);

  /** True when the cash leg cannot be priced, so the trade must not be posted. */
  const conversionUnresolved = needsConversion && !(watchedExchangeRate > 0);

  /**
   * The total the row will STORE, which is not always the total on screen: a
   * redemption's proceeds are shown with the accrued interest that arrives
   * with them, and `total_amount` is proceeds (the interest is its own linked
   * row).
   */
  const storedTotalAmount = useMemo(
    () =>
      supportsAccruedInterest(watchedAction)
        ? roundToDecimals(totalAmount - watchedAccruedInterest, 4)
        : totalAmount,
    [watchedAction, totalAmount, watchedAccruedInterest],
  );

  /**
   * The user typed the total, so the total is the fact (INV-TRADE-001).
   *
   * When the person typed the price as well, quantity x price is what the
   * shares cost and the remainder is a charge, the way a broker's confirmation
   * reads (#2267): 10 x 100 for a total of 1,005 is a 5 fee, not a price of
   * 100.50. What the person's own fees and taxes do not account for is held by
   * one Fee line the form writes itself (`docs/specs/investment-charges.md`
   * section 5.2): created, resized as the total changes, and removed when the
   * remainder reaches zero. A line the person typed is never changed, and the
   * typed price is kept as typed, so a keystroke that passed through a smaller
   * total does not lose it.
   *
   * Otherwise (no typed price, a total the person's lines already exceed, or
   * a redemption whose total carries the engine's accrued interest) the price
   * follows the total, net of the person's own lines -- the inverse of the
   * `totalAmount` memo above, at the price column's own ten decimals.
   *
   * Nothing to derive without shares to divide by, and a total smaller than
   * the charges would imply a negative price, which is not a price; both leave
   * the fields as they are rather than writing a figure nobody meant.
   */
  const handleTotalAmountChange = (value: number | undefined) => {
    if (value === undefined || value === null) return;
    if (!watchedQuantity) return;
    // The recorded total, handed back as it is.
    if (keptTotal !== null && value === keptTotal) return;
    const base = baseInvestmentAction(watchedAction);
    const buySide = base === 'BUY' || base === 'REINVEST';
    const basis = typedPriceBasis.current;
    const typedPrice =
      basis?.kind === 'price' && basis.value > 0 && !supportsAccruedInterest(watchedAction)
        ? basis.value
        : null;
    // The person's own lines. A stored rebate (a negative commission an import
    // recorded, which no line states) stays in the arithmetic only while the
    // lines are as loaded: writing a remainder line restates them and drops
    // it, as the server does (spec 11.2).
    const stated = statedChargesTotal(charges.lines);
    // The lines once the form's remainder line is gone, and the rebate they
    // carry then: a remainder line on screen hides a rebate its removal
    // brings back.
    const personLines = withoutRemainderLine(charges.lines);
    const rebateWithout = charges.rebateFor(personLines);
    if (typedPrice !== null) {
      const subtotal = roundToDecimals(watchedQuantity * typedPrice, 4);
      const remainder = roundToDecimals(
        (buySide ? value - subtotal : subtotal - value) - stated,
        4,
      );
      if (remainder > 0 || (remainder === 0 && rebateWithout === 0)) {
        if (watchedPrice !== typedPrice) {
          setValue('price', typedPrice, { shouldDirty: true, shouldValidate: true });
        }
        charges.setLines(withRemainderLine(charges.lines, remainder));
        setTotalRestated(true);
        return;
      }
    }
    // With no remainder line left, the charges are the person's lines plus a
    // rebate the untouched lines still carry.
    const charged = roundToDecimals(stated + rebateWithout, 4);
    // Typed back to the recorded total: the field reports every keystroke, so
    // the ones before this derived a price from a total on its way here. The
    // row is as it was opened, its own price included.
    if (typedPrice === null && value === recordedTotalWith(charged)) {
      charges.setLines(personLines);
      priceEditedByPerson.current = false;
      typedPriceBasis.current = null;
      setTotalRestated(false);
      setValue('price', transaction?.price ?? 0, { shouldDirty: true, shouldValidate: true });
      return;
    }
    const proceeds = supportsAccruedInterest(watchedAction)
      ? value - watchedAccruedInterest
      : value;
    const gross = buySide ? proceeds - charged : proceeds + charged;
    if (!(gross > 0)) return;
    setTotalRestated(true);
    charges.setLines(personLines);
    priceEditedByPerson.current = true;
    if (typedPrice === null) typedPriceBasis.current = { kind: 'total', value };
    setValue('price', roundToDecimals(gross / watchedQuantity, 10), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  /**
   * Which of a cash distribution's two figures the person typed last: the
   * gross (the amount field) or the net (the summary's Net deposited). The
   * other follows the charges (spec 5.2): with the gross fixed the net is the
   * gross less the charges; with the net fixed the gross is the net plus them.
   */
  const distributionAnchor = useRef<'gross' | 'net'>('gross');

  /** Replace the lines, keeping a typed net where it was. */
  const applyChargeLines = (next: ChargeLineDraft[]) => {
    if (actionIn(watchedAction, amountOnlyActions) && distributionAnchor.current === 'net') {
      const net = roundToDecimals(watchedPrice - chargesTotal, 4);
      // What `next` will take off once on screen, a rebate it brings back
      // included (lines returned to as loaded carry the stored rebate again).
      const nextCharges = chargeTotals(next).total + charges.rebateFor(next);
      setValue('price', roundToDecimals(net + nextCharges, 4), {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
    charges.setLines(next);
  };

  /**
   * The person typed the net a distribution deposited: the gross follows. A
   * negative net is not a deposit; the field shows one only while the charges
   * exceed the gross, and leaving it must not rewrite the gross.
   */
  const handleNetAmountChange = (value: number | undefined) => {
    if (value === undefined || value === null || value < 0) return;
    distributionAnchor.current = 'net';
    setValue('price', roundToDecimals(value + chargesTotal, 4), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const handleConvertedAmountChange = (value: number | undefined) => {
    // Nothing to derive a rate from without a positive total; a negative one
    // (charges above a distribution's gross) clamps to zero on blur.
    if (!needsConversion || conversionBase === null || conversionBase <= 0) return;
    if (value === undefined || value === null) return;
    const newRate = roundToDecimals(value / conversionBase, 10);
    rateEditedRef.current = true;
    setValue('exchangeRate', newRate, { shouldDirty: true, shouldValidate: true });
  };

  // Load securities — ensure the transaction's security is included even if inactive
  useEffect(() => {
    const loadSecurities = async () => {
      try {
        const data = await investmentsApi.getSecurities();
        if (initSource?.security && !data.some((s) => s.id === initSource.security!.id)) {
          data.push(initSource.security);
        }
        setSecurities(data);
      } catch (error) {
        logger.error('Failed to load securities:', error);
      } finally {
        setSecuritiesLoaded(true);
      }
    };
    loadSecurities();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Mirror the new/old-shares ratio into the underlying `quantity` field that
  // gets posted to the API. Done as an effect so manual edits to either input
  // immediately update the value the form will submit.
  useEffect(() => {
    if (watchedAction !== 'SPLIT') return;
    if (!Number.isFinite(splitRatio) || splitRatio <= 0) return;
    setValue('quantity', splitRatio, { shouldDirty: true, shouldValidate: false });
  }, [watchedAction, splitRatio, setValue]);

  // A new entry that named an option action and then moved to a security that
  // is not a traded option falls back to the plain action it refines, so the
  // picker never holds a choice it does not offer. An edit keeps its row's own.
  useEffect(() => {
    if (transaction || !securitiesLoaded || !watchedSecurityId) return;
    if (!isTradedOptionOnlyAction(watchedAction)) return;
    if (isTradedOption(optionSecurity)) return;
    setValue('action', isTradedOptionTrade(watchedAction) ? baseInvestmentAction(watchedAction) : 'BUY', {
      shouldDirty: true,
    });
  }, [transaction, securitiesLoaded, watchedSecurityId, watchedAction, optionSecurity, setValue]);

  // Clear a stale fundingAccountId when switching to an action that doesn't
  // accept one, so the value doesn't silently carry over to a hidden field.
  useEffect(() => {
    if (
      !actionIn(watchedAction, fundingAccountActions) &&
      !actionIn(watchedAction, cashDestinationActions) &&
      !isOptionStockLegAction(watchedAction) &&
      watchedFundingAccountId
    ) {
      setValue('fundingAccountId', '', { shouldDirty: false });
    }
  }, [watchedAction, watchedFundingAccountId, setValue]);

  // Pull the holding state as it was just before this split's transaction
  // date, so the preview's "Before" reflects what the user actually held at
  // that point in time -- not the live holdings (which already include this
  // split and any subsequent activity). Re-fetched whenever the inputs that
  // would change the answer change, and dropped (during render, not in the
  // effect) once there is no split to preview.
  const splitHoldingWanted =
    watchedAction === 'SPLIT' &&
    !!watchedAccountId &&
    !!watchedSecurityId &&
    !!watchedTransactionDate;
  if (!splitHoldingWanted && splitHoldingAt !== null) {
    setSplitHoldingAt(null);
  }
  useEffect(() => {
    if (
      watchedAction !== 'SPLIT' ||
      !watchedAccountId ||
      !watchedSecurityId ||
      !watchedTransactionDate
    ) {
      return;
    }
    let cancelled = false;
    investmentsApi
      .getHoldingAt({
        accountId: watchedAccountId,
        securityId: watchedSecurityId,
        asOfDate: watchedTransactionDate,
        excludeTransactionId: transaction?.id,
      })
      .then((data) => {
        if (!cancelled) setSplitHoldingAt(data);
      })
      .catch((error) => {
        if (!cancelled) {
          setSplitHoldingAt(null);
          logger.error('Failed to load as-of holdings:', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    watchedAction,
    watchedAccountId,
    watchedSecurityId,
    watchedTransactionDate,
    transaction?.id,
  ]);

  // An adjustment is judged against what the position cost just before it, so
  // the form reads that figure from the server, at the entry's own place.
  const isBasisAdjustmentAction = isBasisAdjustment(watchedAction);
  const positionBasis = usePositionBasisAt(
    isBasisAdjustmentAction &&
      watchedAccountId &&
      watchedSecurityId &&
      /^\d{4}-\d{2}-\d{2}$/.test(watchedTransactionDate)
      ? {
          accountId: watchedAccountId,
          securityId: watchedSecurityId,
          date: watchedTransactionDate,
          transactionId: transaction?.id,
        }
      : null,
  );
  const basisPreview = positionBasis.position
    ? previewBasisAdjustment(positionBasis.position, {
        mode: watchedBasisMode,
        target: watchedTargetBasis,
        change: watchedBasisChange,
      })
    : null;
  /** Switch how the amount is stated, carrying the figure across where the basis is known. */
  const handleBasisModeChange = (mode: BasisAdjustmentMode) => {
    if (mode === watchedBasisMode) return;
    const typed = watchedBasisMode === 'target' ? watchedTargetBasis : watchedBasisChange;
    if (basisPreview && typed !== undefined) {
      if (mode === 'change') {
        setValue('basisAdjustment', basisPreview.change ?? undefined, { shouldDirty: true });
      } else {
        setValue('targetCostBasis', basisPreview.after ?? undefined, { shouldDirty: true });
      }
    }
    setValue('basisAdjustmentMode', mode, { shouldDirty: true });
  };

  // For a TRANSFER, load the source account's current holdings. Only securities
  // actually held there can be transferred, and each holding carries the
  // average cost we use to prefill the cost-per-share. Cleared during render,
  // not in the effect, once there is no transfer source to read.
  if ((!transferActive || !watchedAccountId) && transferSourceHoldings.length > 0) {
    setTransferSourceHoldings([]);
  }
  useEffect(() => {
    if (!transferActive || !watchedAccountId) {
      return;
    }
    let cancelled = false;
    investmentsApi
      .getHoldings(watchedAccountId)
      .then((data) => {
        if (!cancelled) setTransferSourceHoldings(data);
      })
      .catch((error) => {
        if (!cancelled) {
          setTransferSourceHoldings([]);
          logger.error('Failed to load source holdings for transfer:', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [transferActive, watchedAccountId]);

  // When editing a transfer leg, load the paired leg so both the source and
  // destination accounts can be shown. The form's `accountId` always holds the
  // source (TRANSFER_OUT) account and `destinationAccountId` the destination
  // (TRANSFER_IN) account, regardless of which leg was opened. Cleared during
  // render, not in the effect, when the row being edited has no paired leg.
  const hasLinkedLeg =
    !!transaction &&
    (transaction.action === 'TRANSFER_IN' || transaction.action === 'TRANSFER_OUT') &&
    !!transaction.linkedTransactionId;
  if (!hasLinkedLeg && transferLinkedLeg !== null) {
    setTransferLinkedLeg(null);
  }
  useEffect(() => {
    const action = transaction?.action;
    if (
      !transaction ||
      (action !== 'TRANSFER_IN' && action !== 'TRANSFER_OUT') ||
      !transaction.linkedTransactionId
    ) {
      return;
    }
    let cancelled = false;
    investmentsApi
      .getTransaction(transaction.linkedTransactionId)
      .then((linked) => {
        if (cancelled) return;
        setTransferLinkedLeg(linked);
        const sourceId =
          action === 'TRANSFER_OUT' ? transaction.accountId : linked.accountId;
        const destId =
          action === 'TRANSFER_OUT' ? linked.accountId : transaction.accountId;
        setValue('accountId', sourceId);
        setValue('destinationAccountId', destId);
      })
      .catch((error) => {
        if (!cancelled) {
          setTransferLinkedLeg(null);
          logger.error('Failed to load linked transfer leg:', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [transaction, setValue]);

  // Prefill the cost-per-share from the selected source holding's average cost
  // so the original cost basis carries to the destination. Re-runs when the
  // selected security (or the loaded holdings) change; manual edits persist
  // until then.
  const selectedTransferHolding = useMemo(
    () =>
      transferActive && watchedSecurityId
        ? transferSourceHoldings.find((h) => h.securityId === watchedSecurityId)
        : undefined,
    [transferActive, watchedSecurityId, transferSourceHoldings],
  );
  useEffect(() => {
    // Only prefill the cost on a new transfer. When editing, the leg already
    // carries its own cost basis and must not be reset to the current average.
    if (!isTransfer || !selectedTransferHolding) return;
    setValue(
      'price',
      roundToDecimals(Number(selectedTransferHolding.averageCost) || 0, 6),
      { shouldValidate: true },
    );
  }, [isTransfer, selectedTransferHolding, setValue]);

  // Securities available to transfer: only those currently held in the source
  // account. Use the same presence threshold the portfolio/holdings views use
  // (|qty| >= 0.0001) so the list matches what the account actually shows --
  // zero and tiny residual positions left by sells/splits/imports are excluded.
  const transferSecurityOptions = useMemo(
    () =>
      transferSourceHoldings
        .filter((h) => Number(h.quantity) >= 0.0001 && h.security)
        .map((h) => ({
          value: h.securityId,
          label: securityOptionLabel(h.security, foreignCurrencyLabel),
        })),
    [transferSourceHoldings, foreignCurrencyLabel],
  );

  // Re-sync form values when editing (or duplicating) and securities are loaded
  useEffect(() => {
    if (initSource && securities.length > 0) {
      const securityId = initSource.securityId || initSource.security?.id;
      if (securityId) {
        setValue('securityId', securityId);
      }
    }
  }, [initSource, securities, setValue]);

  // A duplicated transfer leg names one side of the pair; the other side is
  // the paired leg's account. Read once, into whichever side the copy lacks.
  useEffect(() => {
    if (
      !duplicateFrom?.linkedTransactionId ||
      (duplicateFrom.action !== 'TRANSFER_IN' && duplicateFrom.action !== 'TRANSFER_OUT')
    ) {
      return;
    }
    let cancelled = false;
    investmentsApi
      .getTransaction(duplicateFrom.linkedTransactionId)
      .then((linked) => {
        if (cancelled) return;
        setValue(
          duplicateFrom.action === 'TRANSFER_OUT' ? 'destinationAccountId' : 'accountId',
          copiedAccountId(linked),
        );
      })
      .catch((error) => {
        if (!cancelled) logger.error('Failed to load the duplicated transfer\'s paired leg:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [duplicateFrom, setValue]);

  /**
   * Fill the entry from a row picked in the history popover beside the
   * account, as the cash form's history does: the row's action, security,
   * amounts, funding account and memo; never the account or the date on
   * screen, which are the entry's own (the account is what the list was
   * scoped to, and the source row's date is when THAT trade happened). Only
   * an empty account is filled, from the picked row. Status
   * starts unreconciled. A transfer leg becomes a new Transfer from the
   * account on screen, its destination left to choose.
   */
  const selectedSecurity = securities.find((s) => s.id === watchedSecurityId);
  const selectedSecurityLabel = selectedSecurity
    ? securityOptionLabel(selectedSecurity, foreignCurrencyLabel)
    : undefined;

  const handleQuickFill = (source: InvestmentTransaction) => {
    const copied = copiedFieldsFrom(source);
    if (source.security && !securities.some((s) => s.id === source.security!.id)) {
      setSecurities((prev) => [...prev, source.security!]);
    }
    const dirty = { shouldDirty: true, shouldValidate: true } as const;
    // With no account chosen the list spans every account, so the picked row
    // names one; a transfer's IN leg names the destination, not the source.
    if (!getValues('accountId') && source.action !== 'TRANSFER_IN') {
      setValue('accountId', copiedAccountId(source), dirty);
    }
    setValue('action', copied.action, dirty);
    setValue('securityId', copied.securityId, dirty);
    setValue('fundingAccountId', copied.fundingAccountId, { shouldDirty: true });
    setValue('quantity', copied.quantity, dirty);
    setValue('price', copied.price, dirty);
    charges.copyFrom(source);
    setValue('accruedInterest', copied.accruedInterest, dirty);
    setValue('splitNewShares', copied.splitNewShares, dirty);
    setValue('splitOldShares', copied.splitOldShares, dirty);
    setValue('basisAdjustmentMode', copied.basisAdjustmentMode, { shouldDirty: true });
    setValue('basisAdjustment', copied.basisAdjustment, { shouldDirty: true });
    setValue('targetCostBasis', copied.targetCostBasis, { shouldDirty: true });
    setValue('description', copied.description, { shouldDirty: true });
    setValue('status', TransactionStatus.UNRECONCILED, { shouldDirty: true });
    // What the person had typed belonged to the entry being replaced, the
    // exchange rate included: the new row's pair and date are looked up again.
    rateEditedRef.current = false;
    priceEditedByPerson.current = false;
    interestEditedByPerson.current = false;
    typedPriceBasis.current = null;
    distributionAnchor.current = 'gross';
  };

  const handleSecurityCreated = async (data: CreateSecurityData) => {
    try {
      const created = await investmentsApi.createSecurity(data);
      setSecurities((prev) => [...prev, created]);
      setValue('securityId', created.id, { shouldDirty: true, shouldValidate: true });
      setNewSecurityDefaults(null);
      toast.success(t('transactionForm.toastSecurityCreated'));
    } catch (error) {
      toast.error(getErrorMessage(error, t('transactionForm.toastSecurityCreateFailed')));
      throw error;
    }
  };

  // The two behaviours the create button can carry. Order is fixed: 'close'
  // first, because it is what the button did before this choice existed.
  const submitOptions = [
    {
      id: 'close',
      label: isTransfer
        ? t('transactionForm.submitTransfer')
        : t('transactionForm.submitCreate'),
      description: t('transactionForm.submitCreateDescription'),
    },
    {
      id: 'new',
      label: isTransfer
        ? t('transactionForm.submitTransferAndNew')
        : t('transactionForm.submitCreateAndNew'),
      description: t('transactionForm.submitCreateAndNewDescription'),
    },
  ];

  /**
   * Hand back to the host after a successful *create*. With "Create & New"
   * selected the form restarts in place (the wrapper remounts it, pre-filled
   * with this account, the transaction type and the date just used) and the
   * modal stays open;
   * otherwise this is the ordinary `onSuccess` that closes it.
   */
  const finishAfterCreate = (accountId: string, action: InvestmentFormAction) => {
    if (canCreateAnother && submitMode === 'new') {
      onCreateAnother?.(accountId, action);
      return;
    }
    onSuccess?.();
  };

  const onSubmit = async (data: InvestmentTransactionFormData) => {
    setIsLoading(true);
    setBondSeriesError(null);
    try {
      if (data.action === 'TRANSFER') {
        const quantity = Number(data.quantity) || 0;
        const costPerShare = Number(data.price) || 0;
        if (!data.securityId) {
          toast.error(t('transactionForm.toastSelectSecurity'));
          setIsLoading(false);
          return;
        }
        if (!data.destinationAccountId) {
          toast.error(t('transactionForm.toastSelectDestination'));
          setIsLoading(false);
          return;
        }
        if (data.destinationAccountId === data.accountId) {
          toast.error(t('transactionForm.toastSameAccount'));
          setIsLoading(false);
          return;
        }
        if (quantity <= 0) {
          toast.error(t('transactionForm.toastQuantityRequired'));
          setIsLoading(false);
          return;
        }
        const available = roundToDecimals(
          Number(selectedTransferHolding?.quantity ?? 0),
          8,
        );
        if (selectedTransferHolding && quantity > available) {
          toast.error(t('transactionForm.toastAvailableShares', { available }));
          setIsLoading(false);
          return;
        }
        await investmentsApi.transferSecurity({
          fromAccountId: data.accountId,
          toAccountId: data.destinationAccountId,
          securityId: data.securityId,
          transactionDate: data.transactionDate,
          quantity,
          costPerShare,
          description: data.description,
        });
        toast.success(t('transactionForm.toastTransferred'));
        rememberTransactionDate(
          LAST_INVESTMENT_TRANSACTION_DATE_KEY,
          data.transactionDate,
        );
        finishAfterCreate(data.accountId, data.action);
        return;
      }

      // Editing an existing transfer: update the pair via the source (OUT) leg.
      if (
        transaction &&
        !isUnpairedTransferIn &&
        (data.action === 'TRANSFER_IN' || data.action === 'TRANSFER_OUT')
      ) {
        const quantity = Number(data.quantity) || 0;
        const costPerShare = Number(data.price) || 0;
        if (!data.securityId) {
          toast.error(t('transactionForm.toastSelectSecurity'));
          setIsLoading(false);
          return;
        }
        if (!data.destinationAccountId) {
          toast.error(t('transactionForm.toastSelectDestination'));
          setIsLoading(false);
          return;
        }
        if (data.destinationAccountId === data.accountId) {
          toast.error(t('transactionForm.toastSameAccount'));
          setIsLoading(false);
          return;
        }
        if (quantity <= 0) {
          toast.error(t('transactionForm.toastQuantityRequired'));
          setIsLoading(false);
          return;
        }
        // Available-quantity check. The edit reverses this leg before
        // reapplying, so its original quantity is available again on top of the
        // current source holding. Only checked when the source account is
        // unchanged; otherwise the backend's full-history validation is
        // authoritative.
        const originalSourceAccountId =
          transaction.action === 'TRANSFER_OUT'
            ? transaction.accountId
            : transferLinkedLeg?.accountId;
        if (
          selectedTransferHolding &&
          data.accountId === originalSourceAccountId
        ) {
          const available = roundToDecimals(
            Number(selectedTransferHolding.quantity) +
              Number(transaction.quantity ?? 0),
            8,
          );
          if (quantity > available) {
            toast.error(t('transactionForm.toastAvailableShares', { available }));
            setIsLoading(false);
            return;
          }
        }
        const outLegId =
          data.action === 'TRANSFER_OUT'
            ? transaction.id
            : transferLinkedLeg?.id;
        if (!outLegId) {
          toast.error(t('transactionForm.toastPairedLegError'));
          setIsLoading(false);
          return;
        }
        await investmentsApi.updateTransaction(outLegId, {
          accountId: data.accountId,
          destinationAccountId: data.destinationAccountId,
          securityId: data.securityId,
          quantity,
          price: costPerShare,
          transactionDate: data.transactionDate,
          description: data.description,
          status: data.status,
        });
        toast.success(t('transactionForm.toastTransferUpdated'));
        onSuccess?.();
        return;
      }

      const action = data.action as InvestmentAction;
      // A transfer in or an added holding names its series: the server has no
      // date to infer it from, so the form does not send it without one. Nor
      // does a purchase of a program sold by auction: no sale window holds the
      // date, so the server could not infer one either.
      if (bondSeries?.kind === 'select' && !bondSeriesValue) {
        setBondSeriesError(t('transactionForm.bondSeries.required'));
        setIsLoading(false);
        return;
      }
      if (bondSeries?.kind === 'acquire' && bondSeries.listsAuctions && !bondSeriesValue) {
        setBondSeriesError(t('transactionForm.bondSeries.auctionRequired'));
        setIsLoading(false);
        return;
      }
      // An exercise or assignment posts its cash on the stock row it writes.
      const postsCash = actionIn(action, cashPostingActions) || isOptionStockLegAction(action);
      const carriesRate = postsCash || isBasisAdjustment(action);
      const isSplit = action === 'SPLIT';
      // For splits the new/old-shares inputs are the source of truth; the
      // hidden `quantity` field is kept in sync via effect, but we recompute
      // here so a stale or skipped effect can't post a wrong ratio.
      const splitNew = Number(data.splitNewShares);
      const splitOld = Number(data.splitOldShares);
      const ratio =
        Number.isFinite(splitNew) && Number.isFinite(splitOld) && splitOld > 0
          ? splitNew / splitOld
          : 0;
      if (isSplit && ratio <= 0) {
        toast.error(t('transactionForm.toastSplitRatioRequired'));
        setIsLoading(false);
        return;
      }
      // A cross-currency trade may not be committed on an unresolved rate. The
      // preview would have to invent one, and omitting the field lets the server
      // resolve a different rate than the figure the user just confirmed.
      if (carriesRate && conversionUnresolved) {
        toast.error(t('transactionForm.toastExchangeRateRequired'));
        setIsLoading(false);
        return;
      }
      // A distribution whose charges exceed its gross would deposit less than
      // nothing. The server refuses it (spec 5.1); saying so here keeps the
      // person on the form with the reason, rather than a validation error
      // about a negative total they never typed.
      if (actionIn(action, amountOnlyActions) && storedTotalAmount < 0) {
        toast.error(t('charges.exceedGross'));
        setIsLoading(false);
        return;
      }
      // An other expense is its charge lines: one with none would pay nothing.
      if (action === 'MISC_EXPENSE' && !(chargesTotal > 0)) {
        toast.error(t('transactionForm.toastMiscExpenseChargeRequired'));
        setIsLoading(false);
        return;
      }
      const isOption = isOptionEvent(action);
      const isExpiration = action === 'EXPIRATION';
      const isStockLeg = isOptionStockLegAction(action);
      const payload = {
        accountId: data.accountId,
        action,
        transactionDate: data.transactionDate,
        securityId: actionIn(action, securityRequiredActions) || isUnpairedTransferIn
          ? data.securityId
          : actionIn(action, optionalSecurityActions) && data.securityId
            ? data.securityId
            : undefined,
        // Empty is "Linked cash (default)"; null clears a previously chosen
        // account, an omitted key would leave it in place on update.
        fundingAccountId:
          actionIn(action, fundingAccountActions) ||
          actionIn(action, cashDestinationActions) ||
          isStockLeg
            ? data.fundingAccountId || null
            : undefined,
        // The stock row's settlement account and commission belong to an
        // exercise or assignment alone: an older server refuses an unknown
        // field on every action that existed before, so no other action
        // carries either key. Blank follows the account; an edit always says
        // where, so moving it back is stated rather than left in place.
        ...(isStockLeg
          ? {
              settlementAccountId:
                data.settlementAccountId && data.settlementAccountId !== data.accountId
                  ? data.settlementAccountId
                  : transaction
                    ? data.accountId
                    : undefined,
              commission: data.commission && data.commission > 0 ? data.commission : transaction ? 0 : undefined,
            }
          : {}),
        // One of the two, and only on this action: an older server refuses
        // either field on every action that existed before.
        ...(isBasisAdjustment(action)
          ? data.basisAdjustmentMode === 'change'
            ? { basisAdjustment: data.basisAdjustment }
            : { targetCostBasis: data.targetCostBasis }
          : {}),
        // An option event's count and strike are optional: blank is left out
        // of a new row and sent as null on an edit, so emptying either clears
        // it.
        quantity: isExpiration
          // The server reads the whole position as of the date.
          ? (transaction ? null : undefined)
          : isStockLeg
          ? data.quantity
          : isSplit
          ? ratio
          : (actionIn(action, quantityPriceActions) || actionIn(action, quantityOnlyActions))
            ? data.quantity
            : isOption
              ? (data.quantity && data.quantity > 0 ? data.quantity : transaction ? null : undefined)
              // An other expense has neither: an edit into one clears what the
              // row carried before.
              : action === 'MISC_EXPENSE' && transaction
                ? null
                : undefined,
        // An exercise's price is the strike, which the server derives; an
        // adjustment has none.
        price: isStockLeg || isBasisAdjustment(action)
          ? undefined
          : action === 'MISC_EXPENSE' || isExpiration
          ? (transaction ? null : undefined)
          : action === 'REMOVE_SHARES'
          ? undefined
          : isOption
            ? (data.price && data.price > 0 ? data.price : transaction ? null : undefined)
            : action === 'ADD_SHARES'
              // On an edit a blank cost is sent as 0: the server leaves an
              // omitted price as stored, and stores a 0 on Add Shares unpriced,
              // so this is how a person removes a cost they had entered.
              ? (data.price && data.price > 0 ? data.price : transaction ? 0 : undefined)
              : isSplit
                ? (data.price && data.price > 0 ? data.price : undefined)
                : data.price,
        // The fees and taxes as lines, and the income category, each sent
        // only when it says something the row does not: an unedited save
        // states neither, and no `commission` is ever sent beside them, so
        // the server keeps the lines exactly as stored (spec 7.2). A row
        // edited into an action that takes none gives them up.
        ...(isStockLeg ? {} : charges.payloadFor(action)),
        // What the trade came to, sent as the fact it is: the server stores it
        // as given and derives the price from it, so the figure the user
        // approved on screen is the figure in the ledger. A cash distribution
        // sends its net, the gross on screen less its charges (spec 5.2). A
        // recorded total the form kept is not restated: the server keeps it
        // and its price, moving it only by a change in the charges.
        totalAmount:
          keptTotal !== null
            ? undefined
            : (actionIn(action, quantityPriceActions) && !isSplit) ||
                actionIn(action, amountOnlyActions)
              ? storedTotalAmount
              : undefined,
        // Always sent for a redemption, including as 0: an omitted field means
        // "unchanged" to the backend, so clearing the box has to say so.
        accruedInterest: supportsAccruedInterest(action)
          ? (data.accruedInterest ?? 0)
          : undefined,
        // Only send the exchange rate for actions that post a cash transaction
        // or adjust a cost basis; an exercise's only when its stock row
        // converts, the server taking a same-currency posting at 1.
        exchangeRate:
          isStockLeg && !needsConversion
            ? undefined
            : carriesRate && data.exchangeRate && data.exchangeRate > 0
              ? data.exchangeRate
              : undefined,
        // Null lets the server infer the series from the date (an acquisition)
        // or take the oldest lots first (a removal); only a program-linked
        // security has one. A pick is sent as the series id it is.
        bondInstrumentId: bondSeries ? bondSeriesValue || null : undefined,
        description: data.description,
        status: data.status,
      };

      if (transaction) {
        // An omitted securityId means "unchanged" to the server, so emptying the
        // field on an Interest row that had a security has to say so with null,
        // or the bond would stay on the row (INV-INTEREST-001).
        const clearsOptionalSecurity =
          actionIn(action, optionalSecurityActions) &&
          !data.securityId &&
          !!originalSecurityId;
        await investmentsApi.updateTransaction(
          transaction.id,
          clearsOptionalSecurity ? { ...payload, securityId: null } : payload,
        );
        toast.success(t('transactionForm.toastUpdated'));
        onSuccess?.();
      } else {
        await investmentsApi.createTransaction(payload);
        toast.success(t('transactionForm.toastCreated'));
        rememberTransactionDate(
          LAST_INVESTMENT_TRANSACTION_DATE_KEY,
          data.transactionDate,
        );
        finishAfterCreate(data.accountId, data.action);
      }
    } catch (error) {
      const message = getErrorMessage(error, t('transactionForm.toastSaveFailed'));
      const code = getErrorCode(error);
      if (bondSeries && code && (BOND_SERIES_ERROR_CODES as readonly string[]).includes(code)) {
        setBondSeriesError(message);
      }
      // A split cash side is offered its un-split; the form stays open to save again.
      if (!offerUnsplitForRefusal(error)) toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  useFormSubmitRef(submitRef, handleSubmit, onSubmit);

  const needsSecurity = actionIn(watchedAction, securityRequiredActions);
  const offersOptionalSecurity = actionIn(watchedAction, optionalSecurityActions);
  const needsQuantityPrice = actionIn(watchedAction, quantityPriceActions);
  const isQuantityOnly = actionIn(watchedAction, quantityOnlyActions);
  const isAmountOnly = actionIn(watchedAction, amountOnlyActions);
  // An other expense: no shares and no price, its amount is its charge lines.
  const isMiscExpense = watchedAction === 'MISC_EXPENSE';
  // An option event: an optional count and strike, and nothing else.
  const isOptionEventAction = isOptionEvent(watchedAction);
  const isSplit = watchedAction === 'SPLIT';
  // An individual posted transfer leg (TRANSFER_IN/TRANSFER_OUT). These only
  // appear when editing an existing transfer; the create flow uses the
  // combined 'TRANSFER' action instead.
  const isTransferLeg =
    watchedAction === 'TRANSFER_IN' || watchedAction === 'TRANSFER_OUT';
  // Either creating a transfer (combined action) or editing an existing leg.
  // Both render the From/To + security + quantity + cost-per-share UI.
  const transferMode = isTransfer || (isTransferLeg && !isUnpairedTransferIn);
  const canHaveFundingAccount = actionIn(watchedAction, fundingAccountActions);
  const canHaveCashDestination = actionIn(watchedAction, cashDestinationActions);

  // When creating, offer a single "Transfer" option and hide the raw
  // TRANSFER_IN/TRANSFER_OUT legs (they are produced as a pair by the backend).
  // When editing an existing leg, show the real action labels so the stored
  // action displays correctly.
  // The option trades and the expiry are offered on a traded option, and on
  // any other security only when the row already carries one, so a stored row
  // still opens and saves as it was.
  const offersTradedOptionAction = (value: string) =>
    !isTradedOptionOnlyAction(value) ||
    onTradedOption ||
    value === watchedAction ||
    value === transaction?.action;
  const actionOptions = transaction
    ? Object.entries(actionLabels)
        .filter(([value]) => offersTradedOptionAction(value))
        .map(([value, label]) => ({ value, label }))
    : [
        ...Object.entries(actionLabels)
          .filter(([value]) => value !== 'TRANSFER_IN' && value !== 'TRANSFER_OUT' && offersTradedOptionAction(value))
          .map(([value, label]) => ({ value, label })),
        { value: 'TRANSFER', label: t('transactionForm.actionTransfer') },
      ];

  // The accounts the opened row stores. Each picker below keeps its own on
  // offer whatever its status, and offers no other closed account.
  const rowIsPairedTransferIn = hasLinkedLeg && transaction?.action === 'TRANSFER_IN';
  const rowSourceId = rowIsPairedTransferIn ? transferLinkedLeg?.accountId : transaction?.accountId;
  const rowDestinationId = rowIsPairedTransferIn ? transaction?.accountId : transferLinkedLeg?.accountId;
  const rowAccounts = [transaction, transferLinkedLeg, stockLeg].flatMap((row) => [
    row?.account,
    row?.fundingAccount,
  ]);
  const fundingKeepIds = [
    transaction?.fundingAccountId,
    stockLeg?.fundingAccountId,
    watchedFundingAccountId,
  ];
  const brokerageLabel = (a: Account) => foreignCurrencyLabel(a.name, a.currencyCode);
  const brokerageOptionsKeeping = (...keepIds: (string | null | undefined)[]) =>
    rowAccountOptions({
      candidates: brokerageAccounts,
      accountsById,
      keepIds,
      rowAccounts,
      labelFor: brokerageLabel,
    });
  const fundingOptions = rowAccountOptions({
    candidates: fundingAccounts,
    accountsById,
    keepIds: fundingKeepIds,
    rowAccounts,
    labelFor: (a) => a.name,
  });
  const cashDestinationOptions = rowAccountOptions({
    candidates: cashDestinationAccountsList,
    accountsById,
    keepIds: fundingKeepIds,
    rowAccounts,
    labelFor: brokerageLabel,
  });
  // A transfer cannot go to the account it leaves.
  const destinationOptions = brokerageOptionsKeeping(
    rowDestinationId,
    watchedDestinationAccountId,
  ).filter((option) => option.value !== watchedAccountId);

  const splitPreview = useMemo(() => {
    if (!isSplit || !splitHoldingAt || splitRatio <= 0) return null;
    const currentQty = Number(splitHoldingAt.quantity);
    if (currentQty <= 0) return null;
    const currentAvg = Number(splitHoldingAt.averageCost ?? 0);
    return {
      currentQty,
      currentAvg,
      newQty: currentQty * splitRatio,
      newAvg: splitRatio > 0 ? currentAvg / splitRatio : 0,
    };
  }, [isSplit, splitHoldingAt, splitRatio]);

  // Fees and taxes on every action that takes them; a transfer takes none.
  const showsCharges = !transferMode && !isTransfer && actionTakesChargeLines(watchedAction);
  const takesIncomeCategory = !transferMode && actionTakesIncomeCategory(watchedAction);
  const incomeCategoryOptions = buildCategoryPickerOptions(
    categoryList ?? [],
    'investmentIncome',
    (category, label) => ({ value: category.id, label, icon: categoryPickerIcon(category) }),
  );
  const incomeCategoryPicker = (
    <Combobox
      label={t('transactionForm.incomeCategory')}
      aria-label={t('transactionForm.incomeCategory')}
      placeholder={t('transactionForm.incomeCategoryPlaceholder')}
      options={incomeCategoryOptions}
      value={charges.incomeCategoryId ?? ''}
      initialDisplayValue={
        (charges.incomeCategoryId &&
          (categoryList?.find((c) => c.id === charges.incomeCategoryId)?.name ??
            (initSource?.incomeCategoryId === charges.incomeCategoryId
              ? initSource?.incomeCategory?.name
              : undefined))) ||
        ''
      }
      onChange={(id) => charges.setIncomeCategoryId(id || null)}
      onCreateNew={async (name) => {
        const created = await createCategory(name, 'investmentIncome');
        if (created) charges.setIncomeCategoryId(created.id);
      }}
      allowCustomValue
      valueIsId
      usePortal
    />
  );

  // What a trade's total is made of: the shares at their price, then the fees
  // and the taxes (taken off a sale's proceeds, added to a purchase's cost),
  // then a redemption's accrued interest.
  const chargeSign = baseInvestmentAction(watchedAction) === 'SELL' ? '-' : '+';
  const tradeCaption = [
    t('transactionForm.sharesAtPrice', {
      shares: formatShareQuantity(watchedQuantity),
      symbol: currencySymbol,
      price: formatPrice(watchedPrice),
    }),
    charges.totals.fees > 0 &&
      t('transactionForm.summaryFeesSuffix', {
        sign: chargeSign,
        amount: formatCurrency(charges.totals.fees, transactionCurrency),
      }),
    charges.totals.taxes > 0 &&
      t('transactionForm.summaryTaxesSuffix', {
        sign: chargeSign,
        amount: formatCurrency(charges.totals.taxes, transactionCurrency),
      }),
    supportsAccruedInterest(watchedAction) &&
      watchedAccruedInterest > 0 &&
      t('transactionForm.summaryAccruedInterestSuffix', {
        amount: formatCurrency(watchedAccruedInterest, transactionCurrency),
      }),
  ]
    .filter(Boolean)
    .join(' ');

  // The stock row an exercise or assignment wrote is derived from its option
  // row: shown as facts, edited at the option entry.
  if (transaction && isOptionStockLegRow(transaction)) {
    return (
      <OptionStockLegView transaction={transaction} onEditLinked={onEditLinked} onClose={onCancel} />
    );
  }

  const exchangeRateInput = (
    <NumericInput
      label={t('transactionForm.exchangeRate', { from: settlementCurrency })}
      suffix={cashCurrency}
      value={watchedExchangeRate || undefined}
      onChange={(value) => {
        const incoming = value ?? 0;
        // The field shows FX_RATE_DISPLAY_DECIMALS (6) but the
        // auto-filled market rate is stored at 10dp (roundFxRate). A
        // blur on an untouched field hands back the 6dp rounding of that
        // value, which is not an edit: adopting it would truncate the
        // stored precision this PR exists to keep and mark the form dirty
        // for a change the user never made. Ignore a re-report that
        // matches the stored rate at the field's display precision.
        if (
          roundToDecimals(
            watchedExchangeRate ?? 0,
            FX_RATE_DISPLAY_DECIMALS,
          ) === roundToDecimals(incoming, FX_RATE_DISPLAY_DECIMALS)
        ) {
          return;
        }
        rateEditedRef.current = true;
        setValue('exchangeRate', incoming, {
          shouldDirty: true,
          shouldValidate: true,
        });
      }}
      decimalPlaces={FX_RATE_DISPLAY_DECIMALS}
      min={0}
      error={errors.exchangeRate?.message}
    />
  );

  return (
    <>
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {/* Account Selection, with the history of what was entered in it */}
      <div className="flex items-stretch space-x-2">
        <div className="flex-1 min-w-0">
          <AccountSelect
            label={transferMode ? t('transactionForm.fromAccount') : t('transactionForm.brokerageAccount')}
            error={errors.accountId?.message}
            value={watchedAccountId || ''}
            options={[
              { value: '', label: t('transactionForm.selectAccount') },
              ...brokerageOptionsKeeping(rowSourceId, watchedAccountId),
            ]}
            {...register('accountId')}
          />
        </div>
        {canQuickFill && (
          // mt-6 clears the select's label line, as the cash form's history
          // button clears the Payee label; the row's stretch gives the height.
          <Button
            ref={historyButtonRef}
            variant="outline"
            size="sm"
            type="button"
            onClick={() => setShowRecentPopover((open) => !open)}
            aria-label={
              watchedSecurityId
                ? t('transactionForm.ariaHistoryForSecurity')
                : t('transactionForm.ariaHistory')
            }
            aria-haspopup="dialog"
            aria-expanded={showRecentPopover}
            title={t('transactionForm.historyTitle')}
            className="flex-shrink-0 mt-6 px-2.5"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="h-5 w-5"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-13a.75.75 0 00-1.5 0v5c0 .2.08.39.22.53l3 3a.75.75 0 101.06-1.06L10.75 9.69V5z"
                clipRule="evenodd"
              />
            </svg>
          </Button>
        )}
        {canQuickFill && showRecentPopover && (
          <RecentInvestmentTransactionsPopover
            anchorRef={historyButtonRef}
            accountId={watchedAccountId || undefined}
            securityId={watchedSecurityId || undefined}
            securityLabel={selectedSecurityLabel}
            accountNameFor={(id) => accountsById.get(id)?.name}
            onSelect={(row) => {
              handleQuickFill(row);
              setShowRecentPopover(false);
            }}
            onClose={() => setShowRecentPopover(false)}
          />
        )}
      </div>

      {/* Date and Transaction Type */}
      <div className="grid grid-cols-2 gap-4">
        <DateInput
          label={t('transactionForm.date')}
          error={errors.transactionDate?.message}
          onDateChange={(date) => setValue('transactionDate', date, { shouldDirty: true, shouldValidate: true })}
          {...register('transactionDate')}
        />
        <Select
          label={t('transactionForm.transactionType')}
          error={errors.action?.message}
          options={actionOptions}
          // A posted transfer's direction is fixed; changing it would break
          // the linked pair. The backend rejects it too.
          disabled={isTransferLeg}
          {...register('action')}
        />
      </div>

      {/* Funding Account - for Buy/Sell to specify where funds come from/go to */}
      {canHaveFundingAccount && (
        <AccountSelect
          label={
            baseInvestmentAction(watchedAction) === 'BUY' || isMiscExpense
              ? t('transactionForm.fundsFrom')
              : t('transactionForm.fundsTo')
          }
          value={watchedFundingAccountId || ''}
          options={[
            { value: '', label: t('transactionForm.linkedCashDefault') },
            ...fundingOptions,
          ]}
          {...register('fundingAccountId')}
        />
      )}

      {/* Destination Cash Account - for Dividend/Interest/Capital Gain */}
      {canHaveCashDestination && (
        <AccountSelect
          label={t('transactionForm.depositTo')}
          value={watchedFundingAccountId || ''}
          options={[
            { value: '', label: t('transactionForm.linkedCashDefault') },
            ...cashDestinationOptions,
          ]}
          {...register('fundingAccountId')}
        />
      )}

      {/* Destination account - for a transfer between accounts.
          Controlled (rather than registered) so it reflects the value set
          asynchronously when editing a transfer leg: the destination option
          only enters the list once the source account is resolved, and an
          uncontrolled select would silently drop a value not yet in its
          options (the cause of the blank "To Account" on TRANSFER_IN). */}
      {transferMode && (
        <AccountSelect
          label={t('transactionForm.toAccount')}
          error={errors.destinationAccountId?.message}
          value={watchedDestinationAccountId || ''}
          onChange={(e) =>
            setValue('destinationAccountId', e.target.value, {
              shouldDirty: true,
              shouldValidate: true,
            })
          }
          options={[
            { value: '', label: t('transactionForm.selectAccount') },
            ...destinationOptions,
          ]}
        />
      )}

      {/* Security Selection - only for actions that need it. The same picker
          as the cash form's Payee and Category: type to filter, or "+ Create"
          a security that does not exist yet. A transfer can only move a
          security the source account holds, so it offers no Create. */}
      {(needsSecurity || offersOptionalSecurity || transferMode || isUnpairedTransferIn) && (
        <Combobox
          label={t('transactionForm.security')}
          aria-label={t('transactionForm.security')}
          placeholder={
            isTransfer
              ? watchedAccountId
                ? transferSecurityOptions.length > 0
                  ? t('transactionForm.selectSecurity')
                  : t('transactionForm.noSecuritiesHeld')
                : t('transactionForm.selectFromAccountFirst')
              : transferMode
                ? t('transactionForm.selectSecurity')
                : offersOptionalSecurity
                  ? t('transactionForm.selectSecurityOptional')
                  : t('transactionForm.selectOrCreateSecurity')
          }
          options={
            isTransfer
              ? transferSecurityOptions
              : securities.map((s) => ({
                  value: s.id,
                  label: securityOptionLabel(s, foreignCurrencyLabel),
                }))
          }
          value={watchedSecurityId || ''}
          initialDisplayValue={initSource?.security ? securityOptionLabel(initSource.security, foreignCurrencyLabel) : ''}
          onChange={(securityId) =>
            setValue('securityId', securityId, { shouldDirty: true, shouldValidate: true })
          }
          onCreateNew={
            transferMode || offersOptionalSecurity
              ? undefined
              : (text) => setNewSecurityDefaults(securityDefaultsFromTypedText(text))
          }
          allowCustomValue={!transferMode && !offersOptionalSecurity}
          valueIsId
          usePortal
          error={errors.securityId?.message}
        />
      )}

      {/* The series a share-moving row of a bond program acts on */}
      {bondSeries && !transferMode && (
        <BondSeriesSelect
          series={bondSeries}
          value={bondSeriesValue}
          onChange={(id) => {
            setBondSeriesError(null);
            setValue('bondInstrumentId', id, { shouldDirty: true });
          }}
          error={bondSeriesError ?? undefined}
        />
      )}

      {/* A program sold by auction: the auctions around the date, to choose from */}
      {bondSeries &&
        !transferMode &&
        bondSeries.listsAuctions &&
        (bondSeries.kind === 'acquire' || bondSeries.kind === 'select') &&
        watchedSecurityId && (
          <div className="space-y-1">
            <BondAuctionFinder
              securityId={watchedSecurityId}
              date={watchedTransactionDate}
              series={bondSeries}
              onPick={(instrumentId, auction) => {
                setBondSeriesError(null);
                setValue('bondInstrumentId', instrumentId, { shouldDirty: true });
                const lines = [
                  t('transactionForm.bondAuctions.picked', {
                    identifier: auction.identifier,
                    issue: formatDate(auction.issueDate),
                  }),
                ];
                // An auction purchase settles on the issue date.
                if (auction.issueDate !== watchedTransactionDate) {
                  setValue('transactionDate', auction.issueDate, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                  lines.push(
                    t('transactionForm.bondAuctions.dateSet', {
                      date: formatDate(auction.issueDate),
                    }),
                  );
                }
                // The auction price per 100 is the price of one unit of 100 of
                // face value; an indexed principal's price includes the
                // inflation adjustment the auction price does not, so it is
                // left to the person.
                if (
                  needsQuantityPrice &&
                  !watchedPrice &&
                  auction.pricePer100 !== null &&
                  bondSeries.program?.indexedPrincipal !== true
                ) {
                  const price = Number(auction.pricePer100);
                  priceEditedByPerson.current = true;
                  typedPriceBasis.current = { kind: 'price', value: price };
                  setValue('price', price, { shouldDirty: true, shouldValidate: true });
                  lines.push(
                    t('transactionForm.bondAuctions.priceSet', {
                      price: formatNumber(price, 6),
                    }),
                  );
                }
                setAuctionNote({ instrumentId, lines });
              }}
            />
            {auctionNote !== null && auctionNote.instrumentId === bondSeriesValue && (
              <div role="status" className="text-sm text-gray-700 dark:text-gray-300">
                {auctionNote.lines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            )}
          </div>
        )}

      {/* Quantity and Price on one line - for buy/sell/reinvest and every
          refinement of them (a redemption is a SELL); the fees and taxes are
          their own editor below */}
      {needsQuantityPrice && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {enterInContracts ? (
            <OptionContractsField
              units={watchedQuantity}
              contractSize={contractSize}
              onUnitsChange={(value) => setValue('quantity', value, { shouldValidate: true })}
              error={errors.quantity?.message}
            />
          ) : (
            <NumericInput
              label={t('transactionForm.quantityShares')}
              value={watchedQuantity || undefined}
              onChange={(value) => setValue('quantity', value, { shouldValidate: true })}
              decimalPlaces={8}
              min={0}
              error={errors.quantity?.message}
            />
          )}
          <NumericInput
            label={t('transactionForm.pricePerShare')}
            prefix={currencySymbol}
            value={watchedPrice || undefined}
            onChange={(value) => {
              // Leaving the field hands back the six places it shows, which is
              // not a new price for a row whose recorded total is kept.
              if (keptTotal !== null && value === roundToDecimals(watchedPrice, 6)) return;
              priceEditedByPerson.current = true;
              typedPriceBasis.current = value ? { kind: 'price', value } : null;
              setValue('price', value, { shouldValidate: true });
            }}
            decimalPlaces={6}
            min={0}
            error={errors.price?.message}
          />
        </div>
      )}

      {enterInContracts && needsQuantityPrice && <OptionPremiumHint contractSize={contractSize} />}

      {/* An expiry closes the whole position: nothing to type but the date */}
      {isExpirationAction && <OptionExpireNote />}

      {/* An exercise or assignment: the contracts it closes, where the stock
          settles and the cash moves, one commission, and what it will write */}
      {isStockLegAction && (
        <div className="space-y-4">
          <OptionContractsField
            units={watchedQuantity}
            contractSize={contractSize}
            onUnitsChange={(value) => setValue('quantity', value, { shouldDirty: true, shouldValidate: true })}
            error={errors.quantity?.message}
          />
          <AccountSelect
            label={t('transactionForm.settlementAccount')}
            value={watchedSettlementAccountId || watchedAccountId || ''}
            onChange={(e) =>
              setValue('settlementAccountId', e.target.value, { shouldDirty: true })
            }
            options={brokerageOptionsKeeping(
              transaction?.accountId,
              stockLeg?.accountId,
              watchedSettlementAccountId || watchedAccountId,
            )}
          />
          <AccountSelect
            label={
              stockLegSummary.stockAction === 'BUY'
                ? t('transactionForm.fundsFrom')
                : stockLegSummary.stockAction === 'SELL'
                  ? t('transactionForm.fundsTo')
                  : t('transactionForm.cashAccountEither')
            }
            value={watchedFundingAccountId || ''}
            options={[
              { value: '', label: t('transactionForm.linkedCashDefault') },
              ...fundingOptions,
            ]}
            {...register('fundingAccountId')}
          />
          <CurrencyInput
            label={t('transactionForm.commission')}
            prefix={getCurrencySymbol(settlementCurrency)}
            value={watchedCommission || undefined}
            onChange={(value) => setValue('commission', value, { shouldDirty: true, shouldValidate: true })}
            error={errors.commission?.message}
            allowNegative={false}
          />
          <ExerciseSummary
            action={watchedAction as 'EXERCISE' | 'ASSIGNMENT'}
            right={optionSecurity?.optionRight}
            summary={stockLegSummary}
            underlyingSymbol={underlyingSymbol}
            currencyCode={settlementCurrency}
            cashPosting={needsConversion ? { currencyCode: cashCurrency, amount: convertedAmount } : null}
          />
          {awaitingStockLeg && (
            <p
              role={stockLegRead === 'failed' ? 'alert' : 'status'}
              className={`text-xs ${stockLegRead === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
            >
              {stockLegRead === 'failed'
                ? t('transactionForm.stockLegLoadFailed')
                : t('transactionForm.stockLegLoading')}
            </p>
          )}
        </div>
      )}

      {/* A reinvestment's income category, under its shares */}
      {needsQuantityPrice && takesIncomeCategory && incomeCategoryPicker}

      {/* Quantity only - for add/remove shares. Add Shares may also state a
          cost per share (its cost basis); blank leaves the cost unknown. */}
      {isQuantityOnly && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumericInput
            label={t('transactionForm.quantityShares')}
            value={watchedQuantity || undefined}
            onChange={(value) => setValue('quantity', value, { shouldValidate: true })}
            decimalPlaces={8}
            min={0}
            error={errors.quantity?.message}
          />
          {watchedAction === 'ADD_SHARES' && (
            <div>
              <NumericInput
                label={t('transactionForm.costPerShareOptional')}
                prefix={currencySymbol}
                value={watchedPrice || undefined}
                onChange={(value) => setValue('price', value, { shouldValidate: true })}
                decimalPlaces={6}
                min={0}
                error={errors.price?.message}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t('transactionForm.costPerShareHelp')}
              </p>
            </div>
          )}
        </div>
      )}

      {/* An option event - how many options and at what strike, both
          optional; it moves no cash and no shares */}
      {isOptionEventAction && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumericInput
            label={t('transactionForm.optionQuantity')}
            value={watchedQuantity || undefined}
            onChange={(value) => setValue('quantity', value, { shouldValidate: true })}
            decimalPlaces={8}
            min={0}
            error={errors.quantity?.message}
          />
          <NumericInput
            label={t('transactionForm.strikePrice')}
            prefix={currencySymbol}
            value={watchedPrice || undefined}
            onChange={(value) => setValue('price', value, { shouldValidate: true })}
            decimalPlaces={6}
            min={0}
            error={errors.price?.message}
          />
        </div>
      )}

      {/* What one unit of a program-linked bond is, under the quantity */}
      {bondSeries && !transferMode && (needsQuantityPrice || isQuantityOnly) && (
        <BondUnitHint programId={bondProgramIdNow} />
      )}

      {/* Stock split - new shares vs old shares + optional new price */}
      {isSplit && (
        <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800/40">
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('transactionForm.splitRatio')}
          </div>
          {transaction && !watchedSplitNewShares && !watchedSplitOldShares && (
            <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
              {t('transactionForm.noSplitRatioWarning')}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <NumericInput
              label={t('transactionForm.newShares')}
              value={watchedSplitNewShares || undefined}
              onChange={(value) =>
                setValue('splitNewShares', value, { shouldDirty: true, shouldValidate: true })
              }
              decimalPlaces={8}
              min={0}
              error={errors.splitNewShares?.message}
            />
            <NumericInput
              label={t('transactionForm.oldShares')}
              value={watchedSplitOldShares || undefined}
              onChange={(value) =>
                setValue('splitOldShares', value, { shouldDirty: true, shouldValidate: true })
              }
              decimalPlaces={8}
              min={0}
              error={errors.splitOldShares?.message}
            />
          </div>
          <div className="text-xs text-gray-600 dark:text-gray-400">
            {t('transactionForm.splitRatioHelp')}{' '}
            <span className="font-mono font-semibold text-gray-800 dark:text-gray-200">
              {splitRatio > 0 ? formatPrice(splitRatio) : '–'}
            </span>
          </div>
          <NumericInput
            label={t('transactionForm.newPriceAfterSplit')}
            prefix={currencySymbol}
            value={watchedPrice || undefined}
            onChange={(value) => setValue('price', value, { shouldValidate: true })}
            decimalPlaces={6}
            min={0}
            error={errors.price?.message}
          />
          {splitPreview && (
            <div className="rounded border border-gray-200 bg-white p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
              <div className="font-medium text-gray-900 dark:text-gray-100">
                {t('transactionForm.holdingPreview')}
              </div>
              <div>
                {t('transactionForm.holdingPreviewBefore', { date: formatDate(watchedTransactionDate) })}{' '}
                <span className="font-mono">
                  {formatShareQuantity(splitPreview.currentQty)}
                </span>{' '}
                {t('transactionForm.holdingPreviewShares')}{' '}
                <span className="font-mono">
                  {formatCurrency(splitPreview.currentAvg, transactionCurrency, 4)}
                </span>{' '}
                {t('transactionForm.holdingPreviewAvgCost')}
              </div>
              <div>
                {t('transactionForm.holdingPreviewAfter')}{' '}
                <span className="font-mono">
                  {formatShareQuantity(splitPreview.newQty)}
                </span>{' '}
                {t('transactionForm.holdingPreviewShares')}{' '}
                <span className="font-mono">
                  {formatCurrency(splitPreview.newAvg, transactionCurrency, 4)}
                </span>{' '}
                {t('transactionForm.holdingPreviewAvgCost')}
              </div>
              <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t('transactionForm.holdingPreviewCostBasisNote')}
              </div>
            </div>
          )}
          {!splitPreview && watchedSecurityId && (
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {t('transactionForm.noSharesOnDate', { date: formatDate(watchedTransactionDate) })}
            </div>
          )}
        </div>
      )}

      {/* Gross amount - for dividend/interest/capital gain/return of capital,
          with the income category beside it on an income action */}
      {isAmountOnly && (
        <div className={`grid grid-cols-1 gap-4 ${takesIncomeCategory ? 'sm:grid-cols-2' : ''}`}>
          <CurrencyInput
            label={t('transactionForm.grossAmount')}
            prefix={currencySymbol}
            value={watchedPrice || undefined}
            onChange={(value) => {
              distributionAnchor.current = 'gross';
              setValue('price', value, { shouldValidate: true });
            }}
            error={errors.price?.message}
            allowNegative={false}
          />
          {takesIncomeCategory && incomeCategoryPicker}
        </div>
      )}

      {/* A distribution whose charge was recorded before charges reduced a
          distribution's amount (spec 11.3): what happened, and the repairs */}
      {isAmountOnly && charges.awaitingReview && (
        <div
          role="note"
          data-testid="charge-review-note"
          className="space-y-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
        >
          <p>
            {t('charges.reviewNote', {
              charge: formatCurrency(chargesTotal, transactionCurrency),
              // The deposit the row stored, whatever has been typed since.
              net: formatCurrency(Math.abs(Number(transaction?.totalAmount) || 0), transactionCurrency),
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={charges.markReviewed}>
              {t('charges.reviewKeep')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                // The stored amount was the gross: the net falls by the charge.
                distributionAnchor.current = 'gross';
                setValue('price', roundToDecimals(watchedPrice - chargesTotal, 4), {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                charges.markReviewed();
              }}
            >
              {t('charges.reviewLowerNet')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                // No charge was paid: the deposit stays, and the gross is it
                // plus whatever other lines the row still holds.
                const remaining = charges.lines.filter((line) => !line.needsReview);
                distributionAnchor.current = 'net';
                setValue('price', roundToDecimals(totalAmount + chargeTotals(remaining).total, 4), {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                charges.setLines(remaining);
              }}
            >
              {t('charges.reviewRemove')}
            </Button>
          </div>
        </div>
      )}

      {/* A return of capital is not income; say what it does instead. */}
      {watchedAction === 'RETURN_OF_CAPITAL' && (
        <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
          {t('transactionForm.returnOfCapitalNote')}
        </div>
      )}

      {/* A cost basis adjustment: the statement's figure or the change, with
          what the position cost before it and costs after it. */}
      {isBasisAdjustmentAction && (
        <BasisAdjustmentFields
          mode={watchedBasisMode}
          onModeChange={handleBasisModeChange}
          target={watchedTargetBasis}
          onTargetChange={(value) =>
            setValue('targetCostBasis', value, { shouldDirty: true, shouldValidate: true })
          }
          targetError={errors.targetCostBasis?.message}
          change={watchedBasisChange}
          onChangeChange={(value) =>
            setValue('basisAdjustment', value, { shouldDirty: true, shouldValidate: true })
          }
          changeError={errors.basisAdjustment?.message}
          currencyCode={transactionCurrency}
          date={watchedTransactionDate}
          basis={positionBasis}
          preview={basisPreview}
        />
      )}
      {isBasisAdjustmentAction && needsConversion && (
        <div>
          {exchangeRateInput}
          <p
            role={conversionUnresolved ? 'alert' : undefined}
            className={`mt-1 text-xs ${conversionUnresolved ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {t(
              conversionUnresolved
                ? 'transactionForm.basisAdjustment.rateUnresolved'
                : 'transactionForm.basisAdjustment.rateHelp',
              { from: settlementCurrency, to: cashCurrency },
            )}
          </p>
        </div>
      )}

      {/* Neither has a figure of its own to type; say where it comes from. */}
      {(isMiscExpense || isOptionEventAction) && (
        <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
          {isMiscExpense ? t('transactionForm.miscExpenseNote') : t('transactionForm.optionEventNote')}
        </div>
      )}

      {/* Fees and taxes - every action that takes them */}
      {showsCharges && (
        <InvestmentChargesEditor
          lines={charges.lines}
          onChange={applyChargeLines}
          categories={categoryList ?? []}
          onCreateCategory={(name) => createCategory(name, 'investmentCharge')}
          currencyCode={transactionCurrency}
        />
      )}

      {/* Quantity and cost basis - for a transfer between accounts */}
      {transferMode && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-4">
            <NumericInput
              label={t('transactionForm.quantityShares')}
              value={watchedQuantity || undefined}
              onChange={(value) => setValue('quantity', value, { shouldValidate: true })}
              decimalPlaces={8}
              min={0}
              error={errors.quantity?.message}
            />
            {/* Read-only: the server carries the basis the source held on the
                transfer date and ignores a figure sent from here (A26-M22). */}
            <NumericInput
              label={t('transactionForm.costPerShare')}
              prefix={currencySymbol}
              value={watchedPrice || undefined}
              onChange={(value) => setValue('price', value, { shouldValidate: true })}
              decimalPlaces={6}
              min={0}
              disabled
              error={errors.price?.message}
            />
          </div>
          {selectedTransferHolding &&
            Number(selectedTransferHolding.quantity) > 0 && (
              <div className="rounded border border-gray-200 bg-white p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
                {t('transactionForm.sourceHolds')}{' '}
                <span className="font-mono">
                  {formatShareQuantity(Number(selectedTransferHolding.quantity))}
                </span>{' '}
                {t('transactionForm.sharesAt')}{' '}
                <span className="font-mono">
                  {selectedTransferHolding.averageCost == null
                    ? '–'
                    : formatCurrency(Number(selectedTransferHolding.averageCost), transactionCurrency, 4)}
                </span>{' '}
                {t('transactionForm.avgCostSuffix')}
              </div>
            )}
          <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
            {t('transactionForm.transferCostNote')}
          </div>
        </div>
      )}

      {/* Accrued interest -- a redemption alone pays it, and it rides on the
          same cash movement rather than needing a transaction of its own. */}
      {supportsAccruedInterest(watchedAction) && (
        <div>
          <CurrencyInput
            label={t('transactionForm.accruedInterest')}
            prefix={currencySymbol}
            value={watchedAccruedInterest || undefined}
            onChange={(value) => {
              interestEditedByPerson.current = true;
              setValue('accruedInterest', value, { shouldValidate: true });
            }}
            error={errors.accruedInterest?.message}
            allowNegative={false}
          />
          <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t('transactionForm.accruedInterestHelp')}
          </div>
          {redemptionRequest !== null && (
            <div className="mt-1">
              <BondRedemptionInfo result={redemption} currencyCode={transactionCurrency} />
            </div>
          )}
        </div>
      )}

      {/* Description */}
      <Input
        label={t('transactionForm.description')}
        placeholder={t('transactionForm.descriptionPlaceholder')}
        maxLength={TRANSACTION_NOTE_MAX_LENGTH}
        error={errors.description?.message}
        {...register('description')}
      />

      {/* Status selector -- same four options as the cash register's form (the
          only place VOID can be set or cleared). An embedded split row's
          status is owned by its parent split transaction, so the field is
          disabled there and the hint points at the parent. */}
      <div>
        <Select
          label={tStatus('form.fields.status')}
          options={[
            { value: TransactionStatus.UNRECONCILED, label: tStatus('form.statusOptions.unreconciled') },
            { value: TransactionStatus.CLEARED, label: tStatus('form.statusOptions.cleared') },
            { value: TransactionStatus.RECONCILED, label: tStatus('form.statusOptions.reconciled') },
            { value: TransactionStatus.VOID, label: tStatus('form.statusOptions.void') },
          ]}
          disabled={isEmbedded}
          {...register('status')}
        />
        {isEmbedded && (
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {t('transactionForm.statusLockedToParent')}
          </p>
        )}
      </div>

      {/* Currency Conversion - when security currency differs from cash account currency */}
      {needsConversion && (needsQuantityPrice || isAmountOnly || isMiscExpense || isStockLegAction) && (
        <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-900/20">
          <div className="text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('transactionForm.currencyConversion', { from: settlementCurrency, to: cashCurrency })}
          </div>
          <div className="grid grid-cols-2 gap-4">
            {exchangeRateInput}
            <NumericInput
              label={t('transactionForm.convertedTotal')}
              prefix={cashCurrencySymbol}
              value={convertedAmount ?? undefined}
              onChange={handleConvertedAmountChange}
              decimalPlaces={4}
              min={0}
            />
          </div>
          {conversionUnresolved ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {t('transactionForm.exchangeRateUnresolved', {
                from: settlementCurrency,
                to: cashCurrency,
              })}
            </p>
          ) : (
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {t('transactionForm.conversionHelp')}
            </div>
          )}
        </div>
      )}

      {/* Total Amount Display - meaningless for a transfer (no cash moves).
          Less vertical padding than horizontal: the summary is a footer to
          the fields above, not a section of its own. */}
      {(needsQuantityPrice || isAmountOnly || isMiscExpense) && !isTransferLeg && (
        <div data-testid="total-amount-summary" className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-2.5">
          {isMiscExpense ? (
            // An other expense pays its fees and taxes, so its total is their
            // sum and nothing to type.
            <div className="flex justify-between items-center text-sm font-medium text-gray-700 dark:text-gray-300">
              <span>{t('transactionForm.totalAmount')}</span>
              <span data-testid="misc-expense-total">{formatCurrency(totalAmount, transactionCurrency)}</span>
            </div>
          ) : needsQuantityPrice ? (
            // Editable, and authoritative when it is the field being edited:
            // a statement states what a sale came to, and typing a price
            // rounded to the cent instead throws the remainder away (141
            // shares for 820.91 becomes 141 x 5.82 = 820.62). Price and total
            // each follow the other, exactly as the exchange rate and the
            // converted amount above do.
            <div>
              <div className="flex items-center mb-1">
                <label
                  htmlFor="investment-total-amount"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  {t('transactionForm.totalAmount')}
                </label>
                <InfoTooltip
                  text={t('transactionForm.totalAmountTooltip')}
                  learnMore="investmentTradeTotal"
                />
              </div>
              <NumericInput
                id="investment-total-amount"
                prefix={currencySymbol}
                value={totalAmount || undefined}
                onChange={handleTotalAmountChange}
                decimalPlaces={4}
                min={0}
              />
            </div>
          ) : (
            // A cash distribution: what it paid, what came off it, and what
            // arrived. The net is editable and authoritative when typed: the
            // gross then follows the charges (spec 5.2).
            <div data-testid="distribution-summary" className="space-y-1">
              <div className="flex justify-between items-center text-sm text-gray-700 dark:text-gray-300">
                <span>{t('transactionForm.summaryGross')}</span>
                <span>{formatCurrency(watchedPrice, transactionCurrency)}</span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-700 dark:text-gray-300">
                <span>{t('transactionForm.summaryTaxes')}</span>
                <span>{formatCurrency(charges.totals.taxes, transactionCurrency)}</span>
              </div>
              <div className="flex justify-between items-center text-sm text-gray-700 dark:text-gray-300">
                <span>{t('transactionForm.summaryFees')}</span>
                <span>{formatCurrency(charges.totals.fees, transactionCurrency)}</span>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-gray-200 pt-1 dark:border-gray-600">
                <label
                  htmlFor="investment-net-amount"
                  className="text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  {t('transactionForm.netDeposited')}
                </label>
                <div className="w-40">
                  {/* No `min`: a field that clamps a negative net to zero on
                      blur would report that as an edit. */}
                  <NumericInput
                    id="investment-net-amount"
                    prefix={currencySymbol}
                    value={totalAmount}
                    onChange={handleNetAmountChange}
                    decimalPlaces={4}
                  />
                </div>
              </div>
              {totalAmount < 0 && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {t('charges.exceedGross')}
                </p>
              )}
            </div>
          )}
          {needsQuantityPrice && (
            <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {tradeCaption}
            </div>
          )}
          {showsKeptTotalNote && (
            <div
              role="note"
              data-testid="kept-total-note"
              className="mt-2 space-y-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
            >
              <p>
                {t('transactionForm.keptTotalNote', {
                  computed: formatCurrency(computedTotal, transactionCurrency),
                })}
              </p>
              {computedTotal > 0 && (
                <Button type="button" variant="outline" size="sm" onClick={() => setTotalRestated(true)}>
                  {t('transactionForm.keptTotalReplace', {
                    computed: formatCurrency(computedTotal, transactionCurrency),
                  })}
                </Button>
              )}
            </div>
          )}
          {needsConversion && (
            <div className="mt-2 flex justify-between items-center border-t border-gray-200 pt-2 dark:border-gray-600">
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('transactionForm.postsToCashAccount', { currency: cashCurrency })}
              </span>
              <span className="text-base font-semibold text-gray-900 dark:text-gray-100">
                {convertedAmount === null ? (
                  <span className="text-sm font-normal text-gray-400 dark:text-gray-500">
                    {t('transactionForm.notAvailable')}
                  </span>
                ) : (
                  formatCurrency(convertedAmount, cashCurrency)
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Form Actions */}
      <FormActions
        onCancel={onCancel}
        submitLabel={isTransfer ? t('transactionForm.submitTransfer') : transaction ? t('transactionForm.submitUpdate') : t('transactionForm.submitCreate')}
        isSubmitting={isLoading}
        submitOptions={canCreateAnother ? submitOptions : undefined}
        selectedSubmitOptionId={submitMode}
        onSubmitOptionChange={(id) => setSubmitMode(id === 'new' ? 'new' : 'close')}
        submitOptionsLabel={t('transactionForm.submitOptions')}
        submitDisabled={conversionUnresolved || awaitingStockLeg}
      />
    </form>

    <Modal
      isOpen={newSecurityDefaults !== null}
      onClose={() => setNewSecurityDefaults(null)}
      {...securityFormModalProps}
      title={t('transactionForm.newSecurity')}
    >
      <SecurityForm
        defaults={newSecurityDefaults ?? undefined}
        onSubmit={handleSecurityCreated}
        onCancel={() => setNewSecurityDefaults(null)}
      />
    </Modal>
    </>
  );
}

/**
 * The investment transaction form as every caller sees it.
 *
 * Its only job beyond rendering the fields is "Create & New": when the user
 * asks to keep entering, the form has to go back to exactly the state a freshly
 * opened window would be in. The fields component carries a good deal of
 * derived state -- the action, the security, the split-ratio pair, the holding
 * preview, the transfer's linked leg -- so it is restarted by remounting it
 * under a new key rather than by a field-by-field reset that would quietly miss
 * one of them. The account and the transaction type just used are passed back
 * in as the defaults (the date comes from the same remembered value a fresh
 * open reads), so the next entry starts where the last one left off.
 */
export function InvestmentTransactionForm(props: InvestmentTransactionFormProps) {
  const { onCreateAndNew, defaultAccountId } = props;
  const [restart, setRestart] = useState<{
    n: number;
    accountId: string;
    action: InvestmentFormAction;
  } | null>(null);

  const handleCreateAnother = useCallback(
    (accountId: string, action: InvestmentFormAction) => {
      setRestart((prev) => ({ n: (prev?.n ?? 0) + 1, accountId, action }));
      onCreateAndNew?.();
    },
    [onCreateAndNew],
  );

  return (
    <InvestmentTransactionFormFields
      {...props}
      key={restart?.n ?? 0}
      // "Create & New" after a duplicate starts a blank entry, not a second copy.
      duplicateFrom={restart ? undefined : props.duplicateFrom}
      defaultAccountId={restart?.accountId ?? defaultAccountId}
      defaultAction={restart?.action ?? props.defaultAction}
      // A preselected security belongs to the first entry only.
      defaultSecurityId={restart ? undefined : props.defaultSecurityId}
      onCreateAnother={onCreateAndNew ? handleCreateAnother : undefined}
    />
  );
}
