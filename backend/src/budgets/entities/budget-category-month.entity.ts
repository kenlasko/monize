import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Check,
} from "typeorm";
import { BudgetCategory } from "./budget-category.entity";

const decimalTransformer = {
  from: (value: string | null): number | null => {
    if (value === null || value === undefined) return null;
    return parseFloat(value);
  },
  to: (value: number | null): number | null => value,
};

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

/**
 * A budget line's planned amount for one calendar month, in the budget's
 * currency (docs/specs/budget-monthly-plan.md). A month with no row plans the
 * line's own `amount`; `lineMonthAmount` is the one reader (INV-BUDGET-007).
 */
@Entity("budget_category_months")
// Declared here as well as in the migration, because the database-backed
// suites build their schema from the entities.
@Unique("uq_budget_category_months_line_month", ["budgetCategoryId", "month"])
@Check("chk_budget_category_months_first_day", "EXTRACT(DAY FROM month) = 1")
@Check(
  "chk_budget_category_months_amount",
  "amount >= 0 AND amount <= 999999999999",
)
export class BudgetCategoryMonth {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "budget_category_id" })
  budgetCategoryId: string;

  @ManyToOne(() => BudgetCategory, (bc) => bc.monthAmounts, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "budget_category_id" })
  budgetCategory?: BudgetCategory;

  /** The first day of the month, `YYYY-MM-01`. */
  @Column({ type: "date", transformer: dateTransformer })
  month: string;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    transformer: decimalTransformer,
  })
  amount: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
