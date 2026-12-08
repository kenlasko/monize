import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";

import { Roles } from "../auth/decorators/roles.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { DemoRestricted } from "../common/decorators/demo-restricted.decorator";
import {
  DesktopNotificationConfigService,
  WindowsNotificationChannel,
} from "./desktop-notification-config.service";
import { UpdateWindowsNotificationChannelDto } from "./dto/update-windows-notification-channel.dto";

/**
 * The Windows notifications channel on the admin Notifications page: whether
 * the desktop app may raise Windows notifications for anyone on this
 * deployment. Nothing per user; each account keeps its own per-category
 * Windows column in its own settings.
 */
@ApiTags("Admin")
@Controller("admin/notifications/windows")
@UseGuards(AuthGuard("jwt"), RolesGuard)
@Roles("admin")
@ApiBearerAuth()
export class AdminWindowsNotificationsController {
  constructor(private readonly config: DesktopNotificationConfigService) {}

  @Get()
  @ApiOperation({
    summary: "Whether Windows notifications are on instance-wide",
  })
  get(): Promise<WindowsNotificationChannel> {
    return this.config.getWindowsChannel();
  }

  @DemoRestricted()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Patch()
  @ApiOperation({
    summary: "Turn Windows notifications on or off instance-wide",
  })
  update(
    @Body() dto: UpdateWindowsNotificationChannelDto,
  ): Promise<WindowsNotificationChannel> {
    return this.config.setWindowsEnabled(dto.enabled);
  }
}
