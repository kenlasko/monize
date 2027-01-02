import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/account';
import {
  MAX_FILTER_SUGGESTIONS,
  accountRuleSuggestions,
  matchFilterSuggestions,
  typedAmount,
  yearSuggestion,
} from './filter-suggestions';

const named = (...labels: string[]) => labels.map((label) => ({ id: label, label, kind: 'Payee', patch: {} }));
const labels = (candidates: ReturnType<typeof named>, text: string) =>
  matchFilterSuggestions(candidates, text).map((s) => s.label);

describe('matchFilterSuggestions', () => {
  it('puts names that start with the text first, then words that do, then the rest', () => {
    expect(labels(named('Low cost air', 'Pentecost', 'Costco', 'Food: Costly'), 'cost')).toEqual([
      'Costco',
      'Low cost air',
      'Food: Costly',
      'Pentecost',
    ]);
  });

  it('ignores case and punctuation, as every other list in the app does', () => {
    expect(labels(named("Zehr's Market"), 'zehrs')).toEqual(["Zehr's Market"]);
  });

  it('offers nothing for one letter, and for one character that is a word', () => {
    expect(labels(named('Costco'), 'c')).toEqual([]);
    expect(labels(named('茶店'), '茶')).toEqual(['茶店']);
  });

  it('offers a short list', () => {
    const many = named(...Array.from({ length: 30 }, (_, i) => `Shop ${i}`));
    expect(labels(many, 'shop')).toHaveLength(MAX_FILTER_SUGGESTIONS);
  });

  it('puts the name typed in full before longer ones, whatever order they come in', () => {
    expect(labels(named('Food: Groceries', 'Foodland', 'Food'), 'food')[0]).toBe('Food');
  });
});

describe('accountRuleSuggestions', () => {
  const account = (fields: Partial<Account>) =>
    ({ accountType: 'CHEQUING', isClosed: false, isTaxAdvantaged: false, institutionId: 'td', ...fields }) as Account;
  const NO_RULES = { accountIds: ['a'], institutionIds: [], accountTypes: [], taxAdvantaged: '' as const };
  const offer = (accounts: Account[], state = {}) =>
    accountRuleSuggestions({
      accounts,
      institutions: [
        { id: 'td', name: 'TD' },
        { id: 'rbc', name: 'RBC' },
      ],
      state: { ...NO_RULES, ...state },
      accountStatus: '',
      t: (key) => key,
      tc: (key) => key,
    });

  it('offers what tells the accounts apart, and nothing that is the same for all of them', () => {
    expect(offer([account({}), account({})]).map(({ id }) => id)).toEqual(['institution-td']);
    expect(
      offer([account({}), account({ accountType: 'SAVINGS', isClosed: true, isTaxAdvantaged: true })]).map(({ id }) => id),
    ).toEqual([
      'institution-td',
      'account-type-CHEQUING',
      'account-type-SAVINGS',
      'tax-yes',
      'tax-no',
      'account-status-active',
      'account-status-closed',
    ]);
  });

  it('adds to the rules set, and takes the ticked accounts off so it shows', () => {
    const [rule] = offer([account({})], { institutionIds: ['rbc'] });
    expect(rule.patch).toEqual({ institutionIds: ['rbc', 'td'], accountIds: [] });
    expect(offer([account({})], { institutionIds: ['td'] })).toEqual([]);
  });
});

describe('what a typed number names', () => {
  it('reads four digits as a year only where they can be one', () => {
    expect(yearSuggestion((key) => key, '2026')[0].patch).toEqual({
      timePeriod: 'custom',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
    expect(yearSuggestion((key) => key, '4500')).toEqual([]);
  });

  it('reads an amount in the reader\'s own number format, and nothing with letters in it', () => {
    expect(typedAmount('1,234.50', { group: ',', decimal: '.' })).toBe(1234.5);
    expect(typedAmount('1.234,50', { group: '.', decimal: ',' })).toBe(1234.5);
    expect(typedAmount('7 eleven', { group: ',', decimal: '.' })).toBeUndefined();
  });
});
