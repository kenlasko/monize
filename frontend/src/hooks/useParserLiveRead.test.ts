import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { act, renderHook } from '@/test/render';
import { LIVE_READ_DELAY_MS, useParserLiveRead } from './useParserLiveRead';
import type { ReceiptParserDefinition } from '@/types/email-receipts';

const api = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({ emailReceiptsApi: { parsers: { read: api.read } } }));

const def = (total: string): ReceiptParserDefinition => ({ version: 2, total: [total] }) as ReceiptParserDefinition;
const reading = (label: string) => ({ parsed: { label }, outcome: 'read' }) as never;

/** A promise the test settles by hand, to answer requests out of order. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const refusal = (message: string) =>
  new AxiosError('Bad Request', '400', undefined, undefined, {
    status: 400,
    statusText: 'Bad Request',
    data: { message },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('useParserLiveRead', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.read.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('reads once typing pauses, not on every keystroke', async () => {
    api.read.mockResolvedValue(reading('one'));
    const { result, rerender } = renderHook(({ d }) => useParserLiveRead(d, 'r-1', ''), {
      initialProps: { d: def('T {amount}') },
    });
    expect(result.current.pending).toBe(true);
    for (const text of ['To {amount}', 'Tot {amount}', 'Total {amount}']) {
      rerender({ d: def(text) });
      await advance(LIVE_READ_DELAY_MS - 100);
    }
    expect(api.read).not.toHaveBeenCalled();
    await advance(100);
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(api.read.mock.calls[0][0]).toEqual({ definition: def('Total {amount}'), receiptId: 'r-1' });
    expect(result.current.current).toBe(true);
    expect(result.current.pending).toBe(false);
    expect(result.current.result).toEqual(reading('one'));
  });

  it('sends the payee only when there is one', async () => {
    api.read.mockResolvedValue(reading('x'));
    renderHook(() => useParserLiveRead(def('A {amount}'), 'r-1', 'p-1'));
    await advance(LIVE_READ_DELAY_MS);
    expect(api.read.mock.calls[0][0]).toMatchObject({ payeeId: 'p-1' });
  });

  it('never lets a late answer for an older version replace the newer one', async () => {
    const older = deferred<unknown>();
    const newer = deferred<unknown>();
    api.read.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { result, rerender } = renderHook(({ d }) => useParserLiveRead(d, 'r-1', ''), {
      initialProps: { d: def('A {amount}') },
    });
    await advance(LIVE_READ_DELAY_MS);
    rerender({ d: def('B {amount}') });
    await advance(LIVE_READ_DELAY_MS);
    // The older request was aborted when the form changed.
    expect((api.read.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await act(async () => {
      newer.resolve(reading('B'));
    });
    await act(async () => {
      older.resolve(reading('A'));
    });
    expect(result.current.result).toEqual(reading('B'));
    expect(result.current.current).toBe(true);
  });

  it('keeps the last reading, not current, when the server refuses the definition as it is now', async () => {
    api.read.mockResolvedValueOnce(reading('good')).mockRejectedValueOnce(refusal('The profile definition is not valid: total[0]: capture_missing'));
    const { result, rerender } = renderHook(({ d }) => useParserLiveRead(d, 'r-1', ''), {
      initialProps: { d: def('Total {amount}') },
    });
    await advance(LIVE_READ_DELAY_MS);
    rerender({ d: def('Total {amoun') });
    await advance(LIVE_READ_DELAY_MS);
    expect(result.current.result).toEqual(reading('good'));
    expect(result.current.current).toBe(false);
    expect(result.current.pending).toBe(false);
    expect(result.current.failure).toMatchObject({ refused: true, message: expect.stringContaining('capture_missing') });
  });

  it('forgets a failure once the same version is read again, and is pending while it is', async () => {
    const retried = deferred<unknown>();
    api.read
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(retried.promise);
    const { result, rerender } = renderHook(({ d }) => useParserLiveRead(d, 'r-1', ''), {
      initialProps: { d: def('K {amount}') },
    });
    await advance(LIVE_READ_DELAY_MS);
    expect(result.current.failure).not.toBeNull();
    // Typed a character and took it back: the same version is asked for again.
    rerender({ d: def('K2 {amount}') });
    await advance(LIVE_READ_DELAY_MS);
    rerender({ d: def('K {amount}') });
    await advance(LIVE_READ_DELAY_MS);
    expect(result.current.failure).toBeNull();
    expect(result.current.pending).toBe(true);
    await act(async () => {
      retried.resolve(reading('K'));
    });
    expect(result.current.current).toBe(true);
    expect(result.current.failure).toBeNull();
  });

  it('reports a request that failed as a failure, never as nothing read', async () => {
    api.read.mockRejectedValue(new Error('Network Error'));
    const { result } = renderHook(() => useParserLiveRead(def('A {amount}'), 'r-1', ''));
    await advance(LIVE_READ_DELAY_MS);
    expect(result.current.result).toBeNull();
    expect(result.current.failure).toMatchObject({ refused: false });
  });

  it('asks nothing without an email or with JSON that does not parse', async () => {
    const { result } = renderHook(() => useParserLiveRead(null, 'r-1', ''));
    renderHook(() => useParserLiveRead(def('A {amount}'), '', ''));
    await advance(LIVE_READ_DELAY_MS * 2);
    expect(api.read).not.toHaveBeenCalled();
    expect(result.current.pending).toBe(false);
  });

  it('drops the reading of another email when the email changes', async () => {
    api.read.mockResolvedValueOnce(reading('first'));
    api.read.mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = renderHook(({ id }) => useParserLiveRead(def('A {amount}'), id, ''), {
      initialProps: { id: 'r-1' },
    });
    await advance(LIVE_READ_DELAY_MS);
    expect(result.current.result).toEqual(reading('first'));
    rerender({ id: 'r-2' });
    expect(result.current.result).toBeNull();
  });
});
