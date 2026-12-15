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
import { TaxFormWithLines, TaxFormsService } from "./tax-forms.service";
import {
  DelegateTaxFormWithLines,
  formForDelegate,
} from "./tax-form-delegate-view";
import { CreateTaxFormDto } from "./dto/create-tax-form.dto";
import { UpdateTaxFormDto } from "./dto/update-tax-form.dto";
import {
  DeleteTaxFormQueryDto,
  ListTaxFormsQueryDto,
} from "./dto/tax-form-query.dto";
import {
  AllowDelegate,
  DelegateRequiresCapability,
} from "../delegation/decorators/delegate-access.decorator";

/**
 * Tax forms (docs/specs/category-tax-groups.md section 8.2). Forms are
 * category reference data, so a delegate reaches them exactly as they reach
 * categories: read freely, and write only with the delegation's categories
 * capability of the same operation.
 *
 * Opened to personal access tokens, as /categories is (owner-approved
 * 2026-12-11): listed in `src/auth/guards/pat-access.routes.guard.spec.ts`.
 */
@ApiTags("Tax forms")
@AllowPat()
@Controller("tax-forms")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class TaxFormsController {
  constructor(private readonly taxFormsService: TaxFormsService) {}

  @Get()
  @AllowDelegate()
  @ApiOperation({
    summary:
      "List the user's tax forms with their lines and category counts; search matches form name, line name and line number",
  })
  @ApiResponse({ status: 200, description: "Tax forms retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async findAll(
    @Request() req,
    @Query() query: ListTaxFormsQueryDto,
  ): Promise<TaxFormWithLines[] | DelegateTaxFormWithLines[]> {
    const forms = await this.taxFormsService.findAll(req.user.id, query.search);
    // Retirement plans are owner-only (docs/specs/retirement-accounts.md
    // decision 13): an acting delegate's list carries no kind counts.
    const byDelegate = (req.user.realUserId ?? req.user.id) !== req.user.id;
    return byDelegate ? forms.map(formForDelegate) : forms;
  }

  @Post()
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "create")
  @ApiOperation({ summary: "Create a tax form" })
  @ApiResponse({ status: 201, description: "Tax form created" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 409, description: "A form of that name exists" })
  create(@Request() req, @Body() dto: CreateTaxFormDto) {
    return this.taxFormsService.create(req.user.id, dto);
  }

  @Get(":id")
  @AllowDelegate()
  @ApiOperation({ summary: "Get a tax form" })
  @ApiParam({ name: "id", description: "Tax form UUID" })
  @ApiResponse({ status: 200, description: "Tax form retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Tax form not found" })
  findOne(@Request() req, @Param("id", ParseUUIDPipe) id: string) {
    return this.taxFormsService.findOne(req.user.id, id);
  }

  @Patch(":id")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "edit")
  @ApiOperation({ summary: "Update a tax form" })
  @ApiParam({ name: "id", description: "Tax form UUID" })
  @ApiResponse({ status: 200, description: "Tax form updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Tax form not found" })
  @ApiResponse({ status: 409, description: "A form of that name exists" })
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaxFormDto,
  ) {
    return this.taxFormsService.update(req.user.id, id, dto);
  }

  @Delete(":id")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "delete")
  @ApiOperation({
    summary:
      "Delete a tax form and its lines; 409 with the counts when categories or retirement plan contribution kinds use it, unless clearReferences=true; an acting delegate is refused (403) while any kind uses it",
  })
  @ApiParam({ name: "id", description: "Tax form UUID" })
  @ApiResponse({
    status: 200,
    description:
      "Tax form deleted: { categoriesCleared, retirementKindsCleared }; a delegate's answer has no retirementKindsCleared",
  })
  @ApiResponse({
    status: 403,
    description:
      "An acting delegate's delete of a form the owner's retirement plans use",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Tax form not found" })
  @ApiResponse({
    status: 409,
    description: "Categories or retirement plan kinds use this form",
  })
  remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: DeleteTaxFormQueryDto,
  ) {
    // An acting delegate may not clear the owner's retirement plan kinds.
    const byDelegate = (req.user.realUserId ?? req.user.id) !== req.user.id;
    return this.taxFormsService.remove(
      req.user.id,
      id,
      query.clearReferences === true,
      {
        expectedCategories: query.expectedCategories,
        expectedRetirementKinds: query.expectedRetirementKinds,
      },
      byDelegate,
    );
  }
}
