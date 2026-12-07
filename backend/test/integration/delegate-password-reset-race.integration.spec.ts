import { DataSource } from "typeorm";
import * as bcrypt from "bcryptjs";
import { ForbiddenException } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { OAUTH_GRANT_REVOKER } from "@/auth/credential-revocation";
import { TransactionsModule } from "@/transactions/transactions.module";
import { DelegationService } from "@/delegation/delegation.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { withUserContext } from "@/common/db/with-context";
import { holdLock, waitForLockWaiters } from "../helpers/race";

/**
 * INV-DELEGATION-001 (A26-M05), under the unprivileged role with RLS enforced.
 *
 * An owner may reset a delegate's password only while no other owner has a
 * delegation to that login: once one does, the login also opens that other
 * owner's data. `createDelegate` locks the login while it links it; the reset
 * decided "no other owner" in one transaction and wrote the credential in a
 * later one, so a link committed in between was invisible to the decision and
 * Alice rotated a password that already opened Bob's ledger.
 *
 * The interleaving is forced with a gate: a third connection holds the
 * login's row lock, the link parks on it first and the reset second, and the
 * gate is released only once both are lock-blocked. The link therefore
 * commits first, and the reset must then see it.
 */
describe("Delegate password reset serializes with a link of the same login (integration)", () => {
  jest.setTimeout(60000);

  let harness: EnforcedIntegrationHarness;
  let owner: DataSource;
  let delegation: DelegationService;

  let aliceId: string;
  let bobId: string;
  let carolId: string;
  let carolEmail: string;
  let aliceToCarolId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([TransactionsModule]);
    owner = harness.owner;
    delegation = harness.module.get(DelegationService);
    // The OAuth provider is not in this module graph; the reset revokes its
    // grants after the commit through the module ref, so answer that lookup.
    const moduleRef = (delegation as unknown as { moduleRef: ModuleRef })
      .moduleRef;
    const realGet = moduleRef.get.bind(moduleRef);
    jest
      .spyOn(moduleRef, "get")
      .mockImplementation(((token: unknown, options?: unknown) =>
        token === OAUTH_GRANT_REVOKER
          ? { revokeAllForUser: () => Promise.resolve(0) }
          : realGet(token as never, options as never)) as never);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(owner, [
      "refresh_tokens",
      "personal_access_tokens",
      "trusted_devices",
      "account_delegate_grants",
      "account_delegates",
      "user_preferences",
      "users",
    ]);
    aliceId = (await createTestUserDirect(owner)).id;
    bobId = (await createTestUserDirect(owner)).id;
    const carol = await createTestUserDirect(owner);
    carolId = carol.id;
    carolEmail = carol.email!;
    // Carol is an owner-provisioned credential of Alice's: the one kind of
    // login whose password Alice may reset.
    await owner.query(
      `UPDATE users SET is_delegate_only = true WHERE id = $1`,
      [carolId],
    );
    const [row] = await owner.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [aliceId, carolId],
    );
    aliceToCarolId = row.id;
  });

  async function carolPasswordHash(): Promise<string> {
    const [row] = await owner.query(
      `SELECT password_hash FROM users WHERE id = $1`,
      [carolId],
    );
    return row.password_hash;
  }

  async function delegationsOfCarol(): Promise<string[]> {
    const rows: { owner_user_id: string }[] = await owner.query(
      `SELECT owner_user_id FROM account_delegates
        WHERE delegate_user_id = $1 ORDER BY owner_user_id`,
      [carolId],
    );
    return rows.map((r) => r.owner_user_id);
  }

  // Bob offers a password too: a link wrongly allowed to manage the login's
  // credentials would overwrite the hash, which the assertions would catch.
  const BOB_PASSWORD = "Bob-Chosen-Passw0rd!";
  const link = () =>
    withUserContext(bobId, () =>
      delegation.createDelegate(bobId, {
        email: carolEmail,
        password: BOB_PASSWORD,
      } as never),
    );
  const reset = () =>
    withUserContext(aliceId, () =>
      delegation.resetDelegatePassword(aliceId, aliceToCarolId),
    );

  /** Park `first`, then `second`, on the login's row lock; release; settle both. */
  async function race(
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
  ): Promise<[PromiseSettledResult<unknown>, PromiseSettledResult<unknown>]> {
    const gate = await holdLock(
      owner,
      `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
      [carolId],
    );
    let settled = 0;
    const track = (p: Promise<unknown>) => {
      const tracked = p.finally(() => {
        settled += 1;
      });
      tracked.catch(() => undefined);
      return tracked;
    };
    try {
      const a = track(first());
      await waitForLockWaiters(owner, 1, { stop: () => settled > 0 });
      const b = track(second());
      await waitForLockWaiters(owner, 2, { stop: () => settled > 0 });
      await gate.release();
      const [ra, rb] = await Promise.allSettled([a, b]);
      return [ra, rb];
    } finally {
      await gate.release();
    }
  }

  it("a link that commits first makes the reset refuse and write nothing", async () => {
    const before = await carolPasswordHash();

    const [linked, resetResult] = await race(link, reset);

    expect(linked.status).toBe("fulfilled");
    expect(resetResult.status).toBe("rejected");
    expect((resetResult as PromiseRejectedResult).reason).toBeInstanceOf(
      ForbiddenException,
    );
    expect(await carolPasswordHash()).toBe(before);
    expect(await delegationsOfCarol()).toEqual([aliceId, bobId].sort());
  });

  it("control: a reset that commits first rotates the password, then the link leaves it alone", async () => {
    const before = await carolPasswordHash();

    const [resetResult, linked] = await race(reset, link);

    expect(resetResult.status).toBe("fulfilled");
    expect(linked.status).toBe("fulfilled");
    // Bob's link saw Carol already delegated elsewhere: it may not touch the
    // credential, so the stored hash is the reset's password, not Bob's.
    const hash = await carolPasswordHash();
    expect(hash).not.toBe(before);
    const { temporaryPassword } = (
      resetResult as PromiseFulfilledResult<{ temporaryPassword: string }>
    ).value;
    expect(await bcrypt.compare(temporaryPassword, hash)).toBe(true);
    expect(await bcrypt.compare(BOB_PASSWORD, hash)).toBe(false);
    expect(
      (linked as PromiseFulfilledResult<{ temporaryPassword?: string }>).value
        .temporaryPassword,
    ).toBeUndefined();
    expect(await delegationsOfCarol()).toEqual([aliceId, bobId].sort());
  });
});
