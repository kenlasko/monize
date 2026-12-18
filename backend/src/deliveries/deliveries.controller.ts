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
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import { OwnerOnly } from "../delegation/decorators/delegate-access.decorator";
import { DeliveriesService } from "./deliveries.service";
import {
  AddDeliveryEventDto,
  LinkDeliveryEventDto,
  ListDeliveriesQueryDto,
  StartTrackingDto,
  UpdateDeliveryDto,
} from "./dto/deliveries.dto";
import type {
  DeliveryView,
  UnmatchedDeliveryEventView,
} from "./dto/delivery-response";

type AuthedRequest = { user: { id: string } };

/**
 * Delivery tracking (docs/specs/delivery-tracking.md section 8). Owner-only:
 * a delegate ("acting as") session is refused on every route, as the Email
 * Receipts mailbox the deliveries are read from is. `userId` is the JWT's,
 * never the request's.
 *
 * The literal segments (`unmatched`, `transaction/:id`, `events/...`) are
 * declared before `:id`, which is a UUID (`ParseUUIDPipe`) in any case.
 */
@ApiTags("Deliveries")
@ApiBearerAuth()
@Controller("deliveries")
@UseGuards(AuthGuard("jwt"))
@OwnerOnly()
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Get()
  @ApiOperation({
    summary:
      "My deliveries with their transaction and events: active, past (delivered or no recent update) or all",
  })
  list(
    @Request() req: AuthedRequest,
    @Query() query: ListDeliveriesQueryDto,
  ): Promise<DeliveryView[]> {
    return this.deliveries.list(req.user.id, query.state ?? "active");
  }

  @Get("unmatched")
  @ApiOperation({
    summary:
      "Statuses read from my emails that no transaction was found for, with the transactions I could link each to",
  })
  unmatched(
    @Request() req: AuthedRequest,
  ): Promise<UnmatchedDeliveryEventView[]> {
    return this.deliveries.unmatched(req.user.id);
  }

  @Get("transaction/:id")
  @ApiOperation({ summary: "One transaction's deliveries and their events" })
  forTransaction(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<DeliveryView[]> {
    return this.deliveries.forTransaction(req.user.id, id);
  }

  @Post()
  @ApiOperation({ summary: "Start tracking a transaction by hand" })
  @ApiResponse({ status: 201, description: "The new delivery" })
  @ApiResponse({
    status: 400,
    description:
      "The transaction cannot be tracked, or the tracking number or time is invalid",
  })
  @ApiResponse({ status: 404, description: "Transaction not found" })
  @ApiResponse({
    status: 409,
    description: "The transaction already tracks that package",
  })
  start(
    @Request() req: AuthedRequest,
    @Body() dto: StartTrackingDto,
  ): Promise<DeliveryView> {
    return this.deliveries.start(req.user.id, dto);
  }

  @Post("events/:id/link")
  @HttpCode(200)
  @ApiOperation({
    summary: "Link an unmatched status to a transaction, or move a status",
  })
  @ApiResponse({ status: 200, description: "The delivery it is now on" })
  @ApiResponse({ status: 404, description: "Status or transaction not found" })
  linkEvent(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: LinkDeliveryEventDto,
  ): Promise<DeliveryView> {
    return this.deliveries.linkEvent(req.user.id, id, dto.transactionId);
  }

  @Post("events/:id/dismiss")
  @HttpCode(204)
  @ApiOperation({
    summary: "Not a delivery of mine: dismiss an unmatched status",
  })
  async dismissEvent(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.deliveries.dismissEvent(req.user.id, id);
  }

  @Delete("events/:id")
  @HttpCode(204)
  @ApiOperation({
    summary:
      "Remove one status from its delivery; a status read from an email is dismissed",
  })
  async removeEvent(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.deliveries.removeEvent(req.user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Set a delivery's tracking number or carrier" })
  @ApiResponse({ status: 404, description: "Delivery not found" })
  @ApiResponse({
    status: 409,
    description: "Another package of the transaction has that tracking number",
  })
  update(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeliveryDto,
  ): Promise<DeliveryView> {
    return this.deliveries.update(req.user.id, id, dto);
  }

  @Post(":id/events")
  @ApiOperation({ summary: "Set a delivery's status by hand" })
  @ApiResponse({ status: 201, description: "The delivery, recomputed" })
  @ApiResponse({ status: 404, description: "Delivery not found" })
  addEvent(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AddDeliveryEventDto,
  ): Promise<DeliveryView> {
    return this.deliveries.addEvent(req.user.id, id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({
    summary:
      "Stop tracking: its email statuses are dismissed, its manual ones deleted",
  })
  @ApiResponse({ status: 404, description: "Delivery not found" })
  async stop(
    @Request() req: AuthedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.deliveries.stop(req.user.id, id);
  }
}
