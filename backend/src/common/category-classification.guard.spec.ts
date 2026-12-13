import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

/**
 * INV-CATEGORY-005, -008 and -010: the category classification rules are held
 * in one place each, and this scan fails a second place.
 *
 * - 005: a category's budget mark and tax treatment fit its type. Every file
 *   that writes `categories.budget_mark` or `categories.tax_treatment` is
 *   named below with the fit check it calls (`budgetMarkFits`,
 *   `taxTreatmentFits` or the helpers over them in
 *   `src/categories/category-classification.ts`). A new writer fails until it
 *   is added with its check, and a listed writer that loses its check fails.
 * - 008: unticking Include on Tax Reports keeps the tax settings. The only
 *   statements that null a tax column are `clearUnfitTaxTreatments`'s, which
 *   key on the treatment's fit and never on `tax_include`, and
 *   `resolveCategoryTaxFields` reads `taxInclude` in exactly the two ways
 *   that tick it (a branch on `false` would be an untick that clears).
 * - 010: a budget line's effective group is the line's own group, else the
 *   group of its category's effective mark, computed by
 *   `src/budgets/effective-budget-group.util.ts` over
 *   `src/categories/category-effective.util.ts`. Outside the categories,
 *   import and bookkeeping code nothing names the raw `budget_mark` column or
 *   the entity's `budgetMark`, nothing outside the util keeps a mark-to-group map, the `category_group` column is named only where a line is stored,
 *   undone or backed up, and a comparison with a group names an effective
 *   value.
 *
 * The scan reads names, not types: a differently named variable gets past it,
 * and the helpers' own specs hold the behaviour.
 */

const SRC_ROOT = join(__dirname, "..");

/** Blank `//` and block comments, keeping line numbers. Strings are left. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (["node_modules", "dist", "__fixtures__", "i18n"].includes(entry)) {
        continue;
      }
      out.push(...sourceFiles(full));
      continue;
    }
    if (!entry.endsWith(".ts") || /\.(spec|test)\.ts$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

const files = sourceFiles(SRC_ROOT).map((file) => ({
  path: relative(SRC_ROOT, file).replace(/\\/g, "/"),
  code: stripComments(readFileSync(file, "utf8")),
}));

interface Finding {
  line: number;
  rule: string;
  text: string;
}

function lines(code: string): string[] {
  return code.split("\n");
}

// ---------------------------------------------------------------- INV-005

/** A statement or assignment that writes the stored mark or treatment. */
const MARK_WRITE_PATTERNS: readonly RegExp[] = [
  /\bbudget_mark\s*=(?!=)/,
  /\.budgetMark\s*=(?!=)/,
  /\.\.\.\([^)]*\{\s*budgetMark\s*:/,
  /\.\.\.\(\s*budgetMark\s*&&\s*\{/,
  /INSERT INTO categories[^`]*\bbudget_mark\b/s,
];
const TREATMENT_WRITE_PATTERNS: readonly RegExp[] = [
  /\btax_treatment\s*=(?!=)/,
  /\.taxTreatment\s*=(?!=)/,
  /\.\.\.\([^)]*\{\s*taxTreatment\s*:/,
  /INSERT INTO categories[^`]*\btax_treatment\b/s,
];

export function writesBudgetMark(code: string): boolean {
  return MARK_WRITE_PATTERNS.some((p) => p.test(code));
}

export function writesTaxTreatment(code: string): boolean {
  return TREATMENT_WRITE_PATTERNS.some((p) => p.test(code));
}

/** The fit each writer calls, by file. */
const MARK_FITS = /\b(?:assertBudgetMarkFits|budgetMarkFits)\(/;
const TREATMENT_FITS =
  /\b(?:assertTaxTreatmentFits|taxTreatmentFits|resolveCategoryTaxFields)\(/;

const WRITERS: Readonly<Record<string, { mark: boolean; treatment: boolean }>> =
  {
    // The REST path: create, update, move, and the re-type clear.
    "categories/categories.service.ts": { mark: true, treatment: true },
    // The helpers themselves: the checks, the clears and apply-to-descendants.
    "categories/category-classification.ts": { mark: true, treatment: true },
    // Undo restores a value only where it still fits the stored type.
    "categories/category-undo-snapshot.ts": { mark: true, treatment: true },
    "import/mny/writers/write-category-attributes.ts": {
      mark: true,
      treatment: true,
    },
    "import/qif-category-tax.ts": { mark: false, treatment: true },
    // The demo seed checks each entry before its one UPDATE.
    "database/demo-seed.service.ts": { mark: true, treatment: true },
    // manage_categories' previews (issue #3015): the mark and treatment a
    // card shows, by the checks the write runs.
    "categories/category-tool-prep.service.ts": {
      mark: true,
      treatment: false,
    },
    "categories/category-tool-tax-lines.ts": { mark: false, treatment: true },
  };

describe("a category's mark and treatment fit its type (INV-CATEGORY-005)", () => {
  it("finds every writer of budget_mark or tax_treatment in WRITERS", () => {
    const found = files
      .filter(({ code }) => writesBudgetMark(code) || writesTaxTreatment(code))
      .map(({ path }) => path)
      .sort();
    expect(found).toEqual(Object.keys(WRITERS).sort());
  });

  it.each(Object.entries(WRITERS))(
    "%s calls the fit check for what it writes",
    (path, expected) => {
      const { code } = files.find((f) => f.path === path) ?? { code: "" };
      expect(writesBudgetMark(code)).toBe(expected.mark);
      expect(writesTaxTreatment(code)).toBe(expected.treatment);
      if (expected.mark) expect(code).toMatch(MARK_FITS);
      if (expected.treatment) expect(code).toMatch(TREATMENT_FITS);
    },
  );

  it("keeps the checks in the shared helper, defined once", () => {
    const helper = files.find(
      (f) => f.path === "categories/category-classification.ts",
    )?.code as string;
    expect(helper).toMatch(/export function assertBudgetMarkFits\(/);
    expect(helper).toMatch(/export function assertTaxTreatmentFits\(/);
    const definers = files.filter(({ code }) =>
      /function (?:assertBudgetMarkFits|assertTaxTreatmentFits)\(/.test(code),
    );
    expect(definers.map((f) => f.path)).toEqual([
      "categories/category-classification.ts",
    ]);
  });

  describe("the scan", () => {
    it.each([
      ["an entity assignment", "category.budgetMark = mark;", true],
      ["a SQL set", "UPDATE categories SET budget_mark = $1", true],
      ["a conditional spread", "...(plan.x ? { budgetMark: m } : {})", true],
      ["a comparison", "if (row.budget_mark === 'NEED') go();", false],
      ["a read", "const m = category.budgetMark;", false],
    ])("%s", (_name, code, writes) => {
      expect(writesBudgetMark(code)).toBe(writes);
    });

    it.each([
      ["an entity assignment", "category.taxTreatment = t;", true],
      ["a SQL set", "SET tax_include = $3, tax_treatment = $4", true],
      ["a read", "const t = category.taxTreatment;", false],
    ])("%s", (_name, code, writes) => {
      expect(writesTaxTreatment(code)).toBe(writes);
    });
  });
});

// ---------------------------------------------------------------- INV-008

const TAX_COLUMNS = [
  "tax_treatment",
  "tax_percentage",
  "tax_form_id",
  "tax_form_line_id",
  "tax_form_copy",
];

/** Statements that set a tax column to NULL in SQL. */
export function sqlTaxNulls(code: string): string[] {
  const statements = code.match(/UPDATE categories[^`]*?(?=`|$)/gs) ?? [];
  return statements.filter((s) =>
    new RegExp(`\\b(?:${TAX_COLUMNS.join("|")})\\s*=\\s*NULL`, "i").test(s),
  );
}

/** Reads of `taxInclude` in resolveCategoryTaxFields that are not a tick. */
export function untickBranches(body: string): Finding[] {
  const out: Finding[] = [];
  const allowed = [
    /request\.taxInclude\s*!==\s*undefined/,
    /next\.taxInclude\s*=\s*request\.taxInclude/,
    /request\.taxInclude\s*===\s*true/,
  ];
  for (const [index, line] of lines(body).entries()) {
    if (!/\btaxInclude\b/.test(line)) continue;
    if (allowed.some((p) => p.test(line))) continue;
    out.push({ line: index + 1, rule: "untick-branch", text: line.trim() });
  }
  return out;
}

function functionBody(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  if (start < 0) return "";
  const open = code.indexOf(
    "{\n",
    code.indexOf(")", code.indexOf("options:", start)),
  );
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return code.slice(open, i + 1);
  }
  return "";
}

describe("unticking Include on Tax Reports keeps the tax settings (INV-CATEGORY-008)", () => {
  it("nulls a tax column in SQL only in the fit clear, never keyed on tax_include", () => {
    const found = files.flatMap(({ path, code }) =>
      sqlTaxNulls(code).map((statement) => ({ path, statement })),
    );
    expect(found.map((f) => f.path)).toEqual([
      "categories/category-classification.ts",
    ]);
    for (const { statement } of found) {
      expect(statement).not.toMatch(/tax_include/);
      expect(statement).toMatch(/tax_treatment = \$3/);
    }
  });

  it("assigns null to a tax field in code only where a clear does", () => {
    const pattern =
      /\.(?:taxTreatment|taxPercentage|taxLines)\s*=\s*(?:null|\[\])/;
    const found = files
      .filter(({ code }) => pattern.test(code))
      .map(({ path }) => path)
      .sort();
    expect(found).toEqual([
      "categories/categories.service.ts",
      "categories/category-classification.ts",
    ]);
  });

  it("deletes a category's tax form lines only in the one replace (#3016)", () => {
    // A replace writes the list a request, an import or an undo names; no
    // statement deletes the lines on its own, so unticking cannot drop them.
    // The restore's wipe clears every table of the restoring user.
    const found = files
      .filter(({ code }) => /DELETE FROM category_tax_lines/.test(code))
      .map(({ path }) => path)
      .sort();
    expect(found).toEqual([
      "backup/restore-wipe.ts",
      "categories/category-tax-lines.ts",
    ]);
    const helper = files.find(
      (f) => f.path === "categories/category-tax-lines.ts",
    )?.code as string;
    const deletes = helper.match(/DELETE FROM category_tax_lines[^`]*/g) ?? [];
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).not.toMatch(/tax_include/);
  });

  it("reads taxInclude in resolveCategoryTaxFields only to set or tick it", () => {
    const helper = files.find(
      (f) => f.path === "categories/category-classification.ts",
    )?.code as string;
    const body = functionBody(helper, "resolveCategoryTaxFields");
    expect(body).toContain("request.taxInclude");
    expect(untickBranches(body)).toEqual([]);
  });

  it("no code outside the tax reports branches on a category's tax_include being false", () => {
    const found = files
      .filter(
        ({ path }) =>
          !path.startsWith("built-in-reports/") &&
          !path.startsWith("import/") &&
          path !== "categories/category-classification.ts",
      )
      .flatMap(({ path, code }) =>
        lines(code)
          .map((text, index) => ({ path, index, text }))
          .filter(
            ({ text }) =>
              /\btax_include\s*=\s*false\b/i.test(text) ||
              /!\s*[\w.?]*\.taxInclude\b/.test(text) ||
              /\.taxInclude\s*===\s*false\b/.test(text),
          )
          .map(
            ({ path: p, index, text }) => `${p}:${index + 1} ${text.trim()}`,
          ),
      );
    expect(found).toEqual([]);
  });

  describe("the scan", () => {
    it("finds a SQL statement that nulls a tax column", () => {
      expect(
        sqlTaxNulls(
          "`UPDATE categories SET tax_form_id = NULL WHERE tax_include = false`",
        ),
      ).toHaveLength(1);
      expect(
        sqlTaxNulls("`UPDATE categories SET name = $1 WHERE id = $2`"),
      ).toEqual([]);
    });

    it("finds an untick branch", () => {
      expect(
        untickBranches(
          "if (request.taxInclude === false) next.taxTreatment = null;",
        ),
      ).toHaveLength(1);
      expect(
        untickBranches(
          "if (request.taxInclude !== undefined) next.taxInclude = request.taxInclude;",
        ),
      ).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------- INV-010

/** Files that may name the raw mark: the categories, imports and bookkeeping. */
const RAW_MARK_OK = [
  /^categories\//,
  /^import\//,
  /^backup\//,
  /^action-history\//,
  /^test-helpers\//,
  /^database\//,
];

/** Files that may name the `category_group` column of a budget line. */
const RAW_GROUP_OK = new Set([
  "budgets/entities/budget-category.entity.ts",
  "action-history/budget-undo.ts",
  "action-history/undo-references.ts",
  "backup/support-backup/support-backup-rules.budgets.ts",
  "database/demo-seed-budget.ts",
]);

const UTIL = "budgets/effective-budget-group.util.ts";

export function rawGroupFindings(path: string, code: string): Finding[] {
  const out: Finding[] = [];
  for (const [index, line] of lines(code).entries()) {
    const add = (rule: string) =>
      out.push({ line: index + 1, rule, text: line.trim() });
    if (
      !RAW_MARK_OK.some((p) => p.test(path)) &&
      (/\bbudget_mark\b/.test(line) || /\bbudgetMark\b/.test(line))
    ) {
      add("raw-mark");
    }
    if (
      path !== UTIL &&
      /\b(?:NEED|WANT|SAVING)\s*:\s*CategoryGroup\./.test(line)
    ) {
      add("mark-to-group-map");
    }
    if (!RAW_GROUP_OK.has(path) && /\bcategory_group\b/.test(line)) {
      add("raw-group-column");
    }
    if (
      path !== UTIL &&
      /(?:[!=]==?\s*CategoryGroup\.\w+|CategoryGroup\.\w+\s*[!=]==?)/.test(
        line,
      ) &&
      !/effective|groups\.get\(/i.test(line)
    ) {
      add("raw-group-compare");
    }
  }
  return out;
}

describe("a budget line's effective group is computed in one place (INV-CATEGORY-010)", () => {
  it("finds no second computation of the effective group or raw-column read", () => {
    const found = files.flatMap(({ path, code }) =>
      rawGroupFindings(path, code).map(
        (f) => `${path}:${f.line} [${f.rule}] ${f.text}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it("keeps the one rule in the util and the nearest-ancestor walk in the categories helper", () => {
    const util = files.find((f) => f.path === UTIL)?.code as string;
    expect(util).toMatch(/export function effectiveBudgetGroup\(/);
    expect(util).toMatch(/lineGroup \?\? groupOfMark\(categoryMark\)/);
    expect(util).toContain("category-effective.util");
    const walkers = files.filter(({ code }) =>
      /export function resolveEffectiveCategoryValues\(/.test(code),
    );
    expect(walkers.map((f) => f.path)).toEqual([
      "categories/category-effective.util.ts",
    ]);
  });

  describe("the scan", () => {
    const scan = (code: string, path = "x/y.ts") =>
      rawGroupFindings(path, code).map((f) => f.rule);

    it.each([
      ["a raw mark", "const m = category.budgetMark;", "raw-mark"],
      [
        "a raw mark column",
        "SELECT c.budget_mark FROM categories c",
        "raw-mark",
      ],
      [
        "a second mark-to-group map",
        "NEED: CategoryGroup.NEED,",
        "mark-to-group-map",
      ],
      [
        "the raw group column",
        "WHERE bc.category_group = 'NEED'",
        "raw-group-column",
      ],
      [
        "a raw group comparison",
        "if (line.categoryGroup === CategoryGroup.NEED) a();",
        "raw-group-compare",
      ],
    ])("fails %s", (_name, code, rule) => {
      expect(scan(code)).toContain(rule);
    });

    it.each([
      ["an effective comparison", "line.effectiveGroup === CategoryGroup.NEED"],
      [
        "a lookup of the effective map",
        "groups.get(id) === CategoryGroup.NEED",
      ],
      [
        "an effective mark",
        "const m = effective.get(id)?.effectiveBudgetMark;",
      ],
      ["a comment", "// reads budget_mark and category_group"],
    ])("passes %s", (_name, code) => {
      expect(scan(stripComments(code))).toEqual([]);
    });

    it("allows the categories to name the raw mark", () => {
      expect(scan("category.budgetMark = m;", "categories/x.ts")).toEqual([]);
    });
  });
});
