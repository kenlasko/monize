import { OwnerOnly } from "../delegation/decorators/delegate-access.decorator";
import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  Request,
  UseGuards,
  BadRequestException,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

import { tr } from "../i18n/translate";
import { NotificationCategory } from "./entities/notification.entity";
import {
  configurableCategoriesFor,
  NotificationPreferenceService,
} from "./notification-preference.service";
import { UpdateNotificationPreferenceDto } from "./dto/update-notification-preference.dto";
import { UpdatePortfolioAlertDto } from "./dto/update-portfolio-alert.dto";
import { AllowPat, NoPat } from "../auth/pat-access/pat-access.decorator";
import { DesktopNotificationConfigService } from "./desktop-notification-config.service";

/**
 * The per-category channel matrix, from the account's own side. Personal
 * settings only: the `userId` comes from the JWT, never a param, and a category
 * outside the exposed matrix is refused rather than silently stored.
 */
interface AuthenticatedRequest {
  user: { id: string; role?: string };
}

/** The role is the JWT's (`req.user.role`), never a request field. */
function categoriesFor(req: AuthenticatedRequest) {
  return configurableCategoriesFor(req.user.role === "admin");
}

@AllowPat()
@Controller("notifications/preferences")
@UseGuards(AuthGuard("jwt"))
@OwnerOnly()
export class NotificationPreferenceController {
  constructor(
    private readonly preferences: NotificationPreferenceService,
    private readonly desktopConfig: DesktopNotificationConfigService,
  ) {}

  @Get()
  list(@Request() req: AuthenticatedRequest) {
    return this.preferences.list(req.user.id, categoriesFor(req));
  }

  /**
   * Whether an administrator left Windows notifications on for this
   * deployment. Read by the desktop app's bridge and by the matrix, which
   * disables its Windows column while it is off. Declared before the
   * `:category` routes so the static path is matched first.
   */
  @Get("windows")
  getWindowsChannel() {
    return this.desktopConfig.getWindowsChannel();
  }

  /** The daily portfolio-movement threshold (INVESTMENTS). Declared before the
   * `:category` routes so the static path is matched first. */
  @Get("portfolio-alert")
  async getPortfolioAlert(@Request() req: AuthenticatedRequest) {
    return {
      movePercent: await this.preferences.getPortfolioMovePercent(req.user.id),
    };
  }

  @Put("portfolio-alert")
  @NoPat()
  setPortfolioAlert(
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpdatePortfolioAlertDto,
  ) {
    return this.preferences.setPortfolioMovePercent(
      req.user.id,
      dto.movePercent,
    );
  }

  @Put(":category")
  @NoPat()
  update(
    @Request() req: AuthenticatedRequest,
    @Param("category", new ParseEnumPipe(NotificationCategory))
    category: NotificationCategory,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    if (!categoriesFor(req).includes(category)) {
      // Either a real NotificationCategory the matrix does not expose (a future
      // enum member not yet wired into the matrix) or SYSTEM for a non-admin,
      // whose alerts are never raised: storing it would be a preference nothing
      // reads, and a cell the caller's own matrix does not show.
      throw new BadRequestException(
        tr(
          "errors.notifications.categoryNotConfigurable",
          `Category ${category} is not configurable here`,
          { category },
        ),
      );
    }
    // Every field is optional so channels move independently, but an empty body
    // is a request that asks for nothing -- reject it rather than write a
    // default-valued row for a category the user never configured.
    if (
      dto.email === undefined &&
      dto.emailNotification === undefined &&
      dto.push === undefined &&
      dto.unifiedpush === undefined &&
      dto.desktop === undefined &&
      dto.throttleMinutes === undefined
    ) {
      throw new BadRequestException(
        tr(
          "errors.notifications.emptyPreferenceUpdate",
          "At least one preference field is required",
        ),
      );
    }
    return this.preferences.updatePreference(req.user.id, category, {
      email: dto.email,
      emailNotification: dto.emailNotification,
      push: dto.push,
      unifiedpush: dto.unifiedpush,
      desktop: dto.desktop,
      throttleMinutes: dto.throttleMinutes,
    });
  }
}
