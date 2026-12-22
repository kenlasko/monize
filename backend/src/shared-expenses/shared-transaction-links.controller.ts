import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  LinkSharedTransactionDto,
  SharedEntryCandidatesDto,
  SharedTransactionCandidatesDto,
} from "./dto/shared-transaction-link.dto";
import { SharedTransactionLinksService } from "./shared-transaction-links.service";

type SharedRequest = { user: { id: string } };

/**
 * No `SharedNotificationsInterceptor` here, on purpose: a link is private and
 * leaves nothing for the group to be told about.
 */
@ApiTags("Shared expenses")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@Controller("shared-expenses")
export class SharedTransactionLinksController {
  constructor(private readonly links: SharedTransactionLinksService) {}

  @Post("groups/:groupId/entries/:entryId/transaction-links")
  link(
    @Request() req: SharedRequest,
    @Param("groupId", ParseUUIDPipe) groupId: string,
    @Param("entryId", ParseUUIDPipe) entryId: string,
    @Body() dto: LinkSharedTransactionDto,
  ) {
    return this.links.link(req.user.id, groupId, entryId, dto.transactionId);
  }

  @Get("groups/:groupId/entries/:entryId/transaction-links")
  entryLinks(
    @Request() req: SharedRequest,
    @Param("groupId", ParseUUIDPipe) groupId: string,
    @Param("entryId", ParseUUIDPipe) entryId: string,
  ) {
    return this.links.entryLinks(req.user.id, groupId, entryId);
  }

  @Get("groups/:groupId/entries/:entryId/transaction-candidates")
  transactionCandidates(
    @Request() req: SharedRequest,
    @Param("groupId", ParseUUIDPipe) groupId: string,
    @Param("entryId", ParseUUIDPipe) entryId: string,
    @Query() query: SharedTransactionCandidatesDto,
  ) {
    return this.links.transactionCandidates(
      req.user.id,
      groupId,
      entryId,
      query,
    );
  }

  @Get("transactions/:transactionId/link")
  transactionLink(
    @Request() req: SharedRequest,
    @Param("transactionId", ParseUUIDPipe) transactionId: string,
  ) {
    return this.links.transactionLink(req.user.id, transactionId);
  }

  @Get("transactions/:transactionId/entry-candidates")
  entryCandidates(
    @Request() req: SharedRequest,
    @Param("transactionId", ParseUUIDPipe) transactionId: string,
    @Query() query: SharedEntryCandidatesDto,
  ) {
    return this.links.entryCandidates(req.user.id, transactionId, query);
  }

  @Delete("transaction-links/:linkId")
  unlink(
    @Request() req: SharedRequest,
    @Param("linkId", ParseUUIDPipe) linkId: string,
  ) {
    return this.links.unlink(req.user.id, linkId);
  }
}
