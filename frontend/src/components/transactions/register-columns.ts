import type { TransactionFilterName } from '@/lib/applied-transaction-filters';

/**
 * The transaction register's column contract: which columns exist, in what
 * order, and the width each becomes visible at.
 *
 * Before this file the visibility classes were hand-written per `<th>` and
 * `<td>`, and they drifted into incoherence: Status (which the user ranks
 * high) appeared last of all at 1400px, Attachments (ranked low) appeared
 * before Tags (ranked medium), and the Account column rendered on
 * single-account pages where every row repeats the page's own title. Writing
 * the order and the tiers once is what makes the register predictable; the
 * guard test beside this file fails any visibility class that does not come
 * from here.
 *
 * The tiers are **container queries, not viewport breakpoints**. The register
 * sits inside page padding (and, on some surfaces, a card), so the viewport
 * overstates the width the table actually has -- keyed off the viewport, the
 * low-tier columns appeared before the register could hold them, the table
 * overflowed its `overflow-x-auto` wrapper, and with Actions pinned sticky
 * right it was exactly the columns at the table's right end -- Status, ranked
 * high -- that scrolled out of sight while Description, ranked low, stayed on
 * screen. The wrapper carries `REGISTER_TABLE_CONTAINER` and every tier
 * measures that container, so "appears at 1536px" means 1536px of register.
 *
 * Rules the tiers do not express, stated here because they are part of the
 * same contract:
 *
 * - **Density never changes which columns exist.** Normal/Compact/Dense move
 *   padding and secondary content (`useTableDensity`), not columns -- a column
 *   set that changed with density would make the same window show different
 *   registers depending on a toggle about row height.
 *
 *   One deliberate exception, and it is about LAYOUT rather than the tiers: on
 *   a phone (`useIsMobile`, a 639px viewport query) at **Normal** density,
 *   `TransactionList` sets `TransactionRow`'s `wrapped` prop and the row
 *   renders as a two-line card in a single `<td>` instead of the tier cells --
 *   date, payee, amount, balance, category, status and account across two
 *   lines, and the row's tags on a third line of their own under the category
 *   when it has any, with description, ref #, attachments and the row actions
 *   omitted (the long-press action sheet already carries the actions). The
 *   full column header is replaced there by a slim control header that keeps
 *   the day/month date toggle and the select-all-on-page box, because the card
 *   labels its own values. Compact and Dense keep the tier table on a phone,
 *   and so do the foreign-currency fee surfaces (`showFxColumns`) at every
 *   level, since the card does not carry their paid-currency / amount / fee
 *   columns. Every non-phone width keeps it at all three levels. Column
 *   presence in the TIER TABLE is
 *   still never density-dependent: the exception swaps one layout for another,
 *   it does not add or remove a column from the table this file describes.
 * - **The Account column is structural, not responsive.** It renders only when
 *   the list spans more than one account (`!isSingleAccountView`); on a single
 *   account's page it is omitted from the DOM entirely, at every width. When
 *   it does render, it takes its tier below like any other column.
 * - **A filtered column stays, and the balance yields to it.** While the
 *   filter panel stands beside the register, or a filter is on, a column the
 *   rows are filtered by is drawn below its tier (`registerColumnClass`'s
 *   second argument), and where the table is then still wider than the
 *   register the running balance is left out (`useRegisterFit`) rather than
 *   scrolled under the sticky Actions with half its figure showing.
 * - **Description is the column that yields.** Its cells carry
 *   `REGISTER_DESCRIPTION_CELL_FLEX`, so it absorbs whatever width the other
 *   columns leave and shrinks -- down to nothing -- before the table can
 *   outgrow its container. A lower-ranked column appearing must squeeze
 *   itself, never scroll a higher-ranked one out of view.
 * - **Description is on screen whenever it has room, not from a fixed
 *   width.** Its tier (`fits`) only says where it may start (the high tier's
 *   900px); from there `useRegisterFit` measures what the rows on
 *   the CURRENT page leave it and drops it only while that is under
 *   `REGISTER_DESCRIPTION_MIN_CONTENT_PX`. A fixed 1536px breakpoint dropped
 *   it on a 1500px register while every other column sat padded with ~400px
 *   of slack (issue #2992). No description sizes the column -- the yield
 *   classes give it only what the others leave -- so a long description on
 *   another page, or on this one, never decides whether it appears.
 * - **Payee outranks Description for width.** Description's `w-full` takes
 *   every pixel above the other columns' min-content, so from the width
 *   Description may appear at (`PRIORITY_MIN_WIDTH_PX.fits`) the single-line
 *   payee name holds its column open to its full width, up to what the rest
 *   of the row leaves (`REGISTER_PAYEE_PRIORITY_SHARE`), and Description gets
 *   what is left. Below that width there is no Description to yield, and the
 *   name is bounded by `REGISTER_PAYEE_NAME_CAP`.
 * - **A long payee wraps or ellipsizes; it never widens the table.** Normal
 *   wraps the name onto more lines, Compact and Dense cut it to one line with
 *   an ellipsis (`registerPayeeLayout`). Either way the payee cell stops
 *   holding the column open, so Amount stays on screen at every density.
 * - **A yielding column takes the leftover, so the columns above it have to
 *   say what they need.** `w-full` does not mean "take what is spare": it is
 *   a claim on 100% of the table, and an auto-layout table settles that claim
 *   against the content columns *in proportion to their content*, scaling
 *   them below what they hold. So the width Description gets depends on how
 *   long the OTHER columns' content is, and filtering the register to one
 *   payee -- which shortens Payee, Category, Ref # and the amounts all at
 *   once -- handed Description the difference: on a 1710px register Payee
 *   went 270px -> 212px and Description 386px -> 517px, truncating the very
 *   payee that had just been filtered for while Description sat empty. Payee
 *   therefore declares a floor (`REGISTER_PAYEE_CELL_FLOOR`) and Description
 *   absorbs only what is left above it.
 */
export const REGISTER_COLUMN_ORDER = [
  'date',
  'account',
  'payee',
  'category',
  'description',
  'refNumber',
  'tags',
  'attachments',
  'amount',
  // The three FX columns are a feature set (`showFxColumns`), present only on
  // the account-detail Foreign Currency Transaction Fees section; when the
  // feature asks for them they are always visible, like Amount.
  'paidCurrency',
  'paidAmount',
  'feePaid',
  'balance',
  'status',
  'actions',
] as const;

export type RegisterColumnId = (typeof REGISTER_COLUMN_ORDER)[number];

/**
 * The visibility tiers, from the user-facing spec:
 *
 * - `always`: part of what a register *is* -- visible at every width.
 * - `high`, `medium`, `low`: appear as the window widens, in that order.
 * - `fits`: Description -- may appear from the high tier's width, and then
 *   is on screen while the register leaves it room (measured, see
 *   `useRegisterFit`) rather than from a fixed width.
 * - `exceptPhones`: the Actions column -- everywhere but phone widths, where
 *   the long-press action sheet carries the same actions.
 */
export type RegisterColumnPriority =
  | 'always'
  | 'high'
  | 'medium'
  | 'low'
  | 'fits'
  | 'exceptPhones';

export const REGISTER_COLUMN_PRIORITY: Record<
  RegisterColumnId,
  RegisterColumnPriority
> = {
  date: 'always',
  account: 'high',
  payee: 'always',
  category: 'high',
  description: 'fits',
  refNumber: 'low',
  tags: 'medium',
  attachments: 'low',
  amount: 'always',
  paidCurrency: 'always',
  paidAmount: 'always',
  feePaid: 'always',
  balance: 'always',
  status: 'high',
  actions: 'exceptPhones',
};

/**
 * One breakpoint per tier -- a `@min-[...]` container-query variant measured
 * against `REGISTER_TABLE_CONTAINER`, never a viewport breakpoint (the
 * viewport lies about the register's width by however much page padding
 * surrounds it). A tier maps to a class, never a column to a class, so two
 * columns of the same rank cannot appear at different widths.
 *
 * The 480px on Actions predates the tiers (it is where the action sheet
 * stops being the only way to act on a row); 900px is where the category
 * pills genuinely have room; 1280/1536 keep the old `xl`/`2xl` figures, now
 * honestly measured.
 */
const PRIORITY_VISIBILITY: Record<RegisterColumnPriority, string> = {
  always: '',
  high: 'hidden @min-[900px]:table-cell',
  medium: 'hidden @min-[1280px]:table-cell',
  low: 'hidden @min-[1536px]:table-cell',
  fits: 'hidden @min-[900px]:table-cell',
  exceptPhones: 'hidden @min-[480px]:table-cell',
};

/**
 * The minimum *register* width, in px, at which each tier's columns render.
 * Exported for the guard test, which asserts the tiers appear in rank order
 * (high before medium before low) rather than trusting the class strings.
 */
export const PRIORITY_MIN_WIDTH_PX: Record<RegisterColumnPriority, number> = {
  always: 0,
  high: 900,
  medium: 1280,
  low: 1536,
  fits: 900,
  exceptPhones: 480,
};

/** Where a column the rows are filtered by appears: as soon as Actions does. */
const FILTERED_VISIBILITY = PRIORITY_VISIBILITY.exceptPhones;

/**
 * The responsive-visibility classes for a register column's `<th>` and `<td>`.
 * Empty string for an always-visible column, so call sites can interpolate it
 * unconditionally.
 *
 * `filtered` are the columns the rows are filtered by
 * (`filteredRegisterColumns`). Such a column is on screen at every width but a
 * phone's: a reader who filters by category checks the answer in the Category
 * column, and the filter panel they are using is what took its width. The
 * running balance gives way for it (`useRegisterFit`).
 */
export function registerColumnClass(
  id: RegisterColumnId,
  filtered?: ReadonlySet<RegisterColumnId>,
): string {
  const priority = REGISTER_COLUMN_PRIORITY[id];
  return priority !== 'always' && filtered?.has(id)
    ? FILTERED_VISIBILITY
    : PRIORITY_VISIBILITY[priority];
}

/**
 * How the Actions cell is held at the register's right edge. A narrow register
 * filtered by several columns can still be wider than its room once the balance
 * is out; there Actions scrolls with the row, since pinned it would cover the
 * very column that was kept.
 */
export function registerActionsPin(filtered?: ReadonlySet<RegisterColumnId>): string {
  return filtered?.size ? 'sticky right-0 @max-[900px]:static' : 'sticky right-0';
}

/**
 * The column that shows what each filter matched. A filter with no entry needs
 * none: its column is always on screen (payee, date, amount), it stands beside
 * the payee (attachments), or no column carries it.
 */
const FILTERED_COLUMN: Partial<Record<TransactionFilterName, RegisterColumnId>> = {
  accounts: 'account',
  category: 'category',
  tags: 'tags',
  tagKey: 'tags',
  status: 'status',
};

/** One set per combination, since the memoised rows compare it by identity. */
const filteredColumnSets = new Map<string, ReadonlySet<RegisterColumnId>>();

/** The columns the rows are filtered by: the same set for the same filters. */
export function filteredRegisterColumns(
  names: ReadonlyArray<TransactionFilterName>,
): ReadonlySet<RegisterColumnId> {
  const matched = new Set(names.map((name) => FILTERED_COLUMN[name]));
  const columns = REGISTER_COLUMN_ORDER.filter((id) => matched.has(id));
  const key = columns.join(' ');
  const known = filteredColumnSets.get(key) ?? new Set(columns);
  filteredColumnSets.set(key, known);
  return known;
}

/** No filter on: the default for a surface that has none. */
export const NO_FILTERED_COLUMNS = filteredRegisterColumns([]);

/**
 * The visibility class of the paperclip beside the payee, which stands in for
 * the Attachments column while the register is too narrow to draw it: the
 * complement of the column's own tier, so exactly one of the two is on screen
 * at any width (issue #3275). Only the tier row uses it, and only while the
 * reader has not hidden Attachments; a hidden column has no stand-in. The
 * width repeats the tier's as a literal because Tailwind's scanner only sees
 * complete class names; the guard test holds the two equal.
 */
export const REGISTER_ATTACHMENTS_FALLBACK = '@min-[1536px]:hidden';

/**
 * The class the register's scroll wrapper must carry so the tier classes have
 * a container to measure. Without it every `@min-[...]` variant silently
 * never matches and the hideable columns never appear -- which is why the
 * guard test asserts the wrapper references this constant.
 */
export const REGISTER_TABLE_CONTAINER = '@container';

/**
 * Normal density's side padding on a register below the low tier's width, for
 * the `<table>`. Normal insets every cell by 24px a side, which on eight
 * columns is 384px of blank: a 1440px window's register overflowed by less
 * than that, and one beside the docked filter panel scrolled Amount out from
 * under the sticky Actions. Halving it takes only the blank. Every column
 * keeps its content, and the row height, which is what Normal is chosen for,
 * does not change. Compact and Dense are already narrower.
 *
 * Under 1180px of register (a 1440px window beside the docked filter panel)
 * the high tier's columns need more than the blank: the inset closes once
 * more, and `REGISTER_ACCOUNT_CELL_CAP` and the category pill's own cap
 * ellipsize the two names that have no bound of their own.
 */
export const REGISTER_NARROW_INSET =
  'sm:@max-[1536px]:[&_:is(th,td)]:px-3 sm:@max-[1180px]:[&_:is(th,td)]:px-2';

/**
 * The cap on the account name while the register is too narrow to hold every
 * high-tier column at its full width. The name is ellipsized with its whole
 * text as the cell's title; wider registers show it in full.
 */
export const REGISTER_ACCOUNT_CELL_CAP = '@max-[1180px]:max-w-[150px] truncate';

/**
 * The classes that make Description the column that yields. In an auto-layout
 * table, `w-full` hands the column every pixel the content-sized columns do
 * not claim and `max-w-0` lets it shrink below its own content (the cell's
 * inner `truncate` div then ellipsizes) -- so Description grows with the page
 * when there is room and gives its width back, down to nothing, when there is
 * not, instead of the table overflowing and scrolling Status out from behind
 * the sticky Actions column.
 */
export const REGISTER_DESCRIPTION_CELL_FLEX = 'w-full max-w-0';

/**
 * The least text width, in px, Description is kept on screen for: about a
 * dozen characters of the cell's `text-sm`, enough to tell one note from
 * another. Under it the column is a sliver of ellipses that costs the row
 * its padding and tells the reader nothing, so `useRegisterFit`
 * leaves it out until the register has the room again. It is measured as the
 * cell's content box (its width less its padding), so the same figure holds
 * at every density.
 */
export const REGISTER_DESCRIPTION_MIN_CONTENT_PX = 96;

/**
 * How far the register must widen, in px, before a Description left out for
 * want of room is tried again (narrowing retries only across a tier
 * breakpoint, where a column dropping out hands room back). Each try swaps
 * the table's hidden set, so every row on the page renders, and again if it
 * still does not fit: trying on every pixel of a window drag would do that
 * per pixel, and the step bounds it to once per 32px of widening. Each try is
 * decided before the browser paints, so one that does not fit is never seen.
 */
export const REGISTER_DESCRIPTION_RETRY_STEP_PX = 32;

/**
 * The attribute that marks a register's description cells, so the fit can
 * measure one without a ref on every row.
 */
export const REGISTER_DESCRIPTION_CELL_ATTR = 'data-register-description';

/**
 * The width classes on the payee NAME (the button or div inside the payee
 * cell). The cap is never a fixed pixel figure -- a fixed cap is what kept
 * the longest payees truncated at 280px however wide the register grew. It
 * scales with the register in `cqw` (1cqw = 1% of the @container's width):
 *
 * `max(280px, 35cqw)`: never narrower than the old fixed cap, and growing
 * with the register so a wider window always shows more of the payee. From
 * the width Description may appear at, Compact and Dense replace it with
 * `REGISTER_PAYEE_PRIORITY_SHARE` (see `registerPayeeLayout`); at Normal the
 * name wraps inside whatever width the column gets, so the cap never binds
 * there.
 *
 * Below `sm` the phone caps on the payee *cell* apply instead (see the cell
 * in TransactionRow).
 */
/**
 * The floor under the payee COLUMN -- the width Description may not take from
 * it. It sits on the payee `<th>` and `<td>` (a column's minimum is the
 * largest of its cells', so header and body must agree or the label and the
 * values it labels sit over different columns).
 *
 * It has to be a length. `min-width: max-content` and `min-width: fit-content`
 * are both ignored on a table cell by the auto-layout algorithm -- measured,
 * not assumed -- so "never below the payee's own content" is not expressible;
 * a length share of the register is. Like every other figure here it scales in
 * `cqw` with a px floor, so a narrow register keeps a readable payee and a
 * wide one gives it more.
 *
 * It is deliberately smaller than `REGISTER_PAYEE_NAME_CAP`'s base share: a
 * floor is what the payee is guaranteed, the cap is how far it may grow, and a
 * floor that met the cap would freeze the column at one width and pad it with
 * blank space whenever the payees are short.
 *
 * `sm:` only, like the cap -- below it the phone caps on the payee cell apply,
 * and `min-width` beats `max-width`, so an unscoped floor would silently
 * override them and blow the phone layout open.
 *
 * The px floor is 200, not more: a filtered register draws a Balance as well,
 * and beside the docked filter panel 240 pushed it under the sticky Actions.
 * Under 680px of register (a 1024px window beside that panel) it is 140: a
 * filtered Category and Amount need the rest.
 */
export const REGISTER_PAYEE_CELL_FLOOR =
  'sm:min-w-[140px] sm:@min-[680px]:min-w-[max(200px,16cqw)]';

export const REGISTER_PAYEE_NAME_CAP = 'sm:max-w-[max(280px,35cqw)]';

/**
 * How much of the register a single-line (Compact / Dense) payee name may
 * hold open once Description is on screen: its full width, up to this bound.
 * It has to be the name's min-content that carries it, because Description's
 * `w-full` hands Description every pixel above the other columns' min-content
 * -- with the name's min-content at 0, Payee sat at its floor while
 * Description took hundreds of pixels beside a truncated payee.
 *
 * The bound is everything but a reserve of 1250px for the rest of the row
 * (date, account, category, ref #, tags, attachments, amount, balance,
 * status, actions and Description's padding), and never less than 20cqw. A
 * plain share was not enough: one small enough to fit a 1536px register left
 * a long payee cut off at 1920px while Description held 500px. It stays a
 * bound because Description can only yield down to its padding, and a claim
 * larger than what the other columns leave overflows the table and hides
 * Amount behind the sticky Actions again (the old 60cqw cap overflowed a
 * 1536px Compact register by ~110px). Measured in Chromium with the Account
 * column showing a 38-character account name: no overflow at Compact or Dense
 * from 1536px up, and Payee wider than Description until the payee renders
 * in full.
 *
 * It switches on where Description may appear (`PRIORITY_MIN_WIDTH_PX.fits`),
 * not where it used to appear (the low tier), since from there Description's
 * `w-full` is what the payee competes with. That reaches registers where
 * 20cqw is narrower than the payee column's own 240px floor (below 1500px),
 * so the bound also carries `REGISTER_PAYEE_NAME_CAP`'s 280px minimum: the
 * name beside a Description is never cut shorter than the old fixed cap, nor
 * than its own cell. Where that claim leaves Description no room, the table
 * overflows and `useRegisterFit` leaves Description out, and the
 * payee goes back to its uncapped grid: Description only ever gets what the
 * payee does not need.
 *
 * The 900px repeats that width as a literal because Tailwind's scanner only
 * sees complete class names; the guard test holds the two equal.
 */
export const REGISTER_PAYEE_PRIORITY_SHARE =
  '@min-[900px]:w-max @min-[900px]:max-w-[max(280px,20cqw,calc(100cqw_-_1250px))]';

/**
 * How a payee name too long for its column gives way, by density -- the
 * classes for the payee cell's inner row (`container`) and the name itself
 * (`name`).
 *
 * A single-line `truncate` name is not enough on its own: a table column is
 * never narrower than its cells' min-content, and a nowrap name's min-content
 * is its whole width up to `REGISTER_PAYEE_NAME_CAP` (35% of the
 * register). With the Account column showing, that pushed the table past its
 * container and Amount and Balance scrolled out from behind the sticky
 * Actions column -- at every density, worst at Normal's wider padding. So:
 *
 * - **Normal** wraps the name onto as many lines as it needs. `wrap-anywhere`
 *   (not `break-words`) is what lowers the min-content to a character, so
 *   even a payee that is one unbroken token cannot hold the column open;
 *   ordinary names still break at their spaces.
 * - **Compact and Dense** keep one line and ellipsize, like the phone caps.
 *   The row is a grid whose tracks are `minmax(0, max-content)`: under a
 *   min-content constraint every track sizes to 0, so the cell stops forcing
 *   the column wide, while the max-content size is still the full name, so
 *   the column grows to show all of it whenever the register has the room.
 *   (A `min-w-0` flex item does not do this: Chrome still counts its full
 *   width in the flex container's min-content.)
 *
 *   From where Description may appear (900px of register) that same
 *   property works against the payee, because
 *   Description's `w-full` takes everything above the min-content and the
 *   payee sat at its floor. There the row turns back into a flex row and
 *   the name is `w-max` under `REGISTER_PAYEE_PRIORITY_SHARE`, so its
 *   min-content is its full width up to that bound: Payee is sized before
 *   Description is. Only while the row draws a Description
 *   (`descriptionDrawn`): without one there is nothing to outrank, and the
 *   claim would only shorten the name and hold the column open.
 *
 * **Below `sm` (phones) none of this applies**: the name is a plain
 * `truncate` in a flex row, as it was before, so its min-content holds the
 * payee cell open to the phone cap (`max-w-[100px]` / `max-w-[160px]`) and
 * the table scrolls to Balance. Letting the phone payee shrink to nothing
 * made it unreadable at Compact and Dense, and horizontal scrolling is
 * acceptable on a phone.
 *
 * Measured in Chromium with the Account column showing and a 60-character
 * payee: the table overflowed a 1280px register by 259px at Normal and 115px
 * at Compact before, 0px at both after.
 */
export function registerPayeeLayout(
  density: 'normal' | 'compact' | 'dense',
  descriptionDrawn: boolean,
): {
  container: string;
  name: string;
} {
  if (density === 'normal') {
    return { container: 'flex items-center gap-2 min-w-0', name: 'max-sm:truncate sm:wrap-anywhere' };
  }
  const grid =
    'flex items-center gap-2 min-w-0 sm:grid sm:grid-flow-col sm:auto-cols-[minmax(0,max-content)]';
  // The claim is only against Description, so it applies only where the row
  // draws one: with Description hidden by the reader, by Folio or for want of
  // room, a claim would cut the name to 20cqw under a 35cqw cap and hold the
  // column open with nothing left to yield.
  return descriptionDrawn
    ? { container: `${grid} @min-[900px]:flex`, name: `truncate ${REGISTER_PAYEE_PRIORITY_SHARE}` }
    : { container: grid, name: 'truncate' };
}
