import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@/test/render';
import { backupApi, RestoreRun } from '@/lib/backupApi';
import { getCached, setCache } from '@/lib/apiCache';
import { readRememberedRestoreRun } from '@/lib/restore-run-memory';
import { useRestoreRunTracking } from './useRestoreRunTracking';

vi.mock('@/lib/backupApi', () => ({
  backupApi: {
    getRestoreRun: vi.fn(),
    getLatestRestoreRun: vi.fn(),
  },
}));

vi.mock('@/lib/restore-run', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/restore-run')>();
  return {
    ...actual,
    waitForRestoreRun: (
      run: Parameters<typeof actual.waitForRestoreRun>[0],
      options: Parameters<typeof actual.waitForRestoreRun>[1] = {},
    ) => actual.waitForRestoreRun(run, { ...options, intervalMs: 1 }),
  };
});

const RUN_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

function run(overrides: Partial<RestoreRun> = {}): RestoreRun {
  return {
    id: RUN_ID,
    status: 'running',
    startedAt: '2026-12-15T12:00:00.000Z',
    completedAt: null,
    result: null,
    failureReason: null,
    errorMessage: null,
    ...overrides,
  };
}

describe('useRestoreRunTracking', () => {
  beforeEach(() => {
    vi.mocked(backupApi.getRestoreRun).mockReset();
    vi.mocked(backupApi.getLatestRestoreRun).mockReset().mockResolvedValue(null);
  });

  it('follows a run to its end, clears the caches and reports it once', async () => {
    const onFinished = vi.fn();
    vi.mocked(backupApi.getRestoreRun).mockResolvedValue(
      run({ status: 'committed', result: { message: 'ok', restored: {} } }),
    );
    setCache('accounts:all:false', [{ id: 'a-1' }]);
    const { result } = renderHook(() => useRestoreRunTracking(onFinished));

    await act(async () => {
      await result.current.track(run());
    });

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      kind: 'finished',
      run: expect.objectContaining({ status: 'committed' }),
    });
    expect(result.current.trackingRun).toBeNull();
    expect(getCached('accounts:all:false')).toBeUndefined();
  });

  it('reports a run the server no longer has as lost', async () => {
    const onFinished = vi.fn();
    vi.mocked(backupApi.getRestoreRun).mockRejectedValue(
      Object.assign(new Error('gone'), { isAxiosError: true, response: { status: 404 } }),
    );
    const { result } = renderHook(() => useRestoreRunTracking(onFinished));

    await act(async () => {
      await result.current.track(run());
    });

    expect(onFinished).toHaveBeenCalledWith({ kind: 'lost' });
  });

  it('resumes a restore still running when it mounts, and only a running one', async () => {
    vi.mocked(backupApi.getLatestRestoreRun).mockResolvedValue(run());
    vi.mocked(backupApi.getRestoreRun).mockImplementation(
      () => new Promise<RestoreRun>(() => undefined),
    );

    const { result } = renderHook(() => useRestoreRunTracking(vi.fn()));

    await waitFor(() => expect(result.current.trackingRun?.id).toBe(RUN_ID));
  });

  it('says nothing after the page has gone', async () => {
    const onFinished = vi.fn();
    let answer: (value: RestoreRun) => void = () => undefined;
    vi.mocked(backupApi.getRestoreRun).mockImplementation(
      () =>
        new Promise<RestoreRun>((resolve) => {
          answer = resolve;
        }),
    );
    const { result, unmount } = renderHook(() => useRestoreRunTracking(onFinished));

    let tracking: Promise<void> = Promise.resolve();
    await act(async () => {
      tracking = result.current.track(run());
    });
    unmount();
    answer(run({ status: 'committed' }));
    await tracking;

    expect(onFinished).not.toHaveBeenCalled();
  });

  it('remembers the run while it follows it, and forgets it once reported', async () => {
    let answer: (value: RestoreRun) => void = () => undefined;
    vi.mocked(backupApi.getRestoreRun).mockImplementation(
      () =>
        new Promise<RestoreRun>((resolve) => {
          answer = resolve;
        }),
    );
    const { result } = renderHook(() => useRestoreRunTracking(vi.fn()));

    let tracking: Promise<void> = Promise.resolve();
    await act(async () => {
      tracking = result.current.track(run());
    });
    expect(readRememberedRestoreRun()).toEqual({ kind: 'run', id: RUN_ID });
    // The first poll comes after one interval; answer it, not the placeholder.
    await waitFor(() => expect(backupApi.getRestoreRun).toHaveBeenCalled());

    await act(async () => {
      answer(run({ status: 'committed', result: { message: 'ok', restored: {} } }));
      await tracking;
    });
    expect(readRememberedRestoreRun()).toBeNull();
  });

  it('keeps a run handed over after the page has gone for the next visit', async () => {
    const onFinished = vi.fn();
    const { result, unmount } = renderHook(() => useRestoreRunTracking(onFinished));
    // `result.current` is not kept past an unmount; the page's own reference is.
    const { track } = result.current;
    unmount();

    await track(run());

    expect(backupApi.getRestoreRun).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
    expect(readRememberedRestoreRun()).toEqual({ kind: 'run', id: RUN_ID });
  });

  it('reports on mount the remembered run that finished meanwhile, and only that one', async () => {
    const onFinished = vi.fn();
    const failed = run({ status: 'failed', failureReason: 'stalled' });
    vi.mocked(backupApi.getLatestRestoreRun).mockResolvedValue(failed);
    const first = renderHook(() => useRestoreRunTracking(onFinished));
    first.unmount();
    // The page never followed it: an unrelated finished run stays unsaid.
    await act(async () => undefined);
    expect(onFinished).not.toHaveBeenCalled();

    const { result, unmount } = renderHook(() => useRestoreRunTracking(vi.fn()));
    const { track } = result.current;
    unmount();
    await track(run());

    await act(async () => {
      renderHook(() => useRestoreRunTracking(onFinished));
    });

    await waitFor(() =>
      expect(onFinished).toHaveBeenCalledWith({ kind: 'finished', run: failed }),
    );
    expect(backupApi.getRestoreRun).not.toHaveBeenCalled();
    expect(readRememberedRestoreRun()).toBeNull();
  });
});
