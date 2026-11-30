import { TOUR_ANCHORS } from '../anchors';
import type { TourDefinition } from '../types';

/** Minor line this tour first shipped in (the last tag was 1.21). */
export const QUICK_ADD_MINOR = '1.22';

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
 * dialog with Save or Cancel before the tour goes to Settings. Full Form is
 * disabled for the tour (`disableQuickAddFullForm`): it would hand the entry to
 * a New Transaction form that the move to Settings then unmounts. "Skip this
 * step" there moves on with the dialog open and drops the typed line, as it
 * does for every tour step that waits for a form to close.
 *
 * **Gated on `ownerView`.** Quick Add is not offered to an acting delegate.
 */
export const QUICK_ADD_TOUR: TourDefinition = {
  id: 'quick-add/basics',
  area: 'transactions',
  version: QUICK_ADD_MINOR,
  i18nPrefix: 'quickAdd.basics',
  requiresData: 'ownerView',
  plusOpensQuickAdd: true,
  disableQuickAddFullForm: true,
  docs: 'quickAdd',
  steps: [
    {
      id: 'welcome',
      anchorId: null,
    },
    {
      id: 'open',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddButton,
      placement: 'auto',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddInput },
    },
    {
      id: 'type',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddInput,
      placement: 'bottom',
      advance: { type: 'appear', anchorId: TOUR_ANCHORS.quickAddChips },
      skipOnBack: true,
    },
    {
      // Passive, but the chips stay clickable so the reader can change one
      // while the step explains them.
      id: 'chips',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddChips,
      placement: 'auto',
      allowInteraction: true,
      skipOnBack: true,
    },
    {
      id: 'save',
      route: '/transactions',
      anchorId: TOUR_ANCHORS.quickAddFoot,
      placement: 'top',
      advance: { type: 'disappear', anchorId: TOUR_ANCHORS.quickAddInput },
      skipOnBack: true,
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
