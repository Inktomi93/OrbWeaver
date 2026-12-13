// Soak client for the ts7-lsp proxy: replays the LSP tool's traffic and prints each server's RSS per visit.
// A visit opens a file, asks documentSymbol, hover, definition and references on its first symbol, then closes it.
// Visits rotate through the root checkout and every `--checkout`, as lanes editing in their worktrees do.
// Usage: node soak.mjs [--root=<checkout>] [--checkout=<nested checkout>]... [--files=<n>] [--idle=<seconds>]
//   [--remove-checkout=<worktree>] [--gc] [--heap-profile=<dir>] [--proxy=<proxy.mjs>] [--proxy-arg=<arg>]...
//   --remove-checkout runs `git worktree remove --force` on that worktree after the visits, to show the sweep.
// RSS comes from `ps`, so the script runs on Linux and macOS.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HEADER_END = "\r\n\r\n";
const HEADER_END_BYTES = 4;
const REQUEST_TIMEOUT_MS = 180_000;
const KIB_PER_MIB = 1024;
const MS_PER_SECOND = 1000;
const WORKSPACE_SYMBOL_EVERY = 5;
const LOG_VERBOSITY_INFO = 3;
const IDLE_SAMPLE_SECONDS = 15;
const SOURCE_GLOBS = ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "tooling/src/**/*.ts", "tests/**/*.test.ts", "tests/**/*.ct.tsx"];

const { values: args } = parseArgs({
  options: {
    root: { type: "string", default: process.cwd() },
    checkout: { type: "string", multiple: true, default: [] },
    proxy: { type: "string", default: join(import.meta.dirname, "proxy.mjs") },
    "proxy-arg": { type: "string", multiple: true, default: [] },
    files: { type: "string", default: "40" },
    idle: { type: "string", default: "0" },
    "remove-checkout": { type: "string" },
    gc: { type: "boolean", default: false },
    "heap-profile": { type: "string" },
  },
});
const root = args.root;
const write = (line) => process.stdout.write(`${line}\n`);

const proxy = spawn(process.execPath, [args.proxy, ...args["proxy-arg"]], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
let nextId = 1;
const pending = new Map();
/** Server pid to checkout, from the proxy's start and stop lines. */
const live = new Map();
const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / MS_PER_SECOND);

proxy.stderr.on("data", (chunk) => {
  for (const line of chunk.toString().split("\n").filter(Boolean)) {
    const start = /^ts7-lsp: start (.+) pid (\d+)$/u.exec(line);
    if (start !== null) {
      live.set(Number(start[2]), start[1]);
    }
    const stop = /^ts7-lsp: stop (.+) (\/\S+)$/u.exec(line);
    if (stop !== null) {
      for (const [pid, checkout] of live) {
        if (checkout === stop[2]) {
          live.delete(pid);
        }
      }
    }
    write(`# ${seconds()}s ${line}`);
  }
});

function send(message) {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  proxy.stdin.write(`Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`);
}

function request(method, params) {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), REQUEST_TIMEOUT_MS);
    pending.set(id, (message) => {
      clearTimeout(timer);
      resolve(message.result);
    });
  });
}

function receive(message) {
  if (message.method !== undefined && message.id !== undefined) {
    // Answer as the LSP tool does: no configuration and no dynamic registration.
    send({ id: message.id, result: message.method === "workspace/configuration" ? message.params.items.map(() => null) : null });
  } else if (message.id !== undefined) {
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
}

let buffer = Buffer.alloc(0);
proxy.stdout.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    const headerEnd = buffer.indexOf(HEADER_END);
    const length = Number(/Content-Length: (\d+)/iu.exec(buffer.subarray(0, Math.max(headerEnd, 0)).toString())?.[1]);
    if (headerEnd === -1 || buffer.length < headerEnd + HEADER_END_BYTES + length) {
      return;
    }
    receive(JSON.parse(buffer.subarray(headerEnd + HEADER_END_BYTES, headerEnd + HEADER_END_BYTES + length).toString()));
    buffer = buffer.subarray(headerEnd + HEADER_END_BYTES + length);
  }
});

// RSS of every server the proxy runs, by checkout when the proxy names it, and their total.
function serverRss() {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss="], { encoding: "utf8" }).trim().split("\n");
  const children = rows.map((row) => row.trim().split(/\s+/u).map(Number)).filter(([, ppid]) => ppid === proxy.pid);
  const label = (pid) => (live.has(pid) ? relative(root, live.get(pid)) || "." : `pid${pid}`);
  const parts = children.map(([pid, , rss]) => [label(pid), Math.round(rss / KIB_PER_MIB)]);
  const total = parts.reduce((sum, [, mib]) => sum + mib, 0);
  return `${total}\t${parts.map(([checkout, mib]) => `${checkout}=${mib}`).join(" ")}`;
}

async function sample() {
  if (args.gc) {
    await request("custom/runGC", null);
  }
  return `${seconds()}\t${serverRss()}`;
}

function pickFiles(count) {
  const tracked = execFileSync("git", ["ls-files", ...SOURCE_GLOBS], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const step = Math.max(1, Math.floor(tracked.length / count));
  return tracked.filter((_, index) => index % step === 0).slice(0, count);
}

function firstSymbolPosition(symbols) {
  const symbol = symbols?.[0];
  return symbol?.selectionRange?.start ?? symbol?.location?.range.start;
}

async function visit(file) {
  const uri = pathToFileURL(file).href;
  const textDocument = { uri };
  const languageId = file.endsWith(".tsx") ? "typescriptreact" : "typescript";
  send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId, version: 1, text: readFileSync(file, "utf8") } } });
  const position = firstSymbolPosition(await request("textDocument/documentSymbol", { textDocument }));
  if (position !== undefined) {
    await request("textDocument/hover", { textDocument, position });
    await request("textDocument/definition", { textDocument, position });
    await request("textDocument/references", { textDocument, position, context: { includeDeclaration: true } });
  }
  send({ method: "textDocument/didClose", params: { textDocument } });
}

await request("initialize", {
  processId: process.pid,
  rootUri: pathToFileURL(root).href,
  workspaceFolders: [{ uri: pathToFileURL(root).href, name: "root" }],
  capabilities: { textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } }, workspace: { configuration: true } },
  initializationOptions: {
    ...JSON.parse(readFileSync(join(import.meta.dirname, ".lsp.json"), "utf8")).typescript.initializationOptions,
    logVerbosity: LOG_VERBOSITY_INFO,
  },
});
send({ method: "initialized", params: {} });
// The proxy opens one file per world when a server starts; a first request waits for those projects to load.
await request("workspace/symbol", { query: "createRoot" });
write("visit\tseconds\ttotal_mib\tper_server_mib");
write(`0\t${await sample()}`);

const checkouts = [root, ...args.checkout];
for (const [index, rel] of pickFiles(Number(args.files)).entries()) {
  const file = join(checkouts[index % checkouts.length], rel);
  if (!existsSync(file)) {
    continue;
  }
  await visit(file);
  if ((index + 1) % WORKSPACE_SYMBOL_EVERY === 0) {
    await request("workspace/symbol", { query: "Settings" });
  }
  write(`${index + 1}\t${await sample()}\t${relative(root, file)}`);
}
if (args["remove-checkout"] !== undefined) {
  execFileSync("git", ["worktree", "remove", "--force", args["remove-checkout"]], { cwd: root });
  write(`# ${seconds()}s removed ${args["remove-checkout"]}`);
}
// Idle samples show the idle stop and the removed-checkout stop, and what the servers hand back meanwhile.
for (let waited = 0; waited < Number(args.idle); waited += IDLE_SAMPLE_SECONDS) {
  await sleep(IDLE_SAMPLE_SECONDS * MS_PER_SECOND);
  write(`idle\t${await sample()}`);
}
if (args["heap-profile"] !== undefined) {
  write(`# heap profile ${JSON.stringify(await request("custom/saveHeapProfile", { dir: args["heap-profile"] }))}`);
}
await request("shutdown", null);
send({ method: "exit" });
proxy.stdin.end();
