import { describe, it, expect } from 'vitest';
import { allocationHref, parseAllocationLink } from './allocation-link';

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const parse = (query: string) => parseAllocationLink(new URLSearchParams(query));

describe('allocation links', () => {
  it.each([
    { view: 'assetClass', slice: 'canonical:equity', accountIds: [ID1, ID2] },
    { view: 'country', slice: 'text:côte d’ivoire & co', accountIds: [] },
    { view: 'security', slice: 'other', accountIds: [] },
    { view: 'security', slice: null, accountIds: null },
  ] as const)('reads back what it writes: %j', (link) => {
    const href = allocationHref({ ...link, accountIds: link.accountIds && [...link.accountIds] });
    expect(href.startsWith('/reports/asset-allocation?')).toBe(true);
    expect(parse(href.split('?')[1])).toEqual(link);
  });

  it('always names the accounts, all of them included', () => {
    expect(allocationHref({ view: 'security', slice: 'cash', accountIds: [] })).toContain('accounts=all');
  });

  it('opens the default view for an unknown one', () => {
    expect(parse('view=tag')).toEqual({ view: 'security', slice: null, accountIds: null });
  });

  it('drops accounts that are not ids', () => {
    expect(parse(`accounts=nope,${ID1}`).accountIds).toEqual([ID1]);
    expect(parse('accounts=nope').accountIds).toBeNull();
  });
});
