import { Module, forwardRef } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Payee } from "../payees/entities/payee.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "../scheduled-transactions/entities/scheduled-transaction-split.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { CategoriesService } from "./categories.service";
import { JointCategoriesService } from "./joint-categories.service";
import { CategoryDetailService } from "./category-detail.service";
import { CategoriesController } from "./categories.controller";
import { CategoryGroupsService } from "./category-groups.service";
import { CategoryGroupsController } from "./category-groups.controller";
import { CategoryToolPrepService } from "./category-tool-prep.service";
import { ActionHistoryModule } from "../action-history/action-history.module";
import { DelegationModule } from "../delegation/delegation.module";

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Category,
      CategoryGroup,
      Transaction,
      TransactionSplit,
      Payee,
      ScheduledTransaction,
      ScheduledTransactionSplit,
      UserPreference,
    ]),
    ActionHistoryModule,
    // A joint grantee creates on the OWNER's ledger; JointAccountsService is
    // the authoritative decision for that. `forwardRef` because the edge is no
    // longer one-directional: DelegationModule reaches back here through
    // NotificationsModule -> ScheduledTransactionsModule (issue #1247), and a
    // bare reference on a require cycle is `undefined` in this array under some
    // load orders -- see `src/module-graph.spec.ts`.
    forwardRef(() => DelegationModule),
  ],
  providers: [
    CategoriesService,
    CategoryDetailService,
    JointCategoriesService,
    CategoryGroupsService,
    // manage_categories' shared previews (assistant and MCP).
    CategoryToolPrepService,
  ],
  controllers: [CategoriesController, CategoryGroupsController],
  exports: [CategoriesService, CategoryGroupsService, CategoryToolPrepService],
})
export class CategoriesModule {}
