import type { PatService } from "../auth/pat.service";
import type { OAuthConnectionsService } from "../oauth/oauth-connections.service";
import { McpCallerNameService } from "./mcp-caller-name.service";

describe("McpCallerNameService", () => {
  let pats: { findAllByUser: jest.Mock };
  let connections: { list: jest.Mock };
  let service: McpCallerNameService;
  const user = (credentialId?: string) => ({
    userId: "u1",
    scopes: "write",
    credentialId,
  });

  beforeEach(() => {
    pats = {
      findAllByUser: jest.fn().mockResolvedValue([
        { id: "t1", name: "Laptop" },
        { id: "t2", name: "Phone" },
      ]),
    };
    connections = {
      list: jest.fn().mockResolvedValue([{ id: "g1", clientName: "Claude" }]),
    };
    service = new McpCallerNameService(
      pats as unknown as PatService,
      connections as unknown as OAuthConnectionsService,
    );
  });

  it("names the access token the request presented, among the user's own", async () => {
    expect(await service.nameOf(user("pat:t2"))).toBe("Phone");
    expect(pats.findAllByUser).toHaveBeenCalledWith("u1");
    expect(connections.list).not.toHaveBeenCalled();
  });

  it("names the connected app behind an OAuth grant", async () => {
    expect(await service.nameOf(user("oauth:g1"))).toBe("Claude");
    expect(connections.list).toHaveBeenCalledWith("u1");
  });

  it.each(["pat:gone", "oauth:gone", "other", undefined])(
    "answers null for a credential it cannot name (%s)",
    async (credential) => {
      expect(await service.nameOf(user(credential))).toBeNull();
    },
  );

  it("answers null when the lookup fails: a label never refuses a call", async () => {
    connections.list.mockRejectedValue(new Error("down"));
    expect(await service.nameOf(user("oauth:g1"))).toBeNull();
  });
});
