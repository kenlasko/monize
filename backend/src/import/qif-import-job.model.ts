import { MnyImportError } from "./mny/mny-errors";

/**
 * What a full-file QIF import adds to the shared import job
 * (`import_jobs`, `source_format = 'qif'`): its stored options, its one
 * error code, and the run hooks `ImportService` is given.
 */

/** Stored on the job row for diagnosis. The file itself is staged, not here. */
export interface QifImportJobOptions {
  readonly currencyCode: string;
  readonly dateFormat?: string;
  /** The person was told the file was imported before and chose to go on. */
  readonly repeatConfirmed: boolean;
}

/** `errorCode` of the 409 for a file whose contents were already imported. */
export const QIF_ALREADY_IMPORTED_CODE = "qifAlreadyImported";

/** `error_key` of a job refused for a reason the person can act on. */
export const QIF_IMPORT_REFUSED_KEY = "qifImportRefused";

/**
 * A refusal raised while the file was being written (a closed account, a sale
 * the lots do not cover), so nothing was saved. `message` is the sentence
 * already translated for the person; the job keeps it as `error_detail`. Not
 * retryable: the same file with the same choices is refused again.
 */
export class QifImportRefusedError extends MnyImportError<
  typeof QIF_IMPORT_REFUSED_KEY
> {
  constructor(message: string, cause?: unknown) {
    super(QIF_IMPORT_REFUSED_KEY, message, cause);
  }
}
