import { Module } from "@nestjs/common";
import { ScheduledTransactionsModule } from "../scheduled-transactions/scheduled-transactions.module";
import { RetirementPlanProjectionsService } from "./retirement-plan-projections.service";

/**
 * The scheduled contributions a retirement plan projects
 * (docs/specs/retirement-accounts.md section 16). It stands between the
 * retirement plans module and the scheduled transactions module so the plans
 * module can read occurrences without importing the module whose service
 * posts them (RA-1): only `RetirementPlanProjectionsService`, a read, is
 * exported.
 */
@Module({
  // For ScheduledOccurrenceService: the one occurrence contract (issue #1247).
  imports: [ScheduledTransactionsModule],
  providers: [RetirementPlanProjectionsService],
  exports: [RetirementPlanProjectionsService],
})
export class RetirementPlanProjectionsModule {}
