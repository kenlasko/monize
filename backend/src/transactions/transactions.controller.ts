import {
  FLOAT_FILTER_UNCATEGORIZED,
  type FloatRegisterFilter,
} from "../budgets/budget-float-register";
import {
  assertPageLimitWithinMax,
  assertPageWithinMax,
  buildPaginationMeta,
  clampPagination,
  PAGINATION_LIMIT_DESCRIPTION,
} from "../common/dto/pagination-query.dto";
import { IncomeExpenseSide } from "../common/income-expense-posting";
import {
  applyDecorators,
  Controller,
  Get,
  Post,
  Put,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  UseInterceptors,
  Request,
  Query,
  ParseUUIDPipe,
  ParseBoolPipe,
  ParseEnumPipe,
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { Throttle } from "@nestjs/throttler";
import { TransactionsService } from "./transactions.service";
import {
  AllowDelegate,
  DelegatedAccountParam,
  DelegatedBodyAccounts,
  DelegatedTransactionParam,
  DelegatedTransferBody,
  DelegatedTransferParam,
  DelegateRequires,
} from "../delegation/decorators/delegate-access.decorator";
import { DelegateTransferMaskInterceptor } from "../delegation/interceptors/delegate-transfer-mask.interceptor";
import { DelegationService } from "../delegation/delegation.service";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import { CrossOwnerAccessService } from "../delegation/cross-owner-access.service";
import { JointRegisterService } from "./joint-register.service";
import { TransactionStatus } from "./entities/transaction.entity";
import { CreateTransactionDto } from "./dto/create-transaction.dto";
import { UpdateTransactionDto } from "./dto/update-transaction.dto";
import { CreateTransactionSplitDto } from "./dto/create-transaction-split.dto";
import { UpdateSplitsDto } from "./dto/update-splits.dto";
import { CreateTransferDto } from "./dto/create-transfer.dto";
import { UpdateTransferDto } from "./dto/update-transfer.dto";
import { TransferActor } from "./transaction-transfer.service";
import { GetRecentTransactionsDto } from "./dto/get-recent-transactions.dto";
import { FxFeeTotalsQueryDto } from "./dto/fx-fee-totals-query.dto";
import { BulkReconcileDto } from "./dto/bulk-reconcile.dto";
import {
  BulkUpdateDto,
  BulkDeleteDto,
  BulkSelectionDto,
  MAX_FILTER_IDS,
} from "./dto/bulk-update.dto";
import { BulkCreateTransactionsDto } from "./dto/bulk-create.dto";
import { TransactionBulkCreateService } from "./transaction-bulk-create.service";
import { TransactionConversionService } from "./transaction-conversion.service";
import { ConvertToTransferDto } from "./dto/convert-to-transfer.dto";
import { MarkClearedDto } from "./dto/mark-cleared.dto";
import { UpdateTransactionStatusDto } from "./dto/update-transaction-status.dto";
import { UnsplitCashLegDto } from "./dto/unsplit-cash-leg.dto";
import {
  parseIds,
  parseUuids,
  parseCategoryIds,
  parseCurrencyCodes,
  validateDateParam,
  assertStringParam,
  UUID_REGEX,
  DATE_REGEX,
} from "../common/query-param-utils";
import { tr } from "../i18n/translate";
import {
  MAX_SEARCH_LENGTH,
  MAX_SEARCH_TERMS,
  SEARCH_ENUM_VALUES,
} from "./transaction-search-query.util";
import {
  SANKEY_FLOW_NODE_OPTIONS,
  SANKEY_FLOW_NODE_PATTERN,
  type SankeyFlowFilter,
} from "../built-in-reports/sankey-flow-register";
import { parseTagKeyFilter, TAG_KEY_FILTER_OPS } from "./tag-key-filter.util";
import {
  AMOUNT_DIRECTIONS,
  type AmountRange,
  parseAmountDirection,
} from "./amount-range.util";
import type { RegisterRowNarrowing } from "./register-row-narrowing";
import {
  parseTransactionSort,
  TransactionSortSelection,
} from "./register-sort-param";
import { TRANSACTION_SORT_FIELDS } from "./register-order";
import {
  collectRegisterExportRows,
  TransactionExportRow,
} from "./register-export";
import { AllowPat, NoPat } from "../auth/pat-access/pat-access.decorator";
import { admittedPatOf } from "../auth/pat-access/pat-bearer";

const ALL_TRANSACTION_STATUSES = new Set<string>(
  Object.values(TransactionStatus),
);

/** The `search` parameter's Swagger text, one for every endpoint that takes it. */
const SEARCH_PARAM_DESCRIPTION =
  `Search text, at most ${MAX_SEARCH_LENGTH} characters and ` +
  `${MAX_SEARCH_TERMS} terms. A bare word matches description, payee, ` +
  "category, amount, reference number, split memo and tag; words are ANDed, " +
  '"quotes" make a phrase and -word excludes. field:text is contains, ' +
  "field:=text exact, * a wildcard, over payee, memo, cat, tag, account, " +
  `ref, amount, date, status (${SEARCH_ENUM_VALUES.status.join("|")}), ` +
  `is (${SEARCH_ENUM_VALUES.is.join("|")}) and has ` +
  `(${SEARCH_ENUM_VALUES.has.join("|")}). #10 is reference exactly 10; ` +
  "amounts and dates take >, >=, <, <= and a..b (date:2026-03 is that month).";

/**
 * The `search` query value: refused when not a string (a repeated key arrives
 * as an array) and cut at the parser's length cap, on every endpoint that
 * takes one, so the register and its totals read the same string.
 */
function searchParam(search: unknown): string | undefined {
  const value = assertStringParam(search, "search");
  return value ? value.slice(0, MAX_SEARCH_LENGTH) : undefined;
}

function parseTransactionStatuses(
  value?: string,
): TransactionStatus[] | undefined {
  if (!value) return undefined;
  const statuses = value
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s);
  for (const status of statuses) {
    if (!ALL_TRANSACTION_STATUSES.has(status)) {
      throw new BadRequestException(
        tr(
          "errors.transactions.invalidStatus",
          `Invalid transaction status: ${status}`,
          { status },
        ),
      );
    }
  }
  return statuses.length > 0 ? (statuses as TransactionStatus[]) : undefined;
}

/**
 * The float filter's two query parameters, validated: `floatBudgetId` names
 * the budget, `floatCategoryId` one row of its breakdown (a category id or
 * `uncategorized`). A category with no budget is refused, never ignored.
 */
function parseFloatFilter(
  floatBudgetId: string | undefined,
  floatCategoryId: string | undefined,
): FloatRegisterFilter | undefined {
  const budgetId = assertStringParam(floatBudgetId, "floatBudgetId");
  const categoryId = assertStringParam(floatCategoryId, "floatCategoryId");
  if (budgetId === undefined) {
    if (categoryId !== undefined) {
      throw new BadRequestException(
        tr(
          "errors.params.isRequired",
          'A value for "floatBudgetId" is required',
          { param: "floatBudgetId" },
        ),
      );
    }
    return undefined;
  }
  if (!UUID_REGEX.test(budgetId)) {
    throw new BadRequestException(
      tr(
        "errors.params.mustBeUuid",
        'The value of "floatBudgetId" must be a valid UUID',
        { param: "floatBudgetId" },
      ),
    );
  }
  if (
    categoryId !== undefined &&
    categoryId !== FLOAT_FILTER_UNCATEGORIZED &&
    !UUID_REGEX.test(categoryId)
  ) {
    throw new BadRequestException(
      tr(
        "errors.params.mustBeUuid",
        'The value of "floatCategoryId" must be a valid UUID',
        { param: "floatCategoryId" },
      ),
    );
  }
  return categoryId === undefined ? { budgetId } : { budgetId, categoryId };
}

/**
 * The Sankey transfer filter's two query parameters, validated: `flowNode` is
 * the node's id in the report, `flowAccountIds` the accounts the report
 * covered. Left out, those are the request's own `accountIds`, so a link over
 * many accounts carries the list once. A node with neither list, or accounts
 * with no node, is refused, never ignored: the register would list rows the
 * node does not count.
 */
function parseSankeyFlow(
  flowNode: string | undefined,
  flowAccountIds: string | undefined,
  accountIds: string | undefined,
): SankeyFlowFilter | undefined {
  const node = assertStringParam(flowNode, "flowNode");
  const ownAccounts = assertStringParam(flowAccountIds, "flowAccountIds");
  if (node === undefined && ownAccounts === undefined) return undefined;
  const accounts = ownAccounts ?? assertStringParam(accountIds, "accountIds");
  if (!node || !accounts) {
    throw new BadRequestException(
      tr(
        "errors.params.bothRequired",
        'Values for both "flowNode" and "flowAccountIds" are required',
        { param: "flowNode", other: "flowAccountIds" },
      ),
    );
  }
  if (!SANKEY_FLOW_NODE_PATTERN.test(node)) {
    throw new BadRequestException(
      tr(
        "errors.params.mustBeOneOf",
        `The value of "flowNode" must be one of: ${SANKEY_FLOW_NODE_OPTIONS}`,
        { param: "flowNode", options: SANKEY_FLOW_NODE_OPTIONS },
      ),
    );
  }
  const scopeAccountIds = parseUuids(accounts);
  if (!scopeAccountIds || scopeAccountIds.length > MAX_FILTER_IDS) {
    throw new BadRequestException(
      tr(
        "errors.params.mustNameAccounts",
        `The value of "flowAccountIds" must name between 1 and ${MAX_FILTER_IDS} accounts`,
        { param: "flowAccountIds", max: MAX_FILTER_IDS },
      ),
    );
  }
  return { node, scopeAccountIds };
}

/**
 * The Cash Flow Sankey is the owner's report (its route admits no delegate),
 * and this filter tells the reader what kind of account is on the other side
 * of a transfer, which a delegate's register masks. So it is the owner's too.
 */
function assertSankeyFlowAllowed(
  req: { user: { isActing?: boolean } },
  sankeyFlow: SankeyFlowFilter | undefined,
): void {
  if (!sankeyFlow || !req.user.isActing) return;
  throw new ForbiddenException(
    tr(
      "errors.delegation.actionNotAvailableAsDelegate",
      "This action isn't available while you're acting on behalf of another user. Only the account owner can do this.",
    ),
  );
}

/** The register's row-level filter query parameters, as they arrive. */
interface RawRowNarrowing {
  statuses?: string;
  originalCurrencyCodes?: string;
  hasAttachments?: boolean;
  tagKey?: string;
  tagKeyOp?: string;
  tagKeyValue?: string;
}

/**
 * The register's row-level filters, validated: one parser for the list, its
 * export and the totals drawn beside it, so a value reads the same on each.
 */
function parseRowNarrowing(raw: RawRowNarrowing): RegisterRowNarrowing {
  return {
    statuses: parseTransactionStatuses(
      assertStringParam(raw.statuses, "statuses"),
    ),
    originalCurrencyCodes: parseCurrencyCodes(
      assertStringParam(raw.originalCurrencyCodes, "originalCurrencyCodes"),
    ),
    hasAttachments: raw.hasAttachments,
    tagKeyFilter: parseTagKeyFilter(
      assertStringParam(raw.tagKey, "tagKey"),
      assertStringParam(raw.tagKeyOp, "tagKeyOp"),
      assertStringParam(raw.tagKeyValue, "tagKeyValue"),
    ),
  };
}

/** One bound of the amount filter; a value that is no number is refused. */
function parseAmountBound(
  value: string | undefined,
  param: "amountFrom" | "amountTo",
): number | undefined {
  if (value === undefined) return undefined;
  const bound = parseFloat(value);
  if (isNaN(bound)) {
    throw new BadRequestException(
      tr(
        "errors.params.mustBeNumber",
        `The value of "${param}" must be a number`,
        { param },
      ),
    );
  }
  return bound;
}

/** The amount filter's three query parameters, validated. */
function parseAmountRange(
  amountFrom: string | undefined,
  amountTo: string | undefined,
  amountDirection: string | undefined,
): AmountRange {
  return {
    amountFrom: parseAmountBound(amountFrom, "amountFrom"),
    amountTo: parseAmountBound(amountTo, "amountTo"),
    amountDirection: parseAmountDirection(amountDirection),
  };
}

/** The register's filter query parameters, as they arrive. */
interface RawRegisterFilters extends RawRowNarrowing {
  reportSide?: IncomeExpenseSide;
  floatBudgetId?: string;
  floatCategoryId?: string;
  flowNode?: string;
  flowAccountIds?: string;
  accountId?: string;
  accountIds?: string;
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  categoryIds?: string;
  payeeId?: string;
  payeeIds?: string;
  excludePayeeIds?: string;
  includeInvestmentBrokerage?: boolean;
  search?: string;
  amountFrom?: string;
  amountTo?: string;
  amountDirection?: string;
  tagIds?: string;
  sortBy?: string;
  sortDirection?: string;
  externalId?: string;
}

/** The register's filters parsed, with the scope the query runs in. */
interface RegisterListing extends RegisterRowNarrowing, AmountRange {
  reportSide?: IncomeExpenseSide;
  budgetFloat?: FloatRegisterFilter;
  sankeyFlow?: SankeyFlowFilter;
  userId: string;
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  categoryIds?: string[];
  payeeIds?: string[];
  excludePayeeIds?: string[];
  includeInvestmentBrokerage: boolean;
  search?: string;
  tagIds?: string[];
  sortBy: TransactionSortSelection["sortBy"];
  sortDirection: TransactionSortSelection["sortDirection"];
  jointAccountIds: string[];
  externalId?: string;
}

/** The Swagger entry for `amountDirection`, one for every route that takes it. */
function AmountDirectionApiQuery() {
  return ApiQuery({
    name: "amountDirection",
    required: false,
    enum: AMOUNT_DIRECTIONS,
    description:
      "How amountFrom and amountTo read the sign. Left out, they bound the signed amount. With `any`, `in` or `out` they bound its size (20 to 30 matches -25 and 25), and `in` / `out` also keep only money in / money out, with or without a bound",
  });
}

/**
 * The Swagger entries for the register's row-level filters, shared by the
 * list, its export and every totals route that takes them.
 */
function RowNarrowingApiQueries() {
  return applyDecorators(
    ApiQuery({
      name: "statuses",
      required: false,
      description:
        "Filter by reconciliation statuses (comma-separated: UNRECONCILED, CLEARED, RECONCILED, VOID)",
    }),
    ApiQuery({
      name: "originalCurrencyCodes",
      required: false,
      description:
        "Filter by the currency a transaction was entered in (comma-separated ISO codes, foreign-currency entries only)",
    }),
    ApiQuery({
      name: "hasAttachments",
      required: false,
      description:
        "Filter by attachment presence (true = only with attachments, false = only without)",
    }),
    ApiQuery({
      name: "tagKey",
      required: false,
      description: "Filter by the key of a KEY:VALUE tag (e.g. country)",
    }),
    ApiQuery({
      name: "tagKeyOp",
      required: false,
      enum: TAG_KEY_FILTER_OPS,
      description: "With tagKey: the condition on its value (default hasValue)",
    }),
    ApiQuery({
      name: "tagKeyValue",
      required: false,
      description:
        "With tagKeyOp contains or notContains: the text to look for in the value",
    }),
  );
}

/**
 * The Swagger entries for the register's filters, shared by the paged list
 * and its export so the two routes document the same query.
 */
function RegisterFilterApiQueries() {
  return applyDecorators(
    AmountDirectionApiQuery(),
    RowNarrowingApiQueries(),
    ApiQuery({
      name: "accountId",
      required: false,
      description:
        "Filter by account ID (single value, deprecated - use accountIds)",
    }),
    ApiQuery({
      name: "accountIds",
      required: false,
      description: "Filter by account IDs (comma-separated)",
    }),
    ApiQuery({
      name: "startDate",
      required: false,
      description: "Filter by start date (YYYY-MM-DD)",
    }),
    ApiQuery({
      name: "endDate",
      required: false,
      description: "Filter by end date (YYYY-MM-DD)",
    }),
    ApiQuery({
      name: "categoryId",
      required: false,
      description:
        "Filter by category ID (single value, deprecated - use categoryIds)",
    }),
    ApiQuery({
      name: "categoryIds",
      required: false,
      description:
        "Filter by category IDs (comma-separated, also matches split transactions)",
    }),
    ApiQuery({
      name: "payeeId",
      required: false,
      description:
        "Filter by payee ID (single value, deprecated - use payeeIds)",
    }),
    ApiQuery({
      name: "payeeIds",
      required: false,
      description: "Filter by payee IDs (comma-separated)",
    }),
    ApiQuery({
      name: "excludePayeeIds",
      required: false,
      description:
        "Hide these payees (comma-separated); transactions with no payee are kept",
    }),
    ApiQuery({
      name: "includeInvestmentBrokerage",
      required: false,
      description:
        "Include transactions from investment brokerage accounts (default: false)",
    }),
    ApiQuery({
      name: "search",
      required: false,
      description: SEARCH_PARAM_DESCRIPTION,
    }),
    ApiQuery({
      name: "amountFrom",
      required: false,
      description: "Filter by minimum amount (inclusive)",
    }),
    ApiQuery({
      name: "amountTo",
      required: false,
      description: "Filter by maximum amount (inclusive)",
    }),
    ApiQuery({
      name: "tagIds",
      required: false,
      description: "Filter by tag IDs (comma-separated)",
    }),
    ApiQuery({
      name: "sortBy",
      required: false,
      description: `Column to sort the register by (default: date). One of: ${TRANSACTION_SORT_FIELDS.join(", ")}`,
    }),
    ApiQuery({
      name: "sortDirection",
      required: false,
      description: "Sort direction: asc or desc (default: desc)",
    }),
    ApiQuery({
      name: "reportSide",
      required: false,
      enum: IncomeExpenseSide,
      description: "Contributing postings from the Income vs Expenses bar",
    }),
    ApiQuery({
      name: "floatBudgetId",
      required: false,
      description:
        "Only what this budget's float counts: the postings in the budget's accounts no line of it claims (Where the Float Went)",
    }),
    ApiQuery({
      name: "floatCategoryId",
      required: false,
      description:
        "With floatBudgetId: one row of the float's breakdown, a category ID or `uncategorized`",
    }),
    ApiQuery({
      name: "flowNode",
      required: false,
      description: `Only the transfers one Cash Flow Sankey node counts: ${SANKEY_FLOW_NODE_OPTIONS}. Requires flowAccountIds or accountIds`,
    }),
    ApiQuery({
      name: "flowAccountIds",
      required: false,
      description:
        "With flowNode: the accounts the report covered, comma-separated. A transfer between two of them is not listed. Defaults to accountIds",
    }),
    ApiQuery({
      name: "externalId",
      required: false,
      description:
        "Only the transaction created with this externalId (exact match, non-empty). Combine with accountIds to name the account, since a key is unique per account; a row in an investment brokerage account also needs includeInvestmentBrokerage=true.",
    }),
  );
}

/**
 * The acting identity for transfer endpoints: the effective user is the
 * ledger being operated on (the owner while a delegate is acting), the real
 * user is the authenticated human whose delegations decide cross-owner
 * access. For a normal user both are the same id.
 */
function transferActorFrom(req: {
  user: { id: string; realUserId?: string };
}): TransferActor {
  return {
    effectiveUserId: req.user.id,
    realUserId: req.user.realUserId ?? req.user.id,
  };
}

@ApiTags("Transactions")
@AllowPat()
@Controller("transactions")
@UseGuards(AuthGuard("jwt"))
@UseInterceptors(DelegateTransferMaskInterceptor)
@ApiBearerAuth()
export class TransactionsController {
  constructor(
    private readonly transactionsService: TransactionsService,
    private readonly delegationService: DelegationService,
    private readonly jointAccounts: JointAccountsService,
    private readonly crossOwnerAccess: CrossOwnerAccessService,
    private readonly jointRegister: JointRegisterService,
    private readonly bulkCreateService: TransactionBulkCreateService,
    private readonly conversionService: TransactionConversionService,
  ) {}

  /**
   * The own-context read scope for a transaction query (joint-accounts spec):
   * which user id the query runs as, and the already-authorized joint account
   * ids its ownership predicate may be widened by. One definition on purpose
   * -- the register, its summary, its grouped totals and its monthly totals
   * must see the same rows, or a joint account's detail page shows a balance
   * chart with no cash flow, categories or payees beside it.
   *
   * A query filtered to exactly one joint account runs entirely as the OWNER,
   * so every derived value (category descendant expansion, number/date-format
   * parsing of the search term, the money math) behaves byte-identically to
   * the owner's own view. A mixed or unfiltered query keeps the caller's own
   * scope and widens it by exactly the authorized joint ids.
   *
   * Acting delegates never take this path: their scope is the delegation's
   * readable set, resolved by each endpoint that allows delegate access. The
   * guard is here rather than only at the call sites because widening an
   * OWNER-scoped query by the delegate's own joint ids would mix two ledgers.
   */
  private async resolveOwnContextJointScope(
    req: { user: { id: string; realUserId?: string; isActing?: boolean } },
    requestedAccountIds?: string[],
  ): Promise<{ userId: string; jointAccountIds: string[] }> {
    if (req.user.isActing) {
      return { userId: req.user.id, jointAccountIds: [] };
    }
    const realUserId = req.user.realUserId ?? req.user.id;
    const jointSet = await this.jointAccounts.jointAccountIdSetFor(realUserId);
    if (jointSet.size === 0) {
      return { userId: req.user.id, jointAccountIds: [] };
    }
    if (
      requestedAccountIds?.length === 1 &&
      jointSet.has(requestedAccountIds[0])
    ) {
      const access = await this.jointAccounts.jointAccessFor(
        realUserId,
        requestedAccountIds[0],
        "read",
      );
      return { userId: access.ownerUserId, jointAccountIds: [] };
    }
    return {
      userId: req.user.id,
      jointAccountIds:
        requestedAccountIds && requestedAccountIds.length > 0
          ? requestedAccountIds.filter((id) => jointSet.has(id))
          : [...jointSet],
    };
  }

  /**
   * A float filter reads the owner's budget (its lines, its exclusions), so a
   * delegate may send one only when the owner shared the Budgets section:
   * the register's routes allow delegates, and `@DelegateRequiresSection`
   * guards the budget routes only. Refused before the budget is read, so a
   * delegate without the section learns nothing about which budgets exist.
   */
  private async assertFloatFilterAllowed(
    req: { user: { isActing?: boolean; delegationId?: string } },
    budgetFloat: FloatRegisterFilter | undefined,
  ): Promise<void> {
    if (!budgetFloat || !req.user.isActing) return;
    const granted =
      req.user.delegationId !== undefined &&
      (await this.delegationService.hasSection(
        req.user.delegationId,
        "budgets",
      ));
    if (!granted) {
      throw new ForbiddenException(
        tr(
          "errors.delegation.sectionNotGranted",
          "The account owner has not shared the Budgets section with you.",
          { sectionLabel: "Budgets" },
        ),
      );
    }
  }

  /**
   * The shared-expenses routes admit no personal access token, so a token may
   * not write a link through a create either: it could not remove it again.
   */
  private assertLinkNotByToken(
    req: object,
    rows: readonly (CreateTransactionDto | undefined)[],
  ): void {
    if (!admittedPatOf(req) || !rows.some((row) => row?.sharedEntryId)) return;
    throw new ForbiddenException(
      tr(
        "errors.transactions.sharedEntryNotForTokens",
        "A personal access token cannot link a transaction to a shared expense. Leave out sharedEntryId, or sign in to link it.",
      ),
    );
  }

  @Post()
  @ApiOperation({ summary: "Create a new transaction" })
  @ApiResponse({ status: 201, description: "Transaction created successfully" })
  @ApiResponse({
    status: 200,
    description:
      "The externalId was already used in the account: the existing transaction, unchanged",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegatedAccountParam("accountId")
  @DelegatedBodyAccounts(
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("create")
  async create(
    @Request() req,
    @Body() createTransactionDto: CreateTransactionDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertLinkNotByToken(req, [createTransactionDto]);
    // Own context targeting an account the caller does not own: the joint
    // register path (authorizes the joint grant, then writes as the owner).
    const outcome =
      !req.user.isActing &&
      !(await this.crossOwnerAccess.isAccountOwnedBy(
        createTransactionDto.accountId,
        req.user.id,
      ))
        ? await this.jointRegister.createWithOutcome(
            req.user.realUserId ?? req.user.id,
            createTransactionDto,
          )
        : // An acting delegate writes as the owner but is not the owner: the
          // owner's structural rules would land in accounts the delegate guard
          // never checked (no moving money via an account the delegate cannot
          // access).
          await this.transactionsService.createWithOutcome(
            req.user.id,
            createTransactionDto,
            { actorIsNotOwner: req.user.isActing === true },
          );
    // A repeated externalId created nothing: say so with the status, so a
    // single-row client can tell a retry's answer from a new row.
    if (!outcome.created) res.status(HttpStatus.OK);
    return outcome.transaction;
  }

  @Get()
  @ApiOperation({ summary: "Get all transactions for the authenticated user" })
  @RegisterFilterApiQueries()
  @ApiQuery({
    name: "page",
    required: false,
    description: "Page number (1-indexed, default: 1)",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    description: PAGINATION_LIMIT_DESCRIPTION,
  })
  @ApiQuery({
    name: "targetTransactionId",
    required: false,
    description:
      "Navigate to the page containing this transaction ID (overrides page parameter)",
  })
  @ApiResponse({
    status: 200,
    description: "List of transactions retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  async findAll(
    @Request() req,
    @Query("accountId") accountId?: string,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryId") categoryId?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeId") payeeId?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("includeInvestmentBrokerage", new ParseBoolPipe({ optional: true }))
    includeInvestmentBrokerage?: boolean,
    @Query("search") search?: string,
    @Query("targetTransactionId") targetTransactionId?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query("statuses") statusesParam?: string,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("sortBy") sortBy?: string,
    @Query("sortDirection") sortDirection?: string,
    @Query("externalId") externalId?: string,
    @Query(
      "reportSide",
      new ParseEnumPipe(IncomeExpenseSide, { optional: true }),
    )
    reportSide?: IncomeExpenseSide,
    @Query("floatBudgetId") floatBudgetId?: string,
    @Query("floatCategoryId") floatCategoryId?: string,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("flowNode") flowNode?: string,
    @Query("flowAccountIds") flowAccountIds?: string,
    @Query("amountDirection") amountDirection?: string,
  ) {
    // Validate pagination parameters
    if (page !== undefined) {
      const pageNum = parseInt(page, 10);
      if (isNaN(pageNum) || pageNum < 1) {
        throw new BadRequestException(
          tr(
            "errors.transactions.pagePositiveInteger",
            "page must be a positive integer",
          ),
        );
      }
      assertPageWithinMax(pageNum);
    }

    if (limit !== undefined) {
      const limitNum = parseInt(limit, 10);
      if (isNaN(limitNum) || limitNum < 1) {
        throw new BadRequestException(
          tr(
            "errors.transactions.limitPositiveInteger",
            "limit must be a positive integer",
          ),
        );
      }
      assertPageLimitWithinMax(limitNum);
    }

    if (targetTransactionId && !UUID_REGEX.test(targetTransactionId)) {
      throw new BadRequestException(
        tr(
          "errors.params.mustBeUuid",
          'The value of "targetTransactionId" must be a valid UUID',
          { param: "targetTransactionId" },
        ),
      );
    }

    const listing = await this.resolveRegisterListing(req, {
      accountId,
      accountIds,
      startDate,
      endDate,
      categoryId,
      categoryIds,
      payeeId,
      payeeIds,
      excludePayeeIds,
      includeInvestmentBrokerage,
      search,
      amountFrom,
      amountTo,
      amountDirection,
      tagIds: tagIdsParam,
      statuses: statusesParam,
      tagKey,
      tagKeyOp,
      tagKeyValue,
      originalCurrencyCodes,
      hasAttachments,
      sortBy,
      sortDirection,
      externalId,
      reportSide,
      floatBudgetId,
      floatCategoryId,
      flowNode,
      flowAccountIds,
    });
    if (listing === null) {
      // The same page and page size a listing with rows would report.
      const empty = clampPagination(
        page ? parseInt(page, 10) : undefined,
        limit ? parseInt(limit, 10) : undefined,
      );
      return {
        data: [],
        pagination: buildPaginationMeta(empty.page, empty.limit, 0),
      };
    }

    return this.findRegisterPage(
      listing,
      page ? parseInt(page, 10) : undefined,
      limit ? parseInt(limit, 10) : undefined,
      targetTransactionId,
    );
  }

  @Get("export")
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({
    summary:
      "Every transaction matching the register's filters, in register order, for a CSV export",
  })
  @RegisterFilterApiQueries()
  @ApiResponse({
    status: 200,
    description:
      "All matching transactions in one response, each with only the fields the export writes",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  async exportRegister(
    @Request() req,
    @Query("accountId") accountId?: string,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryId") categoryId?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeId") payeeId?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("includeInvestmentBrokerage", new ParseBoolPipe({ optional: true }))
    includeInvestmentBrokerage?: boolean,
    @Query("search") search?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query("statuses") statusesParam?: string,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("sortBy") sortBy?: string,
    @Query("sortDirection") sortDirection?: string,
    @Query("externalId") externalId?: string,
    @Query(
      "reportSide",
      new ParseEnumPipe(IncomeExpenseSide, { optional: true }),
    )
    reportSide?: IncomeExpenseSide,
    @Query("floatBudgetId") floatBudgetId?: string,
    @Query("floatCategoryId") floatCategoryId?: string,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("flowNode") flowNode?: string,
    @Query("flowAccountIds") flowAccountIds?: string,
    @Query("amountDirection") amountDirection?: string,
  ): Promise<{ data: TransactionExportRow[] }> {
    const listing = await this.resolveRegisterListing(req, {
      accountId,
      accountIds,
      startDate,
      endDate,
      categoryId,
      categoryIds,
      payeeId,
      payeeIds,
      excludePayeeIds,
      includeInvestmentBrokerage,
      search,
      amountFrom,
      amountTo,
      amountDirection,
      tagIds: tagIdsParam,
      statuses: statusesParam,
      tagKey,
      tagKeyOp,
      tagKeyValue,
      originalCurrencyCodes,
      hasAttachments,
      sortBy,
      sortDirection,
      externalId,
      reportSide,
      floatBudgetId,
      floatCategoryId,
      flowNode,
      flowAccountIds,
    });
    if (listing === null) return { data: [] };

    const data = await collectRegisterExportRows({
      fetchRows: () =>
        this.transactionsService.findRegisterExportRows(
          listing.userId,
          listing,
        ),
      readableAccountIds: () =>
        this.crossOwnerAccess.readableAccountIdSetFor(
          req.user.realUserId ?? req.user.id,
        ),
      isActing: req.user.isActing === true,
    });
    return { data };
  }

  /**
   * The register's filters, validated and parsed, and the scope the query
   * runs in -- one definition for the paged list and its export, so a file
   * holds exactly the rows the register shows. Null means an acting delegate
   * can read none of the requested accounts: the answer is no rows, never an
   * unfiltered query, which would leak the whole owner ledger.
   */
  private async resolveRegisterListing(
    req: {
      user: {
        id: string;
        realUserId?: string;
        isActing?: boolean;
        // Present whenever isActing is.
        delegationId: string;
      };
    },
    raw: RawRegisterFilters,
  ): Promise<RegisterListing | null> {
    validateDateParam(raw.startDate, "startDate");
    validateDateParam(raw.endDate, "endDate");

    const sanitizedSearch = searchParam(raw.search);
    // An exact match, so never trimmed or truncated: a key longer than any
    // stored one simply matches nothing. An empty one is refused, as a create
    // refuses it, rather than read as a filter no row can satisfy.
    const externalIdFilter = assertStringParam(raw.externalId, "externalId");
    if (externalIdFilter === "") {
      throw new BadRequestException(
        tr("errors.params.isRequired", 'A value for "externalId" is required', {
          param: "externalId",
        }),
      );
    }

    const amountRange = parseAmountRange(
      raw.amountFrom,
      raw.amountTo,
      raw.amountDirection,
    );
    const rowNarrowing = parseRowNarrowing(raw);
    const sort = parseTransactionSort(raw.sortBy, raw.sortDirection);
    const budgetFloat = parseFloatFilter(
      raw.floatBudgetId,
      raw.floatCategoryId,
    );
    await this.assertFloatFilterAllowed(req, budgetFloat);
    const sankeyFlow = parseSankeyFlow(
      raw.flowNode,
      raw.flowAccountIds,
      raw.accountIds,
    );
    assertSankeyFlowAllowed(req, sankeyFlow);

    let effectiveAccountIds = parseIds(raw.accountIds, raw.accountId);
    let registerUserId = req.user.id;
    let jointAccountIds: string[] = [];
    if (req.user.isActing) {
      // A delegate only ever sees transactions for the accounts they were
      // granted READ on. Intersect any requested ids with the readable set.
      const readable = await this.delegationService.readableAccountIds(
        req.user.delegationId,
      );
      const readableSet = new Set(readable);
      effectiveAccountIds =
        effectiveAccountIds && effectiveAccountIds.length > 0
          ? effectiveAccountIds.filter((id) => readableSet.has(id))
          : readable;
      if (effectiveAccountIds.length === 0) return null;
    } else if (!raw.reportSide && !budgetFloat && !sankeyFlow) {
      // The report and the budget read the owner ledger. The ordinary
      // register also includes joint accounts.
      const scope = await this.resolveOwnContextJointScope(
        req,
        effectiveAccountIds,
      );
      registerUserId = scope.userId;
      jointAccountIds = scope.jointAccountIds;
    }

    return {
      userId: registerUserId,
      accountIds: effectiveAccountIds,
      startDate: raw.startDate,
      endDate: raw.endDate,
      categoryIds: parseCategoryIds(raw.categoryIds ?? raw.categoryId),
      payeeIds: parseIds(raw.payeeIds, raw.payeeId),
      excludePayeeIds: parseUuids(
        assertStringParam(raw.excludePayeeIds, "excludePayeeIds"),
      ),
      includeInvestmentBrokerage: raw.includeInvestmentBrokerage === true,
      search: sanitizedSearch,
      ...amountRange,
      tagIds: parseUuids(raw.tagIds),
      ...rowNarrowing,
      sortBy: sort.sortBy,
      sortDirection: sort.sortDirection,
      jointAccountIds,
      externalId: externalIdFilter,
      reportSide: raw.reportSide,
      budgetFloat,
      sankeyFlow,
    };
  }

  private findRegisterPage(
    listing: RegisterListing,
    page?: number,
    limit?: number,
    targetTransactionId?: string,
  ) {
    return this.transactionsService.findAll(
      listing.userId,
      listing.accountIds,
      listing.startDate,
      listing.endDate,
      listing.categoryIds,
      listing.payeeIds,
      page,
      limit,
      listing.includeInvestmentBrokerage,
      listing.search,
      targetTransactionId,
      listing.amountFrom,
      listing.amountTo,
      listing.tagIds,
      listing.statuses,
      listing.sortBy,
      listing.sortDirection,
      listing.tagKeyFilter,
      listing.originalCurrencyCodes,
      listing.hasAttachments,
      listing.jointAccountIds,
      listing.externalId,
      listing.reportSide,
      listing.budgetFloat,
      listing.excludePayeeIds,
      listing.sankeyFlow,
      { amountDirection: listing.amountDirection },
    );
  }

  @Get("summary")
  @ApiOperation({ summary: "Get transaction summary statistics" })
  @ApiQuery({
    name: "accountId",
    required: false,
    description: "Filter by account ID (deprecated - use accountIds)",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Filter by account IDs (comma-separated)",
  })
  @ApiQuery({
    name: "startDate",
    required: false,
    description: "Filter by start date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "endDate",
    required: false,
    description: "Filter by end date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "categoryId",
    required: false,
    description: "Filter by category ID (deprecated - use categoryIds)",
  })
  @ApiQuery({
    name: "categoryIds",
    required: false,
    description: "Filter by category IDs (comma-separated)",
  })
  @ApiQuery({
    name: "payeeId",
    required: false,
    description: "Filter by payee ID (deprecated - use payeeIds)",
  })
  @ApiQuery({
    name: "payeeIds",
    required: false,
    description: "Filter by payee IDs (comma-separated)",
  })
  @ApiQuery({
    name: "search",
    required: false,
    description: SEARCH_PARAM_DESCRIPTION,
  })
  @ApiQuery({
    name: "amountFrom",
    required: false,
    description: "Filter by minimum amount (inclusive)",
  })
  @ApiQuery({
    name: "amountTo",
    required: false,
    description: "Filter by maximum amount (inclusive)",
  })
  @AmountDirectionApiQuery()
  @RowNarrowingApiQueries()
  @ApiQuery({
    name: "investmentPostings",
    required: false,
    type: Boolean,
    description:
      "A category figure (the category page): leave investment cash rows out and add the categorized charges and distributions of investment transactions",
  })
  @ApiQuery({
    name: "excludePayeeIds",
    required: false,
    description:
      "Hide these payees (comma-separated); transactions with no payee are kept",
  })
  @ApiResponse({
    status: 200,
    description: "Transaction summary retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getSummary(
    @Request() req,
    @Query("accountId") accountId?: string,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryId") categoryId?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeId") payeeId?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("search") search?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query("investmentPostings", new ParseBoolPipe({ optional: true }))
    investmentPostings?: boolean,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("amountDirection") amountDirection?: string,
    @Query("statuses") statuses?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
  ) {
    validateDateParam(startDate, "startDate");
    validateDateParam(endDate, "endDate");

    const amountRange = parseAmountRange(amountFrom, amountTo, amountDirection);
    const registerFilters = {
      amountDirection: amountRange.amountDirection,
      ...parseRowNarrowing({
        statuses,
        originalCurrencyCodes,
        hasAttachments,
        tagKey,
        tagKeyOp,
        tagKeyValue,
      }),
    };

    const effectiveAccountIds = parseIds(accountIds, accountId);
    // Own context: a jointly shared account's money-in/money-out reads the
    // same rows its register does.
    const scope = await this.resolveOwnContextJointScope(
      req,
      effectiveAccountIds,
    );

    return this.transactionsService.getSummary(
      scope.userId,
      effectiveAccountIds,
      startDate,
      endDate,
      parseCategoryIds(categoryIds ?? categoryId),
      parseIds(payeeIds, payeeId),
      searchParam(search),
      amountRange.amountFrom,
      amountRange.amountTo,
      parseUuids(tagIdsParam),
      scope.jointAccountIds,
      investmentPostings === true,
      parseUuids(assertStringParam(excludePayeeIds, "excludePayeeIds")),
      registerFilters,
    );
  }

  @Get("grouped-totals")
  @ApiOperation({
    summary:
      "Get transaction totals grouped by category or payee under the same filters as the summary",
  })
  @ApiQuery({
    name: "groupBy",
    required: true,
    enum: ["category", "payee"],
    description: "Group rows by category or payee",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Filter by account IDs (comma-separated)",
  })
  @ApiQuery({
    name: "startDate",
    required: false,
    description: "Filter by start date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "endDate",
    required: false,
    description: "Filter by end date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "categoryIds",
    required: false,
    description:
      "Filter by category IDs (comma-separated, supports the pseudo-ids 'uncategorized', 'transfer', 'income' and 'expense')",
  })
  @ApiQuery({
    name: "payeeIds",
    required: false,
    description: "Filter by payee IDs (comma-separated)",
  })
  @ApiQuery({
    name: "tagIds",
    required: false,
    description: "Filter by tag IDs (comma-separated)",
  })
  @ApiQuery({
    name: "search",
    required: false,
    description: SEARCH_PARAM_DESCRIPTION,
  })
  @ApiQuery({
    name: "amountFrom",
    required: false,
    description: "Filter by minimum amount (inclusive)",
  })
  @ApiQuery({
    name: "amountTo",
    required: false,
    description: "Filter by maximum amount (inclusive)",
  })
  @AmountDirectionApiQuery()
  @RowNarrowingApiQueries()
  @ApiQuery({
    name: "limit",
    required: false,
    description: "Maximum number of groups returned (default 100, max 500)",
  })
  @ApiQuery({
    name: "includeUnreconciledBeforeStart",
    required: false,
    description:
      "When true, also include transactions dated before startDate that are not yet reconciled (used by the credit-card cycle spending widget)",
  })
  @ApiQuery({
    name: "excludePayeeIds",
    required: false,
    description:
      "Hide these payees (comma-separated); transactions with no payee are kept",
  })
  @ApiResponse({
    status: 200,
    description: "Grouped totals retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getGroupedTotals(
    @Request() req,
    @Query("groupBy") groupBy?: string,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query("search") search?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("limit") limit?: string,
    @Query("includeUnreconciledBeforeStart")
    includeUnreconciledBeforeStart?: string,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("amountDirection") amountDirection?: string,
    @Query("statuses") statuses?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
  ) {
    if (groupBy !== "category" && groupBy !== "payee") {
      throw new BadRequestException(
        tr(
          "errors.params.mustBeOneOf",
          'The value of "groupBy" must be one of: category, payee',
          { param: "groupBy", options: "category, payee" },
        ),
      );
    }

    validateDateParam(startDate, "startDate");
    validateDateParam(endDate, "endDate");

    const amountRange = parseAmountRange(amountFrom, amountTo, amountDirection);
    const parsedLimit = limit !== undefined ? parseInt(limit, 10) : undefined;
    if (parsedLimit !== undefined && (isNaN(parsedLimit) || parsedLimit < 1)) {
      throw new BadRequestException(
        tr(
          "errors.transactions.limitMustBePositive",
          "limit must be a positive number",
        ),
      );
    }

    const effectiveAccountIds = parseUuids(accountIds);
    // Own context: a jointly shared account's top categories / top payees
    // read the same rows its register does.
    const scope = await this.resolveOwnContextJointScope(
      req,
      effectiveAccountIds,
    );

    return this.transactionsService.getGroupedTotals(scope.userId, {
      groupBy,
      accountIds: effectiveAccountIds,
      startDate,
      endDate,
      categoryIds: parseCategoryIds(categoryIds),
      payeeIds: parseUuids(payeeIds),
      excludePayeeIds: parseUuids(
        assertStringParam(excludePayeeIds, "excludePayeeIds"),
      ),
      tagIds: parseUuids(tagIdsParam),
      search: searchParam(search),
      ...amountRange,
      ...parseRowNarrowing({
        statuses,
        originalCurrencyCodes,
        hasAttachments,
        tagKey,
        tagKeyOp,
        tagKeyValue,
      }),
      limit: parsedLimit,
      includeUnreconciledBeforeStart: includeUnreconciledBeforeStart === "true",
      jointAccountIds: scope.jointAccountIds,
    });
  }

  @Get("tag-key-breakdown")
  @ApiOperation({
    summary: "Spending broken down by the value of a KEY:VALUE tag key",
    description:
      "Value-weighted breakdown: each transaction's absolute amount is attributed to the value(s) of its `<key>:*` tags. Overlapping (a transaction tagged under several values counts under each). Rows are per-currency; the client converts to one display currency.",
  })
  @ApiQuery({
    name: "key",
    required: true,
    description:
      "Tag key (e.g. country). tagKeyOp and tagKeyValue narrow on it when tagKey is left out",
  })
  @ApiQuery({ name: "accountIds", required: false })
  @ApiQuery({ name: "startDate", required: false })
  @ApiQuery({ name: "endDate", required: false })
  @ApiQuery({ name: "categoryIds", required: false })
  @ApiQuery({ name: "payeeIds", required: false })
  @ApiQuery({ name: "excludePayeeIds", required: false })
  @ApiQuery({ name: "tagIds", required: false })
  @ApiQuery({
    name: "search",
    required: false,
    description: SEARCH_PARAM_DESCRIPTION,
  })
  @ApiQuery({ name: "amountFrom", required: false })
  @ApiQuery({ name: "amountTo", required: false })
  @AmountDirectionApiQuery()
  @RowNarrowingApiQueries()
  @ApiQuery({ name: "limit", required: false })
  @ApiResponse({ status: 200, description: "Breakdown retrieved successfully" })
  @ApiResponse({ status: 400, description: "Missing or invalid key" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getTagKeyBreakdown(
    @Request() req,
    @Query("key") key?: string,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query("search") search?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("limit") limit?: string,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("amountDirection") amountDirection?: string,
    @Query("statuses") statuses?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
  ) {
    const trimmedKey = (key ?? "").trim();
    if (trimmedKey === "" || trimmedKey.length > 100) {
      throw new BadRequestException(
        tr(
          "errors.transactions.tagKeyRequired",
          "A tag key (1-100 characters) is required",
        ),
      );
    }

    validateDateParam(startDate, "startDate");
    validateDateParam(endDate, "endDate");

    const amountRange = parseAmountRange(amountFrom, amountTo, amountDirection);
    const parsedLimit = limit !== undefined ? parseInt(limit, 10) : undefined;
    if (parsedLimit !== undefined && (isNaN(parsedLimit) || parsedLimit < 1)) {
      throw new BadRequestException(
        tr(
          "errors.transactions.limitMustBePositive",
          "limit must be a positive number",
        ),
      );
    }

    return this.transactionsService.getTagKeyBreakdown(
      req.user.id,
      trimmedKey,
      {
        accountIds: parseUuids(accountIds),
        startDate,
        endDate,
        categoryIds: parseCategoryIds(categoryIds),
        payeeIds: parseUuids(payeeIds),
        excludePayeeIds: parseUuids(
          assertStringParam(excludePayeeIds, "excludePayeeIds"),
        ),
        tagIds: parseUuids(tagIdsParam),
        search: searchParam(search),
        ...amountRange,
        // The key being broken down is the key the condition is about, unless
        // the register filters on another one.
        ...parseRowNarrowing({
          statuses,
          originalCurrencyCodes,
          hasAttachments,
          tagKey: tagKey ?? (tagKeyOp || tagKeyValue ? trimmedKey : undefined),
          tagKeyOp,
          tagKeyValue,
        }),
        limit: parsedLimit,
      },
    );
  }

  @Get("recurring-charges")
  @ApiOperation({
    summary:
      "Detect recurring charges (cadence and typical amount) within a date range, either on one account or for the given payees",
  })
  @ApiQuery({
    name: "accountId",
    required: false,
    description:
      "Detect charges recurring on this account (UUID). One of accountId or payeeIds is required.",
  })
  @ApiQuery({
    name: "payeeIds",
    required: false,
    description:
      "Payee IDs to inspect (comma-separated UUIDs). One of accountId or payeeIds is required.",
  })
  @ApiQuery({
    name: "startDate",
    required: true,
    description: "Start of the detection window (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "endDate",
    required: true,
    description: "End of the detection window (YYYY-MM-DD)",
  })
  @ApiResponse({
    status: 200,
    description: "Recurring charges retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getRecurringCharges(
    @Request() req,
    @Query("payeeIds") payeeIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("accountId") accountId?: string,
  ) {
    const parsedPayeeIds = parseUuids(payeeIds);
    const hasPayeeIds = !!parsedPayeeIds && parsedPayeeIds.length > 0;
    if (accountId !== undefined && !UUID_REGEX.test(accountId)) {
      throw new BadRequestException(
        tr("errors.common.invalidUuid", `Invalid UUID: ${accountId}`, {
          id: accountId,
        }),
      );
    }
    // Neither filter means "every payee in the ledger", which is a different
    // and far heavier question than either caller is asking; refuse rather
    // than answer it by accident.
    if (!hasPayeeIds && !accountId) {
      throw new BadRequestException(
        tr(
          "errors.params.eitherRequired",
          'A value for either "accountId" or "payeeIds" is required',
          { param: "accountId", other: "payeeIds" },
        ),
      );
    }
    if (!startDate || !endDate) {
      throw new BadRequestException(
        tr(
          "errors.params.bothRequired",
          'Values for both "startDate" and "endDate" are required',
          { param: "startDate", other: "endDate" },
        ),
      );
    }
    validateDateParam(startDate, "startDate");
    validateDateParam(endDate, "endDate");

    // A joint account reads natively in own context but its rows belong to the
    // owner, so detection has to run as them -- the same resolution the
    // register uses, and the reason an accountId cannot simply be pasted into
    // the caller's own query. `jointAccessFor` refuses an account the caller
    // has no read grant on. A delegate never reaches this handler: there is no
    // @AllowDelegate() here, so AccountDelegateGuard has already refused.
    const scope = accountId
      ? await this.resolveOwnContextJointScope(req, [accountId])
      : null;

    return this.transactionsService.getRecurringCharges(
      scope?.userId ?? req.user.id,
      startDate,
      endDate,
      { payeeIds: hasPayeeIds ? parsedPayeeIds : undefined, accountId },
    );
  }

  @Get("monthly-totals")
  @ApiOperation({ summary: "Get monthly transaction totals" })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Filter by account IDs (comma-separated)",
  })
  @ApiQuery({
    name: "startDate",
    required: false,
    description: "Filter by start date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "endDate",
    required: false,
    description: "Filter by end date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "categoryIds",
    required: false,
    description:
      "Filter by category IDs (comma-separated, supports the pseudo-ids 'uncategorized', 'transfer', 'income' and 'expense')",
  })
  @ApiQuery({
    name: "payeeIds",
    required: false,
    description: "Filter by payee IDs (comma-separated)",
  })
  @ApiQuery({
    name: "excludePayeeIds",
    required: false,
    description:
      "Hide these payees (comma-separated); transactions with no payee are kept",
  })
  @ApiQuery({
    name: "search",
    required: false,
    description: SEARCH_PARAM_DESCRIPTION,
  })
  @ApiQuery({
    name: "amountFrom",
    required: false,
    description: "Filter by minimum amount (inclusive)",
  })
  @ApiQuery({
    name: "amountTo",
    required: false,
    description: "Filter by maximum amount (inclusive)",
  })
  @AmountDirectionApiQuery()
  @RowNarrowingApiQueries()
  @ApiResponse({
    status: 200,
    description: "Monthly totals retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiQuery({ name: "reportSide", required: false, enum: IncomeExpenseSide })
  @ApiQuery({
    name: "floatBudgetId",
    required: false,
    description: "As on the register: only what this budget's float counts",
  })
  @ApiQuery({
    name: "floatCategoryId",
    required: false,
    description: "As on the register: one row of the float's breakdown",
  })
  @ApiQuery({
    name: "flowNode",
    required: false,
    description:
      "As on the register: only the transfers one Cash Flow Sankey node counts",
  })
  @ApiQuery({
    name: "flowAccountIds",
    required: false,
    description: "As on the register: the accounts the report covered",
  })
  @ApiQuery({
    name: "investmentPostings",
    required: false,
    type: Boolean,
    description:
      "A category figure (the category page): leave investment cash rows out and add the categorized charges and distributions of investment transactions",
  })
  @AllowDelegate()
  async getMonthlyTotals(
    @Request() req,
    @Query("accountIds") accountIds?: string,
    @Query("startDate") startDate?: string,
    @Query("endDate") endDate?: string,
    @Query("categoryIds") categoryIds?: string,
    @Query("payeeIds") payeeIds?: string,
    @Query("search") search?: string,
    @Query("amountFrom") amountFrom?: string,
    @Query("amountTo") amountTo?: string,
    @Query("tagIds") tagIdsParam?: string,
    @Query(
      "reportSide",
      new ParseEnumPipe(IncomeExpenseSide, { optional: true }),
    )
    reportSide?: IncomeExpenseSide,
    @Query("investmentPostings", new ParseBoolPipe({ optional: true }))
    investmentPostings?: boolean,
    @Query("floatBudgetId") floatBudgetId?: string,
    @Query("floatCategoryId") floatCategoryId?: string,
    @Query("excludePayeeIds") excludePayeeIds?: string,
    @Query("flowNode") flowNode?: string,
    @Query("flowAccountIds") flowAccountIds?: string,
    @Query("amountDirection") amountDirection?: string,
    @Query("statuses") statuses?: string,
    @Query("originalCurrencyCodes") originalCurrencyCodes?: string,
    @Query("hasAttachments", new ParseBoolPipe({ optional: true }))
    hasAttachments?: boolean,
    @Query("tagKey") tagKey?: string,
    @Query("tagKeyOp") tagKeyOp?: string,
    @Query("tagKeyValue") tagKeyValue?: string,
  ) {
    validateDateParam(startDate, "startDate");
    validateDateParam(endDate, "endDate");
    const budgetFloat = parseFloatFilter(floatBudgetId, floatCategoryId);
    await this.assertFloatFilterAllowed(req, budgetFloat);
    const sankeyFlow = parseSankeyFlow(flowNode, flowAccountIds, accountIds);
    assertSankeyFlowAllowed(req, sankeyFlow);

    const amountRange = parseAmountRange(amountFrom, amountTo, amountDirection);
    const registerFilters = {
      amountDirection: amountRange.amountDirection,
      ...parseRowNarrowing({
        statuses,
        originalCurrencyCodes,
        hasAttachments,
        tagKey,
        tagKeyOp,
        tagKeyValue,
      }),
    };

    let effectiveAccountIds = parseUuids(accountIds);
    let totalsUserId = req.user.id;
    let jointAccountIds: string[] = [];
    if (req.user.isActing) {
      const readable = await this.delegationService.readableAccountIds(
        req.user.delegationId,
      );
      const readableSet = new Set(readable);
      effectiveAccountIds =
        effectiveAccountIds && effectiveAccountIds.length > 0
          ? effectiveAccountIds.filter((id) => readableSet.has(id))
          : readable;
      if (effectiveAccountIds.length === 0) return [];
    } else if (!reportSide && !budgetFloat && !sankeyFlow) {
      // Own context: a jointly shared account's cash flow reads the same rows
      // its register does.
      const scope = await this.resolveOwnContextJointScope(
        req,
        effectiveAccountIds,
      );
      totalsUserId = scope.userId;
      jointAccountIds = scope.jointAccountIds;
    }

    return this.transactionsService.getMonthlyTotals(
      totalsUserId,
      effectiveAccountIds,
      startDate,
      endDate,
      parseCategoryIds(categoryIds),
      parseUuids(payeeIds),
      searchParam(search),
      amountRange.amountFrom,
      amountRange.amountTo,
      parseUuids(tagIdsParam),
      jointAccountIds,
      reportSide,
      investmentPostings === true,
      budgetFloat,
      parseUuids(assertStringParam(excludePayeeIds, "excludePayeeIds")),
      sankeyFlow,
      registerFilters,
    );
  }

  @Get("fx-fee-summary")
  @ApiOperation({
    summary:
      "Get monthly foreign-transaction fee totals for an account, grouped by the currency the transaction was paid in",
  })
  @ApiQuery({
    name: "accountId",
    required: true,
    description: "Account UUID",
  })
  @ApiResponse({
    status: 200,
    description:
      "Monthly foreign-transaction fee totals retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  async getFxFeeSummary(
    @Request() req,
    @Query("accountId", ParseUUIDPipe) accountId: string,
  ) {
    if (req.user.isActing) {
      // A delegate only sees fee analytics for accounts they can READ.
      const readable = await this.delegationService.readableAccountIds(
        req.user.delegationId,
      );
      if (!readable.includes(accountId)) return [];
    }
    return this.transactionsService.getFxFeeSummary(req.user.id, accountId);
  }

  @Get("fx-fee-totals")
  @ApiOperation({
    summary:
      "Get the Foreign Currency Fees report's totals across accounts: each month, quarter and year, the grand total and each period average, read once from the fees' aggregates",
  })
  @ApiResponse({
    status: 200,
    description: "Foreign-transaction fee totals retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  async getFxFeeTotals(@Request() req, @Query() query: FxFeeTotalsQueryDto) {
    let accountIds = query.accountIds;
    if (req.user.isActing) {
      // A delegate only sees fee analytics for accounts they can READ.
      const readable = new Set(
        await this.delegationService.readableAccountIds(req.user.delegationId),
      );
      accountIds = accountIds.filter((id) => readable.has(id));
    }
    return this.transactionsService.getFxFeeTotals(
      req.user.id,
      accountIds,
      query.currencyCodes,
    );
  }

  @Get("recent")
  @ApiOperation({
    summary:
      "Get recent transactions for quick-fill. Without a payee filter, returns last-N distinct (deduped by payee+category). With payeeId or payeeName, returns the raw last-N entries for that payee.",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    description: "Number of recent transactions (1-20, default 5)",
  })
  @ApiQuery({
    name: "payeeId",
    required: false,
    description: "Filter to transactions for this payee (UUID); disables dedup",
  })
  @ApiQuery({
    name: "payeeName",
    required: false,
    description:
      "Filter to transactions with this exact free-text payeeName; disables dedup",
  })
  @ApiResponse({
    status: 200,
    description: "Recent transactions retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getRecent(@Request() req, @Query() query: GetRecentTransactionsDto) {
    return this.transactionsService.getRecent(req.user.id, query.limit ?? 5, {
      payeeId: query.payeeId,
      payeeName: query.payeeName,
    });
  }

  @Get("filter-options")
  @ApiOperation({
    summary:
      "Payees, categories and original currencies used by the rows in the given accounts, for a register's filter pickers",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description:
      "Restrict to these account IDs (comma-separated). Omitted: every account the caller can read.",
  })
  @ApiResponse({ status: 200, description: "Filter options retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getFilterOptions(
    @Request() req,
    @Query("accountIds") accountIds?: string,
  ) {
    const requested = parseUuids(accountIds);
    if (req.user.isActing) {
      // A delegate sees the payees and categories of the accounts they were
      // granted READ on, and no others. An empty readable set is an empty
      // picker, never an unfiltered query over the owner's whole ledger.
      const readable = await this.delegationService.readableAccountIds(
        req.user.delegationId,
      );
      const readableSet = new Set(readable);
      const scopedIds =
        requested && requested.length > 0
          ? requested.filter((id) => readableSet.has(id))
          : readable;
      if (scopedIds.length === 0) {
        return { payees: [], categories: [], originalCurrencyCodes: [] };
      }
      return this.transactionsService.getRegisterFilterOptions(req.user.id, {
        accountIds: scopedIds,
      });
    }
    const scope = await this.resolveOwnContextJointScope(req, requested);
    return this.transactionsService.getRegisterFilterOptions(scope.userId, {
      accountIds: requested,
      jointAccountIds: scope.jointAccountIds,
    });
  }

  // ==================== Reconciliation Endpoints ====================
  // NOTE: These static-segment routes MUST be declared before the generic
  // :id param route below, otherwise NestJS matches "reconcile" as an :id
  // value and returns a 400 (ParseUUIDPipe rejects non-UUID strings).

  @Get("reconcile/stale")
  @ApiOperation({
    summary: "Accounts the user reconciles that have outstanding register rows",
  })
  @ApiResponse({ status: 200, description: "Stale reconciliation summary" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getStaleUnreconciled(@Request() req) {
    return this.transactionsService.getStaleUnreconciled(req.user.id);
  }

  @Get("reconcile/:accountId")
  @ApiOperation({ summary: "Get reconciliation data for an account" })
  @ApiParam({ name: "accountId", description: "Account UUID" })
  @ApiQuery({
    name: "statementDate",
    required: true,
    description: "Statement date (YYYY-MM-DD)",
  })
  @ApiQuery({
    name: "statementBalance",
    required: true,
    description: "Statement ending balance",
  })
  @ApiResponse({
    status: 200,
    description: "Reconciliation data retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Account not found" })
  getReconciliationData(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Query("statementDate") statementDate: string,
    @Query("statementBalance") statementBalance: string,
  ) {
    if (!statementDate || !DATE_REGEX.test(statementDate)) {
      throw new BadRequestException(
        tr(
          "errors.params.mustBeCalendarDate",
          'The value of "statementDate" must be a date in YYYY-MM-DD format',
          { param: "statementDate" },
        ),
      );
    }
    const balance = parseFloat(statementBalance);
    if (isNaN(balance)) {
      throw new BadRequestException(
        tr(
          "errors.params.mustBeNumber",
          'The value of "statementBalance" must be a number',
          { param: "statementBalance" },
        ),
      );
    }
    return this.transactionsService.getReconciliationData(
      req.user.id,
      accountId,
      statementDate,
      balance,
    );
  }

  @Post("reconcile/:accountId")
  @ApiOperation({ summary: "Bulk reconcile transactions for an account" })
  @ApiParam({ name: "accountId", description: "Account UUID" })
  @ApiResponse({
    status: 200,
    description: "Transactions reconciled successfully",
  })
  @ApiResponse({ status: 400, description: "Invalid transaction IDs" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Account not found" })
  bulkReconcile(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Body() bulkReconcileDto: BulkReconcileDto,
  ) {
    return this.transactionsService.bulkReconcile(
      req.user.id,
      accountId,
      bulkReconcileDto.transactionIds,
      bulkReconcileDto.reconciledDate,
      bulkReconcileDto.statementBalance,
    );
  }

  // ==================== Transfer Endpoints ====================
  // NOTE: Static "transfer" route must be before :id param route.

  @Post("transfer")
  @ApiOperation({ summary: "Create a transfer between two accounts" })
  @ApiResponse({ status: 201, description: "Transfer created successfully" })
  @ApiResponse({
    status: 200,
    description:
      "The externalId was already used in the source account by this transfer: the existing transfer, unchanged",
  })
  @ApiResponse({
    status: 400,
    description: "Bad request - invalid transfer data",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Account not found" })
  @AllowDelegate()
  @DelegatedTransferBody()
  @DelegateRequires("create")
  async createTransfer(
    @Request() req,
    @Body() createTransferDto: CreateTransferDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outcome = await this.transactionsService.createTransferWithOutcome(
      req.user.id,
      createTransferDto,
      transferActorFrom(req),
    );
    if (!outcome.created) res.status(HttpStatus.OK);
    return outcome.transfer;
  }

  @Post("bulk")
  @ApiOperation({
    summary: "Create many transactions and transfers in one request",
    description:
      "Each item carries a `transaction` (the body POST /transactions takes) or a `transfer` (the body POST /transactions/transfer takes). Each row is created on its own and in date order; a row that fails does not undo the others. The response has one result per item, in the request's order: `created` or `existing` with the new id, or `failed` with the status and message the single-row route would have returned. A row whose `externalId` is already used in its account comes back `existing`, so a batch whose response was lost can be sent again.",
  })
  @ApiResponse({
    status: 201,
    description: "Every row was attempted; see each result's status",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  bulkCreate(@Request() req, @Body() dto: BulkCreateTransactionsDto) {
    this.assertLinkNotByToken(
      req,
      dto.items.map((item) => item.transaction),
    );
    return this.bulkCreateService.createMany(transferActorFrom(req), dto);
  }

  @Post("bulk-update/preview")
  @NoPat()
  @ApiOperation({ summary: "Preview a report-scoped bulk update" })
  previewBulkUpdate(@Request() req, @Body() dto: BulkUpdateDto) {
    return this.transactionsService.previewReportBulk(
      req.user.id,
      "update",
      dto,
    );
  }

  @Post("bulk-delete/preview")
  @NoPat()
  @ApiOperation({ summary: "Preview a report-scoped bulk delete" })
  previewBulkDelete(@Request() req, @Body() dto: BulkDeleteDto) {
    return this.transactionsService.previewReportBulk(
      req.user.id,
      "delete",
      dto,
    );
  }

  @Post("bulk-selection/count")
  @NoPat()
  @ApiOperation({
    summary:
      "Count the transactions a bulk update or delete of this selection will act on",
  })
  @ApiResponse({
    status: 200,
    description:
      "The number of transactions the same selection would update or delete",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async countBulkSelection(
    @Request() req,
    @Body() dto: BulkSelectionDto,
  ): Promise<{ count: number }> {
    return {
      count: await this.transactionsService.countBulkSelection(
        req.user.id,
        dto,
      ),
    };
  }

  @Post("bulk-update")
  @NoPat()
  @ApiOperation({ summary: "Bulk update transactions by IDs or filters" })
  @ApiResponse({
    status: 200,
    description: "Transactions updated successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  bulkUpdate(@Request() req, @Body() bulkUpdateDto: BulkUpdateDto) {
    return this.transactionsService.bulkUpdate(req.user.id, bulkUpdateDto);
  }

  @Post("bulk-delete")
  @NoPat()
  @ApiOperation({ summary: "Bulk delete transactions by IDs or filters" })
  @ApiResponse({
    status: 200,
    description: "Transactions deleted successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  bulkDelete(@Request() req, @Body() bulkDeleteDto: BulkDeleteDto) {
    return this.transactionsService.bulkDelete(req.user.id, bulkDeleteDto);
  }

  // ==================== Single Transaction CRUD (:id param routes) ====================

  @Get(":id")
  @ApiOperation({ summary: "Get a specific transaction by ID" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransactionParam("id")
  async findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    const jointIds = req.user.isActing
      ? []
      : [
          ...(await this.jointAccounts.jointAccountIdSetFor(
            req.user.realUserId ?? req.user.id,
          )),
        ];
    return this.transactionsService.findOneForDisplay(
      req.user.id,
      id,
      jointIds,
    );
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction updated successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransactionParam("id")
  @DelegatedBodyAccounts(
    "accountId",
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("edit")
  async update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateTransactionDto: UpdateTransactionDto,
  ) {
    // Own context on a row the caller does not own: the joint register path
    // (authorizes the joint grant, then writes as the owner). An explicit
    // ownership probe, not a NotFound catch -- the owner-scoped update also
    // 404s on missing categories/payees, which must not be misrouted.
    if (!req.user.isActing) {
      const realUserId = req.user.realUserId ?? req.user.id;
      if (!(await this.jointRegister.ownsRow(req.user.id, id))) {
        return this.jointRegister.update(realUserId, id, updateTransactionDto);
      }
      // Own row moved into a joint account: a new row on the owner's ledger
      // and the original removed, in one transaction (issue #2954). The
      // owner-scoped update knows only the caller's own accounts.
      if (
        await this.jointRegister.isMoveIntoJoint(
          realUserId,
          updateTransactionDto,
        )
      ) {
        return this.jointRegister.moveIntoJoint(
          realUserId,
          id,
          updateTransactionDto,
        );
      }
    }
    return this.transactionsService.update(
      req.user.id,
      id,
      updateTransactionDto,
    );
  }

  @Delete(":id")
  @ApiOperation({
    summary:
      "Delete a transaction (a transfer leg deletes the whole transfer, both legs)",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Transaction deleted successfully" })
  @ApiResponse({
    status: 400,
    description:
      "The transaction is the cash side of an investment transaction",
  })
  @ApiResponse({
    status: 409,
    description:
      "One side of a transfer, refused because it was converted to a transfer while the request ran; delete the transfer instead",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransferParam("id")
  @DelegateRequires("delete")
  async remove(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    if (
      !req.user.isActing &&
      !(await this.jointRegister.ownsRow(req.user.id, id))
    ) {
      return this.jointRegister.remove(req.user.realUserId ?? req.user.id, id);
    }
    // The ids the delete removed are for the in-process callers; the route's
    // response stays empty.
    await this.transactionsService.removeAny(
      req.user.id,
      id,
      transferActorFrom(req),
    );
  }

  @Post(":id/clear")
  @ApiOperation({ summary: "Mark transaction as cleared or uncleared" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction cleared status updated",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  async markCleared(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() markClearedDto: MarkClearedDto,
  ) {
    if (
      !req.user.isActing &&
      !(await this.jointRegister.ownsRow(req.user.id, id))
    ) {
      return this.jointRegister.markCleared(
        req.user.realUserId ?? req.user.id,
        id,
        markClearedDto.isCleared,
      );
    }
    return this.transactionsService.markCleared(
      req.user.id,
      id,
      markClearedDto.isCleared,
    );
  }

  @Post(":id/reconcile")
  @ApiOperation({ summary: "Reconcile a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction reconciled successfully",
  })
  @ApiResponse({ status: 400, description: "Transaction already reconciled" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  reconcile(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactionsService.reconcile(req.user.id, id);
  }

  @Post(":id/unreconcile")
  @ApiOperation({ summary: "Unreconcile a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction unreconciled successfully",
  })
  @ApiResponse({ status: 400, description: "Transaction is not reconciled" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  unreconcile(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactionsService.unreconcile(req.user.id, id);
  }

  @Post(":id/confirm-amount")
  @ApiOperation({
    summary:
      "Confirm a provisional (estimated) amount as it stands; changes no amount and no balance",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Amount confirmed" })
  @ApiResponse({
    status: 400,
    description: "The transaction's amount is not provisional",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  confirmAmount(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactionsService.confirmAmount(req.user.id, id);
  }

  @Patch(":id/status")
  @ApiOperation({ summary: "Update transaction status" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Transaction status updated successfully",
  })
  @ApiResponse({ status: 400, description: "Invalid status" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  updateStatus(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateStatusDto: UpdateTransactionStatusDto,
  ) {
    return this.transactionsService.updateStatus(
      req.user.id,
      id,
      updateStatusDto.status,
    );
  }

  // ==================== Split Transaction Endpoints ====================

  @Get(":id/splits")
  @ApiOperation({ summary: "Get all splits for a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Splits retrieved successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  getSplits(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactionsService.getSplits(req.user.id, id);
  }

  @Put(":id/splits")
  @ApiOperation({
    summary: "Replace all splits for a transaction (atomic update)",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Splits updated successfully" })
  @ApiResponse({ status: 400, description: "Invalid splits data" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  updateSplits(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateSplitsDto,
  ) {
    return this.transactionsService.updateSplits(req.user.id, id, dto.splits);
  }

  @Post(":id/splits")
  @ApiOperation({ summary: "Add a single split to a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 201, description: "Split added successfully" })
  @ApiResponse({ status: 400, description: "Invalid split data" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  addSplit(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() splitDto: CreateTransactionSplitDto,
  ) {
    return this.transactionsService.addSplit(req.user.id, id, splitDto);
  }

  @Delete(":id/splits/:splitId")
  @ApiOperation({ summary: "Remove a split from a transaction" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiParam({ name: "splitId", description: "Split UUID" })
  @ApiResponse({ status: 200, description: "Split removed successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction or split not found" })
  async removeSplit(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("splitId", ParseUUIDPipe) splitId: string,
  ) {
    await this.transactionsService.removeSplit(req.user.id, id, splitId);
  }

  @Get(":id/linked")
  @ApiOperation({ summary: "Get the linked transaction for a transfer" })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Linked transaction retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransactionParam("id")
  getLinkedTransaction(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactionsService.getLinkedTransaction(
      req.user.id,
      id,
      transferActorFrom(req),
    );
  }

  @Delete(":id/transfer")
  @ApiOperation({
    summary: "Delete a transfer (deletes both linked transactions)",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Transfer deleted successfully" })
  @ApiResponse({ status: 400, description: "Transaction is not a transfer" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransferParam("id")
  @DelegateRequires("delete")
  async removeTransfer(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    await this.transactionsService.removeTransfer(
      req.user.id,
      id,
      transferActorFrom(req),
    );
  }

  @Patch(":id/transfer")
  @ApiOperation({
    summary: "Update a transfer (updates both linked transactions)",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "Transfer updated successfully" })
  @ApiResponse({
    status: 400,
    description: "Transaction is not a transfer or invalid data",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @AllowDelegate()
  @DelegatedTransferParam("id")
  @DelegatedTransferBody()
  @DelegateRequires("edit")
  updateTransfer(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateTransferDto: UpdateTransferDto,
  ) {
    return this.transactionsService.updateTransfer(
      req.user.id,
      id,
      updateTransferDto,
      transferActorFrom(req),
    );
  }

  // ==================== Conversion Endpoints ====================
  // Owner-only, like the bulk routes: a conversion rewrites a row and creates
  // or removes its counterpart in one transaction, and neither the acting
  // delegate nor the joint register has a path for that pair of writes.

  @Post(":id/convert-to-transfer")
  @ApiOperation({
    summary:
      "Convert a transaction (plain or split) into one leg of a transfer, keeping its id",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({
    status: 201,
    description: "Both legs of the transfer the row now belongs to",
  })
  @ApiResponse({
    status: 400,
    description:
      "The row is already a transfer, or the transfer names another owner's account, or invalid data",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction or account not found" })
  convertToTransfer(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ConvertToTransferDto,
  ) {
    return this.conversionService.convertToTransfer(req.user.id, id, dto);
  }

  @Post(":id/convert-to-transaction")
  @ApiOperation({
    summary:
      "Convert a transfer leg into a transaction (plain or split), removing its counterpart",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 201, description: "The converted transaction" })
  @ApiResponse({
    status: 400,
    description:
      "Not a transfer, a split-transfer leg, a cross-owner pair, or invalid data",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @ApiResponse({
    status: 409,
    description: "The other leg changed or vanished while editing",
  })
  convertToTransaction(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionDto,
  ) {
    return this.conversionService.convertToTransaction(req.user.id, id, dto);
  }

  @Get(":id/unsplit-cash-leg")
  @ApiOperation({
    summary:
      "Preview un-splitting the cash side of an investment transaction: the split lines it removes",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 200, description: "The lines the un-split removes" })
  @ApiResponse({
    status: 400,
    description: "Not an investment's cash side, or it has no split lines",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  previewUnsplitCashLeg(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.transactionsService.previewUnsplitInvestmentCashLeg(
      req.user.id,
      id,
    );
  }

  @Post(":id/unsplit-cash-leg")
  @ApiOperation({
    summary:
      "Remove the split lines of an investment transaction's cash side, each transfer line's leg with them; the amount stays the trade's",
  })
  @ApiParam({ name: "id", description: "Transaction UUID" })
  @ApiResponse({ status: 201, description: "The un-split cash transaction" })
  @ApiResponse({
    status: 400,
    description: "Not an investment's cash side, or it has no split lines",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @ApiResponse({
    status: 409,
    description: "The transaction changed after the preview was read",
  })
  unsplitCashLeg(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UnsplitCashLegDto,
  ) {
    return this.transactionsService.unsplitInvestmentCashLeg(req.user.id, id, {
      expectedRevision: dto.expectedRevision,
    });
  }
}
