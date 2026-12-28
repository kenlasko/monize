import { ConfigError } from "../app-config";
import { BootFailure, FatalFailure } from "../supervisor/types";
import {
  FAKE_ORIGIN,
  FAKE_SECRETS,
  fakeRuntime,
  FakeRuntime,
} from "../test-support/fake-runtime";
import { PostgresRunnerError } from "../supervisor/postgres-errors";
import { createShellController, ShellUi } from "./controller";
import { SplashView } from "./splash-view";
import { STATUS_TEXT, TEXT } from "./strings";

interface Recorder extends ShellUi {
  /** What the person answers, and whether a move can still be undone. */
  answers: { repair: boolean | Promise<boolean>; goBack: boolean };
  readonly events: string[];
  readonly views: SplashView[];
}

function recorder(): Recorder {
  const events: string[] = [];
  const views: SplashView[] = [];
  const answers: Recorder["answers"] = { repair: true, goBack: false };
  return {
    answers,
    canGoBack: () => answers.goBack,
    confirmRepair: async () => {
      events.push("confirm-repair");
      return answers.repair;
    },
    repairFailed: (_runtime, message) =>
      events.push(`repair-failed:${message}`),
    repaired: (_runtime, aside) => events.push(`repaired:${aside}`),
    events,
    views,
    showSplash: (view) => {
      views.push(view);
      events.push(`splash:${view.title}`);
    },
    openApp: (_runtime, url) => events.push(`open:${url}`),
    stackReady: () => events.push("ready"),
    navigate: (url) => events.push(`navigate:${url}`),
    focus: () => events.push("focus"),
    addressChanged: (origin) => events.push(`moved:${origin}`),
    fatal: (_runtime, failure) => events.push(`fatal:${failure.child}`),
    bootFailed: () => events.push("boot-failed"),
  };
}

const failure: BootFailure = {
  step: "db-migrate",
  cause: { kind: "exited", code: 1, signal: null },
  logSource: "backend",
  logTail: [
    {
      time: "t",
      level: "error",
      source: "backend",
      msg: "migration 42 failed",
    },
  ],
};

function setup(runtime: FakeRuntime | Error = fakeRuntime()) {
  const ui = recorder();
  const reported: unknown[] = [];
  const controller = createShellController({
    createRuntime: () =>
      runtime instanceof Error
        ? Promise.reject(runtime)
        : Promise.resolve(runtime),
    ui,
    reportStartupError: (error) => reported.push(error),
  });
  return { ui, reported, controller };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("createShellController", () => {
  it("adds the slow-start note under the step that is still starting, and only that one", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    runtime.emitStatus("backend");
    runtime.emitSlowStart("frontend");
    expect(ui.views.at(-1)).toMatchObject({
      title: STATUS_TEXT.backend,
      detail: "",
    });
    runtime.emitSlowStart("backend");
    expect(ui.views.at(-1)).toMatchObject({
      title: STATUS_TEXT.backend,
      detail: TEXT.slowStart,
      busy: true,
    });
    runtime.emitStatus("frontend");
    expect(ui.views.at(-1)).toMatchObject({
      title: STATUS_TEXT.frontend,
      detail: "",
    });
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    const shown = ui.views.length;
    runtime.emitSlowStart("frontend");
    expect(ui.views).toHaveLength(shown);
  });

  it("shows the splash, boots, then opens the app on its origin", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    runtime.emitStatus("postgres");
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    expect(ui.events).toEqual([
      `splash:${STATUS_TEXT.idle}`,
      `splash:${STATUS_TEXT.postgres}`,
      `open:${FAKE_ORIGIN}`,
      "ready",
    ]);
    expect(controller.runtime).toBe(runtime);
  });

  it("says the stack is ready once, after the window and the address notice", async () => {
    const runtime = fakeRuntime(["frontend"]);
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    await controller.boot();
    await controller.retry();
    expect(ui.events.slice(-3)).toEqual([
      `open:${FAKE_ORIGIN}`,
      `moved:${FAKE_ORIGIN}`,
      "ready",
    ]);
    expect(ui.events.filter((e) => e === "ready")).toHaveLength(1);
  });

  it("redacts the two secrets the runtime does not", async () => {
    const runtime = fakeRuntime();
    const { controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    expect(runtime.logger.redacted).toEqual(
      expect.arrayContaining([
        FAKE_SECRETS.encryptionKey,
        FAKE_SECRETS.jwtSecret,
      ]),
    );
  });

  it("says once that the address changed when a port moved", async () => {
    const runtime = fakeRuntime(["frontend"]);
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    expect(ui.events.filter((e) => e.startsWith("moved:"))).toEqual([
      `moved:${FAKE_ORIGIN}`,
    ]);
  });

  it("shows a failed boot with its log tail, and Retry boots again", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    runtime.emitStatus("failed");
    await runtime.settleStart({ outcome: "failed", failure });
    await booted;
    const shown = ui.views[ui.views.length - 1];
    expect(shown.title).toBe(TEXT.bootFailedTitle);
    expect(shown.canRetry).toBe(true);
    expect(shown.lines.join("\n")).toContain("migration 42 failed");
    // The failed status itself is not shown: the result says more.
    expect(ui.events).not.toContain(`splash:${STATUS_TEXT.failed}`);

    const retried = controller.retry();
    expect(runtime.calls).toEqual(["start", "start"]);
    expect(ui.events).not.toContain("ready");
    await runtime.settleStart({ outcome: "ready" });
    await retried;
    expect(ui.events.slice(-2)).toEqual([`open:${FAKE_ORIGIN}`, "ready"]);
  });

  it("ignores Retry while a boot is running or after it succeeded", async () => {
    const runtime = fakeRuntime();
    const { controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await controller.retry();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    await controller.retry();
    expect(runtime.calls).toEqual(["start"]);
  });

  it("shows a typed startup error as it is, with Quit only", async () => {
    const error = new ConfigError("invalid", "config.json is damaged.");
    const { ui, reported, controller } = setup(error);
    await controller.boot();
    const shown = ui.views[ui.views.length - 1];
    expect(shown.detail).toBe("config.json is damaged.");
    expect(shown.canRetry).toBe(false);
    expect(shown.canQuit).toBe(true);
    expect(reported).toEqual([error]);
    await expect(controller.shutdown()).resolves.toBeUndefined();
  });

  it("opens a deep link that arrived before the window, on the app origin", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    controller.deepLink("monize://open/accounts");
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    expect(ui.events).toContain(`open:${FAKE_ORIGIN}/accounts`);
  });

  it("navigates for a valid deep link once open and refuses a hostile one", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    controller.deepLink("monize://open/reports?range=ytd");
    controller.deepLink("monize://open//evil.example/");
    expect(ui.events.slice(-2)).toEqual([
      `navigate:${FAKE_ORIGIN}/reports?range=ytd`,
      "focus",
    ]);
    expect(runtime.logger.messages("main").join("\n")).toContain("Refused");
  });

  it("opens the origin when the pending deep link is refused", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    controller.deepLink("monize://elsewhere/accounts");
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    expect(ui.events).toContain(`open:${FAKE_ORIGIN}`);
  });

  it("hands a fatal failure to the ui", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    const fatal: FatalFailure = {
      child: "backend",
      cause: { kind: "exited", code: 1, signal: null },
      logSource: "backend",
      logTail: [],
    };
    runtime.emitFatal(fatal);
    expect(ui.events[ui.events.length - 1]).toBe("fatal:backend");
  });

  it("stops the supervisor once however often shutdown is called", async () => {
    const runtime = fakeRuntime();
    const { controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    await runtime.settleStart({ outcome: "ready" });
    await booted;
    const release = runtime.holdStop();
    let done = false;
    const first = controller.shutdown().then(() => {
      done = true;
    });
    expect(controller.shutdown()).toBe(controller.shutdown());
    await tick();
    expect(done).toBe(false);
    release();
    await first;
    expect(runtime.calls.filter((call) => call === "stop")).toHaveLength(1);
  });

  it("waits for a runtime still being created before stopping it", async () => {
    const runtime = fakeRuntime();
    let create: (value: FakeRuntime) => void = () => undefined;
    const ui = recorder();
    const controller = createShellController({
      createRuntime: () =>
        new Promise((resolve) => {
          create = resolve;
        }),
      ui,
      reportStartupError: () => undefined,
    });
    const booted = controller.boot();
    const stopped = controller.shutdown();
    create(runtime);
    await stopped;
    await booted;
    // The LAN listener stops before the stack it fronts.
    expect(runtime.calls).toEqual(["lan-stop", "stop"]);
    expect(ui.events.some((e) => e.startsWith("open:"))).toBe(false);
  });

  it("does not open the app when shutdown began during the boot", async () => {
    const runtime = fakeRuntime();
    const { ui, controller } = setup(runtime);
    const booted = controller.boot();
    await tick();
    const stopped = controller.shutdown();
    await runtime.settleStart({ outcome: "ready" });
    await Promise.all([booted, stopped]);
    expect(ui.events.some((e) => e.startsWith("open:"))).toBe(false);
    expect(ui.events).not.toContain("ready");
  });

  describe("repair", () => {
    const damaged: BootFailure = {
      step: "postgres",
      cause: {
        kind: "error",
        message: "damaged",
        error: new PostgresRunnerError("damaged", "damaged"),
      },
      logSource: "postgres",
      logTail: [],
    };

    async function failedOn(reason: BootFailure, goBack = false) {
      const runtime = fakeRuntime();
      const made = setup(runtime);
      made.ui.answers.goBack = goBack;
      const booted = made.controller.boot();
      await tick();
      await runtime.settleStart({ outcome: "failed", failure: reason });
      await booted;
      return { runtime, ...made };
    }

    it("asks, puts the database aside, boots, and says so once", async () => {
      const { runtime, ui, controller } = await failedOn(damaged);
      expect(ui.views.at(-1)?.canRepair).toBe(true);
      const repaired = controller.repair();
      await tick();
      // A boot that fails for another reason first does not lose the notice.
      await runtime.settleStart({ outcome: "failed", failure });
      await repaired;
      const retried = controller.retry();
      await tick();
      await runtime.settleStart({ outcome: "ready" });
      await retried;
      expect(runtime.calls).toEqual(["start", "set-aside", "start", "start"]);
      expect(ui.events.slice(-3)).toEqual([
        `open:${FAKE_ORIGIN}`,
        "ready",
        "repaired:/data/pgdata.damaged-1",
      ]);
    });

    it("changes nothing when the answer is no", async () => {
      const { runtime, ui, controller } = await failedOn(damaged);
      ui.answers.repair = false;
      await controller.repair();
      expect(runtime.calls).toEqual(["start"]);
      expect(ui.views.at(-1)?.canRepair).toBe(true);
    });

    it("is not there for any other failure", async () => {
      const { runtime, ui, controller } = await failedOn(failure);
      expect(ui.views.at(-1)?.canRepair).toBe(false);
      await controller.repair();
      expect(ui.events).not.toContain("confirm-repair");
      expect(runtime.calls).toEqual(["start"]);
    });

    it("is not there while the folder the data was moved from can be used", async () => {
      const { ui, controller } = await failedOn(damaged, true);
      expect(ui.views.at(-1)).toMatchObject({
        canRepair: false,
        detail: TEXT.repair.splashDetailGoBack,
      });
      await controller.repair();
      expect(ui.events).not.toContain("confirm-repair");
    });

    it("keeps Retry and a second Repair out while it asks, and a quit wins", async () => {
      const { runtime, ui, controller } = await failedOn(damaged);
      let answer: (yes: boolean) => void = () => undefined;
      ui.answers.repair = new Promise((resolve) => {
        answer = resolve;
      });
      const repaired = controller.repair();
      await controller.repair();
      await controller.retry();
      expect(ui.events.filter((e) => e === "confirm-repair")).toHaveLength(1);
      const stopped = controller.shutdown();
      answer(true);
      await Promise.all([repaired, stopped]);
      expect(runtime.calls).not.toContain("set-aside");
    });

    it("says why the database could not be put aside, and can be tried again", async () => {
      const { runtime, ui, controller } = await failedOn(damaged);
      const working = runtime.setDatabaseAside;
      Object.assign(runtime, {
        setDatabaseAside: () => Promise.reject(new Error("EBUSY")),
      });
      await controller.repair();
      expect(ui.events.at(-1)).toBe("repair-failed:EBUSY");
      Object.assign(runtime, { setDatabaseAside: working });
      const repaired = controller.repair();
      await tick();
      await runtime.settleStart({ outcome: "ready" });
      await repaired;
      expect(ui.events.at(-1)).toBe("repaired:/data/pgdata.damaged-1");
    });
  });

  describe("bootFailed (the cue for a move's way back)", () => {
    it("follows the failure in the splash, on the first attempt and on each retry", async () => {
      const runtime = fakeRuntime();
      const { ui, controller } = setup(runtime);
      const booted = controller.boot();
      await tick();
      await runtime.settleStart({ outcome: "failed", failure });
      await booted;
      expect(ui.events.slice(-2)).toEqual([
        `splash:${TEXT.bootFailedTitle}`,
        "boot-failed",
      ]);
      const retried = controller.retry();
      await tick();
      await runtime.settleStart({ outcome: "failed", failure });
      await retried;
      expect(ui.events.filter((e) => e === "boot-failed")).toHaveLength(2);
    });

    it("follows a runtime that could not be created", async () => {
      const { ui, controller } = setup(
        new ConfigError("invalid", "config.json: ports is missing."),
      );
      await controller.boot();
      expect(ui.events.slice(-2)).toEqual([
        `splash:${TEXT.startupErrorTitle}`,
        "boot-failed",
      ]);
    });

    it("is not called for a boot that succeeds, and may be left out", async () => {
      const runtime = fakeRuntime();
      const { ui, controller } = setup(runtime);
      const booted = controller.boot();
      await tick();
      await runtime.settleStart({ outcome: "ready" });
      await booted;
      expect(ui.events).not.toContain("boot-failed");

      const failing = fakeRuntime();
      const bare = recorder();
      const { bootFailed: _omitted, ...withoutHook } = bare;
      const second = createShellController({
        createRuntime: () => Promise.resolve(failing),
        ui: withoutHook,
        reportStartupError: () => undefined,
      });
      const secondBoot = second.boot();
      await tick();
      await failing.settleStart({ outcome: "failed", failure });
      await expect(secondBoot).resolves.toBeUndefined();
    });
  });
});
