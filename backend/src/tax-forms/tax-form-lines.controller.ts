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
import { TaxFormLinesService } from "./tax-form-lines.service";
import { TaxFormLineWithCount } from "./tax-forms.service";
import { DelegateTaxFormLine, lineForDelegate } from "./tax-form-delegate-view";
import { CreateTaxFormLineDto } from "./dto/create-tax-form-line.dto";
import { UpdateTaxFormLineDto } from "./dto/update-tax-form-line.dto";
import { DeleteTaxFormQueryDto } from "./dto/tax-form-query.dto";
import {
  AllowDelegate,
  DelegateRequiresCapability,
} from "../delegation/decorators/delegate-access.decorator";

/**
 * The lines of a tax form (docs/specs/category-tax-groups.md section
 * 8.2); delegate and token access as `TaxFormsController`.
 */
@ApiTags("Tax forms")
@AllowPat()
@Controller("tax-forms/:formId/lines")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class TaxFormLinesController {
  constructor(private readonly linesService: TaxFormLinesService) {}

  @Get()
  @AllowDelegate()
  @ApiOperation({ summary: "List a tax form's lines with category counts" })
  @ApiParam({ name: "formId", description: "Tax form UUID" })
  @ApiResponse({ status: 200, description: "Lines retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Tax form not found" })
  async findAll(
    @Request() req,
    @Param("formId", ParseUUIDPipe) formId: string,
  ): Promise<TaxFormLineWithCount[] | DelegateTaxFormLine[]> {
    const lines = await this.linesService.findAll(req.user.id, formId);
    // An acting delegate's list carries no retirement plan kind counts.
    const byDelegate = (req.user.realUserId ?? req.user.id) !== req.user.id;
    return byDelegate ? lines.map(lineForDelegate) : lines;
  }

  @Post()
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "create")
  @ApiOperation({ summary: "Add a line to a tax form" })
  @ApiParam({ name: "formId", description: "Tax form UUID" })
  @ApiResponse({ status: 201, description: "Line created" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Tax form not found" })
  @ApiResponse({ status: 409, description: "The form has that line" })
  create(
    @Request() req,
    @Param("formId", ParseUUIDPipe) formId: string,
    @Body() dto: CreateTaxFormLineDto,
  ) {
    return this.linesService.create(req.user.id, formId, dto);
  }

  @Get(":lineId")
  @AllowDelegate()
  @ApiOperation({ summary: "Get a tax form line" })
  @ApiParam({ name: "formId", description: "Tax form UUID" })
  @ApiParam({ name: "lineId", description: "Line UUID" })
  @ApiResponse({ status: 200, description: "Line retrieved" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Line not found" })
  findOne(
    @Request() req,
    @Param("formId", ParseUUIDPipe) formId: string,
    @Param("lineId", ParseUUIDPipe) lineId: string,
  ) {
    return this.linesService.findOne(req.user.id, formId, lineId);
  }

  @Patch(":lineId")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "edit")
  @ApiOperation({ summary: "Update a tax form line" })
  @ApiParam({ name: "formId", description: "Tax form UUID" })
  @ApiParam({ name: "lineId", description: "Line UUID" })
  @ApiResponse({ status: 200, description: "Line updated" })
  @ApiResponse({ status: 400, description: "Bad request" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Line not found" })
  @ApiResponse({ status: 409, description: "The form has that line" })
  update(
    @Request() req,
    @Param("formId", ParseUUIDPipe) formId: string,
    @Param("lineId", ParseUUIDPipe) lineId: string,
    @Body() dto: UpdateTaxFormLineDto,
  ) {
    return this.linesService.update(req.user.id, formId, lineId, dto);
  }

  @Delete(":lineId")
  @AllowDelegate()
  @DelegateRequiresCapability("categories", "delete")
  @ApiOperation({
    summary:
      "Delete a tax form line; 409 with the counts when categories or retirement plan contribution kinds use it, unless clearReferences=true; an acting delegate is refused (403) while any kind uses it",
  })
  @ApiParam({ name: "formId", description: "Tax form UUID" })
  @ApiParam({ name: "lineId", description: "Line UUID" })
  @ApiResponse({
    status: 200,
    description:
      "Line deleted: { categoriesCleared, retirementKindsCleared }; a delegate's answer has no retirementKindsCleared",
  })
  @ApiResponse({
    status: 403,
    description:
      "An acting delegate's delete of a line the owner's retirement plans use",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Line not found" })
  @ApiResponse({
    status: 409,
    description: "Categories or retirement plan kinds use this line",
  })
  remove(
    @Request() req,
    @Param("formId", ParseUUIDPipe) formId: string,
    @Param("lineId", ParseUUIDPipe) lineId: string,
    @Query() query: DeleteTaxFormQueryDto,
  ) {
    // An acting delegate may not clear the owner's retirement plan kinds.
    const byDelegate = (req.user.realUserId ?? req.user.id) !== req.user.id;
    return this.linesService.remove(
      req.user.id,
      formId,
      lineId,
      query.clearReferences === true,
      {
        expectedCategories: query.expectedCategories,
        expectedRetirementKinds: query.expectedRetirementKinds,
      },
      byDelegate,
    );
  }
}
