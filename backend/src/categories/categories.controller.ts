import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
  Query,
  ParseBoolPipe,
  ParseUUIDPipe,
  ForbiddenException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { CategoriesService } from "./categories.service";
import { JointCategoriesService } from "./joint-categories.service";
import { CategoryDetailService } from "./category-detail.service";
import { CategoryDetailDto } from "./dto/category-detail.dto";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";
import { RemoveCategoryQueryDto } from "./dto/remove-category-query.dto";
import { ReassignTransactionsDto } from "./dto/reassign-transactions.dto";
import { ImportDefaultsDto } from "./dto/import-defaults.dto";
import { DEFAULT_CATEGORY_COUNTRY_CODES } from "./country-category-additions";
import {
  AllowDelegate,
  DelegateRequiresCapability,
} from "../delegation/decorators/delegate-access.decorator";
import { DelegationService } from "../delegation/delegation.service";
import { delegateReadableAccountScope } from "../delegation/delegate-account-scope.util";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";

@ApiTags("Categories")
@AllowPat()
@Controller("categories")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class CategoriesController {
  constructor(
    private readonly categoriesService: CategoriesService,
    private readonly categoryDetailService: CategoryDetailService,
    private readonly jointCategories: JointCategoriesService,
    private readonly delegationService: DelegationService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create a new category" })
  @ApiResponse({ status: 201, description: "Category created successfully" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "create")
  create(@Request() req, @Body() createCategoryDto: CreateCategoryDto) {
    return this.categoriesService.create(req.user.id, createCategoryDto);
  }

  /**
   * Grantee-facing (own context, not @AllowDelegate): create a category on the
   * ledger of the owner who shares `accountId` jointly with the caller. A
   * joint row belongs to the owner and may only carry the owner's category
   * ids, so text typed into that register's picker has nowhere else to go --
   * `POST /categories` above writes to the caller's own ledger. Authorized by
   * the delegation's categories-can-create capability; see
   * JointCategoriesService for why the account gate is READ.
   */
  @Post("joint/:accountId")
  @ApiOperation({
    summary: "Create a category on the owner ledger of a joint account",
  })
  @ApiParam({ name: "accountId", description: "Joint account UUID" })
  @ApiResponse({ status: 201, description: "Category created successfully" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - the owner has not granted category creation",
  })
  @ApiResponse({ status: 404, description: "Account not shared jointly" })
  createForJointAccount(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Body() createCategoryDto: CreateCategoryDto,
  ) {
    return this.jointCategories.create(
      req.user.realUserId ?? req.user.id,
      accountId,
      createCategoryDto,
    );
  }

  @Get()
  @ApiOperation({ summary: "Get all categories for the authenticated user" })
  @ApiQuery({
    name: "includeSystem",
    required: false,
    type: Boolean,
    description: "Include system categories",
  })
  @ApiQuery({
    name: "usage",
    required: false,
    type: Boolean,
    description:
      "Add usageCount: every record a delete would refuse for (the Categories page)",
  })
  @ApiResponse({
    status: 200,
    description: "List of categories retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @AllowDelegate()
  findAll(
    @Request() req,
    @Query("includeSystem", new ParseBoolPipe({ optional: true }))
    includeSystem?: boolean,
    @Query("usage", new ParseBoolPipe({ optional: true }))
    usage?: boolean,
  ) {
    return this.categoriesService.findAll(req.user.id, includeSystem || false, {
      withUsage: usage || false,
    });
  }

  @Get("tree")
  @AllowDelegate()
  @ApiOperation({ summary: "Get categories in tree structure (hierarchical)" })
  @ApiResponse({
    status: 200,
    description: "Category tree retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getTree(@Request() req) {
    return this.categoriesService.getTree(req.user.id);
  }

  @Get("stats")
  @AllowDelegate()
  @ApiOperation({ summary: "Get category statistics" })
  @ApiResponse({
    status: 200,
    description: "Category statistics retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getStats(@Request() req) {
    return this.categoriesService.getStats(req.user.id);
  }

  @Get("default-countries")
  @AllowDelegate()
  @ApiOperation({
    summary: "List countries with a default-category overlay",
  })
  @ApiResponse({
    status: 200,
    description: "Supported country codes retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getDefaultCountries(): { countries: string[] } {
    return { countries: [...DEFAULT_CATEGORY_COUNTRY_CODES] };
  }

  @Post("import-defaults")
  @ApiOperation({ summary: "Import default categories for new users" })
  @ApiResponse({
    status: 201,
    description: "Default categories imported successfully",
  })
  @ApiResponse({
    status: 400,
    description: "User already has categories",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  importDefaults(@Request() req, @Body() importDefaultsDto: ImportDefaultsDto) {
    return this.categoriesService.importDefaults(
      req.user.id,
      importDefaultsDto,
    );
  }

  @Get("income")
  @AllowDelegate()
  @ApiOperation({ summary: "Get all income categories" })
  @ApiResponse({
    status: 200,
    description: "Income categories retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getIncomeCategories(@Request() req) {
    return this.categoriesService.findByType(req.user.id, true);
  }

  @Get("expense")
  @AllowDelegate()
  @ApiOperation({ summary: "Get all expense categories" })
  @ApiResponse({
    status: 200,
    description: "Expense categories retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getExpenseCategories(@Request() req) {
    return this.categoriesService.findByType(req.user.id, false);
  }

  @Get("transfer")
  @AllowDelegate()
  @ApiOperation({ summary: "Get all transfer categories" })
  @ApiResponse({
    status: 200,
    description: "Transfer categories retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  getTransferCategories(@Request() req) {
    return this.categoriesService.findByCategoryType(req.user.id, "transfer");
  }

  @Get(":id/detail")
  @AllowDelegate()
  @ApiOperation({ summary: "Get the category detail page aggregate" })
  @ApiParam({ name: "id", description: "Category UUID" })
  @ApiResponse({
    status: 200,
    description: "Category detail for the category detail page",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category not found" })
  async getDetail(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<CategoryDetailDto> {
    // An acting delegate sees only the accounts they were granted READ on,
    // exactly as the register and the analytics endpoints scope them.
    const accountScope = await delegateReadableAccountScope(
      req,
      this.delegationService,
    );
    return this.categoryDetailService.getDetail(req.user.id, id, accountScope);
  }

  @Get(":id")
  @AllowDelegate()
  @ApiOperation({ summary: "Get a specific category by ID" })
  @ApiParam({ name: "id", description: "Category UUID" })
  @ApiResponse({
    status: 200,
    description: "Category retrieved successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - category does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Category not found" })
  findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.categoriesService.findOne(req.user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a category" })
  @ApiParam({ name: "id", description: "Category UUID" })
  @ApiResponse({
    status: 200,
    description: "Category updated successfully",
  })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - category does not belong to user",
  })
  @ApiResponse({ status: 404, description: "Category not found" })
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "edit")
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateCategoryDto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(req.user.id, id, updateCategoryDto);
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete a category" })
  @ApiParam({ name: "id", description: "Category UUID" })
  @ApiResponse({ status: 200, description: "Category deleted successfully" })
  @ApiResponse({
    status: 400,
    description: "Cannot delete category with subcategories",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description:
      "Forbidden - category does not belong to user, or an acting delegate's delete of a category the owner's retirement plans use",
  })
  @ApiResponse({ status: 404, description: "Category not found" })
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "delete")
  remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: RemoveCategoryQueryDto,
  ) {
    // Moving rows rewrites the owner's whole ledger, which POST /:id/reassign
    // keeps owner-only; a delegate may delete only a category nothing uses.
    const byDelegate = (req.user.realUserId ?? req.user.id) !== req.user.id;
    // An empty `reassignTo=` is absent, as the DTO treats it.
    const reassignTo = query.reassignTo || undefined;
    if (reassignTo !== undefined && byDelegate) {
      throw new ForbiddenException(
        tr(
          "errors.categories.reassignOwnerOnly",
          "Only the owner can move transactions to another category",
        ),
      );
    }
    // Nor may a delegate clear the owner's retirement plan kinds' matcher:
    // the service refuses under the category's row lock while any names it.
    return this.categoriesService.remove(req.user.id, id, reassignTo, {
      byDelegate,
    });
  }

  @Get(":id/transaction-count")
  @AllowDelegate()
  @ApiOperation({
    summary:
      "Get how many records use a category (every reference a delete refuses for) and how many of them a reassign moves",
  })
  @ApiParam({ name: "id", description: "Category UUID" })
  @ApiResponse({
    status: 200,
    description: "Usage retrieved successfully: { count, movableCount }",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category not found" })
  getUsage(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.categoriesService.getUsage(req.user.id, id);
  }

  @Post(":id/reassign")
  @ApiOperation({
    summary: "Reassign transactions from this category to another",
  })
  @ApiParam({ name: "id", description: "Source category UUID" })
  @ApiResponse({
    status: 200,
    description: "Transactions reassigned successfully",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category not found" })
  reassignTransactions(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() reassignDto: ReassignTransactionsDto,
  ) {
    return this.categoriesService.reassignTransactions(
      req.user.id,
      id,
      reassignDto.toCategoryId ?? null,
    );
  }
}
