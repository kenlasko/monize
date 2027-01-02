import { describe, it, expect } from 'vitest';
import ts from 'typescript';

/**
 * Guard test for the balance-cache rule in `docs/frontend/api-and-cache.md`
 * (INV-CACHE-001).
 *
 * `accountsApi.getAll` caches for two minutes, so any write that moves money,
 * or changes what a balance, a valuation or a budget roll-up is derived from,
 * has to call `invalidateBalanceCaches()` (or `clearAllCache()`) before it
 * returns. A write that skips it leaves the Accounts page showing the
 * pre-write balance until the entry ages out or the browser reloads, and
 * navigating back does not fix it: the page's refetch on mount is served from
 * that same cache.
 *
 * The rule is checked against every write the client makes, not a list of the
 * routes known to move money. Each `apiClient.post|put|patch|delete` call in
 * the application source is found by parsing it, its route is worked out from
 * the literal, the module's string constants and its path helpers, and the API
 * method around it must invalidate, unless the route is declared below as one
 * that moves no money. A new write is therefore held from its first commit: it
 * invalidates, or somebody classifies its route, with a reason, in
 * `MOVES_NO_MONEY`. (The list this replaced named the money routes instead, so
 * a route nobody added to it was never checked.)
 */
const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

const MUTATIONS = new Set(['post', 'put', 'patch', 'delete']);
const INVALIDATES = /\binvalidateBalanceCaches\(\)|\bclearAllCache\(\)/;
const CLEARS_ALL = /\bclearAllCache\(\)/;

interface Classified {
  readonly route: RegExp;
  /** The verbs it covers; every verb when absent. */
  readonly verbs?: readonly string[];
  readonly why: string;
}

/**
 * Routes whose writes move no money and change nothing a balance, a valuation
 * or a budget roll-up is derived from. A route is written with `:x` for every
 * interpolated segment, and an entry names its verbs where another verb on
 * the same route does move money. Each entry says why; a route that does move
 * money is never added here, its method invalidates instead.
 */
export const MOVES_NO_MONEY: readonly Classified[] = [
  { route: /^\/auth\//, why: 'sign-in, two-factor, sessions and API tokens' },
  { route: /^\/admin\//, why: 'user administration' },
  { route: /^\/oauth-connections\//, why: 'a connected app' },
  { route: /^\/users\/(profile|change-password|delete-account)$/, why: 'profile and credentials (preferences and data deletion invalidate)' },
  { route: /^\/notifications(\/|$)/, why: 'notifications, reminders and their preferences' },
  { route: /^\/push\//, why: 'push devices' },
  { route: /^\/updates\//, why: "what's new and the tours" },
  { route: /^\/ai\/(configs|query|insights)/, why: 'provider settings, a question, insights (a confirmed action is /ai/actions/confirm)' },
  { route: /^\/ai-review-requests\/:x\/dismiss$/, why: 'dismissing a proposal writes no row' },
  { route: /^\/payee-lookup\//, why: 'the payee lookup provider settings' },
  { route: /^\/emergency-access\//, why: 'emergency contacts and claims' },
  { route: /^\/delegation\//, why: 'delegates and their grants' },
  { route: /^\/warranties/, why: 'a warranty and its claims, which no balance sums' },
  { route: /^\/reports\//, why: 'saved report definitions and their runs' },
  { route: /^\/monte-carlo\//, why: 'retirement scenarios' },
  { route: /^\/strategies\//, why: 'investment strategy settings and signals' },
  { route: /^\/calendar\//, why: 'calendar day notes' },
  { route: /^\/saved-filters(\/:x)?$/, why: 'the filters a person named; they choose which rows a page lists' },
  { route: /^\/import\/source-accounts\/:x$/, why: 'forgets which account a bank statement goes to; no row is written' },
  { route: /^\/backup\/(?!restore(?:\/keep-original-uuids)?$)/, why: 'backup exports and settings (a restore invalidates)' },
  { route: /^\/tags(\/:x)?$/, why: 'a tag; a row keeps its amount, account, category and status' },
  { route: /^\/category-groups(\/:x)?$/, why: "a named category group; a row keeps its amount, account and category" },
  {
    route: /^\/tax-forms(\/:x(\/lines(\/:x)?)?)?$/,
    why: "tax forms and lines, and a category's link to them; a row keeps its amount, account and category",
  },
  { route: /^\/institutions/, why: 'institution names, logos and account grouping' },
  {
    route: /^\/categories(\/:x|\/import-defaults|\/joint\/:x)?$/,
    verbs: ['post', 'patch'],
    why: "a category's own fields; no row's category changes (a delete moves rows and invalidates)",
  },
  { route: /^\/currencies(\/:x(\/(activate|deactivate))?)?$/, why: 'the currency list (rates are /currencies/exchange-rates, which invalidate)' },
  { route: /^\/transaction-rules(?!\/:x\/run$)/, why: 'rule definitions, previews and explanations (a run invalidates)' },
  { route: /^\/scheduled-transactions(?!\/:x\/post$)/, why: 'a schedule is not a ledger row; scheduledTransactionsApi drops its own family (a post invalidates)' },
  { route: /^\/payroll-deductions/, why: 'deduction rules; payrollDeductionsApi drops its own family' },
  {
    route: /^\/retirement-plans(\/:x(\/years\/:x)?)?$/,
    why: 'a plan and its yearly limits, never a ledger row (INV-RETIRE-001); retirementPlansApi caches nothing',
  },
  { route: /^\/budgets/, why: "a budget's configuration; budgetsApi drops its own budgets: family" },
  {
    route: /^\/accounts\/(reorder-favourites|:x\/favourite|:x\/net-worth-exclusion)$/,
    why: 'ordering and favourites; the net-worth flag is read by the accounts: family, which the method drops',
  },
  {
    route: /^\/accounts\/(loan-preview|mortgage-preview|mortgage-type\/detect|:x\/mortgage-type\/detect|:x\/setup-loan-payments\/preview)$/,
    why: 'a loan preview or detection reads without writing',
  },
  {
    route: /^\/accounts\/:x\/(payment-matching-rule|loan-fees|rate-changes(\/:x|\/apply-scheduled-payment|\/detect)?|loan-scenarios(\/:x)?)$/,
    why: "a loan's matching rule, fees, rate changes and scenarios: settings, not ledger rows (fees and rate changes drop the scheduled: payment they realign)",
  },
  { route: /^\/import\/(qif|ofx|csv)\/(parse|duplicates|headers)$/, why: 'reads a file without writing a row' },
  { route: /^\/import\/qif\/multi-account\/parse$/, why: 'reads a file without writing a row' },
  { route: /^\/import\/column-mappings/, why: 'saved CSV column mappings' },
  { route: /^\/email-receipts?(-parsers)?\//, why: 'mailboxes, receipts and parsers; a receipt becomes money only through an approval, which invalidates' },
  { route: /^\/email-receipt-parsers$/, why: 'a parser' },
  { route: /^\/bank-sync\/(?!(accounts|connections)\/:x\/sync$)/, why: 'credentials, connections, discovery and links (a sync invalidates)' },
  {
    route: /^\/securities(\/:x\/documents(\/:x)?)?$/,
    why: "a new security and its documents (its edit, its listing state, its prices and an asset-class delete invalidate)",
  },
  {
    route: /^\/securities\/:x\/splits(\/:x)?$/,
    why: 'a record of a split the share counts already include; it changes no holding, price or balance (INV-HOLDING-004)',
  },
  { route: /^\/quote-tables\/preview$/, why: 'reads a quote table without storing it' },
  { route: /^\/bonds\/instruments\/fetch$/, why: "a bond series' terms; prices are computed by the recompute, which invalidates" },
  { route: /^\/shared-expenses\/(?!groups\/:x\/(entry-finances$|finances\/(enable$|entries\/:x\/(book|unlink)$)))/, why: 'shared groups, entries and documents; booking one into the ledger invalidates' },
  { route: /^\/net-worth\/recalculate$/, why: 'recomputes snapshots from the ledger; netWorthApi drops its own family' },
  { route: /^\/payees(?!\/(:x$|category-suggestions\/apply$))/, why: "payees, aliases and merges re-point a row's payee only (a default-category backfill invalidates)" },
  { route: /^\/(accounts\/:x\/statements|account-statements\/:x)$/, why: 'a statement is a date, a printed balance and its files; it moves no balance the ledger sums' },
  {
    route: /^\/deliveries(?:\/:x(?:\/events)?|\/events\/:x(?:\/(?:link|dismiss))?)?$/,
    why: 'tracking and event links change only delivery records, never the linked transaction (INV-DELIVERY-003)',
  },
  { route: /^\/attachments\//, why: 'a receipt or document attached to a row changes nothing a balance sums' },
  { route: /^\/transactions\/quick-add\/interpret$/, why: 'reads the typed line; the save goes through the create, which invalidates' },
  { route: /^\/transactions\/:x\/(clear|reconcile|unreconcile)$/, why: 'clearing and reconciling touch neither the amount nor the VOID flag (voiding is /status, which invalidates)' },
  { route: /^\/transactions\/bulk-:x\/preview$/, why: 'reviewing a bulk selection reads it' },
];

/**
 * Writes whose route is built at run time, so a route pattern cannot name
 * them: classified by `file#method`.
 */
export const MOVES_NO_MONEY_METHODS: Readonly<Record<string, string>> = {
  '/src/lib/attachments.ts#upload': 'a file attached to a row (the route is the parent, built by attachmentParentPath)',
  '/src/lib/import-binary-client.ts#parse': 'stages and reads a Money or KMyMoney file',
  '/src/lib/import-binary-client.ts#start':
    'starts the job; the rows land after it returns, and getJob clears every cache when the job ends',
  '/src/lib/import-binary-client.ts#discardStagedFile': 'deletes a staged file',
  '/src/lib/import.ts#startQifMultiAccountImport':
    'starts the job; the rows land after it returns, and getQifImportJob clears every cache when the job ends',
  // Shares its route with the payee edit, which can backfill categories and
  // invalidates; a delete re-points no row's amount, account or category.
  '/src/lib/payees.ts#delete': "a payee; its rows keep their amount, account and category",
  // Shares its route with the security edit, which changes a valuation input
  // (its currency, type) and invalidates.
  '/src/lib/investments.ts#setSecurityFavourite': 'a favourite flag',
};

/**
 * Writes that change what every cached figure is denominated in, dated by or
 * built from, so no prefix is narrow enough: their method calls
 * `clearAllCache()`, not only `invalidateBalanceCaches()`. A rate refresh is
 * not here: a rate is a valuation input, the balance families are what it
 * moves, and the general rule above holds it.
 */
export const CLEARS_EVERYTHING: readonly Classified[] = [
  { route: /^\/users\/preferences$/, why: 'the reporting currency and the timezone every figure is converted into and dated by' },
  { route: /^\/users\/delete-data$/, why: 'deletes every row the user has' },
  { route: /^\/import\/(qif|ofx|csv)$/, why: 'an import creates accounts, categories, payees, tags, securities and schedules' },
  { route: /^\/backup\/restore(?:\/keep-original-uuids)?$/, why: 'a restore replaces everything' },
  { route: /^\/action-history\/(undo|redo)$/, why: 'an undo reverses a write to any entity' },
  { route: /^\/ai\/actions\/confirm$/, why: 'the assistant can write any entity' },
  { route: /^\/ai-review-requests\/approve-batch$/, why: 'each approval writes what its proposal changed' },
];

interface Write {
  readonly file: string;
  readonly method: string;
  readonly verb: string;
  readonly route: string;
  readonly invalidates: boolean;
  readonly clearsAll: boolean;
}

const printer = ts.createPrinter({ removeComments: true });

const isFunctionLike = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node) ||
  ts.isFunctionDeclaration(node) ||
  ts.isMethodDeclaration(node);

/** The name a function is known by: its own, or the property or const it initialises. */
function nameOf(fn: ts.FunctionLikeDeclaration): string | null {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if ((ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return null;
}

/** Every `apiClient.post|put|patch|delete(...)` call in one source, with its route and method. */
export function writesIn(file: string, source: string): Write[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);

  // Module-level string constants and one-expression path helpers.
  const constants = new Map<string, string>();
  const helpers = new Map<string, ts.Expression>();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !init) continue;
      if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
        constants.set(declaration.name.text, init.text);
      } else if (ts.isArrowFunction(init) && !ts.isBlock(init.body)) {
        helpers.set(declaration.name.text, init.body);
      }
    }
  }

  const routeOf = (node: ts.Expression): string => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isIdentifier(node)) return constants.get(node.text) ?? ':x';
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans.map((span) => routeOf(span.expression) + span.literal.text).join('')
      );
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const body = helpers.get(node.expression.text);
      if (body) return routeOf(body);
    }
    return ':x';
  };

  const writes: Write[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'apiClient' &&
      MUTATIONS.has(node.expression.name.text)
    ) {
      // The API method: the nearest named function around the call.
      let fn: ts.FunctionLikeDeclaration | null = null;
      for (let parent = node.parent; !ts.isSourceFile(parent); parent = parent.parent) {
        if (isFunctionLike(parent) && nameOf(parent)) {
          fn = parent;
          break;
        }
      }
      const body = fn ? printer.printNode(ts.EmitHint.Unspecified, fn, sourceFile) : '';
      const route = node.arguments[0] ? routeOf(node.arguments[0]).replace(/[^/]*:x[^/]*/g, (segment) => (segment.startsWith('bulk-') ? 'bulk-:x' : ':x')) : ':x';
      writes.push({
        file,
        method: fn ? (nameOf(fn) ?? '?') : '?',
        verb: node.expression.name.text,
        route,
        invalidates: INVALIDATES.test(body),
        clearsAll: CLEARS_ALL.test(body),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return writes;
}

const covers = (entry: Classified, write: Write): boolean =>
  entry.route.test(write.route) && (!entry.verbs || entry.verbs.includes(write.verb));

/** The writes that neither invalidate nor are classified as moving no money. */
export function unclassifiedWrites(writes: readonly Write[]): string[] {
  return writes
    .filter((write) => !write.invalidates)
    .filter((write) => !(`${write.file}#${write.method}` in MOVES_NO_MONEY_METHODS))
    .filter((write) => !MOVES_NO_MONEY.some((entry) => covers(entry, write)))
    .map((write) => `${write.file} -> ${write.method} (${write.route})`);
}

/** The writes on a route that must clear every cache whose method does not. */
export function writesNotClearingAll(writes: readonly Write[]): string[] {
  return writes
    .filter((write) => CLEARS_EVERYTHING.some((entry) => covers(entry, write)))
    .filter((write) => !write.clearsAll)
    .map((write) => `${write.file} -> ${write.method} (${write.route})`);
}

const applicationWrites = (): Write[] =>
  Object.entries(sources)
    .filter(([path]) => !/\.test\.tsx?$/.test(path) && !path.startsWith('/src/test/'))
    .flatMap(([path, source]) => writesIn(path, source));

describe('a write that moves money drops the cached balances', () => {
  it('has no write that skips invalidation without being classified as moving no money', () => {
    // Each of these writes somewhere a balance, a valuation or a budget is
    // derived from: add `invalidateBalanceCaches()` after the await, before
    // the return. If the route truly moves no money, classify it in
    // MOVES_NO_MONEY with the reason.
    expect(unclassifiedWrites(applicationWrites())).toEqual([]);
  });

  it('clears every cache on a write that changes what every figure is derived from', () => {
    // A reporting-currency or timezone change, an import, a restore, an undo
    // or an assistant action: call `clearAllCache()` after the await. Which
    // fields of a preference save trigger it is a branch a scan cannot
    // evaluate; user-settings.test.ts holds that.
    expect(writesNotClearingAll(applicationWrites())).toEqual([]);
  });

  it('has no classification that no write uses', () => {
    // A route renamed or removed leaves its entry behind, and a stale entry is
    // where the next write on a reused path would be waved through.
    const writes = applicationWrites();
    const unused = [...MOVES_NO_MONEY, ...CLEARS_EVERYTHING]
      .filter((entry) => !writes.some((write) => covers(entry, write)))
      .map(({ route }) => String(route));
    const unusedMethods = Object.keys(MOVES_NO_MONEY_METHODS).filter(
      (key) => !writes.some((write) => `${write.file}#${write.method}` === key),
    );
    expect([...unused, ...unusedMethods]).toEqual([]);
  });

  it('still finds the writes it is meant to police', () => {
    // Were the client renamed or its calls reshaped, the check above would
    // pass over an empty set. This fails first and says what to update.
    const writes = applicationWrites();
    expect(writes.length).toBeGreaterThan(250);
    const invalidating = new Set(writes.filter((w) => w.invalidates).map((w) => `${w.file}#${w.method}`));
    for (const method of [
      '/src/lib/scheduled-transactions.ts#post',
      '/src/lib/transactions.ts#bulkUpdate',
      '/src/lib/transactions.ts#updateSplits',
      '/src/lib/transactions.ts#createTransfer',
      '/src/lib/import.ts#importCsv',
      '/src/lib/investments.ts#createTransaction',
      '/src/lib/bank-sync.ts#syncAccount',
      '/src/lib/categories.ts#reassignTransactions',
      '/src/lib/payees.ts#applyCategorySuggestions',
      '/src/lib/investments.ts#createSecurityPrice',
      '/src/lib/investments.ts#refreshPrices',
      '/src/lib/transaction-rules-api.ts#run',
      '/src/lib/email-receipts-api.ts#approveRequests',
    ]) {
      expect(invalidating).toContain(method);
    }
  });

  describe('the scan itself', () => {
    const widgetsModule = (body: string) => `
import apiClient from './api';
const BASE = '/widgets';
const itemPath = (id: string) => \`\${BASE}/\${id}\`;
export const widgetsApi = {
  ${body}
};`;

    it('holds a new write on a route nobody classified', () => {
      const writes = writesIn('/src/lib/widgets.ts', widgetsModule('move: async (id: string) => { await apiClient.post(`${itemPath(id)}/move`); },'));
      expect(writes.map((w) => w.route)).toEqual(['/widgets/:x/move']);
      expect(unclassifiedWrites(writes)).toEqual(['/src/lib/widgets.ts -> move (/widgets/:x/move)']);
    });

    it('passes the same write once its method invalidates', () => {
      const writes = writesIn(
        '/src/lib/widgets.ts',
        widgetsModule('move: async (id: string) => { await apiClient.post(`${itemPath(id)}/move`); invalidateBalanceCaches(); },'),
      );
      expect(unclassifiedWrites(writes)).toEqual([]);
    });

    it('is not satisfied by an invalidation named only in a comment', () => {
      const writes = writesIn(
        '/src/lib/widgets.ts',
        widgetsModule('move: async (id: string) => {\n    // invalidateBalanceCaches()\n    await apiClient.post(`${itemPath(id)}/move`);\n  },'),
      );
      expect(unclassifiedWrites(writes)).toHaveLength(1);
    });

    it('holds a preference save that drops only the balance families', () => {
      const writes = writesIn(
        '/src/lib/user-settings.ts',
        "export const userSettingsApi = { updatePreferences: async () => { await apiClient.patch('/users/preferences'); invalidateBalanceCaches(); } };",
      );
      expect(unclassifiedWrites(writes)).toEqual([]);
      expect(writesNotClearingAll(writes)).toEqual(['/src/lib/user-settings.ts -> updatePreferences (/users/preferences)']);
    });

    it('holds a verb the classification of its route does not name', () => {
      const writes = writesIn('/src/lib/categories.ts', "export const categoriesApi = { delete: async (id: string) => { await apiClient.delete(`/categories/${id}`); } };");
      expect(unclassifiedWrites(writes)).toEqual(['/src/lib/categories.ts -> delete (/categories/:x)']);
    });

    it('passes a write on a route classified as moving no money', () => {
      const writes = writesIn('/src/lib/tags.ts', "export const tagsApi = { create: async () => { await apiClient.post('/tags'); } };");
      expect(unclassifiedWrites(writes)).toEqual([]);
    });
  });
});
