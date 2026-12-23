import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  ManyToMany,
  JoinColumn,
  JoinTable,
} from "typeorm";
import { ScheduledTransaction } from "./scheduled-transaction.entity";
import { Category } from "../../categories/entities/category.entity";
import { Account } from "../../accounts/entities/account.entity";
import { Tag } from "../../tags/entities/tag.entity";
import { Security } from "../../securities/entities/security.entity";
import { InvestmentAction } from "../../securities/entities/investment-transaction.entity";
import { SplitKind } from "../../transactions/entities/split-kind.enum";
import type { ScheduledInvestmentChargeView } from "../scheduled-investment-charges";

@Entity("scheduled_transaction_splits")
export class ScheduledTransactionSplit {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "scheduled_transaction_id" })
  scheduledTransactionId: string;

  @ManyToOne(() => ScheduledTransaction, (st) => st.splits, {
    onDelete: "CASCADE",
  })
  @JoinColumn({ name: "scheduled_transaction_id" })
  scheduledTransaction: ScheduledTransaction;

  @Column({ type: "varchar", length: 20, default: SplitKind.CATEGORY })
  kind: SplitKind;

  @Column({ type: "uuid", name: "category_id", nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "category_id" })
  category: Category | null;

  @Column({ type: "uuid", name: "transfer_account_id", nullable: true })
  transferAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true, onDelete: "CASCADE" })
  @JoinColumn({ name: "transfer_account_id" })
  transferAccount: Account | null;

  @Column({ type: "decimal", precision: 24, scale: 8 })
  amount: number;

  @Column({ type: "text", nullable: true })
  memo: string | null;

  // Investment-split fields (populated when kind === SplitKind.INVESTMENT)

  @Column({
    type: "varchar",
    length: 50,
    name: "investment_action",
    nullable: true,
  })
  investmentAction: InvestmentAction | null;

  @Column({ type: "uuid", name: "investment_security_id", nullable: true })
  investmentSecurityId: string | null;

  @ManyToOne(() => Security, { nullable: true })
  @JoinColumn({ name: "investment_security_id" })
  investmentSecurity: Security | null;

  // The brokerage account the line trades in; null means the brokerage half
  // linked to the schedule's own investment cash account
  // (`split-line-brokerage.ts`).
  @Column({
    type: "uuid",
    name: "investment_brokerage_account_id",
    nullable: true,
  })
  investmentBrokerageAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "investment_brokerage_account_id" })
  investmentBrokerageAccount?: Account | null;

  @Column({
    type: "decimal",
    precision: 20,
    scale: 8,
    name: "investment_quantity",
    nullable: true,
  })
  investmentQuantity: number | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 10,
    name: "investment_price",
    nullable: true,
  })
  investmentPrice: number | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "investment_commission",
    nullable: true,
  })
  investmentCommission: number | null;

  @Column({
    type: "decimal",
    precision: 20,
    scale: 10,
    name: "investment_exchange_rate",
    nullable: true,
  })
  investmentExchangeRate: number | null;

  // Currency pair the stored `investmentExchangeRate` was resolved for (issue
  // #1167); see the matching fields on ScheduledTransaction.
  @Column({
    type: "varchar",
    length: 3,
    name: "investment_exchange_rate_from_currency",
    nullable: true,
  })
  investmentExchangeRateFromCurrency: string | null;

  @Column({
    type: "varchar",
    length: 3,
    name: "investment_exchange_rate_to_currency",
    nullable: true,
  })
  investmentExchangeRateToCurrency: string | null;

  // The Income category an investment line's gross is reported under once
  // posted (`docs/specs/investment-charges.md` section 2.4). Stored for the
  // split line's own writer; see the matching field on ScheduledTransaction.
  @Column({
    type: "uuid",
    name: "investment_income_category_id",
    nullable: true,
  })
  investmentIncomeCategoryId: string | null;

  @ManyToOne(() => Category, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "investment_income_category_id" })
  investmentIncomeCategoryRelation?: Category | null;

  /**
   * An investment line's template charge lines, stamped by
   * `attachScheduledInvestmentCharges`; not a relation. `investmentCommission`
   * is their sum.
   */
  investmentCharges?: ScheduledInvestmentChargeView[];

  /** The income category's name beside its id; null when it has none. */
  investmentIncomeCategory?: { id: string; name: string } | null;

  @ManyToMany(() => Tag)
  @JoinTable({
    name: "scheduled_transaction_split_tags",
    joinColumn: {
      name: "scheduled_transaction_split_id",
      referencedColumnName: "id",
    },
    inverseJoinColumn: { name: "tag_id", referencedColumnName: "id" },
  })
  tags: Tag[];

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;
}
