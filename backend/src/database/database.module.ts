import { Module } from "@nestjs/common";
import { SeedService } from "./seed.service";
import { DemoSeedService } from "./demo-seed.service";
import { DemoResetService } from "./demo-reset.service";
import { FaviconModule } from "../common/favicon/favicon.module";
import { CurrenciesModule } from "../currencies/currencies.module";
import { BudgetsModule } from "../budgets/budgets.module";

@Module({
  // BudgetsModule: the demo budget's months are closed by its period service.
  imports: [FaviconModule, CurrenciesModule, BudgetsModule],
  providers: [SeedService, DemoSeedService, DemoResetService],
  exports: [SeedService, DemoSeedService],
})
export class DatabaseModule {}
