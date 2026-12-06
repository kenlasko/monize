import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { DOCUMENT_KINDS, DocumentKind } from "../attachment-parent";

/**
 * `PATCH attachments/:id`: what a warranty's document is, changed after
 * upload. The one field is required. A transaction's attachment has a kind
 * to change only when a warranty linked to it lists it (issue 2840); the
 * service refuses any other.
 */
export class UpdateDocumentKindDto {
  @ApiProperty({
    enum: DOCUMENT_KINDS,
    description:
      "What the document is: receipt, manual, photo, warranty (the certificate) or other",
  })
  @IsIn(DOCUMENT_KINDS)
  documentKind: DocumentKind;
}
