import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from "typeorm";
import { Budget } from "./budget.entity";
import { BudgetPeriodCategory } from "./budget-period-category.entity";
import { BudgetPeriodBucket } from "./budget-period-bucket.entity";

export enum PeriodStatus {
  OPEN = "OPEN",
  CLOSED = "CLOSED",
  PROJECTED = "PROJECTED",
}

const dateTransformer = {
  from: (value: string | Date): string => {
    if (!value) return value as string;
    if (typeof value === "string") return value;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  },
  to: (value: string | Date) => value,
};

@Entity("budget_periods")
export class BudgetPeriod {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "budget_id" })
  budgetId: string;

  @ManyToOne(() => Budget, (budget) => budget.periods)
  @JoinColumn({ name: "budget_id" })
  budget: Budget;

  @Column({
    type: "date",
    name: "period_start",
    transformer: dateTransformer,
  })
  periodStart: string;

  @Column({
    type: "date",
    name: "period_end",
    transformer: dateTransformer,
  })
  periodEnd: string;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "actual_income",
    default: 0,
  })
  actualIncome: number;

  /**
   * The Transfer Funding part of `actualIncome` (Total Budget Funding),
   * frozen at the close: transfer income lines, income lines on a Transfer
   * category and the `transfersInAsIncome` figure. `null` on a period closed
   * before it was recorded, whose split is unknown
   * (docs/specs/transfer-categories.md sections 6.6 and 10).
   */
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "transfer_funding",
    nullable: true,
  })
  transferFunding?: number | null;

  /**
   * Not a column: Actual Income, `actualIncome` less `transferFunding`, set
   * by every read of a period (`periodCategoryIncome`). `null` whenever
   * `transferFunding` is.
   */
  categoryIncome?: number | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "actual_expenses",
    default: 0,
  })
  actualExpenses: number;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "total_budgeted",
    default: 0,
  })
  totalBudgeted: number;

  @Column({
    type: "varchar",
    length: 20,
    default: PeriodStatus.OPEN,
  })
  status: PeriodStatus;

  /**
   * The budget's settings as this period was closed with them
   * (`BudgetCloseSettings`), which a recalculation reads
   * (docs/specs/budget-closed-period-recalculation.md). `null` while open and
   * for a period closed before they were saved. Read only through
   * `parseCloseSettings`: a restored backup can hold anything here. Not
   * selected by default, so no period read carries it to a client.
   */
  @Column({
    type: "jsonb",
    name: "close_settings",
    nullable: true,
    select: false,
  })
  closeSettings?: unknown;

  @OneToMany(() => BudgetPeriodCategory, (bpc) => bpc.budgetPeriod)
  periodCategories: BudgetPeriodCategory[];

  @OneToMany(() => BudgetPeriodBucket, (bpb) => bpb.budgetPeriod)
  periodBuckets?: BudgetPeriodBucket[];

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
