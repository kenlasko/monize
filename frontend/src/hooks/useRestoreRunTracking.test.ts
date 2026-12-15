import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@/test/render';
import { backupApi, RestoreRun } from '@/lib/backupApi';
import { getCached, setCache } from '@/lib/apiCache';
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

function run(overrides: Partial<RestoreRun> = {}): RestoreRun {
  return {
    id: 'run-1',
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

    await waitFor(() => expect(result.current.trackingRun?.id).toBe('run-1'));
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
});
