import { describe, it, expect } from 'vitest';
import type { SavedFilter } from '@/lib/saved-filters';
import type { Account } from '@/types/account';
import {
  choiceFromSettings,
  contentOfSaved,
  currentAccountChoice,
  matchingAccountIds,
  NO_FACETS,
  offerAccounts,
  resolveAccountIds,
  sameAccountContent,
  savedFilterInForce,
  savedFromContent,
  settingsFromChoice,
  type AccountChoice,
} from './account-choice';
import { NO_ACCOUNT_ID } from './account-scope';

const account = (id: string, rest: Partial<Account> = {}): Account =>
  ({
    id,
    name: id,
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    institutionId: null,
    isClosed: false,
    isTaxAdvantaged: false,
    ...rest,
  }) as Account;

const pair = [
  account('tfsa-b', { name: 'TFSA - Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: 'tfsa-c', isTaxAdvantaged: true }),
  account('tfsa-c', { name: 'TFSA - Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'tfsa-b', isTaxAdvantaged: true }),
];
const accounts = [
  account('chq', { institutionId: 'td' }),
  account('card', { accountType: 'CREDIT_CARD', institutionId: 'td' }),
  account('old', { accountType: 'CREDIT_CARD', isClosed: true }),
  ...pair,
];
const strip = (name: string) => name.replace(/ - (Brokerage|Cash)$/, '');
const offered = offerAccounts(accounts, 'transactions', undefined, strip);
const cards = { ...NO_FACETS, accountTypes: ['CREDIT_CARD'] };

const saved = (filters: SavedFilter['filters'], id = 'f1'): SavedFilter =>
  ({ id, name: 'Cards', surface: 'accounts', filters }) as unknown as SavedFilter;

describe('offerAccounts', () => {
  it('offers a pair once, under the id of the ledger the place reads', () => {
    expect(offered.map((entry) => entry.id)).toEqual(['chq', 'card', 'old', 'tfsa-c']);
    expect(offerAccounts(accounts, 'portfolio', undefined, strip).map((entry) => entry.id)).toEqual(['tfsa-b']);
  });

  it('offers each half for itself to a rule, and labels it from its own row', () => {
    const ledgers = offerAccounts(pair, 'ledgers', undefined, strip);
    expect(ledgers.map((entry) => [entry.id, entry.account.name])).toEqual([
      ['tfsa-b', 'TFSA - Brokerage'],
      ['tfsa-c', 'TFSA - Cash'],
    ]);
  });

  it('keeps a pair when either half passes the restriction', () => {
    const onlyBrokerage = (a: Account) => a.accountSubType === 'INVESTMENT_BROKERAGE';
    expect(offerAccounts(accounts, 'transactions', onlyBrokerage, strip).map((entry) => entry.id)).toEqual(['tfsa-c']);
  });
});

describe('resolveAccountIds', () => {
  it('leaves ticked accounts as they are, and none ticked as every account', () => {
    expect(resolveAccountIds({ accountIds: ['chq'] }, offered, null)).toEqual(['chq']);
    expect(resolveAccountIds({ accountIds: [] }, offered, null)).toEqual([]);
  });

  it('works criteria out over the accounts on offer', () => {
    expect(resolveAccountIds({ accountIds: ['card'], facets: cards }, offered, null)).toEqual(['card', 'old']);
    expect(
      resolveAccountIds({ accountIds: [], facets: { ...cards, status: 'active' } }, offered, null),
    ).toEqual(['card']);
  });

  it('keeps the last matches until the accounts are known', () => {
    expect(resolveAccountIds({ accountIds: ['card'], facets: cards }, [], null)).toEqual(['card']);
  });

  it('names an account nobody has when nothing matches, since an empty list is every account', () => {
    const none = { ...NO_FACETS, institutionIds: ['gone'] };
    expect(resolveAccountIds({ accountIds: ['card'], facets: none }, offered, null)).toEqual([NO_ACCOUNT_ID]);
    expect(resolveAccountIds({ accountIds: [], facets: none }, [], null)).toEqual([NO_ACCOUNT_ID]);
  });

  it('follows the saved filter over the copy, and the copy once the filter is gone', () => {
    const choice: AccountChoice = { accountIds: ['card'], facets: { ...cards, status: 'active' }, filterId: 'f1' };
    expect(resolveAccountIds(choice, offered, [saved({ accountTypes: ['CREDIT_CARD'] })])).toEqual(['card', 'old']);
    expect(resolveAccountIds(choice, offered, [])).toEqual(['card']);
    expect(currentAccountChoice(choice, offered, [saved({ accountTypes: ['CREDIT_CARD'] })])).toEqual({
      accountIds: ['card', 'old'],
      facets: { ...NO_FACETS, accountTypes: ['CREDIT_CARD'] },
      filterId: 'f1',
    });
  });

  it('keeps the accounts of a deleted filter that was a list', () => {
    expect(resolveAccountIds({ accountIds: ['chq'], filterId: 'f1' }, offered, [])).toEqual(['chq']);
  });
});

describe('a saved account filter', () => {
  it('reads back what it was saved from', () => {
    const content = { accountIds: [], facets: { status: 'closed', institutionIds: ['td'], accountTypes: ['CREDIT_CARD'], taxAdvantaged: 'no' } as const };
    expect(contentOfSaved(savedFromContent(content, offered))).toEqual(content);
  });

  it('names a pair the same way wherever it was ticked, and is found by either half', () => {
    const fromReport = savedFromContent({ accountIds: ['chq', 'tfsa-c'] }, offered);
    expect(contentOfSaved(fromReport)).toEqual({ accountIds: ['chq', 'tfsa-b'] });
    expect(matchingAccountIds(contentOfSaved(fromReport), offered)).toEqual(['chq', 'tfsa-c']);
    expect(sameAccountContent({ accountIds: ['tfsa-b'] }, { accountIds: ['tfsa-c'] }, offered)).toBe(true);
  });

  it('is in force by what it says when no reference names it', () => {
    const row = saved({ accountTypes: ['CREDIT_CARD'] });
    expect(savedFilterInForce({ accountIds: ['card', 'old'], facets: cards }, offered, [row])).toBe(row);
    // The same accounts ticked by hand are a list, not the rule.
    expect(savedFilterInForce({ accountIds: ['card', 'old'] }, offered, [row])).toBeUndefined();
    expect(savedFilterInForce({ accountIds: [] }, offered, [row])).toBeUndefined();
  });
});

describe('a choice as stored settings', () => {
  it('round-trips ticks, criteria and a filter reference', () => {
    const choices: AccountChoice[] = [
      { accountIds: [] },
      { accountIds: ['chq'] },
      { accountIds: ['card'], facets: { ...cards, status: 'active', taxAdvantaged: 'no', institutionIds: ['td'] } },
      { accountIds: ['card'], filterId: 'f1' },
    ];
    for (const choice of choices) {
      expect(choiceFromSettings(JSON.parse(JSON.stringify(settingsFromChoice(choice))))).toEqual(choice);
    }
  });

  it('reads the plain list of an older version, and drops what it cannot read', () => {
    expect(choiceFromSettings(['chq', 7])).toEqual({ accountIds: ['chq'] });
    expect(choiceFromSettings('chq')).toEqual({ accountIds: [] });
    expect(choiceFromSettings({ accountIds: null, accountStatus: 'nonsense', accountTypes: 'x' })).toEqual({ accountIds: [] });
  });

  it('names every setting, so a new choice clears what the last one said', () => {
    expect(Object.keys(settingsFromChoice({ accountIds: ['chq'] })).sort()).toEqual([
      'accountFilterId',
      'accountIds',
      'accountInstitutionIds',
      'accountStatus',
      'accountTaxAdvantaged',
      'accountTypes',
    ]);
  });
});
