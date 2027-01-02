import {
  simplefinMessageRedactor,
  simplefinRedactor,
} from "./simplefin-redact";
import { tr } from "../../../i18n/translate";
import { Injectable } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import { DataSource } from "typeorm";
import { hashToken } from "../../../auth/crypto.util";
import {
  withScopedDb,
  getActiveScopedManager,
} from "../../../common/db/scoped-db";
import { todayYMD } from "../../../common/date-utils";
import { FIAT_MONEY_DECIMALS, moneyUnits } from "../../../common/round.util";
import { syncWindow, type DateWindow } from "../../bank-sync-window";
import {
  SIMPLEFIN_DAILY_REQUEST_LIMIT,
  SimplefinRequestBudgetService,
} from "../../simplefin-request-budget.service";
import { BankSyncProviderError } from "../bank-sync-provider.errors";
import type {
  BankBalance,
  BankTransaction,
  SimplefinCredentials,
} from "../bank-sync-provider.interface";
import {
  SimplefinReadStoreService,
  type StoredReadLookup,
} from "../../simplefin-read-store.service";
import { SimplefinClient } from "./simplefin.client";
import {
  simplefinBudgetRefusal,
  simplefinReadTooLarge,
  simplefinReportedFailure,
  simplefinRequestFailure,
} from "./simplefin.errors";
import { simplefinAccessRequest } from "./simplefin.urls";
import { simplefinWindows, simplefinWindowsPadded } from "./simplefin.windows";
import {
  mapSimplefinAccountSet,
  simplefinAccountBlockingErrors,
} from "./simplefin.mapper";

interface AccountRead {
  currencyCode: string | null;
  transactions: BankTransaction[];
  balance: BankBalance | null;
  pending: number;
  download?: SimplefinDownload;
  storedDays?: DateWindow;
}
/** Which stored downloads may answer an operation (`withStoredReads`). */
export interface StoredReadUse extends Pick<
  StoredReadLookup,
  "confirmation" | "shown"
> {
  /**
   * Set for a bank account whose waiting rows can all be shown from what was
   * stored about them: the days a download has to hold itself, which is less than
   * the review covers. One kept for longer than a day then answers too.
   */
  review?: DateWindow;
}
interface StoredRead extends AccountRead {
  blocked: boolean;
  /** What SimpleFIN said about the account when it blocked it (redacted). */
  problems: string[];
  balanceAt: number | null;
}
/** When the data of a read was downloaded, and whether a stored download answered it. */
export interface SimplefinDownload {
  /** When SimpleFIN sent the data (ISO 8601). */
  fetchedAt: string;
  /** True when a stored download answered, nothing being asked of SimpleFIN. */
  reused: boolean;
}
interface CompleteRead {
  accounts: Map<string, StoredRead>;
  download: SimplefinDownload;
  /** The days a stored download covers; absent for a new one. */
  storedDays?: DateWindow;
}
interface ReadScope {
  userId: string;
  window: { dateFrom: string; dateTo: string } | null;
  reads: Map<string, Promise<CompleteRead>>;
}

/** The existing planner uses numbers; refuse values that lose a four-decimal unit. */
function fitsPlanner(amount: string): boolean {
  const unsigned = amount.replace(/^[+-]/, "");
  const [whole, fraction = ""] = unsigned.split(".");
  const canonical = BigInt(whole).toString() + "." + fraction.padEnd(4, "0");
  const value = Number(unsigned);
  return (
    Number.isSafeInteger(moneyUnits(value, FIAT_MONEY_DECIMALS)) &&
    value.toFixed(4) === canonical
  );
}

/** An account a read can answer for: present, not blocked, with a currency. */
function usableAccount(account: StoredRead | undefined): boolean {
  return !!account && !account.blocked && !!account.currencyCode;
}

function invalid(): never {
  throw new BankSyncProviderError(
    "invalid_response",
    tr(
      "errors.bankSync.simplefinReadFailed",
      "SimpleFIN could not provide complete account data. Review the connection in SimpleFIN Bridge.",
    ),
  );
}

/** No OAuth/session methods: SimpleFIN's setup-token flow is deliberately separate. */
@Injectable()
export class SimplefinProvider {
  readonly name = "simplefin" as const;
  private readonly scope = new AsyncLocalStorage<ReadScope>();
  /** Set while the operation may be answered from a stored download. */
  private readonly reuse = new AsyncLocalStorage<StoredReadUse>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly budget: SimplefinRequestBudgetService,
    private readonly client: SimplefinClient,
    private readonly store: SimplefinReadStoreService,
  ) {}

  /**
   * Let the reads `run` makes be answered from a stored download: one of the last
   * `SIMPLEFIN_READ_REUSE_HOURS` (issue #3134), or for a review of waiting rows
   * the one kept for it (issue #3491). A preview and the confirmation of its
   * plan; everything else (a manual sync, the daily sync, "Download again")
   * downloads, and stores what it downloaded.
   */
  withStoredReads<T>(
    run: () => Promise<T>,
    use: StoredReadUse = {},
  ): Promise<T> {
    return this.reuse.run(use, run);
  }

  /** A connection sync or daily user run shares one complete read across its eligible accounts. */
  async withReadContext<T>(
    userId: string,
    accountIds: readonly string[],
    run: () => Promise<T>,
  ): Promise<T> {
    if (getActiveScopedManager())
      throw new Error(
        "Plan SimpleFIN reads outside an active database transaction",
      );
    const current = this.scope.getStore();
    if (current) {
      if (current.userId !== userId)
        throw new Error("SimpleFIN read context owner changed");
      return run();
    }
    const rows = accountIds.length
      ? ((await withScopedDb(this.dataSource, (m) =>
          m.query(
            `SELECT TO_CHAR(a.sync_from_date, 'YYYY-MM-DD') AS sync_from_date, a.last_success_at
        FROM bank_sync_accounts a JOIN bank_sync_connections c ON c.id=a.connection_id
        WHERE a.user_id=$1 AND c.user_id=$1 AND a.id=ANY($2::uuid[])
          AND c.provider='simplefin' AND c.status='active' AND a.account_id IS NOT NULL
          AND a.last_success_at IS NOT NULL AND a.backfill_through IS NULL`,
            [userId, accountIds],
          ),
        )) as Array<{ sync_from_date: string | null; last_success_at: Date }>)
      : [];
    const today = todayYMD();
    let window: ReadScope["window"] = null;
    for (const row of rows) {
      const next = syncWindow(
        {
          syncFromDate: row.sync_from_date,
          lastSuccessAt: row.last_success_at,
        },
        today,
      );
      if (!window || next.dateFrom < window.dateFrom) window = next;
    }
    return this.scope.run(
      {
        userId,
        window:
          window && simplefinWindows(window.dateFrom, window.dateTo).length <= 2
            ? window
            : null,
        reads: new Map(),
      },
      run,
    );
  }

  async readAccount(
    userId: string,
    credentials: SimplefinCredentials,
    accountId: string,
    window: { dateFrom: string; dateTo: string },
  ): Promise<AccountRead> {
    if (getActiveScopedManager())
      throw new Error("Read SimpleFIN outside an active database transaction");
    const scope = this.scope.getStore();
    if (scope && scope.userId !== userId)
      throw new Error("SimpleFIN read context owner changed");
    const range =
      scope?.window &&
      scope.window.dateFrom <= window.dateFrom &&
      scope.window.dateTo >= window.dateTo
        ? scope.window
        : window;
    const key = JSON.stringify([
      credentials.credentialId,
      hashToken(credentials.accessUrl),
      range,
    ]);
    const use = this.reuse.getStore() ?? null;
    let read = scope?.reads.get(key);
    if (!read) {
      read = this.completeRead(userId, credentials, range, use);
      scope?.reads.set(key, read);
    }
    let { accounts, download, storedDays } = await read;
    let account = accounts.get(accountId);
    while (download.reused && !usableAccount(account)) {
      // A stored download that cannot answer for this account (added at
      // SimpleFIN after it, or blocked in it) would refuse every retry until
      // it expired. A review takes the one before it, which was kept for this;
      // anything else downloads, which replaces it.
      read = this.completeRead(
        userId,
        credentials,
        range,
        use?.review ? { ...use, before: download.fetchedAt } : null,
      );
      scope?.reads.set(key, read);
      ({ accounts, download, storedDays } = await read);
      account = accounts.get(accountId);
    }
    if (account?.blocked && account.problems.length > 0)
      throw simplefinReportedFailure(account.problems, (value) => value);
    if (!account || account.blocked || !account.currencyCode) invalid();
    return {
      currencyCode: account.currencyCode,
      transactions: account.transactions.filter(
        (row) =>
          (row.bookingDate === null && row.refusalReason !== undefined) ||
          (row.bookingDate !== null &&
            row.bookingDate >= window.dateFrom &&
            row.bookingDate <= window.dateTo),
      ),
      balance: account.balance,
      pending: account.pending,
      download,
      ...(storedDays ? { storedDays } : {}),
    };
  }

  /**
   * One complete read of `range`: a stored download when this operation may
   * reuse one (`use`) and one covers it, or the unread days of a review,
   * otherwise a new download, which is then stored for the operations that may
   * reuse it.
   */
  private async completeRead(
    userId: string,
    credentials: SimplefinCredentials,
    range: { dateFrom: string; dateTo: string },
    use: (StoredReadUse & Pick<StoredReadLookup, "before">) | null,
  ): Promise<CompleteRead> {
    const key = {
      userId,
      credentialId: credentials.credentialId,
      accessUrlHash: hashToken(credentials.accessUrl),
    };
    const storedRange = { ...range, padded: simplefinWindowsPadded() };
    if (use) {
      const { review, ...lookup } = use;
      const stored = await this.store.find(
        key,
        review ? { ...storedRange, ...review } : storedRange,
        { ...lookup, review: review !== undefined },
      );
      if (stored) {
        const set = this.accountSet(credentials);
        for (const payload of stored.payloads) set.add(payload);
        return {
          accounts: set.finish(stored.payloads.length),
          download: { fetchedAt: stored.fetchedAt, reused: true },
          storedDays: { dateFrom: stored.dateFrom, dateTo: stored.dateTo },
        };
      }
    }
    const windows = simplefinWindows(range.dateFrom, range.dateTo);
    // A failed later window rejects this promise before any account is handed
    // to the planner/writer. Reservations are durable and never refunded.
    if (windows.length > SIMPLEFIN_DAILY_REQUEST_LIMIT)
      throw simplefinReadTooLarge(windows.length);
    const reservation = await this.budget.reserve(
      userId,
      credentials.credentialId,
      windows.length,
    );
    if (!reservation.allowed)
      throw simplefinBudgetRefusal(reservation, windows.length);
    const safeMessage = simplefinMessageRedactor(credentials.accessUrl);
    const set = this.accountSet(credentials);
    const payloads: unknown[] = [];
    for (const window of windows) {
      let payload: unknown;
      try {
        payload = await this.client.accounts(credentials.accessUrl, window);
      } catch (error) {
        throw simplefinRequestFailure(error, safeMessage);
      }
      // Mapped as it arrives: a blocking error stops the read before the
      // next window is asked for.
      set.add(payload);
      payloads.push(payload);
    }
    const accounts = set.finish(windows.length);
    const fetchedAt =
      (await this.store.save(
        key,
        storedRange,
        range.dateTo >= todayYMD(),
        payloads,
        new Set(
          [...accounts]
            .filter(([, account]) => usableAccount(account))
            .map(([id]) => id),
        ),
      )) || new Date().toISOString();
    return { accounts, download: { fetchedAt, reused: false } };
  }

  /**
   * Folds the Account Set responses of one read, window by window, into each
   * account's rows, balance and blocking state. A new download and a stored
   * one go through the same mapping.
   */
  private accountSet(credentials: SimplefinCredentials): {
    add(payload: unknown): void;
    finish(windowCount: number): Map<string, StoredRead>;
  } {
    const origin = simplefinAccessRequest(credentials.accessUrl).root.origin;
    const safeText = simplefinRedactor(credentials.accessUrl);
    const safeMessage = simplefinMessageRedactor(credentials.accessUrl);
    const result = new Map<string, StoredRead>();
    const seenRows = new Map<string, string>();
    const appearances = new Map<string, number>();
    let count = 0;
    const add = (payload: unknown): void => {
      const set = mapSimplefinAccountSet(payload, origin);
      // Unknown/unscoped errors must also refuse a payload containing no accounts.
      const unscoped = set.errors.filter(
        (e) => !e.connectionId && !e.accountId,
      );
      if (unscoped.length > 0)
        throw simplefinReportedFailure(
          unscoped.map((e) => e.message),
          safeMessage,
        );
      for (const remote of set.accounts) {
        count +=
          remote.transactions.length +
          remote.pendingCount +
          remote.refusedCount;
        if (count > 50_000) invalid();
        const id = remote.descriptor.externalAccountId;
        appearances.set(id, (appearances.get(id) ?? 0) + 1);
        let account = result.get(id);
        if (!account) {
          account = {
            transactions: [],
            balance: null,
            pending: 0,
            blocked: false,
            problems: [],
            currencyCode: remote.descriptor.currencyCode,
            balanceAt: null,
          };
          result.set(id, account);
        }
        const blocking = simplefinAccountBlockingErrors(
          set.errors,
          remote.connectionId,
          remote.remoteAccountId,
        );
        for (const problem of blocking) {
          const said = safeMessage(problem.message);
          if (said && !account.problems.includes(said))
            account.problems.push(said);
        }
        if (
          !remote.transactionsComplete ||
          blocking.length > 0 ||
          account.currencyCode !== remote.descriptor.currencyCode
        )
          account.blocked = true;
        account.pending = Math.max(account.pending, remote.pendingCount);
        account.transactions.push(...remote.refusals);
        if (
          remote.balanceTimestamp !== null &&
          (account.balanceAt === null ||
            remote.balanceTimestamp >= account.balanceAt)
        ) {
          account.balanceAt = remote.balanceTimestamp;
          account.balance =
            remote.balance === null
              ? null
              : {
                  ...remote.balance,
                  reportedAt:
                    remote.balanceTimestamp === null
                      ? null
                      : new Date(remote.balanceTimestamp * 1000).toISOString(),
                };
          if (remote.balance && !fitsPlanner(remote.balance.amount))
            account.balance = null;
        }
        for (const row of remote.transactions) {
          if (row.amount === null || !fitsPlanner(row.amount)) {
            account.transactions.push({
              ...row,
              amount: null,
              refusalReason: "invalid_amount",
            });
            continue;
          }
          const content = JSON.stringify(row);
          const previous = seenRows.get(row.externalKey);
          if (previous !== undefined) {
            if (previous !== content) account.blocked = true;
            continue;
          }
          seenRows.set(row.externalKey, content);
          account.transactions.push({
            ...row,
            entryReference: row.externalKey,
            transactionId: null,
            remittance: row.remittance.map((line) => safeText(line) ?? ""),
            counterpartyName: safeText(row.counterpartyName),
            bankReference: safeText(row.bankReference),
          });
        }
      }
    };
    return {
      add,
      finish: (windowCount) => {
        for (const [id, account] of result)
          if (appearances.get(id) !== windowCount) account.blocked = true;
        return result;
      },
    };
  }
}
