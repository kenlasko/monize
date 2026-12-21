import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@/test/render';
import {
  IGNORE_RULE_VALUE,
  ruleAccountOptions,
  ruleAccountValue,
  ruleChangesFor,
  TradeAccountRulesFields,
} from './TradeAccountRulesFields';
import { emptyParserForm, newTradeAccountRule, type ParserFormState } from '@/lib/receipt-parser-form';
import type { ReceiptParserAccountOption } from '@/hooks/useReceiptParserLookups';

vi.mock('@/hooks/useInstitutionLogos', () => ({ useInstitutionLogos: () => ({}) }));

const ACCOUNTS: ReceiptParserAccountOption[] = [
  { value: 'acc-1', label: 'Dan RRSP', currencyCode: 'CAD', tradable: true },
];

function Harness({
  initial,
  onState,
  forwarders,
}: {
  initial: ParserFormState;
  onState: (form: ParserFormState) => void;
  forwarders?: string[];
}) {
  const [form, setForm] = useState(initial);
  return (
    <TradeAccountRulesFields
      form={form}
      accounts={ACCOUNTS}
      currencies={['CAD']}
      baseCurrency="CAD"
      forwarders={forwarders}
      onChange={(changes) =>
        setForm((current) => {
          const next = { ...current, ...(typeof changes === 'function' ? changes(current) : changes) };
          onState(next);
          return next;
        })
      }
    />
  );
}

const withRule = (over = {}) => emptyParserForm({ kind: 'trade', tradeAccountRules: [{ ...newTradeAccountRule(), match: 'RRSP', ...over }] });

describe('the account picker of a rule', () => {
  const t = ((key: string) => key) as never;

  it('offers Ignore this email right after the placeholder, then the accounts', () => {
    const options = ruleAccountOptions(ACCOUNTS, { ignore: false, accountId: '' }, 'Choose', 'Ignore this email', t);
    expect(options.map((o) => o.label)).toEqual(['Choose', 'Ignore this email', 'accountOption']);
    expect(options[1].value).toBe(IGNORE_RULE_VALUE);
  });

  it('holds the ignore choice as a value, and clears the other half when the choice changes', () => {
    expect(ruleAccountValue({ ignore: true, accountId: '' })).toBe(IGNORE_RULE_VALUE);
    expect(ruleAccountValue({ ignore: false, accountId: 'acc-1' })).toBe('acc-1');
    expect(ruleChangesFor(IGNORE_RULE_VALUE)).toEqual({ ignore: true, accountId: '' });
    expect(ruleChangesFor('acc-1')).toEqual({ ignore: false, accountId: 'acc-1' });
    expect(ruleChangesFor('')).toEqual({ ignore: false, accountId: '' });
  });
});

describe('TradeAccountRulesFields', () => {
  it('suggests the forwarder addresses already seen in stored emails', () => {
    const { container } = render(
      <Harness initial={withRule()} onState={() => {}} forwarders={['dan@example.com', 'sandi@example.com']} />,
    );
    const box = screen.getByLabelText('Forwarded by, rule 1 (optional)');
    const list = container.querySelector(`datalist#${box.getAttribute('list')}`);
    expect(list).not.toBeNull();
    expect([...list!.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual([
      'dan@example.com',
      'sandi@example.com',
    ]);
  });

  it('offers no suggestions when no stored email has a forwarder', () => {
    const { container } = render(<Harness initial={withRule()} onState={() => {}} />);
    expect(screen.getByLabelText('Forwarded by, rule 1 (optional)')).not.toHaveAttribute('list');
    expect(container.querySelector('datalist')).toBeNull();
  });

  it('has an optional Forwarded by email box on each rule, kept in the form as typed', () => {
    const states: ParserFormState[] = [];
    render(<Harness initial={withRule()} onState={(f) => states.push(f)} />);
    const box = screen.getByLabelText('Forwarded by, rule 1 (optional)') as HTMLInputElement;
    expect(box).toHaveAttribute('type', 'email');
    expect(box).toHaveAttribute('maxlength', '320');
    expect(box.value).toBe('');
    fireEvent.change(box, { target: { value: 'dan@example.com' } });
    expect(states.at(-1)?.tradeAccountRules[0].forwardedBy).toBe('dan@example.com');
    expect(box.value).toBe('dan@example.com');
  });

  it('shows an ignore rule as Ignore this email, and a stored forwarder in its box', () => {
    render(<Harness initial={withRule({ ignore: true, forwardedBy: 'dan@example.com' })} onState={() => {}} />);
    expect((screen.getByLabelText('Forwarded by, rule 1') as HTMLInputElement).value).toBe('dan@example.com');
    expect(screen.getAllByText('Ignore this email').length).toBeGreaterThan(0);
  });

  it('says an ignore rule with no address needs one, and stops saying so once it has one', () => {
    render(<Harness initial={withRule({ ignore: true })} onState={() => {}} />);
    const box = screen.getByLabelText('Forwarded by, rule 1');
    expect(screen.getByRole('alert')).toHaveTextContent(/Rule 1 ignores emails, so it needs a Forwarded by address/);
    expect(box).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(box, { target: { value: 'dan@example.com' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not complain about an account rule with no address', () => {
    render(<Harness initial={withRule()} onState={() => {}} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains the forwarder in a note, and gives each new rule the box too', () => {
    render(<Harness initial={withRule()} onState={() => {}} />);
    expect(screen.getByText(/Forwarded by is for a mailbox/)).toBeInTheDocument();
    expect(screen.getByText(/the default account is never used/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add an account rule' }));
    expect(screen.getByLabelText('Forwarded by, rule 2 (optional)')).toBeInTheDocument();
  });

  it('does not call the box optional on an ignore rule, where it is required', () => {
    render(<Harness initial={withRule({ ignore: true })} onState={() => {}} />);
    expect(screen.queryByLabelText(/optional/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Forwarded by (email address)')).toBeInTheDocument();
  });

  it('keeps calling the box optional on an account rule', () => {
    render(<Harness initial={withRule()} onState={() => {}} />);
    expect(screen.getByPlaceholderText('Forwarded by (optional email address)')).toBeInTheDocument();
  });

  it('says the default account is never used when one is set and a rule has an address', () => {
    render(
      <Harness
        initial={{ ...withRule({ forwardedBy: 'dan@example.com' }), tradeDefaultAccountId: 'acc-1' }}
        onState={() => {}}
      />,
    );
    expect(screen.getByText(/This default account is never used/)).toBeInTheDocument();
  });

  it.each([
    ['a default account but no rule has an address', { ...withRule(), tradeDefaultAccountId: 'acc-1' }],
    ['an address but no default account', withRule({ forwardedBy: 'dan@example.com' })],
  ])('shows no unused-default note with %s', (_name, initial) => {
    render(<Harness initial={initial} onState={() => {}} />);
    expect(screen.queryByText(/This default account is never used/)).not.toBeInTheDocument();
  });

  it('describes when the default account is used, not "when no rule applies"', () => {
    render(<Harness initial={withRule()} onState={() => {}} />);
    expect(screen.getByText(/Used only for an email that prints no account text/)).toBeInTheDocument();
    expect(screen.queryByText(/The account when no rule applies/)).not.toBeInTheDocument();
  });
});
