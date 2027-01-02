import { Module, forwardRef } from "@nestjs/common";
import { AccountsModule } from "../accounts/accounts.module";
import { AiActionBuilderModule } from "../ai/actions/ai-action-builder.module";
import { AiReviewModule } from "../ai-review/ai-review.module";
import { NetWorthModule } from "../net-worth/net-worth.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { BankRowDecisionsController } from "./bank-row-decisions.controller";
import { BankRowDecisionsService } from "./bank-row-decisions.service";
import { BankRowProposalsService } from "./bank-row-proposals.service";

/**
 * An assistant's proposals about waiting bank rows, and the write, log and undo
 * of the approved ones (docs/specs/bank-sync-assistant-matches.md). Separate
 * from `BankSyncModule`, which nothing imports: the AI modules import this one,
 * and it holds no provider and no credential, so a tool cannot reach a bank
 * through it.
 */
@Module({
  imports: [
    AiActionBuilderModule,
    forwardRef(() => AiReviewModule),
    forwardRef(() => AccountsModule),
    forwardRef(() => NetWorthModule),
    forwardRef(() => TransactionsModule),
  ],
  controllers: [BankRowDecisionsController],
  providers: [BankRowProposalsService, BankRowDecisionsService],
  exports: [BankRowProposalsService, BankRowDecisionsService],
})
export class BankRowDecisionsModule {}
