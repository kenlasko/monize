import { Test, TestingModule } from "@nestjs/testing";
import { ServiceUnavailableException } from "@nestjs/common";
import { BackupController } from "./backup.controller";
import {
  RESTORE_TICKET_HEADER,
  createRestoreTicketAuthorizer,
  verifyRestoreUploadTicket,
} from "./restore-upload-ticket";
import { BackupService } from "./backup.service";
import { BackupEncryptionService } from "./backup-encryption.service";
import { SupportBackupService } from "./support-backup/support-backup.service";
import { AutoBackupService } from "./auto-backup.service";
import { RestoreRunService } from "./restore-run.service";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

// The download hands the store's stream to a socket; what this suite asserts is
// the headers it sets and the stream it hands over, not the kernel copy.
jest.mock("stream/promises", () => ({
  pipeline: jest.fn().mockResolvedValue(undefined),
}));

describe("BackupController", () => {
  let controller: BackupController;
  let mockBackupService: Record<string, jest.Mock>;
  let mockBackupEncryption: Record<string, jest.Mock>;
  let mockSupportBackup: Record<string, jest.Mock>;
  let mockAutoBackup: Record<string, jest.Mock>;
  // The restore route and its status reads are in
  // `backup.controller.restore.spec.ts`; this suite only needs the provider.
  let mockRestoreRuns: Record<string, jest.Mock>;

  const userId = "test-user-id";
  const mockReq = {
    user: { id: userId },
    body: Buffer.from("gzip-data"),
    headers: {},
  };

  beforeEach(async () => {
    mockBackupService = {
      streamExport: jest.fn().mockResolvedValue(undefined),
      restoreData: jest.fn(),
    };

    mockBackupEncryption = {
      getStatus: jest.fn(),
      setBackupPasswordForOidcUser: jest.fn(),
      enableWithLoginPassword: jest.fn(),
      disableForOidcUser: jest.fn(),
    };

    mockSupportBackup = {
      generate: jest.fn(),
      preview: jest.fn(),
    };

    mockAutoBackup = {
      listStoredBackups: jest.fn(),
      openStoredBackup: jest.fn(),
    };

    mockRestoreRuns = {
      start: jest.fn(),
      track: jest.fn(),
      find: jest.fn(),
      latest: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BackupController],
      providers: [
        {
          provide: BackupService,
          useValue: mockBackupService,
        },
        {
          provide: BackupEncryptionService,
          useValue: mockBackupEncryption,
        },
        {
          provide: SupportBackupService,
          useValue: mockSupportBackup,
        },
        {
          provide: AutoBackupService,
          useValue: mockAutoBackup,
        },
        {
          provide: RestoreRunService,
          useValue: mockRestoreRuns,
        },
      ],
    }).compile();

    controller = module.get<BackupController>(BackupController);
  });

  describe("exportBackup", () => {
    it("should set response headers and delegate to streamExport", async () => {
      const mockRes = {
        setHeader: jest.fn(),
      };

      await controller.exportBackup(mockReq, mockRes as any);

      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Type",
        "application/gzip",
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Disposition",
        expect.stringContaining(".json.gz"),
      );
      expect(mockBackupService.streamExport).toHaveBeenCalledWith(
        userId,
        mockRes,
        undefined,
      );
    });

    it("uses .mzbe filename and octet-stream content-type when encrypted", async () => {
      const mockRes = { setHeader: jest.fn() };
      const encryptedReq = {
        ...mockReq,
        headers: { "x-export-password": Buffer.from("pw").toString("base64") },
      };
      await controller.exportBackup(encryptedReq, mockRes as any);
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Type",
        "application/octet-stream",
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Disposition",
        expect.stringContaining(".mzbe"),
      );
      expect(mockBackupService.streamExport).toHaveBeenCalledWith(
        userId,
        mockRes,
        "pw",
      );
    });

    /**
     * Node's base64 decoder silently discards characters outside the alphabet
     * instead of failing, so an unencoded (or wrongly encoded) header produced a
     * mangled password and no error. On export that is unrecoverable: the file is
     * encrypted under a password nobody knows, and the response says success.
     */
    it("refuses an export password header that is not base64", async () => {
      const mockRes = { setHeader: jest.fn() };
      const req = {
        ...mockReq,
        // A plausible mistake: the client sent the password as typed.
        headers: { "x-export-password": "my p@ssword!" },
      };

      await expect(
        controller.exportBackup(req, mockRes as any),
      ).rejects.toThrow(/base64/i);
      expect(mockBackupService.streamExport).not.toHaveBeenCalled();
    });

    it("accepts a correctly encoded password with padding and non-ASCII", async () => {
      const mockRes = { setHeader: jest.fn() };
      const password = "hasło  z odstępami ";
      const req = {
        ...mockReq,
        headers: {
          "x-export-password": Buffer.from(password, "utf8").toString("base64"),
        },
      };

      await controller.exportBackup(req, mockRes as any);

      // The whole reason for base64: surrounding whitespace and non-ASCII must
      // arrive exactly as typed.
      expect(mockBackupService.streamExport).toHaveBeenCalledWith(
        userId,
        mockRes,
        password,
      );
    });

    /**
     * CodeQL `js/polynomial-redos`.
     *
     * The padding was stripped with `/=+$/`, applied to the raw header. The
     * engine restarts the `=+` scan at every start position, so `"=".repeat(n)`
     * followed by one non-`=` character costs O(n^2) -- and the header is
     * attacker-supplied, unauthenticated at this point in the request, and
     * evaluated on the event loop, so a single request stalls every other one in
     * the process.
     *
     * A time budget rather than a shape assertion, because the defect was the
     * cost and not the syntax. 200k characters is ~4*10^10 backtracking steps
     * under the old expression -- minutes, well past any jest timeout -- against
     * a linear walk that finishes in single-digit milliseconds. The two-second
     * budget is three orders of magnitude clear of the fixed path, so this fails
     * on the regression without being a benchmark.
     */
    it.each(["x-export-password", "x-restore-password", "x-backup-password"])(
      "strips %s padding in linear time (ReDoS guard)",
      async (header) => {
        // Trailing non-`=` character: this is the shape that backtracks. A string
        // of pure `=` matches at the first position and never re-scans.
        const hostile = `${"=".repeat(200_000)}a`;
        const req = {
          ...mockReq,
          body: Buffer.from("gz"),
          headers: { [header]: hostile },
        };
        const mockRes = { setHeader: jest.fn() };

        const started = process.hrtime.bigint();
        // Every one of these headers is rejected -- `hostile` is not the base64
        // of its own decoding -- so the assertion is only about how fast.
        await expect(
          header === "x-export-password"
            ? controller.exportBackup(req, mockRes as any)
            : controller.restoreBackup(req),
        ).rejects.toThrow(/base64/i);
        const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

        expect(elapsedMs).toBeLessThan(2000);
      },
    );
  });

  describe("supportExport", () => {
    it("sends the generated buffer with a gzip filename", async () => {
      const mockRes = { setHeader: jest.fn(), send: jest.fn() };
      mockSupportBackup.generate.mockResolvedValue({
        buffer: Buffer.from("gz"),
        encrypted: false,
      });
      const dto = { multiplier: 2.5 };

      await controller.supportExport(mockReq, dto as any, mockRes as any);

      expect(mockSupportBackup.generate).toHaveBeenCalledWith(userId, dto);
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Type",
        "application/gzip",
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Disposition",
        expect.stringContaining(".json.gz"),
      );
      expect(mockRes.send).toHaveBeenCalledWith(Buffer.from("gz"));
    });

    it("uses .mzbe when the file is encrypted", async () => {
      const mockRes = { setHeader: jest.fn(), send: jest.fn() };
      mockSupportBackup.generate.mockResolvedValue({
        buffer: Buffer.from("enc"),
        encrypted: true,
      });

      await controller.supportExport(
        mockReq,
        { multiplier: 2.5, password: "pw" } as any,
        mockRes as any,
      );

      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Type",
        "application/octet-stream",
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Disposition",
        expect.stringContaining(".mzbe"),
      );
    });

    it("preview delegates to the service", async () => {
      mockSupportBackup.preview.mockResolvedValue({ samples: [] });
      const dto = { multiplier: 2.5 };

      const result = await controller.supportExportPreview(mockReq, dto as any);

      expect(mockSupportBackup.preview).toHaveBeenCalledWith(userId, dto);
      expect(result).toEqual({ samples: [] });
    });
  });

  describe("password header decoding on restore", () => {
    it("refuses a restore password header that is not base64", async () => {
      const req = {
        user: { id: userId },
        body: Buffer.from("gz"),
        headers: { "x-restore-password": "not base64!" },
      };

      await expect(controller.restoreBackup(req)).rejects.toThrow(/base64/i);
      // A mangled password here is a confusing 401 rather than data loss, but
      // the request must still be refused rather than guessed at.
      expect(mockBackupService.restoreData).not.toHaveBeenCalled();
    });
  });

  describe("mintRestoreUploadTicket", () => {
    const secret = "a-jwt-secret-of-at-least-32-characters!!";
    let previous: string | undefined;

    beforeEach(() => {
      previous = process.env.JWT_SECRET;
      process.env.JWT_SECRET = secret;
    });
    afterEach(() => {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
    });

    /**
     * DR-F3RB-003: this route exists so authorization can happen before the
     * upload's memory is reserved, which is before any Nest guard runs. So the
     * ticket it hands out has to be one the middleware actually accepts -- an
     * assertion on the shape of the response would pass on a ticket nothing can
     * verify.
     */
    it("mints a ticket the admission authorizer accepts", () => {
      const result = controller.mintRestoreUploadTicket({
        user: { id: userId },
      });
      expect(result.header).toBe(RESTORE_TICKET_HEADER);
      expect(result.expiresInSeconds).toBeGreaterThan(0);

      const authorize = createRestoreTicketAuthorizer(secret);
      expect(
        authorize({
          headers: { [RESTORE_TICKET_HEADER]: result.ticket },
        } as never),
      ).toEqual({ ok: true });
    });

    it("mints for the caller, not for whoever asks about them", () => {
      const mine = controller.mintRestoreUploadTicket({ user: { id: userId } });
      const theirs = controller.mintRestoreUploadTicket({
        user: { id: "another-user" },
      });
      expect(mine.ticket).not.toBe(theirs.ticket);
      expect(verifyRestoreUploadTicket(mine.ticket, secret)).toMatchObject({
        ok: true,
        payload: { userId },
      });
    });

    it("refuses rather than signing with nothing", () => {
      delete process.env.JWT_SECRET;
      // A ticket signed with an empty key is forgeable by anyone, so an
      // unverifiable deployment must refuse. Startup already blocks this state;
      // the route does not rely on that being true.
      expect(() =>
        controller.mintRestoreUploadTicket({ user: { id: userId } }),
      ).toThrow(ServiceUnavailableException);
    });
  });

  describe("encryption endpoints", () => {
    it("getEncryptionStatus delegates to the encryption service", async () => {
      mockBackupEncryption.getStatus.mockResolvedValue({
        enabled: true,
        manageable: false,
      });
      const result = await controller.getEncryptionStatus({
        user: { id: userId },
      });
      expect(mockBackupEncryption.getStatus).toHaveBeenCalledWith(userId);
      expect(result).toEqual({ enabled: true, manageable: false });
    });

    it("setBackupPassword delegates with the new password", async () => {
      await controller.setBackupPassword(
        { user: { id: userId } },
        { backupPassword: "long-good-password" },
      );
      expect(
        mockBackupEncryption.setBackupPasswordForOidcUser,
      ).toHaveBeenCalledWith(userId, "long-good-password");
    });

    it("enableWithLoginPassword delegates the confirmed login password", async () => {
      const result = await controller.enableWithLoginPassword(
        { user: { id: userId } },
        { loginPassword: "hunter2hunter2" },
      );
      // The caller's own id, never one from the body: this endpoint verifies a
      // password against an account's hash.
      expect(mockBackupEncryption.enableWithLoginPassword).toHaveBeenCalledWith(
        userId,
        "hunter2hunter2",
      );
      expect(result).toEqual({ enabled: true });
    });

    it("disableEncryption delegates", async () => {
      await controller.disableEncryption({ user: { id: userId } });
      expect(mockBackupEncryption.disableForOidcUser).toHaveBeenCalledWith(
        userId,
      );
    });
  });

  describe("stored backups", () => {
    it("lists the caller's own stored backups", async () => {
      const report = { enabled: true, backups: [] };
      mockAutoBackup.listStoredBackups.mockResolvedValue(report);

      await expect(
        controller.listStoredBackups({ user: { id: userId } }),
      ).resolves.toBe(report);
      // The caller's id from the JWT, never one from the request: this route is
      // open to every signed-in account.
      expect(mockAutoBackup.listStoredBackups).toHaveBeenCalledWith(userId);
    });

    it.each([
      ["monize-backup-daily-2026-04-15.json.gz", "application/gzip"],
      ["monize-backup-daily-2026-04-15.mzbe", "application/octet-stream"],
    ])("streams %s as %s", async (filename, contentType) => {
      // What the store hands back: a stream of the artifact's bytes and the
      // length it measured. There is no path -- an object store has none, and
      // the route has to serve both targets through one shape.
      const stream = Readable.from([Buffer.from("artifact")]);
      mockAutoBackup.openStoredBackup.mockResolvedValue({
        stream,
        sizeBytes: 1234,
        filename,
      });
      const mockRes = { setHeader: jest.fn() };

      await controller.downloadStoredBackup(
        { user: { id: userId } },
        filename,
        mockRes as never,
      );

      expect(mockAutoBackup.openStoredBackup).toHaveBeenCalledWith(
        userId,
        filename,
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Type",
        contentType,
      );
      expect(mockRes.setHeader).toHaveBeenCalledWith("Content-Length", "1234");
      expect(mockRes.setHeader).toHaveBeenCalledWith(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      // The store's own stream, piped straight through: no presigned-URL
      // redirect, which would move an authenticated, demo-restricted,
      // owner-scoped download onto a URL that carries its own authority and
      // outlives the request.
      expect(pipeline).toHaveBeenCalledWith(stream, mockRes);
    });
  });
});
