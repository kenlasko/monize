import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWizardDraft, type WizardDraftPayload } from './wizard-draft-format';
import { fullWizardState } from './wizard-draft-fixtures';
import { DRAFT_RETRY_DELAY_MS, DRAFT_SAVE_DELAY_MS, WizardDraftSaver } from './wizard-draft-saver';

const save = vi.fn();
const get = vi.fn();
vi.mock('@/lib/budget-wizard-draft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/budget-wizard-draft')>()),
  budgetDraftApi: { save: (...args: unknown[]) => save(...args), get: () => get() },
}));

const named = (budgetName: string): WizardDraftPayload =>
  encodeWizardDraft({ step: 1, state: { ...fullWizardState(), budgetName } });
const confirm = (id: string, { revision }: { revision: number }) =>
  Promise.resolve({ id, revision, updatedAt: `saved-${revision}` });
const refusal = (errorCode: string) => ({ response: { status: 409, data: { errorCode } } });
const sentNames = () => save.mock.calls.map(([, data]) => data.payload.state.budgetName);

describe('WizardDraftSaver', () => {
  let saver: WizardDraftSaver;

  beforeEach(() => {
    vi.useFakeTimers();
    save.mockReset().mockImplementation(confirm);
    saver = new WizardDraftSaver(named('start'));
    saver.attach();
  });
  afterEach(() => vi.useRealTimers());

  it('saves nothing until something changes', async () => {
    saver.update(named('start'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getStatus()).toMatchObject({ phase: 'idle', hasWork: false });
    expect(saver.getRef()).toBeNull();
  });

  it('keeps saving while changes keep coming, the newest each time', async () => {
    for (let i = 0; i < 30; i += 1) {
      saver.update(named(`n${i}`));
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_DELAY_MS);
    expect(sentNames().at(-1)).toBe('n29');
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(save.mock.calls.length).toBeLessThanOrEqual(4);
    expect(saver.getStatus()).toMatchObject({ phase: 'saved', hasWork: true });
  });

  it('sends one save at a time, each built on the last', async () => {
    let answer!: () => void;
    save.mockImplementationOnce((id, data) => new Promise((resolve) => {
      answer = () => resolve({ id, revision: data.revision, updatedAt: 'first' });
    }));
    saver.update(named('one'));
    const flushed = saver.flush();
    saver.update(named('two'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(save).toHaveBeenCalledTimes(1);
    answer();
    await expect(flushed).resolves.toBe(true);
    expect(sentNames()).toEqual(['one', 'two']);
    expect(save.mock.calls[1][1]).toMatchObject({ baseRevision: 1, revision: 2 });
    expect(saver.getRef()).toEqual({ id: save.mock.calls[0][0], revision: 2 });
  });

  it('says a failed save is not saved, and tries again with a higher revision', async () => {
    save.mockRejectedValueOnce(new Error('offline'));
    saver.update(named('one'));
    await vi.advanceTimersByTimeAsync(DRAFT_SAVE_DELAY_MS);
    expect(saver.getStatus()).toMatchObject({ phase: 'failed', hasWork: true });
    await vi.advanceTimersByTimeAsync(DRAFT_RETRY_DELAY_MS);
    // The lost one may have been stored: the revision rises, the base does not.
    expect(save.mock.calls[1][1]).toMatchObject({ baseRevision: 0, revision: 2 });
    expect(saver.getStatus().phase).toBe('saved');
  });

  it('saves again after a failure even when the change was undone', async () => {
    save.mockRejectedValueOnce(new Error('timeout'));
    saver.update(named('one'));
    await expect(saver.flush()).resolves.toBe(false);
    saver.update(named('start'));
    await expect(saver.flush()).resolves.toBe(true);
    expect(sentNames()).toEqual(['one', 'start']);
  });

  it.each(['BUDGET_DRAFT_GONE', 'BUDGET_DRAFT_CHANGED', 'BUDGET_DRAFT_EXISTS'])(
    'stops for good on %s',
    async (code) => {
      save.mockRejectedValueOnce(refusal(code));
      saver.update(named('one'));
      await expect(saver.flush()).resolves.toBe(false);
      saver.update(named('two'));
      await vi.advanceTimersByTimeAsync(60_000);
      await expect(saver.flush()).resolves.toBe(false);
      expect(save).toHaveBeenCalledTimes(1);
      expect(saver.getStatus()).toMatchObject({ phase: 'refused', refusal: code });
    },
  );

  it('sends the last change when the wizard leaves the screen, once', async () => {
    save.mockRejectedValue(new Error('offline'));
    saver.update(named('one'));
    await expect(saver.detach()).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('says the last change was lost when leaving is what finds the draft refused', async () => {
    save.mockRejectedValue(refusal('BUDGET_DRAFT_CHANGED'));
    saver.update(named('one'));
    await expect(saver.detach()).resolves.toBe(false);
    // Refused before, the wizard has said so.
    await expect(saver.detach()).resolves.toBe(true);
  });

  it('never saves again once the budget is created', async () => {
    saver.update(named('one'));
    await saver.flush();
    saver.finish();
    saver.update(named('two'));
    await expect(saver.detach()).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  describe('content the server will never take', () => {
    const tooLarge = { response: { status: 400, data: {} } };

    it('is sent once, and a later change is tried again', async () => {
      save.mockRejectedValueOnce(tooLarge);
      saver.update(named('huge'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(save).toHaveBeenCalledTimes(1);
      expect(saver.getStatus()).toMatchObject({ phase: 'unsavable', hasWork: true });
      await expect(saver.settle()).resolves.toBe('never');

      saver.update(named('smaller'));
      await vi.advanceTimersByTimeAsync(DRAFT_SAVE_DELAY_MS);
      expect(saver.getStatus().phase).toBe('saved');
    });

    it('does not hold back the budget, which names what is stored', async () => {
      save.mockRejectedValueOnce(tooLarge);
      saver.update(named('huge'));
      await expect(saver.prepareCreate()).resolves.toBeNull();

      saver.update(named('one'));
      await saver.flush();
      save.mockRejectedValueOnce(tooLarge);
      saver.update(named('huge again'));
      await expect(saver.prepareCreate()).resolves.toMatchObject({ revision: 2 });
      saver.update(named('one'));
      expect(saver.getStatus().phase).toBe('saved');
    });

    it('asks what is stored when an earlier answer was lost', async () => {
      save.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(tooLarge);
      saver.update(named('one'));
      await saver.flush();
      const [id, { sessionId }] = save.mock.calls[0];
      saver.update(named('huge'));
      get.mockRejectedValueOnce(new Error('offline'));
      await expect(saver.prepareCreate()).resolves.toBe(false);
      get.mockResolvedValueOnce({ id, sessionId, revision: 1 });
      await expect(saver.prepareCreate()).resolves.toEqual({ id, revision: 1 });
      // A retry names the same draft, which the first request may have used.
      get.mockResolvedValue(null);
      await expect(saver.prepareCreate()).resolves.toEqual({ id, revision: 1 });
    });

    it('does not use up what another tab saved meanwhile', async () => {
      save.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(tooLarge);
      saver.update(named('one'));
      await saver.flush();
      saver.update(named('huge'));
      get.mockResolvedValueOnce({ id: save.mock.calls[0][0], sessionId: 'other', revision: 2 });
      await expect(saver.prepareCreate()).resolves.toBe(false);
      expect(saver.getStatus().refusal).toBe('BUDGET_DRAFT_CHANGED');
    });

    it('creates from a resumed draft nobody saved since', async () => {
      const resumed = new WizardDraftSaver(named('start'), { id: 'd-1', revision: 5, updatedAt: 'then' });
      save.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(tooLarge);
      resumed.update(named('one'));
      await resumed.flush();
      resumed.update(named('huge'));
      get.mockResolvedValueOnce({ id: 'd-1', sessionId: 'the one before', revision: 5 });
      await expect(resumed.prepareCreate()).resolves.toEqual({ id: 'd-1', revision: 5 });
    });

    it('is told apart from what is saved, whichever way the person goes back', async () => {
      save.mockRejectedValueOnce(tooLarge);
      saver.update(named('huge'));
      await saver.flush();
      saver.update(named('one'));
      await saver.flush();
      expect(saver.getStatus().phase).toBe('saved');
      saver.update(named('huge'));
      expect(saver.getStatus().phase).toBe('unsavable');
      await expect(saver.prepareCreate()).resolves.toMatchObject({ revision: 2 });
    });
  });

  it('waits for a budget it cannot reach the server to save for', async () => {
    save.mockRejectedValue(new Error('offline'));
    saver.update(named('one'));
    await expect(saver.prepareCreate()).resolves.toBe(false);
    await expect(saver.settle()).resolves.toBe('later');
    save.mockReset().mockImplementation(confirm);
    await expect(saver.settle()).resolves.toBe('ready');
  });

  it('goes on from the revision a resumed draft has', async () => {
    const resumed = new WizardDraftSaver(named('start'), { id: 'd-1', revision: 7, updatedAt: 'then' });
    expect(resumed.getStatus()).toMatchObject({ phase: 'saved', savedAt: 'then', hasWork: true });
    expect(resumed.getRef()).toEqual({ id: 'd-1', revision: 7 });
    resumed.update(named('one'));
    await resumed.flush();
    expect(save).toHaveBeenCalledWith('d-1', expect.objectContaining({ baseRevision: 7, revision: 8 }));
  });
});
