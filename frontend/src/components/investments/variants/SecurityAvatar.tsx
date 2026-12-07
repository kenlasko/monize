'use client';

/**
 * The security's initial on a round disc, as Pebble's payee avatar draws a
 * payee's: `md` in a brokerage row, `lg` at the head of its sidebar.
 */
export function SecurityAvatar({
  symbol,
  size = 'md',
  onInk = false,
}: {
  symbol: string | undefined;
  size?: 'md' | 'lg';
  /** The disc sits on the selected row's inked fill, so it takes the row's opposite tone. */
  onInk?: boolean;
}) {
  const dim = size === 'lg' ? 'h-13 w-13 text-xl' : 'h-9 w-9 text-sm';
  const tone = onInk
    ? 'bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-gray-50'
    : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100';
  return (
    <span
      aria-hidden="true"
      className={`${dim} shrink-0 rounded-full flex items-center justify-center font-bold ${tone}`}
    >
      {(symbol ?? '-').trim().charAt(0).toUpperCase() || '-'}
    </span>
  );
}
