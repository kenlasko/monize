/**
 * Storage backend for attachment bytes. The metadata row lives in
 * `transaction_attachments`; the bytes live wherever the active provider puts
 * them, addressed by an opaque `key` the provider itself understands.
 *
 * DatabaseStorageProvider keeps bytes in Postgres (the default),
 * LocalStorageProvider writes them to a filesystem directory, and
 * S3StorageProvider stores them in S3-compatible object storage. Which one new
 * bytes go to is `ATTACHMENT_STORAGE_PROVIDER`; which one an existing row's bytes
 * come from is that row's own `storage_provider`, resolved through
 * `AttachmentStorageRegistry`. The two differ for exactly as long as a switch
 * takes to relocate (`AttachmentStorageMigrator`), so nothing may assume they
 * agree.
 */
export interface AttachmentStorageProvider {
  /** Stable identifier persisted in `transaction_attachments.storage_provider`. */
  readonly name: string;

  /**
   * Whether this deployment can reach this backend at all.
   *
   * Asked of the provider rather than computed by the registry, because what
   * makes a backend reachable is its own business: `database` and `local` always
   * are (a connection this process already holds, a directory it can create),
   * `s3` needs a bucket name. It says nothing about whether the endpoint is up --
   * an unreachable bucket is a failed operation, not an unaddressable provider.
   *
   * Consulted before a row's recorded provider is used to serve or relocate its
   * bytes: "configured differently" and "configured not at all" are two different
   * reports with two different repairs.
   */
  readonly addressable: boolean;

  /** Persist bytes under `key`. Joins any ambient transaction (DB provider). */
  save(key: string, data: Buffer): Promise<void>;

  /** Load the bytes stored under `key`. */
  load(key: string): Promise<Buffer>;

  /** Remove the bytes stored under `key`. Idempotent. */
  delete(key: string): Promise<void>;

  /**
   * Where the bytes under `key` live, described for a person reading the
   * Settings > Documents list, or `null` when there is no such place to name
   * (the `database` provider, an unaddressable backend, a key that fails
   * `assertSafeStorageKey`).
   *
   * Descriptive only: nothing reads or writes through this answer, and it
   * never touches the backend (no `stat`, no `HeadObject`), so it says where a
   * key's bytes belong, not that they are there. It never throws: a key this
   * provider would refuse is `null`, because a list row is not the place to
   * report a malformed key.
   */
  locate(key: string): AttachmentObjectLocation | null;
}

/**
 * A storage key's place, as `AttachmentStorageProvider.locate` names it.
 *
 * `host` is a path on the machine running the container (the folder
 * `ATTACHMENT_HOST_DIR` mounts), `container` a path inside it, and `object` an
 * object-store URL such as `s3://bucket/prefix/key`.
 */
export interface AttachmentObjectLocation {
  readonly path: string;
  readonly pathKind: AttachmentPathKind;
}

export type AttachmentPathKind = "host" | "container" | "object";

/** DI token for the active AttachmentStorageProvider. */
export const ATTACHMENT_STORAGE_PROVIDER = Symbol(
  "ATTACHMENT_STORAGE_PROVIDER",
);
