import { DataSource } from "typeorm";

/**
 * The two constraint triggers of INV-CHARGE-001, installed in the test
 * database only.
 *
 * `database/migrations/20261201213205_investment_charges.sql` defines the
 * function `assert_investment_commission_is_charge_sum()` and installs no
 * trigger that calls it: a pod of the previous release writes a commission
 * without a line, and a check that refused it would fail that pod's writes for
 * the length of a rollout (`docs/database-migrations.md`). A later release
 * installs the triggers, with exactly the statements below.
 *
 * Until then the writers of this release are held to the check here, in every
 * integration suite: a row of an action that takes charge lines commits with a
 * commission equal to the sum of its lines, a negative commission with none,
 * and a row of any other action owning none. A writer that forgets its lines
 * fails its suite at commit with constraint
 * `investment_commission_is_charge_sum`, long before the release that enforces
 * it in production. A fixture that inserts an investment row with a commission
 * by raw SQL writes its line in the same transaction.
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
