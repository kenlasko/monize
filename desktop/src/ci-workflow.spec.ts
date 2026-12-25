import { readFileSync } from "fs";
import { join } from "path";

/**
 * macOS runners are scarce and builds for macOS are new, so nothing that
 * happens to one may hold up an image, the Windows application or a release
 * (`docs/future-plans/macos-app.md`, M3). The workflow is where that is true.
 */
const workflow = readFileSync(
  join(__dirname, "../../.github/workflows/ci.yml"),
  "utf8",
);

/** Each job's text, by its id. */
const jobs = new Map(
  workflow
    .slice(workflow.indexOf("\njobs:\n") + "\njobs:".length)
    .split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/)
    .map((text) => [/^\s*([a-z0-9-]+):/.exec(text)?.[1] ?? "", text]),
);

/** `needs: a`, `needs: [a, b]`, or the list over several lines. */
const needsOf = (text: string): readonly string[] =>
  /\n {4}needs:\s*(\[[^\]]*\]|.+)/.exec(text)?.[1].match(/[a-z][a-z0-9-]*/g) ??
  [];

describe("the CI workflow", () => {
  it("is read correctly here", () => {
    expect(needsOf(jobs.get("release") ?? "")).toEqual([
      "prepare-release",
      "build-and-push",
      "desktop-windows",
      "desktop-macos",
      "desktop-macos-retry",
    ]);
    expect(needsOf(jobs.get("desktop-payload") ?? "")).toEqual(["version"]);
    expect(needsOf(jobs.get("prepare-preview") ?? "")).toContain("e2e-tests");
  });

  // version.spec.ts compares the three manifests, and a branch build, which
  // keeps the committed version, does not notice when one was left behind.
  it("sets the version of all three packages before it tests a stamped one", () => {
    const testing = [...jobs].filter(
      ([, text]) =>
        text.includes("name: Test the desktop package") &&
        text.includes("npm version"),
    );
    expect(testing.map(([id]) => id)).toEqual([
      "desktop-windows",
      "desktop-macos",
    ]);
    for (const [, text] of testing) {
      const stamp = text.indexOf("npm version $");
      const quoted = text.indexOf('npm version "$');
      const at = Math.max(stamp, quoted);
      expect(at).toBeLessThan(text.indexOf("name: Test the desktop package"));
      const loop = text.slice(0, at).split("\n").slice(-3).join("\n");
      expect(loop.match(/backend|frontend|desktop/g)).toEqual([
        "backend",
        "frontend",
        "desktop",
      ]);
    }
  });

  it("lets a release and a beta wait for macOS, for its end, not its success", () => {
    const waiting = [...jobs].filter(
      ([id, text]) =>
        id !== "desktop-macos-retry" &&
        needsOf(text).some((need) => need.startsWith("desktop-macos")),
    );
    expect(waiting.map(([id]) => id)).toEqual(["release", "windows-beta"]);
    for (const [, text] of waiting) {
      expect(needsOf(text)).toContain("desktop-macos");
      expect(needsOf(text)).toContain("desktop-macos-retry");
      const [job, steps] = text.split("\n    steps:\n");
      const condition = job.slice(job.indexOf("\n    if: "));
      expect(condition).toContain("!cancelled()");
      expect(condition).not.toContain("desktop-macos");
      const download = steps
        .split(/\n {6}- /)
        .find((step) => step.startsWith("name: Download the macOS disk image"));
      expect(download).toContain("needs.desktop-macos.result == 'success' ||");
      expect(download).toContain(
        "needs.desktop-macos-retry.result == 'success'",
      );
      expect(download).toContain("\n        continue-on-error: true\n");
      expect(download).toContain("\n        timeout-minutes: ");
      expect(steps).toMatch(/ASSETS\+=\([^)]*IMAGE/);
      expect(steps).toMatch(/ASSETS\+=\([^)]*latest-mac\.yml/);
    }
  });

  it("tries macOS a second time with the same steps", () => {
    const first = jobs.get("desktop-macos") ?? "";
    const second = jobs.get("desktop-macos-retry") ?? "";
    expect(first).toContain("\n    steps: &desktop-macos-steps\n");
    expect(second).toContain("\n    steps: *desktop-macos-steps\n");
    // A job that got no runner reports neither 'cancelled' nor 'failure'.
    expect(second).toContain("needs.desktop-macos.result != 'success'\n");
    expect(second).not.toContain("needs.desktop-macos.result ==");
    for (const need of needsOf(first)) expect(needsOf(second)).toContain(need);
    // Everything the steps read has to be a direct need of both.
    const read = new Set(
      [...first.matchAll(/needs\.([a-z-]+)\./g)].map(([, need]) => need),
    );
    for (const need of read) {
      expect(needsOf(first)).toContain(need);
      expect(needsOf(second)).toContain(need);
    }
  });

  // A re-run for the Mac runs `release` again after it has published.
  it("does nothing in a release that is already published", () => {
    const steps = (jobs.get("release") ?? "")
      .split("\n    steps:\n")[1]
      .split(/\n {6}- /)
      .slice(2); // the comment above the first step, and that step, which looks
    expect(steps.length).toBeGreaterThan(5);
    for (const step of steps) {
      expect(step).toContain("steps.existing.outputs.published != 'true'");
    }
  });

  // `v<version>.<attempt>`: a beta published again because the Mac came late.
  it("knows a beta published again as a beta, wherever betas are looked for", () => {
    const website = readFileSync(
      join(__dirname, "../../website/assets/js/app.js"),
      "utf8",
    );
    const patterns = [
      /grep -E '(\^v[^']+)' \|\| true/.exec(jobs.get("windows-beta") ?? ""),
      /rel\.prerelease && \/(\^v.+?\$)\/\.test/.exec(website),
    ].map((found) => new RegExp(found?.[1] ?? "(?!)"));
    for (const pattern of patterns) {
      expect("v1.24.2-beta.6049").toMatch(pattern);
      expect("v1.24.2-beta.6049.2").toMatch(pattern);
      expect("v1.24.2").not.toMatch(pattern);
    }
  });

  // Releases here are immutable: a published one refuses files and edits.
  it("never changes a release after creating it", () => {
    expect(workflow).toMatch(/^ *gh release create /m);
    expect(workflow).not.toMatch(/^ *gh release (upload|edit) /m);
  });

  it("stages for macOS where a failure cannot fail the Windows files", () => {
    const steps = (jobs.get("desktop-payload") ?? "").split(/\n {6}- /);
    const mac = steps.filter((step) => /^name: .*macOS files/.test(step));
    expect(mac).toHaveLength(2);
    for (const step of mac) {
      expect(step).toContain("\n        continue-on-error: true\n");
      expect(step).toContain("\n        timeout-minutes: ");
    }
    const windows = steps.findIndex((s) =>
      s.startsWith("name: Upload the staged files"),
    );
    expect(windows).toBeGreaterThan(0);
    expect(windows).toBeLessThan(steps.indexOf(mac[0]));
  });
});
