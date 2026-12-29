import {
  asBudgetDraftRefusal,
  budgetDraftApi,
  type BudgetDraftRef,
  type BudgetDraftRefusal,
  type StoredBudgetDraft,
} from '@/lib/budget-wizard-draft';
import { newClientId } from '@/lib/client-id';
import { getErrorCode } from '@/lib/errors';
import { WIZARD_DRAFT_FORMAT_VERSION, type WizardDraftPayload } from './wizard-draft-format';

/** How long a change waits for the next one. The server takes 100 saves a minute. */
export const DRAFT_SAVE_DELAY_MS = 1_000;
export const DRAFT_RETRY_DELAY_MS = 10_000;

export interface DraftStatus {
  phase: 'idle' | 'saving' | 'saved' | 'failed' | 'refused';
  /** The instant of the last save the server confirmed. */
  savedAt: string | null;
  refusal: BudgetDraftRefusal | null;
  /** There is something a person could come back to: stored, or about to be. */
  hasWork: boolean;
}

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
  private request: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attached = false;
  private finished = false;
  private status: DraftStatus;
  private readonly listeners = new Set<() => void>();

  /** `initial` is what is on screen before the person changes anything. */
  constructor(initial: WizardDraftPayload, draft?: Omit<StoredBudgetDraft, 'payload' | 'formatVersion'>) {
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

  /** The wizard has left the screen: what is unsaved is sent once, now. */
  detach(): void {
    this.attached = false;
    void this.flush();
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
    return this.status.refusal === null;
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

  private isDirty(): boolean {
    return !this.finished && this.status.refusal === null && this.latest !== this.stored;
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
      this.publish({ phase: 'saved', savedAt: saved.updatedAt });
      return true;
    } catch (error) {
      const refusal = asBudgetDraftRefusal(getErrorCode(error));
      if (refusal) {
        this.refuse(refusal);
        return false;
      }
      // It may have been stored all the same: only a new save can tell.
      this.stored = null;
      this.publish({ phase: 'failed' });
      return false;
    }
  }

  private publish(change: Partial<DraftStatus>): void {
    const next = { ...this.status, ...change };
    next.hasWork = this.confirmed > 0 || this.latest !== this.stored;
    const keys = Object.keys(next) as (keyof DraftStatus)[];
    if (keys.every((key) => next[key] === this.status[key])) return;
    this.status = next;
    this.listeners.forEach((listener) => listener());
  }
}
