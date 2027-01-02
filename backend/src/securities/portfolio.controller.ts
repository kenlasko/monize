import {
  Controller,
  Get,
  UseGuards,
  Request,
  Query,
  BadRequestException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiQuery,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { PortfolioService } from "./portfolio.service";
import { SectorWeightingService } from "./sector-weighting.service";
import { AllocationBreakdownService } from "./allocation-breakdown.service";
import { AllocationBreakdownQueryDto } from "./dto/allocation-breakdown-query.dto";
import { IntradayValueQueryDto } from "./dto/intraday-value.dto";
import {
  DailyMovementDetailQueryDto,
  DailyMovementsQueryDto,
} from "./dto/daily-movements-query.dto";
import { DailyMovementService } from "./daily-movement.service";
import {
  AllowDelegate,
  DelegateRequiresSection,
} from "../delegation/decorators/delegate-access.decorator";
import { DelegationService } from "../delegation/delegation.service";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";

// A UUID that cannot match any real account: forces a naturally-empty,
// correctly-shaped result for an acting delegate with no readable accounts
// (instead of passing undefined, which the service treats as "all").
const NO_READABLE_ACCOUNT = "00000000-0000-0000-0000-000000000000";

@ApiTags("Portfolio")
@AllowPat()
@Controller("portfolio")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class PortfolioController {
  private static readonly UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  constructor(
    private readonly portfolioService: PortfolioService,
    private readonly sectorWeightingService: SectorWeightingService,
    private readonly delegationService: DelegationService,
    private readonly dailyMovementService: DailyMovementService,
    private readonly allocationBreakdownService: AllocationBreakdownService,
  ) {}

  /**
   * For an acting delegate, restrict the account-id filter to the accounts
   * they were granted READ on (intersecting any explicit request). Returns
   * the original ids unchanged for non-delegate requests so owner behaviour
   * (undefined = all accounts) is preserved.
   */
  private async scopeIds(
    req: { user: { isActing?: boolean; delegationId?: string } },
    ids?: string[],
  ): Promise<string[] | undefined> {
    if (!req.user.isActing || !req.user.delegationId) return ids;
    const readable = new Set(
      await this.delegationService.readableAccountIds(req.user.delegationId),
    );
    const eff =
      ids && ids.length > 0
        ? ids.filter((i) => readable.has(i))
        : [...readable];
    return eff.length > 0 ? eff : [NO_READABLE_ACCOUNT];
  }

  private parseUuidList(
    csv: string | undefined,
    label: string,
  ): string[] | undefined {
    if (!csv) return undefined;
    const ids = csv.split(",").filter(Boolean);
    for (const id of ids) {
      if (!PortfolioController.UUID_REGEX.test(id)) {
        throw new BadRequestException(
          tr("errors.securities.invalidUuid", `Invalid ${label} UUID: ${id}`, {
            label,
            id,
          }),
        );
      }
    }
    return ids;
  }

  @Get("summary")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get portfolio summary with holdings and market values",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description:
      "Comma-separated account IDs to filter by (will include linked pairs)",
  })
  @ApiResponse({
    status: 200,
    description: "Portfolio summary retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getSummary(@Request() req, @Query("accountIds") accountIds?: string) {
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getPortfolioSummary(
      req.user.id,
      await this.scopeIds(req, ids),
    );
  }

  @Get("valuation")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary:
      "Get the portfolio's current value and holdings, without the since-inception returns",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description:
      "Comma-separated account IDs to filter by (will include linked pairs)",
  })
  @ApiResponse({
    status: 200,
    description: "Portfolio valuation retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getValuation(@Request() req, @Query("accountIds") accountIds?: string) {
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getPortfolioValuation(
      req.user.id,
      await this.scopeIds(req, ids),
    );
  }

  @Get("allocation")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get asset allocation breakdown",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description:
      "Comma-separated account IDs to filter by (will include linked pairs)",
  })
  @ApiResponse({
    status: 200,
    description: "Asset allocation retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getAllocation(
    @Request() req,
    @Query("accountIds") accountIds?: string,
  ) {
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getAssetAllocation(
      req.user.id,
      await this.scopeIds(req, ids),
    );
  }

  @Get("allocation/by-tag")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get portfolio exposure grouped by user-defined tags",
    description:
      "Overlapping exposure: a multi-tagged holding counts in full under each tag, so percentages can sum to more than 100%. Cash and untagged holdings are explicit slices.",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description:
      "Comma-separated account IDs to filter by (will include linked pairs)",
  })
  @ApiResponse({
    status: 200,
    description: "Tag allocation retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getAllocationByTag(
    @Request() req,
    @Query("accountIds") accountIds?: string,
  ) {
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getAllocationByTag(
      req.user.id,
      await this.scopeIds(req, ids),
    );
  }

  @Get("tag-keys")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Describe the tags present on the portfolio's securities",
    description:
      "`keys`: distinct, case-folded, sorted KEY:VALUE keys (e.g. `country`, `sector`) so the UI can offer an aggregate-by-key chart. `hasTaggedHoldings`: whether any held security carries a tag at all, which is what decides whether the plain by-tag grouping is offered, since a portfolio tagged only with plain labels has no keys. Answered from the holdings and their tags, without valuing the portfolio.",
  })
  @ApiQuery({ name: "accountIds", required: false })
  @ApiResponse({ status: 200, description: "Tag keys retrieved successfully" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getPortfolioTagKeys(
    @Request() req,
    @Query("accountIds") accountIds?: string,
  ) {
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getPortfolioTagSummary(
      req.user.id,
      await this.scopeIds(req, ids),
    );
  }

  @Get("allocation/by-tag-key")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get portfolio allocation aggregated by the value of one tag key",
    description:
      "Value-weighted: each security's value is attributed to the value(s) of its `<key>:*` tags (e.g. key `country` -> a slice per country). A mixed holding tagged under several values counts in full under each, so percentages can sum past 100%. Cash and securities without a value for the key are explicit slices.",
  })
  @ApiQuery({
    name: "key",
    required: true,
    description: "The tag key to aggregate by (e.g. `country`).",
  })
  @ApiQuery({ name: "accountIds", required: false })
  @ApiResponse({
    status: 200,
    description: "Tag-key allocation retrieved successfully",
  })
  @ApiResponse({ status: 400, description: "Missing or invalid key" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getAllocationByTagKey(
    @Request() req,
    @Query("key") key?: string,
    @Query("accountIds") accountIds?: string,
  ) {
    const trimmedKey = (key ?? "").trim();
    if (trimmedKey === "" || trimmedKey.length > 100) {
      throw new BadRequestException(
        tr(
          "errors.securities.invalidTagKey",
          "A tag key (1-100 characters) is required",
        ),
      );
    }
    const ids = this.parseUuidList(accountIds, "account");
    return this.portfolioService.getAllocationByTagKey(
      req.user.id,
      trimmedKey,
      await this.scopeIds(req, ids),
    );
  }

  @Get("top-movers")
  @ApiOperation({
    summary: "Get top daily movers among held securities",
  })
  @ApiResponse({
    status: 200,
    description: "Top movers retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getTopMovers(@Request() req) {
    return this.portfolioService.getTopMovers(req.user.id);
  }

  @Get("accounts")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get all investment accounts for the user",
  })
  @ApiResponse({
    status: 200,
    description: "Investment accounts retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getInvestmentAccounts(@Request() req) {
    const accounts = await this.portfolioService.getInvestmentAccounts(
      req.user.id,
    );
    if (!req.user.isActing || !req.user.delegationId) return accounts;
    const readable = new Set(
      await this.delegationService.readableAccountIds(req.user.delegationId),
    );
    return accounts.filter((a) => readable.has(a.id));
  }

  @Get("intraday-value")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary:
      "Get intraday portfolio value series for the 1D / 1W / 1M chart ranges",
  })
  @ApiResponse({
    status: 200,
    description: "Intraday portfolio value retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getIntradayValue(
    @Request() req,
    @Query() query: IntradayValueQueryDto,
  ) {
    const ids = this.parseUuidList(query.accountIds, "account");
    return this.portfolioService.getIntradayValueSeries(req.user.id, {
      range: query.range,
      accountIds: await this.scopeIds(req, ids),
      displayCurrency: query.displayCurrency,
    });
  }

  @Get("intraday-breakdown")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary:
      "Get per-security intraday portfolio value series for the 1D / 1W / 1M ranges",
  })
  @ApiResponse({
    status: 200,
    description: "Per-security intraday portfolio value retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getIntradayBreakdown(
    @Request() req,
    @Query() query: IntradayValueQueryDto,
  ) {
    const ids = this.parseUuidList(query.accountIds, "account");
    return this.portfolioService.getIntradayBreakdown(req.user.id, {
      range: query.range,
      accountIds: await this.scopeIds(req, ids),
      displayCurrency: query.displayCurrency,
    });
  }

  @Get("sector-weightings")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get sector weightings breakdown for investment portfolio",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Comma-separated account IDs to filter by",
  })
  @ApiQuery({
    name: "securityIds",
    required: false,
    description: "Comma-separated security IDs to filter by",
  })
  @ApiResponse({
    status: 200,
    description: "Sector weightings retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getSectorWeightings(
    @Request() req,
    @Query("accountIds") accountIds?: string,
    @Query("securityIds") securityIds?: string,
  ) {
    const aIds = this.parseUuidList(accountIds, "account");
    const sIds = this.parseUuidList(securityIds, "security");
    return this.sectorWeightingService.getSectorWeightings(
      req.user.id,
      await this.scopeIds(req, aIds),
      sIds,
    );
  }

  @Get("country-weightings")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary:
      "Get the country (geographic look-through) breakdown for the portfolio",
    description:
      "Funds are split by the manual country allocation saved on the security; a stock is placed by its listing exchange. Unclassified value is reported separately as the 'Other' remainder. Uninvested account cash counts as Cash unless securityIds is given, and then a named account includes its linked pair.",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Comma-separated account IDs to filter by",
  })
  @ApiQuery({
    name: "securityIds",
    required: false,
    description: "Comma-separated security IDs to filter by",
  })
  @ApiResponse({
    status: 200,
    description: "Country weightings retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getCountryWeightings(
    @Request() req,
    @Query("accountIds") accountIds?: string,
    @Query("securityIds") securityIds?: string,
  ) {
    const aIds = this.parseUuidList(accountIds, "account");
    const sIds = this.parseUuidList(securityIds, "security");
    return this.sectorWeightingService.getCountryWeightings(
      req.user.id,
      await this.scopeIds(req, aIds),
      sIds,
    );
  }

  @Get("asset-class-weightings")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get the asset-class (look-through) breakdown for the portfolio",
    description:
      "Funds are split by the manual asset allocation saved on the security; anything without one is placed by security type. Unclassified value is reported separately as the 'Other' remainder. Uninvested account cash counts as Cash unless securityIds is given, and then a named account includes its linked pair.",
  })
  @ApiQuery({
    name: "accountIds",
    required: false,
    description: "Comma-separated account IDs to filter by",
  })
  @ApiQuery({
    name: "securityIds",
    required: false,
    description: "Comma-separated security IDs to filter by",
  })
  @ApiResponse({
    status: 200,
    description: "Asset-class weightings retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getAssetClassWeightings(
    @Request() req,
    @Query("accountIds") accountIds?: string,
    @Query("securityIds") securityIds?: string,
  ) {
    const aIds = this.parseUuidList(accountIds, "account");
    const sIds = this.parseUuidList(securityIds, "security");
    return this.sectorWeightingService.getAssetClassWeightings(
      req.user.id,
      await this.scopeIds(req, aIds),
      sIds,
    );
  }

  @Get("allocation-breakdown")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get what makes up each slice of the portfolio's allocation",
    description:
      "The current portfolio by security, asset class or country, with the securities and cash accounts in each slice and the portion of each that counts. Slices equal those of the matching chart; items sum to their slice. A named account includes its linked pair.",
  })
  @ApiResponse({
    status: 200,
    description: "Allocation breakdown retrieved successfully",
  })
  @ApiResponse({ status: 400, description: "Invalid view or account id" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getAllocationBreakdown(
    @Request() req,
    @Query() query: AllocationBreakdownQueryDto,
  ) {
    const ids = this.parseUuidList(query.accountIds, "account");
    return this.allocationBreakdownService.getBreakdown(
      req.user.id,
      query.by,
      await this.scopeIds(req, ids),
    );
  }

  /**
   * Declared before `daily-movements` would be able to swallow it is not a
   * concern here (neither takes a path parameter), but the detail route is
   * nested under the month route's path, so it is declared first.
   */
  @Get("daily-movements/detail")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Break one day's portfolio movement down by security",
    description:
      "The securities that rose and fell on the day, the count that did not " +
      "move, and the remainder the per-security closes do not explain (a " +
      "dividend, a position first priced that day, cash interest).",
  })
  @ApiResponse({ status: 200, description: "Day breakdown computed" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getDailyMovementDetail(
    @Request() req,
    @Query() query: DailyMovementDetailQueryDto,
  ) {
    return this.dailyMovementService.getDailyMovementDetail(
      req.user.id,
      query.date,
      await this.scopeIds(req, query.accountIds),
      query.displayCurrency,
    );
  }

  @Get("daily-movements")
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({
    summary: "Get the portfolio's market movement for each day of a range",
    description:
      "MV(d) - MV(d-1) - the day's external cash flow, so a deposit is not a " +
      "gain and a dividend is not a loss. Days after the server's today are " +
      "not evaluated; a day with no close for any held security is blank " +
      "rather than zero.",
  })
  @ApiResponse({ status: 200, description: "Daily movements computed" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getDailyMovements(
    @Request() req,
    @Query() query: DailyMovementsQueryDto,
  ) {
    return this.dailyMovementService.getDailyMovements(
      req.user.id,
      query.startDate,
      query.endDate,
      await this.scopeIds(req, query.accountIds),
      query.displayCurrency,
    );
  }
}
