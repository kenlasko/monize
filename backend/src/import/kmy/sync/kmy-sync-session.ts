import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../../../i18n/translate";
import {
  lockAccountsForBalanceWrite,
  lockHoldingScope,
} from "../../../common/db/locks";
import { applyAccountBalanceDelta } from "../../../accounts/accounts.service";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../../../common/round.util";
import { todayYMD } from "../../../common/date-utils";
import { LEDGER_MOVEMENT_PREDICATE } from "../../../common/ledger-balance.sql";
import {
  Account,
  AccountType,
} from "../../../accounts/entities/account.entity";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MappedInvestmentTransaction } from "../../mny/model/mny-import-model";
import type { MnyWarning } from "../../mny/model/mny-warnings";
import type {
  WrittenAccounts,
  WrittenCategories,
  WrittenPayees,
} from "../../mny/writers/write-reference";
import type { WrittenTags } from "../../mny/writers/write-tags";
import type { WrittenSecurities } from "../../mny/writers/write-investments";
import { KmySyncNeedsStartFreshError } from "../model/kmy-errors";
import { kmySyncStoredId } from "./kmy-sync-keys";
import type { KmySyncEntityKind } from "./entities/kmy-sync-entity.entity";
import {
  KmySyncClassification,
  KmySyncMonizeGroup,
  KmySyncOutcome,
  KmySyncStoredKey,
  classifyKmySync,
  kmySyncDifferingKeys,
} from "./kmy-sync-classify";
import {
  KmySyncDbRows,
  KmySyncRowIds,
  kmySyncFingerprintOf,
  kmySyncGroupOf,
  readKmySyncRows,
} from "./kmy-sync-fingerprint";
import { KmySyncResolution, resolveKmySyncMode } from "./kmy-sync-mode";
import {
  KmyMappedGroup,
  KmySyncUpdatePlan,
  kmyMappedGroups,
} from "./kmy-sync-shape";
import {
  KmySyncEntityMap,
  KmySyncEntityRecord,
  KmySyncKeyInsert,
  insertKmyKeylessMarker,
  insertKmySyncKeys,
  lockKmySyncGroups,
  markKmySyncKeysDeleted,
  readKmySyncEntities,
  readKmySyncKeyRows,
  readKmySyncKeys,
  recordKmySyncEntities,
  refreshKmySyncKeys,
  upsertKmySyncFile,
} from "./kmy-sync-store";

/**
 * A KMyMoney import's sync state, inside `writeAll`'s one transaction
 * (docs/specs/kmymoney-sync.md 4.2, 5.1, 6). `prepareKmySync` runs before the
 * first write: it takes the holdings lock, resolves the mode, refuses a gated
 * job, reads the entity maps and keys, locks and fingerprints the groups whose
 * source hash differs, classifies, and returns the file narrowed to what the
 * existing writers should write. `finishKmySync` runs after the last write and
 * before `markDataCommitted`: it records the mappings and keys, refreshes and
 * acknowledges, and returns the counts.
 */

export interface KmySyncSession {
  readonly resolution: KmySyncResolution;
  readonly fileId: string | null;
  readonly hashVersion: number;
  /** The parsed file narrowed to what the writers write (6.1, 6.4). */
  readonly view: MnyParsedFile;
  /** Mapped entities' ids (6.4), merged into each writer's result. */
  readonly mapped: KmySyncMappedIds;
  /** Payee handle -> name, a mapped payee's as Monize has it. */
  readonly payeeNameByHandle: ReadonlyMap<number, string>;
  /** Security handle -> symbol, a mapped security's as Monize has it. */
  readonly securitySymbolByHandle: ReadonlyMap<number, string>;
  readonly mappedGroups: ReadonlyMap<string, KmyMappedGroup>;
  readonly classification: KmySyncClassification;
  /** The groups KMyMoney changed and Monize did not, paired (6.2). */
  readonly plans: readonly KmySyncUpdatePlan[];
  /** Commit-time warnings (5.6). */
  readonly warnings: readonly MnyWarning[];
  /** The sync keys the sync file already holds. */
  readonly storedKeys: ReadonlySet<string>;
}

export interface KmySyncMappedIds {
  readonly accountIdByKey: ReadonlyMap<string, string>;
  readonly categoryIdByFullName: ReadonlyMap<string, string>;
  readonly payeeIdByName: ReadonlyMap<string, string>;
  readonly tagIdByHandle: ReadonlyMap<number, string>;
  readonly securityIdByHandle: ReadonlyMap<number, string>;
  readonly billIdByHandle: ReadonlyMap<number, string>;
}

const NO_ENTITIES: KmySyncEntityMap = new Map();

function mappedOf(
  entities: KmySyncEntityMap,
  kind: KmySyncEntityKind,
  sourceId: string | undefined,
): string | undefined {
  return sourceId === undefined
    ? undefined
    : entities.get(kind)?.get(kmySyncStoredId(sourceId));
}

function mappedIds(
  parsed: MnyParsedFile,
  entities: KmySyncEntityMap,
): KmySyncMappedIds {
  const accountIdByKey = new Map<string, string>();
  for (const account of parsed.accounts.accounts) {
    const id = mappedOf(entities, "account", account.sourceId);
    if (id) accountIdByKey.set(account.key, id);
  }
  const categoryIdByFullName = new Map<string, string>();
  for (const category of parsed.categories.categories) {
    const id = mappedOf(entities, "category", category.sourceId);
    if (id) categoryIdByFullName.set(category.fullName, id);
  }
  const payeeIdByName = new Map<string, string>();
  for (const payee of parsed.payees.payees) {
    const id = mappedOf(entities, "payee", payee.sourceId);
    if (id) payeeIdByName.set(payee.name, id);
  }
  const tagIdByHandle = new Map<number, string>();
  for (const tag of parsed.tags.tags) {
    const id = mappedOf(entities, "tag", tag.sourceId);
    if (id) tagIdByHandle.set(tag.handle, id);
  }
  const securityIdByHandle = new Map<number, string>();
  for (const security of parsed.securities.securities) {
    const id = mappedOf(entities, "security", security.sourceId);
    if (id) securityIdByHandle.set(security.handle, id);
  }
  const billIdByHandle = new Map<number, string>();
  for (const bill of parsed.bills.bills) {
    const id = mappedOf(entities, "schedule", bill.sourceId);
    if (id) billIdByHandle.set(bill.handle, id);
  }
  return {
    accountIdByKey,
    categoryIdByFullName,
    payeeIdByName,
    tagIdByHandle,
    securityIdByHandle,
    billIdByHandle,
  };
}

/**
 * Spec 5.6: a share transfer whose other half an earlier sync already wrote is
 * written as its unpaired action, never linked to that row.
 */
function unpairStraddling(
  rows: readonly MappedInvestmentTransaction[],
  accountNameByKey: ReadonlyMap<string, string>,
  symbolByHandle: ReadonlyMap<number, string>,
): { rows: MappedInvestmentTransaction[]; warnings: MnyWarning[] } {
  const ids = new Set(rows.map((row) => row.id));
  const warnings: MnyWarning[] = [];
  return {
    rows: rows.map((row) => {
      if (row.linkedInvestmentId === null || ids.has(row.linkedInvestmentId)) {
        return row;
      }
      const unpaired =
        row.action === InvestmentAction.TRANSFER_IN
          ? InvestmentAction.ADD_SHARES
          : row.action === InvestmentAction.TRANSFER_OUT
            ? InvestmentAction.REMOVE_SHARES
            : row.action;
      warnings.push({
        code: "kmySyncTransferPartnerSynced",
        subject: `${symbolByHandle.get(row.securityHandle) ?? row.securityHandle}`,
        detail: `${row.transactionDate}: ${accountNameByKey.get(row.accountKey) ?? row.accountKey}`,
      });
      return { ...row, action: unpaired, linkedInvestmentId: null };
    }),
    warnings,
  };
}

/** The Monize side of the groups whose source hash differs (5.1). */
async function lockAndReadDiffering(
  manager: EntityManager,
  userId: string,
  differing: readonly KmySyncStoredKey[],
  mappedAccountIds: readonly string[],
): Promise<Map<string, KmySyncMonizeGroup>> {
  const keyRows = await readKmySyncKeyRows(
    manager,
    differing.map((key) => key.id),
  );
  // Lock, then decide (CONC-011): the fingerprints are read under the locks.
  // The mapped accounts new rows may land in are locked in the same pass.
  await lockKmySyncGroups(
    manager,
    userId,
    [...keyRows.values()],
    mappedAccountIds,
  );
  const rows = await readKmySyncRows(manager, {
    transactionIds: [...keyRows.values()].flatMap((ids) => ids.transactionIds),
    investmentIds: [...keyRows.values()].flatMap((ids) => ids.investmentIds),
  });
  const monize = new Map<string, KmySyncMonizeGroup>();
  for (const key of differing) {
    const ids = keyRows.get(key.id) as KmySyncRowIds;
    const group = kmySyncGroupOf(rows, ids);
    monize.set(key.kmyTransactionId, {
      fingerprint: kmySyncFingerprintOf(group),
      group,
    });
  }
  return monize;
}

/**
 * The symbols the mapped securities are stored under, which are not the file's
 * where an earlier import kept one apart (`matchSecurity`) or the user renamed
 * it: a sync's rows and report name the security they are on.
 */
async function mappedSecuritySymbols(
  manager: EntityManager,
  userId: string,
  securityIdByHandle: ReadonlyMap<number, string>,
): Promise<ReadonlyMap<number, string>> {
  if (securityIdByHandle.size === 0) return new Map();
  const rows = (await manager.query(
    `SELECT id, symbol FROM securities WHERE id = ANY($1) AND user_id = $2`,
    [[...securityIdByHandle.values()], userId],
  )) as { id: string; symbol: string }[];
  const symbolById = new Map(rows.map((row) => [row.id, row.symbol]));
  return new Map(
    [...securityIdByHandle].flatMap(([handle, id]): [number, string][] => {
      const symbol = symbolById.get(id);
      return symbol === undefined ? [] : [[handle, symbol]];
    }),
  );
}

export interface PrepareKmySyncOptions {
  /** The commit: take the holdings lock and the locks of 6.2. */
  readonly lock: boolean;
}

export async function prepareKmySync(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  options: PrepareKmySyncOptions = { lock: true },
): Promise<KmySyncSession> {
  const source = parsed.kmySync;
  const fileId = source?.fileId ?? null;
  const hashVersion = source?.hashVersion ?? 1;

  // The holdings advisory lock first, whenever the job may write an
  // investment row (6.2 lock 1, as the CSV/QIF import takes it).
  if (options.lock && parsed.investments.transactions.length > 0) {
    const accounts = await manager.find(Account, {
      where: { userId, accountType: AccountType.INVESTMENT },
      select: ["id"],
    });
    await lockHoldingScope(
      manager,
      accounts.map((account) => account.id),
    );
  }

  const resolution = await resolveKmySyncMode(manager, userId, fileId, {
    wipeExistingData: parsed.options.wipeExistingData,
    importAlongside: parsed.options.importAlongside,
  });
  if (options.lock && resolution.gated) {
    // Before the first write: a refused job has written nothing (6.3).
    throw new KmySyncNeedsStartFreshError();
  }

  const entities =
    resolution.syncFileId === null
      ? NO_ENTITIES
      : await readKmySyncEntities(manager, resolution.syncFileId);
  const mapped = mappedIds(parsed, entities);
  const mappedGroups = kmyMappedGroups(
    parsed.transactions.transactions,
    parsed.investments.transactions,
  );

  const stored =
    resolution.syncFileId === null
      ? new Map<string, KmySyncStoredKey>()
      : await readKmySyncKeys(manager, resolution.syncFileId);
  const fileHashes = source?.sourceHashes ?? new Map<string, string>();
  const differing = kmySyncDifferingKeys(fileHashes, hashVersion, stored);
  const monize = options.lock
    ? await lockAndReadDiffering(
        manager,
        userId,
        differing,
        newRowAccountIds(parsed, stored, mapped),
      )
    : await readDiffering(manager, differing);

  const classification = classifyKmySync({
    fileHashes,
    hashVersion,
    mappedGroups,
    stored,
    monize,
    accountIdByKey: mapped.accountIdByKey,
  });
  const newKeys = new Set(
    classification.outcomes
      .filter((outcome) => outcome.kind === "new")
      .map((outcome) => outcome.key),
  );
  const writes = (sourceId: string | undefined) =>
    sourceId === undefined ? resolution.mode !== "sync" : newKeys.has(sourceId);

  const accountNameByKey = new Map(
    parsed.accounts.accounts.map((account) => [account.key, account.name]),
  );
  const securitySymbolByHandle = await mappedSecuritySymbols(
    manager,
    userId,
    mapped.securityIdByHandle,
  );
  const straddling = unpairStraddling(
    parsed.investments.transactions.filter((row) => writes(row.sourceId)),
    accountNameByKey,
    new Map(
      parsed.securities.securities.map((security) => [
        security.handle,
        securitySymbolByHandle.get(security.handle) ?? security.symbol,
      ]),
    ),
  );

  const view: MnyParsedFile = {
    ...parsed,
    accounts: {
      ...parsed.accounts,
      accounts: parsed.accounts.accounts.filter(
        (account) => !mapped.accountIdByKey.has(account.key),
      ),
    },
    categories: {
      ...parsed.categories,
      categories: parsed.categories.categories.filter(
        (category) => !mapped.categoryIdByFullName.has(category.fullName),
      ),
    },
    payees: {
      ...parsed.payees,
      payees: parsed.payees.payees.filter(
        (payee) => !mapped.payeeIdByName.has(payee.name),
      ),
    },
    tags: {
      ...parsed.tags,
      tags: parsed.tags.tags.filter(
        (tag) => !mapped.tagIdByHandle.has(tag.handle),
      ),
    },
    securities: {
      ...parsed.securities,
      securities: parsed.securities.securities.filter(
        (security) => !mapped.securityIdByHandle.has(security.handle),
      ),
    },
    transactions: {
      ...parsed.transactions,
      transactions: parsed.transactions.transactions.filter((row) =>
        writes(row.sourceId),
      ),
    },
    investments: {
      ...parsed.investments,
      transactions: straddling.rows,
    },
    bills: {
      ...parsed.bills,
      bills: parsed.bills.bills.filter(
        (bill) => !mapped.billIdByHandle.has(bill.handle),
      ),
    },
    loans: {
      ...parsed.loans,
      loans: parsed.loans.loans.filter(
        (loan) => !mapped.accountIdByKey.has(loan.accountKey),
      ),
    },
  };

  if (options.lock) {
    await assertMappedAccountsWritable(manager, userId, parsed, mapped, [
      ...view.transactions.transactions.map((row) => row.accountKey),
      ...view.investments.transactions.flatMap((row) => [
        row.accountKey,
        ...(row.cashAccountKey === null ? [] : [row.cashAccountKey]),
      ]),
    ]);
  }

  const payeeNameByHandle = await mappedPayeeNames(
    manager,
    userId,
    parsed,
    mapped,
  );

  return {
    resolution,
    fileId,
    hashVersion,
    view,
    mapped,
    payeeNameByHandle,
    securitySymbolByHandle,
    mappedGroups,
    classification,
    plans: classification.outcomes.flatMap((outcome) =>
      outcome.kind === "updated" ? [outcome.plan] : [],
    ),
    warnings: straddling.warnings,
    storedKeys: new Set(stored.keys()),
  };
}

/**
 * The currency refusal `writeAccounts` makes for an existing account, made
 * for a mapped one the sync writes new rows into, before the first write:
 * rows in the file account's currency must not land in an account of another
 * currency (a currency code is derived from the account). The parser already
 * maps a mapped account in its Monize currency, so this fires only if the
 * account changed between the parse and the job. A closed account is not
 * refused: it keeps its Monize settings (6.4), and KMyMoney still writes to it.
 */
async function assertMappedAccountsWritable(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  mapped: KmySyncMappedIds,
  accountKeys: readonly string[],
): Promise<void> {
  const keys = [...new Set(accountKeys)].filter((key) =>
    mapped.accountIdByKey.has(key),
  );
  if (keys.length === 0) return;
  const rows = (await manager.query(
    `SELECT id, name, currency_code
       FROM accounts WHERE id = ANY($1) AND user_id = $2`,
    [keys.map((key) => mapped.accountIdByKey.get(key)), userId],
  )) as {
    id: string;
    name: string;
    currency_code: string;
  }[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const key of keys) {
    const account = parsed.accounts.accounts.find((row) => row.key === key);
    const existing = byId.get(mapped.accountIdByKey.get(key) as string);
    if (!account || !existing) continue;
    if (existing.currency_code !== account.currencyCode) {
      throw new BadRequestException(
        tr(
          "errors.import.kmyExistingAccountCurrency",
          `The existing account "${existing.name}" uses ${existing.currency_code}, but the KMyMoney file account uses ${account.currencyCode}. Rename one of them, then import again.`,
          {
            name: existing.name,
            existing: existing.currency_code,
            file: account.currencyCode,
          },
        ),
      );
    }
  }
}

/**
 * The mapped accounts a sync may credit with new rows (6.5): those of every
 * row whose key is not stored yet, known before any lock because the stored
 * keys are. Locked with the differing groups' accounts in one ascending pass
 * (6.2 lock 2), so `creditNewRows` takes no account lock out of order and an
 * account the sync writes nothing new into is not held for the whole job.
 */
export function newRowAccountIds(
  parsed: MnyParsedFile,
  stored: ReadonlyMap<string, KmySyncStoredKey>,
  mapped: KmySyncMappedIds,
): string[] {
  const unstored = (sourceId: string | undefined) =>
    sourceId !== undefined && !stored.has(sourceId);
  const keys = [
    ...parsed.transactions.transactions
      .filter((row) => unstored(row.sourceId))
      .map((row) => row.accountKey),
    ...parsed.investments.transactions
      .filter((row) => unstored(row.sourceId))
      .flatMap((row) => [row.accountKey, row.cashAccountKey]),
  ];
  return [
    ...new Set(
      keys
        .map((key) =>
          key === null ? undefined : mapped.accountIdByKey.get(key),
        )
        .filter((id): id is string => id !== undefined),
    ),
  ];
}

/** The preview's read: the same Monize side, without the locks (5.1). */
async function readDiffering(
  manager: EntityManager,
  differing: readonly KmySyncStoredKey[],
): Promise<Map<string, KmySyncMonizeGroup>> {
  const keyRows = await readKmySyncKeyRows(
    manager,
    differing.map((key) => key.id),
  );
  const rows = await readKmySyncRows(manager, {
    transactionIds: [...keyRows.values()].flatMap((ids) => ids.transactionIds),
    investmentIds: [...keyRows.values()].flatMap((ids) => ids.investmentIds),
  });
  const monize = new Map<string, KmySyncMonizeGroup>();
  for (const key of differing) {
    const group = kmySyncGroupOf(rows, keyRows.get(key.id) as KmySyncRowIds);
    monize.set(key.kmyTransactionId, {
      fingerprint: kmySyncFingerprintOf(group),
      group,
    });
  }
  return monize;
}

/**
 * Payee handle -> the name written beside its id: a mapped payee's as Monize
 * has it now, so a rename in KMyMoney does not put a second name on its rows.
 */
async function mappedPayeeNames(
  manager: EntityManager,
  userId: string,
  parsed: MnyParsedFile,
  mapped: KmySyncMappedIds,
): Promise<Map<number, string>> {
  const names = new Map(parsed.payees.nameByHandle);
  const ids = [...new Set(mapped.payeeIdByName.values())];
  if (ids.length === 0) {
    return names;
  }
  const rows = (await manager.query(
    `SELECT id, name FROM payees WHERE id = ANY($1) AND user_id = $2`,
    [ids, userId],
  )) as { id: string; name: string }[];
  const nameById = new Map(rows.map((row) => [row.id, row.name]));
  for (const [handle, name] of parsed.payees.nameByHandle) {
    const id = mapped.payeeIdByName.get(name);
    const current = id === undefined ? undefined : nameById.get(id);
    if (current !== undefined) {
      names.set(handle, current);
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// Merges: the writers see only unmapped entities; their results gain the
// mapped ones, so every later writer resolves a handle either way (6.4).
// ---------------------------------------------------------------------------

export function mergeKmyAccounts(
  session: KmySyncSession | null,
  written: WrittenAccounts,
): WrittenAccounts {
  if (!session || session.mapped.accountIdByKey.size === 0) return written;
  const mapped = session.mapped.accountIdByKey;
  return {
    ...written,
    idByKey: new Map([...written.idByKey, ...mapped]),
    reused: written.reused + mapped.size,
    // A mapped account holds rows the file knows nothing about: its balance
    // is the ledger's (6.5), never the file's.
    reusedIds: new Set([...written.reusedIds, ...mapped.values()]),
  };
}

export function mergeKmyCategories(
  session: KmySyncSession | null,
  written: WrittenCategories,
): WrittenCategories {
  return session
    ? {
        ...written,
        idByFullName: new Map([
          ...session.mapped.categoryIdByFullName,
          ...written.idByFullName,
        ]),
      }
    : written;
}

export function mergeKmyPayees(
  session: KmySyncSession | null,
  written: WrittenPayees,
): WrittenPayees {
  return session
    ? {
        ...written,
        idByName: new Map([
          ...written.idByName,
          ...session.mapped.payeeIdByName,
        ]),
      }
    : written;
}

export function mergeKmyTags(
  session: KmySyncSession | null,
  written: WrittenTags,
): WrittenTags {
  return session
    ? {
        ...written,
        idByHandle: new Map([
          ...written.idByHandle,
          ...session.mapped.tagIdByHandle,
        ]),
      }
    : written;
}

export function mergeKmySecurities(
  session: KmySyncSession | null,
  written: WrittenSecurities,
): WrittenSecurities {
  return session
    ? {
        ...written,
        idByHandle: new Map([
          ...written.idByHandle,
          ...session.mapped.securityIdByHandle,
        ]),
        storedSymbols: new Map([
          ...(written.storedSymbols ?? []),
          ...session.securitySymbolByHandle,
        ]),
      }
    : written;
}

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------

export interface KmySyncWritten {
  readonly accountIdByKey: ReadonlyMap<string, string>;
  readonly categoryIdByFullName: ReadonlyMap<string, string>;
  readonly payeeIdByName: ReadonlyMap<string, string>;
  readonly tagIdByHandle: ReadonlyMap<number, string>;
  readonly securityIdByHandle: ReadonlyMap<number, string>;
  readonly billIdByHandle: ReadonlyMap<number, string>;
  readonly writtenTransactionIds: ReadonlySet<string>;
}

export interface KmySyncFinished {
  readonly classification: KmySyncClassification;
  /** Accounts whose balance the new rows moved in place. */
  readonly affectedAccountIds: ReadonlySet<string>;
}

/** The Monize rows each new group wrote, a trade's own cash row included. */
async function newGroupRows(
  manager: EntityManager,
  session: KmySyncSession,
  newKeys: readonly string[],
  writtenTransactionIds: ReadonlySet<string>,
): Promise<Map<string, KmySyncRowIds>> {
  const investmentIds = newKeys.flatMap(
    (key) =>
      session.mappedGroups.get(key)?.investments.map((row) => row.id) ?? [],
  );
  const written = new Map<string, string | null>();
  for (let index = 0; index < investmentIds.length; index += 5000) {
    const rows = (await manager.query(
      // includes VOID: a record read -- every row the import wrote.
      `SELECT id, transaction_id FROM investment_transactions WHERE id = ANY($1)`,
      [investmentIds.slice(index, index + 5000)],
    )) as { id: string; transaction_id: string | null }[];
    for (const row of rows) written.set(row.id, row.transaction_id);
  }

  const claimed = new Set<string>();
  const result = new Map<string, KmySyncRowIds>();
  for (const key of newKeys) {
    const group = session.mappedGroups.get(key);
    if (!group) continue;
    const transactionIds = group.transactions
      .map((row) => row.id)
      .filter((id) => writtenTransactionIds.has(id));
    transactionIds.forEach((id) => claimed.add(id));
    result.set(key, {
      transactionIds,
      investmentIds: group.investments
        .map((row) => row.id)
        .filter((id) => written.has(id)),
    });
  }
  // A cash row `writeInvestments` created for a trade belongs to its group.
  for (const [key, ids] of result) {
    const cash = ids.investmentIds
      .map((id) => written.get(id))
      .filter((id): id is string => typeof id === "string" && !claimed.has(id));
    cash.forEach((id) => claimed.add(id));
    result.set(key, {
      transactionIds: [...ids.transactionIds, ...cash],
      investmentIds: ids.investmentIds,
    });
  }
  return result;
}

function rowsOf(ids: KmySyncRowIds): number {
  return ids.transactionIds.length + ids.investmentIds.length;
}

export async function finishKmySync(
  manager: EntityManager,
  userId: string,
  session: KmySyncSession,
  written: KmySyncWritten,
): Promise<KmySyncFinished> {
  const { classification } = session;
  if (session.fileId === null) {
    // An import without keys: nothing can be synced later, and the profile
    // now holds KMyMoney data no key describes (4.3).
    await insertKmyKeylessMarker(manager, userId);
    return { classification, affectedAccountIds: new Set() };
  }

  const syncFileId = await upsertKmySyncFile(manager, userId, session.fileId);
  await recordKmySyncEntities(
    manager,
    userId,
    syncFileId,
    entityRecords(session, written),
  );

  const outcomes = classification.outcomes;
  const newKeys = outcomes
    .filter((outcome) => outcome.kind === "new")
    .map((outcome) => outcome.key);
  const groups = new Map(
    [
      ...(await newGroupRows(
        manager,
        session,
        newKeys,
        written.writtenTransactionIds,
      )),
    ].filter(([, ids]) => rowsOf(ids) > 0),
  );
  const settledKeys = outcomes.filter(
    (
      outcome,
    ): outcome is Extract<KmySyncOutcome, { stored: KmySyncStoredKey }> =>
      outcome.kind === "updated" || outcome.kind === "conflict",
  );
  const settledRows = await readKmySyncKeyRows(
    manager,
    settledKeys.map((outcome) => outcome.stored.id),
  );

  // The fingerprint is taken after the rules pass and the payee extras (4.5).
  const rows: KmySyncDbRows = await readKmySyncRows(manager, {
    transactionIds: [
      ...[...groups.values()].flatMap((ids) => ids.transactionIds),
      ...[...settledRows.values()].flatMap((ids) => ids.transactionIds),
    ],
    investmentIds: [
      ...[...groups.values()].flatMap((ids) => ids.investmentIds),
      ...[...settledRows.values()].flatMap((ids) => ids.investmentIds),
    ],
  });
  const hashes =
    session.view.kmySync?.sourceHashes ?? new Map<string, string>();

  const inserts: KmySyncKeyInsert[] = [];
  for (const [key, ids] of groups) {
    const hash = hashes.get(key);
    if (hash === undefined) continue;
    inserts.push({
      kmyTransactionId: key,
      hashVersion: session.hashVersion,
      sourceHash: hash,
      fingerprint: kmySyncFingerprintOf(kmySyncGroupOf(rows, ids)),
      rows: ids,
    });
  }
  // A folded opening balance is keyed with no rows (row 12 still writes
  // nothing): if a later upload no longer folds it, its key says it is
  // already in the account's opening balance.
  const empty: KmySyncRowIds = { transactionIds: [], investmentIds: [] };
  for (const key of session.view.kmySync?.foldedKeys ?? []) {
    const hash = hashes.get(key);
    if (hash === undefined || groups.has(key) || session.storedKeys.has(key)) {
      continue;
    }
    inserts.push({
      kmyTransactionId: key,
      hashVersion: session.hashVersion,
      sourceHash: hash,
      fingerprint: kmySyncFingerprintOf(kmySyncGroupOf(rows, empty)),
      rows: empty,
    });
  }
  await insertKmySyncKeys(manager, userId, syncFileId, inserts);

  // Updated keys are refreshed and conflicts acknowledged (5.4): the file's
  // hash, the rows as they are now.
  await refreshKmySyncKeys(
    manager,
    settledKeys.map((outcome) => {
      const ids = settledRows.get(outcome.stored.id) as KmySyncRowIds;
      return {
        keyId: outcome.stored.id,
        hashVersion: session.hashVersion,
        sourceHash: hashes.get(outcome.key) as string,
        fingerprint: kmySyncFingerprintOf(kmySyncGroupOf(rows, ids)),
        rowCount: rowsOf(ids),
      };
    }),
  );
  await markKmySyncKeysDeleted(
    manager,
    outcomes.flatMap((outcome) =>
      outcome.kind === "deletedInKmy" ? [outcome.stored.id] : [],
    ),
    true,
  );
  await markKmySyncKeysDeleted(
    manager,
    outcomes.flatMap((outcome) =>
      outcome.kind === "unchanged" && outcome.clearDeleted
        ? [outcome.stored.id]
        : [],
    ),
    false,
  );

  const affectedAccountIds =
    session.resolution.mode === "sync"
      ? await creditNewRows(
          manager,
          userId,
          [...groups.values()].flatMap((ids) => ids.transactionIds),
          [...session.mapped.accountIdByKey.values()],
          session.view.moneyPlaces,
        )
      : new Set<string>();

  return { classification, affectedAccountIds };
}

/**
 * Spec 6.5: a new row in an account a sync mapped moves its balance in place
 * by its contribution, the same rule as an update's (6.2), through one atomic
 * `UPDATE ... + delta` per account; the sum is the database's NUMERIC sum of
 * stored amounts, so no float is involved. A new account's balance is the
 * file's (`writeAccountBalances`).
 */
async function creditNewRows(
  manager: EntityManager,
  userId: string,
  transactionIds: readonly string[],
  mappedAccountIds: readonly string[],
  moneyPlaces: ReadonlyMap<string, number> | undefined,
): Promise<Set<string>> {
  if (transactionIds.length === 0 || mappedAccountIds.length === 0) {
    return new Set();
  }
  const rows = (await manager.query(
    `SELECT t.account_id, t.currency_code,
            SUM(CASE WHEN ${LEDGER_MOVEMENT_PREDICATE} AND t.transaction_date <= $3::date
                     THEN t.amount ELSE 0 END)::text AS delta
       FROM transactions t
      WHERE t.id = ANY($1) AND t.account_id = ANY($2)
      GROUP BY t.account_id, t.currency_code`,
    [transactionIds, mappedAccountIds, todayYMD()],
  )) as { account_id: string; currency_code: string; delta: string }[];
  // Ascending, through the shared lock, like every other balance writer
  // (docs/concurrency-and-idempotency.md section 5): a concurrent transfer
  // between two of these accounts cannot deadlock against the import.
  await lockAccountsForBalanceWrite(
    manager,
    rows.map((row) => row.account_id),
    userId,
  );
  const moved = new Set<string>();
  const ordered = [...rows].sort((a, b) =>
    a.account_id < b.account_id ? -1 : a.account_id > b.account_id ? 1 : 0,
  );
  for (const row of ordered) {
    const places = moneyPlaces?.get(row.currency_code) ?? FIAT_MONEY_DECIMALS;
    const delta = roundMoney(Number(row.delta), places);
    if (delta === 0) continue;
    // The import's own transaction holds the account it writes into.
    await applyAccountBalanceDelta(manager, row.account_id, delta, {
      openOnly: false,
      decimals: places,
    });
    moved.add(row.account_id);
  }
  return moved;
}

/** Every unmapped entity the import found or created, to record (6.4). */
function entityRecords(
  session: KmySyncSession,
  written: KmySyncWritten,
): KmySyncEntityRecord[] {
  const { view } = session;
  const records: KmySyncEntityRecord[] = [];
  const push = (
    kind: KmySyncEntityKind,
    kmyId: string | undefined,
    targetId: string | undefined,
  ) => {
    if (kmyId !== undefined && targetId !== undefined) {
      records.push({ kind, kmyId, targetId });
    }
  };
  for (const account of view.accounts.accounts) {
    push("account", account.sourceId, written.accountIdByKey.get(account.key));
  }
  for (const category of view.categories.categories) {
    push(
      "category",
      category.sourceId,
      written.categoryIdByFullName.get(category.fullName),
    );
  }
  for (const payee of view.payees.payees) {
    push("payee", payee.sourceId, written.payeeIdByName.get(payee.name));
  }
  for (const tag of view.tags.tags) {
    push("tag", tag.sourceId, written.tagIdByHandle.get(tag.handle));
  }
  for (const security of view.securities.securities) {
    push(
      "security",
      security.sourceId,
      written.securityIdByHandle.get(security.handle),
    );
  }
  for (const bill of view.bills.bills) {
    push("schedule", bill.sourceId, written.billIdByHandle.get(bill.handle));
  }
  return records;
}
