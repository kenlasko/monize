import { describe, expect, it } from 'vitest';
import { WIZARD_DRAFT_FORMAT_VERSION, decodeWizardDraft, encodeWizardDraft } from './wizard-draft-format';
import { fullWizardState } from './wizard-draft-fixtures';

const formatVersion = WIZARD_DRAFT_FORMAT_VERSION;
/** What the server hands back: JSON, with an object's keys in another order. */
const stored = (value: unknown): any =>
  JSON.parse(JSON.stringify(value), (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v,
  );
const full = () => stored(encodeWizardDraft({ step: 2, state: fullWizardState() }));

describe('the stored wizard draft', () => {
  it('comes back with every choice, and its rows in order', () => {
    const back = decodeWizardDraft({ formatVersion, payload: full() });
    expect(back).toEqual({ step: 2, state: fullWizardState() });
    expect([...back!.state.selectedCategories.keys()]).toEqual(['c-pay', 'c-food']);
  });

  it('opens a first step with nothing analysed yet', () => {
    const state = { ...fullWizardState(), analysisResult: null, strategy: null, float: null };
    expect(decodeWizardDraft({ formatVersion, payload: stored(encodeWizardDraft({ step: 0, state })) })).toEqual({
      step: 0,
      state,
    });
  });

  it('keeps what a newer server adds to its analysis', () => {
    const payload = full();
    payload.state.analysisResult.categories[0].trend = 'up';
    expect(decodeWizardDraft({ formatVersion, payload })?.state.analysisResult?.categories[0]).toHaveProperty('trend', 'up');
  });

  it.each<[string, (payload: any) => void]>([
    ['a choice this version does not know', (p) => { p.state.weekStart = 1; }],
    ['a line field this version does not know', (p) => { p.state.selectedCategories[0][1].currency = 'EUR'; }],
    ['a strategy this version does not know', (p) => { p.state.strategy = 'ENVELOPE'; }],
    ['a missing amount', (p) => { p.state.selectedCategories[0][1].amount = null; }],
    ['a missing list', (p) => { delete p.state.selectedTransfers; }],
    ['a step past the last', (p) => { p.step = 4; }],
    ['a later step with no analysis', (p) => { p.state.analysisResult = null; }],
  ])('does not open a draft with %s', (_label, change) => {
    const payload = full();
    change(payload);
    expect(decodeWizardDraft({ formatVersion, payload })).toBeNull();
  });

  it('does not open a newer format, or one it has no way from', () => {
    expect(decodeWizardDraft({ formatVersion: formatVersion + 1, payload: full() })).toBeNull();
    expect(decodeWizardDraft({ formatVersion: 0, payload: full() })).toBeNull();
    expect(decodeWizardDraft({ formatVersion, payload: null })).toBeNull();
  });
});
