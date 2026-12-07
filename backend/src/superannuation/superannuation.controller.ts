import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import {
  SuperannuationSummaryQueryDto,
  UpdateSuperannuationSettingsDto,
  UpsertSuperannuationFundDto,
} from "./dto/superannuation.dto";
import {
  SuperannuationFundView,
  SuperannuationService,
  SuperannuationSettingsView,
} from "./superannuation.service";
import { SuperannuationSummary } from "./superannuation-summary";

/**
 * Australian superannuation (docs/specs/superannuation.md section 6).
 * Owner-only on every route by the global delegate guard's default; `userId`
 * comes from the JWT and never from the request.
 */
@ApiTags("Superannuation")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@Controller("superannuation")
export class SuperannuationController {
  constructor(private readonly service: SuperannuationService) {}

  @Get("settings")
  @ApiOperation({ summary: "The contribution caps and role categories" })
  @ApiResponse({ status: 200, description: "The settings" })
  getSettings(@Request() req): Promise<SuperannuationSettingsView> {
    return this.service.getSettings(req.user.id);
  }

  @Put("settings")
  @ApiOperation({ summary: "Save the contribution caps and role categories" })
  @ApiResponse({ status: 200, description: "The saved settings" })
  updateSettings(
    @Request() req,
    @Body() dto: UpdateSuperannuationSettingsDto,
  ): Promise<SuperannuationSettingsView> {
    return this.service.updateSettings(req.user.id, dto);
  }

  @Get("funds")
  @ApiOperation({ summary: "The investment accounts marked as super funds" })
  @ApiResponse({ status: 200, description: "The funds" })
  listFunds(@Request() req): Promise<SuperannuationFundView[]> {
    return this.service.listFunds(req.user.id);
  }

  @Put("funds/:accountId")
  @ApiOperation({ summary: "Mark an investment account as a super fund" })
  @ApiResponse({ status: 200, description: "The fund" })
  upsertFund(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Body() dto: UpsertSuperannuationFundDto,
  ): Promise<SuperannuationFundView> {
    return this.service.upsertFund(req.user.id, accountId, dto);
  }

  @Delete("funds/:accountId")
  @HttpCode(204)
  @ApiOperation({ summary: "Stop treating an account as a super fund" })
  @ApiResponse({ status: 204, description: "Removed" })
  removeFund(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
  ): Promise<void> {
    return this.service.removeFund(req.user.id, accountId);
  }

  @Get("summary")
  @ApiOperation({
    summary: "A superannuation year's contributions, deductions and caps",
  })
  @ApiResponse({ status: 200, description: "The summary" })
  summary(
    @Request() req,
    @Query() query: SuperannuationSummaryQueryDto,
  ): Promise<SuperannuationSummary> {
    return this.service.summary(req.user.id, query.financialYear);
  }
}
