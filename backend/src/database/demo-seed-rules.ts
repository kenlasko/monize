import { Logger } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  demoRuleApplications,
  demoRules,
  MissingDemoReference,
  type DemoRuleRefs,
} from "./demo-seed-data/rules";
import type { DemoTransaction } from "./demo-seed-data/transactions";

/** The ids the seed wrote, by the demo data's own names. */
export interface DemoRuleIdMaps {
  accountMap: ReadonlyMap<string, string>;
  categoryMap: ReadonlyMap<string, string>;
  payeeMap: ReadonlyMap<string, string>;
  tagMap: ReadonlyMap<string, string>;
}

/** A seeded ledger row and the demo transaction it was written from. */
export interface DemoLedgerRow {
  id: string;
  tx: DemoTransaction;
}

/** Name -> id lookups that throw `MissingDemoReference` for a name not seeded. */
export function demoRuleRefs(maps: DemoRuleIdMaps): DemoRuleRefs {
  const from =
    (map: ReadonlyMap<string, string>, what: string) => (name: string) => {
      const id = map.get(name);
      if (!id) throw new MissingDemoReference(`${what} "${name}"`);
      return id;
    };
  return {
    payee: from(maps.payeeMap, "payee"),
    category: from(maps.categoryMap, "category"),
    tag: from(maps.tagMap, "tag"),
    account: from(maps.accountMap, "account"),
  };
}

/** Noon UTC on the row's date, or now for a row dated today. */
function appliedAt(date: string, now: Date): string {
  const at = new Date(`${date}T12:00:00Z`);
  return (at > now ? now : at).toISOString();
}

/**
 * Write the demo's transaction rules, in position order, and the trace of the
 * tags they added to the ledger rows when those rows were created
 * (`transaction_rule_applications`, source `create`), so each rule's
 * "applied to" list is not empty. A rule naming something the seed did not
 * write (the wallet when the coin is not seeded) is skipped with a warning.
 * Runs in the caller's transaction: positions are unique per user.
 */
export async function seedDemoTransactionRules(
  manager: EntityManager,
  userId: string,
  referenceDate: Date,
  maps: DemoRuleIdMaps,
  ledgerRows: readonly DemoLedgerRow[],
  logger: Logger,
): Promise<{ rules: number; applications: number }> {
  const refs = demoRuleRefs(maps);
  const ruleIds = new Map<string, string>();
  for (const rule of demoRules) {
    let definition: ReturnType<typeof rule.definition>;
    try {
      definition = rule.definition(refs);
    } catch (error) {
      if (!(error instanceof MissingDemoReference)) throw error;
      logger.warn(`Demo rule "${rule.name}" skipped: no ${error.message}`);
      continue;
    }
    const window = rule.activeWindow?.(referenceDate);
    const [row] = await manager.query(
      `INSERT INTO transaction_rules (
         user_id, name, enabled, position, triggers, condition, actions,
         stop_processing, active_from, active_to
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        userId,
        rule.name,
        rule.enabled,
        ruleIds.size,
        rule.triggers,
        JSON.stringify(definition.condition),
        JSON.stringify(definition.actions),
        rule.stopProcessing ?? false,
        window?.from ?? null,
        window?.to ?? null,
      ],
    );
    ruleIds.set(rule.name, row.id);
  }

  const now = new Date();
  const tagIds = (names: readonly string[]) =>
    names.map((n) => refs.tag(n)).sort();
  let applications = 0;
  for (const { id, tx } of ledgerRows) {
    for (const applied of demoRuleApplications(tx, referenceDate)) {
      const ruleId = ruleIds.get(applied.rule.name);
      if (!ruleId) continue;
      await manager.query(
        `INSERT INTO transaction_rule_applications (
           user_id, rule_id, transaction_id, source, changes, applied_at
         ) VALUES ($1, $2, $3, 'create', $4, $5)`,
        [
          userId,
          ruleId,
          id,
          JSON.stringify({
            tagIds: {
              before: tagIds(applied.tagsBefore),
              after: tagIds(applied.tagsAfter),
            },
          }),
          appliedAt(tx.date, now),
        ],
      );
      applications++;
    }
  }
  return { rules: ruleIds.size, applications };
}
