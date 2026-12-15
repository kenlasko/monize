import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { backupApi, isEncryptedBackupFile, RESTORE_REQUEST_TIMEOUT_MS } from './backupApi';
import { getCached, setCache } from './apiCache';

vi.mock('./api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

// jsdom does not implement CompressionStream — provide a fake that just
// passes the input bytes through so we can verify the request body type.
class FakeCompressionStream {
  readable: ReadableStream;
  writable: WritableStream;
  constructor(_format: string) {
    const { readable, writable } = new TransformStream();
    this.readable = readable;
    this.writable = writable;
  }
}


/**
 * The restore upload takes two requests now: an authenticated ticket, then the
 * upload carrying it (DR-F3RB-003 -- the backend's memory admission runs in front
 * of its guards, so authorization has to arrive before the bytes). Keyed by URL
 * rather than by call order, so a test asserting on the upload cannot silently
 * start asserting on the ticket.
 */
const TICKET = {
  ticket: 'ticket-value',
  expiresInSeconds: 300,
  header: 'x-restore-upload-ticket',
};

function mockRestore(data: unknown = { message: 'ok', restored: {} }) {
  vi.mocked(apiClient.post).mockImplementation(((url: string) =>
    url === '/backup/restore/ticket'
      ? Promise.resolve({ data: TICKET })
      : Promise.resolve({ data })) as never);
}

/** The upload call, whichever position it landed in. */
function restoreCall() {
  const call = vi
    .mocked(apiClient.post)
    .mock.calls.find((entry) => entry[0] === '/backup/restore');
  if (!call) throw new Error('the restore upload was never sent');
  return call;
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any).CompressionStream = FakeCompressionStream;
  // Polyfill Blob.prototype.stream for jsdom — pass the bytes through
  // unchanged via a simple ReadableStream so the gzip pipeline can complete.
  if (!Blob.prototype.stream) {
    Blob.prototype.stream = function (this: Blob) {
      const blob = this;
      return new ReadableStream({
        async start(controller) {
          const buf = await blob.arrayBuffer();
          controller.enqueue(new Uint8Array(buf));
          controller.close();
        },
      });
    } as any;
  }
});

describe('backupApi', () => {
  it('exportBackup posts to /backup/export with blob response type', async () => {
    const mockBlob = new Blob(['data']);
    vi.mocked(apiClient.post).mockResolvedValue({ data: mockBlob, headers: {} });

    const result = await backupApi.exportBackup();
    expect(apiClient.post).toHaveBeenCalledWith('/backup/export', {}, {
      responseType: 'blob',
      timeout: 120000,
      headers: {},
    });
    expect(result.blob).toBe(mockBlob);
    // No marker header means the server considered the artifact complete; an old
    // server or a header-stripping proxy must not read as a false alarm.
    expect(result.complete).toBe(true);
  });

  it('exportBackup reports an incomplete artifact from the response headers', async () => {
    const mockBlob = new Blob(['data']);
    vi.mocked(apiClient.post).mockResolvedValue({
      data: mockBlob,
      headers: {
        'x-backup-complete': 'false',
        'x-backup-attachments-missing': '2',
        'x-backup-attachments-included': '3',
        'x-backup-attachments-expected': '5',
      },
    });

    const result = await backupApi.exportBackup();

    expect(result.complete).toBe(false);
    expect(result.missingAttachments).toBe(2);
    // The backend also reports how many attachments it did write; the frontend
    // reads it rather than leaving the header on the floor.
    expect(result.includedAttachments).toBe(3);
    expect(result.expectedAttachments).toBe(5);
  });

  it('exportBackup treats a malformed attachment-count header as zero, not NaN', async () => {
    // A proxy that duplicates a header hands axios a joined value like "2, 2",
    // and Number() of that is NaN. Without a finite check that NaN flows into
    // the incomplete-export toast as "NaN of NaN attachment(s)" -- the one
    // message that has to be trusted when someone reaches for a backup.
    vi.mocked(apiClient.post).mockResolvedValue({
      data: new Blob(['data']),
      headers: {
        'x-backup-complete': 'false',
        'x-backup-attachments-missing': '2, 2',
        'x-backup-attachments-included': 'not-a-number',
        'x-backup-attachments-expected': '',
      },
    });

    const result = await backupApi.exportBackup();

    expect(result.complete).toBe(false);
    expect(result.missingAttachments).toBe(0);
    expect(result.includedAttachments).toBe(0);
    expect(result.expectedAttachments).toBe(0);
  });

  it('exportBackup reads the inconsistent-attachment header, not just the missing one', async () => {
    // The HTTP contract itself: a component spec mocks the already-parsed result,
    // so it cannot catch this header being ignored. An artifact whose only
    // attachment failed its integrity check has missing=0 -- reading only that
    // header reported "0 of 1", a false number pointing at the wrong cause.
    vi.mocked(apiClient.post).mockResolvedValue({
      data: new Blob(['data']),
      headers: {
        'x-backup-complete': 'false',
        'x-backup-attachments-missing': '0',
        'x-backup-attachments-inconsistent': '1',
        'x-backup-attachments-expected': '1',
      },
    });

    const result = await backupApi.exportBackup();

    expect(result.complete).toBe(false);
    expect(result.missingAttachments).toBe(0);
    expect(result.inconsistentAttachments).toBe(1);
    expect(result.expectedAttachments).toBe(1);
  });

  it('exportBackup defaults every count to zero when the server sends no markers', async () => {
    // An older server or a header-stripping proxy must read as complete, not as
    // a false alarm on every download.
    vi.mocked(apiClient.post).mockResolvedValue({
      data: new Blob(['data']),
      headers: {},
    });

    const result = await backupApi.exportBackup();

    expect(result.complete).toBe(true);
    expect(result.missingAttachments).toBe(0);
    expect(result.inconsistentAttachments).toBe(0);
  });

  it('exportBackup forwards encryption password as a base64-encoded header', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: new Blob(), headers: {} });
    await backupApi.exportBackup('my-pw');
    expect(apiClient.post).toHaveBeenCalledWith('/backup/export', {}, {
      responseType: 'blob',
      timeout: 120000,
      headers: { 'X-Export-Password': btoa('my-pw') },
    });
  });

  it('exportBackup preserves a leading space in the password header', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: new Blob(), headers: {} });
    await backupApi.exportBackup(' leading-space');
    const config = vi.mocked(apiClient.post).mock.calls[0]?.[2] as
      | { headers?: Record<string, string> }
      | undefined;
    const encoded = config?.headers?.['X-Export-Password'];
    expect(atob(encoded as string)).toBe(' leading-space');
  });

  it('restoreBackup uploads gzipped uncompressed file', async () => {
    mockRestore({ id: 'run-1', status: 'running' });

    const file = new File(['{"data":"test"}'], 'backup.json', { type: 'application/json' });
    const result = await backupApi.restoreBackup({ file });

    expect(apiClient.post).toHaveBeenCalledWith(
      '/backup/restore',
      expect.anything(),
      expect.objectContaining({
        headers: expect.objectContaining({
          'Content-Type': 'application/gzip',
          // Without this the upload is refused 401 before a byte is buffered.
          'x-restore-upload-ticket': 'ticket-value',
        }),
        // No client timeout: the server answers once the restore is accepted,
        // after any wait for a processing slot. A five-minute limit here told
        // people a restore that was still running had been interrupted
        // (issue #3057).
        timeout: 0,
      }),
    );
    // The run to poll, not the counters (issue #3077).
    expect(result).toEqual({ id: 'run-1', status: 'running' });
  });

  it('reads one restore run by id', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'run-1', status: 'committed' } });

    await expect(backupApi.getRestoreRun('run-1')).resolves.toEqual({
      id: 'run-1',
      status: 'committed',
    });
    expect(apiClient.get).toHaveBeenCalledWith('/backup/restore/runs/run-1');
  });

  it('reads the latest restore run, null when there is none', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { run: null } });

    await expect(backupApi.getLatestRestoreRun()).resolves.toBeNull();
    expect(apiClient.get).toHaveBeenCalledWith('/backup/restore/runs/latest');
  });

  it('waits for the restore however long it takes', () => {
    expect(RESTORE_REQUEST_TIMEOUT_MS).toBe(0);
  });

  it('uses the dedicated upload route and never falls back if an older server rejects it', async () => {
    const file = new File(['data'], 'backup.json.gz');
    const unsupported = { response: { status: 404 } };
    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({ data: TICKET })
      .mockRejectedValueOnce(unsupported);

    await expect(backupApi.restoreBackup({ file, keepOriginalUuids: true })).rejects.toBe(unsupported);
    expect(vi.mocked(apiClient.post).mock.calls.map(([path]) => path)).toEqual([
      '/backup/restore/ticket',
      '/backup/restore/keep-original-uuids',
    ]);
  });

  it('empties the cache when the upload fails on the way back, since the restore may have committed', async () => {
    const file = new File(['data'], 'backup.json.gz');
    setCache('accounts:all:false', [{ id: 'a-1' }]);
    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({ data: TICKET })
      .mockRejectedValueOnce(new Error('timeout'));

    await expect(backupApi.restoreBackup({ file })).rejects.toThrow('timeout');
    expect(getCached('accounts:all:false')).toBeUndefined();
  });

  it('restoreBackup asks for a ticket before uploading', async () => {
    mockRestore();
    await backupApi.restoreBackup({
      file: new File(['data'], 'backup.json.gz'),
    });

    const urls = vi.mocked(apiClient.post).mock.calls.map((entry) => entry[0]);
    // Order matters: a ticket requested after the upload authorizes nothing.
    expect(urls).toEqual(['/backup/restore/ticket', '/backup/restore']);
  });

  it('restoreBackup uses the header name the server named', async () => {
    // The server sends the header name with the ticket so the two cannot drift.
    // A client hardcoding it would keep "working" through a rename until every
    // upload started coming back 401.
    vi.mocked(apiClient.post).mockImplementation(((url: string) =>
      url === '/backup/restore/ticket'
        ? Promise.resolve({ data: { ...TICKET, header: 'x-renamed-ticket' } })
        : Promise.resolve({ data: { message: 'ok', restored: {} } })) as never);

    await backupApi.restoreBackup({
      file: new File(['data'], 'backup.json.gz'),
    });

    const headers = (restoreCall()[2] as { headers: Record<string, string> })
      .headers;
    expect(headers['x-renamed-ticket']).toBe('ticket-value');
    expect(headers['x-restore-upload-ticket']).toBeUndefined();
  });

  it('restoreBackup does not upload when the ticket is refused', async () => {
    vi.mocked(apiClient.post).mockImplementation(((url: string) =>
      url === '/backup/restore/ticket'
        ? Promise.reject(new Error('401'))
        : Promise.resolve({ data: { message: 'ok', restored: {} } })) as never);

    await expect(
      backupApi.restoreBackup({ file: new File(['data'], 'backup.json.gz') }),
    ).rejects.toThrow('401');
    const urls = vi.mocked(apiClient.post).mock.calls.map((entry) => entry[0]);
    expect(urls).toEqual(['/backup/restore/ticket']);
  });

  it('restoreBackup uploads .gz file directly without re-compressing', async () => {
    mockRestore();

    const file = new File(['compressed'], 'backup.json.gz', { type: 'application/gzip' });
    await backupApi.restoreBackup({ file });

    expect(restoreCall()[1]).toBe(file);
  });

  it('restoreBackup adds a base64-encoded restore password header when provided', async () => {
    mockRestore();

    const file = new File(['data'], 'backup.json.gz');
    await backupApi.restoreBackup({ file, password: 'secret' });

    const config = restoreCall()[2];
    expect(config?.headers?.['X-Restore-Password']).toBe(btoa('secret'));
  });

  it('restoreBackup preserves a leading space in the restore password header', async () => {
    mockRestore();

    const file = new File(['data'], 'backup.json.gz');
    await backupApi.restoreBackup({ file, password: ' spacey' });

    const config = restoreCall()[2];
    const encoded = config?.headers?.['X-Restore-Password'];
    expect(atob(encoded as string)).toBe(' spacey');
  });

  it('restoreBackup adds OIDC token header when provided', async () => {
    mockRestore();

    const file = new File(['data'], 'backup.json.gz');
    await backupApi.restoreBackup({ file, oidcIdToken: 'oidc-token' });

    const config = restoreCall()[2];
    expect(config?.headers?.['X-Restore-OIDC-Token']).toBe('oidc-token');
  });

  it('getAutoBackupSettings fetches settings', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { enabled: true } });
    await backupApi.getAutoBackupSettings();
    expect(apiClient.get).toHaveBeenCalledWith('/backup/auto-backup-settings');
  });

  it('updateAutoBackupSettings patches settings', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { enabled: true } });
    await backupApi.updateAutoBackupSettings({ enabled: true } as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/backup/auto-backup-settings', {
      enabled: true,
    });
  });

  it('validateFolder posts the folder path', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { valid: true } });
    const result = await backupApi.validateFolder('/tmp/backup');
    expect(apiClient.post).toHaveBeenCalledWith('/backup/validate-folder', {
      folderPath: '/tmp/backup',
    });
    expect(result.valid).toBe(true);
  });

  it('browseFolders posts the folder path', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: { current: '/tmp', directories: ['a', 'b'] },
    });
    const result = await backupApi.browseFolders('/tmp');
    expect(apiClient.post).toHaveBeenCalledWith('/backup/browse-folders', {
      folderPath: '/tmp',
    });
    expect(result.directories).toHaveLength(2);
  });

  it('runAutoBackup posts to /backup/run-auto-backup', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: { message: 'ok', filename: 'backup.gz' },
    });
    const result = await backupApi.runAutoBackup();
    expect(apiClient.post).toHaveBeenCalledWith('/backup/run-auto-backup');
    expect(result.filename).toBe('backup.gz');
  });

  it('restoreBackup sends an .mzbe file untouched with the encrypted content-type', async () => {
    mockRestore();
    const file = new File([new Uint8Array([0x4d, 0x5a, 0x42, 0x45])], 'backup.mzbe');
    await backupApi.restoreBackup({ file, password: 'p', backupPassword: 'bk' });
    const call = restoreCall();
    expect(call[1]).toBe(file);
    expect((call[2] as any).headers['Content-Type']).toBe('application/octet-stream');
    expect((call[2] as any).headers['X-Backup-Password']).toBe(btoa('bk'));
  });

  it('restoreBackup forwards the OIDC token header', async () => {
    mockRestore();
    const file = new File(['{}'], 'backup.json.gz');
    await backupApi.restoreBackup({ file, oidcIdToken: 'tok' });
    const call = restoreCall();
    expect((call[2] as any).headers['X-Restore-OIDC-Token']).toBe('tok');
  });

  it('getEncryptionStatus calls GET /backup/encryption', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { enabled: true, manageable: false },
    });
    const result = await backupApi.getEncryptionStatus();
    expect(apiClient.get).toHaveBeenCalledWith('/backup/encryption');
    expect(result).toEqual({ enabled: true, manageable: false });
  });

  it('setBackupPassword posts the new password', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { enabled: true } });
    await backupApi.setBackupPassword('a-strong-password');
    expect(apiClient.post).toHaveBeenCalledWith(
      '/backup/encryption/backup-password',
      { backupPassword: 'a-strong-password' },
    );
  });

  it('enableWithLoginPassword posts the confirmed login password', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { enabled: true } });
    await backupApi.enableWithLoginPassword('hunter2hunter2');
    expect(apiClient.post).toHaveBeenCalledWith(
      '/backup/encryption/login-password',
      { loginPassword: 'hunter2hunter2' },
    );
  });

  it('disableEncryption issues DELETE /backup/encryption', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({ data: { enabled: false } });
    await backupApi.disableEncryption();
    expect(apiClient.delete).toHaveBeenCalledWith('/backup/encryption');
  });

  it('listStoredBackups returns the listing and the schedule state together', async () => {
    const report = {
      enabled: true,
      backups: [
        {
          filename: 'monize-backup-daily-2026-04-15.json.gz',
          modifiedAt: '2026-04-15T02:00:00.000Z',
          size: 2048,
          encrypted: false,
        },
      ],
    };
    vi.mocked(apiClient.get).mockResolvedValue({ data: report });

    await expect(backupApi.listStoredBackups()).resolves.toEqual(report);
    expect(apiClient.get).toHaveBeenCalledWith('/backup/stored-backups');
  });

  it('downloadStoredBackup returns a File named as the server named it', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: new Blob(['bytes']),
    });

    const file = await backupApi.downloadStoredBackup(
      'monize-backup-daily-2026-04-15.mzbe',
    );

    expect(apiClient.get).toHaveBeenCalledWith(
      '/backup/stored-backups/monize-backup-daily-2026-04-15.mzbe',
      { responseType: 'blob', timeout: 120000 },
    );
    // A `File`, not a `Blob`: `restoreBackup` reads the extension to decide
    // whether the body is already compressed or an encrypted envelope, so an
    // artifact from this list has to arrive carrying its name.
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('monize-backup-daily-2026-04-15.mzbe');
  });

  it('downloadStoredBackup surfaces the JSON reason behind a blob error', async () => {
    vi.mocked(apiClient.get).mockRejectedValue({
      response: { data: new Blob([JSON.stringify({ message: 'Not found' })]) },
    });

    // Axios delivers error bodies as Blobs for a blob request, which hides the
    // backend's message from the toast unless it is parsed back.
    await expect(
      backupApi.downloadStoredBackup('monize-backup-daily-2026-04-15.mzbe'),
    ).rejects.toMatchObject({
      response: { data: { message: 'Not found' } },
    });
  });
});

describe('isEncryptedBackupFile', () => {
  it('detects the MZBE magic header regardless of file name', async () => {
    const file = new File(
      [new Uint8Array([0x4d, 0x5a, 0x42, 0x45, 0x01, 0x01])],
      'renamed-backup.bin',
    );
    expect(await isEncryptedBackupFile(file)).toBe(true);
  });

  it('returns false for an unencrypted JSON backup', async () => {
    const file = new File(['{"version":1}'], 'backup.json');
    expect(await isEncryptedBackupFile(file)).toBe(false);
  });

  it('falls back to the .mzbe extension when the header is absent', async () => {
    const file = new File(['not-really-encrypted'], 'backup.mzbe');
    expect(await isEncryptedBackupFile(file)).toBe(true);
  });
});
