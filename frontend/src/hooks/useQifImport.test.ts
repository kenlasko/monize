import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosError } from 'axios';
import { renderHook, act, cleanup } from '@/test/render';
import {
  forgetRunningImport,
  readRunningImport,
  rememberRunningImport,
} from '@/lib/binary-import-resume';
import { getCached, setCache } from '@/lib/apiCache';
import type { QifImportJob } from '@/lib/import';
import { useAuthStore } from '@/store/authStore';
import { MNY_POLL_INTERVAL_MS } from './useMnyImport';
import { useQifImport } from './useQifImport';

const api = vi.hoisted(() => ({ start: vi.fn(), getJob: vi.fn() }));
vi.mock('@/lib/import', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/import')>();
  return {
    ...original,
    importApi: {
      ...original.importApi,
      startQifMultiAccountImport: api.start,
      getQifImportJob: api.getJob,
    },
  };
});

const JOB_ID = '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b';
const job = (over: Partial<QifImportJob> = {}): QifImportJob => ({
  id: JOB_ID,
  status: 'running',
  progress: null,
  result: null,
  errorKey: null,
  errorMessage: null,
  dataCommitted: false,
  ...over,
});
const result = { imported: 3, skipped: 0, errors: 0, errorMessages: [] };
const completed = job({ status: 'completed', result: result as never, dataCommitted: true });
const request = { content: 'qif', currencyCode: 'CAD' };
const refusal = (status: number, data: object = {}) =>
  new AxiosError('refused', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    data,
  } as never);

describe('useQifImport', () => {
  const onRunning = vi.fn();
  const onCompleted = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    forgetRunningImport();
    api.start.mockResolvedValue(job({ status: 'pending' }));
    api.getJob.mockResolvedValue(job());
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useAuthStore.setState({ isAuthenticated: false });
  });

  const mount = async () => {
    const hook = renderHook(() => useQifImport({ onRunning, onCompleted }));
    await act(async () => undefined);
    return hook;
  };
  const poll = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(MNY_POLL_INTERVAL_MS);
    });

  it('follows the job until it has completed, and then asks no more', async () => {
    const hook = await mount();
    await act(async () => {
      expect(await hook.result.current.start(request, 'all.qif')).toBeNull();
    });
    expect(onRunning).toHaveBeenCalledTimes(1);
    expect(readRunningImport()).toMatchObject({ format: 'qif', jobId: JOB_ID, fileName: 'all.qif' });

    api.getJob.mockResolvedValue(
      job({ progress: { phase: 'transactions', processed: 5, total: 9 } }),
    );
    await poll();
    expect(hook.result.current.job?.progress?.processed).toBe(5);

    api.getJob.mockResolvedValue(completed);
    await poll();
    expect(onCompleted).toHaveBeenCalledExactlyOnceWith(result);
    expect(readRunningImport()).toBeNull();

    const asked = api.getJob.mock.calls.length;
    await poll();
    expect(api.getJob).toHaveBeenCalledTimes(asked);
  });

  it('does not take a lost poll for a failed import', async () => {
    const hook = await mount();
    await act(async () => {
      await hook.result.current.start(request, 'all.qif');
    });
    api.getJob.mockRejectedValueOnce(refusal(502));
    await poll();
    expect(hook.result.current.job?.status).toBe('pending');

    api.getJob.mockResolvedValue(completed);
    await poll();
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('asks before importing contents that were imported before', async () => {
    api.start.mockRejectedValue(
      refusal(409, { errorCode: 'qifAlreadyImported', message: 'Imported on 2027-01-02.' }),
    );
    const hook = await mount();
    await act(async () => {
      expect(await hook.result.current.start(request, 'all.qif')).toBeNull();
    });
    expect(hook.result.current.repeatWarning).toBe('Imported on 2027-01-02.');
    expect(onRunning).not.toHaveBeenCalled();

    act(() => hook.result.current.cancelRepeat());
    expect(hook.result.current.repeatWarning).toBeNull();
  });

  it.each([
    ['a refusal', refusal(409, { message: 'An import is already running.' }), { kind: 'refused', message: 'An import is already running.' }],
    ['no answer', refusal(502, { error: 'Backend unavailable' }), { kind: 'noAnswer' }],
    ['a timeout', new AxiosError('timeout', 'ECONNABORTED'), { kind: 'noAnswer' }],
  ])('tells %s apart when a start fails', async (_name, error, expected) => {
    api.start.mockRejectedValue(error);
    const hook = await mount();
    await act(async () => {
      expect(await hook.result.current.start(request, 'all.qif')).toEqual(expected);
    });
    expect(hook.result.current.job).toBeNull();
  });

  const remember = () =>
    rememberRunningImport({ format: 'qif', jobId: JOB_ID, fileName: 'all.qif', baseCurrency: 'CAD' });

  it('picks a running import up after a reload', async () => {
    remember();
    const hook = await mount();

    expect(onRunning).toHaveBeenCalledTimes(1);
    expect(hook.result.current.fileName).toBe('all.qif');

    api.getJob.mockResolvedValue(completed);
    await poll();
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('forgets a job the server no longer has, and keeps one it could not ask about', async () => {
    remember();
    api.getJob.mockRejectedValue(refusal(502));
    (await mount()).unmount();
    expect(readRunningImport()).not.toBeNull();

    api.getJob.mockRejectedValue(refusal(404));
    await mount();
    expect(readRunningImport()).toBeNull();
    expect(onRunning).not.toHaveBeenCalled();
  });

  it('asks again after a reload until the server answers', async () => {
    remember();
    api.getJob.mockRejectedValueOnce(refusal(502));
    await mount();
    expect(onRunning).not.toHaveBeenCalled();

    await poll();
    expect(onRunning).toHaveBeenCalledTimes(1);
  });

  it('leaves a remembered Money import alone', async () => {
    rememberRunningImport({ format: 'mny', jobId: JOB_ID, fileName: 'm.mny', baseCurrency: 'CAD' });
    const hook = await mount();
    expect(api.getJob).not.toHaveBeenCalled();

    act(() => hook.result.current.reset());
    expect(readRunningImport()?.format).toBe('mny');
  });

  it('shows nothing of a job once reset', async () => {
    const hook = await mount();
    await act(async () => {
      await hook.result.current.start(request, 'all.qif');
    });
    act(() => hook.result.current.reset());
    await poll();

    expect(hook.result.current.job).toBeNull();
    expect(readRunningImport()).toBeNull();
  });

  // The answer that ends the job is what drops the caches (`getQifImportJob`).
  const leaveWhileRunning = async () => {
    useAuthStore.setState({ isAuthenticated: true });
    const hook = await mount();
    await act(async () => {
      await hook.result.current.start(request, 'all.qif');
    });
    hook.unmount();
  };

  it('asks until the job has ended after the page was left, and keeps it for the next visit', async () => {
    await leaveWhileRunning();
    await poll();
    api.getJob.mockRejectedValueOnce(refusal(502));
    await poll();
    api.getJob.mockResolvedValue(completed);
    await poll();
    expect(api.getJob).toHaveBeenCalledTimes(3);

    await poll();
    expect(api.getJob).toHaveBeenCalledTimes(3);
    expect(onCompleted).not.toHaveBeenCalled();
    expect(readRunningImport()?.jobId).toBe(JOB_ID);

    await mount();
    expect(onCompleted).toHaveBeenCalledExactlyOnceWith(result);
  });

  it('follows an import whose start is answered only after the page was left', async () => {
    useAuthStore.setState({ isAuthenticated: true });
    let answer: (job: QifImportJob) => void = () => undefined;
    api.start.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const hook = await mount();
    act(() => void hook.result.current.start(request, 'all.qif'));
    hook.unmount();
    await act(async () => answer(job()));
    expect(onRunning).not.toHaveBeenCalled();

    api.getJob.mockResolvedValue(completed);
    await poll();
    expect(api.getJob).toHaveBeenCalledTimes(1);
  });

  it('drops the caches when the start got no answer, and not when it was refused', async () => {
    const hook = await mount();
    setCache('accounts:all:false', []);
    api.start.mockRejectedValue(refusal(409, { message: 'An import is already running.' }));
    await act(async () => void (await hook.result.current.start(request, 'all.qif')));
    expect(getCached('accounts:all:false')).toBeDefined();

    api.start.mockRejectedValue(refusal(504));
    await act(async () => void (await hook.result.current.start(request, 'all.qif')));
    expect(getCached('accounts:all:false')).toBeUndefined();
  });

  it('asks once per interval after leaving and coming back', async () => {
    await leaveWhileRunning();
    await mount();
    api.getJob.mockClear();
    await poll();
    expect(api.getJob).toHaveBeenCalledTimes(1);
  });

  it('asks no more off screen once the session has ended', async () => {
    await leaveWhileRunning();
    useAuthStore.setState({ isAuthenticated: false });
    await poll();
    expect(api.getJob).not.toHaveBeenCalled();
  });
});
