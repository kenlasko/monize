import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { RuleEditor } from './RuleEditor';
import { lookupFixtures, makeRule } from './rules-test-fixtures';

Element.prototype.scrollIntoView = vi.fn();

const mocks = vi.hoisted(() => ({
  rules: { getById: vi.fn(), create: vi.fn(), update: vi.fn(), getApplications: vi.fn(), previewDraft: vi.fn(), previewRun: vi.fn(), run: vi.fn() },
  accounts: vi.fn(),
  payees: vi.fn(),
  categories: vi.fn(),
  tags: vi.fn(),
  currencies: vi.fn(),
  bill: vi.fn(),
}));

vi.mock('@/lib/transaction-rules-api', () => ({ transactionRulesApi: mocks.rules }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/accounts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accounts')>()),
  accountsApi: { getAll: (...args: unknown[]) => mocks.accounts(...args) },
}));
vi.mock('@/lib/payees', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payees')>()),
  payeesApi: { getAll: (...args: unknown[]) => mocks.payees(...args) },
}));
vi.mock('@/lib/categories', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/categories')>()),
  categoriesApi: { getAll: (...args: unknown[]) => mocks.categories(...args) },
}));
vi.mock('@/lib/tags', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tags')>()),
  tagsApi: { getAll: (...args: unknown[]) => mocks.tags(...args) },
}));
vi.mock('@/lib/scheduled-transactions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/scheduled-transactions')>()),
  scheduledTransactionsApi: { getById: (...args: unknown[]) => mocks.bill(...args) },
}));
vi.mock('@/lib/exchange-rates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/exchange-rates')>()),
  exchangeRatesApi: { getCurrencies: (...args: unknown[]) => mocks.currencies(...args) },
}));

const LOAN = '11111111-1111-4111-8111-000000000002';
const REPAYMENT = '22222222-2222-4222-8222-000000000001';
const LOANS = '33333333-3333-4333-8333-000000000001';
const INTEREST = '33333333-3333-4333-8333-000000000002';

const account = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  currencyCode: 'PLN',
  isClosed: false,
  isJoint: false,
  accountType: 'CHEQUING',
  accountSubType: null,
  ...extra,
});

const PATTERN = 'PRINCIPAL: {principal} INTEREST: {interest}PENALTY*';

async function renderEditor(ruleId?: string) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<RuleEditor ruleId={ruleId} />);
  });
  return result;
}

const card = (label: 'Condition' | 'Action', index = 0) => screen.getAllByRole('group', { name: label })[index];
const part = (action: HTMLElement, n: number) => within(action).getByRole('group', { name: `Split ${n}` });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save rule' }));
  });
}

function startRule() {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Loan instalment' } });
  click('+ Add condition');
  fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'description' } });
  fireEvent.change(screen.getByLabelText('Operator'), { target: { value: 'matches' } });
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: PATTERN } });
}

const PERCENT_TOTAL =
  'The percentages must add up to exactly 100% when every part is a percentage. Otherwise they must add up to less than 100% and one part must take the rest.';

/**
 * A split whose parts are fixed amounts or percentages of the transaction
 * (issue #2961): the editor offers both beside the captures and the rest,
 * takes the number in its own field, sends the stored form ("100", "25%"),
 * refuses percentages that cannot cover the transaction before anything is
 * sent, and opens a stored rule with its numbers as they were saved.
 */
beforeEach(() => {
  vi.clearAllMocks();
  mocks.accounts.mockResolvedValue([account(LOAN, 'Loan account', { accountType: 'LOAN' })]);
  mocks.payees.mockResolvedValue([{ id: REPAYMENT, name: 'Loan repayment' }]);
  mocks.categories.mockResolvedValue([
    { id: LOANS, name: 'Loans', parentId: null },
    { id: INTEREST, name: 'Interest', parentId: LOANS },
  ]);
  mocks.tags.mockResolvedValue(lookupFixtures.tags);
  mocks.currencies.mockResolvedValue(lookupFixtures.currencies);
  mocks.rules.getApplications.mockResolvedValue([]);
});

function addSplit(): HTMLElement {
  click('+ Add action');
  fireEvent.change(within(card('Action', 0)).getByLabelText('Action type'), { target: { value: 'split' } });
  return card('Action', 0);
}

function amountOf(scope: HTMLElement, choice: 'fixed' | 'percent' | 'rest', value?: string) {
  fireEvent.change(within(scope).getByLabelText('Amount'), { target: { value: choice } });
  if (value === undefined) return;
  const label = choice === 'percent' ? 'Percentage' : 'Fixed amount';
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
}

describe('RuleEditor: a split by fixed amounts and percentages', () => {
  it('sends a fixed amount, a percentage and the rest in the form the API takes', async () => {
    mocks.rules.create.mockResolvedValue(makeRule({ id: 'new-id' }));
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'fixed', '100');
    amountOf(part(action, 2), 'percent', '25');
    click('Add Split');
    amountOf(part(action, 3), 'rest');
    await save();
    expect(mocks.rules.create).toHaveBeenCalledTimes(1);
    expect(mocks.rules.create.mock.calls[0][0].actions).toEqual([
      { type: 'split', parts: [{ amount: '100' }, { amount: '25%' }, { amount: 'rest' }] },
    ]);
  });

  it('sends percentages alone when they add up to 100', async () => {
    mocks.rules.create.mockResolvedValue(makeRule({ id: 'new-id' }));
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'percent', '33.33');
    amountOf(part(action, 2), 'percent', '66.67');
    await save();
    expect(mocks.rules.create.mock.calls[0][0].actions[0].parts).toEqual([{ amount: '33.33%' }, { amount: '66.67%' }]);
  });

  it('refuses percentages that do not add up to 100 without a part taking the rest, before anything is sent', async () => {
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'percent', '60');
    amountOf(part(action, 2), 'percent', '25');
    await save();
    expect(mocks.rules.create).not.toHaveBeenCalled();
    expect(within(action).getByText(PERCENT_TOTAL)).toBeInTheDocument();
  });

  it('refuses percentages of 100 beside a part that takes the rest', async () => {
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'percent', '100');
    amountOf(part(action, 2), 'rest');
    await save();
    expect(mocks.rules.create).not.toHaveBeenCalled();
    expect(within(action).getByText(PERCENT_TOTAL)).toBeInTheDocument();
  });

  it('asks for the number of a fixed amount once, at its field', async () => {
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'fixed');
    amountOf(part(action, 2), 'rest');
    await save();
    expect(mocks.rules.create).not.toHaveBeenCalled();
    expect(within(part(action, 1)).getAllByText('Enter or choose a value.')).toHaveLength(1);
  });

  it('clears the number when the choice changes', async () => {
    await renderEditor();
    startRule();
    const action = addSplit();
    amountOf(part(action, 1), 'fixed', '100');
    amountOf(part(action, 1), 'percent');
    expect(within(part(action, 1)).getByLabelText('Percentage')).toHaveValue('');
  });
});

describe('RuleEditor: a stored split by fixed amounts and percentages', () => {
  const stored = makeRule({
    id: 'rule-fixed',
    revision: 2,
    condition: { all: [{ field: 'description', op: 'matches', value: PATTERN }] },
    actions: [
      {
        type: 'split',
        parts: [
          { amount: '120.5', categoryId: INTEREST },
          { amount: '12.5%', transferAccountId: LOAN },
          { amount: 'rest' },
        ],
      },
    ],
  });

  beforeEach(() => {
    mocks.rules.getById.mockResolvedValue(stored);
  });

  it('opens with each number in its field and nothing to save until something changes', async () => {
    await renderEditor('rule-fixed');
    const action = card('Action', 0);
    expect(within(part(action, 1)).getByLabelText('Amount')).toHaveValue('fixed');
    expect(within(part(action, 1)).getByLabelText('Fixed amount')).toHaveValue('120.50');
    expect(within(part(action, 2)).getByLabelText('Amount')).toHaveValue('percent');
    expect(within(part(action, 2)).getByLabelText('Percentage')).toHaveValue('12.50');
    expect(screen.getByRole('button', { name: 'Save rule' })).toBeDisabled();
  });

  it('saves an edited number with the rest of the definition as stored', async () => {
    mocks.rules.update.mockResolvedValue({ ...stored, revision: 3 });
    await renderEditor('rule-fixed');
    fireEvent.change(within(part(card('Action', 0), 2)).getByLabelText('Percentage'), { target: { value: '20' } });
    await save();
    expect(mocks.rules.update.mock.calls[0][1].actions).toEqual([
      {
        type: 'split',
        parts: [
          { amount: '120.5', categoryId: INTEREST },
          { amount: '20%', transferAccountId: LOAN },
          { amount: 'rest' },
        ],
      },
    ]);
  });
});
