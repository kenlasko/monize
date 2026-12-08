import { BenchmarkFetchError } from "../../bond-adapter";

/** Readers of a JSON answer's objects and string fields, each refusal worded by `refuse`. */
export interface JsonFieldReaders {
  /** The value as an object; anything else (null, an array, a scalar) is refused. */
  readonly objectOf: (value: unknown, what: string) => Record<string, unknown>;
  /** A string field of a row, trimmed; a missing or non-string field is refused. */
  readonly text: (row: Record<string, unknown>, field: string) => string;
}

/** The readers the US benchmark fetchers share; `refuse` names the source in each message. */
export function jsonFieldReaders(
  refuse: (reason: string) => BenchmarkFetchError,
): JsonFieldReaders {
  return {
    objectOf(value, what) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw refuse(`${what} is not an object`);
      }
      return value as Record<string, unknown>;
    },
    text(row, field) {
      const value = row[field];
      if (typeof value !== "string") throw refuse(`${field} is not a string`);
      return value.trim();
    },
  };
}
