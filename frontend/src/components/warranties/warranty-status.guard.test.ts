import { describe, it, expect } from 'vitest';
import { blankComments } from '@/test/blank-comments';

/**
 * WTY-002 (`docs/specs/warranty-tracker.md` section 5, INV-WTY-002): every
 * warranty status a surface prints is the server's, from `warrantyStatus` in
 * `backend/src/warranties/warranty-status.util.ts`. Every view carries the
 * server's `today`, `status` and `daysLeft`, so a component has no reason to
 * know what day it is or to compare a warranty's expiry with it.
 *
 * The unit tests pin what the badge, the list and the widget print; they do
 * not stop a component that compares `expiresOn` with today to pick a colour
 * or a sort group, which reads as a harmless convenience and is a second
 * status function on a third calendar. So this scans the warranty components
 * and the dashboard widget for the three ingredients of one: a comparison of
 * `expiresOn`, a `Date` built from the clock or a string, and a read of
 * today.
 */
const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

const WIDGET = '/src/components/dashboard/WarrantiesExpiringWidget.tsx';

/** The warranty components and the widget, tests excluded. */
function scannedEntries(): [string, string][] {
  return Object.entries(sources)
    .filter(
      ([path]) =>
        (path.startsWith('/src/components/warranties/') || path === WIDGET) &&
        !/\.test\.tsx?$/.test(path),
    )
    .sort(([a], [b]) => a.localeCompare(b));
}

/** An operand that is a value reference: an identifier chain, optional chaining and non-null included. */
const OPERAND = String.raw`[\w$.?!]*`;

/** Literals `expiresOn` may be checked against: present or not, never a date. */
const ABSENT_LITERAL = String.raw`(?:null|undefined|''|""|\`\`)`;

const BANS: ReadonlyArray<{ pattern: RegExp; what: string }> = [
  {
    pattern: /\bnew\s+Date\b/,
    what: 'builds a Date',
  },
  {
    pattern: /\bDate\s*\.\s*(?:now|parse|UTC)\s*\(/,
    what: 'reads the clock or parses a date',
  },
  {
    pattern:
      /\b(?:useFinancialToday|financialTodayYmd|getLocalDateString|getDateStringInTimezone)\b/,
    what: 'reads today (the server sends Warranty.today)',
  },
  {
    pattern:
      /\b(?:isBefore|isAfter|isEqual|isSameDay|isPast|isFuture|isToday|compareAsc|compareDesc|differenceIn\w+|daysBetween|daysUntil)\s*\(/,
    what: 'compares dates',
  },
  {
    // expiresOn < x, expiresOn >= x (an arrow `=>` is not an operand)
    pattern: /\bexpiresOn\s*(?:<=?|>=?)/,
    what: 'compares expiresOn',
  },
  {
    // x < expiresOn, x >= w.expiresOn
    pattern: new RegExp(String.raw`(?<![=<>])(?:<=?|>=?)\s*${OPERAND}\bexpiresOn\b`),
    what: 'compares expiresOn',
  },
  {
    pattern: new RegExp(
      String.raw`\bexpiresOn\s*\??\.\s*localeCompare\s*\(|\blocaleCompare\s*\(\s*${OPERAND}\bexpiresOn\b`,
    ),
    what: 'compares expiresOn',
  },
  {
    // expiresOn === today; a check for null, undefined or '' is presence, not a date
    pattern: new RegExp(String.raw`\bexpiresOn\s*[!=]==?\s*(?!${ABSENT_LITERAL}(?![\w$]))[\w$'"\`]`),
    what: 'compares expiresOn',
  },
  {
    // today === expiresOn
    pattern: new RegExp(
      String.raw`(?<![\w$'"\`])(?!${ABSENT_LITERAL}\s*[!=])[\w$)\]'"\`][\w$.?!)\]'"\`]*\s*[!=]==?\s*${OPERAND}\bexpiresOn\b`,
    ),
    what: 'compares expiresOn',
  },
];

/** The WTY-002 offences in one source, comments blanked. */
function warrantyDateOffences(source: string): string[] {
  const code = blankComments(source);
  return BANS.filter(({ pattern }) => pattern.test(code)).map(({ what }) => what);
}

describe('WTY-002: warranty components print the server status and compare no dates', () => {
  it('scans the files it claims to', () => {
    const paths = scannedEntries().map(([path]) => path);
    expect(paths).toEqual(
      expect.arrayContaining([
        WIDGET,
        '/src/components/warranties/WarrantyStatusBadge.tsx',
        '/src/components/warranties/WarrantyList.tsx',
        '/src/components/warranties/WarrantyDetailCard.tsx',
        '/src/components/warranties/WarrantyForm.tsx',
      ]),
    );
  });

  it('finds every warranty component and the widget clean', () => {
    const offenders = scannedEntries()
      .map(([path, source]) => [path, warrantyDateOffences(source)] as const)
      .filter(([, offences]) => offences.length > 0)
      .map(([path, offences]) => `${path}: ${offences.join('; ')}`);
    expect(
      offenders,
      'WTY-002: print the server\'s status and daysLeft (WarrantyStatusBadge) and ' +
        'start a date from Warranty.today; never compare expiresOn or read the clock here',
    ).toEqual([]);
  });

  it.each([
    ['const now = new Date();'],
    ['const d = new Date(warranty.expiresOn);'],
    ['const ms = Date.now();'],
    ['const t = Date.parse(warranty.expiresOn);'],
    ['const today = useFinancialToday();'],
    ['const today = financialTodayYmd(tz);'],
    ['const today = getLocalDateString();'],
    ['import { useFinancialToday } from "@/hooks/useFinancialToday";'],
    ['const late = isBefore(parseISO(w.expiresOn), start);'],
    ['const n = differenceInCalendarDays(a, b);'],
    ['const expired = warranty.expiresOn < today;'],
    ['const expired = w.expiresOn<=today;'],
    ['const live = today > warranty.expiresOn;'],
    ['const live = today >= w?.expiresOn!;'],
    ['rows.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));'],
    ['rows.sort((a, b) => b.expiresOn?.localeCompare(a.expiresOn ?? ""));'],
    ['rows.sort((a, b) => key.localeCompare(a.expiresOn));'],
    ['const isToday = warranty.expiresOn === today;'],
    ["const isToday = warranty.expiresOn === '2026-01-01';"],
    ['const isToday = today === warranty.expiresOn;'],
    ['const differs = warranty.expiresOn !== props.today;'],
    ['const nullish = warranty.expiresOn === nullDate;'],
  ])('trips on a planted offence: %s', (planted) => {
    // A negative control: a scan that cannot fail is not a guard.
    expect(warrantyDateOffences(`${planted}\nexport const x = 1;\n`)).not.toEqual([]);
  });

  it.each([
    ['const expires = warranty.isLifetime || warranty.expiresOn === null ? a : b;'],
    ["if (mode === 'date' && expiresOn === '' && computedEnd !== null) {}"],
    ['const absent = warranty.expiresOn == undefined;'],
    ['const set = null !== warranty.expiresOn;'],
    ["const blank = '' === warranty.expiresOn;"],
    ['{warranty.expiresOn && (<span>{formatDate(warranty.expiresOn)}</span>)}'],
    ["const expiry: Pick<CreateWarrantyData, 'expiresOn' | 'isLifetime'> = x;"],
    ['const pick = rows.map((w) => w.expiresOn);'],
    ["const SORT: Record<string, 'asc' | 'desc'> = { expiresOn: 'asc' };"],
    ['<SortHeader field="expiresOn">{sortLabels.expiresOn}</SortHeader>'],
    ['claimDate: claim?.claimDate ?? today,'],
    ['// new Date() and expiresOn < today are never written here'],
    ['/* useFinancialToday() */'],
  ])('accepts what a component may do: %s', (allowed) => {
    expect(warrantyDateOffences(`${allowed}\nexport const x = 1;\n`)).toEqual([]);
  });
});
