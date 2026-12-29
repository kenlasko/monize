import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Put,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  BudgetWizardDraftsService,
  BudgetWizardDraftView,
  SavedBudgetWizardDraft,
} from "./budget-wizard-drafts.service";
import { SaveBudgetWizardDraftDto } from "./dto/save-budget-wizard-draft.dto";

/**
 * The caller's own unfinished budget.
 *
 * Deliberately NOT `@AllowDelegate`, on the class or any route: a delegate
 * reads budgets and never makes one, so `AccountDelegateGuard` answers 403
 * before the handler runs. Not `@AllowPat` either: only the wizard reads these.
 */
@ApiTags("Budgets")
@Controller("budgets/wizard-draft")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class BudgetWizardDraftsController {
  constructor(private readonly drafts: BudgetWizardDraftsService) {}

  @Get()
  @ApiOperation({ summary: "Get the caller's unfinished budget, if any" })
  @ApiResponse({ status: 200, description: "The draft, or null" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  async find(@Request() req): Promise<{ draft: BudgetWizardDraftView | null }> {
    return { draft: await this.drafts.find(req.user.id) };
  }

  @Put(":id")
  @ApiOperation({ summary: "Save the unfinished budget" })
  @ApiParam({ name: "id", description: "Draft UUID, chosen by the client" })
  @ApiResponse({ status: 200, description: "The stored revision" })
  @ApiResponse({ status: 400, description: "Malformed or too large" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({
    status: 409,
    description:
      "The draft is gone, was changed elsewhere, or the caller has another one",
  })
  save(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveBudgetWizardDraftDto,
  ): Promise<SavedBudgetWizardDraft> {
    return this.drafts.save(req.user.id, id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Discard the unfinished budget" })
  @ApiParam({ name: "id", description: "Draft UUID" })
  @ApiQuery({ name: "revision", description: "The revision being discarded" })
  @ApiResponse({ status: 204, description: "Discarded, or already gone" })
  @ApiResponse({ status: 409, description: "The draft was changed elsewhere" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("revision", ParseIntPipe) revision: number,
  ): Promise<void> {
    return this.drafts.remove(req.user.id, id, revision);
  }
}
