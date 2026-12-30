import { NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ModuleRef } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import type { Response } from "express";
import { DataSource } from "typeorm";

import { AuthService } from "@/auth/auth.service";
import { hashToken } from "@/auth/crypto.util";
import { PasswordBreachService } from "@/auth/password-breach.service";
import { TokenService } from "@/auth/token.service";
import { EncryptionService } from "@/common/encryption/encryption.service";
import { EmergencyAccessClaimController } from "@/emergency-access/emergency-access-claim.controller";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";
import { raceTwo } from "../helpers/race";

/**
 * INV-CLAIM-001 on two real connections: a claim link is consumed by one
 * conditional `UPDATE`, so of two `complete` calls holding the same link exactly
 * one replaces the owner's password and the other is refused before it writes
 * any credential. It proves the consume is one conditional statement, not which
 * of its predicates refuses the loser: the winner also clears the hash the
 * loser's `WHERE` matches on.
 *
 * Both calls pass the cheap `findValidContact` pre-check and the bcrypt hash,
 * then park on the contact row lock the gate holds; the loser's `UPDATE`
 * re-evaluates the predicate after the winner commits and gets no row.
 */
describe("emergency access claim race (integration, INV-CLAIM-001)", () => {
  jest.setTimeout(60000);

  const PASSWORD_A = "Winner-or-loser-A-1!aA";
  const PASSWORD_B = "Winner-or-loser-B-2!bB";

  let db: DataSource;
  let controller: EmergencyAccessClaimController;
  let ownerId: string;
  let contactId: string;
  let token: string;
  let originalHash: string;

  const configDouble = {
    get: (key: string, fallback?: string) => fallback ?? "",
  } as unknown as ConfigService;

  const fakeResponse = (): Response =>
    ({ cookie: jest.fn(), json: jest.fn() }) as unknown as Response;

  beforeAll(async () => {
    db = new DataSource(INTEGRATION_TYPEORM_OPTIONS as never);
    await db.initialize();
    await applyRlsPolicies(db);
    // Real token service and database; stubbed only what reaches outside them:
    // the breach lookup (a network call), the OAuth revoker (resolved through
    // the module ref) and the CSRF key.
    const auth: Partial<jest.Mocked<AuthService>> = {
      getCsrfKey: jest.fn().mockReturnValue("claim-race-csrf-key"),
    };
    const breach: Partial<jest.Mocked<PasswordBreachService>> = {
      isBreached: jest.fn().mockResolvedValue(false),
    };
    controller = new EmergencyAccessClaimController(
      db,
      new TokenService(
        new JwtService({ secret: "claim-race-test-secret-of-32-chars-x" }),
        db,
        configDouble,
      ),
      auth as unknown as AuthService,
      breach as unknown as PasswordBreachService,
      new EncryptionService({
        get: (key: string, fallback?: string) =>
          key === "ENCRYPTION_KEY"
            ? "integration-test-key-of-at-least-32-chars"
            : fallback,
      } as unknown as ConfigService),
      configDouble,
      {
        get: () => ({ revokeAllForUser: async () => undefined }),
      } as unknown as ModuleRef,
    );
  });

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "emergency_access_contacts",
      "emergency_access_settings",
      "users",
    ]);
    const owner = await createTestUserDirect(db);
    ownerId = owner.id;
    originalHash = owner.passwordHash as string;
    token = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    // A granted contact with a live link; no settings row, so the owner has
    // not "returned" (the predicate the claim also enforces).
    [{ id: contactId }] = await db.query(
      `INSERT INTO emergency_access_contacts
         (owner_user_id, first_name, email, claim_token_hash, claim_token_expires_at)
       VALUES ($1, 'Carol', 'carol@example.com', $2, CURRENT_TIMESTAMP + interval '1 day')
       RETURNING id`,
      [ownerId, hashToken(token)],
    );
  });

  it("lets exactly one of two concurrent completes replace the password, and only with the winner's", async () => {
    const outcome = await raceTwo(
      db,
      () =>
        controller.complete({ token, newPassword: PASSWORD_A }, fakeResponse()),
      () =>
        controller.complete({ token, newPassword: PASSWORD_B }, fakeResponse()),
      {
        gate: {
          sql: "SELECT 1 FROM emergency_access_contacts WHERE id = $1 FOR UPDATE",
          params: [contactId],
          parked: 2,
        },
      },
    );

    expect(outcome.fulfilled).toBe(1);
    expect(outcome.reasons).toHaveLength(1);
    expect(outcome.reasons[0]).toBeInstanceOf(NotFoundException);

    const winner = outcome.a.status === "fulfilled" ? PASSWORD_A : PASSWORD_B;
    const loser = winner === PASSWORD_A ? PASSWORD_B : PASSWORD_A;
    const [{ password_hash: stored }]: { password_hash: string }[] =
      await db.query(`SELECT password_hash FROM users WHERE id = $1`, [
        ownerId,
      ]);
    expect(stored).not.toBe(originalHash);
    expect(await bcrypt.compare(winner, stored)).toBe(true);
    expect(await bcrypt.compare(loser, stored)).toBe(false);

    const [contact]: { claim_token_used_at: Date | null }[] = await db.query(
      `SELECT claim_token_used_at FROM emergency_access_contacts WHERE id = $1`,
      [contactId],
    );
    expect(contact.claim_token_used_at).not.toBeNull();
  });

  it("ends the previous holder's single sign-on with the claim (INV-AUTH-005)", async () => {
    await db.query(
      `UPDATE users SET auth_provider = 'oidc', oidc_subject = 'old-holder',
              pending_oidc_subject = 'another-login', oidc_link_pending = true,
              oidc_link_token = 'link-hash',
              oidc_link_expires_at = CURRENT_TIMESTAMP + interval '1 hour'
        WHERE id = $1`,
      [ownerId],
    );

    await controller.complete(
      { token, newPassword: PASSWORD_A },
      fakeResponse(),
    );

    const rows: Record<string, unknown>[] = await db.query(
      `SELECT auth_provider, oidc_subject, pending_oidc_subject,
              oidc_link_pending, oidc_link_token, oidc_link_expires_at
         FROM users WHERE id = $1`,
      [ownerId],
    );
    expect(rows).toEqual([
      {
        auth_provider: "local",
        oidc_subject: null,
        pending_oidc_subject: null,
        oidc_link_pending: false,
        oidc_link_token: null,
        oidc_link_expires_at: null,
      },
    ]);
  });
});
