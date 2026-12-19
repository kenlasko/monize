import { join } from "node:path";
import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { waitForReady } from "../readme/session";
import { E2E_DEFAULT_PASSWORD } from "../helpers/credentials";
import {
  docShot,
  openDocsSession,
  openFreshDocsUser,
  removeDocsUser,
  type DocsUser,
} from "./capture";
import { MNY_FIXTURES, leaveWizard, openImport } from "./import-files";

// website/docs/importing-from-microsoft-money.md, the direct .mny import. The
// file is read and previewed, and the wizard is left before Start import:
// nothing is imported into the demo data. The import itself (its progress and
// its verification report) runs as a documentation user of its own, created
// empty for the run and deleted after it. The QIF steps on that page are taken
// by importing-transactions.spec.ts.

let context: BrowserContext;
let page: Page;

/** A Money 99 file with banking, investments, a loan and scheduled bills. */
const MONEY_99 = join(MNY_FIXTURES, "sample-money99.mny");
/** The one fixture that really asks for a password. */
const MONEY_PLUS_PASSWORD = join(MNY_FIXTURES, "money2008-pwd.mny");

/** Reading and previewing a whole Money profile takes a while. */
const PARSE_TIMEOUT = 90_000;

test.beforeAll(async ({ browser }) => {
  context = await openDocsSession(browser);
  page = await context.newPage();
});

test.afterAll(async () => {
  await context.close();
});

/** A section of the review step, by its heading. */
function sectionOf(heading: Locator): Locator {
  return heading.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " mb-6 ")][1]',
  );
}

test("import-mny-password", async () => {
  await openImport(page);
  await page.locator('input[type="file"]').setInputFiles(MONEY_PLUS_PASSWORD);
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "This Money file needs a password" }),
  ).toBeVisible({ timeout: PARSE_TIMEOUT });
  await expect(page.locator(".animate-spin")).toHaveCount(0);
  await docShot(page, "import-mny-password", dialog);
  await leaveWizard(page);
});

test.describe("the Money review step", () => {
  test.describe.configure({ mode: "serial" });

  test("import-mny-review", async () => {
    await openImport(page);
    await page.locator('input[type="file"]').setInputFiles(MONEY_99);
    const heading = page.getByRole("heading", {
      name: "Review your Microsoft Money file",
    });
    await expect(heading).toBeVisible({ timeout: PARSE_TIMEOUT });
    await waitForReady(page);
    await docShot(page, "import-mny-review");
  });

  test("import-mny-accounts", async () => {
    const section = sectionOf(
      page.getByRole("heading", { name: /^Accounts \(\d+\)$/ }),
    );
    await section.scrollIntoViewIfNeeded();
    await docShot(page, "import-mny-accounts", section);
  });

  test("import-mny-bills", async () => {
    const section = sectionOf(
      page.getByRole("heading", { name: /^Scheduled bills to create/ }),
    );
    await section.scrollIntoViewIfNeeded();
    await docShot(page, "import-mny-bills", section);
  });

  test("import-mny-options", async () => {
    const card = sectionOf(
      page.getByRole("heading", { name: "Import options" }),
    );
    await card.scrollIntoViewIfNeeded();
    await docShot(page, "import-mny-options", card);
  });

  test("import-mny-notes", async () => {
    const section = sectionOf(
      page.getByRole("heading", { name: "Notes about this file" }),
    );
    await section.scrollIntoViewIfNeeded();
    await docShot(page, "import-mny-notes", section);
  });

  test("import-mny-start-fresh", async () => {
    // Ticking "Start fresh" makes Start import ask first; the dialog is
    // cancelled, so nothing is removed and nothing is imported.
    await page.getByRole("checkbox", { name: /Start fresh/ }).check();
    await page.getByRole("button", { name: "Start import" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Remove Existing Data" }),
    ).toBeVisible();
    await docShot(page, "import-mny-start-fresh", dialog);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Start fresh/ }).uncheck();
    await leaveWizard(page);
  });
});

/** The user the import runs as, so the demo data is never imported into. */
const IMPORT_USER: DocsUser = {
  email: "morgan.reyes@monize.example",
  firstName: "Morgan",
  lastName: "Reyes",
  password: E2E_DEFAULT_PASSWORD,
};

test.describe("the Money import", () => {
  test.describe.configure({ mode: "serial" });

  let importer: BrowserContext;
  let importPage: Page;

  test.beforeAll(async ({ browser }) => {
    importer = await openFreshDocsUser(browser, IMPORT_USER);
    importPage = await importer.newPage();
  });

  test.afterAll(async ({ browser }) => {
    await importer.close();
    await removeDocsUser(browser, IMPORT_USER);
  });

  test("import-mny-progress", async () => {
    const p = importPage;
    await openImport(p);
    await p.locator('input[type="file"]').setInputFiles(MONEY_99);
    await expect(
      p.getByRole("heading", { name: "Review your Microsoft Money file" }),
    ).toBeVisible({ timeout: PARSE_TIMEOUT });
    // The page polls the job every 1.5 s, and this small file is imported in
    // less, so the page itself would go straight to the report. Instead the
    // job is read here as fast as the server answers, from the moment it
    // starts until it ends, and the page's polls are answered with one of the
    // running states the server reported (the furthest one caught inside
    // the transactions phase) until the picture is taken.
    interface JobState {
      status: string;
      progress: { phase: string; processed: number; total: number } | null;
    }
    const seen: JobState[] = [];
    const started = p.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/import/mny/start" &&
        r.request().method() === "POST",
    );
    let sampled: Promise<JobState | null> = Promise.resolve(null);
    await p.route(/\/api\/v1\/import\/mny\/jobs\/[^/]+$/, async (route) => {
      const held = await sampled;
      if (held) return route.fulfill({ json: held });
      return route.continue();
    });
    await p.getByRole("button", { name: "Start import" }).click();
    const { id } = (await (await started).json()) as { id: string };
    sampled = (async () => {
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline) {
        const res = await p.request.get(`/api/v1/import/mny/jobs/${id}`);
        const job = (await res.json()) as JobState;
        if (job.status !== "running" && job.status !== "pending") break;
        if ((job.progress?.total ?? 0) > 0) seen.push(job);
      }
      // The furthest point inside the transactions phase, else the first read.
      const midway = seen
        .filter(
          (j) =>
            j.progress?.phase === "transactions" &&
            j.progress.processed < j.progress.total,
        )
        .sort((a, b) => b.progress!.processed - a.progress!.processed);
      return midway[0] ?? seen[0] ?? null;
    })();
    const held = await sampled;
    if (!held)
      throw new Error("The import finished before any running state was read.");
    await expect(
      p.getByRole("heading", { name: "Importing your Money file" }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(p.getByText(/^[\d,]+ of [\d,]+$/)).toBeVisible({
      timeout: 30_000,
    });
    await docShot(p, "import-mny-progress");
  });

  test("import-mny-verification", async () => {
    const p = importPage;
    await p.unrouteAll({ behavior: "wait" });
    await expect(
      p.getByRole("heading", { name: "Import finished" }),
    ).toBeVisible({ timeout: 300_000 });
    await expect(
      p.getByRole("heading", { name: "Balance verification" }),
    ).toBeVisible();
    await waitForReady(p);
    await docShot(p, "import-mny-verification");
  });
});
