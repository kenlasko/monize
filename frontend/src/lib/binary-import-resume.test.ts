import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  BINARY_IMPORT_RESUME_KEY,
  forgetRunningImport,
  readRunningImport,
  rememberRunningImport,
} from './binary-import-resume';

const ENTRY = {
  format: 'mny' as const,
  jobId: '7f8e2a4c-1b3d-4e5f-9a6b-0c1d2e3f4a5b',
  fileName: 'Monize test1.mny',
  baseCurrency: 'EUR',
};

describe('binary-import-resume', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads back the job it remembered', () => {
    rememberRunningImport(ENTRY);

    expect(readRunningImport()).toEqual(ENTRY);
  });

  it('forgets it', () => {
    rememberRunningImport(ENTRY);
    forgetRunningImport();

    expect(readRunningImport()).toBeNull();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });

  it('drops an entry older than a staged file lives', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    rememberRunningImport(ENTRY);
    vi.setSystemTime(new Date('2026-12-11T10:00:01Z'));

    expect(readRunningImport()).toBeNull();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['an unknown format', JSON.stringify({ ...ENTRY, format: 'qif', savedAt: Date.now() })],
    ['a job id that is not a UUID', JSON.stringify({ ...ENTRY, jobId: '../x', savedAt: Date.now() })],
    ['no timestamp', JSON.stringify(ENTRY)],
  ])('drops %s', (_reason, stored) => {
    sessionStorage.setItem(BINARY_IMPORT_RESUME_KEY, stored);

    expect(readRunningImport()).toBeNull();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });
});
