import { describe, it, expect } from 'vitest';
import { DEFAULT_PAYEE_LIST_STATE, parsePayeeListState, payeeListHref, payeeListQuery, rememberPayeeListQuery } from './payeeListUrl';

describe('payeeListUrl', () => {
  it('reads an empty query string as the defaults', () => {
    expect(parsePayeeListState(new URLSearchParams(''))).toEqual(DEFAULT_PAYEE_LIST_STATE);
  });

  it('reads page, search and filters', () => {
    expect(parsePayeeListState(new URLSearchParams('page=3&q=Gas&status=inactive&category=noDefaultCategory'))).toEqual({
      page: 3,
      search: 'Gas',
      status: 'inactive',
      category: 'noDefaultCategory',
    });
  });

  it.each(['0', '-2', '1.5', 'abc'])('falls back to page 1 for page=%s', (page) => {
    expect(parsePayeeListState(new URLSearchParams(`page=${page}`)).page).toBe(1);
  });

  it('falls back to the default filters for unknown values', () => {
    const state = parsePayeeListState(new URLSearchParams('status=bogus&category=bogus'));
    expect(state.status).toBe('active');
    expect(state.category).toBe('all');
  });

  it('leaves every default out of the query string', () => {
    expect(payeeListQuery(DEFAULT_PAYEE_LIST_STATE)).toBe('');
  });

  it('round-trips a non-default state', () => {
    const state = { page: 4, search: 'A & B', status: 'all' as const, category: 'uncategorizedTransactions' as const };
    expect(parsePayeeListState(new URLSearchParams(payeeListQuery(state)))).toEqual(state);
  });

  it('links back to plain /payees until the list remembers a query', () => {
    expect(payeeListHref()).toBe('/payees');
    rememberPayeeListQuery('page=2&q=Gas');
    expect(payeeListHref()).toBe('/payees?page=2&q=Gas');
    rememberPayeeListQuery('');
    expect(payeeListHref()).toBe('/payees');
  });
});
