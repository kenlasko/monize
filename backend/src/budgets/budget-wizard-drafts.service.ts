import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager, IsNull } from "typeorm";
import { isUniqueViolationOf } from "../categories/category-classification";
import { withScopedDb } from "../common/db/scoped-db";
import {
  closeBudgetWizardDraft,
  draftChangedElsewhere,
  draftExists,
  draftGone,
  lockBudgetWizardDraft,
} from "./budget-wizard-draft.util";
import { SaveBudgetWizardDraftDto } from "./dto/save-budget-wizard-draft.dto";
import {
  BUDGET_WIZARD_DRAFT_PRIMARY_KEY,
  BUDGET_WIZARD_DRAFT_USER_CONSTRAINT,
  BudgetWizardDraft,
} from "./entities/budget-wizard-draft.entity";

export type BudgetWizardDraftView = Pick<
  BudgetWizardDraft,
  "id" | "sessionId" | "revision" | "formatVersion" | "payload" | "updatedAt"
>;

/** What a save answers: the client already has the payload it sent. */
export type SavedBudgetWizardDraft = Pick<
  BudgetWizardDraft,
  "id" | "revision" | "updatedAt"
>;

/**
 * The one unfinished Create Budget wizard a person has
 * (docs/specs/budget-wizard-draft.md). Creating the budget closes it
 * (`consumeBudgetWizardDraft`), in the budget's own transaction.
 */
@Injectable()
export class BudgetWizardDraftsService {
  constructor(private readonly dataSource: DataSource) {}

  async find(userId: string): Promise<BudgetWizardDraftView | null> {
    const row = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetWizardDraft).findOne({
        where: { userId, closedAt: IsNull() },
      }),
    );
    if (!row) return null;
    const { id, sessionId, revision, formatVersion, payload, updatedAt } = row;
    return { id, sessionId, revision, formatVersion, payload, updatedAt };
  }

  /**
   * Stores the wizard's state, refusing to overwrite another wizard's work.
   *
   * A save follows the stored row when it was built on it (`baseRevision`), or
   * when the same open wizard wrote it: that is how a save whose answer was
   * lost is followed by the next one. Its revision must still be the higher, so
   * a delayed request never replaces a later one. The stored save sent again is
   * answered as it was the first time, and writes nothing.
   */
  async save(
    userId: string,
    id: string,
    dto: SaveBudgetWizardDraftDto,
  ): Promise<SavedBudgetWizardDraft> {
    // The constraints decide, not a read before the write: two first saves at
    // once both find no draft. The second attempt sees the row that won, which
    // is this draft's own when an earlier save was still on its way.
    try {
      return await this.trySave(userId, id, dto);
    } catch (error) {
      if (!isDraftTaken(error)) throw error;
    }
    try {
      return await this.trySave(userId, id, dto);
    } catch (error) {
      throw isDraftTaken(error) ? draftExists() : error;
    }
  }

  private trySave(
    userId: string,
    id: string,
    dto: SaveBudgetWizardDraftDto,
  ): Promise<SavedBudgetWizardDraft> {
    const { sessionId, baseRevision, revision, formatVersion, payload } = dto;
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(BudgetWizardDraft);
      const row = await lockBudgetWizardDraft(m, userId);
      const stored = row?.id === id ? row : null;
      // Closed: it was used or discarded, however late this save arrives.
      if (stored ? stored.closedAt : baseRevision > 0) throw draftGone();
      if (row && !stored) {
        if (!row.closedAt) throw draftExists();
        // The place of the draft before this one, which is over.
        await repo.delete({ id: row.id, userId });
      }
      // The save that is stored, sent again by a browser or a proxy whose
      // connection dropped: a client never gives two contents one revision.
      if (stored?.sessionId === sessionId && stored.revision === revision) {
        return { id, revision, updatedAt: stored.updatedAt };
      }
      if (
        stored &&
        (revision <= stored.revision ||
          (stored.sessionId !== sessionId && stored.revision !== baseRevision))
      ) {
        throw draftChangedElsewhere();
      }
      const fields = { sessionId, revision, formatVersion, payload };
      const saved = stored
        ? await repo.save(repo.create({ ...stored, ...fields }))
        : await insertDraft(m, { id, userId, ...fields, closedAt: null });
      return {
        id: saved.id,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
      };
    });
  }

  /**
   * Discards the draft at the revision the person was shown: what another
   * device has added since is refused, not thrown away unseen. A draft that is
   * already gone is what was asked for.
   */
  async remove(userId: string, id: string, revision: number): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      const row = await lockBudgetWizardDraft(m, userId);
      if (row?.id !== id || row.closedAt) return;
      if (row.revision !== revision) throw draftChangedElsewhere();
      await closeBudgetWizardDraft(m, userId, id);
    });
  }
}

/**
 * An INSERT and never an upsert: the id is the client's, so `save` would turn
 * one that already names a row into an UPDATE of it.
 */
async function insertDraft(
  m: EntityManager,
  row: Omit<BudgetWizardDraft, "createdAt" | "updatedAt" | "user">,
): Promise<BudgetWizardDraft> {
  const repo = m.getRepository(BudgetWizardDraft);
  // `insert` writes the columns the database filled in back onto the entity.
  const draft = repo.create(row);
  await repo.insert(draft as Parameters<typeof repo.insert>[0]);
  return draft;
}

const isDraftTaken = (error: unknown): boolean =>
  isUniqueViolationOf(error, BUDGET_WIZARD_DRAFT_USER_CONSTRAINT) ||
  isUniqueViolationOf(error, BUDGET_WIZARD_DRAFT_PRIMARY_KEY);
