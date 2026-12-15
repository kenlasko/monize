import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  forgetRestoreRun,
  readRememberedRestoreRun,
  rememberRestoreRun,
  RESTORE_RUN_MEMORY_KEY,
} from './restore-run-memory';

const RUN_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

describe('restore-run-memory', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    forgetRestoreRun();
  });

  it('reads back the run it remembered', () => {
    rememberRestoreRun({ kind: 'run', id: RUN_ID });

    expect(readRememberedRestoreRun()).toEqual({ kind: 'run', id: RUN_ID });
  });

  it('reads back an upload not yet answered, with or without an earlier run', () => {
    rememberRestoreRun({ kind: 'after', previousId: RUN_ID });
    expect(readRememberedRestoreRun()).toEqual({ kind: 'after', previousId: RUN_ID });

    rememberRestoreRun({ kind: 'after', previousId: null });
    expect(readRememberedRestoreRun()).toEqual({ kind: 'after', previousId: null });
  });

  it('forgets it', () => {
    rememberRestoreRun({ kind: 'run', id: RUN_ID });
    forgetRestoreRun();

    expect(readRememberedRestoreRun()).toBeNull();
    expect(sessionStorage.getItem(RESTORE_RUN_MEMORY_KEY)).toBeNull();
  });

  it('follows the tab storage, so a clear on sign-out is a clear', () => {
    rememberRestoreRun({ kind: 'run', id: RUN_ID });
    sessionStorage.removeItem(RESTORE_RUN_MEMORY_KEY);

    expect(readRememberedRestoreRun()).toBeNull();
  });

  it('drops an entry older than the server keeps a finished run', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    rememberRestoreRun({ kind: 'run', id: RUN_ID });
    vi.setSystemTime(new Date('2026-12-11T10:00:01Z'));

    expect(readRememberedRestoreRun()).toBeNull();
    expect(sessionStorage.getItem(RESTORE_RUN_MEMORY_KEY)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['an id that is not a UUID', JSON.stringify({ kind: 'run', id: 'x', savedAt: Date.now() })],
    ['an unknown shape', JSON.stringify({ kind: 'job', id: RUN_ID, savedAt: Date.now() })],
    ['no time', JSON.stringify({ kind: 'run', id: RUN_ID })],
    [
      'an earlier run that is not a UUID',
      JSON.stringify({ kind: 'after', previousId: 'x', savedAt: Date.now() }),
    ],
  ])('drops %s', (_label, stored) => {
    sessionStorage.setItem(RESTORE_RUN_MEMORY_KEY, stored);

    expect(readRememberedRestoreRun()).toBeNull();
    expect(sessionStorage.getItem(RESTORE_RUN_MEMORY_KEY)).toBeNull();
  });

  it('keeps the run in memory where the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });

    rememberRestoreRun({ kind: 'run', id: RUN_ID });

    expect(readRememberedRestoreRun()).toEqual({ kind: 'run', id: RUN_ID });
    forgetRestoreRun();
    expect(readRememberedRestoreRun()).toBeNull();
  });
});
