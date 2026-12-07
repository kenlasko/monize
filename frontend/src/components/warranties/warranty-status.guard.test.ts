import { describe, it, expect } from 'vitest';
import { blankComments } from '@/test/blank-comments';

/**
 * WTY-002 (`docs/specs/warranty-tracker.md` section 5, INV-WTY-002): every
 * warranty status a surface prints is the server's, from `warrantyStatus` in
 * `backend/src/warranties/warranty-status.util.ts`. Every view carries the
 * server's `today`, `status` and `daysLeft`, so a surface has no reason to
 * know what day it is or to compare a warranty's expiry with it.
 *
 * The unit tests pin what the badge, the list and the widget print; they do
 * not stop a surface that compares `expiresOn` with today to pick a colour or
 * a sort group, which reads as a harmless convenience and is a second status
 * function on a third calendar. So this scans every warranty surface for the
 * ingredients of one: a comparison of `expiresOn` or of a `today`, a `Date`
 * built from the clock or a string, a read of today, and a date library.
 */
const sources = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

/**
 * The warranty surfaces: every component or page file named for a warranty
 * (the warranties directory, the warranty pages, the dashboard widget, the
 * transaction and shared-expense surfaces that show one), tests excluded.
 * `lib/warranties.ts` is not a surface: its form helpers turn a term into a
 * date and compare two input dates, and decide no status.
 */
function scannedEntries(): [string, string][] {
  return Object.entries(sources)
    .filter(
      ([path]) =>
        (path.startsWith('/src/components/warranties/') ||
          path.startsWith('/src/app/warranties/') ||
          (path.startsWith('/src/components/') && /warrant/i.test(path.split('/').pop() ?? ''))) &&
        !/\.test\.tsx?$/.test(path),
    )
    .sort(([a], [b]) => a.localeCompare(b));
}

/** Calls that compare dates, read the clock, or turn a date into a relative phrase. */
const DATE_FUNCTIONS = [
  'isBefore',
  'isAfter',
  'isEqual',
  'isSameDay',
  'isPast',
  'isFuture',
  'isToday',
  'isWithinInterval',
  'compareAsc',
  'compareDesc',
  'differenceInDays',
  'differenceInCalendarDays',
  'daysBetween',
  'daysUntil',
  'startOfToday',
  'endOfToday',
  'startOfDay',
  'formatDistance',
  'formatDistanceToNow',
  'formatRelative',
  'dayjs',
  'moment',
] as const;

/** The client's reads of today; a surface has the server's `Warranty.today` instead. */
const TODAY_READS = [
  'useFinancialToday',
  'financialTodayYmd',
  'getLocalDateString',
  'getDateStringInTimezone',
] as const;

const BANS: ReadonlyArray<{ pattern: RegExp; what: string }> = [
  { pattern: /\bnew\s+(?:(?:globalThis|window|self)\s*\.\s*)?Date\b/, what: 'builds a Date' },
  { pattern: /(?<![\w$.])Date\s*\(/, what: 'reads the clock' },
  { pattern: /\b(?:globalThis|window|self)\s*\.\s*Date\b/, what: 'reaches Date' },
  { pattern: /\bDate\s*\.\s*(?:now|parse|UTC)\s*\(/, what: 'reads the clock or parses a date' },
  { pattern: /\bTemporal\s*\.\s*Now\b/, what: 'reads the clock' },
  { pattern: new RegExp(String.raw`\b(?:${TODAY_READS.join('|')})\b`), what: 'reads today (the server sends Warranty.today)' },
  { pattern: /from\s+['"](?:date-fns|dayjs|moment|luxon)(?:\/[^'"]*)?['"]/, what: 'imports a date library' },
  { pattern: new RegExp(String.raw`\b(?:${DATE_FUNCTIONS.join('|')})\s*\(`), what: 'compares dates' },
  {
    pattern: /\bexpiresOn\s*\??\.\s*localeCompare\s*\(|\blocaleCompare\s*\([^)]*\bexpiresOn\b/,
    what: 'compares expiresOn',
  },
];

/** What makes an operand a warranty date: `expiresOn` read as a value, or any `today`. */
const DATED_OPERAND = /(?<!['"`])\bexpiresOn\b(?!['"`])|today/i;

/** An operand an equality may be checked against: presence, never a date. */
const PRESENCE_LITERAL = /^\s*(?:null|undefined|''|""|``)\s*$/;

/**
 * The operand of the comparison operator at `[start, end)`, walking out to
 * the nearest expression boundary at bracket depth zero: `;`, `,`, `=`, `{`,
 * `}`, `<`, `>`, `&&`, `||`, a ternary `?` or `:`, a line break, or an
 * unmatched bracket. `??` and `?.` are inside an operand.
 */
function operand(code: string, start: number, end: number, direction: -1 | 1): string {
  const opens = direction === -1 ? ')]' : '([';
  const closes = direction === -1 ? '([' : ')]';
  let depth = 0;
  let i = direction === -1 ? start - 1 : end;
  const inBounds = (k: number) => (direction === -1 ? k >= 0 : k < code.length);
  for (; inBounds(i); i += direction) {
    const c = code[i];
    if (opens.includes(c)) {
      depth++;
      continue;
    }
    if (closes.includes(c)) {
      if (depth === 0) break;
      depth--;
      continue;
    }
    if (depth > 0) continue;
    if (';,={}&|:<>\n'.includes(c)) break;
    if (c === '?') {
      if (code[i + 1] === '.') continue;
      if ((direction === -1 ? code[i - 1] : code[i + 1]) === '?') {
        i += direction;
        continue;
      }
      break;
    }
  }
  return direction === -1 ? code.slice(i + 1, start) : code.slice(end, i);
}

/**
 * A relational (`<`, `<=`, `>`, `>=`) or equality (`===`, `!==`, `==`,
 * `!=`) comparison with a warranty date on either side. A JSX tag or a
 * generic has no left operand, and an arrow's `>` is not an operator. An
 * equality against null, undefined or an empty string, or a `typeof` check,
 * asks whether the field is present, not what day it is.
 */
function dateComparisons(code: string): string[] {
  const found: string[] = [];
  for (const m of code.matchAll(/[!=]==?|<=?|>=?/g)) {
    const start = m.index ?? 0;
    const op = m[0];
    const end = start + op.length;
    if (op === '>' && code[start - 1] === '=') continue;
    if (/^[<>]/.test(op) && (code[start - 1] === op[0] || code[end] === op[0])) continue;
    if (op.startsWith('=') && code[start - 1] && '=!<>'.includes(code[start - 1])) continue;
    const left = operand(code, start, end, -1);
    const right = operand(code, start, end, 1);
    if (left.trim() === '' || /^\s*\/?\s*$/.test(left)) continue;
    if (!DATED_OPERAND.test(left) && !DATED_OPERAND.test(right)) continue;
    if (/[!=]=/.test(op)) {
      if (PRESENCE_LITERAL.test(left) || PRESENCE_LITERAL.test(right)) continue;
      if (/^\s*typeof\b/.test(left)) continue;
    }
    if (/^[<>]/.test(op) && /^\s*[A-Z]\w*\s*$/.test(left) && !DATED_OPERAND.test(left)) {
      // `Pick<...>`, `Record<...>`: a generic's type name, not a value.
      continue;
    }
    found.push(`${left.trim()} ${op} ${right.trim()}`);
  }
  return found;
}

/** The WTY-002 offences in one source, comments blanked. */
function warrantyDateOffences(source: string): string[] {
  const code = blankComments(source);
  return [
    ...BANS.filter(({ pattern }) => pattern.test(code)).map(({ what }) => what),
    ...dateComparisons(code).map((c) => `compares a warranty date: ${c}`),
  ];
}

describe('WTY-002: warranty surfaces print the server status and compare no dates', () => {
  it('scans the files it claims to', () => {
    const paths = scannedEntries().map(([path]) => path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/src/components/dashboard/WarrantiesExpiringWidget.tsx',
        '/src/components/warranties/WarrantyStatusBadge.tsx',
        '/src/components/warranties/WarrantyList.tsx',
        '/src/components/warranties/WarrantyDetailCard.tsx',
        '/src/components/warranties/WarrantyForm.tsx',
        '/src/app/warranties/page.tsx',
        '/src/app/warranties/[id]/page.tsx',
        '/src/components/transactions/TransactionWarrantiesLine.tsx',
        '/src/components/transactions/WarrantyBadge.tsx',
        '/src/components/shared-expenses/SharedWarrantyPicker.tsx',
      ]),
    );
  });

  it('finds every warranty surface clean', () => {
    const offenders = scannedEntries()
      .map(([path, source]) => [path, warrantyDateOffences(source)] as const)
      .filter(([, offences]) => offences.length > 0)
      .map(([path, offences]) => `${path}: ${offences.join('; ')}`);
    expect(
      offenders,
      "WTY-002: print the server's status and daysLeft (WarrantyStatusBadge) and " +
        'start a date from Warranty.today; never compare expiresOn or today, or read the clock, here',
    ).toEqual([]);
  });

  it.each([
    ['const now = new Date();'],
    ['const d = new Date(warranty.expiresOn);'],
    ['const d = new globalThis.Date();'],
    ['const s = Date();'],
    ['const D = window.Date;'],
    ['const ms = Date.now();'],
    ['const t = Date.parse(warranty.expiresOn);'],
    ['const t = Date.UTC(2026, 0, 1);'],
    ['const t = Temporal.Now.plainDateISO();'],
    ['import { parseISO } from "date-fns";'],
    ["import dayjs from 'dayjs';"],
    ...TODAY_READS.map((name) => [`const today = ${name}();`]),
    ...DATE_FUNCTIONS.map((name) => [`const x = ${name}(a, b);`]),
    // Comparisons of expiresOn, however the operands are spelled.
    ['const expired = warranty.expiresOn < cutoff;'],
    ['const expired = w.expiresOn<=cutoff;'],
    ['const live = cutoff > warranty.expiresOn;'],
    ['const live = cutoff >= w?.expiresOn!;'],
    ["rows.sort((a, b) => ((a.expiresOn ?? '') < (b.expiresOn ?? '') ? -1 : 1));"],
    ['const late = String(a.expiresOn) < String(b.expiresOn);'],
    ["const late = w['expiresOn'] < today;"],
    ['rows.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));'],
    ['rows.sort((a, b) => b.expiresOn?.localeCompare(a.expiresOn ?? ""));'],
    ['rows.sort((a, b) => key.localeCompare(a.expiresOn));'],
    ['const isToday = warranty.expiresOn === today;'],
    ["const isToday = warranty.expiresOn === '2026-01-01';"],
    ['const isToday = today === (warranty.expiresOn);'],
    ['const differs = warranty.expiresOn !== props.today;'],
    ['const nullish = warranty.expiresOn === nullDate;'],
    // An alias of expiresOn still meets a today.
    ['const { expiresOn: end, today } = warranty;\nconst expired = end < today;'],
    ['const exp = w.expiresOn;\nif (exp <= w.today) mark();'],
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
    ["const ok = typeof warranty.expiresOn === 'string';"],
    ['{warranty.expiresOn && (<span>{formatDate(warranty.expiresOn)}</span>)}'],
    ["const expiry: Pick<CreateWarrantyData, 'expiresOn' | 'isLifetime'> = x;"],
    ['const pick = rows.map((w) => w.expiresOn);'],
    ["const SORT: Record<string, 'asc' | 'desc'> = { expiresOn: 'asc' };"],
    ['<SortHeader field="expiresOn">{sortLabels.expiresOn}</SortHeader>'],
    ['<WarrantyClaimList warrantyId={warranty.id} today={warranty.today} onChanged={reload} />'],
    ['claimDate: claim?.claimDate ?? today,'],
    ["exportWarrantiesCsv(rows, today ? `warranties-${today}` : 'warranties');"],
    ['if (data.resolvedOn < data.claimDate) addIssue();'],
    ['const [rows, setRows] = useState<Warranty[] | null>(null);'],
    ['const shown = rows.length > 0 && count >= 2;'],
    ['// new Date() and expiresOn < today are never written here'],
    ['/* useFinancialToday() */'],
  ])('accepts what a surface may do: %s', (allowed) => {
    expect(warrantyDateOffences(`${allowed}\nexport const x = 1;\n`)).toEqual([]);
  });
});
