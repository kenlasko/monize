import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";
import { CategoryGroupsService } from "./category-groups.service";
import { JointCategoriesService } from "./joint-categories.service";
import { CreateCategoryGroupDto } from "./dto/create-category-group.dto";
import { UpdateCategoryGroupDto } from "./dto/update-category-group.dto";
import { DeleteCategoryGroupQueryDto } from "./dto/delete-category-group-query.dto";
import {
  AllowDelegate,
  DelegateRequiresCapability,
} from "../delegation/decorators/delegate-access.decorator";

/**
 * Category groups (docs/specs/category-tax-groups.md section 8.2).
 * Groups are category reference data, so a delegate reaches them exactly as
 * they reach categories: read freely, and write only with the delegation's
 * categories capability of the same operation.
 *
 * Opened to personal access tokens, as /categories is (owner-approved
 * 2026-12-11): listed in `src/auth/guards/pat-access.routes.guard.spec.ts`.
 */
@ApiTags("Category groups")
@AllowPat()
@Controller("category-groups")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class CategoryGroupsController {
  constructor(
    private readonly categoryGroupsService: CategoryGroupsService,
    private readonly jointCategories: JointCategoriesService,
  ) {}

  @Get()
  @AllowDelegate()
  @ApiOperation({
    summary: "List the user's category groups, each with its category count",
  })
  @ApiResponse({ status: 200, description: "Category groups retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  findAll(@Request() req) {
    return this.categoryGroupsService.findAll(req.user.id);
  }

  @Post()
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "create")
  @ApiOperation({ summary: "Create a category group" })
  @ApiResponse({ status: 201, description: "Category group created" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 409, description: "A group of that name exists" })
  create(@Request() req, @Body() dto: CreateCategoryGroupDto) {
    return this.categoryGroupsService.create(req.user.id, dto);
  }

  /**
   * Grantee-facing (own context, not @AllowDelegate): create a group on the
   * ledger of the owner who shares `accountId` jointly with the caller, under
   * the same policy as `POST /categories/joint/:accountId` (CT-9).
   */
  @Post("joint/:accountId")
  @ApiOperation({
    summary: "Create a category group on the owner ledger of a joint account",
  })
  @ApiParam({ name: "accountId", description: "Joint account UUID" })
  @ApiResponse({ status: 201, description: "Category group created" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 403,
    description: "Forbidden - the owner has not granted category creation",
  })
  @ApiResponse({ status: 404, description: "Account not shared jointly" })
  @ApiResponse({ status: 409, description: "A group of that name exists" })
  createForJointAccount(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Body() dto: CreateCategoryGroupDto,
  ) {
    return this.jointCategories.createGroup(
      req.user.realUserId ?? req.user.id,
      accountId,
      dto,
    );
  }

  @Get(":id")
  @AllowDelegate()
  @ApiOperation({ summary: "Get a category group" })
  @ApiParam({ name: "id", description: "Category group UUID" })
  @ApiResponse({ status: 200, description: "Category group retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category group not found" })
  findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.categoryGroupsService.findOne(req.user.id, id);
  }

  @Patch(":id")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "edit")
  @ApiOperation({ summary: "Rename or describe a category group" })
  @ApiParam({ name: "id", description: "Category group UUID" })
  @ApiResponse({ status: 200, description: "Category group updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category group not found" })
  @ApiResponse({ status: 409, description: "A group of that name exists" })
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryGroupDto,
  ) {
    return this.categoryGroupsService.update(req.user.id, id, dto);
  }

  @Delete(":id")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "delete")
  @ApiOperation({
    summary:
      "Delete a category group; its categories lose the group and keep everything else. 409 with the report count when saved custom reports filter on it, unless clearReferences=true",
  })
  @ApiParam({ name: "id", description: "Category group UUID" })
  @ApiResponse({
    status: 200,
    description:
      "Category group deleted: { categoriesCleared, customReportsCleared }",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Category group not found" })
  @ApiResponse({
    status: 409,
    description: "Saved custom reports filter on this group",
  })
  remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: DeleteCategoryGroupQueryDto,
  ) {
    return this.categoryGroupsService.remove(
      req.user.id,
      id,
      query.clearReferences === true,
    );
  }
}
