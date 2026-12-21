import type { TourAnchorId } from './anchors';
import type { DocsLink } from '@/lib/docs-links';

/** App areas a tour belongs to, used for grouping and the offer-row label. */
export type TourArea =
  | 'intro'
  | 'transactions'
  | 'accounts'
  | 'budgets'
  | 'reports'
  | 'investments'
  | 'settings';

/**
 * How a step advances to the next one.
 * - `next`     passive: the user clicks Next (the default).
 * - `click`    interactive: advance when the user clicks the highlighted anchor.
 *              A click that triggers navigation must use `route`, not this.
 * - `appear`   advance when a target element appears (e.g. a form opens).
 * - `disappear` advance when a target goes away (e.g. the user closes a form).
 * - `route`    advance when the pathname changes (optionally matching a prefix).
 */
export type TourAdvance =
  | { type: 'next' }
  | { type: 'click' }
  | { type: 'appear'; anchorId: TourAnchorId }
  | { type: 'disappear'; anchorId: TourAnchorId }
  | { type: 'route'; route?: string };

export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'auto';

/**
 * Data a step needs before it is worth showing.
 * - `transactionEntry` the user has at least one account, so walking them
 *   through the New Transaction form makes sense. Deliberately *only* accounts:
 *   the account is the one field the form requires and the one thing that
 *   cannot be created from inside it, while payee and category are optional and
 *   can be created inline -- which the walkthrough itself teaches. Gating on
 *   those too would hide the tour's most useful section from exactly the new
 *   users it is for.
 * - `securitiesExist` the user has at least one active security. A tour of the
 *   security detail page has nothing to open without one, and every step after
 *   the first would be a dead end.
 * - `accountsExist` the user has at least one open account that can open a
 *   dedicated detail page (`hasAccountDetailView`). Deliberately its own
 *   requirement rather than a second reading of `transactionEntry`: the two ask
 *   different questions of the same list -- "is there something to record
 *   against" and "is there a Details page to open" -- so tightening either one
 *   later must not silently move the other.
 * - `ownerView` the reader is looking at their own data, not acting as a
 *   delegate. The Rules entry in Tools and the AI review inbox are owner-only
 *   (the header hides the one and the inbox's layout redirects away from the
 *   other), so a step pointing at either has nothing to show a delegate.
 *   Answered from the session, never from the network, so it cannot fail.
 * - `ownerSettings` `ownerView`, and not the demo: the Settings sections the
 *   demo leaves out (Payee Lookup among them) are drawn. Its own requirement
 *   because it is a narrower reading of the owner's session, not a second
 *   condition; answered from the session and the demo store, so it cannot
 *   fail either.
 */
export type TourRequirement =
  | 'transactionEntry'
  | 'securitiesExist'
  | 'accountsExist'
  | 'ownerView'
  | 'ownerSettings';

/**
 * A link shown on a step's card, below its body. Its label is the i18n leaf
 * `tours.<i18nPrefix>.steps.<stepId>.links.<id>`.
 * - `guide` opens the help panel at a guide page.
 * - `tour`  starts another tour.
 * Following either ends the running tour (completed from the last step,
 * dismissed from any other), as "Read the full guide" does: the overlay would
 * otherwise cover the panel, and two tours cannot run at once.
 */
export type TourStepLink =
  | { id: string; kind: 'guide'; docs: DocsLink }
  | { id: string; kind: 'tour'; tourId: string };

export interface TourStep {
  /** i18n leaf: tours.<i18nPrefix>.steps.<id>.{title,body}. */
  id: string;
  /**
   * The engine navigates here first if the current route differs. Omit for a
   * route-agnostic step (a centered welcome/outro that shows wherever the user
   * already is) -- the engine neither navigates nor treats a route change as a
   * dismissal for it, which also avoids colliding with a closing
   * `pushHistory` modal's `history.back()` when a tour is launched from one.
   */
  route?: string;
  /** Prefix match for dynamic routes (e.g. '/accounts/' matches '/accounts/<id>'). */
  routeMatch?: string;
  /** null = centered welcome/outro card with no anchor. */
  anchorId: TourAnchorId | null;
  /** Defaults to { type: 'next' }. */
  advance?: TourAdvance;
  /**
   * Keep the spotlit control clickable on a passive (Next-advancing) step, so
   * the user can type into it while reading the explanation. Passive steps
   * otherwise cover the cutout with a blocker to keep the page inert. Implied
   * by any interactive `advance`; only set it alongside `{ type: 'next' }`.
   */
  allowInteraction?: boolean;
  /**
   * Show the step as an unobtrusive coach mark: no dimming overlay, and (for an
   * anchorless step) the card parked in a screen corner rather than centered.
   * An anchored step keeps its highlight ring, so it still points somewhere.
   * For steps introducing a whole screen, or asking the user to scan the page
   * and act on it (e.g. "find your credit card and choose Edit"), where dimming
   * hides the very content the step is about.
   */
  unobtrusive?: boolean;
  /**
   * Open the header's Tools dropdown while this step is showing, so the step
   * can describe what is inside it rather than pointing at a closed menu.
   */
  openToolsMenu?: boolean;
  /**
   * Open the header's notification panel while this step is showing, for the
   * same reason `openToolsMenu` exists: the panel is a dropdown the engine
   * cannot leave open by pointing at it. A `click` advance on the bell would
   * open it, but the very next thing the user does -- reading a card that sits
   * outside the panel -- is a click-outside, and the panel would close under
   * the step describing its contents.
   */
  openNotificationBell?: boolean;
  /**
   * Open the header's Action History panel while this step is showing, for
   * the same reason as `openNotificationBell`: the panel closes on a click
   * outside itself, so a step pointing inside it must hold it open.
   */
  openActionHistory?: boolean;
  /**
   * Disable Quick Add's Full Form button while this step is showing. Full Form
   * closes Quick Add and opens New Transaction with the entry, and a step that
   * moves on once Quick Add closes would then navigate away, unmounting the form
   * and losing the entry it was handed. The button stays visible, greyed out,
   * so the dialog does not change shape and the step can still name it. Set it
   * on the steps shown inside the dialog only, so Full Form works again once
   * the tour has left it.
   */
  disableQuickAddFullForm?: boolean;
  /**
   * Make the tab bar's + on the Transactions page open Quick Add while this
   * step shows, as `TourDefinition.plusOpensQuickAdd` does for a whole tour.
   * For a tour that walks the New Transaction form from the + on one step and
   * opens Quick Add from it on another: the header's Quick Add button is drawn
   * only from `xl` up, so below it the + is the only way in.
   */
  plusOpensQuickAdd?: boolean;
  /**
   * Data this step needs to be worth showing. The engine omits the step (with
   * no "steps were skipped" outro -- the omission is deliberate) when the
   * requirement is not met, e.g. skipping the record-a-transaction walkthrough
   * for a user who has no accounts yet. A list means every requirement in it
   * must be met (Quick Add needs the owner's own view and an account to record
   * against); read it through `stepRequirements`.
   */
  requires?: TourRequirement | readonly TourRequirement[];
  /**
   * Where the card sits: against its anchor for an anchored step. For an
   * `unobtrusive` step with NO anchor -- a corner-parked coach mark -- only
   * 'left' is meaningful, and it moves the card to the bottom-LEFT corner.
   * Use it whenever the step asks the user to click something the right of the
   * page holds: row actions are right-aligned and sticky, so the default
   * right-hand corner puts the card on top of the very control the copy names.
   */
  placement?: TourPlacement;
  /**
   * Links offered on this step's card (see `TourStepLink`). A `tour` link's
   * target must be offerable wherever this step shows: when the target has a
   * `requiresData`, the step must `requires` the same thing
   * (`registry.test.ts` holds it).
   */
  links?: readonly TourStepLink[];
  /** Filtered out at startTour on narrow viewports. */
  skipOnMobile?: boolean;
  /**
   * The step only makes sense while transient UI it does not open itself is on
   * screen -- the fields inside the New Transaction form, say. Once that UI is
   * gone, Back must not land here: the anchor can no longer mount, so the card
   * would vanish and the engine would auto-skip forward seconds later, which
   * reads as the tour breaking. Back walks past such steps (while their anchor
   * is missing) to the nearest one that can be shown again; with the form still
   * open they behave normally, so stepping back inside a form keeps working.
   */
  skipOnBack?: boolean;
  /**
   * When the anchor never appears, show the step as a centered card carrying
   * `steps.<id>.fallbackBody` instead of skipping it.
   *
   * For steps whose anchor depends on the user's own data -- the
   * foreign-currency section exists only once an account has foreign activity,
   * so a tour run on a fresh account would drop the very step it builds up to.
   * Skipping is right for an anchor that went missing to a refactor; it is
   * wrong for one whose absence is itself worth a sentence, and it leaves the
   * step counter jumping with nothing to explain the gap.
   *
   * Pair it with a short `anchorTimeoutMs`: the stand-in only appears once the
   * wait is over, and the overlay renders nothing while waiting, so a default
   * timeout would blank the screen for seconds before explaining itself.
   */
  fallbackWhenMissing?: boolean;
  /**
   * How long to wait for the anchor before gracefully skipping the step.
   * Defaults to 5000ms; the engine uses 10000ms for the first anchor after a
   * navigation so cold route loads on slow connections do not eat steps.
   */
  anchorTimeoutMs?: number;
}

export interface TourDefinition {
  /** Persistence key ('intro/basics', 'release-1.13.0/foreign-currency'). Never rename. */
  id: string;
  area: TourArea;
  /** Minor line for release tours ('1.13'); undefined for evergreen tours. */
  version?: string;
  /** i18n prefix under the `tours` namespace (e.g. 'intro.basics'). */
  i18nPrefix: string;
  /**
   * Data the tour as a whole needs before it is worth *offering*. Where a step's
   * `requires` omits one step from a tour that still makes sense without it,
   * this hides the tour entirely: a walkthrough of the security detail page has
   * nothing to walk through for a user who owns no securities, and offering it
   * would strand them on its first step.
   *
   * The offer surfaces (the What's New list, the Settings list) resolve it and
   * leave the row out until they know it is met.
   */
  requiresData?: TourRequirement;
  /**
   * Disable the transaction form's Split controls while this tour runs, so the
   * walkthrough keeps to the single path it covers. They stay visible (just
   * greyed out) so the form does not change shape mid-tour. Off by default --
   * the introduction tour teaches Split and must keep it usable.
   */
  disableTransactionSplit?: boolean;
  /**
   * Make the tab bar's + on the Transactions page open Quick Add while this
   * tour runs, whatever the reader chose for it in Preferences. Any other
   * running tour makes the + open New Transaction (the introduction walks that
   * form from it), so the Quick Add tour asks for the dialog it is about.
   * `TourStep.plusOpensQuickAdd` asks the same for one step.
   */
  plusOpensQuickAdd?: boolean;
  /**
   * The guide page this tour walks through, if any. The last step offers
   * "Read the full guide", opening the help panel there (`TourHost`), and
   * `lib/help-tours.ts` maps the guide page back to this tour so the panel
   * can offer "Show me". Checked against `DOCS_LINKS` by `help-tours.test.ts`.
   */
  docs?: DocsLink;
  steps: readonly TourStep[];
}

/** Terminal states persisted for a tour. */
export type TourStatus = 'completed' | 'dismissed';

export interface TourProgressEntry {
  status: TourStatus;
  version?: string;
  updatedAt: string;
}

export type TourProgressMap = Record<string, TourProgressEntry>;
