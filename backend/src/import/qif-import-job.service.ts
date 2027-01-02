import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { tr } from "../i18n/translate";
import { ImportQifMultiAccountDto, QifImportJobDto } from "./dto/import.dto";
import type { ImportResultDto } from "./dto/import.dto";
import { ImportService } from "./import.service";
import type { ImportJob } from "./mny/entities/import-job.entity";
import type { QifFullParseResult } from "./qif-parser";
import {
  importAlreadyRunningException,
  JOB_FAILED_ERROR_KEY,
  JobRunContext,
  MnyImportJobService,
} from "./mny/mny-import-job.service";
import { MnyStagingService } from "./mny/mny-staging.service";
import type { MnyImportProgress } from "./mny/model/mny-import-job";
import { throttleProgress } from "./mny/writers/progress-throttle";
import {
  QIF_IMPORT_REFUSED_KEY,
  QifImportJobOptions,
  QifImportRefusedError,
} from "./qif-import-job.model";

/** `import_staged_files.filename` is required; a QIF request carries no name. */
const STAGED_FILENAME = "full-file.qif";

/**
 * Runs a full-file QIF import as a background job (issue #3520).
 *
 * A file of tens of thousands of transactions takes longer than any proxy waits
 * for an answer, so a request that ran the import itself was reported as failed
 * while it went on and committed. The request now answers as soon as nothing
 * the person can fix is left to refuse, and the outcome is read from the job.
 *
 * The job row, its one-active-import slot, the heartbeat, the attempt fence and
 * the commit checkpoint are `MnyImportJobService`'s, which also documents them;
 * this class adds what is particular to QIF. The file is staged for its digest,
 * which the checkpoint records: the worker itself runs on the file already read,
 * and the staged copy goes as soon as the run ends.
 */
@Injectable()
export class QifImportJobService {
  private readonly logger = new Logger(QifImportJobService.name);

  constructor(
    private readonly importService: ImportService,
    private readonly jobs: MnyImportJobService,
    private readonly staging: MnyStagingService,
  ) {}

  /**
   * Refuses what can be refused, takes the user's import slot and starts the
   * worker. Every refusal is this request's own answer, and writes nothing.
   */
  async start(
    userId: string,
    dto: ImportQifMultiAccountDto,
  ): Promise<QifImportJobDto> {
    const parsed = this.importService.readQifMultiAccountFile(dto);

    // Advisory, as in `MnyImportService.start`: it spares a doomed upload to
    // the staging table. `jobs.create` is what decides.
    if (await this.jobs.hasActiveJob(userId)) {
      throw importAlreadyRunningException();
    }

    const staged = await this.staging.stage(userId, {
      filename: STAGED_FILENAME,
      data: Buffer.from(dto.content, "utf8"),
      sourceFormat: "qif",
    });
    const options: QifImportJobOptions = {
      currencyCode: dto.currencyCode,
      ...(dto.dateFormat ? { dateFormat: dto.dateFormat } : {}),
      repeatConfirmed: dto.importAgain === true,
    };

    let job: ImportJob;
    try {
      job = await this.jobs.create(userId, staged.id, options, "qif");
    } catch (error) {
      await this.discardStaged(userId, staged.id);
      // The staged copy is seconds old, so only another start of this user's,
      // staging its own file, can have replaced it.
      throw error instanceof NotFoundException
        ? importAlreadyRunningException()
        : error;
    }

    // Unawaited on purpose. The async chain keeps the request's own context --
    // identity, timezone, audit source, language -- after the response has gone,
    // so the worker dates, attributes and words what it writes exactly as the
    // request would have.
    void this.jobs
      .runClaimed(userId, job.id, (context) =>
        this.runImport(userId, staged.id, dto, parsed, options, context),
      )
      .catch(async (error) => {
        // `runClaimed` reports its body's failures. Reaching here means the
        // claim or the status write failed, which would leave the row pending
        // until it goes stale.
        const detail = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Import job ${job.id} could not be started: ${detail}`,
        );
        await this.jobs
          .fail(job.id, JOB_FAILED_ERROR_KEY, detail, true)
          .catch(() => undefined);
      });

    return toQifJobDto(job);
  }

  /** The job, for its owner only. A Money or KMyMoney job is not found here. */
  async findJob(userId: string, jobId: string): Promise<QifImportJobDto> {
    const job = await this.jobs.findOne(userId, jobId);
    if (!job || job.sourceFormat !== "qif") {
      throw new NotFoundException(
        tr("errors.import.mnyJobNotFound", "Import job not found"),
      );
    }
    return toQifJobDto(job);
  }

  private async runImport(
    userId: string,
    stagedFileId: string,
    dto: ImportQifMultiAccountDto,
    parsed: QifFullParseResult,
    options: QifImportJobOptions,
    context: JobRunContext,
  ): Promise<ImportResultDto> {
    const onProgress = this.progressReporter(context);
    try {
      await onProgress({ phase: "preparing", processed: 0, total: 0 });
      const result = await this.importService.importQifMultiAccountFile(
        userId,
        dto,
        {
          parsed,
          onProgress,
          beforeCommit: async (manager) => {
            if (options.repeatConfirmed) {
              await this.jobs.takeOverCommittedContent(
                manager,
                userId,
                context.jobId,
              );
            }
            await this.jobs.markDataCommitted(
              manager,
              context.jobId,
              context.attemptToken,
            );
          },
        },
      );
      return storableResult(result);
    } catch (error) {
      throw importFailure(error);
    } finally {
      await this.discardStaged(userId, stagedFileId);
    }
  }

  /**
   * Row counts at most once a second, and every change of phase. A report that
   * cannot be written only leaves the bar where it was: the import goes on.
   */
  private progressReporter(
    context: JobRunContext,
  ): (progress: MnyImportProgress) => Promise<void> {
    const report = async (progress: MnyImportProgress): Promise<void> => {
      try {
        await context.reportProgress(progress);
      } catch (error) {
        this.logger.warn(
          `Import job ${context.jobId} could not report its progress: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    };
    const reportRows = throttleProgress(report);
    return (progress) =>
      progress.phase === "transactions"
        ? reportRows(progress)
        : report(progress);
  }

  /** Best effort: the hourly sweep removes what is left behind. */
  private async discardStaged(userId: string, id: string): Promise<void> {
    await this.staging.removeConsumed(userId, id).catch((error) => {
      this.logger.warn(
        `Staged QIF file ${id} was not removed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }
}

/**
 * What ended the import, without the sentence `ImportService` wraps it in. That
 * sentence is for the response of a request that ran the import itself; the job
 * tells a refusal the person can act on from a failure they cannot, and the
 * fence and checkpoint errors by their class.
 */
function importFailure(error: unknown): unknown {
  const cause =
    error instanceof BadRequestException && error.cause !== undefined
      ? error.cause
      : error;
  if (cause instanceof HttpException && cause.getStatus() < 500)
    return new QifImportRefusedError(cause.message, cause);
  // A value PostgreSQL cannot hold, such as a tag longer than its column: the
  // same file fails the same way every time, so the wrapped sentence, which
  // ends in the database's own words for it, is worth showing.
  if (error instanceof Error && isDataException(cause))
    return new QifImportRefusedError(`${error.message}.`, cause);
  return cause;
}

/** SQLSTATE class 22: the value is at fault, not the server or the query. */
function isDataException(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    String((error.driverError as { code?: unknown }).code).startsWith("22")
  );
}

/**
 * The result with its strings made storable as `jsonb`, which refuses a NUL and
 * half of a surrogate pair. A file's own text reaches the result through its
 * skipped rows, and it must not turn a committed import into a failed job.
 */
function storableResult(result: ImportResultDto): ImportResultDto {
  const text = (value: string) =>
    Buffer.from(value.replaceAll("\0", ""), "utf8").toString("utf8");
  return JSON.parse(
    JSON.stringify(result, (_key, value: unknown) => {
      if (typeof value === "string") return text(value);
      // `createdMappings` is keyed by the file's own names.
      if (value !== null && typeof value === "object" && !Array.isArray(value))
        return Object.fromEntries(
          Object.entries(value).map(([key, entry]) => [text(key), entry]),
        );
      return value;
    }),
  ) as ImportResultDto;
}

function toQifJobDto(job: ImportJob): QifImportJobDto {
  return {
    id: job.id,
    status: job.status,
    progress: job.progress ?? null,
    result: (job.result as unknown as ImportResultDto | null) ?? null,
    errorKey: job.errorKey ?? null,
    // The detail of any other failure is for the log.
    errorMessage:
      job.errorKey === QIF_IMPORT_REFUSED_KEY ? job.errorDetail : null,
    dataCommitted: job.dataCommitted,
    startedAt: job.startedAt ?? null,
    completedAt: job.completedAt ?? null,
  };
}
