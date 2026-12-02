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
import { InvestmentTransaction } from "./investment-transaction.entity";

const numericTransformer = {
  to: (value: number): number => value,
  from: (value: string | null): number => Number(value ?? 0),
};

/** What a charge line is. A label for the reader; it never changes the arithmetic. */
export enum InvestmentChargeKind {
  FEE = "FEE",
  TAX = "TAX",
}

/**
 * One fee or tax of an investment transaction
 * (`docs/specs/investment-charges.md` section 2.1). The row's `commission` is
 * the sum of its lines (INV-CHARGE-001); `writeInvestmentCharges`
 * (`investment-charge-lines.ts`) is the one function that writes either.
 */
@Entity("investment_transaction_charges")
export class InvestmentTransactionCharge {
  @ApiProperty()
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index("idx_investment_transaction_charges_user")
  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @ApiProperty()
  @Index("idx_investment_transaction_charges_transaction")
  @Column({ type: "uuid", name: "investment_transaction_id" })
  investmentTransactionId: string;

  // One-sided on purpose: the transaction's `charges` is a plain property
  // stamped by `attachInvestmentCharges`, not a relation.
  @ManyToOne(() => InvestmentTransaction, { onDelete: "CASCADE" })
  @JoinColumn({ name: "investment_transaction_id" })
  investmentTransaction?: InvestmentTransaction;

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
  @Index("idx_investment_transaction_charges_category")
  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @ApiProperty({ required: false, nullable: true })
  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "category_id" })
  category?: Category | null;

  @ApiProperty({ required: false, nullable: true })
  @Column({ type: "varchar", length: 255, nullable: true })
  memo: string | null;

  @ApiProperty()
  @Column({ type: "integer", name: "sort_order", default: 0 })
  sortOrder: number;

  @ApiProperty({
    description:
      "Set by the migration on a distribution's charge whose source could not be determined; cleared by the next write that states the row's charge lines.",
  })
  @Column({ type: "boolean", name: "needs_review", default: false })
  needsReview: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
