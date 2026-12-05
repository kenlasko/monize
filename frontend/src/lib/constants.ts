import { formatDate } from './utils';

export const PAGE_SIZE = 50;

/**
 * Rows to ask for when a screen wants a security's whole price history: the
 * detail page's chart, its Performance card and the price table all reason over
 * the complete series, so a page of prices would give them a partial answer that
 * still looks like a total.
 *
 * It is a cap rather than "everything" because the endpoint requires a limit.
 * ~40 years of daily closes fits, which is beyond any history a provider
 * backfills -- but a series longer than this is silently truncated, so a screen
 * that starts reporting a suspiciously short "all" range should look here first.
 */
export const SECURITY_PRICE_HISTORY_LIMIT = 9999;

/**
 * Client timeout for the reads that value a portfolio day by day over its whole
 * history: the portfolio summary (its since-inception return), the daily value
 * series, the period result and the period results batch, the breakdown.
 *
 * Their cost grows with the length of the history, not the size of the page: a
 * portfolio with decades of multi-currency transactions is thousands of valued
 * days, and the Investments page asks for several of these at once. The
 * client's 10 s default cut them off while the server was still answering
 * (issue #1888), so they get the same generous bound as the other long reads.
 */
export const PORTFOLIO_VALUATION_TIMEOUT_MS = 120_000;

/**
 * The most accounts `investments-twr-series?groupBy=account` accepts: the
 * backend's `TWR_SERIES_MAX_ACCOUNTS` (net-worth controller). One valuation per
 * account, so the server bounds the count and answers 400 over it;
 * `twr-series-limits.contract.test.ts` fails if the two drift apart.
 */
export const TWR_SERIES_MAX_ACCOUNTS = 25;

type DateFormatOption = { value: string; label: string };

/**
 * Date-format picker options. The pattern labels (YYYY-MM-DD, etc.) are format
 * codes shown verbatim; only the descriptive "browser" entry is translated.
 * `t` is the `common` namespace translator.
 */
export function getDateFormatOptions(
  t: (key: string, values?: Record<string, string | number>) => string,
  browserLocale?: string,
): DateFormatOption[] {
  // Preview the format 'browser' mode actually produces, using the same date
  // the pattern options show (2024-12-31) formatted with the effective locale
  // (e.g. "12/31/2024"). Mirrors formatDate's 'browser' branch.
  const sample = formatDate('2024-12-31', 'browser', browserLocale);
  return [
    { value: 'browser', label: t('dateFormat.browserAuto', { sample }) },
    { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD (2024-12-31)' },
    { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY (12/31/2024)' },
    { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY (31/12/2024)' },
    { value: 'DD-MMM-YYYY', label: 'DD-MMM-YYYY (31-Dec-2024)' },
  ];
}

/** Export picker options: the date formats plus a "Custom..." entry. */
export function getExportDateFormatOptions(
  t: (key: string, values?: Record<string, string | number>) => string,
  browserLocale?: string,
): DateFormatOption[] {
  return [
    ...getDateFormatOptions(t, browserLocale),
    { value: 'custom', label: t('dateFormat.custom') },
  ];
}

/**
 * The exchanges the security pickers offer. Mirrors the backend
 * `SECURITY_EXCHANGES` in `securities/security-enums.ts`, value for value and in
 * order; `constants.test.ts` fails when the two drift.
 */
export const EXCHANGE_OPTIONS = [
  // North America
  { value: 'NYSE', label: 'NYSE', subtitle: 'New York Stock Exchange (US)' },
  { value: 'NASDAQ', label: 'NASDAQ', subtitle: 'NASDAQ (US)' },
  { value: 'AMEX', label: 'AMEX', subtitle: 'American Stock Exchange (US)' },
  { value: 'ARCA', label: 'ARCA', subtitle: 'NYSE Arca (US)' },
  { value: 'BATS', label: 'BATS', subtitle: 'BATS Global Markets (US)' },
  { value: 'TSX', label: 'TSX', subtitle: 'Toronto Stock Exchange (Canada)' },
  { value: 'TSX-V', label: 'TSX-V', subtitle: 'TSX Venture Exchange (Canada)' },
  { value: 'CSE', label: 'CSE', subtitle: 'Canadian Securities Exchange (Canada)' },
  { value: 'NEO', label: 'NEO', subtitle: 'NEO Exchange (Canada)' },
  // Latin America (and Mexico)
  { value: 'BVMF', label: 'BVMF', subtitle: 'B3 (Brasil Bolsa Balcão) (Brazil)' },
  { value: 'BMV', label: 'BMV', subtitle: 'Bolsa Mexicana de Valores (Mexico)' },
  { value: 'BUE', label: 'BUE', subtitle: 'Bolsas y Mercados Argentinos (BYMA) (Argentina)' },
  { value: 'SGO', label: 'SGO', subtitle: 'Santiago Stock Exchange (Chile)' },
  // Europe
  { value: 'LSE', label: 'LSE', subtitle: 'London Stock Exchange (UK)' },
  { value: 'XETRA', label: 'XETRA', subtitle: 'XETRA (Germany)' },
  { value: 'Frankfurt', label: 'Frankfurt', subtitle: 'Frankfurt Stock Exchange (Germany)' },
  { value: 'Paris', label: 'Paris', subtitle: 'Euronext Paris (France)' },
  { value: 'AMS', label: 'AMS', subtitle: 'Euronext Amsterdam (Netherlands)' },
  { value: 'MIL', label: 'MIL', subtitle: 'Borsa Italiana (Italy)' },
  { value: 'STO', label: 'STO', subtitle: 'Stockholm Stock Exchange (Sweden)' },
  { value: 'SIX', label: 'SIX', subtitle: 'SIX Swiss Exchange (Switzerland)' },
  { value: 'BME', label: 'BME', subtitle: 'Bolsa de Madrid (Spain)' },
  { value: 'BRU', label: 'BRU', subtitle: 'Euronext Brussels (Belgium)' },
  { value: 'LIS', label: 'LIS', subtitle: 'Euronext Lisbon (Portugal)' },
  { value: 'DUB', label: 'DUB', subtitle: 'Euronext Dublin (Ireland)' },
  { value: 'OSL', label: 'OSL', subtitle: 'Oslo Børs (Norway)' },
  { value: 'CPH', label: 'CPH', subtitle: 'Nasdaq Copenhagen (Denmark)' },
  { value: 'HEL', label: 'HEL', subtitle: 'Nasdaq Helsinki (Finland)' },
  { value: 'VIE', label: 'VIE', subtitle: 'Wiener Börse (Vienna) (Austria)' },
  { value: 'WSE', label: 'WSE', subtitle: 'Warsaw Stock Exchange (GPW) (Poland)' },
  { value: 'IST', label: 'IST', subtitle: 'Borsa Istanbul (Turkey)' },
  { value: 'ATH', label: 'ATH', subtitle: 'Athens Stock Exchange (Greece)' },
  { value: 'PRA', label: 'PRA', subtitle: 'Prague Stock Exchange (Czech Republic)' },
  { value: 'BUD', label: 'BUD', subtitle: 'Budapest Stock Exchange (Hungary)' },
  // Asia-Pacific
  { value: 'Tokyo', label: 'Tokyo', subtitle: 'Tokyo Stock Exchange (Japan)' },
  { value: 'HKEX', label: 'HKEX', subtitle: 'Hong Kong Stock Exchange (Hong Kong)' },
  { value: 'SHA', label: 'SHA', subtitle: 'Shanghai Stock Exchange (China)' },
  { value: 'SHE', label: 'SHE', subtitle: 'Shenzhen Stock Exchange (China)' },
  { value: 'ASX', label: 'ASX', subtitle: 'Australian Securities Exchange (Australia)' },
  { value: 'KRX', label: 'KRX', subtitle: 'Korea Exchange (South Korea)' },
  { value: 'TAI', label: 'TAI', subtitle: 'Taiwan Stock Exchange (Taiwan)' },
  { value: 'SGX', label: 'SGX', subtitle: 'Singapore Exchange (Singapore)' },
  { value: 'BSE', label: 'BSE', subtitle: 'Bombay Stock Exchange (India)' },
  { value: 'NSE', label: 'NSE', subtitle: 'National Stock Exchange (India)' },
  { value: 'NZX', label: 'NZX', subtitle: 'New Zealand Exchange (New Zealand)' },
  { value: 'IDX', label: 'IDX', subtitle: 'Indonesia Stock Exchange (Indonesia)' },
  { value: 'KLS', label: 'KLS', subtitle: 'Bursa Malaysia (Malaysia)' },
  { value: 'SET', label: 'SET', subtitle: 'Stock Exchange of Thailand (Thailand)' },
  { value: 'KOSDAQ', label: 'KOSDAQ', subtitle: 'KOSDAQ (South Korea)' },
  { value: 'TWO', label: 'TWO', subtitle: 'Taipei Exchange (TPEx) (Taiwan)' },
  { value: 'HOSE', label: 'HOSE', subtitle: 'Ho Chi Minh City Stock Exchange (Vietnam)' },
  // Africa and the Middle East
  { value: 'JSE', label: 'JSE', subtitle: 'Johannesburg Stock Exchange (South Africa)' },
  { value: 'TASE', label: 'TASE', subtitle: 'Tel Aviv Stock Exchange (Israel)' },
  { value: 'TADAWUL', label: 'TADAWUL', subtitle: 'Saudi Exchange (Tadawul) (Saudi Arabia)' },
  { value: 'QSE', label: 'QSE', subtitle: 'Qatar Stock Exchange (Qatar)' },
  { value: 'DFM', label: 'DFM', subtitle: 'Dubai Financial Market (United Arab Emirates)' },
  { value: 'CAI', label: 'CAI', subtitle: 'Egyptian Exchange (EGX) (Egypt)' },
  // Cryptocurrency
  { value: 'CRYPTO', label: 'Crypto', subtitle: 'Cryptocurrency (Yahoo)' },
];

/**
 * Canonical country names for manual ETF/fund country allocations. Mirrors the
 * backend `COUNTRY_OPTIONS` in `securities/security-enums.ts` -- keep the two in
 * sync. Used by the AllocationEditor combobox; custom values are still allowed.
 */
export const COUNTRY_NAMES = [
  'United States',
  'Canada',
  'United Kingdom',
  'Germany',
  'France',
  'Switzerland',
  'Netherlands',
  'Italy',
  'Spain',
  'Sweden',
  'Norway',
  'Denmark',
  'Finland',
  'Belgium',
  'Austria',
  'Ireland',
  'Portugal',
  'Luxembourg',
  'Poland',
  'Greece',
  'Czech Republic',
  'Hungary',
  'Russia',
  'Turkey',
  'Japan',
  'China',
  'Hong Kong',
  'Taiwan',
  'South Korea',
  'India',
  'Australia',
  'New Zealand',
  'Singapore',
  'Malaysia',
  'Indonesia',
  'Thailand',
  'Philippines',
  'Vietnam',
  'Pakistan',
  'Israel',
  'Saudi Arabia',
  'United Arab Emirates',
  'Qatar',
  'Kuwait',
  'South Africa',
  'Egypt',
  'Nigeria',
  'Kenya',
  'Morocco',
  'Brazil',
  'Mexico',
  'Argentina',
  'Chile',
  'Colombia',
  'Peru',
] as const;

/** Combobox-ready options for the manual country allocation editor. */
export const COUNTRY_OPTIONS = COUNTRY_NAMES.map((name) => ({
  value: name,
  label: name,
}));
