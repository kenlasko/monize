import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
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
import {
  CreateRetirementPlanDto,
  UpdateRetirementPlanDto,
} from "./dto/retirement-plan.dto";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";
import { ParseLowercaseUUIDPipe } from "../common/pipes/parse-lowercase-uuid.pipe";
import { RetirementPlanSummaryQueryDto } from "./dto/retirement-plan-summary-query.dto";
import type { RetirementPlanYears } from "./retirement-plan-summaries";
import { RetirementPlanSummary } from "./retirement-plan-summary";
import { PutRetirementPlanYearDto } from "./dto/retirement-plan-year.dto";
import { RetirementPlansService } from "./retirement-plans.service";
import { RetirementPlanView } from "./retirement-plan-view";

/**
 * Retirement plans (docs/specs/retirement-accounts.md section 6.7). Owner-only
 * on every route by the global delegate guard's default (spec decision 13),
 * as payroll deductions are: no route carries `@AllowDelegate()`. `userId`
 * comes from the JWT and never from the request.
 *
 * Open to personal access tokens, as payroll deductions are
 * (`@AllowPat()`, listed in `src/auth/guards/pat-access.routes.guard.spec.ts`).
 */
@ApiTags("Retirement plans")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@AllowPat()
@Controller("retirement-plans")
export class RetirementPlansController {
  constructor(private readonly service: RetirementPlansService) {}

  @Get()
  @ApiOperation({
    summary:
      "List the plans with their accounts, limits, kinds and stored years",
  })
  @ApiResponse({ status: 200, description: "The plans" })
  findAll(@Request() req): Promise<RetirementPlanView[]> {
    return this.service.findAll(req.user.id);
  }

  // Declared first, so a `GET :id` added later cannot read "summary" as an id.
  @Get("summary")
  @ApiOperation({
    summary:
      "Every plan's summary for a tax year; defaults to the plan year today falls in, per plan",
  })
  @ApiResponse({ status: 200, description: "One summary per plan" })
  @ApiResponse({ status: 400, description: "taxYear is not 1900 to 2100" })
  getSummaries(
    @Request() req,
    @Query() query: RetirementPlanSummaryQueryDto,
  ): Promise<RetirementPlanSummary[]> {
    return this.service.getSummaries(req.user.id, query.taxYear);
  }

  @Get("years")
  @ApiOperation({
    summary:
      "Every plan with a summary of each year from its first counted contribution through the current plan year, newest first",
  })
  @ApiResponse({ status: 200, description: "One entry per plan" })
  getYears(@Request() req): Promise<RetirementPlanYears[]> {
    return this.service.getYears(req.user.id);
  }

  @Post()
  @ApiOperation({
    summary: "Create a plan with its accounts, limits and kinds",
  })
  @ApiResponse({ status: 201, description: "The created plan" })
  @ApiResponse({ status: 400, description: "A kind or account is invalid" })
  @ApiResponse({ status: 404, description: "A named row is not the user's" })
  @ApiResponse({
    status: 409,
    description: "A name is taken, or an account is in a plan on those dates",
  })
  create(
    @Request() req,
    @Body() dto: CreateRetirementPlanDto,
  ): Promise<RetirementPlanView> {
    return this.service.create(req.user.id, dto);
  }

  @Patch(":id")
  @ApiOperation({
    summary: "Update a plan; a list that is sent replaces the stored one",
  })
  @ApiParam({ name: "id", description: "Retirement plan UUID" })
  @ApiResponse({ status: 200, description: "The updated plan" })
  @ApiResponse({ status: 404, description: "Plan not found" })
  @ApiResponse({
    status: 409,
    description:
      "A name is taken, an account is in a plan on those dates, or the new default deadline breaks a stored year's order",
  })
  update(
    @Request() req,
    @Param("id", ParseLowercaseUUIDPipe) id: string,
    @Body() dto: UpdateRetirementPlanDto,
  ): Promise<RetirementPlanView> {
    return this.service.update(req.user.id, id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Delete a plan; no ledger row changes" })
  @ApiParam({ name: "id", description: "Retirement plan UUID" })
  @ApiResponse({ status: 204, description: "Deleted" })
  @ApiResponse({ status: 404, description: "Plan not found" })
  async remove(
    @Request() req,
    @Param("id", ParseLowercaseUUIDPipe) id: string,
  ): Promise<void> {
    await this.service.remove(req.user.id, id);
  }

  @Put(":id/years/:taxYear")
  @ApiOperation({
    summary: "Set one year's own deadline and its limit figures",
  })
  @ApiParam({ name: "id", description: "Retirement plan UUID" })
  @ApiParam({ name: "taxYear", description: "1900 to 2100" })
  @ApiResponse({ status: 200, description: "The plan" })
  @ApiResponse({ status: 404, description: "Plan or limit not found" })
  @ApiResponse({
    status: 409,
    description: "The deadline is not between its neighbours' (RA-3)",
  })
  putYear(
    @Request() req,
    @Param("id", ParseLowercaseUUIDPipe) id: string,
    @Param("taxYear", ParseIntPipe) taxYear: number,
    @Body() dto: PutRetirementPlanYearDto,
  ): Promise<RetirementPlanView> {
    return this.service.putYear(req.user.id, id, taxYear, dto);
  }
}
