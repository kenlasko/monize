import { MnyImportError } from "../../mny/mny-errors";

/**
 * Every way a KMyMoney file can be refused before a model exists. The
 * controller maps the code to `errors.import.<code>`; the messages here are
 * English for logs only and are never shown.
 */
export type KmyErrorCode =
  | "kmyNotAKmyMoneyFile"
  | "kmyEncryptedFile"
  | "kmySqliteDatabase"
  | "kmyAnonymizedFile"
  | "kmyLegacyBinaryFile"
  | "kmyCorruptFile"
  | "kmyXmlTooLarge"
  | "kmyTooManyRecords"
  | "kmyMappingFailed"
  | "kmySyncNeedsStartFresh";

export class KmyImportError extends MnyImportError<KmyErrorCode> {}

export class KmyNotAKmyMoneyFileError extends KmyImportError {
  constructor() {
    super("kmyNotAKmyMoneyFile", "File is not a KMyMoney file");
  }
}

export class KmyEncryptedFileError extends KmyImportError {
  constructor() {
    super("kmyEncryptedFile", "KMyMoney file is GPG encrypted");
  }
}

export class KmySqliteDatabaseError extends KmyImportError {
  constructor() {
    super("kmySqliteDatabase", "File is a KMyMoney SQLite database");
  }
}

export class KmyAnonymizedFileError extends KmyImportError {
  constructor() {
    super("kmyAnonymizedFile", "KMyMoney file is an anonymized copy");
  }
}

export class KmyLegacyBinaryFileError extends KmyImportError {
  constructor() {
    super(
      "kmyLegacyBinaryFile",
      "KMyMoney file uses the binary format of version 0.8 or earlier",
    );
  }
}

export class KmyCorruptFileError extends KmyImportError {
  constructor(detail: string, cause?: unknown) {
    super("kmyCorruptFile", `KMyMoney file is corrupt: ${detail}`, cause);
  }
}

export class KmyXmlTooLargeError extends KmyImportError {
  constructor(limitMb: number) {
    super(
      "kmyXmlTooLarge",
      `KMyMoney file is larger than ${limitMb} MB once uncompressed`,
    );
  }
}

/**
 * A document within the byte bound that holds more than the reader keeps
 * from one file (`kmy-limits.ts`): records, elements, splits in one
 * transaction, or one attribute's length. Refused while reading, before the
 * rest is modelled.
 */
export class KmyTooManyRecordsError extends KmyImportError {
  constructor(detail: string) {
    super(
      "kmyTooManyRecords",
      `KMyMoney file is too large to import: ${detail}`,
    );
  }
}

/**
 * The file was read but the mapper failed on it: a defect in Monize, not in
 * the file. Typed so the preview says so in the reader's language and the
 * job fails with a key of its own, not retryable (the same bytes fail the
 * same way), instead of an untranslated 500 or "try again".
 */
export class KmyMappingFailedError extends KmyImportError {
  constructor(cause: unknown) {
    super(
      "kmyMappingFailed",
      `KMyMoney file could not be mapped: ${cause instanceof Error ? cause.message : String(cause)}`,
      cause,
    );
  }
}

/**
 * A first import (or an import without keys) into a profile that holds
 * KMyMoney data no sync key describes, started with neither "start fresh" nor
 * "import alongside" (docs/specs/kmymoney-sync.md 6.3). Thrown inside the
 * import's transaction before anything is written, so the job fails with
 * `kmySyncNeedsStartFresh`, `dataCommitted` false, and is not retryable: the
 * same options would be refused again.
 */
export class KmySyncNeedsStartFreshError extends KmyImportError {
  constructor() {
    super(
      "kmySyncNeedsStartFresh",
      "This profile holds KMyMoney data imported before sync keys existed; start fresh or import alongside",
    );
  }
}
