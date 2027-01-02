import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Request,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { DemoRestricted } from "../common/decorators/demo-restricted.decorator";
import { BankRowDecisionsService } from "./bank-row-decisions.service";
import type {
  BankRowDecisionView,
  BankRowUndoView,
} from "./bank-row-decisions.types";

/**
 * The log of approved bank sync proposals and its undo
 * (docs/specs/bank-sync-assistant-matches.md sections 6 and 7). Owner only: no
 * `@AllowDelegate`, and no `@AllowPat`, so a personal access token (and with it
 * an assistant) can neither read the log nor undo.
 */
@ApiTags("Bank sync")
@Controller("bank-sync/decisions")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class BankRowDecisionsController {
  constructor(private readonly decisions: BankRowDecisionsService) {}

  @Get()
  @ApiOperation({
    summary: "Bank sync decisions an assistant proposed, newest first",
  })
  list(
    @Request() req: { user: { id: string } },
  ): Promise<BankRowDecisionView[]> {
    return this.decisions.list(req.user.id);
  }

  @Post(":id/undo")
  @DemoRestricted()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Undo one bank sync decision" })
  @ApiParam({ name: "id", description: "Decision ID" })
  undo(
    @Request() req: { user: { id: string } },
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<BankRowUndoView> {
    return this.decisions.undo(req.user.id, id);
  }
}
