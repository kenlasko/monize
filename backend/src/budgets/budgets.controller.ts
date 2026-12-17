import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Put,
  Param,
  Delete,
  UseGuards,
  Request,
  Query,
  ParseUUIDPipe,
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
import { Throttle } from "@nestjs/throttler";
import { BudgetsService } from "./budgets.service";
import { BudgetPeriodService } from "./budget-period.service";
import { BudgetGeneratorService } from "./budget-generator.service";
import { BudgetReportsService } from "./budget-reports.service";
import { BudgetBucketsService } from "./budget-buckets.service";
import { BudgetPlanService } from "./budget-plan.service";
import { BudgetAnnualReportService } from "./budget-annual-report.service";
import { UpdateBudgetPlanDto } from "./dto/update-budget-plan.dto";
import { CreateBudgetBucketDto } from "./dto/create-budget-bucket.dto";
import { UpdateBudgetBucketDto } from "./dto/update-budget-bucket.dto";
import { CreateBudgetDto } from "./dto/create-budget.dto";
import { UpdateBudgetDto } from "./dto/update-budget.dto";
import { CreateBudgetCategoryDto } from "./dto/create-budget-category.dto";
import { CreateTransferIncomeLineDto } from "./dto/create-transfer-income-line.dto";
import { CreateFloatLineDto } from "./dto/create-float-line.dto";
import { UpdateBudgetCategoryDto } from "./dto/update-budget-category.dto";
import { BulkUpdateBudgetCategoriesDto } from "./dto/bulk-update-budget-categories.dto";
import { GenerateBudgetDto } from "./dto/generate-budget.dto";
import { ApplyGeneratedBudgetDto } from "./dto/apply-generated-budget.dto";
import {
  BudgetAnnualReportQueryDto,
  BudgetReportMonthsQueryDto,
  BudgetReportQueryDto,
  reportMonthsOf,
} from "./dto/budget-report-query.dto";
import { CategoryBudgetStatusDto } from "./dto/category-budget-status.dto";
import {
  AllowDelegate,
  DelegateRequiresSection,
} from "../delegation/decorators/delegate-access.decorator";
import { AllowPat, PatScope } from "../auth/pat-access/pat-access.decorator";

@ApiTags("Budgets")
@AllowPat()
@Controller("budgets")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
// Read-only section: only @AllowDelegate() GETs are reachable by a
// delegate, and only when the owner granted the "budgets" section. Writes
// have no @AllowDelegate() so the global guard fails them closed.
@DelegateRequiresSection("budgets")
export class BudgetsController {
  constructor(
    private readonly budgetsService: BudgetsService,
    private readonly budgetPeriodService: BudgetPeriodService,
    private readonly budgetGeneratorService: BudgetGeneratorService,
    private readonly budgetReportsService: BudgetReportsService,
    private readonly budgetBucketsService: BudgetBucketsService,
    private readonly budgetPlanService: BudgetPlanService,
    private readonly budgetAnnualReportService: BudgetAnnualReportService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create a new budget" })
  @ApiResponse({ status: 201, description: "Budget created successfully" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  create(@Request() req, @Body() createBudgetDto: CreateBudgetDto) {
    return this.budgetsService.create(req.user.id, createBudgetDto);
  }

  @Get()
  @AllowDelegate()
  @ApiOperation({ summary: "Get all budgets for the authenticated user" })
  @ApiResponse({ status: 200, description: "List of budgets retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  findAll(@Request() req) {
    return this.budgetsService.findAllWithGroups(req.user.id);
  }

  @Get("dashboard-summary")
  @AllowDelegate()
  @ApiOperation({
    summary: "Get budget summary for dashboard widget",
  })
  @ApiResponse({
    status: 200,
    description:
      "Dashboard budget summary retrieved (null if no active budget)",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getDashboardSummary(@Request() req) {
    return this.budgetsService.getDashboardSummary(req.user.id);
  }

  @Post("category-budget-status")
  @PatScope("read")
  @ApiOperation({
    summary:
      "Get budget status for specific categories (for transaction list context)",
  })
  @ApiResponse({ status: 200, description: "Category budget status retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async getCategoryBudgetStatus(
    @Request() req,
    @Body() dto: CategoryBudgetStatusDto,
  ) {
    const statusMap = await this.budgetsService.getCategoryBudgetStatus(
      req.user.id,
      dto.categoryIds,
    );

    return Object.fromEntries(statusMap);
  }

  @Post("generate")
  @PatScope("read")
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({
    summary: "Analyze spending and suggest budget amounts",
  })
  @ApiResponse({
    status: 201,
    description: "Budget suggestions generated",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  generate(@Request() req, @Body() dto: GenerateBudgetDto) {
    return this.budgetGeneratorService.generate(req.user.id, dto);
  }

  @Post("generate/apply")
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({
    summary: "Create a budget from generated suggestions",
  })
  @ApiResponse({
    status: 201,
    description: "Budget created from suggestions",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  applyGenerated(@Request() req, @Body() dto: ApplyGeneratedBudgetDto) {
    return this.budgetGeneratorService.apply(req.user.id, dto);
  }

  @Get(":id")
  @AllowDelegate()
  @ApiOperation({ summary: "Get a specific budget with categories" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Budget retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetsService.findOneWithGroups(req.user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Budget updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateBudgetDto: UpdateBudgetDto,
  ) {
    return this.budgetsService.update(req.user.id, id, updateBudgetDto);
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Budget deleted" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 403, description: "Forbidden" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  remove(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetsService.remove(req.user.id, id);
  }

  @Post(":id/categories")
  @ApiOperation({ summary: "Add a category to a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 201, description: "Category added to budget" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or category not found" })
  addCategory(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateBudgetCategoryDto,
  ) {
    return this.budgetsService.addCategory(req.user.id, id, dto);
  }

  @Post(":id/categories/transfer-income")
  @ApiOperation({
    summary: "Add a line counting transfers in from an account as income",
  })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 201, description: "Transfer income line added" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or account not found" })
  addTransferIncomeLine(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateTransferIncomeLineDto,
  ) {
    return this.budgetsService.addTransferIncomeLine(req.user.id, id, dto);
  }

  @Post(":id/categories/float")
  @ApiOperation({
    summary: "Add the budget's float: an amount for spending no line counts",
  })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 201, description: "Float line added" })
  @ApiResponse({ status: 400, description: "The budget already has a float" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  addFloatLine(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateFloatLineDto,
  ) {
    return this.budgetsService.addFloatLine(req.user.id, id, dto);
  }

  @Patch(":id/categories/:categoryId")
  @ApiOperation({ summary: "Update a budget category allocation" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiParam({ name: "categoryId", description: "Budget category UUID" })
  @ApiResponse({ status: 200, description: "Budget category updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget category not found" })
  updateCategory(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("categoryId", ParseUUIDPipe) categoryId: string,
    @Body() dto: UpdateBudgetCategoryDto,
  ) {
    return this.budgetsService.updateCategory(req.user.id, id, categoryId, dto);
  }

  @Delete(":id/categories/:categoryId")
  @ApiOperation({ summary: "Remove a category from a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiParam({ name: "categoryId", description: "Budget category UUID" })
  @ApiResponse({ status: 200, description: "Budget category removed" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget category not found" })
  removeCategory(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("categoryId", ParseUUIDPipe) categoryId: string,
  ) {
    return this.budgetsService.removeCategory(req.user.id, id, categoryId);
  }

  @Post(":id/categories/bulk")
  @ApiOperation({ summary: "Bulk update budget category amounts" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Budget categories updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or category not found" })
  bulkUpdateCategories(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: BulkUpdateBudgetCategoriesDto,
  ) {
    return this.budgetsService.bulkUpdateCategories(
      req.user.id,
      id,
      dto.categories,
    );
  }

  @Put(":id/plan")
  @ApiOperation({
    summary:
      "Write monthly planned amounts of a Fixed budget's lines (null clears a month)",
  })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "The budget with its lines" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or line not found" })
  savePlan(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateBudgetPlanDto,
  ) {
    return this.budgetPlanService.savePlan(req.user.id, id, dto.cells);
  }

  @Get(":id/buckets")
  @AllowDelegate()
  @ApiOperation({ summary: "List the buckets of a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Buckets retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  findBuckets(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetBucketsService.findAll(req.user.id, id);
  }

  @Post(":id/buckets")
  @ApiOperation({ summary: "Add a bucket to a budget" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 201, description: "Bucket added" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  createBucket(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateBudgetBucketDto,
  ) {
    return this.budgetBucketsService.create(req.user.id, id, dto);
  }

  @Patch(":id/buckets/:bucketId")
  @ApiOperation({ summary: "Update a bucket" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiParam({ name: "bucketId", description: "Bucket UUID" })
  @ApiResponse({ status: 200, description: "Bucket updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or bucket not found" })
  updateBucket(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("bucketId", ParseUUIDPipe) bucketId: string,
    @Body() dto: UpdateBudgetBucketDto,
  ) {
    return this.budgetBucketsService.update(req.user.id, id, bucketId, dto);
  }

  @Delete(":id/buckets/:bucketId")
  @ApiOperation({ summary: "Delete a bucket; its lines become unassigned" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiParam({ name: "bucketId", description: "Bucket UUID" })
  @ApiResponse({ status: 200, description: "Bucket deleted" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget or bucket not found" })
  removeBucket(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("bucketId", ParseUUIDPipe) bucketId: string,
  ) {
    return this.budgetBucketsService.remove(req.user.id, id, bucketId);
  }

  @Get(":id/summary")
  @AllowDelegate()
  @ApiOperation({ summary: "Get current period budget summary" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Budget summary retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getSummary(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetsService.getSummary(req.user.id, id);
  }

  @Get(":id/velocity")
  @AllowDelegate()
  @ApiOperation({ summary: "Get spending velocity and projections" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Velocity data retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getVelocity(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetsService.getVelocity(req.user.id, id);
  }

  @Get(":id/periods")
  @AllowDelegate()
  @ApiOperation({ summary: "List historical budget periods" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Periods retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getPeriods(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetPeriodService.findAll(req.user.id, id);
  }

  @Get(":id/periods/:periodId")
  @AllowDelegate()
  @ApiOperation({ summary: "Get period detail with category breakdowns" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiParam({ name: "periodId", description: "Budget period UUID" })
  @ApiResponse({ status: 200, description: "Period detail retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Period not found" })
  getPeriodDetail(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("periodId", ParseUUIDPipe) periodId: string,
  ) {
    return this.budgetPeriodService.findOne(req.user.id, id, periodId);
  }

  @Post(":id/periods/close")
  @ApiOperation({ summary: "Close current period and create next" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 201, description: "Period closed successfully" })
  @ApiResponse({ status: 400, description: "No open period to close" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  closePeriod(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetPeriodService.closePeriod(req.user.id, id);
  }

  // --- Budget Reports ---

  @Get(":id/reports/annual")
  @AllowDelegate()
  @ApiOperation({
    summary:
      "Annual budget vs actual: every month's budget, actual and variance by line",
  })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({ name: "year", required: true, type: Number })
  @ApiResponse({ status: 200, description: "Annual report retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getAnnualReport(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetAnnualReportQueryDto,
  ) {
    return this.budgetAnnualReportService.getAnnualReport(
      req.user.id,
      id,
      query.year,
    );
  }

  @Get(":id/reports/trend")
  @AllowDelegate()
  @ApiOperation({ summary: "Get budget vs actual trend over N months" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({
    name: "months",
    required: false,
    type: Number,
    description: "Number of months (default 6)",
  })
  @ApiQuery({
    name: "startMonth",
    required: false,
    type: String,
    description:
      "First month (YYYY-MM, 1900-2100); requires endMonth. Omit with endMonth for All Time (from the budget's first month)",
  })
  @ApiQuery({
    name: "endMonth",
    required: false,
    type: String,
    description:
      "Last month (YYYY-MM, 1900-2100), at most 1200 months after startMonth; wins over months",
  })
  @ApiResponse({ status: 200, description: "Trend data retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getTrend(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetReportQueryDto,
  ) {
    return this.budgetReportsService.getTrend(
      req.user.id,
      id,
      query.months || 6,
      reportMonthsOf(query),
    );
  }

  @Get(":id/reports/category-trend")
  @AllowDelegate()
  @ApiOperation({ summary: "Get per-category trend over time" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({
    name: "months",
    required: false,
    type: Number,
    description: "Number of months (default 6)",
  })
  @ApiQuery({
    name: "categoryIds",
    required: false,
    type: [String],
    description: "Filter to specific category IDs",
  })
  @ApiQuery({
    name: "startMonth",
    required: false,
    type: String,
    description:
      "First month (YYYY-MM, 1900-2100); requires endMonth. Omit with endMonth for All Time (from the budget's first month)",
  })
  @ApiQuery({
    name: "endMonth",
    required: false,
    type: String,
    description:
      "Last month (YYYY-MM, 1900-2100), at most 1200 months after startMonth; wins over months",
  })
  @ApiResponse({ status: 200, description: "Category trend data retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getCategoryTrend(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetReportQueryDto,
  ) {
    return this.budgetReportsService.getCategoryTrend(
      req.user.id,
      id,
      query.months || 6,
      query.categoryIds,
      reportMonthsOf(query),
    );
  }

  @Get(":id/reports/health-score")
  @AllowDelegate()
  @ApiOperation({
    summary:
      "Get budget health score (0-100): the current period, or a window of months scored as one period",
  })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({
    name: "startMonth",
    required: false,
    type: String,
    description:
      "First month (YYYY-MM, 1900-2100); requires endMonth. Omit with endMonth for All Time (from the budget's first month)",
  })
  @ApiQuery({
    name: "endMonth",
    required: false,
    type: String,
    description:
      "Last month (YYYY-MM, 1900-2100), at most 1200 months after startMonth; wins over months",
  })
  @ApiResponse({ status: 200, description: "Health score calculated" })
  @ApiResponse({ status: 400, description: "Invalid month window" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getHealthScore(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetReportMonthsQueryDto,
  ) {
    return this.budgetReportsService.getHealthScore(
      req.user.id,
      id,
      reportMonthsOf(query),
    );
  }

  @Get(":id/reports/seasonal")
  @AllowDelegate()
  @ApiOperation({ summary: "Get seasonal spending patterns" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Seasonal patterns retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getSeasonalPatterns(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetReportsService.getSeasonalPatterns(req.user.id, id);
  }

  @Get(":id/reports/flex-groups")
  @AllowDelegate()
  @ApiOperation({ summary: "Get flex group aggregation status" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Flex group status retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getFlexGroupStatus(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetReportsService.getFlexGroupStatus(req.user.id, id);
  }

  @Get(":id/reports/bucket-status")
  @AllowDelegate()
  @ApiOperation({ summary: "Get bucket allocation status" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Bucket status retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getBucketStatus(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetReportsService.getBucketStatus(req.user.id, id);
  }

  @Get(":id/reports/daily-spending")
  @AllowDelegate()
  @ApiOperation({ summary: "Get daily spending for current period (heatmap)" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiResponse({ status: 200, description: "Daily spending data retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getDailySpending(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.budgetReportsService.getDailySpending(req.user.id, id);
  }

  @Get(":id/reports/savings-rate")
  @AllowDelegate()
  @ApiOperation({ summary: "Get savings rate over N months" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({
    name: "months",
    required: false,
    type: Number,
    description: "Number of months (default 12)",
  })
  @ApiQuery({
    name: "startMonth",
    required: false,
    type: String,
    description:
      "First month (YYYY-MM, 1900-2100); requires endMonth. Omit with endMonth for All Time (from the budget's first month)",
  })
  @ApiQuery({
    name: "endMonth",
    required: false,
    type: String,
    description:
      "Last month (YYYY-MM, 1900-2100), at most 1200 months after startMonth; wins over months",
  })
  @ApiResponse({ status: 200, description: "Savings rate data retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getSavingsRate(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetReportQueryDto,
  ) {
    return this.budgetReportsService.getSavingsRate(
      req.user.id,
      id,
      query.months || 12,
      reportMonthsOf(query),
    );
  }

  @Get(":id/reports/health-score-history")
  @AllowDelegate()
  @ApiOperation({ summary: "Get health score history over N months" })
  @ApiParam({ name: "id", description: "Budget UUID" })
  @ApiQuery({
    name: "months",
    required: false,
    type: Number,
    description: "Number of months (default 12)",
  })
  @ApiQuery({
    name: "startMonth",
    required: false,
    type: String,
    description:
      "First month (YYYY-MM, 1900-2100); requires endMonth. Omit with endMonth for All Time (from the budget's first month)",
  })
  @ApiQuery({
    name: "endMonth",
    required: false,
    type: String,
    description:
      "Last month (YYYY-MM, 1900-2100), at most 1200 months after startMonth; wins over months",
  })
  @ApiResponse({
    status: 200,
    description: "Health score history data retrieved",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Budget not found" })
  getHealthScoreHistory(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BudgetReportQueryDto,
  ) {
    return this.budgetReportsService.getHealthScoreHistory(
      req.user.id,
      id,
      query.months || 12,
      reportMonthsOf(query),
    );
  }
}
