import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@/test/render';
import {
  useTransactionEntryStore,
  useTransactionEntryMode,
  TRANSACTION_ENTRY_STORAGE_KEY,
} from './transactionEntryStore';

describe('transactionEntryStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTransactionEntryStore.setState({ mode: 'inline' });
  });

  it('starts inline, as Microsoft Money opened without its forms', () => {
    expect(useTransactionEntryStore.getState().mode).toBe('inline');
  });

  it('writes the mode, and only the mode, to localStorage', () => {
    useTransactionEntryStore.getState().setMode('form');

    const stored = window.localStorage.getItem(TRANSACTION_ENTRY_STORAGE_KEY);
    expect(JSON.parse(stored!).state).toEqual({ mode: 'form' });
  });

  it('reads and sets the mode through the hook', () => {
    const { result } = renderHook(() => useTransactionEntryMode());
    expect(result.current.mode).toBe('inline');
    act(() => result.current.setMode('form'));
    expect(result.current.mode).toBe('form');
  });

  describe('rehydrating', () => {
    const rehydrateWith = async (mode: unknown) => {
      window.localStorage.setItem(
        TRANSACTION_ENTRY_STORAGE_KEY,
        JSON.stringify({ state: { mode }, version: 0 }),
      );
      await useTransactionEntryStore.persist.rehydrate();
      return useTransactionEntryStore.getState().mode;
    };

    it('keeps a stored form', async () => {
      expect(await rehydrateWith('form')).toBe('form');
    });

    it.each([['grid'], [null], [42]])('reads a stored %s as inline', async (stored) => {
      useTransactionEntryStore.setState({ mode: 'form' });
      expect(await rehydrateWith(stored)).toBe('inline');
    });
  });
});
