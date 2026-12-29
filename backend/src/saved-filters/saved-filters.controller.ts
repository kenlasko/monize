import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { CreateSavedFilterDto } from "./dto/create-saved-filter.dto";
import { SavedFiltersQueryDto } from "./dto/saved-filters-query.dto";
import { UpdateSavedFilterDto } from "./dto/update-saved-filter.dto";
import { SavedFiltersService, SavedFilterView } from "./saved-filters.service";

/**
 * A person's own saved filters.
 *
 * Deliberately NOT `@AllowDelegate`, on the class or any route: a saved filter
 * names accounts, payees and categories, some of which a delegate acting for
 * the owner may not see, so `AccountDelegateGuard` answers 403 before the
 * handler runs. Not `@AllowPat` either: only the app's own pages read these.
 */
@ApiTags("Saved filters")
@Controller("saved-filters")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class SavedFiltersController {
  constructor(private readonly savedFilters: SavedFiltersService) {}

  @Get()
  @ApiOperation({ summary: "List the caller's saved filters on one page" })
  @ApiResponse({ status: 200, description: "By name, ignoring case" })
  @ApiResponse({ status: 400, description: "Unknown page" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  list(
    @Request() req,
    @Query() query: SavedFiltersQueryDto,
  ): Promise<SavedFilterView[]> {
    return this.savedFilters.list(req.user.id, query.surface);
  }

  @Post()
  @ApiOperation({ summary: "Save filters under a name" })
  @ApiResponse({ status: 201, description: "The stored filter" })
  @ApiResponse({
    status: 400,
    description: "Malformed, or the page already has as many as it can keep",
  })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 409, description: "The page already has that name" })
  create(
    @Request() req,
    @Body() dto: CreateSavedFilterDto,
  ): Promise<SavedFilterView> {
    return this.savedFilters.create(req.user.id, dto);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Rename a saved filter or replace its filters" })
  @ApiParam({ name: "id", description: "Saved filter ID" })
  @ApiResponse({ status: 200, description: "The stored filter" })
  @ApiResponse({ status: 400, description: "Malformed, or nothing to change" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Not one of the caller's" })
  @ApiResponse({ status: 409, description: "The page already has that name" })
  update(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateSavedFilterDto,
  ): Promise<SavedFilterView> {
    return this.savedFilters.update(req.user.id, id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Delete a saved filter" })
  @ApiParam({ name: "id", description: "Saved filter ID" })
  @ApiResponse({ status: 204, description: "Deleted" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Not one of the caller's" })
  async remove(
    @Request() req,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.savedFilters.remove(req.user.id, id);
  }
}
