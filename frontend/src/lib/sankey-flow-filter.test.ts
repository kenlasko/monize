import { describe, expect, it } from 'vitest';
import {
  sankeyFlowAccountId,
  sankeyFlowFields,
  sankeyFlowFromLink,
  sankeyFlowParams,
} from './sankey-flow-filter';

const A = '11111111-2222-4333-8444-555555555555';
const B = '66666666-7777-4888-8999-aaaaaaaaaaaa';

describe('the Sankey transfer filter', () => {
  it('names its fields as the server does, in a body and in a query string', () => {
    const filter = { node: 'class:savings', accountIds: [A, B] };
    expect(sankeyFlowFields(filter)).toEqual({ flowNode: 'class:savings', flowAccountIds: [A, B] });
    expect(sankeyFlowParams(filter, undefined)).toEqual({ flowNode: 'class:savings', flowAccountIds: `${A},${B}` });
    expect(sankeyFlowFields(undefined)).toEqual({});
    expect(sankeyFlowParams(undefined, [A])).toEqual({});
  });

  it('leaves its accounts out of a query string that already carries them, in any order', () => {
    const filter = { node: 'class:savings', accountIds: [A, B] };
    expect(sankeyFlowParams(filter, [B, A])).toEqual({ flowNode: 'class:savings' });
    for (const narrowed of [[], [A]]) {
      expect(sankeyFlowParams(filter, narrowed)).toEqual({ flowNode: 'class:savings', flowAccountIds: `${A},${B}` });
    }
    expect(sankeyFlowFromLink(new URLSearchParams({ flowNode: 'class:savings', accountIds: `${A},${B}` }))).toEqual(filter);
    expect(
      sankeyFlowFromLink(new URLSearchParams({ flowNode: 'class:savings', accountIds: A, flowAccountIds: `${A},${B}` })),
    ).toEqual(filter);
  });

  it.each(['class:savings', 'class:shared_settlements', 'inflow:borrowed', 'account:unlinked', `account:${B}`])(
    'reads %s from a link',
    (flowNode) => {
      expect(sankeyFlowFromLink(new URLSearchParams({ flowNode, flowAccountIds: `${A},${B}` }))).toEqual({
        node: flowNode,
        accountIds: [A, B],
      });
    },
  );

  it.each([
    ['no accounts', { flowNode: 'class:savings' }],
    ['no node', { flowAccountIds: A }],
    ['an account that is no UUID', { flowNode: 'class:savings', flowAccountIds: `${A},acc-1` }],
    ['a node that is no transfer', { flowNode: 'residual:unspent', flowAccountIds: A }],
    ['a node the report does not draw', { flowNode: 'class:cards', flowAccountIds: A }],
    ['a report side, which keeps its own scope', { flowNode: 'class:savings', flowAccountIds: A, reportSide: 'income' }],
    ['a budget float, which keeps its own scope', { flowNode: 'class:savings', flowAccountIds: A, floatBudgetId: B }],
  ])('drops a link with %s', (_label, params) => {
    expect(sankeyFlowFromLink(new URLSearchParams(params as Record<string, string>))).toBeUndefined();
  });

  it('knows which account a node stands for', () => {
    expect(sankeyFlowAccountId(`account:${A}`)).toBe(A);
    expect(sankeyFlowAccountId('account:unlinked')).toBeNull();
    expect(sankeyFlowAccountId('class:savings')).toBeNull();
  });
});
