import { investmentExclusionSql } from "../common/investment-filter.util";
import {
  DEBT_TYPES,
  INFLOW_ID,
  SAVINGS_TYPES,
  SHARED_SETTLEMENT_PURPOSE,
  type SankeyFlowClass,
} from "./cash-flow-sankey-assembly";

/**
 * The transactions register limited to the transfer legs one Cash Flow Sankey
 * node is made of (docs/specs/sankey-cash-flow.md section 10, issue #3251).
 *
 * The rules are the report's own (`wholeTransferLegsQuery`,
 * `splitTransferLegsQuery`, `classifyCounterpart`): a leg counts once, on the
 * account that is in the report's scope, when its counterpart is not
 * (INV-SANKEY-002), and a card payment between two accounts of the report is
 * on neither side. `cash-flow-sankey-register.integration.spec.ts` holds the
 * register's rows to each node's figure.
 */

/** The transfer filter as a request names it. */
export interface SankeyFlowFilter {
  /**
   * The node's id in the report's response: `class:<class>`, `inflow:<class>`,
   * `account:<accountId>` or `account:unlinked`.
   */
  node: string;
  /** The accounts the report covered, which decide what is internal. */
  scopeAccountIds: string[];
}

/** The filter as a bulk command names its fields; none unless both are given. */
export function sankeyFlowFromFields(
  fields: { flowNode?: string; flowAccountIds?: string[] } | undefined,
): SankeyFlowFilter | undefined {
  return fields?.flowNode !== undefined && fields.flowAccountIds !== undefined
    ? { node: fields.flowNode, scopeAccountIds: fields.flowAccountIds }
    : undefined;
}

const UNLINKED = "unlinked";
const ACCOUNT_NODE = "account:";

/** What a class node counts: one class of counterpart, in one direction. */
interface ClassNode {
  flowClass: SankeyFlowClass;
  incoming: boolean;
}

/** Every node that stands for one class of transfers. */
const CLASS_NODES: ReadonlyMap<string, ClassNode> = new Map(
  (Object.keys(INFLOW_ID) as SankeyFlowClass[]).flatMap(
    (flowClass): Array<[string, ClassNode]> => [
      [`class:${flowClass}`, { flowClass, incoming: false }],
      [INFLOW_ID[flowClass], { flowClass, incoming: true }],
    ],
  ),
);

/** A transfer node's id: a class, an inflow, or one counterpart account. */
export const SANKEY_FLOW_NODE_PATTERN = new RegExp(
  `^(${[...CLASS_NODES.keys()].join("|")}|${ACCOUNT_NODE}(${UNLINKED}|[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}))$`,
);

/** What `SANKEY_FLOW_NODE_PATTERN` accepts, for a refusal to name. */
export const SANKEY_FLOW_NODE_OPTIONS = [
  ...CLASS_NODES.keys(),
  `${ACCOUNT_NODE}${UNLINKED}`,
  `${ACCOUNT_NODE}<uuid>`,
].join(", ");

const quoted = (values: Iterable<string>): string =>
  [...values].map((value) => `'${value}'`).join(", ");

/**
 * `classifyCounterpart` in SQL, over an `accounts` alias that is LEFT JOINed: a
 * counterpart the reader cannot see is "other accounts", as in the report.
 */
export function counterpartClassSql(accountAlias: string): string {
  const type = `CAST(${accountAlias}.account_type AS text)`;
  const of = (flowClass: SankeyFlowClass) => `'${flowClass}'`;
  return `CASE
        WHEN ${accountAlias}.managed_purpose = '${SHARED_SETTLEMENT_PURPOSE}' THEN ${of("shared_settlements")}
        WHEN ${type} IN (${quoted(SAVINGS_TYPES)}) THEN ${of("savings")}
        WHEN ${type} IN (${quoted(DEBT_TYPES)}) THEN ${of("debt")}
        ELSE ${of("other_accounts")}
      END`;
}

/**
 * A node's transfer legs as a register predicate over a transaction alias and
 * its LEFT JOINed split alias, one register row per leg: a whole transfer row
 * has no split, and a split parent is matched through its transfer lines, so
 * only those lines are hydrated and summed. `prefix` names the bound
 * parameters, so the listing and the subqueries embedded in it never bind one
 * name twice.
 */
export function sankeyFlowPostingSql(
  transactionAlias: string,
  splitAlias: string,
  ownerId: string,
  filter: SankeyFlowFilter,
  prefix: string,
): { sql: string; params: Record<string, unknown> } {
  const t = `"${transactionAlias}"`;
  const s = `"${splitAlias}"`;
  const scope = `ANY(CAST(:${prefix}FlowScope AS uuid[]))`;
  const params: Record<string, unknown> = {
    [`${prefix}FlowOwner`]: ownerId,
    [`${prefix}FlowScope`]: filter.scopeAccountIds,
  };

  const classNode = CLASS_NODES.get(filter.node);
  let ofNode: string;
  if (classNode) {
    params[`${prefix}FlowClass`] = classNode.flowClass;
    ofNode = `${counterpartClassSql("flow_cp")} = :${prefix}FlowClass`;
  } else {
    const accountId = filter.node.slice(ACCOUNT_NODE.length);
    if (accountId === UNLINKED) {
      ofNode = "flow_cp.id IS NULL";
    } else {
      params[`${prefix}FlowAccount`] = accountId;
      ofNode = `flow_cp.id = :${prefix}FlowAccount`;
    }
  }
  // An account sits under an outflow class, so its node is money out too.
  const direction = classNode?.incoming ? "> 0" : "< 0";
  // One row whether or not the counterpart is visible, as the report's LEFT
  // JOINs leave one: a leg with no readable counterpart is still a leg.
  const counterpart = (joins: string) =>
    `EXISTS (SELECT 1 FROM (SELECT 1) flow_leg
              ${joins}
              WHERE (flow_cp.id IS NULL OR NOT (flow_cp.id = ${scope}))
                AND ${ofNode})`;

  const whole = `(${s}.id IS NULL
      AND ${t}.is_transfer = true
      AND ${t}.amount ${direction}
      AND ${counterpart(
        `LEFT JOIN transactions flow_lt ON flow_lt.id = ${t}.linked_transaction_id
              LEFT JOIN accounts flow_cp ON flow_cp.id = flow_lt.account_id`,
      )})`;
  const split = `(${s}.transfer_account_id IS NOT NULL
      AND ${s}.amount ${direction}
      AND NOT (${s}.transfer_account_id = ${scope})
      AND ${counterpart(
        `LEFT JOIN accounts flow_cp ON flow_cp.id = ${s}.transfer_account_id`,
      )})`;
  const clauses = [
    `${t}.user_id = :${prefix}FlowOwner`,
    `${t}.account_id = ${scope}`,
    `${t}.parent_transaction_id IS NULL`,
    `(${t}.status IS NULL OR ${t}.status != 'VOID')`,
    investmentExclusionSql({ transactionAlias: t, splitAlias: s }),
    `(${whole} OR ${split})`,
  ];
  return { sql: `(${clauses.join("\n    AND ")})`, params };
}
