import { isUuid } from '@/lib/uuid';

/**
 * Only the transfers one Cash Flow Sankey node counts (issue #3251). `node` is
 * the node's id in the report's response, `accountIds` the accounts the report
 * covered: they decide which transfers are internal, so they stay the report's
 * when the reader narrows the register to fewer accounts.
 */
export interface SankeyFlowFilter {
  node: string;
  accountIds: readonly string[];
}

/** The transfer filter as the server names its fields. */
export interface SankeyFlowFields {
  flowNode: string;
  flowAccountIds: string[];
}

/** The transfer filter's fields as a request body carries them; none without one. */
export function sankeyFlowFields(filter: SankeyFlowFilter): SankeyFlowFields;
export function sankeyFlowFields(
  filter: SankeyFlowFilter | undefined,
): SankeyFlowFields | Record<string, never>;
export function sankeyFlowFields(
  filter: SankeyFlowFilter | undefined,
): SankeyFlowFields | Record<string, never> {
  return filter ? { flowNode: filter.node, flowAccountIds: [...filter.accountIds] } : {};
}

function sameAccounts(a: readonly string[], b: readonly string[]): boolean {
  const inA = new Set(a);
  const inB = new Set(b);
  return inA.size === inB.size && [...inA].every((id) => inB.has(id));
}

/**
 * The same fields as a query string carries them, the accounts comma-separated.
 * `accountIds` is the list the same query string already carries: when it is
 * the report's own, `flowAccountIds` is left out and the reader falls back to
 * it, so a report over many accounts does not send its list twice in a URL.
 */
export function sankeyFlowParams(
  filter: SankeyFlowFilter | undefined,
  accountIds: readonly string[] | undefined,
): { flowNode: string; flowAccountIds?: string } | Record<string, never> {
  if (!filter) return {};
  if (accountIds?.length && sameAccounts(accountIds, filter.accountIds)) return { flowNode: filter.node };
  return { flowNode: filter.node, flowAccountIds: filter.accountIds.join(',') };
}

/**
 * The catalog key, under `reports.sankey.nodes`, of each node that is neither
 * a category nor an account.
 */
export const SANKEY_NODE_LABEL_KEYS: Readonly<Record<string, string>> = {
  hub: 'hub',
  'class:shared_settlements': 'classSharedSettlements',
  'inflow:shared_settlements': 'inflowSharedSettlements',
  'class:savings': 'classSavings',
  'class:debt': 'classDebt',
  'class:other_accounts': 'classOtherAccounts',
  'inflow:savings': 'inflowSavings',
  'inflow:borrowed': 'inflowBorrowed',
  'inflow:other_accounts': 'inflowOtherAccounts',
  'uncategorized:income': 'uncategorizedIncome',
  'uncategorized:expense': 'uncategorizedExpense',
  'residual:unspent': 'residualUnspent',
  'residual:deficit': 'residualDeficit',
  'account:unlinked': 'unlinkedAccount',
};

const ACCOUNT_NODE = 'account:';

/** The account an `account:<id>` node stands for; `null` for any other node. */
export function sankeyFlowAccountId(node: string): string | null {
  const id = node.startsWith(ACCOUNT_NODE) ? node.slice(ACCOUNT_NODE.length) : null;
  return isUuid(id) ? id : null;
}

/** Whether a node is made of transfers, so the register can list them. */
function isTransferNode(node: string): boolean {
  if (sankeyFlowAccountId(node) !== null) return true;
  return /^(class|inflow|account):/.test(node) && Object.hasOwn(SANKEY_NODE_LABEL_KEYS, node);
}

/**
 * The transfer filter a link carries (`flowNode`, and `flowAccountIds` or, when
 * that is absent, `accountIds`). A
 * malformed value drops the whole filter: the server would refuse it. A report
 * bar's or a budget float's link keeps its own scope; the three never combine.
 */
export function sankeyFlowFromLink(
  params: Pick<URLSearchParams, 'get'>,
): SankeyFlowFilter | undefined {
  if (params.get('reportSide') || params.get('floatBudgetId')) return undefined;
  const node = params.get('flowNode');
  const accountIds = (params.get('flowAccountIds') ?? params.get('accountIds') ?? '').split(',').filter(Boolean);
  if (!node || !isTransferNode(node)) return undefined;
  return accountIds.length > 0 && accountIds.every((id) => isUuid(id))
    ? { node, accountIds }
    : undefined;
}
