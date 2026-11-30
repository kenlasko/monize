import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/** Minor line this tour first ships in (1.22.0 shipped Quick Add without it). */
export const QUICK_ADD_MINOR = '1.23';

/**
 * Quick Add: the reader opens the dialog, types a line of their own, reads the
 * chips it produces, saves (or cancels), and is then shown the Preferences
 * select that decides what the + button opens on a phone. Evergreen like
 * `deleted-transactions/basics`: the id carries no release stamp, so finishing
 * it once is not undone by a later release.
 *
 * **Opening it.** The header's Quick Add button is drawn only from `xl` up;
 * below it the tab bar's + is the way in. Both carry `quickAddButton`
 * whenever the + opens Quick Add (`findTourAnchor` takes the drawn copy), and
 * `plusOpensQuickAdd` makes the + open Quick Add during this tour even when
 * the reader chose the New Transaction form for it, so the step works on every
 * width.
 *
 * **Trying it out.** The line step advances when the chips appear, i.e. once
 * the reader has typed something Quick Add could read. The steps inside the
 * dialog are `skipOnBack`: once it is closed their anchors cannot mount.
 *
 * **Closing it.** The last dialog step waits for the reader to close the
 * dialog with Save or Cancel before the tour goes to Settings. It passes
 * clicks through the dim (`allowInteraction`): a fresh user's account chip
 * reads "Missing", Save stays disabled until it is chosen, and the chips sit
 * above the spotlit buttons. Full Form is disabled on the dialog steps
 * (`disableQuickAddFullForm`): it would hand the entry to a New Transaction
 * form that the move to Settings then unmounts. "Skip this step" there moves
 * on with the dialog open and drops the typed line, as it does for every tour
 * step that waits for a form to close.
 *
 * **Gated on `ownerView`.** Quick Add is not offered to an acting delegate.
 * The four dialog steps also need an account to record against
 * (`requires: 'transactionEntry'`, as the introduction's form steps do): a
 * reader with none sees the welcome, the + setting and the closing card.
 */
export const QUICK_ADD_TOUR: TourDefinition = {
  id: 'quick-add/basics',
  area: 'transactions',
  version: QUICK_ADD_MINOR,
  i18nPrefix: 'quickAdd.basics',
  requiresData: 'ownerView',
  plusOpensQuickAdd: true,
  docs: 'quickAdd',
  steps: [
    {
      id: 'welcome',
      anchorId: null,
    },
    {
      id: 'open',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddButton,
      placement: 'auto',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddInput },
    },
    {
      // Advances as soon as the first reading draws chips, which can be a
      // character or two into the line: the reader goes on typing on the next
      // step, which is why that one must keep `allowInteraction`.
      id: 'type',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddInput,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddChips },
      skipOnBack: true,
      disableQuickAddFullForm: true,
    },
    {
      // Passive, but the dim passes clicks through, so the reader can finish
      // the line and change a chip (its pickers open outside the cutout) while
      // the step explains them.
      id: 'chips',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddChips,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
      disableQuickAddFullForm: true,
    },
    {
      // Waits for Save or Cancel. `allowInteraction` keeps the line and the
      // chips above the spotlit buttons usable: Save stays disabled until a
      // missing account is chosen on its chip. The card sits to the left: it is
      // too tall to fit below the dialog, and above the buttons it covered the
      // chips. (A phone draws it as an edge sheet whatever the placement.)
      id: 'save',
      requires: 'transactionEntry',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddFoot,
      placement: 'left',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.quickAddInput },
      allowInteraction: true,
      skipOnBack: true,
      disableQuickAddFullForm: true,
    },
    {
      id: 'plusButton',
      route: '/settings',
      anchorId: TOUR_ANCHORS.settingsMobileAddOpens,
      placement: 'auto',
      allowInteraction: true,
    },
    {
      id: 'done',
      anchorId: null,
    },
  ],
};
