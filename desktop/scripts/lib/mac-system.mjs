// What scripts/smoke-install-mac.mjs asks macOS, and how the answers are read.
// The readers are separate from the commands so that
// scripts/mac-system.test.mjs covers them on Linux.
import { execFileSync, spawnSync } from "node:child_process";
import process from "node:process";

const { AbortSignal, fetch } = globalThis;

/** Runs a system tool and returns what it printed; throws when it fails. */
export function ask(file, args) {
  return execFileSync(file, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** `{ code, output }` of a tool whose failure is an answer. */
export function tryAsk(file, args) {
  const { status, stdout, stderr } = spawnSync(file, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: status, output: `${stdout ?? ""}${stderr ?? ""}`.trim() };
}

/**
 * `lsof -d txt -FpRn`: the processes whose program is inside `installDir`. A
 * process's first `n` line is the file it runs. Its command line would not do:
 * the frontend and PostgreSQL's own children replace theirs with a title.
 */
export function readProcesses(text, installDir) {
  const found = [];
  let current = null;
  for (const line of text.split("\n")) {
    const value = line.slice(1);
    if (line.startsWith("p")) current = { pid: Number(value), parent: 0 };
    else if (current === null) continue;
    else if (line.startsWith("R")) current.parent = Number(value);
    else if (line.startsWith("n")) {
      if (value.startsWith(`${installDir}/`)) {
        found.push({ ...current, program: value });
      }
      current = null;
    }
  }
  return found;
}

/** `lsof -Fpn` for listening sockets: `{ pid, address, port }`, each once. */
export function readListeners(text) {
  const found = new Map();
  let pid = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    const at = line.lastIndexOf(":");
    if (!line.startsWith("n") || at < 0) continue;
    const entry = {
      pid,
      address: line.slice(1, at),
      port: Number(line.slice(at + 1)),
    };
    found.set(JSON.stringify(entry), entry);
  }
  return [...found.values()];
}

/** `lsappinfo list`: the pids of the applications that have a Dock icon. */
export function readDockPids(text) {
  return text
    .split(/^\s*\d+\) /m)
    .filter((block) => /type="Foreground"/.test(block))
    .map((block) => Number(/\bpid = (\d+)/.exec(block)?.[1]))
    .filter((pid) => pid > 0);
}

export const installProcesses = (installDir) =>
  readProcesses(
    tryAsk("/usr/sbin/lsof", ["-nP", "-d", "txt", "-FpRn"]).output,
    installDir,
  );

/** lsof exits 1 when nothing matches, which is an answer here. */
export const listeners = () =>
  readListeners(
    tryAsk("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]).output,
  );

export const dockPids = () =>
  readDockPids(tryAsk("/usr/bin/lsappinfo", ["list"]).output);

/** When the process started, which tells it from a later one with its pid. */
export const startedAt = (pid) =>
  tryAsk("/bin/ps", ["-o", "lstart=", "-p", String(pid)]).output;

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A browser's cookies, as far as signing in to Monize needs them. */
export function createHttp(timeoutMs) {
  const cookies = new Map();
  return {
    cookies,
    /** Null when nothing answered. */
    async send(method, url, body) {
      let response;
      try {
        response = await fetch(url, {
          method,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            ...(body === undefined
              ? {}
              : { "content-type": "application/json" }),
            cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        return null;
      }
      for (const line of response.headers.getSetCookie()) {
        const pair = line.split(";", 1)[0];
        const at = pair.indexOf("=");
        cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { status: response.status, text: await response.text() };
    },
  };
}
