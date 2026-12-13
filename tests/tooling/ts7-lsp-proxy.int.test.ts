// The ts7-lsp proxy (`.claude/marketplace/plugins/ts7-lsp/proxy.mjs`) runs one TypeScript language server per git
// checkout, so a server never loads a second checkout's worlds. These cases drive the proxy over stdio with a
// fixture repository and a nested lane worktree, and read the server processes it starts and stops.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { vi } from "vitest";
import { z } from "zod";

const PROXY_REL = ".claude/marketplace/plugins/ts7-lsp/proxy.mjs";
const HEADER_END = "\r\n\r\n";
const HEADER_END_BYTES = 4;
// `answer` in `import { answer } from "./a.ts";`, the first line of b.ts.
const ANSWER_POSITION = { line: 0, character: 9 };
const STOP_WAIT = { timeout: 15_000, interval: 100 };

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

function git(cwd: string, ...args: string[]): void {
  execFixtureGit(cwd, ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args]);
}

// A one-world checkout: b.ts imports `answer` from a.ts. Lanes are worktrees nested under `.claude/worktrees/`.
function plantRepo(scratch: string, lanes: readonly string[]): { main: string; lanes: string[] } {
  const main = join(scratch, "main");
  mkdirSync(main);
  writeFileSync(
    join(main, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "nodenext", allowImportingTsExtensions: true }, include: ["*.ts"] }),
  );
  writeFileSync(join(main, "a.ts"), "export const answer = 1;\n");
  writeFileSync(join(main, "b.ts"), 'import { answer } from "./a.ts";\nexport const doubled = answer * 2;\n');
  writeFileSync(join(main, ".gitignore"), ".claude/\n");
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

class ProxyClient implements AsyncDisposable {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<number, (message: Message) => void>();
  #nextId = 1;
  #buffer = Buffer.alloc(0);
  #stderr = "";

  constructor(repoRoot: string, cwd: string, args: readonly string[]) {
    this.#child = spawn(process.execPath, [join(repoRoot, PROXY_REL), ...args], { cwd });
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
      throw new Error(`${method} failed: ${message.error.code} ${message.error.message}`);
    }
    return message.result;
  }

  async initialize(root: string): Promise<void> {
    await this.request("initialize", { processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {} });
    this.notify("initialized", {});
  }

  /** Opens `<checkout>/b.ts` and returns the file its `answer` import resolves to. */
  async definitionFrom(checkout: string): Promise<string> {
    const uri = pathToFileURL(join(checkout, "b.ts")).href;
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId: "typescript", version: 1, text: 'import { answer } from "./a.ts";\n' } });
    const [target] = definitionSchema.parse(await this.request("textDocument/definition", { textDocument: { uri }, position: ANSWER_POSITION }));
    this.notify("textDocument/didClose", { textDocument: { uri } });
    return target?.uri ?? "";
  }

  /** Server pids by checkout, in start order, from the proxy's start lines. */
  starts(checkout: string): number[] {
    return [...this.#stderr.matchAll(/^ts7-lsp: start (.+) pid (\d+)$/gmu)].filter((match) => match[1] === checkout).map((match) => Number(match[2]));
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

  async [Symbol.asyncDispose](): Promise<void> {
    const exited = new Promise((resolve) => this.#child.on("exit", resolve));
    this.#child.stdin.end();
    await exited;
  }
}

test("each checkout gets its own server, and a removed worktree's server exits", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(repo.main)).toBe(pathToFileURL(join(repo.main, "a.ts")).href);
  expect(await client.definitionFrom(lane)).toBe(pathToFileURL(join(lane, "a.ts")).href);
  const mainPid = client.serverPid(repo.main);
  const lanePid = client.serverPid(lane);
  expect(isRunning(mainPid)).toBe(true);
  expect(isRunning(lanePid)).toBe(true);
  expect(lanePid).not.toBe(mainPid);

  git(repo.main, "worktree", "remove", "--force", lane);
  await vi.waitFor(() => expect(isRunning(lanePid)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`checkout removed ${lane}`);
  expect(isRunning(mainPid)).toBe(true);
  expect(await client.definitionFrom(repo.main)).toBe(pathToFileURL(join(repo.main, "a.ts")).href);
});

test("an idle lane server stops and the next request starts a fresh one", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["lane"]);
  const [lane = ""] = repo.lanes;
  // 0.02 minutes is 1.2 seconds.
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1", "--idle-minutes=0.02"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(lane)).toBe(pathToFileURL(join(lane, "a.ts")).href);
  const first = client.serverPid(lane);
  await vi.waitFor(() => expect(isRunning(first)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`idle ${lane}`);
  const mainPid = client.serverPid(repo.main);
  expect(isRunning(mainPid)).toBe(true);

  expect(await client.definitionFrom(lane)).toBe(pathToFileURL(join(lane, "a.ts")).href);
  expect(client.starts(lane)).toHaveLength(2);
});

test("past the server cap the least recently used lane server stops", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, ["first", "second"]);
  const [first = "", second = ""] = repo.lanes;
  await using client = new ProxyClient(repoRoot, repo.main, ["--max-servers=2"]);
  await client.initialize(repo.main);

  expect(await client.definitionFrom(first)).toBe(pathToFileURL(join(first, "a.ts")).href);
  const firstPid = client.serverPid(first);
  expect(isRunning(firstPid)).toBe(true);
  expect(await client.definitionFrom(second)).toBe(pathToFileURL(join(second, "a.ts")).href);
  await vi.waitFor(() => expect(isRunning(firstPid)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`evicted ${first}`);
  const mainPid = client.serverPid(repo.main);
  expect(isRunning(mainPid)).toBe(true);
});

test("a server past the RSS ceiling is replaced on the next request", { tags: ["slow"] }, async ({ scratch, repoRoot }) => {
  const repo = plantRepo(scratch, []);
  await using client = new ProxyClient(repoRoot, repo.main, ["--sweep-seconds=1", "--rss-ceiling-mib=1"]);
  await client.initialize(repo.main);
  const first = client.serverPid(repo.main);

  await vi.waitFor(() => expect(isRunning(first)).toBe(false), STOP_WAIT);
  expect(client.stops()).toContain(`rss ceiling 1 MiB ${repo.main}`);
  // The sweep keeps stopping the replacement too; the client retries a request the stop cut off.
  await vi.waitFor(async () => expect(await client.definitionFrom(repo.main)).toBe(pathToFileURL(join(repo.main, "a.ts")).href), STOP_WAIT);
  expect(client.starts(repo.main).length).toBeGreaterThan(1);
});
