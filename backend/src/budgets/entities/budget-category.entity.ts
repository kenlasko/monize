import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
  OneToMany,
} from "typeorm";
import { Budget } from "./budget.entity";
import { Category } from "../../categories/entities/category.entity";
import { Account } from "../../accounts/entities/account.entity";
import { BudgetBucket } from "./budget-bucket.entity";
import { BudgetCategoryMonth } from "./budget-category-month.entity";

const decimalTransformer = {
  from: (value: string | null): number | null => {
    if (value === null || value === undefined) return null;
    return parseFloat(value);
  },
  to: (value: number | null): number | null => value,
};

export enum RolloverType {
  NONE = "NONE",
  MONTHLY = "MONTHLY",
  QUARTERLY = "QUARTERLY",
  ANNUAL = "ANNUAL",
}

export enum CategoryGroup {
  NEED = "NEED",
  WANT = "WANT",
  SAVING = "SAVING",
}

@Entity("budget_categories")
// Declared here as well as in the migration, because the database-backed suites
// build their schema from the entities (INV-BUDGET-006).
@Index("uq_budget_categories_float", ["budgetId"], {
  unique: true,
  where: "is_float",
})
@Check(
  "chk_budget_categories_float",
  // income-flag-ok: the budget line's own column, not a category's
  "NOT is_float OR (category_id IS NULL AND transfer_account_id IS NULL AND is_income IS NOT TRUE AND is_transfer IS NOT TRUE)",
)
export class BudgetCategory {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "budget_id" })
  budgetId: string;

  @ManyToOne(() => Budget, (budget) => budget.categories)
  @JoinColumn({ name: "budget_id" })
  budget: Budget;

  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { nullable: true })
  @JoinColumn({ name: "category_id" })
  category: Category | null;

  @Column({ type: "uuid", name: "transfer_account_id", nullable: true })
  transferAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "transfer_account_id" })
  transferAccount: Account | null;

  @Column({ name: "is_transfer", default: false })
  isTransfer: boolean;

  @Column({
    type: "varchar",
    length: 20,
    name: "category_group",
    nullable: true,
  })
  categoryGroup: CategoryGroup | null;

  /**
   * Not a column: the group this line counts under, its own or else its
   * category's budget mark's (CT-6). Set on an API response by
   * `BudgetsService.withEffectiveGroups`.
   */
  effectiveCategoryGroup?: CategoryGroup | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    transformer: decimalTransformer,
  })
  amount: number;

  // income-flag-ok: the budget line's own column, not a category's
  @Column({ name: "is_income", default: false })
  isIncome: boolean;

  @Column({
    type: "varchar",
    length: 20,
    name: "rollover_type",
    default: RolloverType.NONE,
  })
  rolloverType: RolloverType;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "rollover_cap",
    nullable: true,
    transformer: decimalTransformer,
  })
  rolloverCap: number | null;

  @Column({ type: "varchar", length: 100, name: "flex_group", nullable: true })
  flexGroup: string | null;

  @Column({
    type: "integer",
    name: "alert_warn_percent",
    default: 80,
  })
  alertWarnPercent: number;

  @Column({
    type: "integer",
    name: "alert_critical_percent",
    default: 95,
  })
  alertCriticalPercent: number;

  @Column({ type: "text", nullable: true })
  notes: string | null;

  @Column({ type: "integer", name: "sort_order", default: 0 })
  sortOrder: number;

  /**
   * The bucket of this budget the line belongs to (a non-income line only;
   * the service holds both rules, INV-BUDGET-002). Deleting the bucket
   * unassigns the line.
   */
  @Column({ type: "uuid", name: "bucket_id", nullable: true })
  bucketId: string | null;

  @ManyToOne(() => BudgetBucket, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "bucket_id" })
  bucket?: BudgetBucket | null;

  /**
   * A category line that also counts the rows of every descendant category no
   * closer line covers (INV-BUDGET-004, `budgetCategoryOwners`). Always false
   * on a transfer line.
   */
  @Column({ name: "include_subcategories", default: false })
  includeSubcategories: boolean;

  /**
   * The budget's float: no category, no transfer account, not income. Its
   * actual is the spending no other line of the budget counts
   * (docs/specs/budget-float-line.md, INV-BUDGET-005); at most one per budget
   * (INV-BUDGET-006).
   */
  @Column({ name: "is_float", default: false })
  isFloat: boolean;

  /**
   * The line's planned amount for individual months
   * (docs/specs/budget-monthly-plan.md). Loaded where the line's plan for a
   * month is read; `lineMonthAmount` is the one reader (INV-BUDGET-007).
   */
  @OneToMany(() => BudgetCategoryMonth, (m) => m.budgetCategory)
  monthAmounts?: BudgetCategoryMonth[];

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
