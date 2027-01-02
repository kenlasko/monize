import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { Account } from "../../accounts/entities/account.entity";
import { Transaction } from "../../transactions/entities/transaction.entity";
// From the enum's own module, not transaction.entity: the entity import
// closes a require cycle that leaves the enum undefined at decoration time.
import { TransactionStatus } from "../../transactions/entities/transaction-status.enum";
import { TransactionSplit } from "../../transactions/entities/transaction-split.entity";
import { Security } from "./security.entity";
import { User } from "../../users/entities/user.entity";
import { BondInstrument } from "../../bonds/entities/bond-instrument.entity";
import { Category } from "../../categories/entities/category.entity";
import type {
  InvestmentCategoryRef,
  InvestmentChargeView,
} from "../investment-charge-lines";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

/**
 * The action vocabulary, including Microsoft Money's full distribution set
 * (issue #1149). Fifteen of these are refinements of a base action: they move
 * shares and cash exactly as their base does, and exist so the *kind* of
 * income survives into the register and future tax reporting instead of being
 * collapsed at import time.
 *
 * | Action | Base | Shares | Cash | Income kind |
 * |---|---|---|---|---|
 * | REINVEST_INTEREST | REINVEST | + | none | interest, reinvested |
 * | REINVEST_CAPITAL_GAIN_SHORT | REINVEST | + | none | short-term gain, reinvested |
 * | REINVEST_CAPITAL_GAIN_LONG | REINVEST | + | none | long-term gain, reinvested |
 * | CAPITAL_GAIN_SHORT | CAPITAL_GAIN | none | in | short-term gain distribution |
 * | CAPITAL_GAIN_LONG | CAPITAL_GAIN | none | in | long-term gain distribution |
 * | REDEEM | SELL | - | in | CD/bond redemption (accrued interest rides on a linked INTEREST companion) |
 * | CAPITAL_GAIN_MEDIUM | CAPITAL_GAIN | none | in | medium-term gain distribution |
 * | REINVEST_CAPITAL_GAIN_MEDIUM | REINVEST | + | none | medium-term gain, reinvested |
 * | MISC_INCOME | DIVIDEND | none | in | other income from the security |
 * | SHORT_SELL | SELL | - | in | a sale that may open a short position |
 * | BUY_TO_COVER | BUY | + | out | a purchase that closes a short position |
 * | BUY_TO_OPEN | BUY | + | out | a purchase of a traded call or put |
 * | SELL_TO_CLOSE | SELL | - | in | a sale of a held call or put |
 * | SELL_TO_OPEN | SELL (folds as SHORT_SELL) | - | in | writes a call or put: opens a short |
 * | BUY_TO_CLOSE | BUY (folds as BUY_TO_COVER) | + | out | closes a written call or put |
 *
 * Every financial fold normalizes through `baseInvestmentAction`
 * (`securities/investment-replay.util.ts`) so a refinement cannot behave
 * differently from its base by accident; only income-classification surfaces
 * read the raw value.
 *
 * RETURN_OF_CAPITAL (issue #1800) is a base action of its own, not a
 * refinement: its cash arrives like a DIVIDEND's, but it is not income -- it
 * pays back part of what the shares cost, so it reduces the position's cost
 * basis (`applyReturnOfCapital`), and only what exceeds the basis is a gain.
 * `docs/specs/return-of-capital.md` is the definition.
 *
 * MISC_EXPENSE and the four OPTION_* actions (issue #2975) are base actions
 * too: an "other expense" is money the security cost that is not a trade, so
 * its whole amount is its charge lines and it pays out of the cash account;
 * an option event records a grant, vest, exercise or expiry of an employee
 * stock option and moves neither cash nor shares. SHORT_SELL and BUY_TO_COVER
 * differ from their base only in the cost-basis fold, which holds a short
 * sale's proceeds as a credit until it is covered.
 * `docs/specs/money-investment-activities.md` is the definition.
 *
 * BUY_TO_OPEN, SELL_TO_CLOSE, SELL_TO_OPEN and BUY_TO_CLOSE (issue #3166) are
 * Money's traded option trades. A written option is a short position, so
 * SELL_TO_OPEN opens one as SHORT_SELL does (`SHORT_OPENING_ACTIONS`) and
 * BUY_TO_CLOSE covers it as BUY_TO_COVER does. EXPIRATION is a base action:
 * on an `OPTION` security only, it closes the whole position at zero (its
 * quantity is the units it closes, derived by the server), moves no cash and
 * realizes minus the basis of a long or the credit of a written position.
 * EXERCISE (a long option) and ASSIGNMENT (a written one) are base actions on
 * an `OPTION` security only: each closes units of the position (EXERCISE
 * subtracts them, ASSIGNMENT adds them back toward zero), moves no cash and
 * realizes nothing, and is linked (`linkedTransactionId`) to a plain BUY or
 * SELL of the underlying at the strike (`exerciseLeg`) that pays the cash and
 * carries the option's basis or credit in `basisAdjustment`.
 * `docs/specs/stock-options.md` is the definition.
 *
 * ADJUST_COST_BASIS (issue #3344) is a base action too: it changes what the
 * position cost by the signed `basisAdjustment` and moves no shares, no cash
 * and no income. `docs/specs/adjust-cost-basis.md` is the definition.
 */
export enum InvestmentAction {
  BUY = "BUY",
  SELL = "SELL",
  DIVIDEND = "DIVIDEND",
  INTEREST = "INTEREST",
  CAPITAL_GAIN = "CAPITAL_GAIN",
  SPLIT = "SPLIT",
  TRANSFER_IN = "TRANSFER_IN",
  TRANSFER_OUT = "TRANSFER_OUT",
  REINVEST = "REINVEST",
  ADD_SHARES = "ADD_SHARES",
  REMOVE_SHARES = "REMOVE_SHARES",
  REINVEST_INTEREST = "REINVEST_INTEREST",
  REINVEST_CAPITAL_GAIN_SHORT = "REINVEST_CAPITAL_GAIN_SHORT",
  REINVEST_CAPITAL_GAIN_LONG = "REINVEST_CAPITAL_GAIN_LONG",
  CAPITAL_GAIN_SHORT = "CAPITAL_GAIN_SHORT",
  CAPITAL_GAIN_LONG = "CAPITAL_GAIN_LONG",
  REDEEM = "REDEEM",
  RETURN_OF_CAPITAL = "RETURN_OF_CAPITAL",
  SHORT_SELL = "SHORT_SELL",
  BUY_TO_COVER = "BUY_TO_COVER",
  CAPITAL_GAIN_MEDIUM = "CAPITAL_GAIN_MEDIUM",
  REINVEST_CAPITAL_GAIN_MEDIUM = "REINVEST_CAPITAL_GAIN_MEDIUM",
  MISC_INCOME = "MISC_INCOME",
  MISC_EXPENSE = "MISC_EXPENSE",
  OPTION_GRANT = "OPTION_GRANT",
  OPTION_VEST = "OPTION_VEST",
  OPTION_EXERCISE = "OPTION_EXERCISE",
  OPTION_EXPIRE = "OPTION_EXPIRE",
  BUY_TO_OPEN = "BUY_TO_OPEN",
  SELL_TO_CLOSE = "SELL_TO_CLOSE",
  SELL_TO_OPEN = "SELL_TO_OPEN",
  BUY_TO_CLOSE = "BUY_TO_CLOSE",
  EXPIRATION = "EXPIRATION",
  EXERCISE = "EXERCISE",
  ASSIGNMENT = "ASSIGNMENT",
  ADJUST_COST_BASIS = "ADJUST_COST_BASIS",
}

@Entity("investment_transactions")
export class InvestmentTransaction {
  @ApiProperty()
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @ApiProperty()
  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: "user_id" })
  user?: User;

  @ApiProperty()
  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ApiProperty({ required: false })
  @Column({ type: "uuid", name: "transaction_id", nullable: true })
  transactionId: string | null;

  @ApiProperty({
    required: false,
    description:
      "When set, this investment transaction is embedded inside a split transaction; the split's amount is the cash impact and no separate linked cash transaction is created.",
  })
  @Column({ type: "uuid", name: "transaction_split_id", nullable: true })
  transactionSplitId: string | null;

  @ApiProperty({
    required: false,
    description:
      "When set, links the two legs of a security transfer (TRANSFER_OUT <-> TRANSFER_IN) or of an option exercise (EXERCISE or ASSIGNMENT <-> its stock BUY or SELL). Editing or deleting one leg cascades to the other.",
  })
  @Column({ type: "uuid", name: "linked_transaction_id", nullable: true })
  linkedTransactionId: string | null;

  @ApiProperty({ required: false })
  @Column({ type: "uuid", name: "security_id", nullable: true })
  securityId: string | null;

  @ApiProperty({
    required: false,
    description: "Account where funds come from (BUY) or go to (SELL)",
  })
  @Column({ type: "uuid", name: "funding_account_id", nullable: true })
  fundingAccountId: string | null;

  @ApiProperty({ enum: InvestmentAction })
  @Column({ type: "varchar", length: 50 })
  action: InvestmentAction;

  @ApiProperty()
  @Column({
    type: "date",
    name: "transaction_date",
    transformer: {
      from: (value: string | Date): string => {
        if (!value) return value as string;
        if (typeof value === "string") return value;
        const year = value.getFullYear();
        const month = String(value.getMonth() + 1).padStart(2, "0");
        const day = String(value.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
      },
      to: (value: string | Date): string | Date => value,
    },
  })
  transactionDate: string;

  @ApiProperty({ example: 100, description: "Number of shares" })
  @Column({
    type: "decimal",
    precision: 20,
    scale: 8,
    nullable: true,
    transformer: numericTransformer,
  })
  quantity: number | null;

  @ApiProperty({ example: 150.25, description: "Price per share" })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 10,
    nullable: true,
    transformer: numericTransformer,
  })
  price: number | null;

  @ApiProperty({ example: 9.99, description: "Commission or fee" })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    default: 0,
    transformer: numericTransformer,
  })
  commission: number;

  @ApiProperty({
    example: 15035.99,
    description: "Total amount of transaction in the security's currency",
  })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "total_amount",
    transformer: numericTransformer,
  })
  totalAmount: number;

  @ApiProperty({
    example: 1.365,
    description:
      "Exchange rate used to convert the total amount from the security's currency into the cash account's currency. Defaults to 1 when both currencies match.",
  })
  @Column({
    type: "decimal",
    precision: 20,
    scale: 10,
    name: "exchange_rate",
    default: 1,
    transformer: {
      to: (value: number | null | undefined): number =>
        value === null || value === undefined ? 1 : value,
      from: (value: string | null): number =>
        value === null ? 1 : Number(value),
    },
  })
  exchangeRate: number;

  @ApiProperty({ required: false })
  @Column({ type: "text", nullable: true })
  description: string | null;

  /**
   * On a stock leg (`exerciseLeg`, a BUY or SELL an exercise wrote): the
   * option's basis (long) or credit (written) relieved for those units, in
   * the row's currency, signed per `docs/specs/stock-options.md` section 6.3.
   * Added to a purchase's acquisition cost or a sale's proceeds; it moves no
   * cash. Derived by the server (SO-6), never accepted from a request. Null
   * on a stock leg means the option's basis is unknown, so the leg's basis or
   * proceeds is unknown (`exerciseBasisAdjustment`).
   *
   * On an ADJUST_COST_BASIS: the signed change of the position's cost, in the
   * security's currency, never null or zero (`applyBasisAdjustment`,
   * `docs/specs/adjust-cost-basis.md`). The one row whose value a request
   * states. Every other row leaves it null and reads none.
   */
  @ApiProperty({ required: false, nullable: true, example: 350.65 })
  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "basis_adjustment",
    nullable: true,
    transformer: numericTransformer,
  })
  basisAdjustment: number | null;

  /**
   * A leg an option exercise or assignment wrote beside its option leg: the
   * BUY or SELL of the underlying linked to an EXERCISE, ASSIGNMENT or
   * OPTION_EXERCISE, or the sell-to-cover MISC_EXPENSE linked to an
   * OPTION_EXERCISE (`docs/specs/stock-options.md` sections 6.3 and 8). It,
   * not the link, decides a stock leg (`isExerciseStockLeg`): an import also
   * links a BUY or SELL to its accrued-interest INTEREST companion, whose
   * NULL `basisAdjustment` means none. Set by the server, never by a request.
   */
  @ApiProperty({ required: false, example: false })
  @Column({ type: "boolean", name: "exercise_leg", default: false })
  exerciseLeg: boolean;

  /**
   * The currency `price` was in before the security moved to another one,
   * written by the edit, undo or redo that changes the security's currency
   * (`recordTradePriceCurrency`), never by a request. Null means no such
   * change since the price was entered (INV-PRICE-001).
   */
  @ApiProperty({ required: false, nullable: true, example: "USD" })
  @Column({
    type: "varchar",
    length: 3,
    name: "recorded_price_currency",
    nullable: true,
  })
  recordedPriceCurrency: string | null;

  // Same enum as transactions.status, never forked. A VOID investment row
  // moves no shares and no cash, and its linked cash transaction shares the
  // VOID boundary with it. Spec: docs/specs/investment-transaction-status.md.
  @ApiProperty({ enum: TransactionStatus })
  @Column({
    type: "varchar",
    length: 20,
    default: TransactionStatus.UNRECONCILED,
  })
  status: TransactionStatus;

  @ApiProperty({
    nullable: true,
    format: "uuid",
    description:
      "The bond series (bond instrument) a share-moving row of a program-linked security acts on. " +
      "An acquisition's is given or inferred from the date; a removal's is optional. Null otherwise.",
  })
  @Column({ type: "uuid", nullable: true, name: "bond_instrument_id" })
  bondInstrumentId: string | null;

  // Declared so the integration schema, built from the entities, carries the
  // `fk_investment_transactions_bond_instrument ... ON DELETE RESTRICT` of the
  // migration. Never loaded; `bondInstrumentId` is what the code reads and writes.
  @ManyToOne(() => BondInstrument, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({
    name: "bond_instrument_id",
    foreignKeyConstraintName: "fk_investment_transactions_bond_instrument",
  })
  bondInstrument?: BondInstrument | null;

  /**
   * The Income category a distribution's gross is reported under
   * (`docs/specs/investment-charges.md` section 2.2). Only an action that
   * records income holds one (`actionTakesIncomeCategory`).
   */
  @ApiProperty({ required: false, nullable: true, format: "uuid" })
  @Column({ type: "uuid", nullable: true, name: "income_category_id" })
  incomeCategoryId: string | null;

  // Declared so the integration schema, built from the entities, carries the
  // foreign key and its ON DELETE SET NULL. Never loaded: `save()` re-derives
  // a foreign key from a loaded relation, so the name the response carries is
  // the plain `incomeCategory` below, stamped by `attachInvestmentCharges`.
  @ManyToOne(() => Category, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "income_category_id" })
  incomeCategoryRelation?: Category | null;

  @ManyToOne(() => Account)
  @JoinColumn({ name: "account_id" })
  account: Account;

  @ManyToOne(() => Transaction, { nullable: true })
  @JoinColumn({ name: "transaction_id" })
  transaction: Transaction;

  @OneToOne(() => TransactionSplit, { nullable: true, onDelete: "CASCADE" })
  @JoinColumn({ name: "transaction_split_id" })
  transactionSplit: TransactionSplit | null;

  @ManyToOne(() => Security, { nullable: true })
  @JoinColumn({ name: "security_id" })
  security: Security;

  @ManyToOne(() => Account, { nullable: true })
  @JoinColumn({ name: "funding_account_id" })
  fundingAccount: Account | null;

  @ApiProperty()
  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @ApiProperty()
  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  /**
   * Accrued interest paid out with a redemption, read from the linked INTEREST
   * companion row. Not a column: the interest is stored as its own investment
   * transaction so it is income to every report without a special case, and
   * this field is the redemption's view of it. `0` when there is no companion.
   * Spec: docs/specs/redemption-accrued-interest.md.
   */
  @ApiProperty({ required: false, example: 87.5 })
  accruedInterest?: number;

  /**
   * The row's charge lines, in line order, each with its category's name. Not
   * a relation: the lines are written through `writeInvestmentCharges` alone,
   * and `attachInvestmentCharges` stamps them on every row a path returns.
   * `commission` is their sum (INV-CHARGE-001).
   */
  @ApiProperty({ required: false, isArray: true })
  charges?: InvestmentChargeView[];

  /** The income category's name beside `incomeCategoryId`; null when it has none. */
  @ApiProperty({ required: false, nullable: true })
  incomeCategory?: InvestmentCategoryRef | null;

  /**
   * What a cash distribution paid before its charges, `totalAmount +
   * commission`, so no client re-derives it. `null` for every other action:
   * not applicable (INV-CHARGE-002).
   */
  @ApiProperty({ required: false, nullable: true, example: 10 })
  grossAmount?: number | null;

  /**
   * The unit each money field above is in, stamped on the row by
   * `attachInvestmentRowCurrencies` so no consumer has to infer it from the
   * account it is filed under. Not columns: they are derived from the loaded
   * `security`, `account` and `fundingAccount` relations, and are absent on a
   * response whose path does not load them -- absent means no information.
   * `investment-transaction-currencies.util.ts` holds the derivation.
   */
  @ApiProperty({ required: false, example: "EUR" })
  amountCurrencyCode?: string | null;

  @ApiProperty({ required: false, example: "EUR" })
  priceCurrencyCode?: string | null;

  @ApiProperty({ required: false, example: "EUR" })
  commissionCurrencyCode?: string | null;

  @ApiProperty({ required: false, example: "PLN" })
  settlementCurrencyCode?: string | null;

  /**
   * Virtual (not a column): the account an embedded row's cash settles in, its
   * split's own (`split-parent-account.util.ts`). Absent on a row that is in no
   * split and on a response whose path does not load it.
   */
  @ApiProperty({ required: false })
  splitParentAccount?: { id: string; currencyCode: string } | null;
}
