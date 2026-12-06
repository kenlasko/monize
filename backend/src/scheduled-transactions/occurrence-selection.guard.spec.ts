import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  findRepoRoot,
  gitListFiles,
  requireRepoRoot,
} from "../common/repo-tree.util";

/**
 * Occurrence selection is one decision, made in one place (issue #1247,
 * INV-OCCURRENCE-003).
 *
 * The first pass at #1247 centralized the *arithmetic* -- what a schedule costs
 * at today's rate -- and left every consumer to work out which occurrence was
 * due and which override governed it. They did not agree: the budget alert path
 * keyed the override lookup on `overrideDate` when the identity is
 * `originalDate` (so a moved occurrence silently read the template), the
 * Upcoming Bills report applied one schedule-level amount to every projected
 * occurrence, and AI/MCP reported the base for an occurrence the user had
 * re-priced. An import-presence scan cannot see any of that, which is why this
 * guard is about the *shapes* those mistakes take.
 *
 * Each allowlist entry below is a reviewed decision with a reason. Adding a file
 * to one is a deliberate act; the default is to go through
 * `ScheduledOccurrenceService`.
 */

const SRC_PREFIX = "backend/src/";

interface SourceFile {
  path: string;
  lines: string[];
}

function sourceFiles(): SourceFile[] {
  const root = requireRepoRoot(findRepoRoot(__dirname));
  // `--others --exclude-standard` as well as `--cached`: a guard that lists only
  // tracked files is blind to a brand-new one until it is staged, which is how a
  // scan goes green locally and red in CI on the same content.
  return gitListFiles(root, "--cached --others --exclude-standard")
    .filter(
      (f) =>
        f.startsWith(SRC_PREFIX) &&
        f.endsWith(".ts") &&
        !f.endsWith(".spec.ts"),
    )
    .map((f) => ({
      path: f.slice(SRC_PREFIX.length),
      lines: readFileSync(join(root, f), "utf8").split("\n"),
    }));
}

/** Comment-only lines, so the prose describing a rule cannot trip it. */
function isComment(line: string): boolean {
  const t = line.trim();
  return (
    t.startsWith("//") ||
    t.startsWith("*") ||
    t.startsWith("/*") ||
    t.startsWith("*/")
  );
}

/**
 * A read of the resolver's `base` member -- `resolved.base`, `r.base.amount`, or
 * an aliased `const b = resolved.base`.
 *
 * The lookbehind excludes a spread (`{ ...base }`), which is an unrelated local.
 * The previous matcher required `.base.amount` on ONE expression, so it could not
 * see `const amount = own ? own.effective : resolved.base` -- the only real base
 * read in the tree -- and every allowance it granted was dead.
 */
const BASE_READ = /(?<!\.)\.base\b/;

/**
 * A direction decision taken from a schedule's stored amount.
 *
 * Any identifier, not a fixed list of variable names: the alias is the whole
 * problem (`isIncome: (occurrence.amount ?? Number(b.amount)) > 0` slipped past a
 * matcher that alternated over `st|row|schedule`, and the closing paren of the
 * `??` expression slipped past the comparison half). Scoped to the resolver's
 * consumers, because a posted transfer leg's own `Number(tx.amount) < 0` is a
 * legitimate question about a row that has already happened.
 */
const STORED_SIGN = /Number\(\s*\w+\??\.amount\s*\)[\s)]*[<>]/;

/**
 * An override's amount defaulted to something other than "unknown":
 * `nextOverride?.amount ?? st.amount` (or `||`, `!.`, a `Number(...)` wrapper,
 * a bare `amount`, a literal `0`, a parenthesized or unary right-hand side),
 * `(nextOverride ?? st).amount`, and the ternary `nextOverride ?
 * nextOverride.amount : st.amount`. `?? null` is the correct answer and does
 * not match. Run over a whole file with comment lines blanked, so a fallback
 * that prettier wraps after `??` is still one match. Unlike the scans above
 * this one reads every source file, so a new surface that never imports the
 * resolver cannot write these shapes; a fallback spelled another way (an `if`
 * around two assignments) is outside what it checks.
 */
const OVERRIDE_FALLBACKS = [
  /[Oo]verride\w*[?!]?\.amount\s*\)?\s*(\?\?|\|\|)\s*[(+]*\s*(Number\(\s*)?(?!null\b|undefined\b)([A-Za-z_$][\w$]*([?!]?\.\w+)*\b|-?\d)/g,
  /\(\s*\w*[Oo]verride\w*\s*(\?\?|\|\|)\s*[\w$.]+\s*\)[?!]?\.amount\b/g,
  /\b(\w*[Oo]verride\w*)\s*\?\s*\1[?!]?\.amount\s*:\s*(?!null\b|undefined\b)[\w$(+-]/g,
];

/** `path:line` of every override fallback in `lines`, comment lines blanked. */
function overrideFallbacks(path: string, lines: string[]): string[] {
  const text = lines.map((l) => (isComment(l) ? "" : l)).join("\n");
  const found: string[] = [];
  for (const pattern of OVERRIDE_FALLBACKS) {
    for (const match of text.matchAll(pattern)) {
      const line = text.slice(0, match.index).split("\n").length;
      found.push(`${path}:${line}`);
    }
  }
  return found;
}

/**
 * The files that hold a resolved occurrence or the resolver's own result -- the
 * only ones these two scans are about. Scoping by import is what lets the
 * matchers be shape-based rather than name-based.
 */
function resolverConsumers(all: SourceFile[]): SourceFile[] {
  const IMPORTS_RESOLVER = /scheduled-(effective-amount|occurrence)\.service/;
  return all.filter((file) => file.lines.some((l) => IMPORTS_RESOLVER.test(l)));
}

/** Whether a loop opens within `window` lines above `index`. */
function insideLoop(lines: string[], index: number, window = 12): boolean {
  for (let i = Math.max(0, index - window); i < index; i += 1) {
    if (/\b(while|for)\s*\(/.test(lines[i])) return true;
  }
  return false;
}

describe("occurrence selection stays in one place", () => {
  const files = sourceFiles();

  it("finds the sources it is meant to scan", () => {
    // A guard that walks the tree with `git ls-files` cannot see an untracked
    // file, and an empty match set is indistinguishable from a clean one.
    expect(files.length).toBeGreaterThan(400);
    expect(files.map((f) => f.path)).toContain(
      "common/scheduled-occurrences.ts",
    );
    expect(files.map((f) => f.path)).toContain(
      "scheduled-transactions/scheduled-occurrence.service.ts",
    );
  });

  /**
   * A recurrence walked in a loop is an occurrence expansion, and there is one.
   * The two allowed sites do different jobs, and only the first one looks at
   * overrides or a window.
   */
  it("expands a recurrence in exactly one place", () => {
    const EXPANDERS = [
      // The one occurrence expander.
      "common/scheduled-occurrences.ts",
      // Rolls a single stale due date forward to the present during a Money
      // import. No window and no overrides: it answers "when is this bill next
      // due" for a row being created, not "which occurrences fall in a range".
      "import/mny/map/map-bills.ts",
      // `advancePaymentDates`: one date in, one date out -- the date N payments
      // after this one, which dates a loan's payoff and a mortgage's term end.
      // No window, no overrides, and no list of occurrences, so nothing here
      // can price one. It walks the shared engine on purpose: deriving the date
      // arithmetically is exactly how a second calendar gets written, which is
      // the defect this guard was built for rather than an instance of it.
      "accounts/payment-frequency.util.ts",
    ];

    const offenders: string[] = [];
    for (const file of files) {
      if (EXPANDERS.includes(file.path)) continue;
      file.lines.forEach((line, i) => {
        if (isComment(line)) return;
        if (!/calculateNextDueDate\s*\(|advanceByFrequency\s*\(/.test(line)) {
          return;
        }
        if (insideLoop(file.lines, i)) {
          offenders.push(`${file.path}:${i + 1}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });

  /**
   * Choosing which override governs an occurrence -- and therefore whether the
   * base amount applies -- happens in the occurrence service. `??` collapsing
   * "no override" with "override priced as unknown" is the specific mistake this
   * keeps out of new code.
   */
  it("selects an override in exactly one place", () => {
    const SELECTORS = [
      // Defines the key and files each override's answer under it.
      "scheduled-transactions/scheduled-effective-amount.service.ts",
      // The one selector: matches the occurrence's slot to its override.
      "scheduled-transactions/scheduled-occurrence.service.ts",
      // Decorates EVERY override in the list read model with its own effective
      // amount. It selects no occurrence -- the client's occurrence-level answer
      // comes from the occurrences endpoint.
      "scheduled-transactions/scheduled-transactions.service.ts",
    ];

    const offenders: string[] = [];
    for (const file of files) {
      if (SELECTORS.includes(file.path)) continue;
      file.lines.forEach((line, i) => {
        if (isComment(line)) return;
        if (/overrideEffectiveKey\s*\(/.test(line)) {
          offenders.push(`${file.path}:${i + 1}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });

  /**
   * `base` is the answer for "every occurrence with no override". A surface that
   * reports ONE occurrence must not read it: that is how AI/MCP, the budget and
   * the report each ended up quoting the template for an occurrence the user had
   * changed.
   */
  it("reads the resolver's base amount only where the base is the question", () => {
    // Counts, not a blanket exemption: `scheduled-transactions.service.ts` is
    // 4000 lines, and a file-level allowance would let a NEW occurrence-aware
    // method in it read the base freely. Shrink-only -- a lower number is a
    // migration, a higher one needs its own argument here.
    const ALLOWED_BASE_READS = new Map([
      // The one consumer that may: `own ? own.effective : resolved.base` is the
      // override-then-base precedence itself.
      ["scheduled-transactions/scheduled-occurrence.service.ts", 1],
      // findAll's schedule-level read model: `effectiveAmount`,
      // `effectiveAmountComplete`, `effectiveCurrencyCode` and
      // `effectiveDirectionAmount` on a schedule row are by definition the base,
      // and the row carries its overrides beside it. One read since issue
      // #2096: the four fields come from one `base`, which is the estimate
      // for an estimated schedule and the resolver's base otherwise.
      ["scheduled-transactions/scheduled-transactions.service.ts", 1],
    ]);

    const counts = new Map<string, number>();
    for (const file of resolverConsumers(files)) {
      file.lines.forEach((line) => {
        if (isComment(line)) return;
        if (BASE_READ.test(line)) {
          counts.set(file.path, (counts.get(file.path) ?? 0) + 1);
        }
      });
    }

    const offenders = [...counts.entries()]
      .filter(([path, count]) => count > (ALLOWED_BASE_READS.get(path) ?? 0))
      .map(([path, count]) => `${path}: ${count} base reads`);

    expect(offenders).toEqual([]);
    // Every allowance is live: a dead one is a guard that would not notice being
    // shrunk to zero, which is how `.base.amount` came to match nothing at all
    // while claiming to police the only real base read in the tree.
    for (const [path, allowed] of ALLOWED_BASE_READS) {
      expect({ path, reads: counts.get(path) ?? 0 }).toEqual({
        path,
        reads: allowed,
      });
    }
  });

  /**
   * The resolver is the arithmetic layer. A consumer holding schedule rows asks
   * the occurrence service, which asks the resolver once -- so a new
   * `resolveMany` call site is a new occurrence-selection decision and has to be
   * argued for here.
   */
  it("calls the effective-amount resolver only from declared places", () => {
    // Also counted, for the same reason as the base reads above.
    const ALLOWED_RESOLVER_CALLS = new Map([
      // `resolveOne` delegates to `resolveMany`.
      ["scheduled-transactions/scheduled-effective-amount.service.ts", 1],
      // The one consumer: prices the occurrences it has expanded.
      ["scheduled-transactions/scheduled-occurrence.service.ts", 1],
      // The schedule-level list read model (see above).
      ["scheduled-transactions/scheduled-transactions.service.ts", 1],
    ]);

    const counts = new Map<string, number>();
    for (const file of resolverConsumers(files)) {
      file.lines.forEach((line) => {
        if (isComment(line)) return;
        if (/\.(resolveMany|resolveOne)\s*\(/.test(line)) {
          counts.set(file.path, (counts.get(file.path) ?? 0) + 1);
        }
      });
    }

    const offenders = [...counts.entries()]
      .filter(
        ([path, count]) => count > (ALLOWED_RESOLVER_CALLS.get(path) ?? 0),
      )
      .map(([path, count]) => `${path}: ${count} resolver calls`);

    expect(offenders).toEqual([]);
  });

  /**
   * Direction is a question about the occurrence, so the sign comes from
   * `directionAmount` -- never from a schedule row's stored amount compared
   * against zero.
   *
   * "An exchange rate is positive, so it cannot flip a sign" was written in three
   * places and is false for a mixed-sign split parent, where only the investment
   * line re-prices: a parent stored at -200 posts +150 once that line moves, so
   * AI/MCP called a deposit a bill, the forecast called an inflow an expense, and
   * a budget filter keyed on the snapshot dropped the reverse case outright.
   */
  it("decides an occurrence's direction from the occurrence", () => {
    // The one place the fallback lives: `directionAmount` is defined as the
    // occurrence's amount when known and the snapshot's sign when not.
    const DECIDERS = ["scheduled-transactions/scheduled-occurrence.service.ts"];

    const offenders: string[] = [];
    for (const file of resolverConsumers(files)) {
      if (DECIDERS.includes(file.path)) continue;
      file.lines.forEach((line, i) => {
        if (isComment(line)) return;
        if (STORED_SIGN.test(line)) offenders.push(`${file.path}:${i + 1}`);
      });
    }

    expect(offenders).toEqual([]);
  });

  // Wider than the resolver's consumers: a file that imports the schedule
  // entity without the resolver can still read the snapshot's sign. A file that
  // reaches schedule rows only through raw SQL or a DTO is not selected.
  it("decides direction from the occurrence in every file that imports a schedule", () => {
    const DECIDERS = ["scheduled-transactions/scheduled-occurrence.service.ts"];
    // Counted, reviewed exceptions: a hit per line.
    const ALLOWED_STORED_SIGN = new Map([
      // `Number(override.amount) > 0` is the sign of a loan-managed override's
      // own principal line. The override IS the occurrence there, not the
      // schedule's snapshot.
      ["loan-installments/project-loan-occurrences.ts", 1],
    ]);
    const HOLDS_SCHEDULE =
      /scheduled-(effective-amount|occurrence)\.service|scheduled-transaction\.entity/;

    const counts = new Map<string, number>();
    for (const file of files) {
      if (DECIDERS.includes(file.path)) continue;
      if (!file.lines.some((l) => HOLDS_SCHEDULE.test(l))) continue;
      file.lines.forEach((line) => {
        if (isComment(line)) return;
        if (STORED_SIGN.test(line)) {
          counts.set(file.path, (counts.get(file.path) ?? 0) + 1);
        }
      });
    }

    const offenders = [...counts.entries()]
      .filter(([path, n]) => n > (ALLOWED_STORED_SIGN.get(path) ?? 0))
      .map(([path, n]) => `${path}: ${n} stored-sign reads`);
    expect(offenders).toEqual([]);
    for (const [path, allowed] of ALLOWED_STORED_SIGN) {
      expect({ path, reads: counts.get(path) ?? 0 }).toEqual({
        path,
        reads: allowed,
      });
    }
  });

  it("never defaults an override's amount to another row's amount", () => {
    const offenders = files.flatMap((file) =>
      overrideFallbacks(file.path, file.lines),
    );
    expect(offenders).toEqual([]);
  });

  /**
   * The candidate prefilter is an optimization over a semantic question, so it has
   * to be provably complete: it may narrow on the stored sign only while keeping
   * every shape whose sign something else can move.
   *
   * A base-only `st.amount < 0` gate dropped a +100 schedule whose next occurrence
   * was overridden to -250, and later a positive one whose override carried an
   * embedded investment split with no amount of its own. Both were invisible to a
   * test of the resolver, because the row never reached it.
   */
  it("keeps every shape whose direction is not the stored sign in the candidate read", () => {
    const source = files.find(
      (f) =>
        f.path === "scheduled-transactions/scheduled-occurrence.service.ts",
    );
    expect(source).toBeDefined();
    const body = source!.lines.filter((l) => !isComment(l)).join("\n");

    // The narrowing exists...
    expect(body).toContain("st.amount < 0");
    // ...and every escape from it is present: an FX-sensitive base, a base
    // investment split, and an override that carries either an amount or a shape.
    expect(body).toContain("st.isInvestment = true");
    expect(body).toContain("scheduled_transaction_splits");
    expect(body).toContain("scheduled_transaction_overrides ovr");
    expect(body).toContain("ovr.amount IS NOT NULL OR ovr.is_split = true");
    // And the direction itself is decided after pricing, never in the SQL.
    expect(body).toContain(
      "o.directionAmount === null || o.directionAmount < 0",
    );
  });

  /**
   * Direction has to be able to say "not derivable", or the implementation is
   * forced to invent an answer for a mixed-sign aggregate.
   */
  it("keeps the occurrence direction nullable", () => {
    const contract = files.find(
      (f) =>
        f.path === "scheduled-transactions/scheduled-occurrence.service.ts",
    );
    const arithmetic = files.find(
      (f) =>
        f.path ===
        "scheduled-transactions/scheduled-effective-amount.service.ts",
    );
    expect(contract!.lines.join("\n")).toContain(
      "directionAmount: number | null",
    );
    expect(arithmetic!.lines.join("\n")).toContain(
      "directionAmount: number | null",
    );
    // The fallback is conditional on the sign being provable -- an unconditional
    // `?? Number(row.amount)` is the shape this guards against.
    const body = contract!.lines.filter((l) => !isComment(l)).join("\n");
    expect(body).not.toMatch(/directionAmount:\s*\w+\.amount\s*\?\?/);
  });

  // The predicates themselves, pinned: a guard whose matcher quietly stopped
  // matching would report a clean tree for ever.
  describe("its own matchers", () => {
    it("recognises the shapes it bans", () => {
      const lines = [
        "    while (d <= horizon) {",
        "      const next = calculateNextDueDate(d, s.frequency);",
      ];
      expect(insideLoop(lines, 1)).toBe(true);
      expect(
        /overrideEffectiveKey\s*\(/.test(
          "resolved.overrides.get(overrideEffectiveKey(o))",
        ),
      ).toBe(true);
      expect(
        /\.base\.(amount|complete|currencyCode)\b/.test(
          "effective.get(r.id)!.base.amount",
        ),
      ).toBe(true);
      expect(
        /\.(resolveMany|resolveOne)\s*\(/.test(
          "await this.effectiveAmounts.resolveMany(userId, rows)",
        ),
      ).toBe(true);
      // The three shapes it actually caught, including the ALIASED one that the
      // old name-alternating matcher let through.
      expect(
        BASE_READ.test("const amount = own ? own.effective : resolved.base"),
      ).toBe(true);
      expect(BASE_READ.test("effectiveAmount: resolved.base.amount")).toBe(
        true,
      );
      expect(BASE_READ.test("const b = resolved.base; return b.amount")).toBe(
        true,
      );
      // A spread of an unrelated local is not a base read.
      expect(
        BASE_READ.test("previewRows.push({ ...base, error: reason })"),
      ).toBe(false);
      expect(
        STORED_SIGN.test('return Number(row.amount) < 0 ? "bill" : "d"'),
      ).toBe(true);
      expect(STORED_SIGN.test("const isIncome = Number(st.amount) > 0")).toBe(
        true,
      );
      expect(
        STORED_SIGN.test(
          "isIncome: (occurrence.amount ?? Number(b.amount)) > 0",
        ),
      ).toBe(true);
      // And the shapes that are the correct answer, so it does not ban them.
      expect(STORED_SIGN.test("occurrence.directionAmount < 0")).toBe(false);
      expect(STORED_SIGN.test("roundMoney(Number(row.amount))")).toBe(false);
    });

    it("recognises an override-to-base fallback and not an unknown", () => {
      for (const bad of [
        "const a = nextOverride?.amount ?? st.amount;",
        "const a = nextOverride?.amount || st.amount;",
        "const a = Number(override.amount ?? schedule.amount);",
        "const a = override?.amount ?? Number(scheduled.amount);",
        "return nextOverride?.amount ?? amount;",
        "const due = Number(nextOverride?.amount ?? 0);",
        "const a = (nextOverride ?? st).amount;",
        "const amount =\n  nextOverride?.amount ??\n  schedule.amount;",
        "const a = nextOverride ? nextOverride.amount : st.amount;",
        "const a = nextOverride!.amount ?? st.amount;",
        "const a = Number(nextOverride?.amount) || Number(st.amount);",
        "const a = nextOverride?.amount ?? (st.amount);",
        "const a = nextOverride?.amount ?? +st.amount;",
        "const a = (nextOverride ?? this.schedule).amount;",
      ]) {
        expect(overrideFallbacks("x.ts", bad.split("\n"))).toHaveLength(1);
      }
      for (const ok of [
        "const a = storedOverride?.amount ?? null;",
        "const a = override.amount ?? null;",
        "amount: override.amount ?? null,",
        "const a = override?.amount ?? undefined;",
        "// never nextOverride?.amount ?? st.amount",
        "const a = override ? override.amount : null;",
        "const a = Number(override?.amount) ?? null;",
      ]) {
        expect(overrideFallbacks("x.ts", [ok])).toEqual([]);
      }
    });

    it("does not fire on the prose that describes them", () => {
      expect(isComment("   * `resolved.base` is the wrong member here")).toBe(
        true,
      );
      expect(isComment("// calculateNextDueDate in a while loop")).toBe(true);
      expect(isComment("const own = resolved.overrides.get(key);")).toBe(false);
    });

    it("does not fire on a single advance outside a loop", () => {
      const lines = [
        "  private advance(row: ScheduledTransaction): string {",
        "    return calculateNextDueDate(row.nextDueDate, row.frequency);",
      ];
      expect(insideLoop(lines, 1)).toBe(false);
    });
  });
});
