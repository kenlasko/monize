import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { AiActionBuilderService } from "../ai/actions/ai-action-builder.service";
import type { PendingAiAction } from "../ai/actions/ai-action.types";
import { AiReviewRequestsService } from "../ai-review/ai-review-requests.service";
import type { AiReviewRequest } from "../ai-review/ai-review-request.entity";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import {
  dayNumber,
  mergeMovesDate,
} from "../import-preview/possible-duplicates";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import {
  allowedBankRowDecisions,
  bankRowEntryView,
  bankRowView,
  expectationOf,
  loadProposedPair,
  loadWaitingPairs,
  meetsExpectation,
  type WaitingPair,
} from "./bank-row-pairs";
import {
  bankRowAssistant,
  DEFAULT_BANK_ROW_REASON,
  MAX_BANK_ROW_PROPOSALS,
  MAX_BANK_ROWS_LISTED,
  type BankRowDecision,
  type BankRowProposalInput,
  type BankRowProposer,
  type LlmBankRowProposalResult,
  type LlmWaitingBankRow,
  type LlmWaitingBankRows,
  type StoredBankRowProposal,
} from "./bank-row-decisions.types";

/** The refusals the tool and the approval share. */
export function bankRowNotWaiting(): ConflictException {
  return new ConflictException(
    tr(
      "errors.bankSync.rowNotWaiting",
      "This bank transaction is no longer waiting for a decision. Nothing was changed.",
    ),
  );
}

export function bankRowChanged(): ConflictException {
  return new ConflictException(
    tr(
      "errors.bankSync.rowPairChanged",
      "Your transaction or the bank's has changed since this was proposed. Nothing was changed; dismiss the proposal and decide in the review of the bank account.",
    ),
  );
}

export function bankRowDecisionNotAllowed(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.bankSync.rowDecisionNotAllowed",
      "A reconciled transaction cannot be merged. Keep it, or add the bank transaction to the exceptions.",
    ),
  );
}

/**
 * What an assistant may do with the bank rows that wait for a decision
 * (docs/specs/bank-sync-assistant-matches.md sections 3 and 4): read them, and
 * propose. The one implementation behind the MCP tool and the in-app
 * assistant's tool, and the builder of the card a person approves. It reads
 * what Monize stored: it holds no provider and no credential, so it cannot
 * start a download. A proposal writes `ai_review_requests` and nothing else
 * (INV-BANKSYNC-006).
 */
@Injectable()
export class BankRowProposalsService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => AiReviewRequestsService))
    private readonly requests: AiReviewRequestsService,
    private readonly actionBuilder: AiActionBuilderService,
  ) {}

  /** The waiting rows with the register entry each looks like, those with no open proposal first. */
  async list(userId: string): Promise<LlmWaitingBankRows> {
    return withScopedDb(this.dataSource, async (m) => {
      const accounts = returnedRows<{
        account_id: string;
        name: string;
        held: number;
        stored: number;
        unfilled: number;
      }>(
        await m.query(
          `SELECT a.id AS account_id, a.name,
                  b.held_duplicate_count AS held,
                  w.stored, w.unfilled
             FROM bank_sync_accounts b
             JOIN accounts a ON a.id = b.account_id
             CROSS JOIN LATERAL (
               SELECT COUNT(r.amount)::int AS stored,
                      (COUNT(*) - COUNT(r.amount))::int AS unfilled
                 FROM bank_sync_waiting_rows r
                WHERE r.bank_account_id = b.id AND r.unlisted_at IS NULL) w
            WHERE b.user_id = $1
              AND a.user_id = $1
              AND a.is_closed = false
            ORDER BY a.name, a.id`,
          [userId],
        ),
      );
      const found: (LlmWaitingBankRow & { order: number })[] = [];
      for (const account of accounts) {
        if (Number(account.stored) === 0) continue;
        const pairs = await loadWaitingPairs(m, userId, account.account_id);
        const states = await this.proposalStates(
          m,
          userId,
          pairs.map((pair) => pair.row.id),
        );
        for (const { row, existing } of pairs) {
          const proposal = states.get(row.id) ?? "none";
          found.push({
            rowId: row.id,
            account: account.name,
            bankRow: bankRowView(row, BANK_SYNC_MONEY_DECIMALS),
            registerEntry: bankRowEntryView(existing),
            daysApart: Math.abs(
              dayNumber(row.transactionDate) -
                dayNumber(existing.transactionDate),
            ),
            allowedDecisions: allowedBankRowDecisions(existing),
            proposal,
            order: ["none", "dismissed", "waiting"].indexOf(proposal),
          });
        }
      }
      const ordered = [...found]
        .sort((a, b) => a.order - b.order)
        .map(({ order: _order, ...row }) => row);
      return {
        rows: ordered.slice(0, MAX_BANK_ROWS_LISTED),
        totalCount: ordered.length,
        truncated: ordered.length > MAX_BANK_ROWS_LISTED,
        openPreviewFor: accounts
          .filter(
            (account) =>
              Number(account.held) > Number(account.stored) ||
              Number(account.unfilled) > 0,
          )
          .map((account) => account.name),
      };
    });
  }

  /** One proposal per item, each its own transaction, so one refusal never undoes another. */
  async propose(
    userId: string,
    proposer: BankRowProposer,
    items: readonly BankRowProposalInput[],
  ): Promise<LlmBankRowProposalResult[]> {
    const results: LlmBankRowProposalResult[] = [];
    for (const item of items.slice(0, MAX_BANK_ROW_PROPOSALS)) {
      try {
        await this.proposeOne(userId, proposer, item);
        results.push({ rowId: item.rowId, proposed: true });
      } catch (error) {
        // A refusal is the answer for its item; anything else is ours.
        if (!(error instanceof HttpException)) throw error;
        results.push({
          rowId: item.rowId,
          proposed: false,
          error: error.message,
        });
      }
    }
    return results;
  }

  private async proposeOne(
    userId: string,
    proposer: BankRowProposer,
    item: BankRowProposalInput,
  ): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      // The bank account's row lock, so the row cannot be decided or dropped
      // by a sync between the read and the insert.
      const [bankAccount] = returnedRows<{
        account_id: string | null;
        is_closed: boolean | null;
      }>(
        await m.query(
          `SELECT b.account_id,
                  (SELECT a.is_closed FROM accounts a
                    WHERE a.id = b.account_id AND a.user_id = $1) AS is_closed
             FROM bank_sync_accounts b
            WHERE b.user_id = $1
              AND b.id = (SELECT w.bank_account_id
                            FROM bank_sync_waiting_rows w
                           WHERE w.id = $2 AND w.user_id = $1
                             AND w.unlisted_at IS NULL)
              FOR UPDATE OF b`,
          [userId, item.rowId],
        ),
      );
      if (!bankAccount || bankAccount.account_id === null) {
        throw new NotFoundException(
          tr(
            "errors.bankSync.waitingRowNotFound",
            `No bank transaction with ID ${item.rowId} is waiting for a decision.`,
            { id: item.rowId },
          ),
        );
      }
      if (bankAccount.is_closed !== false) {
        throw new BadRequestException(
          tr(
            "errors.bankSync.accountClosed",
            "The linked account is closed. Reopen it or link another account.",
          ),
        );
      }
      const pair = await this.pairOf(
        m,
        userId,
        bankAccount.account_id,
        item.rowId,
      );
      this.assertAllowed(pair, item.decision);
      const proposal: StoredBankRowProposal = {
        decision: item.decision,
        expected: expectationOf(pair),
        bank: bankRowView(pair.row, BANK_SYNC_MONEY_DECIMALS),
        assistantSource: proposer.source,
        assistantName: proposer.name,
        proposedAt: new Date().toISOString(),
      };
      const stored = await this.requests.enqueueBankMatch(m, userId, {
        waitingRowId: pair.row.id,
        transactionId: pair.existing.id,
        instruction: item.reason?.trim() || DEFAULT_BANK_ROW_REASON,
        claimedBy: proposer.key,
        proposal: proposal as unknown as Record<string, unknown>,
      });
      if (stored === null) {
        throw new ConflictException(
          tr(
            "errors.bankSync.rowAlreadyProposed",
            "A proposal for this bank transaction already waits in the AI review inbox.",
          ),
        );
      }
    });
  }

  /**
   * The card to approve for a stored proposal, built against the register as it
   * is now. Refused when the row no longer waits, when the two no longer fit
   * each other, or when anything the proposal saw has changed: a person
   * approves what the assistant judged, or nothing.
   */
  async buildCard(
    userId: string,
    request: AiReviewRequest,
  ): Promise<PendingAiAction> {
    const stored = request.proposal as Partial<StoredBankRowProposal> | null;
    const waitingRowId = request.bankSyncWaitingRowId;
    const { decision, expected } = stored ?? {};
    if (!waitingRowId || !decision || !expected) throw bankRowNotWaiting();
    return withScopedDb(this.dataSource, async (m) => {
      const [account] = returnedRows<{
        id: string;
        name: string;
        is_closed: boolean;
      }>(
        await m.query(
          `SELECT a.id, a.name, a.is_closed
             FROM bank_sync_waiting_rows w
             JOIN bank_sync_accounts b
               ON b.id = w.bank_account_id AND b.user_id = $1
             JOIN accounts a ON a.id = b.account_id AND a.user_id = $1
            WHERE w.id = $2 AND w.user_id = $1
              AND w.unlisted_at IS NULL`,
          [userId, waitingRowId],
        ),
      );
      if (!account) throw bankRowNotWaiting();
      const pair =
        request.transactionId === null
          ? null
          : await loadProposedPair(
              m,
              userId,
              account.id,
              waitingRowId,
              request.transactionId,
            );
      if (pair === null || !meetsExpectation(pair, expected)) {
        throw bankRowChanged();
      }
      this.assertAllowed(pair, decision);
      return this.actionBuilder.buildDecideBankRow(userId, {
        aiReviewRequestId: request.id,
        waitingRowId,
        transactionId: pair.existing.id,
        decision,
        expected,
        accountName: account.name,
        card: {
          decision,
          bank: bankRowView(pair.row, BANK_SYNC_MONEY_DECIMALS),
          entry: bankRowEntryView(pair.existing),
          movesDate: mergeMovesDate(pair.existing),
          ...bankRowAssistant(stored),
        },
      });
    });
  }

  private async pairOf(
    m: EntityManager,
    userId: string,
    accountId: string,
    waitingRowId: string,
  ): Promise<WaitingPair> {
    const pairs = await loadWaitingPairs(m, userId, accountId);
    const pair = pairs.find(({ row }) => row.id === waitingRowId);
    if (pair === undefined) {
      throw new ConflictException(
        tr(
          "errors.bankSync.rowNoLongerPairs",
          "This bank transaction no longer looks like one you have entered. Open the review of the bank account to decide about it.",
        ),
      );
    }
    return pair;
  }

  private assertAllowed(pair: WaitingPair, decision: BankRowDecision): void {
    if (!allowedBankRowDecisions(pair.existing).includes(decision)) {
      throw bankRowDecisionNotAllowed();
    }
  }

  /** The state of the newest proposal about each row; a row with none is absent. */
  private async proposalStates(
    m: EntityManager,
    userId: string,
    waitingRowIds: readonly string[],
  ): Promise<Map<string, "waiting" | "dismissed">> {
    if (waitingRowIds.length === 0) return new Map();
    const rows = returnedRows<{ row_id: string; state: string }>(
      await m.query(
        `SELECT DISTINCT ON (r.bank_sync_waiting_row_id)
                r.bank_sync_waiting_row_id AS row_id,
                CASE WHEN r.status = 'rejected' THEN 'dismissed'
                     WHEN r.status = 'proposed' AND r.expires_at > CURRENT_TIMESTAMP
                     THEN 'waiting'
                     ELSE 'none' END AS state
           FROM ai_review_requests r
          WHERE r.user_id = $1
            AND r.kind = 'bank_sync_match'
            AND r.bank_sync_waiting_row_id = ANY($2::uuid[])
          ORDER BY r.bank_sync_waiting_row_id, r.created_at DESC, r.id DESC`,
        [userId, [...waitingRowIds]],
      ),
    );
    return new Map(
      rows.flatMap((row) =>
        row.state === "waiting" || row.state === "dismissed"
          ? [[row.row_id, row.state] as const]
          : [],
      ),
    );
  }
}
