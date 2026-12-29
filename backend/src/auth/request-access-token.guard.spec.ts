import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { extractTsComments } from "../common/repo-paths.util";

/**
 * Which token a request presents is read in one place, `accessTokenOf`
 * (`src/auth/request-access-token.ts`).
 *
 * `AccountDelegateGuard` once matched the scheme itself, case-sensitively,
 * while passport-jwt does not: a delegate's token the guard did not see was
 * authenticated as the owner (GHSA-w2fp-hw5j-hvc9). A second reading is that
 * defect waiting, so any other file that parses a bearer header or reads the
 * session cookie is listed here with the reason it may.
 */
const SRC_ROOT = join(__dirname, "..");

const ALLOWED: ReadonlyMap<string, string> = new Map([
  ["auth/request-access-token.ts", "the one reader"],
  [
    "auth/pat-access/pat-bearer.ts",
    "the one reader of a personal access token, which is not a session token",
  ],
  [
    "mcp/mcp-http.controller.ts",
    "sole authenticator of its own route, which takes no session token",
  ],
  [
    "oauth/oauth-debug-logger.middleware.ts",
    "names the kind of credential in a log line; decides nothing",
  ],
  [
    "oauth/oauth-interaction.controller.ts",
    "sole authenticator of the consent pages, cookie only, as the token's sub",
  ],
  [
    "common/interceptors/csrf-refresh.interceptor.ts",
    "asks only whether the cookie is present",
  ],
]);

/** Matched over the whole file, so a read broken across lines still counts. */
const TOKEN_READS: readonly RegExp[] = [
  /\bfromAuthHeader\w*\s*\(/g,
  /\bheaders\s*[?!]?\s*\.\s*authorization\b/gi,
  /\bheaders\s*(\?\.|!)?\s*\[\s*["'`]authorization["'`]\s*\]/gi,
  /(\.\s*(get|header)|@Headers)\(\s*["'`]authorization["'`]\s*\)/gi,
  /\bauthorization\b[^{};]*\}\s*=[^;]*\bheaders\b/gi,
  /\bheaders\s*:\s*\{[^{}]*\bauthorization\b[^{}]*\}[^{};]*\}\s*[:=]/g,
  /startsWith\(\s*["'`]bearer/gi,
  /\/\^?\(?bearer\b/gi,
  /\bcookies\s*[?!]?\s*\.\s*auth_token\b/g,
  /\bcookies\s*(\?\.|!)?\s*\[\s*["'`]auth_token["'`]\s*\]/g,
  /\bauth_token\b[^{};]*\}\s*=[^;]*\bcookies\b/g,
  /\bcookies\s*:\s*\{[^{}]*\bauth_token\b[^{}]*\}[^{};]*\}\s*[:=]/g,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return entry.endsWith(".ts") && !entry.endsWith(".spec.ts") ? [full] : [];
  });
}

/**
 * Blank comments, keeping line numbers: prose may name the banned shape. The
 * comments come from the string-aware scanner, so the `/*` in an
 * `Accept: "text/html,..."` header does not blank the code after it.
 */
function stripComments(source: string): string {
  let code = source;
  let from = 0;
  for (const body of extractTsComments(source)) {
    const starts = [`//${body}`, `/*${body}`]
      .map((comment) => source.indexOf(comment, from))
      .filter((at) => at >= 0);
    if (starts.length === 0) continue;
    const start = Math.min(...starts);
    from = start + 2 + body.length;
    code =
      code.slice(0, start) +
      code.slice(start, from).replace(/[^\n]/g, " ") +
      code.slice(from);
  }
  return code;
}

function tokenReads(source: string): number[] {
  const code = stripComments(source);
  const lines = TOKEN_READS.flatMap((read) =>
    [...code.matchAll(read)].map(
      (match) => code.slice(0, match.index).split("\n").length,
    ),
  );
  return [...new Set(lines)].sort((a, b) => a - b);
}

describe("a request's access token is read in one place", () => {
  const reads = new Map(
    sourceFiles(SRC_ROOT).map((file) => [
      relative(SRC_ROOT, file).split("\\").join("/"),
      tokenReads(readFileSync(file, "utf8")),
    ]),
  );

  it("finds source files to scan", () => {
    expect(reads.size).toBeGreaterThan(100);
  });

  it("has no reader outside accessTokenOf and the listed exceptions", () => {
    const offenders = [...reads]
      .filter(([file]) => !ALLOWED.has(file))
      .flatMap(([file, lines]) =>
        lines.map((line) => `${file}:${line} -- use accessTokenOf(req)`),
      );
    expect(offenders).toEqual([]);
  });

  it("lists no exception that no longer reads one", () => {
    expect([...ALLOWED.keys()].filter((f) => !reads.get(f)?.length)).toEqual(
      [],
    );
  });

  it.each([
    'if (header && header.startsWith("Bearer ")) {',
    'return cookies["auth_token"];',
    'const token = req.cookies?.["auth_token"];',
    "const token = req.cookies?.auth_token;",
    "ExtractJwt.fromAuthHeaderAsBearerToken()(req)",
    'const token = req.headers.authorization?.split(" ")[1];',
    'const header = request.headers?.["authorization"];',
    'const header = req.get("Authorization");',
    "const { authorization } = req.headers;",
    "const { auth_token: token } = req.cookies;",
    'read(@Headers("authorization") auth: string) {',
    "const { headers: { authorization } } = req;",
    "const { cookies: { auth_token: token }, ip } = req;",
    "({ headers: { authorization } }: Request) => authorization",
    "const match = /^Bearer (.+)$/.exec(header);",
    "const token = req.cookies\n  ?.auth_token;",
  ])("recognises %j", (line) => {
    expect(tokenReads(line)).toEqual([1]);
    expect(tokenReads(`/* ${line} */`)).toEqual([]);
    expect(tokenReads(line.replace(/^/gm, "// "))).toEqual([]);
  });

  it("is not blinded by a comment opener inside a string", () => {
    const source = [
      'const accept = "text/html,*/*;q=0.8";',
      "const header = req.headers.authorization;",
      "/* the end of a real comment */",
    ].join("\n");
    expect(tokenReads(source)).toEqual([2]);
  });

  it.each([
    "headers: { Authorization: `Bearer ${this.apiKey}` },",
    'res.cookie("auth_token", accessToken, options);',
    "headers?: { authorization?: unknown };",
    "fetch(url, { headers: { Authorization: header } });",
  ])("leaves %j alone", (line) => {
    expect(tokenReads(line)).toEqual([]);
  });
});
