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

  it('remembers a full-file QIF import too', () => {
    rememberRunningImport({ ...ENTRY, format: 'qif' });

    expect(readRunningImport()).toEqual({ ...ENTRY, format: 'qif' });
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

  it('keeps counting from when the job was first remembered', () => {
    // Every visit saves the entry again; the window must not move with it.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    rememberRunningImport(ENTRY);
    vi.setSystemTime(new Date('2026-12-11T09:00:00Z'));
    rememberRunningImport(ENTRY);
    vi.setSystemTime(new Date('2026-12-11T10:00:01Z'));

    expect(readRunningImport()).toBeNull();
  });

  it('starts the window afresh for a different job', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    rememberRunningImport(ENTRY);
    vi.setSystemTime(new Date('2026-12-11T09:00:00Z'));
    const next = { ...ENTRY, jobId: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' };
    rememberRunningImport(next);
    vi.setSystemTime(new Date('2026-12-11T10:00:01Z'));

    expect(readRunningImport()).toEqual(next);
  });

  it.each([
    ['not JSON', '{'],
    ['an unknown format', JSON.stringify({ ...ENTRY, format: 'ofx', savedAt: Date.now() })],
    ['a job id that is not a UUID', JSON.stringify({ ...ENTRY, jobId: '../x', savedAt: Date.now() })],
    ['no timestamp', JSON.stringify(ENTRY)],
  ])('drops %s', (_reason, stored) => {
    sessionStorage.setItem(BINARY_IMPORT_RESUME_KEY, stored);

    expect(readRunningImport()).toBeNull();
    expect(sessionStorage.getItem(BINARY_IMPORT_RESUME_KEY)).toBeNull();
  });

  it('treats a browser that refuses storage as nothing saved, rather than throwing', () => {
    // All site data blocked: touching sessionStorage raises SecurityError,
    // and the import page must still render.
    const refuse = () => {
      throw new DOMException('Access is denied', 'SecurityError');
    };
    const spies = [
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse),
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse),
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse),
    ];
    try {
      expect(() => rememberRunningImport(ENTRY)).not.toThrow();
      expect(readRunningImport()).toBeNull();
      expect(() => forgetRunningImport()).not.toThrow();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
