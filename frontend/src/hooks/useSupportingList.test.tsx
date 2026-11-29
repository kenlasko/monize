import { describe, it, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@/test/render';
import { useSupportingList } from './useSupportingList';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useSupportingList', () => {
  it('reports loading, then the list', async () => {
    const { result } = renderHook(() =>
      useSupportingList(() => Promise.resolve(['a'])),
    );
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(result.current.data).toEqual(['a']);
  });

  it('reports a failure as failed with no data, and a retry recovers', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('500'))
      .mockResolvedValueOnce(['a']);
    const { result } = renderHook(() => useSupportingList(fetcher));
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(result.current.data).toEqual([]);

    act(() => result.current.reload());
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(result.current.data).toEqual(['a']);
  });

  it('keeps the list on screen during a quiet reload', async () => {
    const second = deferred<string[]>();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(['a'])
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useSupportingList(fetcher));
    await waitFor(() => expect(result.current.status).toBe('loaded'));

    act(() => result.current.reload(true));
    expect(result.current.status).toBe('loaded');
    expect(result.current.data).toEqual(['a']);
  });

  it('keeps the loaded list when a quiet reload fails, and flags it', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(['a'])
      .mockRejectedValueOnce(new Error('500'));
    const { result } = renderHook(() => useSupportingList(fetcher));
    await waitFor(() => expect(result.current.status).toBe('loaded'));

    act(() => result.current.reload(true));
    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.status).toBe('loaded');
    expect(result.current.data).toEqual(['a']);
  });

  it('turns a failed visible reload into failed with no data', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(['a'])
      .mockRejectedValueOnce(new Error('500'));
    const { result } = renderHook(() => useSupportingList(fetcher));
    await waitFor(() => expect(result.current.status).toBe('loaded'));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(result.current.data).toEqual([]);
  });

  it('ignores a stale answer that lands after a newer one', async () => {
    const first = deferred<string[]>();
    const second = deferred<string[]>();
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useSupportingList(fetcher));

    act(() => result.current.reload());
    await act(async () => {
      second.resolve(['new']);
    });
    await act(async () => {
      first.resolve(['old']);
    });

    expect(result.current.data).toEqual(['new']);
    expect(result.current.status).toBe('loaded');
  });

  it('does not set state after unmount', async () => {
    const pending = deferred<string[]>();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = renderHook(() =>
      useSupportingList(() => pending.promise),
    );
    unmount();
    await act(async () => {
      pending.resolve(['late']);
    });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
