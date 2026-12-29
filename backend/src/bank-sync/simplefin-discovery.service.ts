import { simplefinEqual } from "./providers/simplefin/simplefin-equal";
import {
  simplefinMessageRedactor,
  simplefinRedactor,
} from "./providers/simplefin/simplefin-redact";
import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { createHash } from "node:crypto";
import { withScopedDb, getActiveScopedManager } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import { User } from "../users/entities/user.entity";
import { BankSyncCredential } from "./entities/bank-sync-credential.entity";
import { BankSyncConnection } from "./entities/bank-sync-connection.entity";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncCredentialsService } from "./bank-sync-credentials.service";
import { SimplefinRequestBudgetService } from "./simplefin-request-budget.service";
import { SimplefinClient } from "./providers/simplefin/simplefin.client";
import { SimplefinTransportError } from "./providers/simplefin/simplefin.transport";
import { simplefinAccessRequest } from "./providers/simplefin/simplefin.urls";
import {
  mapSimplefinAccountSet,
  simplefinAccountBlocked,
  simplefinErrorConnectionIds,
} from "./providers/simplefin/simplefin.mapper";
import {
  reviewListedInstitution,
  reviewUnlistedInstitution,
  simplefinErrorScope,
  simplefinReportedMessage,
  type SimplefinDiscoveryIssue,
  type SimplefinInstitutionReview,
} from "./simplefin-discovery-review";

export type SimplefinReadError =
  | "unauthorized"
  | "payment_required"
  | "rate_limited"
  | "unavailable"
  | "invalid_response"
  | "no_accounts"
  | "partial_data"
  | "identity_review";
export interface SimplefinDiscoveryView {
  ok: boolean;
  reviewRequired: boolean;
  errors: SimplefinReadError[];
  /** What to review, by institution. Empty when the read itself failed. */
  issues: SimplefinDiscoveryIssue[];
  connections: Array<{
    id: string;
    name: string;
    accounts: Array<{
      id: string;
      name: string | null;
      currencyCode: string | null;
      balance: string | null;
      balanceAt: string | null;
    }>;
  }>;
}

function readFailure(error: unknown): SimplefinReadError {
  if (error instanceof SimplefinTransportError) {
    if (error.status === 401 || error.status === 403) return "unauthorized";
    if (error.status === 402) return "payment_required";
    if (error.status === 429) return "rate_limited";
    if (error.kind === "transport" || (error.status ?? 0) >= 500)
      return "unavailable";
  }
  return "invalid_response";
}

/** Metadata-only: never links accounts, imports transactions or enables auto sync. */
@Injectable()
export class SimplefinDiscoveryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly credentials: BankSyncCredentialsService,
    private readonly budget: SimplefinRequestBudgetService,
    private readonly client: SimplefinClient,
  ) {}

  async discover(userId: string): Promise<SimplefinDiscoveryView> {
    if (getActiveScopedManager())
      throw new Error(
        "Discover SimpleFIN accounts outside an active database transaction",
      );
    const credential = await this.credentials.resolveCredentials(
      userId,
      "simplefin",
    );
    const request = simplefinAccessRequest(credential.accessUrl);
    const safeText = simplefinRedactor(credential.accessUrl);
    const safeMessage = simplefinMessageRedactor(credential.accessUrl);
    const reservation = await this.budget.reserve(
      userId,
      credential.credentialId,
    );
    if (!reservation.allowed) return this.failure("rate_limited");
    let set: ReturnType<typeof mapSimplefinAccountSet>;
    try {
      set = mapSimplefinAccountSet(
        await this.client.accounts(credential.accessUrl),
        request.root.origin,
      );
    } catch (error) {
      return this.failure(readFailure(error));
    }
    return withScopedDb(this.dataSource, async (m) => {
      // First saves / repeat discovery serialize on the same owner row as setup.
      // The credential lock also fences removal and replacement after HTTP.
      const owner = await m.getRepository(User).findOne({
        where: { id: userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!owner)
        throw new ConflictException(
          tr(
            "errors.bankSync.simplefinOwnerMissing",
            "The account for this SimpleFIN connection no longer exists.",
          ),
        );
      const current = await m.getRepository(BankSyncCredential).findOne({
        where: { id: credential.credentialId, userId, provider: "simplefin" },
        lock: { mode: "pessimistic_write" },
      });
      if (!current) return this.failure("identity_review");
      const latest = await this.credentials.resolveCredentials(
        userId,
        "simplefin",
      );
      if (latest.accessUrl !== credential.accessUrl)
        return this.failure("identity_review");

      const connections = m.getRepository(BankSyncConnection);
      const accounts = m.getRepository(BankSyncAccount);
      await m.query(
        "SELECT id FROM bank_sync_connections WHERE user_id=$1 AND provider='simplefin' ORDER BY id FOR UPDATE",
        [userId],
      );
      const existing = await connections.find({
        where: { userId, provider: "simplefin" },
      });
      // Including origin prevents a reconnect to another Bridge server from
      // silently inheriting a former institution's account mappings.
      const sessionIdOf = (remoteId: string): string =>
        "sf2:" +
        createHash("sha256")
          .update(JSON.stringify([request.root.origin, remoteId]))
          .digest("hex");
      const rowOf = (remoteId: string): BankSyncConnection | undefined => {
        const sessionId = sessionIdOf(remoteId);
        return existing.find(
          (row) =>
            row.externalSessionId !== null &&
            simplefinEqual(row.externalSessionId, sessionId),
        );
      };
      const scope = simplefinErrorScope(
        set,
        (remoteId) => rowOf(remoteId)?.status === "revoked",
      );
      const seenConnections = new Set<string>();
      const result: SimplefinDiscoveryView = {
        ok: true,
        reviewRequired: false,
        errors: [],
        issues: [],
        connections: [],
      };
      // Stopping an institution is the person's answer to whatever is wrong with
      // it: it keeps its status and is never raised again.
      const applyReview = (
        connection: BankSyncConnection,
        review: SimplefinInstitutionReview,
      ): void => {
        if (connection.status === "revoked") return;
        connection.status = review.lastError === null ? "active" : "failed";
        connection.lastError = review.lastError;
        for (const issue of review.issues)
          result.issues.push({
            ...issue,
            connectionId: connection.id,
            institution: connection.institutionName,
          });
      };
      for (const remote of set.connections) {
        const externalSessionId = sessionIdOf(remote.id);
        seenConnections.add(externalSessionId);
        let connection = rowOf(remote.id);
        if (!connection) {
          connection = connections.create({
            userId,
            provider: "simplefin",
            institutionName: safeText(remote.name)!,
            // Bridge does not report an ISO country. Empty means unspecified;
            // do not infer US from the user's location or the bank's name.
            institutionCountry: "",
            psuType: "personal",
            status: "active",
            externalSessionId,
            validUntil: null,
            authStateHash: null,
            authStartedAt: null,
            autoSync: false,
            tagOperationType: false,
            lastError: null,
          });
          connection = await connections.save(connection);
        }
        connection.institutionName = safeText(remote.name)!;
        const previous = await accounts.find({
          where: { userId, connectionId: connection.id },
        });
        const found = set.accounts.filter(
          (account) => account.connectionId === remote.id,
        );
        const seenAccounts = new Set(
          found.map((account) => account.descriptor.externalAccountId),
        );
        // An account nobody linked has no mapping to review, so losing it asks
        // nothing: unlinking is how a person settles one that went away.
        const missing = previous.filter(
          (account) =>
            account.accountId !== null &&
            !seenAccounts.has(account.externalAccountId),
        );
        const currencyChanged = previous.filter(
          (old) =>
            old.accountId !== null &&
            found.some(
              ({ descriptor }) =>
                descriptor.externalAccountId === old.externalAccountId &&
                descriptor.currencyCode !== old.currencyCode,
            ),
        );
        const nameOf = (account: BankSyncAccount): string =>
          account.displayName ?? connection!.institutionName;
        applyReview(
          connection,
          reviewListedInstitution({
            connectionId: remote.id,
            accounts: found,
            scope,
            missing: missing.map(nameOf),
            currencyChanged: currencyChanged.map(nameOf),
            redact: safeMessage,
          }),
        );
        await connections.save(connection);
        const view: SimplefinDiscoveryView["connections"][number] = {
          id: connection.id,
          name: connection.institutionName,
          accounts: [],
        };
        for (const remoteAccount of found) {
          if (
            simplefinAccountBlocked(
              set.errors,
              remote.id,
              remoteAccount.remoteAccountId,
            )
          )
            continue;
          const descriptor = remoteAccount.descriptor;
          let account = previous.find(
            (row) => row.externalAccountId === descriptor.externalAccountId,
          );
          if (!account) {
            account = accounts.create({
              userId,
              connectionId: connection.id,
              ...descriptor,
              displayName: safeText(descriptor.displayName),
              accountId: null,
              syncFromDate: null,
            });
          } else {
            // Deliberately preserve accountId, cut-off, history and import ledger.
            account.displayName = safeText(descriptor.displayName);
            if (account.accountId === null)
              account.currencyCode = descriptor.currencyCode;
          }
          account = await accounts.save(account);
          const acceptedBalance =
            account.currencyCode === descriptor.currencyCode
              ? remoteAccount.balance
              : null;
          if (acceptedBalance) {
            await m.query(
              `UPDATE bank_sync_accounts SET bank_balance=$1::numeric,
                bank_balance_currency=$2, bank_balance_date=$3::date, bank_balance_at=$6::timestamptz WHERE id=$4 AND user_id=$5`,
              [
                acceptedBalance.amount,
                acceptedBalance.currencyCode,
                acceptedBalance.referenceDate,
                account.id,
                userId,
                remoteAccount.balanceTimestamp === null
                  ? null
                  : new Date(
                      remoteAccount.balanceTimestamp * 1000,
                    ).toISOString(),
              ],
            );
          } else {
            await m.query(
              "UPDATE bank_sync_accounts SET bank_balance=NULL, bank_balance_currency=NULL, bank_balance_date=NULL, bank_balance_at=NULL WHERE id=$1 AND user_id=$2",
              [account.id, userId],
            );
          }
          view.accounts.push({
            id: account.id,
            name: account.displayName,
            currencyCode: account.currencyCode,
            balance: acceptedBalance?.amount ?? null,
            balanceAt:
              acceptedBalance === null ||
              remoteAccount.balanceTimestamp === null
                ? null
                : new Date(remoteAccount.balanceTimestamp * 1000).toISOString(),
          });
        }
        result.connections.push(view);
      }
      // The stored session id is a hash, so an absent institution is matched to
      // the errors that name one by hashing the ids they carry.
      const reportedIds = [
        ...new Set(
          set.errors.flatMap(
            (error) => simplefinErrorConnectionIds(error, set.accounts) ?? [],
          ),
        ),
      ];
      for (const old of existing) {
        if (
          old.externalSessionId &&
          old.status !== "revoked" &&
          !seenConnections.has(old.externalSessionId)
        ) {
          // Absence is a review condition, never permission to erase or remap.
          applyReview(
            old,
            reviewUnlistedInstitution(
              reportedIds.find((id) => rowOf(id) === old) ?? null,
              scope,
              safeMessage,
            ),
          );
          await connections.save(old);
        }
      }
      // What SimpleFIN said about no institution Monize has a row for.
      const listedIds = new Set(set.connections.map((remote) => remote.id));
      const elsewhere = [
        ...scope.global,
        ...scope.unattributed,
        ...reportedIds
          .filter((id) => !listedIds.has(id) && !rowOf(id))
          .flatMap((id) => scope.named(id)),
      ];
      if (elsewhere.length > 0)
        result.issues.unshift({
          code: "partial_data",
          connectionId: null,
          institution: null,
          message: simplefinReportedMessage(elsewhere, safeMessage),
        });
      const codes = new Set(result.issues.map((issue) => issue.code));
      result.errors = (["partial_data", "identity_review"] as const).filter(
        (code) => codes.has(code),
      );
      if (set.accounts.length === 0 && !codes.has("partial_data"))
        result.errors.unshift("no_accounts");
      result.ok = result.errors.length === 0;
      result.reviewRequired = !result.ok;
      return result;
    });
  }

  private failure(error: SimplefinReadError): SimplefinDiscoveryView {
    return {
      ok: false,
      reviewRequired: true,
      errors: [error],
      issues: [],
      connections: [],
    };
  }
}
