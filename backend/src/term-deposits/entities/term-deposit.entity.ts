import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { Account } from "../../accounts/entities/account.entity";
import { Security } from "../../securities/entities/security.entity";

// `database/schema.sql` holds the same values in CHECK constraints;
// `term-deposit.contract.spec.ts` compares the two.

/** How often the contract pays interest. */
export enum TermDepositPaymentFrequency {
  MONTHLY = "MONTHLY",
  QUARTERLY = "QUARTERLY",
  SEMI_ANNUAL = "SEMI_ANNUAL",
  ANNUAL = "ANNUAL",
  AT_MATURITY = "AT_MATURITY",
}

/** The day of the month a periodic payment falls on. */
export enum TermDepositPaymentDay {
  ISSUE_DAY = "ISSUE_DAY",
  MONTH_END = "MONTH_END",
}

/** How often the contract compounds. */
export enum TermDepositCompounding {
  NONE = "NONE",
  MONTHLY = "MONTHLY",
  QUARTERLY = "QUARTERLY",
  SEMI_ANNUAL = "SEMI_ANNUAL",
  ANNUAL = "ANNUAL",
}

/** How the contract counts days (docs/specs/term-deposits.md section 5). */
export enum TermDepositDayCount {
  ACTUAL_365_366 = "ACTUAL_365_366",
  ACTUAL_365 = "ACTUAL_365",
  ACTUAL_360 = "ACTUAL_360",
  THIRTY_360 = "THIRTY_360",
}

/** Percent. Above 100 because such rates exist where inflation is high. */
export const TERM_DEPOSIT_MAX_ANNUAL_RATE = 1000;

/** One term per security; an account may have several. */
export const TERM_DEPOSIT_SECURITY_UNIQUE = "uq_term_deposits_security";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

/** A DATE column read as `YYYY-MM-DD` text, never as an instant. */
const dateTransformer = {
  to: (value: string | null): string | null => value,
  from: (value: string | Date | null): string | null => {
    if (!value) return null;
    if (typeof value === "string") return value;
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  },
};

/**
 * One contractual term of a GIC or other term deposit
 * (`docs/specs/term-deposits.md` section 4). It belongs to a security or to an
 * account, never both, and names the term it renews.
 *
 * Every term is optional and null means it is not known. Nothing computed is
 * stored here: no status, no accrued interest, and no principal for a deposit
 * held as a security, whose ledger already has it.
 */
@Entity("term_deposits")
@Unique(TERM_DEPOSIT_SECURITY_UNIQUE, ["securityId"])
export class TermDeposit {
  @ApiProperty()
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @ApiProperty()
  @Index("idx_term_deposits_user")
  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ApiProperty({ type: String, nullable: true })
  @Column({ type: "uuid", name: "security_id", nullable: true })
  securityId: string | null;

  @ManyToOne(() => Security, { onDelete: "CASCADE" })
  @JoinColumn({ name: "security_id" })
  security?: Security | null;

  @ApiProperty({ type: String, nullable: true })
  @Index("idx_term_deposits_account")
  @Column({ type: "uuid", name: "account_id", nullable: true })
  accountId: string | null;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account | null;

  /** The term this one renews. */
  @ApiProperty({ type: String, nullable: true })
  @Index("idx_term_deposits_previous")
  @Column({ type: "uuid", name: "previous_id", nullable: true })
  previousId: string | null;

  @ManyToOne(() => TermDeposit, { onDelete: "SET NULL" })
  @JoinColumn({ name: "previous_id" })
  previous?: TermDeposit | null;

  @ApiProperty({ type: String, nullable: true })
  @Column({
    type: "varchar",
    length: 100,
    name: "contract_number",
    nullable: true,
  })
  contractNumber: string | null;

  /** The original contractual principal; only for a deposit held as an account. */
  @ApiProperty({ type: Number, nullable: true })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    nullable: true,
    transformer: numericTransformer,
  })
  principal: number | null;

  /**
   * The day the deposit was paid out or renewed; only for one held as an
   * account. Set by the person or by the renewal step, never worked out.
   */
  @ApiProperty({ type: String, nullable: true, example: "2026-09-24" })
  @Column({
    type: "date",
    name: "closed_on",
    nullable: true,
    transformer: dateTransformer,
  })
  closedOn: string | null;

  /** Percent: 3.3 is 3.3%. */
  @ApiProperty({ type: Number, nullable: true, example: 3.5 })
  @Column({
    type: "decimal",
    precision: 8,
    scale: 4,
    name: "annual_rate",
    nullable: true,
    transformer: numericTransformer,
  })
  annualRate: number | null;

  /** The first day that earns interest. */
  @ApiProperty({ type: String, nullable: true, example: "2025-09-24" })
  @Column({
    type: "date",
    name: "issue_date",
    nullable: true,
    transformer: dateTransformer,
  })
  issueDate: string | null;

  /** The day the deposit matures, which earns nothing. */
  @ApiProperty({ type: String, nullable: true, example: "2026-09-24" })
  @Column({
    type: "date",
    name: "maturity_date",
    nullable: true,
    transformer: dateTransformer,
  })
  maturityDate: string | null;

  @ApiProperty({ enum: TermDepositPaymentFrequency, nullable: true })
  @Column({
    type: "varchar",
    length: 12,
    name: "payment_frequency",
    nullable: true,
  })
  paymentFrequency: TermDepositPaymentFrequency | null;

  @ApiProperty({ enum: TermDepositPaymentDay, nullable: true })
  @Column({ type: "varchar", length: 10, name: "payment_day", nullable: true })
  paymentDay: TermDepositPaymentDay | null;

  @ApiProperty({ enum: TermDepositCompounding, nullable: true })
  @Column({ type: "varchar", length: 12, nullable: true })
  compounding: TermDepositCompounding | null;

  /** Null means the contract's day count is not stated. */
  @ApiProperty({ enum: TermDepositDayCount, nullable: true })
  @Column({ type: "varchar", length: 16, name: "day_count", nullable: true })
  dayCount: TermDepositDayCount | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
