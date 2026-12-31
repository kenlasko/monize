import { describe, it, expect } from 'vitest';
import type { SavedFilter } from '@/lib/saved-filters';
import type { Account } from '@/types/account';
import {
  choiceFromSettings,
  contentOfSaved,
  currentAccountChoice,
  followedFilter,
  keptAccountChoice,
  matchingAccountIds,
  NO_FACETS,
  offerAccounts,
  resolveAccountIds,
  sameAccountRule,
  savedFilterSaying,
  savedFilterTicking,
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

  it('offers an orphan brokerage to schedules, which can be on one', () => {
    const orphan = { ...pair[0], id: 'orphan', linkedAccountId: null } as Account;
    const ids = (mode: 'schedules' | 'transactions') =>
      offerAccounts([...pair, orphan], mode, undefined, strip).map((entry) => entry.id).sort();
    expect(ids('schedules')).toEqual(['orphan', 'tfsa-c']);
    expect(ids('transactions')).toEqual(['tfsa-c']);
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

  it('asks only for accounts there are, while a filter that is a list cannot be read', () => {
    const choice = { accountIds: ['chq', 'gone'], filterId: 'f1' };
    expect(resolveAccountIds(choice, offered, null)).toEqual(['chq']);
    expect(resolveAccountIds({ accountIds: ['gone'], filterId: 'f1' }, offered, [])).toEqual([NO_ACCOUNT_ID]);
    // What is kept stays whole, for when the filter can be read again.
    expect(keptAccountChoice(choice, offered, null)).toBe(choice);
    expect(keptAccountChoice(choice, offered, [saved({ accountIds: ['card'] })])).toEqual({
      accountIds: ['card'],
      facets: undefined,
      filterId: 'f1',
    });
  });
});

describe('a saved account filter', () => {
  it('reads back what it was saved from', () => {
    const content = { accountIds: [], facets: { status: 'closed', institutionIds: ['td'], accountTypes: ['CREDIT_CARD'], taxAdvantaged: 'no' } as const };
    expect(contentOfSaved(savedFromContent(content, offered))).toEqual(content);
  });

  it('names a pair the same way wherever it was ticked, and is found by either half', () => {
    const fromReport = savedFromContent({ accountIds: ['chq', 'tfsa-c'] }, offered);
    expect(contentOfSaved(fromReport)).toEqual({ accountIds: ['chq', 'tfsa-b', 'tfsa-c'] });
    expect(matchingAccountIds(contentOfSaved(fromReport), offered)).toEqual(['chq', 'tfsa-c']);
    const row = saved({ accountIds: ['tfsa-b'] });
    expect(savedFilterSaying({ accountIds: ['tfsa-c'] }, offered, [row])).toBe(row);
  });

  it('names only the half that was ticked where the halves are offered apart', () => {
    const ledgers = offerAccounts(accounts, 'ledgers', undefined, strip);
    const cash = savedFromContent({ accountIds: ['tfsa-c'] }, ledgers);
    expect(contentOfSaved(cash)).toEqual({ accountIds: ['tfsa-c'] });
    expect(matchingAccountIds(contentOfSaved(cash), ledgers)).toEqual(['tfsa-c']);
    // Elsewhere the half stands for its pair, and a pair ticks both halves here.
    const portfolio = offerAccounts(accounts, 'portfolio', undefined, strip);
    expect(matchingAccountIds(contentOfSaved(cash), portfolio)).toEqual(['tfsa-b']);
    const whole = savedFromContent({ accountIds: ['tfsa-c'] }, offered);
    expect(matchingAccountIds(contentOfSaved(whole), ledgers)).toEqual(['tfsa-b', 'tfsa-c']);
  });

  it('is found by what it says, which the same accounts ticked by hand do not', () => {
    const row = saved({ accountTypes: ['CREDIT_CARD'] });
    expect(savedFilterSaying({ accountIds: ['card', 'old'], facets: cards }, offered, [row])).toBe(row);
    expect(savedFilterSaying({ accountIds: ['card', 'old'] }, offered, [row])).toBeUndefined();
    expect(savedFilterSaying({ accountIds: [] }, offered, [saved({})])).toBeUndefined();
    // Following one takes a reference to it.
    expect(followedFilter({ accountIds: ['card', 'old'], facets: cards }, [row])).toBeUndefined();
    expect(followedFilter({ accountIds: [], filterId: 'f1' }, [row])).toBe(row);
  });

  it('is still found as a list once one of its accounts is deleted', () => {
    const row = saved({ accountIds: ['chq', 'card', 'gone'] });
    expect(savedFilterSaying({ accountIds: ['card', 'chq'] }, offered, [row])).toBe(row);
    expect(savedFilterSaying({ accountIds: ['gone-2'] }, offered, [saved({ accountIds: ['gone'] })])).toBeUndefined();
  });

  it('is found by the accounts it ticks where a plain list is kept', () => {
    const row = saved({ accountTypes: ['CREDIT_CARD'] });
    expect(savedFilterTicking(['old', 'card'], offered, [row])).toBe(row);
    expect(savedFilterTicking(['card'], offered, [row])).toBeUndefined();
    expect(savedFilterTicking([], offered, [saved({ accountTypes: ['LOAN'] })])).toBeUndefined();
  });

  it('is not guessed at where two say the same, unless one was the last pressed', () => {
    const rows = [saved({ accountTypes: ['CREDIT_CARD'] }), saved({ accountTypes: ['CREDIT_CARD'] }, 'f2')];
    const content = { accountIds: [], facets: cards };
    expect(savedFilterSaying(content, offered, rows)).toBeUndefined();
    expect(savedFilterSaying(content, offered, rows, 'f2')).toBe(rows[1]);
    expect(savedFilterTicking(['card', 'old'], offered, rows)).toBeUndefined();
    expect(savedFilterTicking(['card', 'old'], offered, rows, 'f2')).toBe(rows[1]);
    // The last pressed is no answer once it no longer fits.
    expect(savedFilterTicking(['card', 'old'], offered, [rows[0]], 'f2')).toBe(rows[0]);
  });

  it('is not named for some of its accounts, unless it was the one pressed', () => {
    const row = saved({ accountIds: ['chq', 'elsewhere'] });
    expect(savedFilterTicking(['chq'], offered, [row])).toBeUndefined();
    expect(savedFilterTicking(['chq'], offered, [row], 'f1')).toBe(row);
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

  it('is the same rule whatever accounts it covers by now', () => {
    const rule = { accountIds: ['card'], facets: cards };
    expect(sameAccountRule(rule, { ...rule, accountIds: ['card', 'old'] })).toBe(true);
    expect(sameAccountRule({ accountIds: ['card'], filterId: 'f1' }, { ...rule, filterId: 'f1' })).toBe(true);
    expect(sameAccountRule(rule, { ...rule, filterId: 'f1' })).toBe(false);
    expect(sameAccountRule({ accountIds: ['card'] }, { accountIds: ['card', 'old'] })).toBe(false);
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
