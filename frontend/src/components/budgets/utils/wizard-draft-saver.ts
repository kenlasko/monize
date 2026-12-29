import {
  asBudgetDraftRefusal,
  budgetDraftApi,
  type BudgetDraftRef,
  type BudgetDraftRefusal,
  type SavedBudgetDraft,
} from '@/lib/budget-wizard-draft';
import type { ReloadReadiness } from '@/lib/before-reload';
import { newClientId } from '@/lib/client-id';
import { getErrorCode } from '@/lib/errors';
import { WIZARD_DRAFT_FORMAT_VERSION, type WizardDraftPayload } from './wizard-draft-format';

/** How long a change waits for the next one. The server takes 100 saves a minute. */
export const DRAFT_SAVE_DELAY_MS = 1_000;
export const DRAFT_RETRY_DELAY_MS = 10_000;

export interface DraftStatus {
  /** `unsavable`: the server will never take this content, so it is not sent again. */
  phase: 'idle' | 'saving' | 'saved' | 'failed' | 'unsavable' | 'refused';
  /** The instant of the last save the server confirmed. */
  savedAt: string | null;
  refusal: BudgetDraftRefusal | null;
  /** There is something a person could come back to: stored, or about to be. */
  hasWork: boolean;
}

/** The server judged the content itself: the same content gets the same answer. */
const REJECTED_CONTENT = new Set([400, 413, 422]);
const isRejectedContent = (error: unknown): boolean =>
  REJECTED_CONTENT.has((error as { response?: { status?: number } })?.response?.status ?? 0);

/**
 * Saves one open wizard as it changes: one request at a time, the newest state
 * each time, tried again after a failure, and stopped for good by a refusal
 * (docs/specs/budget-wizard-draft.md section 4).
 *
 * A class and not a hook: the queue outlives a render, and the wizard's step
 * and state reach it from one effect.
 */
export class WizardDraftSaver {
  private readonly id: string;
  private readonly sessionId = newClientId();
  /** The newest revision the server confirmed; 0 while it holds none. */
  private confirmed: number;
  /** The newest revision sent, confirmed or not. */
  private sent: number;
  private latest: string;
  /** What the server holds; `null` once a failed save leaves that unknown. */
  private stored: string | null;
  /** The content the server rejected for good. */
  private rejected: string | null = null;
  /** A save went unanswered, so the server may hold more than `confirmed`. */
  private isUncertain = false;
  private request: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attached = false;
  private finished = false;
  private status: DraftStatus;
  private readonly listeners = new Set<() => void>();

  /** `initial` is what is on screen before the person changes anything. */
  constructor(initial: WizardDraftPayload, draft?: SavedBudgetDraft) {
    this.id = draft?.id ?? newClientId();
    this.confirmed = draft?.revision ?? 0;
    this.sent = this.confirmed;
    this.latest = JSON.stringify(initial);
    this.stored = this.latest;
    this.status = {
      phase: draft ? 'saved' : 'idle',
      savedAt: draft?.updatedAt ?? null,
      refusal: null,
      hasWork: draft !== undefined,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getStatus = (): DraftStatus => this.status;

  /** The wizard is on screen: changes are saved without being asked for. */
  attach(): void {
    this.attached = true;
    if (this.isDirty()) this.schedule(DRAFT_SAVE_DELAY_MS);
  }

  /**
   * The wizard has left the screen: what is unsaved is sent once, now. False
   * when it was lost; a draft refused earlier said so on the wizard.
   */
  async detach(): Promise<boolean> {
    this.attached = false;
    if (this.finished || this.status.refusal !== null) return true;
    return this.flush();
  }

  update(payload: WizardDraftPayload): void {
    this.latest = JSON.stringify(payload);
    if (this.isDirty()) this.schedule(DRAFT_SAVE_DELAY_MS);
    this.publish({});
  }

  /** Saves everything up to now; false when some of it could not be. */
  async flush(): Promise<boolean> {
    this.clearTimer();
    if (this.request) await this.request;
    while (this.isDirty()) {
      if (!(await this.save())) return false;
    }
    return this.status.refusal === null && !this.isRejected();
  }

  /** Whether the page can go away now: all is stored, or the draft is over for this wizard. */
  async settle(): Promise<ReloadReadiness> {
    if ((await this.flush()) || this.status.refusal !== null) return 'ready';
    return this.status.phase === 'unsavable' ? 'never' : 'later';
  }

  /**
   * The stored draft the budget is created from, brought up to date first;
   * `null` when the server holds none and will not take one, and false when it
   * could not be reached. A budget is not held back by a draft that can never
   * be saved. The stored revision is kept once it is known, so a second request
   * names the same draft.
   */
  async prepareCreate(): Promise<BudgetDraftRef | null | false> {
    if (await this.flush()) return this.getRef();
    if (this.status.phase !== 'unsavable') return false;
    if (this.isUncertain) {
      try {
        const stored = await budgetDraftApi.get();
        // Another wizard's row is still the one this was built on until either saves.
        const isOurs = stored?.sessionId === this.sessionId || stored?.revision === this.confirmed;
        if (stored?.id === this.id && !isOurs) {
          this.refuse('BUDGET_DRAFT_CHANGED');
          return false;
        }
        if (stored?.id === this.id) this.confirmed = stored.revision;
        this.isUncertain = false;
      } catch {
        return false;
      }
    }
    return this.getRef();
  }

  /** The stored draft, for the request that turns it into a budget. */
  getRef(): BudgetDraftRef | null {
    return this.confirmed > 0 ? { id: this.id, revision: this.confirmed } : null;
  }

  /** The server refused the draft elsewhere: on the request that creates the budget. */
  refuse(refusal: BudgetDraftRefusal): void {
    this.clearTimer();
    this.publish({ phase: 'refused', refusal });
  }

  /** The budget exists, so there is nothing left to save. */
  finish(): void {
    this.finished = true;
    this.clearTimer();
  }

  private isRejected(): boolean {
    return this.latest === this.rejected;
  }

  private isDirty(): boolean {
    return (
      !this.finished &&
      this.status.refusal === null &&
      this.latest !== this.stored &&
      !this.isRejected()
    );
  }

  /** The first change starts the wait and later ones do not restart it. */
  private schedule(delay: number): void {
    if (!this.attached || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private save(): Promise<boolean> {
    if (this.request) return this.request;
    if (!this.isDirty()) return Promise.resolve(true);
    this.request = this.send().finally(() => {
      this.request = null;
      if (this.isDirty()) {
        this.schedule(this.status.phase === 'failed' ? DRAFT_RETRY_DELAY_MS : DRAFT_SAVE_DELAY_MS);
      }
    });
    return this.request;
  }

  private async send(): Promise<boolean> {
    const json = this.latest;
    this.sent += 1;
    // A retry keeps saying the draft is not saved until it is.
    if (this.status.phase !== 'failed') this.publish({ phase: 'saving' });
    try {
      const saved = await budgetDraftApi.save(this.id, {
        sessionId: this.sessionId,
        baseRevision: this.confirmed,
        revision: this.sent,
        formatVersion: WIZARD_DRAFT_FORMAT_VERSION,
        payload: JSON.parse(json),
      });
      this.confirmed = saved.revision;
      this.stored = json;
      this.isUncertain = false;
      this.publish({ phase: 'saved', savedAt: saved.updatedAt });
      return true;
    } catch (error) {
      const refusal = asBudgetDraftRefusal(getErrorCode(error));
      if (refusal) {
        this.refuse(refusal);
        return false;
      }
      if (isRejectedContent(error)) {
        this.rejected = json;
        this.publish({ phase: 'unsavable' });
        return false;
      }
      this.isUncertain = true;
      // It may have been stored all the same: only a new save can tell.
      this.stored = null;
      this.publish({ phase: 'failed' });
      return false;
    }
  }

  private publish(change: Partial<DraftStatus>): void {
    const next = { ...this.status, ...change };
    // The one thing on screen decides, whichever way the person came back to it.
    if (next.refusal === null) {
      if (this.isRejected()) next.phase = 'unsavable';
      else if (next.phase === 'unsavable' && this.latest === this.stored) {
        next.phase = this.confirmed > 0 ? 'saved' : 'idle';
      }
    }
    next.hasWork = this.confirmed > 0 || this.latest !== this.stored;
    const keys = Object.keys(next) as (keyof DraftStatus)[];
    if (keys.every((key) => next[key] === this.status[key])) return;
    this.status = next;
    this.listeners.forEach((listener) => listener());
  }
}
