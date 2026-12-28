import { Module } from "@nestjs/common";

import { BackupModule } from "../backup/backup.module";
import { DesktopShellService } from "./desktop-shell.service";

/** The desktop application's private channel to this server; see the service. */
@Module({
  imports: [BackupModule],
  providers: [DesktopShellService],
})
export class DesktopShellModule {}
