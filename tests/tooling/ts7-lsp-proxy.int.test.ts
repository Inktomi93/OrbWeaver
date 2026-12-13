// The ts7-lsp proxy (`.claude/marketplace/plugins/ts7-lsp/proxy.mjs`) runs one TypeScript language server per git
// checkout, so a server never loads a second checkout's worlds. These cases drive the proxy over stdio with a
// fixture repository and nested lane worktrees, and read the server processes it starts and stops. A server is
// wedged with SIGSTOP to hold a request in flight, and every case kills what it wedged.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { vi } from "vitest";
import { z } from "zod";

const PROXY_REL = ".claude/marketplace/plugins/ts7-lsp/proxy.mjs";
const HEADER_END = "\r\n\r\n";
const HEADER_END_BYTES = 4;
// The `answer` binding on the first line of b.ts, which imports it from a.ts.
const ANSWER_POSITION = { line: 0, character: 9 };
const STOP_WAIT = { timeout: 15_000, interval: 100 };
// LSP error codes the proxy answers with: a retryable stop, and a checkout whose server cannot start.
const CONTENT_MODIFIED = -32_801;
const REQUEST_FAILED = -32_803;

const messageSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.object({ items: z.array(z.unknown()).optional() }).optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});
type Message = z.infer<typeof messageSchema>;
// A client without `linkSupport` gets Locations, not LocationLinks.
const definitionSchema = z.array(z.object({ uri: z.string() }));
const symbolsSchema = z.array(z.object({ name: z.string() }));

class LspError extends Error {
  readonly code: number;

  constructor(method: string, code: number, message: string) {
    super(`${method} failed: ${code} ${message}`);
    this.code = code;
  }
}

function git(cwd: string, ...args: string[]): void {
  execFixtureGit(cwd, ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args]);
}

function plantSources(dir: string): void {
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "nodenext", allowImportingTsExtensions: true }, include: ["*.ts"] }),
  );
  writeFileSync(join(dir, "a.ts"), "export const answer = 1;\n");
  writeFileSync(join(dir, "b.ts"), 'import { answer } from "./a.ts";\nexport const doubled = answer * 2;\n');
}

// A one-world checkout: b.ts imports `answer` from a.ts. Lanes are worktrees nested in the checkout's own worktrees directory.
function plantRepo(scratch: string, lanes: readonly string[]): { main: string; lanes: string[] } {
  const main = join(scratch, "main");
  mkdirSync(main);
  plantSources(main);
  writeFileSync(join(main, ".gitignore"), ".claude/\nnode_modules/\nvendor/\n");
  git(main, "init", "--quiet");
  git(main, "config", "user.email", "test@orb.local");
  git(main, "config", "user.name", "orb test");
  git(main, "add", ".");
  git(main, "commit", "--quiet", "-m", "fixture");
  const lanePaths = lanes.map((lane) => join(main, ".claude", "worktrees", lane));
  for (const lane of lanePaths) {
    git(main, "worktree", "add", "--quiet", "--detach", lane);
  }
  return { main, lanes: lanePaths };
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const fileUri = (dir: string, file: string): string => pathToFileURL(join(dir, file)).href;

class ProxyClient implements AsyncDisposable {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<number, (message: Message) => void>();
  readonly exited: Promise<number | null>;
  /** Pids this case wedged with SIGSTOP; disposal kills them. */
  readonly #wedged = new Set<number>();
  #nextId = 1;
  #buffer = Buffer.alloc(0);
  #stderr = "";

  constructor(repoRoot: string, cwd: string, args: readonly string[]) {
    this.#child = spawn(process.execPath, [join(repoRoot, PROXY_REL), ...args], { cwd });
    this.exited = new Promise((resolve) => this.#child.on("exit", resolve));
    this.#child.stderr.on("data", (chunk: Buffer) => {
      this.#stderr += chunk.toString();
    });
    this.#child.stdout.on("data", (chunk: Buffer) => this.#read(chunk));
  }

  #read(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (let headerEnd = this.#buffer.indexOf(HEADER_END); headerEnd !== -1; headerEnd = this.#buffer.indexOf(HEADER_END)) {
      const length = Number(/Content-Length: (\d+)/iu.exec(this.#buffer.subarray(0, headerEnd).toString())?.[1]);
      const end = headerEnd + HEADER_END_BYTES + length;
      if (this.#buffer.length < end) {
        return;
      }
      const message = messageSchema.parse(JSON.parse(this.#buffer.subarray(headerEnd + HEADER_END_BYTES, end).toString()));
      this.#buffer = this.#buffer.subarray(end);
      if (message.method !== undefined && message.id !== undefined) {
        this.#send({ id: message.id, result: message.method === "workspace/configuration" ? message.params?.items?.map(() => null) : null });
      } else if (typeof message.id === "number") {
        this.#pending.get(message.id)?.(message);
        this.#pending.delete(message.id);
      }
    }
  }

  #send(message: object): void {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    this.#child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`);
  }

  notify(method: string, params: object): void {
    this.#send({ method, params });
  }

  async request(method: string, params: object | null): Promise<unknown> {
    const id = this.#nextId++;
    const answered = new Promise<Message>((resolve) => this.#pending.set(id, resolve));
    this.#send({ id, method, params });
    const message = await answered;
    if (message.error !== undefined) {
      throw new LspError(method, message.error.code, message.error.message);
    }
    return message.result;
  }

  async initialize(root: string): Promise<void> {
    await this.request("initialize", { processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {} });
    this.notify("initialized", {});
  }

  open(uri: string, text: string): void {
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId: "typescript", version: 1, text } });
  }

  definition(uri: string): Promise<unknown> {
    return this.request("textDocument/definition", { textDocument: { uri }, position: ANSWER_POSITION });
  }

  /** Opens `<checkout>/b.ts` and returns the file its `answer` import resolves to. */
  async definitionFrom(checkout: string): Promise<string> {
    const uri = fileUri(checkout, "b.ts");
    this.open(uri, 'import { answer } from "./a.ts";\n');
    const [target] = definitionSchema.parse(await this.definition(uri));
    this.notify("textDocument/didClose", { textDocument: { uri } });
    return target?.uri ?? "";
  }

  async symbolNames(uri: string): Promise<string[]> {
    return symbolsSchema.parse(await this.request("textDocument/documentSymbol", { textDocument: { uri } })).map((symbol) => symbol.name);
  }

  /** Server pids by checkout, in start order, from the proxy's start lines. */
  starts(checkout: string): number[] {
    return [...this.#stderr.matchAll(/^ts7-lsp: start (.+) pid (\d+)$/gmu)].filter((match) => match[1] === checkout).map((match) => Number(match[2]));
  }

  allStarts(): number[] {
    return [...this.#stderr.matchAll(/^ts7-lsp: start .+ pid (\d+)$/gmu)].map((match) => Number(match[1]));
  }

  /** The pid of the first server started for a checkout; a proxy that started none fails here. */
  serverPid(checkout: string): number {
    const [pid] = this.starts(checkout);
    if (pid === undefined) {
      throw new Error(`no server started for ${checkout}:\n${this.#stderr}`);
    }
    return pid;
  }

  stops(): string {
    return [...this.#stderr.matchAll(/^ts7-lsp: stop .+$/gmu)].map((match) => match[0]).join("\n");
  }

  wedge(pid: number): void {
    this.#wedged.add(pid);
    process.kill(pid, "SIGSTOP");
  }

  terminate(): void {
    this.#child.kill("SIGTERM");
  }

  async [Symbol.asyncDispose](): Promise<void> {
    for (const pid of this.#wedged) {
      if (isRunning(pid)) {
        process.kill(pid, "SIGKILL");
      }
    }
    this.#child.stdin.end();
    await this.exited;
  }
}

async function failure(pending: Promise<unknown>): Promise<LspError> {
  try {
    await pending;
  } catch (error) {
    if (error instanceof LspError) {
      return error;
    }
    throw error;
  }
  throw new Error("the request was answered, not refused");
}

test("each checkout gets its own server, and a removed worktree's server exits", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(repo.main)).toBe(fileUri(repo.main, "a.ts"));
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  const mainPid = client.serverPid(repo.main);
  const lanePid = client.serverPid(lane);
  expect(isRunning(mainPid)).toBe(true);
  expect(isRunning(lanePid)).toBe(true);
  expect(lanePid).not.toBe(mainPid);

  git(repo.main, "worktree", "remove", "--force", lane);
  await vi.waitFor(() => expect(isRunning(lanePid)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`checkout removed ${lane}`);
  expect(isRunning(mainPid)).toBe(true);
  expect(await client.definitionFrom(repo.main)).toBe(fileUri(repo.main, "a.ts"));
});

test("a nested repository that is not a worktree is served by the checkout around it", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, []);
  const vendored = join(repo.main, "vendor", "clone");
  mkdirSync(vendored, { recursive: true });
  plantSources(vendored);
  git(vendored, "init", "--quiet");
  await using client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(vendored)).toBe(fileUri(vendored, "a.ts"));
  expect(client.starts(vendored)).toEqual([]);
  expect(client.allStarts()).toEqual([client.serverPid(repo.main)]);
});

test("an idle lane server stops and the next request starts a fresh one", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  // 0.02 minutes is 1.2 seconds.
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1", "--idle-minutes=0.02"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  const first = client.serverPid(lane);
  // A notification with no document goes to every server but is not activity, so it cannot hold a server awake.
  const keepAwake = setInterval(() => client.notify("workspace/didChangeConfiguration", { settings: {} }), 300);
  try {
    await vi.waitFor(() => expect(isRunning(first)).toBe(false), STOP_WAIT);
  } finally {
    clearInterval(keepAwake);
  }
  expect(client.stops()).toContain(`idle ${lane}`);
  expect(isRunning(client.serverPid(repo.main))).toBe(true);

  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  expect(client.starts(lane)).toHaveLength(2);
});

test("past the server cap the least recently used idle lane server stops", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["first", "second"]);
  const [first = "", second = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--max-servers=2"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(first)).toBe(fileUri(first, "a.ts"));
  const firstPid = client.serverPid(first);
  expect(isRunning(firstPid)).toBe(true);
  expect(await client.definitionFrom(second)).toBe(fileUri(second, "a.ts"));
  await vi.waitFor(() => expect(isRunning(firstPid)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`evicted ${first}`);
  expect(isRunning(client.serverPid(repo.main))).toBe(true);
});

test("at the cap with every lane server busy, a new lane is refused and nothing is evicted", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["first", "second"]);
  const [first = "", second = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--max-servers=2"]);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(first)).toBe(fileUri(first, "a.ts"));
  const firstPid = client.serverPid(first);
  client.wedge(firstPid);
  const held = client.definition(fileUri(first, "b.ts"));

  const refusal = await failure(client.definition(fileUri(second, "b.ts")));
  expect(refusal.code).toBe(CONTENT_MODIFIED);
  expect(refusal.message).toContain("busy");
  expect(client.starts(second)).toEqual([]);
  expect(isRunning(firstPid)).toBe(true);
  expect(client.stops()).toBe("");

  process.kill(firstPid, "SIGKILL");
  expect((await failure(held)).code).toBe(CONTENT_MODIFIED);
});

test("a server killed mid-request answers ContentModified and the next request gets a fresh server", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  const first = client.serverPid(lane);
  client.wedge(first);
  const held = client.definition(fileUri(lane, "b.ts"));

  process.kill(first, "SIGKILL");
  const cutOff = await failure(held);
  expect(cutOff.code).toBe(CONTENT_MODIFIED);
  expect(client.stops()).toContain(`exited ${lane}`);
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  expect(client.starts(lane)).toHaveLength(2);
});

test("an evicted lane's unsaved buffer and later edits reach its next server once", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["first", "second"]);
  const [first = "", second = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--max-servers=2"]);
  await client.initialize(repo.main);
  const uri = fileUri(first, "b.ts");
  client.open(uri, "export const fromBuffer = 1;\n");
  expect(await client.symbolNames(uri)).toEqual(["fromBuffer"]);

  expect(await client.definitionFrom(second)).toBe(fileUri(second, "a.ts"));
  await vi.waitFor(() => expect(client.stops()).toContain(`evicted ${first}`), STOP_WAIT);
  // The change that starts the next server, as an insertion at the start of line 1.
  client.notify("textDocument/didChange", {
    textDocument: { uri, version: 2 },
    contentChanges: [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, text: "export const added = 2;\n" }],
  });
  expect(await client.symbolNames(uri)).toEqual(["fromBuffer", "added"]);
  expect(client.starts(first)).toHaveLength(2);
});

test("a worktree whose server cannot start fails alone", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(repo.main)).toBe(fileUri(repo.main, "a.ts"));
  // A half-finished removal: the worktree's `.git` file names an admin directory that is gone, so git refuses it.
  rmSync(join(repo.main, ".git", "worktrees", "lane"), { recursive: true });

  const refusal = await failure(client.definition(fileUri(lane, "b.ts")));
  expect(refusal.code).toBe(REQUEST_FAILED);
  expect(client.stops()).toContain("failed: Command failed: git ls-files");
  expect(await client.definitionFrom(repo.main)).toBe(fileUri(repo.main, "a.ts"));
  expect(isRunning(client.serverPid(repo.main))).toBe(true);
});

test("initialize answers with an error when the session's server cannot start", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, []);
  // A compiler that exits at once, so the server dies before it answers initialize.
  const bin = join(repo.main, "node_modules", "@typescript", "native", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "tsc"), "process.exit(1);\n");
  await using client = new ProxyClient(repoRoot, repo.main, []);

  const refusal = await failure(client.request("initialize", { processId: process.pid, rootUri: pathToFileURL(repo.main).href, capabilities: {} }));
  expect(refusal.code).toBe(REQUEST_FAILED);
  expect(client.stops()).toContain(`exited ${repo.main}`);
});

test("a server past the RSS ceiling is replaced on the next request", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, []);
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1", "--rss-ceiling-mib=1"]);
  await client.initialize(repo.main);
  const first = client.serverPid(repo.main);

  await vi.waitFor(() => expect(isRunning(first)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`rss ceiling 1 MiB ${repo.main}`);
  // The sweep keeps stopping the replacement too; the client retries a request the stop cut off.
  await vi.waitFor(async () => expect(await client.definitionFrom(repo.main)).toBe(fileUri(repo.main, "a.ts")), STOP_WAIT);
  expect(client.starts(repo.main).length).toBeGreaterThan(1);
});

test("shutdown answers even when a server is wedged", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  client.wedge(client.serverPid(lane));

  expect(await client.request("shutdown", null)).toBeNull();
});

test("SIGTERM ends the proxy cleanly and no server outlives it", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  const pids = client.allStarts();
  expect(pids).toHaveLength(2);
  expect(nonEmpty(pids).every(isRunning)).toBe(true);

  client.terminate();
  expect(await client.exited).toBe(0);
  await vi.waitFor(() => expect(nonEmpty(pids).filter(isRunning)).toEqual([]), STOP_WAIT);
});

test("closing the proxy's input ends every server, including a wedged one", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  const client = new ProxyClient(repoRoot, repo.main, []);
  await client.initialize(repo.main);
  expect(await client.definitionFrom(lane)).toBe(fileUri(lane, "a.ts"));
  const pids = client.allStarts();
  expect(pids).toHaveLength(2);
  const lanePid = client.serverPid(lane);
  // A wedged server never reads the end of its input; the proxy must kill it before it exits. Not `wedge`, whose
  // disposal would kill it first and hide the proxy's own kill.
  process.kill(lanePid, "SIGSTOP");
  try {
    await client[Symbol.asyncDispose]();
    await vi.waitFor(() => expect(nonEmpty(pids).filter(isRunning)).toEqual([]), STOP_WAIT);
  } finally {
    if (isRunning(lanePid)) {
      process.kill(lanePid, "SIGKILL");
    }
  }
});
