import { DataSource } from "typeorm";

/**
 * The two constraint triggers of INV-CHARGE-001.
 *
 * `database/migrations/20261201213205_investment_charges.sql` defined the
 * function `assert_investment_commission_is_charge_sum()` and installed no
 * trigger that calls it, because a pod of the release before it writes a
 * commission without a line. The release after it installs them, with exactly
 * the statements below
 * (`database/migrations/20261208033446_investment_commission_check_triggers.sql`,
 * and `database/schema.sql`).
 *
 * The integration harness builds its schema from the entities and installs
 * them here, so every integration suite holds the writers to the check: a row
 * of an action that takes charge lines commits with a commission equal to the
 * sum of its lines, a negative commission with none, and a row of any other
 * action owning none. A fixture that inserts an investment row with a
 * commission by raw SQL writes its line in the same transaction. A case that
 * reproduces what a previous-release pod wrote removes them first.
 *
 * Deferred, because the row and its lines are written by separate statements.
 */
export const INVESTMENT_COMMISSION_CHECK_TRIGGERS_SQL = `
DROP TRIGGER IF EXISTS trg_investment_transactions_charge_sum ON investment_transactions;
CREATE CONSTRAINT TRIGGER trg_investment_transactions_charge_sum
    AFTER INSERT OR UPDATE ON investment_transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_charge_sum ON investment_transaction_charges;
CREATE CONSTRAINT TRIGGER trg_investment_transaction_charges_charge_sum
    AFTER INSERT OR UPDATE OR DELETE ON investment_transaction_charges
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();
`;

/** Install them; a no-op where a schema has neither table (a baseline replay). */
export async function installInvestmentCommissionCheck(
  dataSource: DataSource,
): Promise<void> {
  const [{ ready }] = await dataSource.query(
    `SELECT to_regclass('public.investment_transaction_charges') IS NOT NULL
        AND to_regprocedure('public.assert_investment_commission_is_charge_sum()') IS NOT NULL
        AS ready`,
  );
  if (ready) await dataSource.query(INVESTMENT_COMMISSION_CHECK_TRIGGERS_SQL);
}

/** Remove them, for a case that reproduces what a previous-release pod wrote. */
export async function removeInvestmentCommissionCheck(
  dataSource: DataSource,
): Promise<void> {
  await dataSource.query(
    `DROP TRIGGER IF EXISTS trg_investment_transactions_charge_sum ON investment_transactions;
     DROP TRIGGER IF EXISTS trg_investment_transaction_charges_charge_sum ON investment_transaction_charges;`,
  );
}
