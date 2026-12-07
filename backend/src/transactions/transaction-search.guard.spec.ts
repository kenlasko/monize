import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const SRC_ROOT = join(__dirname, "..");

/**
 * INV-SEARCH-001: every surface that takes a transaction search string reads
 * it through one parser and one clause builder, and escapes it exactly once.
 *
 * Before the search syntax (docs/specs/advanced-search.md) five call
 * sites each escaped the string, wrapped it in `%...%` and bound three
 * parameters by hand, and the LLM totals path escaped it a second time, so a
 * search holding `%` gave the assistant totals that disagreed with its own
 * rows. The door is `applyTransactionSearch` (or its two halves,
 * `resolveTransactionSearch` and `applyParsedSearch`); the parser and the
 * builder are imported only by the door and by their own files.
 */

/** Files that may import the parser or the builder. */
const DOOR = new Set([
  "transactions/apply-transaction-search.ts",
  "transactions/transaction-search.util.ts",
  "transactions/transaction-search-query.util.ts",
]);

const BUILDER_IMPORT =
  /\b(?:parseTransactionSearch|buildTransactionSearchWhere|parseInvestmentSearch|buildInvestmentSearchWhere)\b/;

/** A string literal with nothing interpolated into it. */
const PLAIN_LITERAL = String.raw`(?:'[^'\n]*'|"[^"\n]*"|` + "`[^`$\\n]*`)";

/** A quoted `%`, alone. */
const PERCENT = String.raw`(['"` + "`])%\\1";

/**
 * A hand-built LIKE pattern: a `%` wrapped around a non-literal, in every
 * spelling a query parameter or a SQL fragment takes. Outside the door no
 * file in the scanned modules builds one; the builder binds its own through
 * containsLikePattern.
 */
const HAND_PATTERNS: readonly RegExp[] = [
  // `%${q}%`, `%${q}`, `${q}%`: a % that opens or closes a template beside
  // an interpolation (a label such as `${pct}% of total` is not a pattern)
  /`%\$\{|\}%`|%\$\{/,
  // '%' + q, '%' + `${q}`, q + '%' (the other operand not a plain literal)
  new RegExp(String.raw`${PERCENT}\s*\+(?!\s*${PLAIN_LITERAL})`),
  new RegExp(String.raw`(?<!${PLAIN_LITERAL}\s*)\+\s*` + PERCENT),
  // '%'.concat(q), q.concat('%'), CONCAT(LOWER(:q), '%')
  new RegExp(String.raw`${PERCENT}\s*\.\s*concat\s*\(`),
  new RegExp(String.raw`\bconcat\s*\((?:[^()]|\([^()]*\))*${PERCENT}`, "i"),
  // ['%', q, '%'].join(''), [q, '%'].join(''), [q].join('%')
  new RegExp(String.raw`\[[^\]]*${PERCENT}[^\]]*\]\s*\.\s*join\b`),
  new RegExp(String.raw`\.\s*join\s*\(\s*${PERCENT}\s*\)`),
  // '%' || :q || '%' in SQL
  /'%'\s*\|\||\|\|\s*'%'/,
];

function isHandPattern(line: string): boolean {
  return HAND_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * The 0-based lines of `lines` that hold a hand-built pattern. A
 * concatenation the formatter wrapped (`q +` above `'%'`, or `'%'` above
 * `+ q`) is read as the two lines joined, and reported at the first.
 */
function handPatternLines(lines: readonly string[]): number[] {
  const found: number[] = [];
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    const joined =
      next !== undefined &&
      (/\+\s*$/.test(line) || /^\s*\+/.test(next)) &&
      isHandPattern(`${line.trimEnd()} ${next.trimStart()}`);
    if (isHandPattern(line) || joined) found.push(index);
  });
  return found;
}

/**
 * Blanks line and block comments, keeping line count and length, so prose
 * that names a banned pattern cannot fail the scan and an offender's line
 * number stays right. Strings are kept: the banned shapes live in them.
 */
export function blankComments(source: string): string {
  let out = "";
  let inLine = false;
  let inBlock = false;
  let inString: string | null = null;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "\n") {
      inLine = false;
      out += c;
      continue;
    }
    if (inLine || inBlock) {
      if (inBlock && c === "*" && next === "/") {
        inBlock = false;
        out += "  ";
        i++;
        continue;
      }
      out += " ";
      continue;
    }
    if (inString) {
      if (c === "\\") {
        out += source.slice(i, i + 2);
        i++;
        continue;
      }
      if (c === inString) inString = null;
      out += c;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inString = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "/") {
      inLine = true;
      out += "  ";
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      inBlock = true;
      out += "  ";
      i++;
      continue;
    }
    out += c;
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...sourceFiles(full));
      continue;
    }
    if (!entry.endsWith(".ts") || entry.endsWith(".spec.ts")) continue;
    out.push(full);
  }
  return out;
}

describe("transaction search has one door (INV-SEARCH-001)", () => {
  const files = sourceFiles(SRC_ROOT).map((file) => ({
    rel: relative(SRC_ROOT, file).split("\\").join("/"),
    lines: blankComments(readFileSync(file, "utf8")).split("\n"),
  }));

  it("finds source files to scan", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((file) => DOOR.has(file.rel))).toBe(true);
  });

  it("imports the parser and the builder only through the door", () => {
    const offenders = files
      .filter((file) => !DOOR.has(file.rel))
      .flatMap((file) =>
        file.lines
          .map((line, index) => ({ line, index }))
          .filter(({ line }) => BUILDER_IMPORT.test(line))
          .map(({ index }) => `${file.rel}:${index + 1}`),
      );
    if (offenders.length > 0) {
      throw new Error(
        `Apply a search string through applyTransactionSearch (or ` +
          `resolveTransactionSearch + applyParsedSearch) in ` +
          `transactions/apply-transaction-search.ts, never the parser or ` +
          `the clause builder directly:\n  ${offenders.join("\n  ")}`,
      );
    }
  });

  it("never hand-builds a LIKE pattern outside the builder", () => {
    // The transactions module, where the search string lives, and the custom
    // report engine, whose text filters go through the door too (audit A26-L12).
    const offenders = files
      .filter(
        (file) =>
          file.rel.startsWith("transactions/") ||
          file.rel.startsWith("reports/"),
      )
      .filter((file) => !DOOR.has(file.rel))
      .flatMap((file) =>
        handPatternLines(file.lines).map((index) => `${file.rel}:${index + 1}`),
      );
    if (offenders.length > 0) {
      throw new Error(
        `A LIKE pattern is built once, beside the clause builder: pass a ` +
          `search string raw to applyTransactionSearch, and bind ` +
          `containsLikePattern(value) for any other contains filter, instead ` +
          `of wrapping a value in %...% here:\n  ${offenders.join("\n  ")}`,
      );
    }
  });

  describe("the scan itself", () => {
    it("catches the shapes it bans", () => {
      expect(
        BUILDER_IMPORT.test('import { parseTransactionSearch } from "./x";'),
      ).toBe(true);
      expect(
        BUILDER_IMPORT.test(
          'import { buildInvestmentSearchWhere } from "./transaction-search.util";',
        ),
      ).toBe(true);
    });

    it.each([
      ["const p = `%${filters.search.trim()}%`;"],
      ["search: `%${safeSearchText}%`,"],
      ["const p = `%${q}%`;"],
      ["params.term = `${term}%`;"],
      ["const like = `%${escapeLikePattern(text)}`;"],
      // Escaping first does not make a hand-built pattern the builder's: the
      // tag-key filter's former spelling, now containsLikePattern.
      [
        'params[`${p}Val`] = `%${escapeLikePattern((filter.value ?? "").trim())}%`;',
      ],
      ["const like = `%${escapeLikePattern(domain)}`;"],
      ["const like = `%${escapeLikePattern(fn({ a }))}%`;"],
      ["const p = '%' + q + '%';"],
      ['const p = "%" + filters.text;'],
      ["const p = q + '%';"],
      ["const p = '%'.concat(q, '%');"],
      ["const p = q.concat('%');"],
      ["const p = ['%', q, '%'].join('');"],
      ["const p = ['', q, ''].join('%');"],
      ["const p = [q, '%'].join('');"],
      ["params.q = '%' + `${filters.text}` + '%';"],
      ["qb.andWhere(\"x ILIKE CONCAT(LOWER(:q), '%')\");"],
      ["qb.andWhere(\"t.payee_name ILIKE '%' || :q || '%'\", { q });"],
      ["qb.andWhere(`t.memo LIKE CONCAT('%', :q, '%')`, { q });"],
      ["const sql = `WHERE description ILIKE $1 || '%'`;"],
      ["const p = '%' +"],
      ["  q}%`;"],
    ])("catches a hand-built pattern: %s", (line) => {
      expect(isHandPattern(line)).toBe(true);
    });

    it.each([
      ["const sql = `SELECT 1 FROM t WHERE name ILIKE $1`;"],
      ["const label = `${a} ${b}`;"],
      ["const literal = '%abc%';"],
      ["const both = '%' + '%';"],
      ["const week = (day + 7) % 7;"],
      ["const tpl = `${a}-${b}`;"],
      ["const label = `${share.toFixed(1)}% of income`;"],
      ["const label = `(${pct}%)`;"],
      ['params[`${p}Val`] = containsLikePattern((filter.value ?? "").trim());'],
    ])("leaves what is not a pattern around a value alone: %s", (line) => {
      expect(isHandPattern(line)).toBe(false);
    });

    it.each([
      [["const like =", "  escapeLikePattern(q) +", "  '%';"]],
      [["const like = '%'", "  + q;"]],
    ])("reads a wrapped concatenation as one: %j", (lines) => {
      expect(handPatternLines(lines)).not.toEqual([]);
    });

    it("does not join lines that only add literals", () => {
      expect(handPatternLines(["const s = 'a' +", "  '%';"])).toEqual([]);
    });

    it("ignores prose but keeps code, line for line", () => {
      const prose =
        "// never write `%${search}%` by hand\n/* parseTransactionSearch */";
      const code = "const p = `%${search}%`;";
      expect(isHandPattern(blankComments(prose))).toBe(false);
      expect(BUILDER_IMPORT.test(blankComments(prose))).toBe(false);
      expect(isHandPattern(blankComments(code))).toBe(true);
      expect(blankComments(prose).split("\n")).toHaveLength(
        prose.split("\n").length,
      );
    });
  });
});
