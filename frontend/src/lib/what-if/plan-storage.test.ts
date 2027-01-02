import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDataLocalStorage } from '@/lib/clear-data-local-storage';
import { clearIdentityScopedLocalStorage } from '@/lib/identity-session-storage';
import { adoptUserLocalStorage } from '@/lib/user-local-storage';
import { madeUp, payments, permanent } from '@/test/what-if/fixtures';
import { WHAT_IF_MAX_CHANGES, WHAT_IF_PLAN_KEY } from './plan';
import { readWhatIfPlan, writeWhatIfPlan } from './plan-storage';

// The wipe also clears the chat, through an import it does not wait for.
const clearChat = vi.hoisted(() => vi.fn());
vi.mock('@/store/aiChatStore', () => ({
  useAiChatStore: { getState: () => ({ clear: clearChat }) },
}));

const me = { userId: 'u-1', actingAsUserId: null };
const plan = [payments(['2031-01-05'], { amount: -5 }), permanent('2031-01-05', { frequency: 'WEEKLY' }), madeUp()];

const stored = () => JSON.parse(localStorage.getItem(WHAT_IF_PLAN_KEY) ?? 'null');
const store = (value: object) => localStorage.setItem(WHAT_IF_PLAN_KEY, JSON.stringify(value));

describe('the stored What If plan', () => {
  beforeEach(() => localStorage.clear());

  it('reads back what was written', () => {
    writeWhatIfPlan(me, plan);
    expect(readWhatIfPlan(me)).toEqual(plan);
  });

  it('is nothing when none was written, and leaves nothing once empty', () => {
    expect(readWhatIfPlan(me)).toEqual([]);
    writeWhatIfPlan(me, plan);
    writeWhatIfPlan(me, []);
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();
  });

  it('is only read by the person it belongs to, acting for the same owner', () => {
    writeWhatIfPlan(me, plan);
    expect(readWhatIfPlan({ ...me, userId: 'u-2' })).toEqual([]);
    expect(readWhatIfPlan({ ...me, actingAsUserId: 'u-3' })).toEqual([]);
  });

  it('ignores another version', () => {
    writeWhatIfPlan(me, plan);
    store({ ...stored(), version: 99 });
    expect(readWhatIfPlan(me)).toEqual([]);
  });

  it.each<[string, object]>([
    ['a date that is none', { ...plan[0], slots: ['2031-13-45'] }],
    ['no payment', { ...plan[0], slots: [] }],
    ['an amount that is text', { ...plan[0], amount: '5' }],
    ['a Custom frequency', { ...plan[1], frequency: 'CUSTOM' }],
    ['a kind it does not know', { ...plan[2], kind: 'other' }],
    ['an id that is none', { ...plan[2], id: 'x' }],
  ])('leaves out a change with %s and keeps the rest', (_name, broken) => {
    writeWhatIfPlan(me, plan);
    store({ ...stored(), changes: [broken, plan[2]] });
    expect(readWhatIfPlan(me)).toEqual([plan[2]]);
  });

  it('holds no more changes than a plan may', () => {
    writeWhatIfPlan(me, Array.from({ length: WHAT_IF_MAX_CHANGES + 5 }, () => plan[2]));
    expect(readWhatIfPlan(me)).toHaveLength(WHAT_IF_MAX_CHANGES);
  });

  it('survives a value that is not JSON and a storage that refuses', () => {
    localStorage.setItem(WHAT_IF_PLAN_KEY, '{');
    expect(readWhatIfPlan(me)).toEqual([]);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(() => writeWhatIfPlan(me, plan)).not.toThrow();
    setItem.mockRestore();
  });

  it('is set aside while somebody else is signed in, and there again for its owner', () => {
    adoptUserLocalStorage(me.userId);
    writeWhatIfPlan(me, plan);
    adoptUserLocalStorage('u-2');
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();
    adoptUserLocalStorage(me.userId);
    expect(readWhatIfPlan(me)).toEqual(plan);
  });

  it('goes with a change of context and a wipe of the data', async () => {
    writeWhatIfPlan(me, plan);
    clearIdentityScopedLocalStorage();
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();
    writeWhatIfPlan(me, plan);
    clearDataLocalStorage();
    expect(localStorage.getItem(WHAT_IF_PLAN_KEY)).toBeNull();
    // Left running, the import outlives the file and fails the whole run.
    await vi.waitFor(() => expect(clearChat).toHaveBeenCalled());
  });
});
