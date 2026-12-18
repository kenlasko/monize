import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { Response } from "express";
import { ParseOptionalCalendarDatePipe } from "../common/pipes/parse-calendar-date.pipe";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";
import { AccountStatementsService } from "./account-statements.service";
import {
  AccountStatementResponseDto,
  CreateAccountStatementDto,
  UpdateAccountStatementDto,
} from "./dto/account-statement.dto";

/**
 * An account's reconciliation statements (docs/future-plans/account-documents.md
 * section 5). Owner-only: no `@AllowDelegate` (D7), so a delegate is refused by
 * the delegate guard, and a joint-account grantee reads the owner's account as
 * absent (404). Reachable with a personal access token, like the account and
 * attachment controllers (reviewed entry in `pat-access.routes.guard.spec.ts`):
 * the list is a read, and the three writes need a write-scoped token.
 */
@ApiTags("Accounts")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@AllowPat()
@Controller()
export class AccountStatementsController {
  constructor(private readonly statementsService: AccountStatementsService) {}

  @Get("accounts/:accountId/statements")
  @ApiOperation({ summary: "List an account's statements, newest first" })
  @ApiParam({ name: "accountId", description: "Account UUID" })
  @ApiQuery({
    name: "statementDate",
    required: false,
    description: "YYYY-MM-DD: only the statement for that date (or none)",
  })
  @ApiResponse({ status: 200, type: [AccountStatementResponseDto] })
  @ApiResponse({ status: 404, description: "Account not found" })
  list(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Query("statementDate", ParseOptionalCalendarDatePipe)
    statementDate?: string,
  ): Promise<AccountStatementResponseDto[]> {
    return this.statementsService.list(req.user.id, accountId, statementDate);
  }

  @Post("accounts/:accountId/statements")
  @ApiOperation({
    summary: "Get or create the account's statement for a date",
  })
  @ApiParam({ name: "accountId", description: "Account UUID" })
  @ApiResponse({
    status: 201,
    description: "Created",
    type: AccountStatementResponseDto,
  })
  @ApiResponse({
    status: 200,
    description:
      "A statement for that date already existed: that row, its balance written only when one was given and differs",
    type: AccountStatementResponseDto,
  })
  @ApiResponse({ status: 404, description: "Account not found" })
  async ensure(
    @Request() req,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Body() dto: CreateAccountStatementDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccountStatementResponseDto> {
    const outcome = await this.statementsService.ensure(
      req.user.id,
      accountId,
      dto,
    );
    if (!outcome.created) res.status(HttpStatus.OK);
    return outcome.statement;
  }

  @Patch("account-statements/:id")
  @ApiOperation({ summary: "Change a statement's date or balance" })
  @ApiParam({ name: "id", description: "Statement UUID" })
  @ApiResponse({ status: 200, type: AccountStatementResponseDto })
  @ApiResponse({ status: 404, description: "Statement not found" })
  @ApiResponse({
    status: 409,
    description: "Another statement of the account has that date",
  })
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountStatementDto,
  ): Promise<AccountStatementResponseDto> {
    return this.statementsService.update(req.user.id, id, dto);
  }

  @Delete("account-statements/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a statement and its files" })
  @ApiParam({ name: "id", description: "Statement UUID" })
  @ApiResponse({ status: 204, description: "Deleted" })
  @ApiResponse({ status: 404, description: "Statement not found" })
  remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.statementsService.remove(req.user.id, id);
  }
}
