import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { Category } from "../../categories/entities/category.entity";
import { User } from "../../users/entities/user.entity";
import { InvestmentChargeKind } from "../../securities/entities/investment-transaction-charge.entity";
import { ScheduledTransaction } from "./scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "./scheduled-transaction-split.entity";

const numericTransformer = {
  to: (value: number): number => value,
  from: (value: string | null): number => Number(value ?? 0),
};

/**
 * One fee or tax a scheduled investment trade posts
 * (`docs/specs/investment-charges.md` section 2.4): the template of a charge
 * line. The schedule's `investmentCommission` is the sum of its template lines,
 * and a scheduled split's investment line's `investmentCommission` the sum of
 * the lines carrying its id; `scheduled-investment-charges.ts` is the one file
 * that writes them (`writeScheduledInvestmentCharges`,
 * `writeScheduledSplitCharges`).
 */
@Entity("scheduled_investment_charges")
export class ScheduledInvestmentCharge {
  @ApiProperty()
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index("idx_scheduled_investment_charges_user")
  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Index("idx_scheduled_investment_charges_scheduled")
  @Column({ type: "uuid", name: "scheduled_transaction_id" })
  scheduledTransactionId: string;

  // One-sided on purpose: the schedule's `investmentCharges` is a plain
  // property stamped by `attachScheduledInvestmentCharges`, not a relation.
  @ManyToOne(() => ScheduledTransaction, { onDelete: "CASCADE" })
  @JoinColumn({ name: "scheduled_transaction_id" })
  scheduledTransaction?: ScheduledTransaction;

  /** Set for an investment line of a scheduled split; null for the schedule's own trade. */
  @Column({
    type: "uuid",
    name: "scheduled_transaction_split_id",
    nullable: true,
  })
  scheduledTransactionSplitId: string | null;

  @ManyToOne(() => ScheduledTransactionSplit, {
    nullable: true,
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "scheduled_transaction_split_id" })
  scheduledTransactionSplit?: ScheduledTransactionSplit | null;

  @ApiProperty({ enum: InvestmentChargeKind })
  @Column({ type: "varchar", length: 10 })
  kind: InvestmentChargeKind;

  @ApiProperty({
    example: 4.95,
    description: "In the security's currency, as the commission is",
  })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    transformer: numericTransformer,
  })
  amount: number;

  @ApiProperty({ required: false, nullable: true, format: "uuid" })
  @Index("idx_scheduled_investment_charges_category")
  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "category_id" })
  category?: Category | null;

  @ApiProperty({ required: false, nullable: true })
  @Column({ type: "varchar", length: 255, nullable: true })
  memo: string | null;

  @ApiProperty()
  @Column({ type: "integer", name: "sort_order", default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
