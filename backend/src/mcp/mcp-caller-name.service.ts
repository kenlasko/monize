import { Injectable, Logger } from "@nestjs/common";
import { PatService } from "../auth/pat.service";
import { OAuthConnectionsService } from "../oauth/oauth-connections.service";
import type { McpUserContext } from "./mcp-context";

const PAT_PREFIX = "pat:";
const OAUTH_PREFIX = "oauth:";

/**
 * What the user calls the connection a request came through: the name of their
 * access token, or of the connected app (Settings > Security). A label for a
 * person to read, never an identity: an app registers its own name, and nothing
 * is authorized by it.
 */
@Injectable()
export class McpCallerNameService {
  private readonly logger = new Logger(McpCallerNameService.name);

  constructor(
    private readonly pats: PatService,
    private readonly connections: OAuthConnectionsService,
  ) {}

  /**
   * Null when it cannot be told: a missing label never refuses the call. A caller
   * that stores it also stores that it was an MCP connection, so that no name is
   * not read as the assistant inside Monize.
   */
  async nameOf(user: McpUserContext): Promise<string | null> {
    const credential = user.credentialId ?? "";
    try {
      if (credential.startsWith(PAT_PREFIX)) {
        const id = credential.slice(PAT_PREFIX.length);
        const tokens = await this.pats.findAllByUser(user.userId);
        return tokens.find((token) => token.id === id)?.name ?? null;
      }
      if (credential.startsWith(OAUTH_PREFIX)) {
        const id = credential.slice(OAUTH_PREFIX.length);
        const apps = await this.connections.list(user.userId);
        return apps.find((app) => app.id === id)?.clientName ?? null;
      }
    } catch (error) {
      this.logger.warn(
        `Could not read the name of an MCP connection: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
    return null;
  }
}
