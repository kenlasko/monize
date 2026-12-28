import type {
  BondRateRule,
  BondRedemptionPenalty,
  BondValuationRefusal,
} from '@/types/bond';

/** The subset of next-intl's translator the label helpers need. */
interface Translator {
  (key: string): string;
  has: (key: string) => boolean;
}

/** A translator that also takes message arguments. */
interface ArgTranslator extends Translator {
  (key: string, values: Record<string, string | number>): string;
}

/** Investment action enum to its key in `investments.transactionList`. */
export const ACTION_LABEL_KEYS: Record<string, string> = {
  BUY: 'actionBuy',
  SELL: 'actionSell',
  DIVIDEND: 'actionDividend',
  INTEREST: 'actionInterest',
  CAPITAL_GAIN: 'actionCapitalGain',
  SPLIT: 'actionSplit',
  TRANSFER_IN: 'actionTransferIn',
  TRANSFER_OUT: 'actionTransferOut',
  REINVEST: 'actionReinvest',
  ADD_SHARES: 'actionAddShares',
  REMOVE_SHARES: 'actionRemoveShares',
  REINVEST_INTEREST: 'actionReinvestInterest',
  REINVEST_CAPITAL_GAIN_SHORT: 'actionReinvestCapitalGainShort',
  REINVEST_CAPITAL_GAIN_MEDIUM: 'actionReinvestCapitalGainMedium',
  REINVEST_CAPITAL_GAIN_LONG: 'actionReinvestCapitalGainLong',
  CAPITAL_GAIN_SHORT: 'actionCapitalGainShort',
  CAPITAL_GAIN_MEDIUM: 'actionCapitalGainMedium',
  CAPITAL_GAIN_LONG: 'actionCapitalGainLong',
  REDEEM: 'actionRedeem',
  RETURN_OF_CAPITAL: 'actionReturnOfCapital',
  SHORT_SELL: 'actionShortSell',
  BUY_TO_COVER: 'actionBuyToCover',
  MISC_INCOME: 'actionMiscIncome',
  MISC_EXPENSE: 'actionMiscExpense',
  OPTION_GRANT: 'actionOptionGrant',
  OPTION_VEST: 'actionOptionVest',
  OPTION_EXERCISE: 'actionOptionExercise',
  OPTION_EXPIRE: 'actionOptionExpire',
  BUY_TO_OPEN: 'actionBuyToOpen',
  SELL_TO_CLOSE: 'actionSellToClose',
  SELL_TO_OPEN: 'actionSellToOpen',
  BUY_TO_CLOSE: 'actionBuyToClose',
  EXPIRATION: 'actionExpiration',
  EXERCISE: 'actionExercise',
  ASSIGNMENT: 'actionAssignment',
  ADJUST_COST_BASIS: 'actionAdjustCostBasis',
};

/** A benchmark by its translated name where the catalog has one, else by its id. */
export function benchmarkLabel(t: Translator, benchmarkId: string): string {
  return t.has(`bond.benchmarks.${benchmarkId}`)
    ? t(`bond.benchmarks.${benchmarkId}`)
    : benchmarkId;
}

/** An issuer by its translated name where the catalog has one, else by its code. */
export function issuerLabel(t: Translator, issuerCode: string): string {
  return t.has(`bond.issuers.${issuerCode}`)
    ? t(`bond.issuers.${issuerCode}`)
    : issuerCode;
}

/** A program by its translated name where the catalog has one, else by its code. */
export function programLabel(t: Translator, programCode: string): string {
  return t.has(`bond.programs.${programCode}`)
    ? t(`bond.programs.${programCode}`)
    : programCode;
}

/** True when the rule's benchmark is an inflation measure, so its share of the interest is "from inflation". */
export function readsInflation(rule: BondRateRule): boolean {
  return (
    rule.type === 'INFLATION_PLUS_MARGIN_AS_RATE' ||
    rule.type === 'FIXED_PLUS_INFLATION_COMPOSITE'
  );
}

/**
 * True when the rule's benchmark is a rate for six months, not for a year: a
 * composite counts it twice in its annual rate (fixed + 2 x i + fixed x i).
 */
export function readsSemiannualRate(rule: BondRateRule): boolean {
  return rule.type === 'FIXED_PLUS_INFLATION_COMPOSITE';
}

/**
 * True when the fixed part of the interest is earned every period (a fixed
 * rate, or the fixed rate of a composite), not only in the first one.
 */
export function fixedPartEveryPeriod(rule: BondRateRule): boolean {
  return rule.type === 'FIXED' || rule.type === 'FIXED_PLUS_INFLATION_COMPOSITE';
}

/**
 * One early redemption penalty in words: one case per type, so a type the
 * server adds fails to compile here. `money` formats a decimal string.
 */
export function penaltyText(
  t: ArgTranslator,
  penalty: BondRedemptionPenalty,
  money: (amount: string) => string,
): string {
  switch (penalty.type) {
    case 'FIXED_FEE_PER_UNIT':
      return t('bond.redemption.fixedFee', { amount: money(penalty.amount) });
    case 'FORFEIT_ACCRUED_SINCE_LAST_PAYMENT':
      return t('bond.redemption.forfeitAccrued');
    case 'FORFEIT_LAST_MONTHS_INTEREST':
      return t('bond.redemption.forfeitLastMonths', {
        months: penalty.months,
        years: penalty.untilMonthsAfterPurchase / 12,
      });
    default: {
      const unreachable: never = penalty;
      return unreachable;
    }
  }
}

/**
 * How a rate rule reads, in words, one line per sentence. `pct` formats a
 * fraction string as a percentage (the caller owns the number format); a rule
 * with a missing figure says nothing rather than a guess.
 */
export function rateRuleLines(
  t: ArgTranslator,
  rule: BondRateRule,
  pct: (fraction: string) => string,
): string[] {
  if (rule.type === 'ZERO_COUPON_DISCOUNT') return [t('bond.rate.rule.discount')];
  if (rule.type === 'FIXED') {
    if (rule.annualRate === null) return [];
    const rate = pct(rule.annualRate);
    // A rate stated for the first periods only: what follows is announced, never this rate carried on.
    return rule.validPeriods === undefined
      ? [t('bond.rate.rule.fixed', { rate })]
      : [
          t('bond.rate.rule.fixedFor', { rate, periods: rule.validPeriods }),
          t('bond.rate.rule.afterValidPeriods'),
        ];
  }
  if (rule.benchmarkId === null || rule.addend === null) return [];
  const benchmark = benchmarkLabel(t, rule.benchmarkId);
  const addend = pct(rule.addend);
  if (rule.type === 'FIXED_PLUS_INFLATION_COMPOSITE') {
    return [
      t('bond.rate.rule.composite', { fixedRate: addend, benchmark }),
      t('bond.rate.rule.compositeFloor'),
    ];
  }
  if (rule.type === 'DAILY_INDEX_PLUS_SPREAD') {
    const daily = [t('bond.rate.rule.daily', { benchmark, addend })];
    // The engine floors the day's rate (index plus spread), not the index.
    if (rule.benchmarkFloor !== null) {
      daily.push(
        t('bond.rate.rule.dailyFloor', { floor: pct(rule.benchmarkFloor) }),
      );
    }
    if (rule.lockoutBusinessDays) {
      daily.push(t('bond.rate.rule.lockout', { days: rule.lockoutBusinessDays }));
    }
    return daily;
  }
  const lines =
    rule.firstPeriodRate === null
      ? [t('bond.rate.rule.every', { benchmark, addend })]
      : [
          t('bond.rate.rule.firstThen', {
            firstRate: pct(rule.firstPeriodRate),
            benchmark,
            addend,
          }),
        ];
  if (rule.benchmarkFloor !== null && Number(rule.benchmarkFloor) === 0) {
    lines.push(t('bond.rate.rule.floorZero', { benchmark }));
  }
  return lines;
}

/**
 * Why a lot is not valued, in words: one case per refusal code, so a code the
 * server adds fails to compile here instead of reading as another code's
 * message. A code this client does not know says nothing (the row already
 * reads "Not valued").
 */
export function valuationRefusalText(
  t: ArgTranslator,
  refusal: BondValuationRefusal,
  formatDate: (date: string) => string,
): string | null {
  switch (refusal.code) {
    case 'PURCHASE_AFTER_MATURITY':
      return t('bond.valuationRefusal.PURCHASE_AFTER_MATURITY', {
        maturityDate: formatDate(refusal.params.maturityDate),
        purchaseDate: formatDate(refusal.params.purchaseDate),
      });
    case 'PURCHASE_OUTSIDE_SALE_WINDOW':
      return t('bond.valuationRefusal.PURCHASE_OUTSIDE_SALE_WINDOW', {
        from: formatDate(refusal.params.from),
        to: formatDate(refusal.params.to),
        purchaseDate: formatDate(refusal.params.purchaseDate),
      });
    default: {
      const unreachable: never = refusal;
      void unreachable;
      return null;
    }
  }
}
