'use client';

import { useTranslations, useMessages } from 'next-intl';
import { Security } from '@/types/investment';
import { DensityLevel } from '@/hooks/useTableDensity';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { withCurrencyCode } from '@/lib/format';
import { isGicSecurityType } from '@/lib/term-deposit';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import type { RowAction } from '@/components/ui/row-actions/rowAction';
import { ACTION_LABEL_KEYS } from '@/components/securities/detail/bond-labels';

/**
 * The pieces of a securities row that BOTH layouts draw -- the tier table's
 * cells and, on a phone at Normal density, the wrapped card.
 *
 * They live here rather than being copied into the card branch because each one
 * is a DECISION rather than a label: which of a type's two label lengths a
 * density gets, whether a provider is the user's default or a per-security
 * override, what an unpriced position renders as. A layout mode may not
 * re-decide any of those, so there is one implementation and two callers.
 *
 * What is NOT here is anything carrying a `ui-conventions` shrink-only
 * fingerprint -- the favourite star's hand-written row-hover pair, the status
 * pill's rounded-full trio, the table's divide string. Those baselines are
 * recorded against `SecurityList.tsx`, and moving one into a new file would
 * fail the guard rather than shrink the baseline; they stay put and are shared
 * as components declared there.
 */

interface SecurityActionLabels {
  edit: string;
  activate: string;
  deactivate: string;
  delete: string;
}

interface SecurityActionHandlers {
  onEdit: (security: Security) => void;
  onToggleActive: (security: Security) => void;
  onDelete?: (security: Security) => void;
}

/**
 * Builds the standard row actions for a security. Shared by the desktop
 * `RowActions` cell and the mobile `RowActionSheet`.
 */
export function buildSecurityActions(
  security: Security,
  hasHoldings: boolean,
  hasTransactions: boolean,
  labels: SecurityActionLabels,
  handlers: SecurityActionHandlers,
): RowAction[] {
  const canDelete = !hasHoldings && !hasTransactions;
  return [
    {
      key: 'edit',
      label: labels.edit,
      icon: 'edit',
      tone: 'primary',
      onClick: () => handlers.onEdit(security),
    },
    security.isActive
      ? {
          key: 'toggle',
          label: labels.deactivate,
          icon: 'deactivate',
          tone: 'warning',
          onClick: () => handlers.onToggleActive(security),
          hidden: hasHoldings,
        }
      : {
          key: 'toggle',
          label: labels.activate,
          icon: 'activate',
          tone: 'success',
          onClick: () => handlers.onToggleActive(security),
          // Never hidden: an inactive security can come to hold shares again
          // (a transaction edited or deleted after it was deactivated), and
          // activating it is the way out (#2323).
        },
    {
      key: 'delete',
      label: labels.delete,
      icon: 'delete',
      tone: 'delete',
      destructive: true,
      onClick: () => handlers.onDelete?.(security),
      hidden: !canDelete || !handlers.onDelete,
    },
  ];
}

export type SecuritySortField =
  | 'symbol'
  | 'name'
  | 'type'
  | 'shares'
  | 'value'
  | 'isin'
  | 'exchange'
  | 'currency'
  | 'provider'
  | 'source';

/**
 * Every field this list sorts by, with its position in the tier header's own
 * order. The phone's slim control header renders them all (ISIN only while its column is shown): the chosen field is
 * persisted (`monize-securities-sort-field`, set on the Securities page) and
 * five of the ten columns are invisible at phone width (Exchange and Currency
 * below `sm`, Provider and Source below `md`, ISIN below `lg`), so a header offering fewer would
 * strand a phone on a sort order it can neither see nor undo. Favourite, Status
 * and Actions are absent because the tier header offers no sort control for
 * them -- the favourite column's header is an `sr-only` label, not a button.
 *
 * It is a `Record` keyed by the union rather than a hand-written array because
 * the slim `<th>` announces a direction UNCONDITIONALLY, and that is only
 * honest while the buttons name every field the list can be sorted by. Here the
 * compiler holds that: an eleventh sort field is a type error until it is given a
 * position, and the derived list cannot omit one. `as const satisfies
 * ReadonlyArray<SecuritySortField>` would have accepted a proper subset --
 * leaving "sorted ascending" announced over unsorted glyphs.
 */
export const SORT_FIELD_ORDER: Record<SecuritySortField, number> = {
  symbol: 0,
  name: 1,
  type: 2,
  shares: 3,
  value: 4,
  isin: 5,
  exchange: 6,
  currency: 7,
  provider: 8,
  source: 9,
};

export const SORT_FIELDS: readonly SecuritySortField[] = (
  Object.keys(SORT_FIELD_ORDER) as SecuritySortField[]
).sort((a, b) => SORT_FIELD_ORDER[a] - SORT_FIELD_ORDER[b]);

type PriceSourceTranslator = {
  (key: 'form.providers.bond_engine'): string;
  (key: 'priceSourceConverted', values: { provider: string }): string;
};

/**
 * The provider behind a price the server converted from another currency: it
 * stores those as the provider's own source with an `_fx` suffix.
 */
function convertedSourceProvider(source: string | null | undefined): string | null {
  return source?.endsWith('_fx') ? source.slice(0, -'_fx'.length) : null;
}

/**
 * Format a security_prices.source value into a short human label. The bond
 * engine's accrual rows have a translated name, so the 'securities' translator
 * is passed in; the rest are provider names and short codes that read the same
 * in every language.
 */
export function formatPriceSource(
  source: string | null | undefined,
  t: PriceSourceTranslator,
): string {
  if (!source) return '';
  const provider = convertedSourceProvider(source);
  if (provider) return t('priceSourceConverted', { provider: formatPriceSource(provider, t) });
  switch (source) {
    case 'bond_engine': return t('form.providers.bond_engine');
    case 'yahoo_finance': return 'Yahoo';
    case 'msn_finance': return 'MSN';
    case 'lse': return 'LSE';
    case 'deutsche_boerse': return 'Deutsche Börse';
    case 'html_table': return 'Web';
    case 'manual': return 'Manual';
    default: return isTransactionPriceSource(source) ? 'Txn' : source;
  }
}

/**
 * Whether a price row was derived from a trade: the backend stores such a row
 * with its action, lower-cased, as the source (`TRANSACTION_SOURCES`), and the
 * refinements (a short sale, a cover, a redemption) are trades too.
 */
const TRANSACTION_PRICE_SOURCES: ReadonlySet<string> = new Set(
  Object.keys(ACTION_LABEL_KEYS).map((action) => action.toLowerCase()),
);

export function isTransactionPriceSource(source: string | null | undefined): boolean {
  return !!source && TRANSACTION_PRICE_SOURCES.has(source);
}

export function priceSourceBadgeClass(source: string | null | undefined): string {
  const provider = convertedSourceProvider(source);
  if (provider) return priceSourceBadgeClass(provider);
  switch (source) {
    case 'yahoo_finance':
      return 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300';
    case 'msn_finance':
      return 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300';
    case 'lse':
      return 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300';
    case 'deutsche_boerse':
      return 'bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300';
    case 'html_table':
      return 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300';
    case 'manual':
      return 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300';
    default:
      return isTransactionPriceSource(source)
        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300'
        : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300';
  }
}

/**
 * The Type column's text, in both layouts.
 *
 * The decision it carries is which of the catalog's two label lengths a density
 * gets: a dense row takes the abbreviated form because the full words do not fit
 * that row height. The card only ever renders at Normal, so it takes the long
 * form -- but it asks the same function rather than assuming, so a change to the
 * rule reaches both. A security with no type shows "-", which is an absent
 * classification rather than an unknown figure.
 */
export function SecurityTypeText({
  security,
  density,
}: {
  security: Security;
  density: DensityLevel;
}) {
  const messages = useMessages();
  const typeLabelsMap = ((messages as Record<string, any>)?.securities?.typeLabels ?? {}) as Record<string, string>;
  const getTypeLabel = (type: string, short: boolean): string => {
    const key = short ? `${type}_short` : type;
    return typeLabelsMap[key] ?? type;
  };
  return (
    <span className="text-sm text-gray-500 dark:text-gray-400">
      {security.securityType ? getTypeLabel(security.securityType, density === 'dense') : '-'}
    </span>
  );
}

/**
 * What the position is worth: shares times the latest close, in the security's
 * own currency (never converted, so the code is appended whenever that is not
 * the reader's).
 *
 * The branch is the reason this is shared: a held position with no usable price
 * is UNKNOWN, drawn as `UnknownAmount`, never as a zero and never as a blank --
 * see `securityPositionValue`. Zero shares really is zero and prints as money.
 * Both layouts read this one component, so a card can neither invent a figure
 * the table withholds nor withhold one it shows.
 */
export function SecurityValueFigure({
  value,
  currencyCode,
  defaultCurrency,
  unknownClassName,
}: {
  value: number | null;
  currencyCode: string;
  defaultCurrency: string;
  unknownClassName?: string;
}) {
  const t = useTranslations('securities');
  const { formatCurrency } = useNumberFormat();
  if (value === null) {
    return <UnknownAmount reason="noPrice" className={unknownClassName} />;
  }
  return (
    <span
      className="text-sm text-gray-900 dark:text-gray-100"
      title={t('list.columnTitles.value')}
    >
      {withCurrencyCode(formatCurrency(value, currencyCode), currencyCode, defaultCurrency)}
    </span>
  );
}

/**
 * The quote provider in force for this security, in both layouts.
 *
 * Two facts, not one: which provider will be asked, and whether that is a
 * per-security override or the user's default inherited. The italic, faded
 * treatment and the tooltip are how the second is stated, so they travel with
 * the first.
 */
export function SecurityProviderBadge({
  security,
  defaultQuoteProvider,
}: {
  security: Security;
  defaultQuoteProvider: 'yahoo' | 'msn' | 'lse' | 'deutsche_boerse';
}) {
  const t = useTranslations('securities');
  // A bond-linked security is priced from its issue terms; no quote provider
  // is ever asked, so neither an override nor the inherited default is shown.
  if (security.bondProgramId) {
    return (
      <span
        className="inline-flex items-center rounded text-xs font-medium px-2 py-0.5 bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
      >
        {formatPriceSource('bond_engine', t)}
      </span>
    );
  }
  // Nor is one asked for a GIC (INV-GIC-003).
  if (isGicSecurityType(security.securityType)) {
    return <span className="text-sm text-gray-400 dark:text-gray-500">-</span>;
  }
  const effective = security.quoteProvider ?? defaultQuoteProvider;
  const isOverride = !!security.quoteProvider;
  const baseClass = PROVIDER_BADGE_CLASS[effective] ?? PROVIDER_BADGE_CLASS.yahoo;
  const provider = t(`form.providers.${effective}`);
  // Whether the provider is this security's own or the preference's default is
  // written on the badge, not left to a hover-only title a phone never shows.
  return (
    <span
      className={`inline-flex items-center rounded text-xs font-medium px-2 py-0.5 ${baseClass} ${
        isOverride ? '' : 'italic opacity-70'
      }`}
    >
      {isOverride ? provider : t('list.providerInherited', { provider })}
    </span>
  );
}

/** Badge colours per quote provider, shared by the provider badge. */
const PROVIDER_BADGE_CLASS: Record<string, string> = {
  yahoo: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  msn: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
  lse: 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300',
  deutsche_boerse:
    'bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300',
  html_table: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300',
};

/**
 * Where the most recent price came from, in both layouts. A security that has
 * never been priced has no source to state and shows "-".
 */
export function SecurityPriceSourceBadge({ security }: { security: Security }) {
  const t = useTranslations('securities');
  if (!security.lastPriceSource) {
    return <span className="text-sm text-gray-400 dark:text-gray-500">-</span>;
  }
  const label = formatPriceSource(security.lastPriceSource, t);
  return (
    <span
      className={`inline-flex items-center rounded text-xs font-medium px-2 py-0.5 ${priceSourceBadgeClass(security.lastPriceSource)}`}
    >
      {label}
    </span>
  );
}

/**
 * The tag chips under a security's name, in both layouts. The colour is the
 * user's own choice on the tag, so it is an inline style rather than a theme
 * token -- never theme a user-chosen entity colour.
 */
export function SecurityTagChips({ security }: { security: Security }) {
  if (!security.tags || security.tags.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1 mt-1">
      {security.tags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium"
          style={{
            backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
            color: tag.color || '#6b7280',
          }}
        >
          {tag.name}
        </span>
      ))}
    </div>
  );
}

/**
 * The security's description under its name. Shown at Normal density only --
 * the card is a Normal-density layout, so it carries it too, from here rather
 * than from a copy that could stop agreeing about when it appears.
 */
export function SecurityDescription({
  security,
  density,
}: {
  security: Security;
  density: DensityLevel;
}) {
  if (density !== 'normal' || !security.description) return null;
  return (
    <p
      className="mt-1 text-xs text-gray-500 dark:text-gray-400 line-clamp-2 max-w-md"
      title={security.description}
    >
      {security.description}
    </p>
  );
}
