import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  UseInterceptors,
  Request,
  Query,
  ParseUUIDPipe,
  ParseIntPipe,
  DefaultValuePipe,
  BadRequestException,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { ScheduledTransactionsService } from "./scheduled-transactions.service";
import { CreateScheduledTransactionDto } from "./dto/create-scheduled-transaction.dto";
import { UpdateScheduledTransactionDto } from "./dto/update-scheduled-transaction.dto";
import { PostScheduledTransactionDto } from "./dto/post-scheduled-transaction.dto";
import { ApplyWhatIfDto } from "./dto/apply-what-if.dto";
import { ScheduledWhatIfService } from "./scheduled-what-if.service";
import { SkipScheduledTransactionDto } from "./dto/skip-scheduled-transaction.dto";
import { ScheduledOccurrencesQueryDto } from "./dto/scheduled-occurrences-query.dto";
import { AmountEstimateQueryDto } from "./dto/amount-estimate-query.dto";
import {
  delegateReadsWholeSchedule,
  delegateScheduleView,
} from "./delegate-schedule-view.util";
import type { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  LOAN_OCCURRENCES_DEFAULT_COUNT,
  LoanOccurrencesQueryDto,
} from "./dto/loan-occurrences-query.dto";
import {
  CreateScheduledTransactionOverrideDto,
  UpdateScheduledTransactionOverrideDto,
} from "./dto/scheduled-transaction-override.dto";
import {
  AllowDelegate,
  DelegatedBodyAccounts,
  DelegatedTransferBody,
  DelegatedScheduledParam,
  DelegateReadsEveryScheduledAccount,
  DelegateDeletesRowsInBody,
  DelegateRequires,
  DelegateRequiresSection,
} from "../delegation/decorators/delegate-access.decorator";
import { DelegateScheduledTransferMaskInterceptor } from "../delegation/interceptors/delegate-scheduled-transfer-mask.interceptor";
import { DelegationService } from "../delegation/delegation.service";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import { tr } from "../i18n/translate";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";

/**
 * A delegate does not turn an estimate on or off (issue #2096): the estimate
 * reads the owner's payments in every account, so a delegate choosing the
 * payee and category would read history the delegation cannot. The key is
 * dropped, so an edit keeps the stored flag and a create saves none.
 */
function withoutDelegateEstimateToggle<
  T extends { amountIsEstimated?: boolean },
>(req: { user: { isActing?: boolean } }, dto: T): T {
  if (!req.user.isActing || dto.amountIsEstimated === undefined) return dto;
  const { amountIsEstimated: _dropped, ...rest } = dto;
  return rest as T;
}

type DelegateRequest = {
  user: { isActing?: boolean; delegationId?: string };
};

@ApiTags("Scheduled Transactions")
@AllowPat()
@Controller("scheduled-transactions")
@UseGuards(AuthGuard("jwt"))
@UseInterceptors(DelegateScheduledTransferMaskInterceptor)
@ApiBearerAuth()
export class ScheduledTransactionsController {
  constructor(
    private readonly scheduledTransactionsService: ScheduledTransactionsService,
    private readonly delegationService: DelegationService,
    private readonly jointAccounts: JointAccountsService,
    private readonly whatIf: ScheduledWhatIfService,
  ) {}

  /**
   * Restrict a result set to scheduled rows the delegate may see: those on
   * an account they were granted READ on, OR transfers where the granted
   * account is the source or the recipient (the unreadable counterpart is
   * masked by DelegateScheduledTransferMaskInterceptor), OR the transfer lines
   * of a split that pay a granted account, and nothing else of that split
   * (`delegateScheduleView`). Non-delegate requests pass through unchanged.
   */
  private async filterForDelegate<T extends ScheduledTransaction>(
    req: DelegateRequest,
    rows: T[],
  ): Promise<T[]> {
    const readable = await this.delegateReadable(req);
    if (!readable) return rows;
    return rows.flatMap((row) => {
      if (delegateReadsWholeSchedule(row, readable)) return [row];
      const view = delegateScheduleView(row, readable);
      return view ? [view as unknown as T] : [];
    });
  }

  /** The accounts an acting delegate may read; `undefined` for the owner. */
  private async delegateReadable(
    req: DelegateRequest,
  ): Promise<ReadonlySet<string> | undefined> {
    if (!req.user.isActing || !req.user.delegationId) return undefined;
    return new Set(
      await this.delegationService.readableAccountIds(req.user.delegationId),
    );
  }

  @Post()
  @ApiOperation({ summary: "Create a new scheduled transaction" })
  @ApiResponse({
    status: 201,
    description: "Scheduled transaction created successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedTransferBody("accountId", "transferAccountId")
  @DelegatedBodyAccounts(
    "investmentFundingAccountId",
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("create")
  create(@Request() req, @Body() createDto: CreateScheduledTransactionDto) {
    return this.scheduledTransactionsService.create(
      req.user.id,
      withoutDelegateEstimateToggle(req, createDto),
      // Who wrote it decides whether its automatic posting runs the owner's
      // structural rules (INV-RULE-001); from the verified identity only.
      { actorIsDelegate: req.user.isActing === true },
    );
  }

  /**
   * No `@AllowDelegate()`: the plan writes several schedules on several
   * accounts at once, and a delegate keeps the single-schedule routes their
   * grant covers (docs/specs/bills-what-if.md section 8).
   */
  @Post("what-if/apply")
  @ApiOperation({
    summary: "Store the changes of a What If plan, all of them or none",
  })
  @ApiResponse({ status: 201, description: "Every change stored" })
  @ApiResponse({ status: 400, description: "A change cannot be stored" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 409,
    description: "A schedule changed since the plan was reviewed",
  })
  applyWhatIf(@Request() req, @Body() dto: ApplyWhatIfDto) {
    return this.whatIf.apply(req.user.id, dto);
  }

  @Get()
  @ApiOperation({
    summary: "Get all scheduled transactions for the authenticated user",
  })
  @ApiResponse({
    status: 200,
    description: "List of scheduled transactions retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  async findAll(@Request() req) {
    const rows = await this.scheduledTransactionsService.findAll(req.user.id);
    const visible = await this.filterForDelegate(req, rows);
    if (!req.user.isActing) return visible;
    // An estimate reads the owner's payments in every account. A delegate sees
    // the bill's figures, as they would a typed amount, but not when or how
    // often the owner paid, which may be in an account they cannot read.
    return visible.map((row) =>
      row.amountEstimate
        ? {
            ...row,
            amountEstimate: {
              ...row.amountEstimate,
              paymentCount: null,
              levelPaymentCount: null,
              latestPaymentDate: null,
            },
          }
        : row,
    );
  }

  @Get("due")
  @ApiOperation({ summary: "Get all due scheduled transactions" })
  @ApiResponse({
    status: 200,
    description: "List of due scheduled transactions retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  async findDue(@Request() req) {
    const rows = await this.scheduledTransactionsService.findDue(req.user.id);
    return this.filterForDelegate(req, rows);
  }

  @Get("upcoming")
  @ApiOperation({ summary: "Get upcoming scheduled transactions" })
  @ApiQuery({
    name: "days",
    required: false,
    description: "Number of days to look ahead (default: 30)",
  })
  @ApiResponse({
    status: 200,
    description:
      "List of upcoming scheduled transactions retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  async findUpcoming(
    @Request() req,
    @Query("days", new DefaultValuePipe(30), ParseIntPipe) days: number,
  ) {
    const rows = await this.scheduledTransactionsService.findUpcoming(
      req.user.id,
      days,
    );
    return this.filterForDelegate(req, rows);
  }

  // Declared before `:id` on purpose: Nest matches in declaration order, and a
  // parameterised route above this one would swallow the literal path.
  @Get("occurrences")
  @ApiOperation({
    summary:
      "Get scheduled occurrences due through a date, priced at what each would post today",
  })
  @ApiResponse({
    status: 200,
    description: "List of effective scheduled occurrences",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  async findOccurrences(
    @Request() req,
    @Query() query: ScheduledOccurrencesQueryDto,
  ) {
    return this.scheduledTransactionsService.findEffectiveOccurrences(
      req.user.id,
      {
        through: query.through,
        maxPerSchedule: query.maxPerSchedule,
        delegateReadable: await this.delegateReadable(req),
      },
    );
  }

  // Before `:id` as well: "amount-estimate" is a literal path segment.
  @Get("amount-estimate/:accountId")
  @ApiOperation({
    summary:
      "Preview the estimated amount a schedule paying this payee in this category would carry",
    description:
      "The per-month estimate from the payee and category's payment history " +
      "over the last 24 months, in the account's currency (issue #2096), and " +
      "for a bill entered in another currency in that one too (issue #2458). The " +
      "same estimate a saved schedule with the Estimate option reads.",
  })
  @ApiParam({ name: "accountId", description: "Account UUID" })
  @ApiResponse({ status: 200, description: "Estimate preview" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  // Not open to a delegate: the history spans every one of the owner's
  // accounts, including ones the delegation cannot read.
  previewAmountEstimate(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Query() query: AmountEstimateQueryDto,
  ) {
    return this.scheduledTransactionsService.previewAmountEstimate(
      req.user.id,
      {
        accountId,
        payeeId: query.payeeId ?? null,
        categoryId: query.categoryId ?? null,
        transferAccountId: query.transferAccountId || null,
        frequency: query.frequency || undefined,
        nextDueDate: query.nextDueDate || undefined,
        originalCurrencyCode: query.originalCurrencyCode || null,
      },
    );
  }

  // Also before `:id`: "loan-anchor" is a literal path segment.
  @Get("loan-anchor/:accountId")
  @ApiOperation({
    summary: "Get the next-installment projection anchor for a loan account",
    description:
      "The next scheduled installment's due date and the loan's debt measured " +
      "from the ledger through that date -- the same balance boundary the " +
      "scheduled bill's interest is calculated from, so an amortization " +
      "projection anchored here agrees with the next bill (issue #1253). " +
      "Both fields are null when the account has no active scheduled payment.",
  })
  @ApiParam({ name: "accountId", description: "Loan account UUID" })
  @ApiResponse({ status: 200, description: "Projection anchor retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  // The amortization report is a `reports` surface a delegate can hold, and it
  // fetches this anchor in the same request as the loan's history. Without the
  // annotation `AccountDelegateGuard` fails an acting session closed, the
  // report's Promise.all rejects, and the WHOLE report is replaced by its error
  // state -- for a report that rendered before this endpoint existed. Its
  // sibling, GET /accounts/:accountId/rate-changes, is annotated for exactly
  // the same reason.
  @AllowDelegate()
  @DelegateRequiresSection("reports")
  async getLoanProjectionAnchor(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
  ) {
    const anchor =
      await this.scheduledTransactionsService.getLoanProjectionAnchor(
        req.user.id,
        accountId,
      );
    if (anchor.nextDueDate !== null || req.user.isActing) {
      return anchor;
    }
    // Joint fallback, as on `GET /accounts/:id/balance`: the report's account
    // list is a union of owned and jointly shared accounts, so a shared loan
    // resolves to nothing under the caller's own scope. Authorize first, then
    // read with the owner's -- otherwise "not shared with me" and "this loan
    // has no scheduled payment" come back as the same answer, and the report
    // silently falls back to projecting from today.
    const jointIds = await this.jointAccounts.jointAccountIdSetFor(
      req.user.realUserId ?? req.user.id,
    );
    if (!jointIds.has(accountId)) {
      return anchor;
    }
    const access = await this.jointAccounts.jointAccessFor(
      req.user.realUserId ?? req.user.id,
      accountId,
      "read",
    );
    return this.scheduledTransactionsService.getLoanProjectionAnchor(
      access.ownerUserId,
      accountId,
    );
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a specific scheduled transaction by ID" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Scheduled transaction retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - scheduled transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.scheduledTransactionsService.findOneForClient(req.user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a scheduled transaction" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Scheduled transaction updated successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - scheduled transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegatedTransferBody("accountId", "transferAccountId")
  @DelegatedBodyAccounts(
    "investmentFundingAccountId",
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("edit")
  @DelegateDeletesRowsInBody("removeOverrideIds")
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateDto: UpdateScheduledTransactionDto,
  ) {
    return this.scheduledTransactionsService.update(
      req.user.id,
      id,
      withoutDelegateEstimateToggle(req, updateDto),
      { actorIsDelegate: !!req.user.isActing },
    );
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete a scheduled transaction" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "Scheduled transaction deleted successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - scheduled transaction does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegateRequires("delete")
  remove(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.scheduledTransactionsService.remove(req.user.id, id);
  }

  @Post(":id/post")
  @ApiOperation({
    summary: "Post a scheduled transaction (create actual transaction)",
  })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({ status: 200, description: "Transaction posted successfully" })
  @ApiResponse({
    status: 409,
    description: "The occurrence is no longer the due one",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegatedBodyAccounts(
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("edit")
  post(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() postDto: PostScheduledTransactionDto,
  ) {
    // A delegate acting as the owner posts the owner's bill but is not the
    // owner: the owner's structural rules must not run on the posted row.
    return this.scheduledTransactionsService.post(req.user.id, id, postDto, {
      actorIsNotOwner: req.user.isActing === true,
      // The occurrence the person was looking at (A26-S08-01); the DTO requires it.
      occurrencePin: {
        occurrenceDate: postDto.expectedOccurrenceDate as string,
        overrideId: postDto.expectedOverrideId || null,
      },
    });
  }

  @Post(":id/skip")
  @ApiOperation({
    summary: "Skip this occurrence and advance to next due date",
  })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({ status: 200, description: "Occurrence skipped successfully" })
  @ApiResponse({
    status: 409,
    description: "The occurrence is no longer the due one",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegateRequires("edit")
  skip(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SkipScheduledTransactionDto,
  ) {
    return this.scheduledTransactionsService.skip(req.user.id, id, {
      occurrenceDate: dto.expectedOccurrenceDate,
      overrideId: dto.expectedOverrideId || null,
    });
  }

  // ==================== Override Endpoints ====================

  @Get(":id/loan-occurrences")
  @ApiOperation({
    summary:
      "Project the next occurrences of a loan bill, each priced at its own due date",
    description:
      "Each occurrence is priced through the same path the posting prices " +
      "it with, on the ledger debt the earlier projected occurrences leave " +
      "and at the rate and payment the loan's timeline dates to it " +
      "(INV-LOAN-006, INV-LOAN-009). A bill that transfers to no loan, or " +
      "whose shape the pricing declines, answers its status and no rows.",
  })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({ status: 200, description: "Projected occurrences" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @ApiResponse({
    status: 503,
    description: "The loan's ledger balance could not be read",
  })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  // The answer is the loan's own dated debt and rate, which the transfer
  // mask does not hide: READ on the loan, not only on the paying account.
  @DelegateReadsEveryScheduledAccount()
  projectLoanOccurrences(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: LoanOccurrencesQueryDto,
  ) {
    return this.scheduledTransactionsService.projectLoanOccurrences(
      req.user.id,
      id,
      query.count ?? LOAN_OCCURRENCES_DEFAULT_COUNT,
    );
  }

  @Get(":id/overrides")
  @ApiOperation({ summary: "Get all overrides for a scheduled transaction" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "List of overrides retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  findOverrides(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.scheduledTransactionsService.findOverrides(req.user.id, id);
  }

  @Get(":id/overrides/check")
  @ApiOperation({
    summary: "Check if a scheduled transaction has any overrides",
  })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({ status: 200, description: "Override check completed" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  hasOverrides(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.scheduledTransactionsService.hasOverrides(req.user.id, id);
  }

  @Get(":id/overrides/date/:date")
  @ApiOperation({ summary: "Get override for a specific date (if exists)" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiParam({ name: "date", description: "Date in YYYY-MM-DD format" })
  @ApiResponse({
    status: 200,
    description: "Override retrieved (or null if none exists)",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  findOverrideByDate(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("date") date: string,
  ) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.dateMustBeYMD",
          "date must be in YYYY-MM-DD format",
        ),
      );
    }
    return this.scheduledTransactionsService.findOverrideByDate(
      req.user.id,
      id,
      date,
    );
  }

  @Post(":id/overrides")
  @ApiOperation({ summary: "Create an override for a specific occurrence" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({ status: 201, description: "Override created successfully" })
  @ApiResponse({
    status: 400,
    description: "Bad request - override already exists for this date",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegatedBodyAccounts(
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("edit")
  createOverride(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() createDto: CreateScheduledTransactionOverrideDto,
  ) {
    return this.scheduledTransactionsService.createOverride(
      req.user.id,
      id,
      createDto,
      { actorIsDelegate: req.user.isActing === true },
    );
  }

  @Get(":id/overrides/:overrideId")
  @ApiOperation({ summary: "Get a specific override by ID" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiParam({ name: "overrideId", description: "Override UUID" })
  @ApiResponse({ status: 200, description: "Override retrieved successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Override not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  findOverride(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("overrideId", ParseUUIDPipe) overrideId: string,
  ) {
    return this.scheduledTransactionsService.findOverride(
      req.user.id,
      id,
      overrideId,
    );
  }

  @Patch(":id/overrides/:overrideId")
  @ApiOperation({ summary: "Update an override" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiParam({ name: "overrideId", description: "Override UUID" })
  @ApiResponse({ status: 200, description: "Override updated successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Override not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegatedBodyAccounts(
    "splits[].transferAccountId",
    "splits[].investment.brokerageAccountId",
  )
  @DelegateRequires("edit")
  updateOverride(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("overrideId", ParseUUIDPipe) overrideId: string,
    @Body() updateDto: UpdateScheduledTransactionOverrideDto,
  ) {
    return this.scheduledTransactionsService.updateOverride(
      req.user.id,
      id,
      overrideId,
      updateDto,
      { actorIsDelegate: req.user.isActing === true },
    );
  }

  @Delete(":id/overrides/:overrideId")
  @ApiOperation({ summary: "Delete an override" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiParam({ name: "overrideId", description: "Override UUID" })
  @ApiResponse({ status: 200, description: "Override deleted successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Override not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegateRequires("delete")
  removeOverride(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("overrideId", ParseUUIDPipe) overrideId: string,
  ) {
    return this.scheduledTransactionsService.removeOverride(
      req.user.id,
      id,
      overrideId,
    );
  }

  @Delete(":id/overrides")
  @ApiOperation({ summary: "Delete all overrides for a scheduled transaction" })
  @ApiParam({ name: "id", description: "Scheduled transaction UUID" })
  @ApiResponse({
    status: 200,
    description: "All overrides deleted successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Scheduled transaction not found" })
  @AllowDelegate()
  @DelegateRequiresSection("bills")
  @DelegatedScheduledParam("id")
  @DelegateRequires("delete")
  removeAllOverrides(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.scheduledTransactionsService.removeAllOverrides(
      req.user.id,
      id,
    );
  }
}
