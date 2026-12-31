import { Controller, Get, Request, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AllowDelegate,
  DelegateRequiresSection,
} from "../delegation/decorators/delegate-access.decorator";
import { delegateReadableAccountScope } from "../delegation/delegate-account-scope.util";
import { DelegationService } from "../delegation/delegation.service";
import { TermDepositRegisterService } from "./term-deposit-register.service";

@ApiTags("Term deposits")
@ApiBearerAuth()
@UseGuards(AuthGuard("jwt"))
@Controller("term-deposits")
export class TermDepositRegisterController {
  constructor(
    private readonly register: TermDepositRegisterService,
    private readonly delegation: DelegationService,
  ) {}

  @Get()
  @AllowDelegate()
  @DelegateRequiresSection("investments")
  @ApiOperation({ summary: "Get the term deposit register" })
  async list(
    @Request()
    req: {
      user: { id: string; isActing?: boolean; delegationId?: string | null };
    },
  ) {
    return this.register.list(
      req.user.id,
      await delegateReadableAccountScope(req, this.delegation),
    );
  }
}
