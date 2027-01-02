import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { requestContextStorage } from "../common/request-context";
import { ImportService, type QifMultiAccountRun } from "./import.service";
import {
  JobBody,
  JobRunContext,
  MnyImportJobService,
  MnyJobFencedError,
} from "./mny/mny-import-job.service";
import { MnyStagingService } from "./mny/mny-staging.service";
import { MnyAlreadyImportedError } from "./mny/mny-errors";
import { QifImportJobService } from "./qif-import-job.service";
import { QifImportRefusedError } from "./qif-import-job.model";

/**
 * What is particular to QIF around the shared job service. The slot, the fence
 * and the committed-content key are properties of PostgreSQL and are asserted
 * in `test/integration/qif-import-job.integration.spec.ts`.
 */
describe("QifImportJobService", () => {
  const userId = "user-1";
  const dto = { content: "!Account\nNÉpargne\n^", currencyCode: "CAD" };
  const parsed = { accountBlocks: [] };
  const manager = { name: "manager" };

  const importService = {
    readQifMultiAccountFile: jest.fn(),
    importQifMultiAccountFile: jest.fn(),
  };
  const jobs = {
    hasActiveJob: jest.fn(),
    create: jest.fn(),
    runClaimed: jest.fn(),
    fail: jest.fn(),
    findOne: jest.fn(),
    markDataCommitted: jest.fn(),
    takeOverCommittedContent: jest.fn(),
  };
  const staging = { stage: jest.fn(), removeConsumed: jest.fn() };
  const context: JobRunContext = {
    jobId: "job-1",
    userId,
    attemptToken: "token-1",
    reportProgress: jest.fn(),
  };
  const service = new QifImportJobService(
    importService as unknown as ImportService,
    jobs as unknown as MnyImportJobService,
    staging as unknown as MnyStagingService,
  );

  const pendingJob = {
    id: "job-1",
    sourceFormat: "qif",
    status: "pending",
    dataCommitted: false,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    importService.readQifMultiAccountFile.mockReturnValue(parsed);
    importService.importQifMultiAccountFile.mockResolvedValue({ imported: 1 });
    jobs.hasActiveJob.mockResolvedValue(false);
    jobs.create.mockResolvedValue(pendingJob);
    jobs.runClaimed.mockResolvedValue(true);
    jobs.fail.mockResolvedValue(true);
    staging.stage.mockResolvedValue({ id: "staged-1" });
    staging.removeConsumed.mockResolvedValue(undefined);
    (context.reportProgress as jest.Mock).mockResolvedValue(undefined);
  });

  /** Starts an import and hands back the body the worker would run. */
  const startedBody = async (extra: object = {}): Promise<JobBody> => {
    await service.start(userId, { ...dto, ...extra });
    return jobs.runClaimed.mock.calls[0][2] as JobBody;
  };

  describe("start", () => {
    it("answers with the pending job without waiting for the import", async () => {
      jobs.runClaimed.mockReturnValue(new Promise(() => undefined));

      await expect(service.start(userId, dto)).resolves.toMatchObject({
        id: "job-1",
        status: "pending",
        result: null,
        errorMessage: null,
      });
      expect(staging.stage).toHaveBeenCalledWith(userId, {
        filename: expect.any(String),
        data: Buffer.from(dto.content, "utf8"),
        sourceFormat: "qif",
      });
      expect(jobs.create).toHaveBeenCalledWith(
        userId,
        "staged-1",
        { currencyCode: "CAD", repeatConfirmed: false },
        "qif",
      );
    });

    it("refuses an unreadable file before staging anything", async () => {
      const refusal = new BadRequestException("no accounts");
      importService.readQifMultiAccountFile.mockImplementation(() => {
        throw refusal;
      });

      await expect(service.start(userId, dto)).rejects.toBe(refusal);
      expect(staging.stage).not.toHaveBeenCalled();
      expect(jobs.create).not.toHaveBeenCalled();
    });

    it("refuses a second import with a 409 before staging the file", async () => {
      jobs.hasActiveJob.mockResolvedValue(true);

      await expect(service.start(userId, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(staging.stage).not.toHaveBeenCalled();
    });

    it("drops the staged copy when the job is refused, and starts nothing", async () => {
      const refusal = new ConflictException("already imported");
      jobs.create.mockRejectedValue(refusal);

      await expect(service.start(userId, dto)).rejects.toBe(refusal);
      expect(staging.removeConsumed).toHaveBeenCalledWith(userId, "staged-1");
      expect(jobs.runClaimed).not.toHaveBeenCalled();
    });

    it("says an import is running when another start replaced the staged copy", async () => {
      jobs.create.mockRejectedValue(new NotFoundException("Money file gone"));

      await expect(service.start(userId, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("runs the worker in the request's own context", async () => {
      const request = {
        userId,
        realUserId: userId,
        timezone: "America/Toronto",
        source: "api" as const,
      };
      let seen: unknown;
      jobs.runClaimed.mockImplementation(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        seen = requestContextStorage.getStore();
        return true;
      });

      await requestContextStorage.run(request, () =>
        service.start(userId, dto),
      );
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(seen).toEqual(request);
    });

    it("fails the job when its claim could not be written", async () => {
      jobs.runClaimed.mockRejectedValue(new Error("pool exhausted"));

      await service.start(userId, dto);
      await new Promise((resolve) => setImmediate(resolve));

      expect(jobs.fail).toHaveBeenCalledWith(
        "job-1",
        "mnyImportFailed",
        "pool exhausted",
        true,
      );
    });
  });

  describe("the worker", () => {
    /** Runs the import with the hooks it was given, as the service would. */
    const runHooks = (use: (run: QifMultiAccountRun) => Promise<void>) =>
      importService.importQifMultiAccountFile.mockImplementation(
        async (_user, _dto, run: QifMultiAccountRun) => {
          await use(run);
          return { imported: 1 };
        },
      );

    it("imports the file already read and records the commit under its attempt", async () => {
      runHooks((run) => run.beforeCommit!(manager as never));
      const body = await startedBody();

      await expect(body(context)).resolves.toEqual({ imported: 1 });
      expect(importService.importQifMultiAccountFile).toHaveBeenCalledWith(
        userId,
        dto,
        expect.objectContaining({ parsed }),
      );
      expect(jobs.markDataCommitted).toHaveBeenCalledWith(
        manager,
        "job-1",
        "token-1",
      );
      expect(jobs.takeOverCommittedContent).not.toHaveBeenCalled();
      expect(staging.removeConsumed).toHaveBeenCalledWith(userId, "staged-1");
    });

    it("takes the earlier import's key over when the repeat was confirmed", async () => {
      runHooks((run) => run.beforeCommit!(manager as never));
      const body = await startedBody({ importAgain: true });
      await body(context);

      expect(jobs.create.mock.calls[0][2]).toMatchObject({
        repeatConfirmed: true,
      });
      expect(jobs.takeOverCommittedContent).toHaveBeenCalledWith(
        manager,
        userId,
        "job-1",
      );
      expect(
        jobs.takeOverCommittedContent.mock.invocationCallOrder[0],
      ).toBeLessThan(jobs.markDataCommitted.mock.invocationCallOrder[0]);
    });

    it("reports every phase, and rows no more than once a second", async () => {
      runHooks(async (run) => {
        for (let processed = 1; processed <= 50; processed++) {
          await run.onProgress!({
            phase: "transactions",
            processed,
            total: 50,
          });
        }
        await run.onProgress!({ phase: "finalizing", processed: 0, total: 0 });
      });
      const body = await startedBody();
      await body(context);

      const reported = (context.reportProgress as jest.Mock).mock.calls.map(
        ([progress]) => `${progress.phase} ${progress.processed}`,
      );
      expect(reported[0]).toBe("preparing 0");
      expect(reported).toContain("transactions 50");
      expect(reported[reported.length - 1]).toBe("finalizing 0");
      expect(reported.length).toBeLessThan(10);
    });

    it("goes on importing when progress cannot be written", async () => {
      (context.reportProgress as jest.Mock).mockRejectedValue(
        new Error("no connection"),
      );
      const body = await startedBody();

      await expect(body(context)).resolves.toEqual({ imported: 1 });
    });

    /** The error `ImportService` throws: its own sentence over the cause. */
    const failingWith = (cause: unknown) =>
      importService.importQifMultiAccountFile.mockRejectedValue(
        new BadRequestException("Import failed after 7 transactions: x", {
          cause,
        }),
      );

    it("turns a refusal into one that carries its own sentence", async () => {
      failingWith(new BadRequestException("The account is closed"));
      const body = await startedBody();

      const error = await body(context).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(QifImportRefusedError);
      expect((error as Error).message).toBe("The account is closed");
      expect(staging.removeConsumed).toHaveBeenCalledWith(userId, "staged-1");
    });

    it.each([
      ["a fenced attempt", new MnyJobFencedError("job-1")],
      ["a second commit", new MnyAlreadyImportedError("job-1")],
      ["a database error", new Error("deadlock detected")],
    ])("passes %s through as it was thrown", async (_name, cause) => {
      failingWith(cause);
      const body = await startedBody();

      await expect(body(context)).rejects.toBe(cause);
    });

    it("says which value the database could not hold", async () => {
      failingWith(
        new QueryFailedError(
          "INSERT INTO tags",
          [],
          Object.assign(
            new Error("value too long for type character varying(100)"),
            { code: "22001" },
          ),
        ),
      );
      const body = await startedBody();

      await expect(body(context)).rejects.toEqual(
        new QifImportRefusedError("Import failed after 7 transactions: x."),
      );
    });

    it("keeps a result jsonb can store", async () => {
      importService.importQifMultiAccountFile.mockResolvedValue({
        imported: 1,
        errorMessages: ["a\0b", "cut \ud83d", "whole \ud83d\ude00"],
        createdMappings: { securities: { "Fund \ud83d\0": "sec-1" } },
      });
      const body = await startedBody();

      await expect(body(context)).resolves.toEqual({
        imported: 1,
        errorMessages: ["ab", "cut \ufffd", "whole \ud83d\ude00"],
        createdMappings: { securities: { "Fund \ufffd": "sec-1" } },
      });
    });
  });

  describe("findJob", () => {
    it("gives the reason of a refused import, and no other detail", async () => {
      const failed = {
        ...pendingJob,
        status: "failed",
        errorKey: "qifImportRefused",
        errorDetail: "The account is closed",
      };
      jobs.findOne.mockResolvedValue(failed);
      await expect(service.findJob(userId, "job-1")).resolves.toMatchObject({
        errorKey: "qifImportRefused",
        errorMessage: "The account is closed",
      });

      jobs.findOne.mockResolvedValue({
        ...failed,
        errorKey: "mnyImportFailed",
        errorDetail: "connect ECONNREFUSED 10.0.0.1",
      });
      await expect(service.findJob(userId, "job-1")).resolves.toMatchObject({
        errorKey: "mnyImportFailed",
        errorMessage: null,
      });
    });

    it.each([null, { ...pendingJob, sourceFormat: "mny" }])(
      "does not find a job that is not this user's QIF import",
      async (job) => {
        jobs.findOne.mockResolvedValue(job);
        await expect(service.findJob(userId, "job-1")).rejects.toBeInstanceOf(
          NotFoundException,
        );
      },
    );
  });
});
