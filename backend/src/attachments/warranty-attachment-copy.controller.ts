import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { CopyAttachmentToWarrantyDto } from "./dto/copy-attachment-to-warranty.dto";
import { TransactionAttachment } from "./entities/transaction-attachment.entity";
import { WarrantyAttachmentCopyService } from "./warranty-attachment-copy.service";
import { ListWarrantyDocumentCandidatesDto } from "./dto/list-warranty-document-candidates.dto";
import {
  WarrantyDocumentCandidatePage,
  WarrantyDocumentCandidatesService,
} from "./warranty-document-candidates.service";
import { AllowPat } from "../auth/pat-access/pat-access.decorator";

/**
 * The warranty's "add an existing document" routes: the documents it can
 * take, and the copy. Owner only, as every warranty upload is: no
 * `@AllowDelegate`, so a delegate is refused by the global delegate guard
 * before the service runs.
 */
@ApiTags("Attachments")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@AllowPat()
@Controller()
export class WarrantyAttachmentCopyController {
  constructor(
    private readonly copies: WarrantyAttachmentCopyService,
    private readonly candidates: WarrantyDocumentCandidatesService,
  ) {}

  @Get("warranties/:warrantyId/attachments/candidates")
  @ApiOperation({
    summary:
      "List the reader's own documents (on a transaction or another warranty) that can be added to a warranty, newest first, leaving out what it already lists",
  })
  @ApiResponse({ status: 200, description: "A page of candidate documents" })
  @ApiResponse({ status: 404, description: "Warranty not found" })
  listCandidates(
    @Request() req,
    @Param("warrantyId", ParseUUIDPipe) warrantyId: string,
    @Query() query: ListWarrantyDocumentCandidatesDto,
  ): Promise<WarrantyDocumentCandidatePage> {
    return this.candidates.list(req.user.id, warrantyId, query);
  }

  @Post("warranties/:warrantyId/attachments/copy")
  @ApiOperation({
    summary:
      "Add a document already uploaded elsewhere (a transaction's receipt, another warranty's manual) to a warranty, as a copy",
  })
  @ApiResponse({ status: 201, description: "The new attachment's metadata" })
  @ApiResponse({
    status: 400,
    description: "Not the reader's own document, or already on this warranty",
  })
  @ApiResponse({ status: 404, description: "Attachment or warranty not found" })
  copy(
    @Request() req,
    @Param("warrantyId", ParseUUIDPipe) warrantyId: string,
    @Body() dto: CopyAttachmentToWarrantyDto,
  ): Promise<TransactionAttachment> {
    return this.copies.copyToWarranty(req.user.id, warrantyId, dto);
  }
}
