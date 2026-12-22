import { ForbiddenException } from "@nestjs/common";
import type { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { requestContextStorage } from "../common/request-context";
import {
  readEntryCandidates,
  readTransactionCandidates,
} from "./shared-link-candidates";
import { SharedTransactionLinksController } from "./shared-transaction-links.controller";
import { SharedTransactionLinksService } from "./shared-transaction-links.service";
import * as links from "./shared-transaction-links";

jest.mock("../common/db/scoped-db", () => ({ withScopedDb: jest.fn() }));
jest.mock("./shared-link-candidates");
jest.mock("./shared-transaction-links");

const USER = "11111111-1111-4111-8111-111111111111";
const m = {} as EntityManager;
const request = { user: { id: USER } };
const pair = { groupId: "group", entryId: "entry" };

describe("Shared transaction link routes", () => {
  const controller = new SharedTransactionLinksController(
    new SharedTransactionLinksService({} as DataSource),
  );
  const routes: Record<string, () => Promise<unknown>> = {
    link: () =>
      controller.link(request, "group", "entry", { transactionId: "row" }),
    unlink: () => controller.unlink(request, "link"),
    entryLinks: () => controller.entryLinks(request, "group", "entry"),
    transactionLink: () => controller.transactionLink(request, "row"),
    transactionCandidates: () =>
      controller.transactionCandidates(request, "group", "entry", {
        search: "taxi",
      }),
    entryCandidates: () =>
      controller.entryCandidates(request, "row", { offset: 50 }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(withScopedDb)
      .mockImplementation((_dataSource, run) => run(m) as never);
  });

  it.each(Object.keys(routes))(
    "%s refuses somebody acting for the owner before opening a transaction",
    async (name) => {
      await requestContextStorage.run(
        { userId: USER, realUserId: "delegate" },
        () => expect(routes[name]()).rejects.toBeInstanceOf(ForbiddenException),
      );
      expect(withScopedDb).not.toHaveBeenCalled();
    },
  );

  it("carries the authenticated user into every rule", async () => {
    jest.mocked(links.requireLinkEntry).mockResolvedValue({
      ownAmount: "-5.0000",
      currencyCode: "USD",
    } as never);
    jest.mocked(links.readEntryLinks).mockResolvedValue([]);
    jest.mocked(links.readTransactionLink).mockResolvedValue(null);
    await routes.link();
    expect(links.linkSharedTransaction).toHaveBeenCalledWith(
      m,
      USER,
      pair,
      "row",
    );
    expect(await routes.unlink()).toEqual({ id: "link" });
    expect(links.unlinkSharedTransaction).toHaveBeenCalledWith(m, USER, "link");
    expect(await routes.entryLinks()).toEqual({
      ownAmount: "-5.0000",
      currencyCode: "USD",
      items: [],
    });
    expect(links.requireLinkEntry).toHaveBeenCalledWith(
      m,
      USER,
      "group",
      "entry",
    );
    expect(await routes.transactionLink()).toEqual({ link: null });
    expect(links.requireLinkTransaction).toHaveBeenCalledWith(m, USER, "row");
    await routes.transactionCandidates();
    expect(readTransactionCandidates).toHaveBeenCalledWith(m, USER, pair, {
      search: "taxi",
    });
    await routes.entryCandidates();
    expect(readEntryCandidates).toHaveBeenCalledWith(m, USER, "row", {
      offset: 50,
    });
  });
});
