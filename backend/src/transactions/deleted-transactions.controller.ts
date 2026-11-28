import { Controller, Get, Query, Request, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthGuard } from "@nestjs/passport";
import { OwnerOnly } from "../delegation/decorators/delegate-access.decorator";
import { DeletedTransactionsQueryDto } from "./dto/deleted-transactions-query.dto";
import { DeletedTransactionsService } from "./deleted-transactions.service";

/**
 * The deleted-transactions audit list (issue #777, level 1): read-only, the
 * signed-in owner's own records. `@OwnerOnly()` makes `AccountDelegateGuard`
 * refuse an acting delegate with 403, and with no `@AllowPat()` a personal
 * access token is refused too. `userId` is the JWT's, never a request value.
 *
 * A separate controller under `transactions/deleted`, registered before
 * `TransactionsController` so its literal segment is never read as `:id`.
 */
@ApiTags("Transactions")
@Controller("transactions/deleted")
@UseGuards(AuthGuard("jwt"))
@ApiBearerAuth()
export class DeletedTransactionsController {
  constructor(private readonly deleted: DeletedTransactionsService) {}

  @Get()
  @OwnerOnly()
  @ApiOperation({
    summary: "List the transactions the user deleted, newest first",
  })
  @ApiResponse({ status: 200, description: "Deleted transactions" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  list(@Request() req, @Query() query: DeletedTransactionsQueryDto) {
    return this.deleted.list(req.user.id, query);
  }
}
