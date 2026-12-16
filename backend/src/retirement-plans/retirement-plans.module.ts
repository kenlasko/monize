import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { CurrenciesModule } from "../currencies/currencies.module";
import { RetirementPlanProjectionsModule } from "../retirement-plan-projections/retirement-plan-projections.module";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanAccount } from "./entities/retirement-plan-account.entity";
import { RetirementPlanKind } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanLimit } from "./entities/retirement-plan-limit.entity";
import { RetirementPlanLimitYear } from "./entities/retirement-plan-limit-year.entity";
import { RetirementPlanYear } from "./entities/retirement-plan-year.entity";
import { RetirementPlansController } from "./retirement-plans.controller";
import { RetirementPlansService } from "./retirement-plans.service";

/**
 * Retirement plans (docs/specs/retirement-accounts.md). The service reads
 * accounts, categories, payees, currencies and tax forms through the
 * transaction's own manager, so this module imports no feature module beyond
 * the two below, and nothing reaches back into it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RetirementPlan,
      RetirementPlanAccount,
      RetirementPlanLimit,
      RetirementPlanKind,
      RetirementPlanYear,
      RetirementPlanLimitYear,
    ]),
    // `ExchangeRateService`, which `ReportCurrencyService` reads rates through.
    CurrenciesModule,
    // The current plan year's scheduled contributions (section 16), read
    // through a module that exports only that read, never the scheduled
    // transactions module, whose service posts occurrences (RA-1).
    RetirementPlanProjectionsModule,
  ],
  providers: [RetirementPlansService, ReportCurrencyService],
  controllers: [RetirementPlansController],
  exports: [RetirementPlansService],
})
export class RetirementPlansModule {}
