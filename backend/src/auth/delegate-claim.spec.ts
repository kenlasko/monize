import * as bcrypt from "bcryptjs";
import type { EntityManager } from "typeorm";
import { User } from "../users/entities/user.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { TrustedDevice } from "../users/entities/trusted-device.entity";
import { PersonalAccessToken } from "./entities/personal-access-token.entity";
import { NO_PENDING_EMAIL_CHANGE } from "./credential-revocation";
import {
  DelegateClaimWrite,
  commitDelegateClaim,
  provesDelegatePassword,
} from "./delegate-claim";

/**
 * The write half of a delegate claim decides on the row it locked, not on the
 * snapshot the claim verified against. The interleaving itself (a reset
 * committed between the check and the write) is proven against PostgreSQL in
 * `test/integration/delegate-claim-reset-race.integration.spec.ts`.
 */
describe("delegate claim", () => {
  const TEMP = "Temp-Pw-9!aB";
  let tempHash: string;
  let otherHash: string;

  beforeAll(async () => {
    tempHash = await bcrypt.hash(TEMP, 4);
    otherHash = await bcrypt.hash("Owner-Reset-7!xY", 4);
  });

  describe("provesDelegatePassword", () => {
    it("accepts the new-account password when it is the delegate password", async () => {
      await expect(
        provesDelegatePassword({ password: TEMP }, tempHash),
      ).resolves.toBe(true);
    });

    it("accepts the delegate password typed into its own prompt", async () => {
      await expect(
        provesDelegatePassword(
          { password: "Something-Else-1!", currentPassword: ` ${TEMP} ` },
          tempHash,
        ),
      ).resolves.toBe(true);
    });

    it("refuses a missing or wrong delegate password", async () => {
      await expect(
        provesDelegatePassword({ password: "Something-Else-1!" }, tempHash),
      ).resolves.toBe(false);
      await expect(
        provesDelegatePassword(
          { password: "Something-Else-1!", currentPassword: "   " },
          tempHash,
        ),
      ).resolves.toBe(false);
      await expect(
        provesDelegatePassword(
          { password: "Something-Else-1!", currentPassword: "Wrong-1!" },
          tempHash,
        ),
      ).resolves.toBe(false);
    });
  });

  describe("commitDelegateClaim", () => {
    const managerWith = (
      row: Partial<User> | null,
      preferences: Partial<UserPreference> | null = null,
    ) => {
      const users = {
        findOne: jest.fn().mockResolvedValue(row),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        save: jest.fn(),
      };
      const prefs = { findOne: jest.fn().mockResolvedValue(preferences) };
      const pats = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
      const devices = { delete: jest.fn().mockResolvedValue({ affected: 1 }) };
      const query = jest.fn().mockResolvedValue([[], 0]);
      const repositories = new Map<unknown, unknown>([
        [User, users],
        [UserPreference, prefs],
        [PersonalAccessToken, pats],
        [TrustedDevice, devices],
      ]);
      const manager = {
        getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
        query,
      } as unknown as EntityManager;
      return { manager, users, pats, devices, query };
    };

    const delegateRow = (extra: Partial<User> = {}): Partial<User> => ({
      id: "deleg-1",
      email: "shared@example.com",
      authProvider: "local",
      passwordHash: tempHash,
      lockedUntil: null,
      isDelegateOnly: true,
      mustChangePassword: true,
      emailVerified: false,
      ...extra,
    });

    const claim = (
      extra: Partial<DelegateClaimWrite> = {},
    ): DelegateClaimWrite => ({
      userId: "deleg-1",
      email: "shared@example.com",
      verifiedHash: tempHash,
      proof: { password: "Chosen-Passw0rd!", currentPassword: TEMP },
      newPasswordHash: "new-hash",
      isPureDelegate: jest.fn().mockResolvedValue(true),
      ...extra,
    });

    it("locks the login FOR NO KEY UPDATE and writes only the claim's columns", async () => {
      const { manager, users } = managerWith(delegateRow());

      const outcome = await commitDelegateClaim(
        manager,
        claim({ firstName: "Carol" }),
      );

      expect(users.findOne).toHaveBeenCalledWith({
        where: { id: "deleg-1" },
        lock: { mode: "for_no_key_update" },
      });
      expect(users.save).not.toHaveBeenCalled();
      expect(users.update).toHaveBeenCalledWith(
        { id: "deleg-1" },
        {
          passwordHash: "new-hash",
          mustChangePassword: false,
          resetToken: null,
          resetTokenExpiry: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          emailVerified: true,
          isDelegateOnly: false,
          firstName: "Carol",
        },
      );
      expect(outcome.kind).toBe("claimed");
      const user = (outcome as { user: User }).user;
      expect(user.passwordHash).toBe("new-hash");
      expect(user.isDelegateOnly).toBe(false);
      expect(user.lastName).toBeUndefined();
    });

    it("ends what was issued on the owner's password with the claim (INV-AUTH-005)", async () => {
      const { manager, users, pats, devices } = managerWith(
        delegateRow({ pendingEmail: "owner@example.com" }),
      );

      const outcome = await commitDelegateClaim(manager, claim());

      expect(pats.update).toHaveBeenCalledWith(
        { userId: "deleg-1", isRevoked: false },
        { isRevoked: true },
      );
      expect(devices.delete).toHaveBeenCalledWith({ userId: "deleg-1" });
      expect(users.update).toHaveBeenCalledWith(
        { id: "deleg-1" },
        NO_PENDING_EMAIL_CHANGE,
      );
      expect((outcome as { user: User }).user.pendingEmail).toBeNull();
    });

    it("refuses the old temporary password once a reset has rotated the hash, and counts it", async () => {
      const { manager, users, query } = managerWith(
        delegateRow({ passwordHash: otherHash }),
      );

      const outcome = await commitDelegateClaim(manager, claim());

      expect(outcome).toEqual({ kind: "wrongPassword" });
      expect(users.update).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
      expect(String(query.mock.calls[0][0])).toContain("failed_login_attempts");
      expect(query.mock.calls[0][1][0]).toBe("deleg-1");
    });

    it("claims a rotated hash the proof still opens", async () => {
      const { manager, users } = managerWith(
        delegateRow({ passwordHash: otherHash }),
      );

      const outcome = await commitDelegateClaim(
        manager,
        claim({
          proof: {
            password: "Chosen-Passw0rd!",
            currentPassword: "Owner-Reset-7!xY",
          },
        }),
      );

      expect(outcome.kind).toBe("claimed");
      expect(users.update).toHaveBeenCalledWith(
        { id: "deleg-1" },
        expect.objectContaining({ passwordHash: "new-hash" }),
      );
    });

    it.each<[string, Partial<User> | null, boolean]>([
      ["the row is gone", null, true],
      ["the row has no password", delegateRow({ passwordHash: null }), true],
      [
        "the row's email changed",
        delegateRow({ email: "else@example.com" }),
        true,
      ],
      ["the row is an SSO login", delegateRow({ authProvider: "oidc" }), true],
      ["the row is no longer a pure delegate", delegateRow(), false],
    ])(
      "refuses as not claimable when %s",
      async (_label, row, pureDelegate) => {
        const { manager, users } = managerWith(row);

        const outcome = await commitDelegateClaim(
          manager,
          claim({
            isPureDelegate: jest.fn().mockResolvedValue(pureDelegate),
          }),
        );

        expect(outcome).toEqual({ kind: "notClaimable" });
        expect(users.update).not.toHaveBeenCalled();
      },
    );

    it("refuses a login locked since the claim's first read", async () => {
      const { manager, users } = managerWith(
        delegateRow({ lockedUntil: new Date(Date.now() + 60_000) }),
      );

      const outcome = await commitDelegateClaim(manager, claim());

      expect(outcome).toEqual({ kind: "locked" });
      expect(users.update).not.toHaveBeenCalled();
    });

    it("refuses a login with an active second factor", async () => {
      const { manager, users } = managerWith(
        delegateRow({ twoFactorSecret: "encrypted-secret" }),
        { twoFactorEnabled: true },
      );

      const outcome = await commitDelegateClaim(manager, claim());

      expect(outcome).toEqual({ kind: "twoFactorActive" });
      expect(users.update).not.toHaveBeenCalled();
    });
  });
});
