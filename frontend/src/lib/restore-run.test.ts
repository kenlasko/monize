import { describe, it, expect, vi, beforeEach } from 'vitest';
import { backupApi, RestoreRun } from './backupApi';
import {
  findRestoreRunAfterInterruption,
  RestoreRunLostError,
  waitForRestoreRun,
} from './restore-run';

vi.mock('./backupApi', () => ({
  backupApi: {
    getRestoreRun: vi.fn(),
    getLatestRestoreRun: vi.fn(),
  },
}));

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

function axiosFailure(status?: number) {
  return Object.assign(new Error('request failed'), {
    isAxiosError: true,
    response: status === undefined ? undefined : { status, data: {} },
  });
}

describe('waitForRestoreRun', () => {
  beforeEach(() => {
    vi.mocked(backupApi.getRestoreRun).mockReset();
  });

  it('returns a finished run without asking again', async () => {
    const done = run({ status: 'committed' });
    await expect(waitForRestoreRun(done, { intervalMs: 1 })).resolves.toBe(done);
    expect(backupApi.getRestoreRun).not.toHaveBeenCalled();
  });

  it('polls until the run is no longer running', async () => {
    vi.mocked(backupApi.getRestoreRun)
      .mockResolvedValueOnce(run())
      .mockResolvedValueOnce(run({ status: 'failed', failureReason: 'stalled' }));

    await expect(waitForRestoreRun(run(), { intervalMs: 1 })).resolves.toMatchObject({
      status: 'failed',
      failureReason: 'stalled',
    });
    expect(backupApi.getRestoreRun).toHaveBeenCalledTimes(2);
    expect(backupApi.getRestoreRun).toHaveBeenCalledWith('run-1');
  });

  it('treats a failed poll as no answer, not as an outcome', async () => {
    vi.mocked(backupApi.getRestoreRun)
      .mockRejectedValueOnce(axiosFailure())
      .mockRejectedValueOnce(axiosFailure(502))
      .mockResolvedValueOnce(run({ status: 'committed' }));

    await expect(waitForRestoreRun(run(), { intervalMs: 1 })).resolves.toMatchObject({
      status: 'committed',
    });
  });

  it('gives up on a run the server no longer has', async () => {
    vi.mocked(backupApi.getRestoreRun).mockRejectedValue(axiosFailure(404));

    await expect(waitForRestoreRun(run(), { intervalMs: 1 })).rejects.toBeInstanceOf(
      RestoreRunLostError,
    );
  });

  it('stops when aborted', async () => {
    vi.mocked(backupApi.getRestoreRun).mockResolvedValue(run());
    const controller = new AbortController();
    const waiting = waitForRestoreRun(run(), { intervalMs: 5, signal: controller.signal });
    controller.abort();

    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('findRestoreRunAfterInterruption', () => {
  beforeEach(() => {
    vi.mocked(backupApi.getLatestRestoreRun).mockReset();
  });

  it('takes a run newer than the one known before the request', async () => {
    vi.mocked(backupApi.getLatestRestoreRun)
      .mockResolvedValueOnce(run({ id: 'old', status: 'committed' }))
      .mockResolvedValueOnce(run({ id: 'new' }));

    await expect(
      findRestoreRunAfterInterruption('old', { intervalMs: 1 }),
    ).resolves.toMatchObject({ id: 'new' });
  });

  it('takes a finished run too, when it is newer: the restore may have ended already', async () => {
    vi.mocked(backupApi.getLatestRestoreRun).mockResolvedValue(
      run({ id: 'new', status: 'committed' }),
    );

    await expect(
      findRestoreRunAfterInterruption(null, { intervalMs: 1 }),
    ).resolves.toMatchObject({ id: 'new', status: 'committed' });
  });

  it('takes only a running run when nothing was known before the request', async () => {
    vi.mocked(backupApi.getLatestRestoreRun)
      .mockResolvedValueOnce(run({ id: 'old', status: 'committed' }))
      .mockResolvedValueOnce(run({ id: 'new' }));

    await expect(
      findRestoreRunAfterInterruption(undefined, { intervalMs: 1 }),
    ).resolves.toMatchObject({ id: 'new' });
  });

  it('returns null when the server answers but holds no newer run', async () => {
    vi.mocked(backupApi.getLatestRestoreRun).mockResolvedValue(
      run({ id: 'old', status: 'committed' }),
    );

    await expect(
      findRestoreRunAfterInterruption('old', { intervalMs: 1, attempts: 3 }),
    ).resolves.toBeNull();
    expect(backupApi.getLatestRestoreRun).toHaveBeenCalledTimes(3);
  });

  it('says so when the server never answered', async () => {
    vi.mocked(backupApi.getLatestRestoreRun).mockRejectedValue(axiosFailure());

    await expect(
      findRestoreRunAfterInterruption(null, { intervalMs: 1, attempts: 2 }),
    ).resolves.toBe('unreachable');
  });
});
