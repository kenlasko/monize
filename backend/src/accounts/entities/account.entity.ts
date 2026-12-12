import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from "typeorm";
import { Transaction } from "../../transactions/entities/transaction.entity";
import { Category } from "../../categories/entities/category.entity";
import { Payee } from "../../payees/entities/payee.entity";
import { ScheduledTransaction } from "../../scheduled-transactions/entities/scheduled-transaction.entity";
import { User } from "../../users/entities/user.entity";
import { Institution } from "../../institutions/entities/institution.entity";
import { TransactionRule } from "../../transaction-rules/transaction-rule.entity";
import { MortgageType, PrepaymentMode } from "../mortgage-type.util";

export enum AccountType {
  CHEQUING = "CHEQUING",
  SAVINGS = "SAVINGS",
  CREDIT_CARD = "CREDIT_CARD",
  LOAN = "LOAN",
  MORTGAGE = "MORTGAGE",
  INVESTMENT = "INVESTMENT",
  CASH = "CASH",
  LINE_OF_CREDIT = "LINE_OF_CREDIT",
  ASSET = "ASSET",
  OTHER = "OTHER",
  CRYPTO = "CRYPTO",
}

export enum AccountSubType {
  INVESTMENT_CASH = "INVESTMENT_CASH",
  INVESTMENT_BROKERAGE = "INVESTMENT_BROKERAGE",
}

/** How a loan/mortgage's interest is recorded, for rate detection. */
export const INTEREST_BOOKING_MODES = ["AUTO", "SPLIT", "SEPARATE"] as const;
export type InterestBookingMode = (typeof INTEREST_BOOKING_MODES)[number];

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

@Entity("accounts")
export class Account {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({
    type: "enum",
    enum: AccountType,
    name: "account_type",
  })
  accountType: AccountType;

  @Column()
  name: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({ name: "currency_code", length: 3 })
  currencyCode: string;

  @Column({
    type: "varchar",
    name: "account_number",
    length: 100,
    nullable: true,
  })
  accountNumber: string | null;

  // Legacy free-text institution name. Superseded by the structured
  // institution relation below; retained so historical values are not lost.
  @Column({ type: "varchar", length: 255, nullable: true })
  institution: string | null;

  @Column({ type: "uuid", name: "institution_id", nullable: true })
  institutionId: string | null;

  @ManyToOne(() => Institution, { nullable: true })
  @JoinColumn({ name: "institution_id" })
  institutionRef: Institution | null;

  // A Lucide icon name the person picked; drawn in place of the institution's
  // logo wherever the account is shown. NULL keeps the institution's mark.
  @Column({ type: "varchar", length: 50, nullable: true })
  icon: string | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "opening_balance",
    default: 0,
    transformer: numericTransformer,
  })
  openingBalance: number;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "current_balance",
    default: 0,
    transformer: numericTransformer,
  })
  currentBalance: number;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "credit_limit",
    nullable: true,
    transformer: numericTransformer,
  })
  creditLimit: number | null;

  @Column({
    type: "decimal",
    precision: 8,
    scale: 4,
    name: "interest_rate",
    nullable: true,
    transformer: numericTransformer,
  })
  interestRate: number | null;

  // Credit card statement fields
  @Column({ type: "integer", name: "statement_due_day", nullable: true })
  statementDueDay: number | null;

  @Column({ type: "integer", name: "statement_settlement_day", nullable: true })
  statementSettlementDay: number | null;

  @Column({ name: "is_closed", default: false })
  isClosed: boolean;

  @Column({ type: "date", name: "closed_date", nullable: true })
  closedDate: string | null;

  // Balance-threshold alerts (docs/specs/balance-threshold-notifications.md).
  @Column({
    type: "numeric",
    name: "low_balance_threshold",
    precision: 24,
    scale: 8,
    nullable: true,
    transformer: numericTransformer,
  })
  lowBalanceThreshold: number | null;

  @Column({
    type: "numeric",
    name: "high_balance_threshold",
    precision: 24,
    scale: 8,
    nullable: true,
    transformer: numericTransformer,
  })
  highBalanceThreshold: number | null;

  @Column({ name: "low_alert_armed", default: false })
  lowAlertArmed: boolean;

  @Column({ name: "high_alert_armed", default: false })
  highAlertArmed: boolean;

  @Column({ name: "is_favourite", default: false })
  isFavourite: boolean;

  @Column({ type: "integer", name: "favourite_sort_order", default: 0 })
  favouriteSortOrder: number;

  @Column({ name: "exclude_from_net_worth", default: false })
  excludeFromNetWorth: boolean;

  /**
   * An RRSP, IRA, HSA or similar: the Tax Summary counts a DEDUCTIBLE or
   * CREDIT transfer only into one, never out of one (CT-7, INV-TAXSUM-001).
   */
  @Column({ name: "is_tax_advantaged", default: false })
  isTaxAdvantaged: boolean;

  @Column({
    type: "varchar",
    length: 30,
    name: "managed_purpose",
    nullable: true,
  })
  managedPurpose: "SHARED_SETTLEMENT" | null;

  @Column({ type: "uuid", name: "shared_expense_group_id", nullable: true })
  sharedExpenseGroupId: string | null;

  @Column({
    type: "varchar",
    length: 50,
    name: "account_sub_type",
    nullable: true,
  })
  accountSubType: AccountSubType | null;

  @Column({ type: "uuid", name: "linked_account_id", nullable: true })
  linkedAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "linked_account_id" })
  linkedAccount: Account | null;

  // Loan-specific fields
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "payment_amount",
    nullable: true,
    transformer: numericTransformer,
  })
  paymentAmount: number | null;

  // The standing extra-principal instruction inside paymentAmount. Durable
  // configured source for the recalculation after each posting -- the template
  // split alone ratchets, because a clamp written for one installment becomes
  // the configured value on the next pass (review #1131).
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "extra_payment_amount",
    nullable: true,
    transformer: numericTransformer,
  })
  extraPaymentAmount: number | null;

  @Column({
    type: "varchar",
    length: 20,
    name: "payment_frequency",
    nullable: true,
  })
  paymentFrequency: string | null;

  @Column({ type: "date", name: "payment_start_date", nullable: true })
  paymentStartDate: string | null;

  @Column({ type: "uuid", name: "source_account_id", nullable: true })
  sourceAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "source_account_id" })
  sourceAccount: Account | null;

  @Column({ type: "uuid", name: "principal_category_id", nullable: true })
  principalCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true })
  @JoinColumn({ name: "principal_category_id" })
  principalCategory: Category | null;

  @Column({ type: "uuid", name: "interest_category_id", nullable: true })
  interestCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true })
  @JoinColumn({ name: "interest_category_id" })
  interestCategory: Category | null;

  // How the loan's interest is recorded, so rate detection reads it correctly:
  //   'AUTO'     -- a categorized split leg of the payment when present, else a
  //                 separate expense in the interest category (principal
  //                 transfers are never counted as interest);
  //   'SPLIT'    -- interest is only ever a categorized split leg of the payment;
  //   'SEPARATE' -- interest is a standalone expense in the interest category,
  //                 with principal booked as a transfer to the loan.
  // Optional, per-loan; defaults to AUTO (universal).
  @Column({
    type: "varchar",
    length: 16,
    name: "interest_booking_mode",
    default: "AUTO",
  })
  interestBookingMode: InterestBookingMode;

  // Category the user tags standalone overpayments (extra principal) with, so
  // the loan schedule can tell an overpayment apart from a regular installment
  // (overpayments are 100% principal). Optional, per-loan setting.
  @Column({ type: "uuid", name: "overpayment_category_id", nullable: true })
  overpaymentCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true })
  @JoinColumn({ name: "overpayment_category_id" })
  overpaymentCategory: Category | null;

  // Free-text the user tags standalone overpayments with in a transaction memo
  // (its description, the linked source transaction's memo, or a split memo).
  // A case-insensitive substring match flags the payment as 100% principal,
  // usable on its own or alongside the overpayment category. Optional, per-loan.
  @Column({
    type: "varchar",
    length: 255,
    name: "overpayment_memo",
    nullable: true,
  })
  overpaymentMemo: string | null;

  // Payee whose payments count as standalone overpayments (extra principal),
  // usable on its own or alongside the overpayment category / memo. Optional,
  // per-loan setting.
  @Column({ type: "uuid", name: "overpayment_payee_id", nullable: true })
  overpaymentPayeeId: string | null;

  @ManyToOne(() => Payee, { nullable: true })
  @JoinColumn({ name: "overpayment_payee_id" })
  overpaymentPayee: Payee | null;

  // Foreign-transaction fee: the bank's foreign-currency conversion fee, applied
  // as a percentage of a foreign-entered transaction's converted amount and
  // folded into the account-currency amount. Optional, per-account.
  @Column({
    type: "decimal",
    precision: 8,
    scale: 4,
    name: "fx_fee_percent",
    nullable: true,
    transformer: numericTransformer,
  })
  fxFeePercent: number | null;

  // Asset-specific fields
  @Column({ type: "uuid", name: "asset_category_id", nullable: true })
  assetCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true })
  @JoinColumn({ name: "asset_category_id" })
  assetCategory: Category | null;

  @Column({ type: "date", name: "date_acquired", nullable: true })
  dateAcquired: string | null;

  // Links an asset/other account to its financing loan or mortgage so the
  // detail page can show equity (asset value minus the loan balance).
  @Column({ type: "uuid", name: "linked_loan_account_id", nullable: true })
  linkedLoanAccountId: string | null;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "linked_loan_account_id" })
  linkedLoanAccount: Account | null;

  // Mortgage-specific fields
  // Read only on a MORTGAGE; every other account carries the default, the
  // annuity engine a plain LOAN uses. Read it through `mortgageTypeOf`.
  @Column({
    type: "varchar",
    length: 20,
    name: "mortgage_type",
    default: "ANNUITY",
  })
  mortgageType: MortgageType;

  // What an extra repayment does to a LINEAR mortgage's constant principal;
  // null reads as SHORTEN_TERM, and the column is null on every other type.
  @Column({
    type: "varchar",
    length: 20,
    name: "prepayment_mode",
    nullable: true,
  })
  prepaymentMode: PrepaymentMode | null;

  @Column({ type: "integer", name: "term_months", nullable: true })
  termMonths: number | null;

  @Column({ type: "date", name: "term_end_date", nullable: true })
  termEndDate: string | null;

  @Column({ type: "integer", name: "amortization_months", nullable: true })
  amortizationMonths: number | null;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "original_principal",
    nullable: true,
    transformer: numericTransformer,
  })
  originalPrincipal: number | null;

  @Column({ type: "uuid", name: "scheduled_transaction_id", nullable: true })
  scheduledTransactionId: string | null;

  @ManyToOne(() => ScheduledTransaction, { nullable: true })
  @JoinColumn({ name: "scheduled_transaction_id" })
  scheduledTransaction: ScheduledTransaction | null;

  // The rule a loan's "Payment matching" created (docs/specs/
  // loan-installment-settlement.md 5.4). A pointer for the UI only: the
  // planner reads the rule's action, never this column.
  @Column({ type: "uuid", name: "payment_matching_rule_id", nullable: true })
  paymentMatchingRuleId: string | null;

  @ManyToOne(() => TransactionRule, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "payment_matching_rule_id" })
  paymentMatchingRule?: TransactionRule | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: "user_id" })
  user?: User;

  @OneToMany(() => Transaction, (transaction) => transaction.account)
  transactions: Transaction[];
}
