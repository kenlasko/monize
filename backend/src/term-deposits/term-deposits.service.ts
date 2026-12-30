import { BadRequestException, Injectable } from "@nestjs/common";
import { EntityManager, In, IsNull } from "typeorm";
import { tr } from "../i18n/translate";
import { isGicSecurityType } from "../securities/security-enums";
import { TermDeposit } from "./entities/term-deposit.entity";
import {
  SecurityTermDepositTerms,
  TermDepositInput,
  assertTermDepositTerms,
  assertTypeTakesTermDeposit,
  hasTermDepositTerms,
  mergeTermDepositTerms,
  sameTermDepositTerms,
  termDepositTermsOf,
} from "./term-deposit-rules";

/** What holds a deposit. A deposit account becomes a second kind. */
export type TermDepositSource = {
  readonly kind: "SECURITY";
  readonly securityId: string;
  /** The type the security has once the write commits. */
  readonly securityType: string | null | undefined;
};

/**
 * A term as an undo entry keeps it. `nextIds` are the terms that renew this one:
 * deleting the row makes the database clear their `previous_id`, so putting the
 * row back exactly means putting those links back too.
 */
export type TermDepositSnapshot = SecurityTermDepositTerms & {
  readonly id: string;
  readonly nextIds: readonly string[];
};

export interface TermDepositChange {
  readonly before: TermDepositSnapshot | null;
  readonly after: TermDepositSnapshot | null;
}

/** Each of a person's terms and the term it renews. */
type Chain = ReadonlyMap<string, string | null>;

/**
 * Whether `from`, or a term it renews at any distance, is `target`. `seen`
 * ends the walk should the stored links already loop.
 */
function leadsTo(chain: Chain, from: string | null, target: string): boolean {
  const seen = new Set<string>();
  let at = from;
  while (at !== null && !seen.has(at)) {
    if (at === target) return true;
    seen.add(at);
    at = chain.get(at) ?? null;
  }
  return false;
}

/**
 * The only writer of `term_deposits` (`docs/specs/term-deposits.md`
 * section 4.1). Every method runs in the caller's transaction, under the row
 * lock the caller holds on the security, so a security and its terms are
 * written together or not at all.
 */
@Injectable()
export class TermDepositsService {
  /** The term of a security, or null when it has none. */
  async find(
    m: EntityManager,
    userId: string,
    securityId: string,
  ): Promise<TermDepositSnapshot | null> {
    const row = await m
      .getRepository(TermDeposit)
      .findOne({ where: { userId, securityId } });
    if (!row) return null;
    const next = await m.getRepository(TermDeposit).find({
      select: { id: true },
      where: { userId, previousId: row.id },
      order: { id: "ASC" },
    });
    return {
      id: row.id,
      ...termDepositTermsOf(row),
      nextIds: next.map(({ id }) => id),
    };
  }

  /**
   * Write what a request states: undefined leaves the terms as they are, null
   * removes them, and an object writes the terms it names over the stored ones.
   * A source that is not (or no longer) a GIC keeps no terms. Everything that
   * can refuse the request does so before the first write here.
   */
  async apply(
    m: EntityManager,
    userId: string,
    source: TermDepositSource,
    input: TermDepositInput | null | undefined,
  ): Promise<TermDepositChange> {
    const { securityId, securityType } = source;
    const repo = m.getRepository(TermDeposit);
    const before = await this.find(m, userId, securityId);
    const stored = before ? termDepositTermsOf(before) : undefined;
    assertTypeTakesTermDeposit(securityType, input, stored);

    if (input === null || !isGicSecurityType(securityType)) {
      if (!before) return { before, after: null };
      await this.lockTerms(m, userId);
      // Read again under the locks: a term linked to this one since is part of
      // what the undo puts back.
      const removed = await this.find(m, userId, securityId);
      await repo.delete({ id: before.id, userId });
      return { before: removed, after: null };
    }
    if (input === undefined) return { before, after: before };

    const terms = mergeTermDepositTerms(input, stored);
    assertTermDepositTerms(terms);
    if (terms.previousId && terms.previousId !== stored?.previousId) {
      await this.assertPredecessor(
        m,
        userId,
        before?.id ?? null,
        terms.previousId,
      );
    }
    if (before) {
      if (stored && sameTermDepositTerms(terms, stored)) {
        return { before, after: before };
      }
      // The link is the one column another security's write can move meanwhile:
      // deleting the term this one renews clears it. Write it only to change it
      // (CONC-008).
      const { previousId, ...own } = terms;
      await repo.update(
        { id: before.id, userId },
        previousId === stored?.previousId ? own : terms,
      );
      return { before, after: { ...before, ...terms } };
    }
    // A form left blank states nothing: no row, rather than an empty one.
    if (!hasTermDepositTerms(terms)) return { before, after: null };
    await repo.insert({ userId, securityId, ...terms });
    return { before, after: await this.find(m, userId, securityId) };
  }

  /**
   * Put a security's terms back as an undo or redo entry recorded them, once the
   * security itself is written back. The row returns under its own id. A link
   * is written only to a term that still exists and only where it closes no
   * loop; a term that found another predecessor since keeps it.
   *
   * `target` is undefined for an entry that says nothing of terms (recorded
   * before they existed): they stay, unless the type written back takes none.
   */
  async restore(
    m: EntityManager,
    userId: string,
    securityId: string,
    target: TermDepositSnapshot | null | undefined,
  ): Promise<void> {
    const rows: Array<{ security_type: string | null }> = await m.query(
      `SELECT security_type FROM securities
        WHERE id = $1 AND user_id = $2
        FOR UPDATE`,
      [securityId, userId],
    );
    if (rows.length === 0) return;
    const isGic = isGicSecurityType(rows[0].security_type);
    if (target === undefined && isGic) return;

    const repo = m.getRepository(TermDeposit);
    const wanted = isGic ? target : null;
    // Before the delete, so every writer takes these locks in one order.
    await this.lockTerms(m, userId);
    const current = await repo.findOne({ where: { userId, securityId } });
    if (current && current.id !== wanted?.id) {
      await repo.delete({ id: current.id, userId });
    }
    if (!wanted) return;

    const chain = await this.readChain(m, userId);
    const recorded = termDepositTermsOf(wanted);
    const previousId =
      recorded.previousId &&
      chain.has(recorded.previousId) &&
      !leadsTo(chain, recorded.previousId, wanted.id)
        ? recorded.previousId
        : null;
    const terms = { ...recorded, previousId };
    if (current?.id === wanted.id) {
      await repo.update({ id: wanted.id, userId }, terms);
    } else {
      await repo.insert({ id: wanted.id, userId, securityId, ...terms });
    }

    const nextIds = (wanted.nextIds ?? []).filter(
      (id) => chain.get(id) === null && !leadsTo(chain, previousId, id),
    );
    if (nextIds.length > 0) {
      await repo.update(
        { id: In(nextIds), userId, previousId: IsNull() },
        { previousId: wanted.id },
      );
    }
  }

  /**
   * Refuse a predecessor that is not one of the person's own terms, or that
   * would close a loop (INV-GIC-007). A new term has nothing after it, so only
   * the first can happen to it; its insert's foreign key then holds the
   * predecessor in place.
   */
  private async assertPredecessor(
    m: EntityManager,
    userId: string,
    termId: string | null,
    previousId: string,
  ): Promise<void> {
    const chain = await this.lockChain(m, userId);
    if (!chain.has(previousId)) {
      throw new BadRequestException(
        tr(
          "errors.termDeposits.previousNotFound",
          "The term this GIC renews was not found.",
        ),
      );
    }
    if (termId !== null && leadsTo(chain, previousId, termId)) {
      throw new BadRequestException(
        tr(
          "errors.termDeposits.previousLoops",
          "A GIC cannot renew itself, or a term that came after it.",
        ),
      );
    }
  }

  /**
   * Lock every term of the person, in id order. Taken before a write that sets a
   * link and before one that deletes a term, whose foreign key clears the link of
   * the term after it: in any other order the two could deadlock. The caller
   * already holds the security's row lock.
   */
  async lockTerms(m: EntityManager, userId: string): Promise<void> {
    await m.query(
      `SELECT id FROM term_deposits WHERE user_id = $1 ORDER BY id FOR UPDATE`,
      [userId],
    );
  }

  /**
   * Every link of the person, read in a second statement after the locks: two
   * writes linking two terms to each other run one after the other, and the
   * second sees the first one's link (CONC-011).
   */
  private async lockChain(m: EntityManager, userId: string): Promise<Chain> {
    await this.lockTerms(m, userId);
    return this.readChain(m, userId);
  }

  private async readChain(m: EntityManager, userId: string): Promise<Chain> {
    const rows = await m.getRepository(TermDeposit).find({
      select: { id: true, previousId: true },
      where: { userId },
    });
    return new Map(rows.map(({ id, previousId }) => [id, previousId]));
  }
}
