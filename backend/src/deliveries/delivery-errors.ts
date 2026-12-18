import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";

/** The refusals of delivery tracking, in the person's language. */

export const deliveryNotFound = (): NotFoundException =>
  new NotFoundException(
    tr("errors.deliveries.notFound", "That delivery was not found."),
  );

export const deliveryEventNotFound = (): NotFoundException =>
  new NotFoundException(
    tr(
      "errors.deliveries.eventNotFound",
      "That delivery status was not found.",
    ),
  );

export const invalidTrackingNumber = (): BadRequestException =>
  new BadRequestException(
    tr(
      "errors.deliveries.invalidTrackingNumber",
      "A tracking number is 8 to 40 letters and digits, with at least one digit.",
    ),
  );

export const occurredAtInFuture = (): BadRequestException =>
  new BadRequestException(
    tr(
      "errors.deliveries.occurredAtInFuture",
      "A status cannot be dated in the future.",
    ),
  );

export const alreadyTracked = (): ConflictException =>
  new ConflictException(
    tr(
      "errors.deliveries.alreadyTracked",
      "This transaction already tracks that package. Update its status instead.",
    ),
  );

export const duplicateTrackingNumber = (): ConflictException =>
  new ConflictException(
    tr(
      "errors.deliveries.duplicateTrackingNumber",
      "Another package of this transaction already has that tracking number.",
    ),
  );

export const eventNotUnmatched = (): ConflictException =>
  new ConflictException(
    tr(
      "errors.deliveries.eventNotUnmatched",
      "This status already belongs to a delivery. Remove it from the delivery instead.",
    ),
  );

export const deliveryChanged = (): ConflictException =>
  new ConflictException(
    tr(
      "errors.deliveries.changed",
      "This delivery changed while you were working on it. Reload and try again.",
    ),
  );
