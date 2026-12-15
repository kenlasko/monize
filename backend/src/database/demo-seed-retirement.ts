import type { EntityManager } from "typeorm";
import { demoCategoryClassifications } from "./demo-seed-data/category-tax";
import {
  demoRetirementPlan,
  demoRetirementYears,
} from "./demo-seed-data/retirement";

/**
 * The demo RRSP plan with its accounts, limit, contribution kind and the
 * figures of the two plan years a visitor can land in. Runs after the
 * accounts, categories and tax forms it names. Resolves `false`, writing
 * nothing, when the demo has no RRSP account or contribution category.
 */
export async function seedDemoRetirementPlan(
  manager: EntityManager,
  userId: string,
  referenceDate: Date,
  maps: { accountMap: Map<string, string>; categoryMap: Map<string, string> },
): Promise<boolean> {
  const plan = demoRetirementPlan;
  const accountIds = plan.accountKeys.flatMap((key) => {
    const id = maps.accountMap.get(key);
    return id ? [id] : [];
  });
  const categoryId = maps.categoryMap.get(plan.categoryPath);
  if (accountIds.length !== plan.accountKeys.length || !categoryId) {
    return false;
  }

  const [planRow] = await manager.query(
    `INSERT INTO retirement_plans (
       user_id, name, currency_code,
       deadline_month, deadline_day, deadline_year_offset
     ) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      userId,
      plan.name,
      plan.currency,
      plan.deadline.deadlineMonth,
      plan.deadline.deadlineDay,
      plan.deadline.deadlineYearOffset,
    ],
  );
  for (const accountId of accountIds) {
    await manager.query(
      `INSERT INTO retirement_plan_accounts (user_id, plan_id, account_id)
       VALUES ($1, $2, $3)`,
      [userId, planRow.id, accountId],
    );
  }
  const [limitRow] = await manager.query(
    `INSERT INTO retirement_plan_limits (user_id, plan_id, name, room_mode)
     VALUES ($1, $2, $3, 'TOTAL') RETURNING id`,
    [userId, planRow.id, plan.limitName],
  );

  // The kind is reported on the line its category already has.
  const tax = demoCategoryClassifications.find(
    (c) => c.path === plan.categoryPath,
  )?.tax;
  const [line] = tax
    ? await manager.query(
        `SELECT l.id, l.tax_form_id
           FROM tax_form_lines l
           JOIN tax_forms f ON f.id = l.tax_form_id
          WHERE l.user_id = $1 AND f.name = $2 AND l.line_number = $3`,
        [userId, tax.form, tax.lineNumber],
      )
    : [];
  await manager.query(
    `INSERT INTO retirement_plan_kinds (
       user_id, plan_id, name, limit_id, category_id,
       tax_treatment, tax_form_id, tax_form_line_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      userId,
      planRow.id,
      plan.kindName,
      limitRow.id,
      categoryId,
      tax?.treatment ?? null,
      line?.tax_form_id ?? null,
      line?.id ?? null,
    ],
  );

  for (const year of demoRetirementYears(referenceDate.getUTCFullYear())) {
    if (year.deadline !== null) {
      await manager.query(
        `INSERT INTO retirement_plan_years (user_id, plan_id, tax_year, deadline)
         VALUES ($1, $2, $3, $4)`,
        [userId, planRow.id, year.taxYear, year.deadline],
      );
    }
    await manager.query(
      `INSERT INTO retirement_plan_limit_years (user_id, limit_id, tax_year, amount)
       VALUES ($1, $2, $3, $4)`,
      [userId, limitRow.id, year.taxYear, year.amount],
    );
  }
  return true;
}
