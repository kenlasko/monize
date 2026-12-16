import { Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import {
  occurrencePlanLegs,
  planScheduleOf,
  PlanAccountRange,
  ScheduledPlanLeg,
  ScheduledPlanSchedule,
} from "./scheduled-plan-legs";

/** What the schedules would post into one plan's accounts over a window. */
export interface ScheduledPlanContributions {
  /** In due-date order. */
  legs: ScheduledPlanLeg[];
  /** Every schedule with a leg in `legs`, once each. */
  schedules: ScheduledPlanSchedule[];
}

/**
 * The scheduled occurrences a retirement plan's projection counts
 * (docs/specs/retirement-accounts.md section 16).
 *
 * A module of its own so the retirement plans module never imports the
 * scheduled transactions module, whose service posts occurrences (RA-1,
 * `retirement-plans.guard.spec.ts`): this one exports only a read. The
 * occurrences come from `ScheduledOccurrenceService.expand`, the one place an
 * occurrence is selected and priced (INV-OCCURRENCE-003); the candidate read
 * narrows to the schedules that name a plan account, as the account balance
 * forecast narrows to one account.
 */
@Injectable()
export class RetirementPlanProjectionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly occurrences: ScheduledOccurrenceService,
  ) {}

  async scheduledContributions(
    userId: string,
    accounts: readonly PlanAccountRange[],
    window: { from: string; through: string },
  ): Promise<ScheduledPlanContributions> {
    const accountIds = [
      ...new Set(accounts.map((a) => a.accountId.toLowerCase())),
    ];
    if (accountIds.length === 0) return { legs: [], schedules: [] };

    const read = await withScopedDb(this.dataSource, async (m) => {
      // Every active schedule that names a plan account: as its own account,
      // its transfer's other side, or a transfer line of its template or of an
      // override. Investment schedules are left out, as the ledger read leaves
      // an investment's cash side out.
      const ids: { id: string }[] = await m.query(
        `SELECT st.id FROM scheduled_transactions st
          WHERE st.user_id = $1
            AND st.is_active = TRUE
            AND st.is_investment = FALSE
            AND (st.account_id = ANY($2::uuid[])
              OR st.transfer_account_id = ANY($2::uuid[])
              OR EXISTS (SELECT 1 FROM scheduled_transaction_splits s
                          WHERE s.scheduled_transaction_id = st.id
                            AND s.transfer_account_id = ANY($2::uuid[]))
              OR EXISTS (SELECT 1 FROM scheduled_transaction_overrides o
                          WHERE o.scheduled_transaction_id = st.id
                            AND jsonb_typeof(o.splits) = 'array'
                            AND EXISTS (SELECT 1 FROM jsonb_array_elements(o.splits) AS x(e)
                                         WHERE LOWER(x.e->>'transferAccountId') = ANY($2::uuid[]::text[]))))`,
        [userId, accountIds],
      );
      if (ids.length === 0) {
        return { rows: [], amountOverrideIds: new Set<string>() };
      }
      const scheduleIds = ids.map((r) => r.id);
      const rows = await m.getRepository(ScheduledTransaction).find({
        where: { userId, id: In(scheduleIds) },
        // The splits decide whether a schedule's cash total re-prices, which
        // the occurrence resolver cannot answer without them.
        relations: ["splits", "payee"],
      });
      // An override stating its own amount or lines keeps them when the
      // schedule's amount changes; the suggestion counts only the others.
      const overrides: { id: string }[] = await m.query(
        `SELECT o.id FROM scheduled_transaction_overrides o
          WHERE o.scheduled_transaction_id = ANY($1::uuid[])
            AND (o.amount IS NOT NULL OR o.is_split = TRUE)`,
        [scheduleIds],
      );
      return {
        rows,
        amountOverrideIds: new Set(overrides.map((o) => o.id)),
      };
    });
    if (read.rows.length === 0) return { legs: [], schedules: [] };

    // Outside the read transaction: the resolver's rate path can fetch from a
    // provider and persist.
    const occurrences = await this.occurrences.expand(userId, read.rows, {
      from: window.from,
      through: window.through,
    });
    const legs = occurrences.flatMap((occurrence) =>
      occurrencePlanLegs(occurrence, accounts, read.amountOverrideIds),
    );
    const withLegs = new Set(legs.map((leg) => leg.scheduledTransactionId));
    const schedules = read.rows
      .filter((row) => withLegs.has(row.id))
      .map(planScheduleOf);
    return { legs, schedules };
  }
}
