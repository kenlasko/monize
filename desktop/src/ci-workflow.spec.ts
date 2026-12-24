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

  it("lets only the macOS jobs wait for macOS", () => {
    const waiting = (job: string) =>
      [...jobs].filter(([, text]) => needsOf(text).includes(job));
    expect(waiting("desktop-macos").map(([id]) => id)).toEqual(["macos-beta"]);
    expect(waiting("macos-beta")).toEqual([]);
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
