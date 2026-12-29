import { createHmac } from "node:crypto";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, EntityManager } from "typeorm";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { derivePurposeKey, tokenHashesEqual } from "../auth/crypto.util";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import type { RememberedImportSourceDto } from "./dto/import-source.dto";
import { ImportSourceAccount } from "./entities/import-source-account.entity";
import { maskAccountNumber, type OfxStatementSource } from "./ofx-statements";

/** Bumped when the hashed fields change, so an old row matches nothing. */
const IDENTITY_VERSION = "ofx-1";
const KEY_ID_LENGTH = 16;

/**
 * A statement refused for the account it was sent to: the wrong currency, or
 * an account another bank account's statements already go to. Its own class so
 * the import reports it as it is rather than as "import failed".
 */
export class ImportSourceRefusedException extends BadRequestException {}

/** The destination was deleted between the request's first read and its lock. */
export class ImportDestinationMissingException extends NotFoundException {}

/** What the person confirmed about the account a statement goes to. */
export interface ImportSourceConfirmations {
  confirmCurrencyMismatch?: boolean;
  confirmSharedAccount?: boolean;
}

/**
 * Which account a bank account's OFX statements go to
 * (docs/specs/ofx-statement-accounts.md). Written only by an import the person
 * confirmed, inside that import's transaction, and never by a guess.
 */
@Injectable()
export class ImportSourceAccountsService {
  private readonly key: string | null;
  /**
   * Names the key and the version the rows are hashed with. A row of another
   * one matches no statement, so read as "another bank account" it would
   * conflict with the very account it is of: such rows are never read, and go
   * when the user next has something remembered.
   */
  private readonly keyId: string | null;

  constructor(
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    const secret = config.get<string>("JWT_SECRET");
    this.key = secret
      ? derivePurposeKey(secret, "import-source-account")
      : null;
    this.keyId =
      this.key === null
        ? null
        : createHmac("sha256", this.key)
            .update(`key-id:${IDENTITY_VERSION}`)
            .digest("hex")
            .slice(0, KEY_ID_LENGTH);
  }

  /**
   * The statement's account as one opaque key, the same for every download of
   * it. Null when the file does not identify the account: such a statement is
   * never remembered and never matched. The user is part of it, so two users'
   * rows for one bank account cannot be told to be the same.
   */
  sourceKey(userId: string, source: OfxStatementSource): string | null {
    if (this.key === null || source.identity === null) return null;
    return createHmac("sha256", this.key)
      .update(JSON.stringify([IDENTITY_VERSION, userId, ...source.identity]))
      .digest("hex");
  }

  /** Every bank account the user has a remembered account for. */
  async list(
    userId: string,
  ): Promise<Array<RememberedImportSourceDto & { sourceKey: string }>> {
    const { keyId } = this;
    if (keyId === null) return [];
    return withScopedDb(this.dataSource, async (manager) => {
      const sources = await manager.getRepository(ImportSourceAccount).find({
        where: { userId, keyId },
        order: { createdAt: "ASC", id: "ASC" },
      });
      if (sources.length === 0) return [];
      const accounts = await manager.getRepository(Account).find({
        where: { userId },
        select: {
          id: true,
          name: true,
          isClosed: true,
          accountSubType: true,
        },
      });
      const byId = new Map(accounts.map((account) => [account.id, account]));
      return sources.map((source) => {
        const account = byId.get(source.accountId);
        return {
          id: source.id,
          sourceKey: source.identityHash,
          accountMasked: source.accountMasked,
          accountId: source.accountId,
          accountName: account?.name ?? null,
          status: accountStatus(account),
        };
      });
    });
  }

  /**
   * Refuse a statement that does not belong in `account` unless the person said
   * it does. Runs in the import's own transaction, before its first write, on
   * the account as read under its row lock (`ImportService.lockDestination`):
   * the lock is what keeps a second import from passing this check beside one
   * that is about to remember another bank account here.
   */
  async assertDestination(
    manager: EntityManager,
    userId: string,
    account: Pick<Account, "id" | "name" | "currencyCode">,
    source: OfxStatementSource,
    confirmed: ImportSourceConfirmations,
  ): Promise<void> {
    if (
      source.currencyCode !== null &&
      source.currencyCode !== account.currencyCode &&
      confirmed.confirmCurrencyMismatch !== true
    ) {
      throw new ImportSourceRefusedException(
        tr(
          "errors.import.statementCurrencyMismatch",
          `The statement is in ${source.currencyCode} but the account "${account.name}" is in ${account.currencyCode}. Choose an account in ${source.currencyCode}, or confirm that the file's currency code is wrong.`,
          {
            statement: source.currencyCode,
            account: account.currencyCode,
            name: account.name,
          },
        ),
      );
    }

    const sourceKey = this.sourceKey(userId, source);
    if (
      sourceKey === null ||
      this.keyId === null ||
      confirmed.confirmSharedAccount === true
    ) {
      return;
    }
    const remembered = await manager.getRepository(ImportSourceAccount).find({
      where: { userId, keyId: this.keyId, accountId: account.id },
    });
    if (remembered.some((row) => tokenHashesEqual(row.identityHash, sourceKey)))
      return;
    const [other] = remembered;
    if (other === undefined) return;
    throw new ImportSourceRefusedException(
      tr(
        "errors.import.statementSharedAccount",
        `Statements of the bank account ${other.accountMasked} already go to "${account.name}". Choose another account, or confirm that both bank accounts belong in it.`,
        { masked: other.accountMasked, name: account.name },
      ),
    );
  }

  /**
   * Remember that this bank account's statements go to `accountId`, replacing
   * the account it had. In the import's transaction, so a rolled-back import
   * remembers nothing; the unique index on (user, bank account) keeps one row
   * when two imports of the same source commit together.
   */
  async remember(
    manager: EntityManager,
    userId: string,
    accountId: string,
    source: OfxStatementSource,
  ): Promise<void> {
    const sourceKey = this.sourceKey(userId, source);
    if (sourceKey === null) return;
    await manager.query(
      `DELETE FROM import_source_accounts WHERE user_id = $1 AND key_id <> $2`,
      [userId, this.keyId],
    );
    await manager.query(
      `INSERT INTO import_source_accounts (user_id, key_id, identity_hash, account_masked, account_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, identity_hash) DO UPDATE
         SET account_id = EXCLUDED.account_id,
             account_masked = EXCLUDED.account_masked,
             updated_at = CURRENT_TIMESTAMP`,
      [
        userId,
        this.keyId,
        sourceKey,
        maskAccountNumber(source.accountNumber),
        accountId,
      ],
    );
  }

  async forget(userId: string, id: string): Promise<void> {
    await withScopedDb(this.dataSource, async (manager) => {
      const result = await manager
        .getRepository(ImportSourceAccount)
        .delete({ id, userId });
      if (!result.affected) {
        throw new NotFoundException(
          tr(
            "errors.import.sourceAccountNotFound",
            "That remembered account was not found.",
          ),
        );
      }
    });
  }
}

/** Whether a statement can still go to the account it was remembered for. */
function accountStatus(
  account: Pick<Account, "isClosed" | "accountSubType"> | undefined,
): RememberedImportSourceDto["status"] {
  if (
    account === undefined ||
    account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE
  ) {
    return "unavailable";
  }
  return account.isClosed ? "closed" : "ok";
}
