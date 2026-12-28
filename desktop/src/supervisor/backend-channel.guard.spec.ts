import { readFileSync } from "fs";
import { join } from "path";

import { BACKUP_FREQUENCIES } from "../backup/backup-service";
import { BACKUP_WRITTEN_EVENT, SHELL_COMMANDS } from "./backend-channel";

/**
 * The shell and the backend are two packages that share no code, so the names
 * they agree on are compared here, against the backend's own source.
 */
const backend = (file: string): string =>
  readFileSync(join(__dirname, "../../../backend/src", file), "utf8");

function listIn(source: string, name: string): readonly string[] {
  const body = new RegExp(`${name} = \\[([^\\]]*)\\]`).exec(source)?.[1];
  if (body === undefined) throw new Error(`no ${name} in the backend`);
  return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** The field names of an exported interface, nested ones included. */
function fieldsOf(source: string, name: string): readonly string[] {
  const body = new RegExp(`interface ${name}[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(
    source,
  )?.[1];
  if (body === undefined) throw new Error(`no interface ${name}`);
  return [...body.matchAll(/readonly (\w+):/g)].map((match) => match[1]).sort();
}

describe("the shell's channel to the backend", () => {
  const messages = backend("desktop-shell/shell-messages.ts");
  const service = backend("desktop-shell/desktop-shell.service.ts");
  const shell = readFileSync(
    join(__dirname, "../backup/backup-service.ts"),
    "utf8",
  );

  it("uses the backend's command and event names", () => {
    expect(SHELL_COMMANDS).toEqual(listIn(messages, "SHELL_COMMANDS"));
    expect(messages).toContain(
      `BACKUP_WRITTEN_EVENT = "${BACKUP_WRITTEN_EVENT}"`,
    );
  });

  it("offers the backend's own backup frequencies", () => {
    expect([...BACKUP_FREQUENCIES].sort()).toEqual(
      [
        ...listIn(
          backend("backup/dto/update-auto-backup-settings.dto.ts"),
          "AUTO_BACKUP_FREQUENCIES",
        ),
      ].sort(),
    );
  });

  it("reads the fields the backend answers with", () => {
    const schedule = fieldsOf(shell, "BackupSchedule");
    expect(
      [...schedule, ...fieldsOf(shell, "ServerBackupStatus")].sort(),
    ).toEqual(fieldsOf(service, "ShellBackupStatus"));
    expect(fieldsOf(shell, "BackupRunResult")).toEqual(
      fieldsOf(service, "ShellBackupResult"),
    );
  });

  it("is attached by the backend only when it was started with a channel", () => {
    expect(backend("main.ts")).toContain(
      "app.get(DesktopShellService).attach(process)",
    );
  });
});
