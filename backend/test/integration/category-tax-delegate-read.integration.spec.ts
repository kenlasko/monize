import { DataSource } from "typeorm";
import { CategoriesModule } from "@/categories/categories.module";
import { TaxFormsModule } from "@/tax-forms/tax-forms.module";
import { withUserContext } from "@/common/db/with-context";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  createEnforcedIntegrationModule,
  EnforcedIntegrationHarness,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * INV-CATEGORY-011: category groups, tax forms and tax form lines are the
 * ledger owner's reference data. A grantee (an active delegation) reads them
 * under the delegation read arm of the three isolation policies, the same
 * shape as `categories`, and never writes them in its own name (WITH CHECK is
 * owner-only). The statements run in the grantee's own context, as
 * `withUserContext(granteeId)` seeds it, as the unprivileged runtime role
 * under enforced row-level security (fixtures go through the table owner).
 *
 * Not asserted: a DELETE. The policies are `FOR ALL` with the read arm in
 * `USING`, so a delegate's DELETE of an owner row passes the policy for these
 * tables exactly as it does for `categories`; only the services (which write
 * as the owner after the grant check) stand between a grantee and a delete.
 */
describe("Category groups, tax forms and lines read by a grantee (integration)", () => {
  jest.setTimeout(60000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource; // the table owner, for fixtures and checks
  let app: DataSource; // the runtime role, under the policies
  let ownerId: string;
  let granteeId: string;
  let strangerId: string;
  let delegationId: string;
  let groupId: string;
  let formId: string;
  let lineId: string;

  const asGrantee = <T>(fn: (query: DataSource["query"]) => Promise<T>) =>
    withUserContext(granteeId, () =>
      withScopedDb(app, (m) => fn(m.query.bind(m))),
    );
  const asUser = <T>(
    id: string,
    fn: (query: DataSource["query"]) => Promise<T>,
  ) => withUserContext(id, () => withScopedDb(app, (m) => fn(m.query.bind(m))));

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      CategoriesModule,
      TaxFormsModule,
    ]);
    db = harness.owner;
    app = harness.app;
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "account_delegate_grants",
      "account_delegates",
      "categories",
      "tax_form_lines",
      "tax_forms",
      "category_groups",
      "users",
    ]);
    ownerId = (await createTestUserDirect(db)).id;
    granteeId = (await createTestUserDirect(db)).id;
    strangerId = (await createTestUserDirect(db)).id;
    [{ id: delegationId }] = await db.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [ownerId, granteeId],
    );
    [{ id: groupId }] = await db.query(
      `INSERT INTO category_groups (user_id, name) VALUES ($1, 'Household') RETURNING id`,
      [ownerId],
    );
    [{ id: formId }] = await db.query(
      `INSERT INTO tax_forms (user_id, name) VALUES ($1, 'Schedule A') RETURNING id`,
      [ownerId],
    );
    [{ id: lineId }] = await db.query(
      `INSERT INTO tax_form_lines (user_id, tax_form_id, name)
       VALUES ($1, $2, 'Charity') RETURNING id`,
      [ownerId, formId],
    );
  });

  it("reads the owner's groups, forms and lines", async () => {
    const seen = await asGrantee(async (query) => ({
      groups: await query(`SELECT id, name FROM category_groups`),
      forms: await query(`SELECT id, name FROM tax_forms`),
      lines: await query(`SELECT id, name, tax_form_id FROM tax_form_lines`),
    }));
    expect(seen.groups).toEqual([{ id: groupId, name: "Household" }]);
    expect(seen.forms).toEqual([{ id: formId, name: "Schedule A" }]);
    expect(seen.lines).toEqual([
      { id: lineId, name: "Charity", tax_form_id: formId },
    ]);
  });

  it("does not show them to a user with no delegation", async () => {
    const seen = await asUser(strangerId, async (query) => [
      ...(await query(`SELECT id FROM category_groups`)),
      ...(await query(`SELECT id FROM tax_forms`)),
      ...(await query(`SELECT id FROM tax_form_lines`)),
    ]);
    expect(seen).toEqual([]);
  });

  it("stops showing them when the delegation is no longer active", async () => {
    await db.query(
      `UPDATE account_delegates SET status = 'revoked' WHERE id = $1`,
      [delegationId],
    );
    const seen = await asGrantee(async (query) => [
      ...(await query(`SELECT id FROM category_groups`)),
      ...(await query(`SELECT id FROM tax_forms`)),
      ...(await query(`SELECT id FROM tax_form_lines`)),
    ]);
    expect(seen).toEqual([]);
  });

  it("refuses a create in the owner's name", async () => {
    await expect(
      asGrantee((query) =>
        query(
          `INSERT INTO category_groups (user_id, name) VALUES ($1, 'Mine')`,
          [ownerId],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asGrantee((query) =>
        query(`INSERT INTO tax_forms (user_id, name) VALUES ($1, 'Mine')`, [
          ownerId,
        ]),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asGrantee((query) =>
        query(
          `INSERT INTO tax_form_lines (user_id, tax_form_id, name)
           VALUES ($1, $2, 'Mine')`,
          [ownerId, formId],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("leaves an edit of the owner's rows unapplied", async () => {
    await asGrantee(async (query) => {
      await query(
        `UPDATE category_groups SET name = 'Hijacked' WHERE id = $1`,
        [groupId],
      ).catch(() => undefined);
      await query(`UPDATE tax_forms SET name = 'Hijacked' WHERE id = $1`, [
        formId,
      ]).catch(() => undefined);
      await query(`UPDATE tax_form_lines SET name = 'Hijacked' WHERE id = $1`, [
        lineId,
      ]).catch(() => undefined);
    });
    const [group] = await db.query(`SELECT name FROM category_groups`);
    const [form] = await db.query(`SELECT name FROM tax_forms`);
    const [line] = await db.query(`SELECT name FROM tax_form_lines`);
    expect([group.name, form.name, line.name]).toEqual([
      "Household",
      "Schedule A",
      "Charity",
    ]);
  });
});
