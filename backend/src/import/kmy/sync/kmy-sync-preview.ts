import { DataSource } from "typeorm";
import { withScopedDb } from "../../../common/db/scoped-db";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MnyAccountOption } from "../../mny/model/mny-import-options";
import { kmySyncStoredId } from "./kmy-sync-keys";
import { resolveKmySyncMode } from "./kmy-sync-mode";
import { prepareKmySync } from "./kmy-sync-session";
import { KmySyncResult, summarizeKmySync } from "./kmy-sync-summary";

/**
 * The review step's view of a KMyMoney upload (docs/specs/kmymoney-sync.md 7):
 * the same mode resolver and classifier the commit runs, over a read with no
 * lock. The commit decides again under its locks, so a group a person edits
 * between the two moves from "update" to "conflict", never the other way.
 */
export function previewKmySync(
  dataSource: DataSource,
  userId: string,
  parsed: MnyParsedFile,
): Promise<KmySyncResult> {
  return withScopedDb(dataSource, async (manager) =>
    summarizeKmySync(
      manager,
      userId,
      parsed,
      await prepareKmySync(manager, userId, parsed, { lock: false }),
    ),
  );
}

/**
 * The account options a sync parses with (docs/specs/kmymoney-sync.md 6.4): an
 * account this file's earlier imports mapped is always included, whatever the
 * wizard sent or `importClosedAccounts` says, and in the Monize account's
 * currency, so its new rows carry the currency of the account they land in
 * (a currency code is derived from the account). Null when nothing changes.
 */
export function kmyMappedAccountOptions(
  dataSource: DataSource,
  userId: string,
  parsed: MnyParsedFile,
): Promise<MnyAccountOption[] | null> {
  const source = parsed.kmySync;
  if (!source || source.fileId === null) {
    return Promise.resolve(null);
  }
  return withScopedDb(dataSource, async (manager) => {
    const resolution = await resolveKmySyncMode(
      manager,
      userId,
      source.fileId,
      {
        wipeExistingData: parsed.options.wipeExistingData,
        importAlongside: parsed.options.importAlongside,
      },
    );
    if (resolution.syncFileId === null) {
      return null;
    }
    const rows = (await manager.query(
      `SELECT e.kmy_id, a.currency_code
         FROM kmy_sync_entities e
         JOIN accounts a ON a.id = e.account_id
        WHERE e.sync_file_id = $1 AND e.kind = 'account'`,
      [resolution.syncFileId],
    )) as { kmy_id: string; currency_code: string }[];
    const currencyByKmyId = new Map(
      rows.map((row) => [row.kmy_id, row.currency_code]),
    );

    const current = parsed.options.accounts;
    // What the first parse already wrote: an account included in the right
    // currency needs nothing, so an ordinary sync maps the file once.
    const parsedCurrencyById = new Map(
      parsed.accounts.accounts.flatMap((account) =>
        account.sourceId === undefined
          ? []
          : [[account.sourceId, account.currencyCode] as const],
      ),
    );
    const forced = new Map<number, MnyAccountOption>();
    for (const [handle, id] of source.accountIdByHandle) {
      const currency =
        currencyByKmyId.get(kmySyncStoredId(id)) ??
        currencyByKmyId.get(kmySyncStoredId(`${id}#cash`));
      if (currency === undefined || parsedCurrencyById.get(id) === currency) {
        continue;
      }
      forced.set(handle, {
        handle,
        include: true,
        currencyOverride: currency,
      });
    }
    if (forced.size === 0) {
      return null;
    }
    return [
      ...current.filter((option) => !forced.has(option.handle)),
      ...forced.values(),
    ];
  });
}
