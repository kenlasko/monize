import type { MnyImportOptions } from "./mny-import-options";
import type { MnyParsedFile } from "../mny-parser.service";

/**
 * The contract a binary-file import source shares with the Money pipeline:
 * which formats exist, what a KMyMoney file reports about its container, and
 * the token the shared import service injects the KMyMoney parser through.
 * Types and one token; no logic.
 */
export type ImportSourceFormat = "mny" | "kmy";

/**
 * Every format that runs as an `import_jobs` row. A full-file QIF shares the
 * job table and its staging, so it shares the one active-import slot, and
 * nothing of the Money pipeline behind them.
 */
export type ImportJobFormat = ImportSourceFormat | "qif";

export interface KmyFileSummary {
  readonly container: "gzip" | "xml";
  /** Decoded FIXVERSION (R2.3); 12 is current. */
  readonly fixVersion: number;
  /** FILEINFO/APPVERSION id, e.g. "5.2.70-94cd76bbb"; null when absent. */
  readonly appVersion: string | null;
  /** FILEINFO/LAST_MODIFIED_DATE as written; null when absent. */
  readonly lastModified: string | null;
  /**
   * YYYY-MM-DD the file's own figures (balances, holdings, overdue schedules)
   * are computed at: the day the parse ran. The preview's and the job's can
   * differ when the import is started on a later day than the upload.
   */
  readonly asOf: string;
}

/**
 * What a KMyMoney sync needs from the parsed file (sync spec 4.1, 4.4): the
 * file's identity and, for every transaction in it, its source hash, keyed by
 * the sync key the mapped rows carry as `sourceId`.
 */
export interface KmySyncSource {
  /** The normalised `kmm-id`; null when the file has none. */
  readonly fileId: string | null;
  /** The canonical form the hashes were computed in. */
  readonly hashVersion: number;
  /** Sync key -> source hash, every transaction of the file. */
  readonly sourceHashes: ReadonlyMap<string, string>;
  /**
   * Account ordinal (the handle `options.accounts` names) -> its KMyMoney id,
   * every account of the file: a mapped account is always included (6.4).
   */
  readonly accountIdByHandle: ReadonlyMap<number, string>;
  /**
   * Sync keys of the opening-balance transactions folded into an account's
   * opening balance (no row): recorded with no rows, so a later upload in
   * which the fold no longer applies does not write them a second time.
   */
  readonly foldedKeys: ReadonlySet<string>;
}

export interface ImportSourceParseInput {
  readonly userId: string;
  /** Staged or uploaded bytes, as they arrived. Not mutated. */
  readonly buffer: Buffer;
  /** Original filename; the anonymized-file test reads its suffix. */
  readonly filename: string;
  readonly options?: Partial<MnyImportOptions>;
  /** When absent the parser reads the user's preference itself. */
  readonly userDefaultCurrency?: string;
  /** YYYY-MM-DD; default the user's today (todayYMD). */
  readonly asOf?: string;
}

export interface ImportSourceParser {
  readonly sourceFormat: Exclude<ImportSourceFormat, "mny">;
  /** @throws MnyImportError subclasses (KmyImportError) for every unreadable file. */
  parse(input: ImportSourceParseInput): Promise<MnyParsedFile>;
}

export const KMY_SOURCE_PARSER = Symbol("KMY_SOURCE_PARSER");
