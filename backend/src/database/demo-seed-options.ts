import type { EntityManager } from "typeorm";
import { writeInvestmentCharges } from "../securities/investment-charge-lines";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import type { InvestmentCashPayeeInput } from "../securities/investment-cash-payee.util";
import type {
  DemoEmployeeGrantPlan,
  DemoOptionsPlan,
  DemoTradedCallPlan,
} from "./demo-seed-data/options";
import { demoRowStatus } from "./demo-seed-data/transactions";

/** A trade's cash side, as the demo seed's own writer takes it. */
export interface DemoCashLeg {
  date: string;
  amount: number;
  currencyCode: string;
  status: string;
  description: string;
  text: InvestmentCashPayeeInput;
}

export interface DemoOptionsDeps {
  /** Demo account keys to ids; an investment pair's cash side is `<key>_cash`. */
  accountMap: Map<string, string>;
  /** The demo securities' ids, by symbol. */
  securityIds: Map<string, string>;
  /**
   * Writes the cash row of a trade in the pair's cash account and moves its
   * balance (the demo seed service owns every balance write); returns its id,
   * or null when the pair has no cash account.
   */
  writeCashLeg: (
    manager: EntityManager,
    cashAccountId: string | null,
    leg: DemoCashLeg,
  ) => Promise<string | null>;
}

/** A `YYYY-MM-DD` as the local date `demoRowStatus` compares. */
function localDate(ymd: string): Date {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/**
 * The traded call: the OPTION security with its terms (no automatic price
 * updates: the demo's contract is invented and no provider quotes it), its
 * quotes, the holding of the open position, and the Buy to Open with its cash
 * row and its one fee line (INV-CHARGE-001).
 */
async function seedTradedCall(
  manager: EntityManager,
  userId: string,
  referenceDate: Date,
  call: DemoTradedCallPlan,
  deps: DemoOptionsDeps,
): Promise<boolean> {
  const accountId = deps.accountMap.get(call.accountKey);
  const underlyingId = deps.securityIds.get(call.underlyingSymbol);
  if (!accountId || !underlyingId) return false;

  const [security]: { id: string }[] = await manager.query(
    `INSERT INTO securities (
       user_id, symbol, name, security_type, exchange, currency_code,
       skip_price_updates, underlying_security_id, option_right, strike_price,
       expiration_date, contract_size
     ) VALUES ($1, $2, $3, 'OPTION', NULL, $4, true, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      userId,
      call.symbol,
      call.name,
      call.currency,
      underlyingId,
      call.right,
      call.strike,
      call.expirationDate,
      call.contractSize,
    ],
  );
  for (const price of call.prices) {
    await manager.query(
      `INSERT INTO security_prices (security_id, price_date, close_price, source)
       VALUES ($1, $2, $3, 'demo-seed')
       ON CONFLICT (security_id, price_date) DO NOTHING`,
      [security.id, price.date, price.close],
    );
  }
  await manager.query(
    `INSERT INTO holdings (account_id, security_id, quantity, average_cost)
     VALUES ($1, $2, $3, $4)`,
    [accountId, security.id, call.quantity, call.totalAmount / call.quantity],
  );

  const status = demoRowStatus(localDate(call.buyDate), referenceDate);
  const cashTxId = await deps.writeCashLeg(
    manager,
    deps.accountMap.get(`${call.accountKey}_cash`) ?? null,
    {
      date: call.buyDate,
      amount: -call.totalAmount,
      currencyCode: call.currency,
      status,
      description: call.description,
      text: {
        action: InvestmentAction.BUY_TO_OPEN,
        symbol: call.symbol,
        quantity: call.quantity,
        price: call.premium,
        totalAmount: call.totalAmount,
        currencyCode: call.currency,
      },
    },
  );
  const [row]: { id: string }[] = await manager.query(
    `INSERT INTO investment_transactions (
       user_id, account_id, security_id, action, transaction_date,
       quantity, price, commission, total_amount, description,
       transaction_id, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      userId,
      accountId,
      security.id,
      InvestmentAction.BUY_TO_OPEN,
      call.buyDate,
      call.quantity,
      call.premium,
      call.commission,
      call.totalAmount,
      call.description,
      cashTxId,
      status,
    ],
  );
  await writeInvestmentCharges(manager, userId, row.id, {
    commission: call.commission,
    lines: [
      {
        kind: InvestmentChargeKind.FEE,
        amount: call.commission,
        categoryId: null,
        memo: null,
        needsReview: false,
      },
    ],
  });
  return true;
}

/**
 * The employee grant, as `EmployeeOptionsService.createGrant` and `exercise`
 * write one (`docs/specs/stock-options.md` section 8): the EMPLOYEE_OPTION
 * security (contract size 1, no price updates of its own), the Grant row with
 * the strike as its price, one Vest row per tranche (future ones included),
 * and an exercise and hold: the Exercise (Employee Option) row on the grant
 * linked both ways to a BUY of the shares at the strike (`exercise_leg`),
 * whose cash row pays the strike and the commission and whose
 * `basis_adjustment` is the NSO spread. No holding for the grant (SO-4); the shares bought are counted in
 * the stock's own holding (`demoOptionSharesAcquired`).
 */
async function seedEmployeeGrant(
  manager: EntityManager,
  userId: string,
  referenceDate: Date,
  grant: DemoEmployeeGrantPlan,
  deps: DemoOptionsDeps,
): Promise<boolean> {
  const accountId = deps.accountMap.get(grant.accountKey);
  const underlyingId = deps.securityIds.get(grant.underlyingSymbol);
  if (!accountId || !underlyingId) return false;

  const [security]: { id: string }[] = await manager.query(
    `INSERT INTO securities (
       user_id, symbol, name, security_type, exchange, currency_code,
       skip_price_updates, underlying_security_id, strike_price,
       expiration_date, contract_size, grant_date, option_tax_kind
     ) VALUES ($1, $2, $3, 'EMPLOYEE_OPTION', NULL, $4, true, $5, $6, $7, 1, $8, $9)
     RETURNING id`,
    [
      userId,
      grant.symbol,
      grant.name,
      grant.currency,
      underlyingId,
      grant.strike,
      grant.expirationDate,
      grant.grantDate,
      grant.taxKind,
    ],
  );

  const writeEvent = async (
    action: InvestmentAction,
    date: string,
    quantity: number,
    price: number | null,
    linkedTransactionId: string | null,
    status: string,
  ): Promise<string> => {
    const [row]: { id: string }[] = await manager.query(
      `INSERT INTO investment_transactions (
         user_id, account_id, security_id, action, transaction_date,
         quantity, price, commission, total_amount, linked_transaction_id,
         status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, $8, $9)
       RETURNING id`,
      [
        userId,
        accountId,
        security.id,
        action,
        date,
        quantity,
        price,
        linkedTransactionId,
        status,
      ],
    );
    return row.id;
  };

  await writeEvent(
    InvestmentAction.OPTION_GRANT,
    grant.grantDate,
    grant.quantity,
    grant.strike,
    null,
    "UNRECONCILED",
  );
  for (const vest of grant.vests) {
    await writeEvent(
      InvestmentAction.OPTION_VEST,
      vest.date,
      vest.quantity,
      null,
      null,
      "UNRECONCILED",
    );
  }

  const exercise = grant.exercise;
  const status = demoRowStatus(localDate(exercise.date), referenceDate);
  const cashTxId = await deps.writeCashLeg(
    manager,
    deps.accountMap.get(`${grant.accountKey}_cash`) ?? null,
    {
      date: exercise.date,
      amount: -exercise.totalAmount,
      currencyCode: grant.currency,
      status,
      description: exercise.description,
      text: {
        action: InvestmentAction.BUY,
        symbol: grant.underlyingSymbol,
        quantity: exercise.units,
        price: grant.strike,
        totalAmount: exercise.totalAmount,
        currencyCode: grant.currency,
      },
    },
  );
  const [buy]: { id: string }[] = await manager.query(
    `INSERT INTO investment_transactions (
       user_id, account_id, security_id, action, transaction_date,
       quantity, price, commission, total_amount, description,
       transaction_id, status, basis_adjustment
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
      userId,
      accountId,
      underlyingId,
      InvestmentAction.BUY,
      exercise.date,
      exercise.units,
      grant.strike,
      exercise.commission,
      exercise.totalAmount,
      exercise.description,
      cashTxId,
      status,
      exercise.basisAdjustment,
    ],
  );
  await writeInvestmentCharges(manager, userId, buy.id, {
    commission: exercise.commission,
    lines: [
      {
        kind: InvestmentChargeKind.FEE,
        amount: exercise.commission,
        categoryId: null,
        memo: null,
        needsReview: false,
      },
    ],
  });
  const exerciseId = await writeEvent(
    InvestmentAction.OPTION_EXERCISE,
    exercise.date,
    exercise.units,
    grant.strike,
    buy.id,
    status,
  );
  await manager.query(
    `UPDATE investment_transactions
        SET linked_transaction_id = $1, exercise_leg = true
      WHERE id = $2 AND user_id = $3`,
    [exerciseId, buy.id, userId],
  );
  return true;
}

/**
 * The demo's traded call and employee grant, after the demo stocks they are
 * on. Returns which of the two were written: a part whose plan is null, or
 * whose account or underlying the demo lacks, is left out.
 */
export async function seedDemoOptions(
  manager: EntityManager,
  userId: string,
  referenceDate: Date,
  plan: DemoOptionsPlan,
  deps: DemoOptionsDeps,
): Promise<{ call: boolean; grant: boolean }> {
  const call = plan.call
    ? await seedTradedCall(manager, userId, referenceDate, plan.call, deps)
    : false;
  const grant = plan.grant
    ? await seedEmployeeGrant(manager, userId, referenceDate, plan.grant, deps)
    : false;
  return { call, grant };
}
