jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

import { NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { ImportSourceAccount } from "./entities/import-source-account.entity";
import {
  ImportSourceAccountsService,
  ImportSourceRefusedException,
} from "./import-source-accounts.service";
import type { OfxStatementSource } from "./ofx-statements";

const source = (
  overrides: Partial<OfxStatementSource> = {},
): OfxStatementSource => ({
  kind: "bank",
  institution: "First Bank",
  accountNumber: "000111222",
  currencyCode: "CAD",
  identity: ["BANK", "1", "", "000111222", "CHECKING", "CAD"],
  ...overrides,
});
const account = { id: "acct-1", name: "Chequing", currencyCode: "CAD" };

describe("ImportSourceAccountsService", () => {
  let sources: Record<string, jest.Mock>;
  let accounts: Record<string, jest.Mock>;
  let scoped: ReturnType<typeof createScopedDbMocks>;
  let service: ImportSourceAccountsService;

  const build = (secret: string | undefined) =>
    new ImportSourceAccountsService(
      scoped.dataSource as never,
      { get: () => secret } as unknown as ConfigService,
    );

  beforeEach(() => {
    sources = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    accounts = { find: jest.fn().mockResolvedValue([]) };
    scoped = createScopedDbMocks([
      [ImportSourceAccount, sources],
      [Account, accounts],
    ]);
    service = build("a-test-secret-of-thirty-two-characters");
  });

  describe("sourceKey", () => {
    it("is stable per account, differs per user, and does not hold the number", () => {
      const key = service.sourceKey("user-1", source());
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(service.sourceKey("user-1", source())).toBe(key);
      expect(service.sourceKey("user-2", source())).not.toBe(key);
      expect(key).not.toContain("111222");
    });

    it("is null when the file does not identify the account, or there is no secret", () => {
      expect(
        service.sourceKey("user-1", source({ identity: null })),
      ).toBeNull();
      expect(build(undefined).sourceKey("user-1", source())).toBeNull();
    });
  });

  it("lists each remembered account with whether it can still be used", async () => {
    const row = (id: string, accountId: string) => ({
      id,
      identityHash: `hash-${id}`,
      accountMasked: "**** 1222",
      accountId,
    });
    sources.find.mockResolvedValue([
      row("s1", "open"),
      row("s2", "closed"),
      row("s3", "brokerage"),
      row("s4", "gone"),
    ]);
    accounts.find.mockResolvedValue([
      { id: "open", name: "Open", isClosed: false, accountSubType: null },
      { id: "closed", name: "Closed", isClosed: true, accountSubType: null },
      {
        id: "brokerage",
        name: "Brokerage",
        isClosed: false,
        accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      },
    ]);

    const listed = await service.list("user-1");

    expect(listed.map((s) => [s.accountName, s.status])).toEqual([
      ["Open", "ok"],
      ["Closed", "closed"],
      ["Brokerage", "unavailable"],
      [null, "unavailable"],
    ]);
    expect(listed[0].sourceKey).toBe("hash-s1");
  });

  it("reads only the rows of the current secret, so a replaced one leaves no conflict", async () => {
    const readUnder = async (secret: string) => {
      sources.find.mockClear();
      const under = build(secret);
      await under.list("user-1");
      await under.assertDestination(
        scoped.manager as never,
        "user-1",
        account,
        source(),
        {},
      );
      const keyIds = sources.find.mock.calls.map(([q]) => q.where.keyId);
      expect(keyIds).toHaveLength(2);
      expect(keyIds[0]).toMatch(/^[0-9a-f]{16}$/);
      expect(keyIds[1]).toBe(keyIds[0]);
      return keyIds[0];
    };
    const before = await readUnder("a-test-secret-of-thirty-two-characters");
    const after = await readUnder("another-secret-of-thirty-two-characters");
    expect(after).not.toBe(before);
  });

  it("remembers and lists nothing without a secret", async () => {
    await expect(build(undefined).list("user-1")).resolves.toEqual([]);
    expect(sources.find).not.toHaveBeenCalled();
  });

  it("reads no account when nothing is remembered", async () => {
    await expect(service.list("user-1")).resolves.toEqual([]);
    expect(accounts.find).not.toHaveBeenCalled();
  });

  describe("assertDestination", () => {
    const check = (
      from: OfxStatementSource,
      confirmed: Parameters<
        ImportSourceAccountsService["assertDestination"]
      >[4],
    ) =>
      service.assertDestination(
        scoped.manager as never,
        "user-1",
        account,
        from,
        confirmed,
      );

    it("refuses another currency unless it is confirmed", async () => {
      const usd = source({ currencyCode: "USD" });
      await expect(check(usd, {})).rejects.toThrow(
        ImportSourceRefusedException,
      );
      await expect(check(usd, {})).rejects.toThrow(/USD.*CAD/);
      await expect(
        check(usd, { confirmCurrencyMismatch: true }),
      ).resolves.toBeUndefined();
    });

    it("lets a statement that names no currency through", async () => {
      await expect(
        check(source({ currencyCode: null }), {}),
      ).resolves.toBeUndefined();
    });

    it("refuses an account another bank account already goes to unless it is confirmed", async () => {
      sources.find.mockResolvedValue([
        { identityHash: "another", accountMasked: "**** 9876" },
      ]);
      await expect(check(source(), {})).rejects.toThrow(/\*{4} 9876/);
      await expect(
        check(source(), { confirmSharedAccount: true }),
      ).resolves.toBeUndefined();
      // The currency confirmation does not answer this question.
      await expect(
        check(source(), { confirmCurrencyMismatch: true }),
      ).rejects.toThrow(ImportSourceRefusedException);
    });

    it("does not ask again once this bank account is remembered there too", async () => {
      sources.find.mockResolvedValue([
        { identityHash: "another", accountMasked: "**** 9876" },
        {
          identityHash: service.sourceKey("user-1", source()),
          accountMasked: "**** 1222",
        },
      ]);
      await expect(check(source(), {})).resolves.toBeUndefined();
    });

    it("cannot tell an unidentified statement from the remembered one, so does not refuse it", async () => {
      sources.find.mockResolvedValue([
        { identityHash: "another", accountMasked: "**** 9876" },
      ]);
      await expect(
        check(source({ identity: null, accountNumber: null }), {}),
      ).resolves.toBeUndefined();
    });
  });

  describe("remember", () => {
    it("stores the key and the last four characters, never the number", async () => {
      await service.remember(
        scoped.manager as never,
        "user-1",
        "acct-1",
        source(),
      );
      const [sql, params] = scoped.manager.query.mock.calls[1];
      expect(sql).toContain("ON CONFLICT (user_id, identity_hash) DO UPDATE");
      expect(params).toEqual([
        "user-1",
        expect.stringMatching(/^[0-9a-f]{16}$/),
        service.sourceKey("user-1", source()),
        "**** 1222",
        "acct-1",
      ]);
      expect(JSON.stringify(params)).not.toContain("000111222");
    });

    it("clears the user's rows of a replaced secret, which match nothing", async () => {
      await service.remember(
        scoped.manager as never,
        "user-1",
        "acct-1",
        source(),
      );
      const [[sql, [userId, keyId]], [, stored]] =
        scoped.manager.query.mock.calls;
      expect(sql).toContain("key_id <> $2");
      expect([userId, keyId]).toEqual(["user-1", stored[1]]);
    });

    it("stores nothing for an unidentified account", async () => {
      await service.remember(
        scoped.manager as never,
        "user-1",
        "acct-1",
        source({ identity: null }),
      );
      expect(scoped.manager.query).not.toHaveBeenCalled();
    });
  });

  it("forgets the user's own row, and reports one that is not there", async () => {
    await service.forget("user-1", "source-1");
    expect(sources.delete).toHaveBeenCalledWith({
      id: "source-1",
      userId: "user-1",
    });
    sources.delete.mockResolvedValue({ affected: 0 });
    await expect(service.forget("user-1", "source-1")).rejects.toThrow(
      NotFoundException,
    );
  });
});
