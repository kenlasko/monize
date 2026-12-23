#!/usr/bin/env node
// Installs the macOS disk image the way a person does, runs the application,
// and fails on the first thing that is not as documented. The counterpart of
// smoke-install.ps1; the CI job desktop-macos runs it against the image it has
// just built. In order:
//
//   1. The image opens and holds Monize.app beside a link to Applications; the
//      copy in /Applications has a signature that verifies, and every file the
//      shell starts from.
//   2. Started with no locale set, as Finder does, on a fresh data folder with
//      a space in its name: the frontend, the backend and the database answer,
//      the secrets are locked with the keychain, a user registers and reads
//      their accounts, and there is one icon in the Dock.
//   3. Everything listens on 127.0.0.1 only, and row-level security is on.
//   4. `--quit` stops everything, PostgreSQL included.
//   5. Opened again through macOS itself (`open`): same ports, same user.
//   6. A hard kill of the main process: the backend and frontend follow, the
//      database survives, and the next launch stops it and comes back.
//   7. The signature still verifies, so nothing was written into the
//      application, and removing the application leaves the data.
//
//   node scripts/smoke-install-mac.mjs [--dmg=<file>] [--data-dir=<new folder>]
//
// It refuses to run where /Applications/Monize.app exists. The data folder is
// removed after a pass and kept, with its logs, after a failure. The key Monize
// keeps in the login keychain ("Monize Safe Storage") is never removed: an
// earlier installation's data would be lost with it.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  ask,
  createHttp,
  dockPids,
  installProcesses,
  isAlive,
  listeners,
  startedAt,
  tryAsk,
} from "./lib/mac-system.mjs";

const INSTALL_DIR = "/Applications/Monize.app";
const EXE = `${INSTALL_DIR}/Contents/MacOS/Monize`;
/** `src/ports.ts`, DEFAULT_PORTS. */
const PORTS = { frontend: 3380, backend: 3381, postgres: 5433 };
/** `--quit` gives up after 120 s itself (`src/shell/quit-wait.ts`). */
const QUIT_TIMEOUT_MS = 150_000;
const BOOT_TIMEOUT_MS = 300_000;
const ORPHAN_EXIT_MS = 30_000;
const SETTLE_MS = 15_000;
const LOG_TAIL_LINES = 80;

/** What the installation has to hold, under Contents/Resources. */
const REQUIRED = [
  "app-update.yml",
  "backend/dist.asar",
  "backend/node_modules.asar",
  "frontend/app.asar",
  "postgres/bin/initdb",
  "postgres/bin/pg_ctl",
  "postgres/bin/postgres",
  "shell/backend-deps.cjs",
  "shell/monizeTemplate.png",
  "shell/monizeTemplate@2x.png",
  "shell/packed-app.cjs",
  "shell/parent-watch.cjs",
];

const say = (line) => process.stdout.write(`${line}\n`);
const detail = (line) => say(`    ${line}`);
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)}s`;
const flag = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

function refuse(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function newestDmg() {
  const release = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../release",
  );
  const images = fs.existsSync(release)
    ? fs.readdirSync(release).filter((name) => /^Monize-.*\.dmg$/.test(name))
    : [];
  const age = (name) => fs.statSync(path.join(release, name)).mtimeMs;
  const [newest] = images.sort((a, b) => age(b) - age(a));
  return newest && path.join(release, newest);
}

if (process.platform !== "darwin") refuse("This runs on macOS only.");
if (fs.existsSync(INSTALL_DIR)) {
  refuse(
    `${INSTALL_DIR} exists. This installs and removes it; remove it first.`,
  );
}
const dmg = flag("dmg") ?? newestDmg();
if (!dmg) refuse("No Monize-*.dmg in release/; run npm run dist:mac first.");
const dataDir = path.resolve(
  flag("data-dir") ?? path.join(os.homedir(), `monize smoke ${Date.now()}`),
);
if (fs.existsSync(dataDir)) refuse(`${dataDir} exists; pass a new folder.`);

const appEnv = { MONIZE_DATA_DIR: dataDir, MONIZE_INSECURE_SECRETS: "1" };
/** What Finder gives an application: no LANG and no LC_ variable. */
const finderEnv = Object.fromEntries(
  ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR"]
    .filter((name) => process.env[name] !== undefined)
    .map((name) => [name, process.env[name]])
    .concat([["PATH", "/usr/bin:/bin:/usr/sbin:/sbin"]]),
);

let installed = false;
let mounted = null;

async function until(what, timeoutMs, condition, watch = null) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await condition()) {
      detail(`${what} after ${seconds(start)}`);
      return;
    }
    if (watch !== null && !isAlive(watch)) {
      assert.fail(`Monize (pid ${watch}) exited while waiting for: ${what}`);
    }
    await sleep(500);
  }
  assert.fail(`timed out after ${timeoutMs / 1000}s waiting for: ${what}`);
}

const mainPid = () =>
  installProcesses(INSTALL_DIR).find(
    ({ command }) => command === EXE || command.startsWith(`${EXE} `),
  )?.pid;
const holders = (port) => [
  ...new Set(
    listeners()
      .filter((entry) => entry.port === port)
      .map((entry) => entry.pid),
  ),
];
const inData = (...parts) => path.join(dataDir, ...parts);
const readConfig = () =>
  JSON.parse(fs.readFileSync(inData("config.json"), "utf8"));
const verifySignature = () =>
  ask("/usr/bin/codesign", ["--verify", "--deep", "--strict", INSTALL_DIR]);

function install() {
  const start = Date.now();
  mounted = fs.mkdtempSync(path.join(os.tmpdir(), "monize dmg "));
  ask("/usr/bin/hdiutil", [
    ..."attach -nobrowse -readonly -noautoopen -mountpoint".split(" "),
    mounted,
    dmg,
  ]);
  assert.equal(
    fs.readlinkSync(path.join(mounted, "Applications")),
    "/Applications",
  );
  const copying = Date.now();
  installed = true;
  ask("/usr/bin/ditto", [path.join(mounted, "Monize.app"), INSTALL_DIR]);
  detail(
    `${(fs.statSync(dmg).size / 1e6).toFixed(0)} MB image opened in ${((copying - start) / 1000).toFixed(1)}s, copied in ${seconds(copying)}`,
  );
  detach();
}

function detach() {
  if (mounted === null) return;
  tryAsk("/usr/bin/hdiutil", ["detach", "-force", mounted]);
  fs.rmSync(mounted, { recursive: true, force: true });
  mounted = null;
}

/** Starts the program itself; a person's launch is `openFromFinder`. */
function launch() {
  const child = spawn(EXE, [], {
    cwd: "/",
    env: { ...finderEnv, ...appEnv },
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  detail(`started, pid ${child.pid}`);
  return child.pid;
}

async function openFromFinder() {
  const environment = Object.entries(appEnv).flatMap(([name, value]) => [
    "--env",
    `${name}=${value}`,
  ]);
  const opened = spawnSync("/usr/bin/open", [...environment, INSTALL_DIR], {
    env: finderEnv,
    encoding: "utf8",
  });
  assert.equal(opened.status, 0, `open failed: ${opened.stderr}`);
  await until("the application running", SETTLE_MS, () => mainPid() > 0);
  return mainPid();
}

async function ready(pid) {
  const http = createHttp(30_000);
  await until(
    "config.json written",
    BOOT_TIMEOUT_MS,
    () => fs.existsSync(inData("config.json")),
    pid,
  );
  for (const check of ["live", "ready"]) {
    await until(
      `/api/v1/health/${check} answering`,
      BOOT_TIMEOUT_MS,
      async () => {
        const { frontend } = readConfig().ports;
        const url = `http://127.0.0.1:${frontend}/api/v1/health/${check}`;
        return (await http.send("GET", url))?.status === 200;
      },
      pid,
    );
  }
  assert.deepEqual(
    readConfig().ports,
    PORTS,
    "the ports in config.json (a port busy on this Mac moves)",
  );
}

function answered(response, expected, what) {
  assert.ok(response !== null, `${what}: no answer`);
  assert.ok(
    expected.includes(response.status),
    `${what}: HTTP ${response.status}: ${response.text.slice(0, 400)}`,
  );
  return JSON.parse(response.text);
}

const origin = `http://127.0.0.1:${PORTS.frontend}/api/v1`;
const email = `smoke-${randomBytes(6).toString("hex")}@example.com`;
const password = `Smoke-${randomBytes(12).toString("hex")}-A1!`;

/** Registers or signs in, then reads what only that user may. */
async function enter(route, body) {
  const http = createHttp(30_000);
  const entered = answered(
    await http.send("POST", `${origin}/auth/${route}`, body),
    [200, 201],
    `POST /auth/${route}`,
  );
  assert.ok(entered.user, `${route} answered without a user`);
  assert.ok(http.cookies.has("auth_token"), `${route} set no auth_token`);
  const profile = answered(
    await http.send("GET", `${origin}/auth/profile`),
    [200],
    "GET /auth/profile",
  );
  assert.equal(profile.email, email);
  const accounts = answered(
    await http.send("GET", `${origin}/accounts`),
    [200],
    "GET /accounts",
  );
  assert.ok(Array.isArray(accounts));
}

async function quit() {
  const start = Date.now();
  const { status, signal } = spawnSync(EXE, ["--quit"], {
    env: { ...finderEnv, ...appEnv },
    stdio: "ignore",
    timeout: QUIT_TIMEOUT_MS,
  });
  assert.equal(status, 0, `--quit exited with ${status ?? signal}`);
  detail(`--quit returned after ${seconds(start)}`);
  await until(
    "nothing left running",
    SETTLE_MS,
    () => installProcesses(INSTALL_DIR).length === 0,
  );
  assert.ok(
    !fs.existsSync(inData("pgdata/postmaster.pid")),
    "PostgreSQL was not shut down cleanly",
  );
  for (const port of Object.values(PORTS)) {
    assert.deepEqual(holders(port), [], `port ${port} is still taken`);
  }
}

const steps = [
  [
    "The disk image installs, signed and complete",
    () => {
      install();
      verifySignature();
      detail(
        tryAsk("/usr/bin/codesign", ["-dv", INSTALL_DIR])
          .output.split("\n")
          .filter((line) => /^(Signature|TeamIdentifier|CodeDir)/.test(line))
          .join("; "),
      );
      const resources = `${INSTALL_DIR}/Contents/Resources`;
      for (const file of REQUIRED) {
        assert.ok(fs.existsSync(path.join(resources, file)), `no ${file}`);
      }
      const images = fs.readdirSync(
        path.join(resources, "backend/help/images"),
      );
      assert.ok(
        images.some((name) => name.endsWith(".webp")),
        "no help images",
      );
    },
  ],
  [
    "First launch",
    async () => {
      const start = Date.now();
      const pid = launch();
      await ready(pid);
      detail(`FIRST LAUNCH: usable after ${seconds(start)}`);
      const { secrets } = readConfig();
      for (const name of [
        "jwtSecret",
        "encryptionKey",
        "databasePassword",
        "databaseAppPassword",
      ]) {
        assert.equal(
          secrets[name].enc,
          "safeStorage",
          `${name} in config.json`,
        );
      }
      const ours = installProcesses(INSTALL_DIR).map((entry) => entry.pid);
      const inDock = dockPids().filter((dock) => ours.includes(dock));
      assert.deepEqual(inDock, [pid], "one Dock icon, the application's");
    },
  ],
  [
    "Register a user and read authenticated routes",
    async () => {
      await enter("register", { email, password, firstName: "Smoke" });
      const anonymous = await createHttp(30_000).send(
        "GET",
        `${origin}/accounts`,
      );
      assert.equal(anonymous?.status, 401, "accounts without signing in");
    },
  ],
  [
    "Every listener is on 127.0.0.1, with row-level security enforced",
    () => {
      const ours = installProcesses(INSTALL_DIR).map((entry) => entry.pid);
      const open = listeners().filter((entry) => ours.includes(entry.pid));
      for (const { address, port, pid } of open) {
        detail(`listening: ${address}:${port} (pid ${pid})`);
      }
      for (const port of Object.values(PORTS)) {
        assert.ok(
          open.some((entry) => entry.port === port),
          `port ${port}`,
        );
      }
      assert.deepEqual(
        open.filter((entry) => entry.address !== "127.0.0.1"),
        [],
      );
      // Logged only once the backend has checked the role it connected as.
      assert.ok(
        fs
          .readFileSync(inData("logs/backend.log"), "utf8")
          .includes('RLS_MODE=enforce verified: connected as \\"monize_app\\"'),
        "the backend did not report row-level security enforced",
      );
    },
  ],
  ["Quit with --quit", quit],
  [
    "Opened through macOS: same ports, the same user signs in",
    async () => {
      const start = Date.now();
      await ready(await openFromFinder());
      detail(`LATER LAUNCH: usable after ${seconds(start)}`);
      await enter("login", { email, password });
    },
  ],
  [
    "A hard kill: the children follow, PostgreSQL stays, the next launch recovers",
    async () => {
      const main = mainPid();
      const [backend, ...b] = holders(PORTS.backend);
      const [frontend, ...f] = holders(PORTS.frontend);
      const [postmaster, ...p] = holders(PORTS.postgres);
      assert.deepEqual([b, f, p], [[], [], []], "one listener per port");
      assert.ok(![backend, frontend].includes(main));
      const born = startedAt(postmaster);
      process.kill(main, "SIGKILL");
      await until(
        "the backend and frontend gone",
        ORPHAN_EXIT_MS,
        () => ![main, backend, frontend].some(isAlive),
      );
      assert.equal(startedAt(postmaster), born, "PostgreSQL survives the kill");
      await ready(launch());
      assert.notEqual(
        startedAt(postmaster),
        born,
        "the leftover server still runs",
      );
      await enter("login", { email, password });
      await quit();
    },
  ],
  [
    "Nothing was written into the application, and removing it keeps the data",
    () => {
      verifySignature();
      remove();
      for (const file of ["pgdata/PG_VERSION", "config.json"]) {
        assert.ok(fs.existsSync(inData(file)), `${file} is gone`);
      }
    },
  ],
];

function remove() {
  if (!installed) return;
  fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
  installed = false;
}

function report() {
  // A dialog nobody can answer, such as a keychain question, is only visible.
  if (fs.existsSync(inData("logs"))) {
    tryAsk("/usr/sbin/screencapture", ["-x", inData("logs", "screen.png")]);
  }
  say("Processes from the installation:");
  for (const { pid, parent, command } of installProcesses(INSTALL_DIR)) {
    detail(`pid ${pid} (parent ${parent}) ${command.slice(0, 200)}`);
  }
  const crashes = path.join(os.homedir(), "Library/Logs/DiagnosticReports");
  if (fs.existsSync(crashes)) {
    for (const name of fs.readdirSync(crashes)) {
      if (/^(Monize|postgres|initdb)/.test(name)) detail(`crash: ${name}`);
    }
  }
  if (!fs.existsSync(inData("logs"))) return;
  for (const name of fs.readdirSync(inData("logs"))) {
    if (!name.endsWith(".log")) continue;
    say(`\n----- ${name} (last ${LOG_TAIL_LINES} lines) -----`);
    const lines = fs.readFileSync(inData("logs", name), "utf8").split("\n");
    say(lines.slice(-LOG_TAIL_LINES).join("\n"));
  }
}

/** Stops only what runs from the copy this script installed. */
async function cleanUp() {
  if (installed && installProcesses(INSTALL_DIR).length > 0) {
    spawnSync(EXE, ["--quit"], {
      env: { ...finderEnv, ...appEnv },
      stdio: "ignore",
      timeout: QUIT_TIMEOUT_MS,
    });
    for (const { pid } of installProcesses(INSTALL_DIR)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It has gone by itself.
      }
    }
  }
  detach();
  remove();
}

say(`Disk image:  ${dmg}\nData folder: ${dataDir}`);
let current = "";
try {
  for (const [name, body] of steps) {
    current = name;
    say(`==> ${name}`);
    await body();
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
  say("\nSmoke test passed.");
} catch (error) {
  process.exitCode = 1;
  say(`\nFailed at: ${current}\n${error.stack ?? error}\n`);
  report();
  say(`\nThe data folder is kept for inspection: ${dataDir}`);
} finally {
  await cleanUp();
}
