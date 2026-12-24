// Self-test for scripts/lib/mac-system.mjs.
// Run: node --test scripts/mac-system.test.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  createHttp,
  readDockPids,
  readListeners,
  readProcesses,
} from "./lib/mac-system.mjs";

const APP = "/Applications/Monize.app";

test("readProcesses goes by the program each process runs, spaces and all", () => {
  const main = `${APP}/Contents/MacOS/Monize`;
  const helper = `${APP}/Contents/Frameworks/Monize Helper.app/Contents/MacOS/Monize Helper`;
  const text = [
    "p1\nR0\nftxt\nn/sbin/launchd",
    `p501\nR1\nftxt\nn${main}\nftxt\nn/usr/lib/dyld`,
    `p502\nR501\nftxt\nn${helper}\nftxt\nn${APP}/Contents/Resources/x.node`,
    // Something else that has one of the application's files open.
    `p503\nR1\nftxt\nn/usr/bin/tail\nftxt\nn${main}`,
    "p504\nR1\nftxt\nn/Applications/Monize.app.old/Contents/MacOS/Monize",
    "",
  ].join("\n");
  assert.deepEqual(readProcesses(text, APP), [
    { pid: 501, parent: 1, program: main },
    { pid: 502, parent: 501, program: helper },
  ]);
});

test("readListeners reads both address families and drops repeats", () => {
  const text =
    "p10\nf5\nn127.0.0.1:3380\nf6\nn127.0.0.1:3380\np11\nf7\nn*:5433\nf8\nn[::1]:5433\n";
  assert.deepEqual(readListeners(text), [
    { pid: 10, address: "127.0.0.1", port: 3380 },
    { pid: 11, address: "*", port: 5433 },
    { pid: 11, address: "[::1]", port: 5433 },
  ]);
  assert.deepEqual(readListeners(""), []);
});

test("readDockPids lists the applications in the Dock only", () => {
  const text = [
    ' 1) "Finder" ASN:0x0-0x1: ',
    '    bundleID="com.apple.finder"',
    '    pid = 300 type="Foreground" flavor=3',
    ' 2) "Monize Helper" ASN:0x0-0x2: ',
    '    pid = 301 type="UIElement" flavor=3',
  ].join("\n");
  assert.deepEqual(readDockPids(text), [300]);
});

test("createHttp carries cookies and answers null when nothing listens", async () => {
  const server = createServer((req, res) => {
    res.setHeader("set-cookie", ["a=1; Path=/; HttpOnly", "b=x=y; Path=/"]);
    res.end(req.headers.cookie);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const http = createHttp(5000);
  await http.send("GET", url);
  assert.deepEqual(await http.send("POST", url, { a: 1 }), {
    status: 200,
    text: "a=1; b=x=y",
  });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await http.send("GET", url), null);
});
