import { EntityManager } from "typeorm";
import {
  isSavedFilterIdKey,
  savedFilterIdLists,
} from "../saved-filters/saved-filter-ids";
import { RULE_CONDITION_FIELDS } from "../transaction-rules/rule-condition.types";

/**
 * Every place a payee id is stored inside a JSON column, where no foreign key
 * exists and `ON DELETE` cannot see it. `PAYEE_REFERENCE_MOVES` covers the
 * foreign keys; this covers the rest, so a merge leaves nothing pointing at the
 * deleted id (INV-PAYEE-003). `payee-references.spec.ts` fails when a rule
 * action type that carries a `payeeId` is missing from
 * `PAYEE_RULE_ACTION_PATHS`, and when a condition field of kind `payeeId` is
 * not read by `repointRuleCondition`.
 *
 * Not moved on purpose: `action_history` snapshots (a record of what happened,
 * undo restores them), `transaction_rule_applications.changes` (the trace) and
 * `ai_review_requests.proposal` (expires in 30 days; the card is rebuilt from
 * the payee's NAME at approval, which the merge's alias resolves; a plain
 * delete is refused while a waiting proposal names the payee, see
 * `findPayeeReferences`).
 */
export const PAYEE_JSON_REFERENCES = [
  "transaction_rules.condition",
  "transaction_rules.actions",
  "custom_reports.filters",
  "saved_filters.filters",
] as const;

/** Rule action type -> where its payee ids sit (`parts[]` is each split part). */
export const PAYEE_RULE_ACTION_PATHS = {
  set_payee: ["payeeId"],
  convert_to_transfer: ["payeeId"],
  split: ["payeeId", "parts[].payeeId"],
} as const;

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Swap `from` for `to` in a string or string list; a list never repeats `to`. */
function swap(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (!Array.isArray(value) || !value.includes(from)) return value;
  return [...new Set(value.map((v) => (v === from ? to : v)))];
}

function drop(value: unknown, id: string): unknown {
  if (value === id) return [];
  if (!Array.isArray(value) || !value.includes(id)) return value;
  return value.filter((v) => v !== id);
}

export function repointRuleCondition(
  node: unknown,
  from: string,
  to: string,
): unknown {
  if (!isRecord(node)) return node;
  for (const key of ["all", "any"]) {
    const children = node[key];
    if (Array.isArray(children)) {
      return {
        ...node,
        [key]: children.map((c) => repointRuleCondition(c, from, to)),
      };
    }
  }
  const spec =
    RULE_CONDITION_FIELDS[node.field as keyof typeof RULE_CONDITION_FIELDS];
  return spec?.kind === "payeeId"
    ? { ...node, value: swap(node.value, from, to) }
    : node;
}

export function repointRuleActions(
  actions: unknown,
  from: string,
  to: string,
): unknown {
  if (!Array.isArray(actions)) return actions;
  return actions.map((action) => {
    if (!isRecord(action)) return action;
    const paths =
      PAYEE_RULE_ACTION_PATHS[
        action.type as keyof typeof PAYEE_RULE_ACTION_PATHS
      ];
    if (!paths) return action;
    const next: Json = { ...action, payeeId: swap(action.payeeId, from, to) };
    if (next.payeeId === undefined) delete next.payeeId;
    if (action.type === "split" && Array.isArray(action.parts)) {
      next.parts = action.parts.map((p) =>
        isRecord(p) && p.payeeId !== undefined
          ? { ...p, payeeId: swap(p.payeeId, from, to) }
          : p,
      );
    }
    return next;
  });
}

/** `custom_reports.filters`: legacy `payeeIds` and `filterGroups[].conditions`. */
export function repointReportFilters(
  filters: unknown,
  from: string,
  to: string,
): unknown {
  if (!isRecord(filters)) return filters;
  const next: Json = { ...filters };
  if (next.payeeIds !== undefined)
    next.payeeIds = swap(next.payeeIds, from, to);
  if (Array.isArray(next.filterGroups)) {
    next.filterGroups = next.filterGroups.map((g) =>
      isRecord(g) && Array.isArray(g.conditions)
        ? {
            ...g,
            conditions: g.conditions.map((c) =>
              isRecord(c) && c.field === "payee"
                ? {
                    ...c,
                    // "All payees except A": once A is merged into B its rows
                    // are B's, and hiding B would hide rows the report showed.
                    // The merged payee is dropped from the list instead. The
                    // other direction is by design: once merged, A's rows ARE
                    // B's, so a report hiding B hides them too (documented in
                    // website/docs/categories-and-payees.md, "Merging Payees").
                    value:
                      c.exclude === true
                        ? drop(c.value, from)
                        : swap(c.value, from, to),
                  }
                : c,
            ),
          }
        : g,
    );
  }
  return next;
}

/**
 * `saved_filters.filters`: a page's URL parameters. Every parameter naming ids
 * is read, not `payeeIds` alone, so a page that names its payees otherwise is
 * covered; an id is unique, so no other record's can match. A list of hidden
 * payees (`excludePayeeIds`) loses the merged one, as a report's does.
 */
export function repointSavedFilterParams(
  filters: unknown,
  from: string,
  to: string,
): unknown {
  const params = savedFilterIdLists(filters);
  if (!isRecord(params)) return params;
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => {
      if (!isSavedFilterIdKey(key)) return [key, value];
      return [
        key,
        key.startsWith("exclude") ? drop(value, from) : swap(value, from, to),
      ];
    }),
  );
}

/**
 * What a merge repoints that acts or reports by itself, for the confirmation
 * text. Saved filters are repointed too and left out: one acts on nothing, it
 * only sets what a page shows when a person picks it.
 */
export interface PayeeJsonMoves {
  rules: number;
  reports: number;
}

/**
 * Rewrite the source payee's id to the target's in every rule, custom report
 * and saved filter of the user, inside the caller's transaction. A rule's
 * revision is bumped so an editor holding the old one cannot write the deleted
 * id back. The text match only picks candidates; the rewrite is structural.
 */
export async function repointPayeeJsonReferences(
  m: EntityManager,
  userId: string,
  from: string,
  to: string,
): Promise<PayeeJsonMoves> {
  const like = `%${from}%`;
  const rules: { id: string; condition: unknown; actions: unknown }[] =
    await m.query(
      `SELECT id, condition, actions FROM transaction_rules
       WHERE user_id = $1 AND (condition::text LIKE $2 OR actions::text LIKE $2)`,
      [userId, like],
    );
  for (const r of rules) {
    await m.query(
      `UPDATE transaction_rules SET condition = $1::jsonb, actions = $2::jsonb,
         revision = revision + 1 WHERE id = $3 AND user_id = $4`,
      [
        JSON.stringify(repointRuleCondition(r.condition, from, to)),
        JSON.stringify(repointRuleActions(r.actions, from, to)),
        r.id,
        userId,
      ],
    );
  }
  const reports: { id: string; filters: unknown }[] = await m.query(
    `SELECT id, filters FROM custom_reports
     WHERE user_id = $1 AND filters::text LIKE $2`,
    [userId, like],
  );
  for (const r of reports) {
    await m.query(
      `UPDATE custom_reports SET filters = $1::jsonb WHERE id = $2 AND user_id = $3`,
      [JSON.stringify(repointReportFilters(r.filters, from, to)), r.id, userId],
    );
  }
  // Locked: a rename takes the same row lock before it reads, so it cannot
  // write back the filters it read before the merge.
  const saved: { id: string; filters: unknown }[] = await m.query(
    `SELECT id, filters FROM saved_filters
     WHERE user_id = $1 AND filters::text LIKE $2
     ORDER BY id FOR UPDATE`,
    [userId, like],
  );
  for (const f of saved) {
    await m.query(
      `UPDATE saved_filters SET filters = $1::jsonb WHERE id = $2 AND user_id = $3`,
      [
        JSON.stringify(repointSavedFilterParams(f.filters, from, to)),
        f.id,
        userId,
      ],
    );
  }
  return { rules: rules.length, reports: reports.length };
}

/** What a merge of `payeeId` would repoint, for the confirmation text. */
export async function countPayeeJsonReferences(
  m: EntityManager,
  userId: string,
  payeeId: string,
): Promise<PayeeJsonMoves> {
  const like = `%${payeeId}%`;
  const count = async (sql: string): Promise<number> =>
    Number((await m.query(sql, [userId, like]))[0].n);
  return {
    rules: await count(
      `SELECT count(*) AS n FROM transaction_rules
       WHERE user_id = $1 AND (condition::text LIKE $2 OR actions::text LIKE $2)`,
    ),
    reports: await count(
      `SELECT count(*) AS n FROM custom_reports
       WHERE user_id = $1 AND filters::text LIKE $2`,
    ),
  };
}
