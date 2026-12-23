import { describe, it, expect } from 'vitest';
import {
  benchmarkLabel,
  fixedPartEveryPeriod,
  issuerLabel,
  penaltyText,
  programLabel,
  rateRuleLines,
  readsInflation,
  readsSemiannualRate,
} from './bond-labels';
import type { BondRateRule } from '@/types/bond';

const translator = (messages: Record<string, string>) => {
  const t = ((key: string) => messages[key]) as ((key: string) => string) & {
    has: (key: string) => boolean;
  };
  t.has = (key: string) => key in messages;
  return t;
};

describe('bond labels', () => {
  const t = translator({
    'bond.benchmarks.PL_CPI_GUS_YOY': 'CPI',
    'bond.issuers.PL_MF': 'Ministry of Finance (PL)',
    'bond.programs.EDO': '10-year indexed bonds',
  });

  it('uses the translated name where the catalog has one', () => {
    expect(benchmarkLabel(t, 'PL_CPI_GUS_YOY')).toBe('CPI');
    expect(issuerLabel(t, 'PL_MF')).toBe('Ministry of Finance (PL)');
    expect(programLabel(t, 'EDO')).toBe('10-year indexed bonds');
  });

  it('falls back to the code, never to an empty string', () => {
    expect(issuerLabel(t, 'XX_NEW')).toBe('XX_NEW');
    expect(programLabel(t, 'NEW')).toBe('NEW');
  });
});

describe('rateRuleLines', () => {
  const t = Object.assign(
    ((key: string, values?: Record<string, string | number>) =>
      `${key}${values ? JSON.stringify(values) : ''}`) as never,
    { has: (key: string) => key === 'bond.benchmarks.CPI' },
  ) as Parameters<typeof rateRuleLines>[0];
  const pct = (fraction: string) => `pct(${fraction})`;
  const rule = (over: Partial<BondRateRule>): BondRateRule => ({
    type: 'BENCHMARK_PLUS_SPREAD',
    benchmarkId: 'CPI',
    annualRate: null,
    firstPeriodRate: null,
    addend: '0.0200',
    benchmarkFloor: null,
    ...over,
  });

  it('says a discount bond\'s rule as a discount, whatever else the rule carries', () => {
    expect(
      rateRuleLines(t, rule({ type: 'ZERO_COUPON_DISCOUNT', benchmarkId: null, addend: null }), pct),
    ).toEqual(['bond.rate.rule.discount']);
  });

  it('says a rate stated for the first periods only, and that what follows is not this rate carried on', () => {
    expect(
      rateRuleLines(
        t,
        rule({ type: 'FIXED', benchmarkId: null, annualRate: '0.0260', addend: null, validPeriods: 40 }),
        pct,
      ),
    ).toEqual([
      'bond.rate.rule.fixedFor{"rate":"pct(0.0260)","periods":40}',
      'bond.rate.rule.afterValidPeriods',
    ]);
  });

  it('says a Series I composite as the fixed rate combined with the inflation benchmark, floored at zero', () => {
    expect(
      rateRuleLines(
        t,
        rule({ type: 'FIXED_PLUS_INFLATION_COMPOSITE', benchmarkId: 'US_I_BOND_INFLATION', addend: '0.0120' }),
        pct,
      ),
    ).toEqual([
      'bond.rate.rule.composite{"fixedRate":"pct(0.0120)","benchmark":"US_I_BOND_INFLATION"}',
      'bond.rate.rule.compositeFloor',
    ]);
  });

  it('says each early redemption penalty, the savings bond forfeit with its months and years', () => {
    const money = (amount: string) => `money(${amount})`;
    expect(penaltyText(t, { type: 'FIXED_FEE_PER_UNIT', amount: '0.70' }, money)).toBe(
      'bond.redemption.fixedFee{"amount":"money(0.70)"}',
    );
    expect(penaltyText(t, { type: 'FORFEIT_ACCRUED_SINCE_LAST_PAYMENT' }, money)).toBe(
      'bond.redemption.forfeitAccrued',
    );
    expect(
      penaltyText(
        t,
        { type: 'FORFEIT_LAST_MONTHS_INTEREST', months: 3, untilMonthsAfterPurchase: 60 },
        money,
      ),
    ).toBe('bond.redemption.forfeitLastMonths{"months":3,"years":5}');
  });

  it('names the interest parts of a composite as a fixed rate every period and inflation', () => {
    const composite = rule({ type: 'FIXED_PLUS_INFLATION_COMPOSITE', addend: '0.0120' });
    expect(readsInflation(composite)).toBe(true);
    expect(fixedPartEveryPeriod(composite)).toBe(true);
    expect(readsInflation(rule({ type: 'INFLATION_PLUS_MARGIN_AS_RATE' }))).toBe(true);
    expect(fixedPartEveryPeriod(rule({ type: 'INFLATION_PLUS_MARGIN_AS_RATE' }))).toBe(false);
    expect(readsInflation(rule({ type: 'BENCHMARK_PLUS_SPREAD' }))).toBe(false);
    expect(fixedPartEveryPeriod(rule({ type: 'FIXED', annualRate: '0.05' }))).toBe(true);
  });

  it('reads a six-month rate only for a composite', () => {
    expect(readsSemiannualRate(rule({ type: 'FIXED_PLUS_INFLATION_COMPOSITE' }))).toBe(true);
    for (const type of [
      'FIXED',
      'BENCHMARK_PLUS_SPREAD',
      'INFLATION_PLUS_MARGIN_AS_RATE',
      'ZERO_COUPON_DISCOUNT',
      'DAILY_INDEX_PLUS_SPREAD',
    ] as const) {
      expect(readsSemiannualRate(rule({ type }))).toBe(false);
    }
  });

  it('says a fixed rule as one sentence, and nothing for a fixed rule with no rate', () => {
    expect(rateRuleLines(t, rule({ type: 'FIXED', benchmarkId: null, annualRate: '0.0500', addend: null }), pct)).toEqual([
      'bond.rate.rule.fixed{"rate":"pct(0.0500)"}',
    ]);
    expect(rateRuleLines(t, rule({ type: 'FIXED', benchmarkId: null, annualRate: null, addend: null }), pct)).toEqual([]);
  });

  it('says a floating rule as a daily sentence with the floor and the lockout', () => {
    expect(
      rateRuleLines(
        t,
        rule({
          type: 'DAILY_INDEX_PLUS_SPREAD',
          addend: '0.00103',
          benchmarkFloor: '0',
          lockoutBusinessDays: 2,
        }),
        pct,
      ),
    ).toEqual([
      'bond.rate.rule.daily{"benchmark":"bond.benchmarks.CPI","addend":"pct(0.00103)"}',
      // The engine floors the day's rate (index plus spread), not the index.
      'bond.rate.rule.dailyFloor{"floor":"pct(0)"}',
      'bond.rate.rule.lockout{"days":2}',
    ]);
  });

  it('names the first period and then the benchmark plus the margin', () => {
    expect(rateRuleLines(t, rule({ firstPeriodRate: '0.0560' }), pct)).toEqual([
      'bond.rate.rule.firstThen{"firstRate":"pct(0.0560)","benchmark":"bond.benchmarks.CPI","addend":"pct(0.0200)"}',
    ]);
  });

  it('says every period when there is no first-period rate, and adds the zero floor', () => {
    expect(rateRuleLines(t, rule({ benchmarkFloor: '0.0000' }), pct)).toEqual([
      'bond.rate.rule.every{"benchmark":"bond.benchmarks.CPI","addend":"pct(0.0200)"}',
      'bond.rate.rule.floorZero{"benchmark":"bond.benchmarks.CPI"}',
    ]);
  });

  it('says nothing for a rule that lacks its benchmark or margin', () => {
    expect(rateRuleLines(t, rule({ benchmarkId: null }), pct)).toEqual([]);
    expect(rateRuleLines(t, rule({ addend: null }), pct)).toEqual([]);
  });
});
