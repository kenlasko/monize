import { Module } from "@nestjs/common";
import { BudgetPeriodRecalcService } from "./budget-period-recalc.service";

/**
 * Apart from `BudgetsModule`, and depending on nothing but the global
 * `DataSource`, so that the net-worth seam, the dashboard trivia and the backup
 * export can settle a person's closed budget periods without a module cycle.
 */
@Module({
  providers: [BudgetPeriodRecalcService],
  exports: [BudgetPeriodRecalcService],
})
export class BudgetPeriodRecalcModule {}
