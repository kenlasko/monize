import { describe, expect, it } from 'vitest';
import { MAX_FILTER_SUGGESTIONS, matchFilterSuggestions } from './transaction-filter-suggestions';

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
});
