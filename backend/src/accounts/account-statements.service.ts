import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { lockAccountStatementRow } from "../common/db/locks";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import { tr } from "../i18n/translate";
import {
  assertStatementBalancePrecision,
  lockStatementAccount,
  StatementAccount,
  upsertAccountStatement,
} from "./account-statement-write";
import {
  AccountStatementResponseDto,
  CreateAccountStatementDto,
  UpdateAccountStatementDto,
} from "./dto/account-statement.dto";

/** What `ensure` answers: the row, and whether this call created it. */
export interface EnsuredAccountStatement {
  statement: AccountStatementResponseDto;
  created: boolean;
}

interface StatementRow {
  id: string;
  account_id: string;
  statement_date: string;
  period_start: string | null;
  statement_balance: string | null;
  currency_code: string;
  attachment_count: number | string;
  created_at: Date;
  updated_at: Date;
}

/**
 * An account's reconciliation statements (docs/future-plans/account-documents.md
 * D1, D5, D6, D7): one row per account and statement date, its period running
 * from the account's previous statement date (exclusive) to its own.
 *
 * Owner-only. Every route resolves the account owner-scoped (`user_id` in the
 * query, so a delegate or a joint-account grantee reads it as absent at every
 * `RLS_MODE`) and answers 404 for a missing or foreign account or statement,
 * the list included, since the resource hangs off the account.
 *
 * Every write runs in one `withScopedDb` transaction behind the account lock
 * (`lockStatementAccount`, `FOR UPDATE`), then the statement's
 * (`lockAccountStatementRow`), the order `account-statement-write.ts`
 * documents. Every writer of `account_statements` takes the account first, in
 * a mode that conflicts with this one (`bulkReconcile` takes `FOR KEY SHARE`),
 * so a date check made under it holds until the commit.
 */
@Injectable()
export class AccountStatementsService {
  constructor(private readonly dataSource: DataSource) {}

  /** Newest first; `statementDate` narrows to that date's row (or none). */
  async list(
    userId: string,
    accountId: string,
    statementDate?: string,
  ): Promise<AccountStatementResponseDto[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const owned: { id: string }[] = await m.query(
        `SELECT id FROM accounts WHERE id = $1 AND user_id = $2`,
        [accountId, userId],
      );
      if (owned.length === 0) throw accountNotFound();
      return readStatements(m, userId, accountId, { statementDate });
    });
  }

  /**
   * Get-or-create the statement for (account, date) (D5). A repeat returns
   * the existing row; its balance is written only when one is given and it
   * differs from the stored one.
   */
  async ensure(
    userId: string,
    accountId: string,
    dto: CreateAccountStatementDto,
  ): Promise<EnsuredAccountStatement> {
    return withScopedDb(this.dataSource, async (m) => {
      const account = await lockStatementAccount(
        m,
        accountId,
        userId,
        "update",
      );
      if (!account) throw accountNotFound();
      const { id, created } = await upsertAccountStatement(
        m,
        userId,
        account,
        dto.statementDate,
        dto.statementBalance,
      );
      const [statement] = await readStatements(m, userId, accountId, { id });
      return { statement, created };
    });
  }

  /**
   * Change a statement's date or balance. A date another statement of the
   * account already holds is a 409, decided by a read under the account lock
   * (every statement writer takes it first, so no row can land on that date
   * before this commit). Nothing is written unless a value differs.
   */
  async update(
    userId: string,
    id: string,
    dto: UpdateAccountStatementDto,
  ): Promise<AccountStatementResponseDto> {
    return withScopedDb(this.dataSource, async (m) => {
      const { account } = await lockStatement(m, userId, id);
      const stored: {
        statement_date: string;
        statement_balance: string | null;
      }[] = await m.query(
        `SELECT TO_CHAR(statement_date, 'YYYY-MM-DD') AS statement_date,
                  statement_balance
             FROM account_statements WHERE id = $1`,
        [id],
      );
      const current = stored[0];
      const storedBalance =
        current.statement_balance === null
          ? null
          : Number(current.statement_balance);

      const nextDate =
        dto.statementDate !== undefined &&
        dto.statementDate !== current.statement_date
          ? dto.statementDate
          : null;
      // Refused, never rounded (INV-MONEY-001), before any write.
      assertStatementBalancePrecision(dto.statementBalance, account);
      const nextBalance =
        dto.statementBalance === undefined
          ? storedBalance
          : dto.statementBalance;
      const balanceChanged = nextBalance !== storedBalance;

      if (nextDate) {
        const taken: unknown[] = await m.query(
          `SELECT 1 FROM account_statements
            WHERE account_id = $1 AND statement_date = $2::date AND id <> $3`,
          [account.id, nextDate, id],
        );
        if (taken.length > 0) {
          throw new ConflictException(
            tr(
              "errors.accountStatements.dateTaken",
              "This account already has a statement dated {{ date }}",
              { date: nextDate },
            ),
          );
        }
      }

      if (nextDate || balanceChanged) {
        await m.query(
          `UPDATE account_statements
              SET statement_date = COALESCE($2::date, statement_date),
                  statement_balance = $3::numeric
            WHERE id = $1`,
          [id, nextDate, nextBalance],
        );
      }
      const [statement] = await readStatements(m, userId, account.id, { id });
      return statement;
    });
  }

  /** Delete a statement; its files cascade and their bytes are tombstoned. */
  async remove(userId: string, id: string): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      await lockStatement(m, userId, id);
      await m.query(
        `DELETE FROM account_statements WHERE id = $1 AND user_id = $2`,
        [id, userId],
      );
    });
  }
}

function accountNotFound(): NotFoundException {
  return new NotFoundException(
    tr("errors.accountStatements.accountNotFound", "Account not found"),
  );
}

function statementNotFound(): NotFoundException {
  return new NotFoundException(
    tr("errors.accountStatements.notFound", "Statement not found"),
  );
}

/**
 * Lock a statement for a write in the account-then-statement order. The
 * account id is read unlocked first only to know which account to lock; the
 * statement lock then re-reads ownership through the account.
 */
async function lockStatement(
  m: EntityManager,
  userId: string,
  id: string,
): Promise<{ account: StatementAccount }> {
  const found: { account_id: string }[] = await m.query(
    `SELECT account_id FROM account_statements WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  if (found.length === 0) throw statementNotFound();
  const account = await lockStatementAccount(
    m,
    found[0].account_id,
    userId,
    "update",
  );
  if (!account) throw statementNotFound();
  const statement = await lockAccountStatementRow(m, id, userId);
  if (!statement || statement.accountId !== account.id) {
    throw statementNotFound();
  }
  return { account };
}

/**
 * The account's statements in the response shape, newest first. `periodStart`
 * is the `LAG` over ALL the account's statements, computed before either
 * filter, so a row read alone still carries its true period start.
 */
async function readStatements(
  m: EntityManager,
  userId: string,
  accountId: string,
  filter: { statementDate?: string; id?: string },
): Promise<AccountStatementResponseDto[]> {
  const rows: StatementRow[] = await m.query(
    `SELECT s.id,
            s.account_id,
            TO_CHAR(s.statement_date, 'YYYY-MM-DD') AS statement_date,
            TO_CHAR(s.period_start, 'YYYY-MM-DD') AS period_start,
            s.statement_balance,
            a.currency_code,
            (SELECT COUNT(*)::int
               FROM transaction_attachments ta
              WHERE ta.account_statement_id = s.id
                AND ${primaryAttachmentSql("ta")}) AS attachment_count,
            s.created_at,
            s.updated_at
       FROM (SELECT st.*,
                    LAG(st.statement_date) OVER (
                      PARTITION BY st.account_id ORDER BY st.statement_date
                    ) AS period_start
               FROM account_statements st
              WHERE st.account_id = $1 AND st.user_id = $2) s
       JOIN accounts a ON a.id = s.account_id
      WHERE ($3::date IS NULL OR s.statement_date = $3::date)
        AND ($4::uuid IS NULL OR s.id = $4::uuid)
      ORDER BY s.statement_date DESC`,
    [accountId, userId, filter.statementDate ?? null, filter.id ?? null],
  );
  return rows.map(toResponse);
}

function toResponse(row: StatementRow): AccountStatementResponseDto {
  return {
    id: row.id,
    accountId: row.account_id,
    statementDate: row.statement_date,
    periodStart: row.period_start,
    statementBalance:
      row.statement_balance === null ? null : Number(row.statement_balance),
    currencyCode: row.currency_code,
    attachmentCount: Number(row.attachment_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
