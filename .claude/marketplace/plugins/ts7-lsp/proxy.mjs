// Runs one TypeScript 7.1 native language server per git checkout and routes each LSP message to the server of
// the checkout that holds its document. The session's checkout is the proxy's cwd; a lane worktree is a nested
// checkout, a directory under it with its own `.git` file or directory.
// One server per checkout is a memory guard: tsgo keeps a dropped project's parsed files alive in its parse cache,
// so a single server that loads worktree after worktree grows without bound. Each server here only ever holds
// its own checkout's worlds.
// Each server loads every typecheck world up front. tsgo searches references only in projects it has loaded, and
// it loads a project only when one of its files is opened, so without this a find-references on a kit or contracts
// symbol misses every other world. Root `references` alone do not load projects, so this opens one file per world.
// The root `tsconfig.json` is a solution file referencing every world, so files in worlds with other names
// (`tsconfig.node.json`, the test worlds, the router and showcase author configs) map to their real program.
// A worktree server stops after an idle period, when its checkout is deleted, or when the server count passes
// the cap (least recently used first). Any server whose RSS passes the ceiling restarts on its next message.
// Bound: each server stays under the RSS ceiling, so the proxy's servers stay under the cap times the ceiling
// (32 GiB with the defaults below); normal use is about 3.5 GiB per live checkout. The session's own server never
// idles out. `soak.mjs` measures it.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

// LSP base-protocol framing: a header block ends with CRLF CRLF, and its length is four bytes.
const HEADER_END = "\r\n\r\n";
const HEADER_END_BYTES = 4;
const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;
const KIB_PER_MIB = 1024;
const { values: options } = parseArgs({
  options: {
    // A checkout's worlds take about 12 seconds to load and hold 3 to 4 GiB. Ten minutes keeps a lane's server
    // warm across its test and typecheck runs, and frees the memory soon after the lane goes quiet.
    "idle-minutes": { type: "string", default: "10" },
    // The session's server plus three lane servers: about 14 GiB in use, 32 GiB at worst with each at the ceiling.
    "max-servers": { type: "string", default: "4" },
    // One checkout's worlds settle at 3 to 4 GiB, and a lane that opens many fixture files reaches about 6 GiB.
    // A server past this is leaking, not working.
    "rss-ceiling-mib": { type: "string", default: "8192" },
    "sweep-seconds": { type: "string", default: "30" },
  },
});
const IDLE_MS = Number(options["idle-minutes"]) * MS_PER_MINUTE;
const MAX_SERVERS = Number(options["max-servers"]);
const RSS_CEILING_MIB = Number(options["rss-ceiling-mib"]);
const SWEEP_MS = Number(options["sweep-seconds"]) * MS_PER_SECOND;
const STOP_DEADLINE_MS = 5000;
// The client retries a request that fails with ContentModified, so a request cut off by a stop gets a fresh server.
const CONTENT_MODIFIED = -32_801;
const PROXY_ID_PREFIX = "ts7-lsp:";
const STOP_REASON = { idle: "idle", removed: "checkout removed", evicted: "evicted", rss: "rss ceiling", exited: "exited", exit: "exit" };

const root = process.cwd();
// The plugin's own repository supplies the compiler for a checkout without installed dependencies.
const pluginRepo = join(import.meta.dirname, "../../../..");
const TSC_BIN = "node_modules/@typescript/native/bin/tsc";

/** @type {Map<string, Server>} */
const servers = new Map();
/** Documents the client has open, so a restarted server reopens them: uri to languageId and version. */
const openDocuments = new Map();
/** Server-initiated requests, renamed so ids from different servers cannot collide at the client. */
const serverRequests = new Map();
let nextProxyId = 1;
let clientInitialize;

const log = (line) => process.stderr.write(`ts7-lsp: ${line}\n`);
const frame = (message) => {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`;
};
const toClient = (message) => process.stdout.write(frame(message));

function frameReader(onMessage) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf(HEADER_END);
      if (headerEnd === -1) {
        return;
      }
      const length = Number(/Content-Length: (\d+)/iu.exec(buffer.subarray(0, headerEnd).toString())?.[1]);
      const end = headerEnd + HEADER_END_BYTES + length;
      if (buffer.length < end) {
        return;
      }
      const message = JSON.parse(buffer.subarray(headerEnd + HEADER_END_BYTES, end).toString());
      buffer = buffer.subarray(end);
      onMessage(message);
    }
  };
}

// The nearest checkout holding the document: a directory under the root with its own `.git`, else the root.
function checkoutOf(uri) {
  if (!uri?.startsWith("file:")) {
    return root;
  }
  let dir = dirname(fileURLToPath(uri));
  const fromRoot = relative(root, dir);
  if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
    return root;
  }
  while (dir !== root) {
    if (existsSync(join(dir, ".git"))) {
      return dir;
    }
    dir = dirname(dir);
  }
  return root;
}

const documentUri = (params) => params?.textDocument?.uri ?? params?.item?.uri;

// One file per world: every tracked tsconfig that compiles files, the set `scripts/typecheck.ts` checks. The file
// is one the config's own program includes, so opening it loads that world.
function worldFiles(checkout, base) {
  const ts = createRequire(join(base, "package.json"))("typescript");
  const configs = execFileSync("git", ["ls-files", "*tsconfig*.json"], { cwd: checkout, encoding: "utf8" }).split("\n").filter(Boolean);
  const files = [];
  for (const config of configs) {
    const parsed = ts.getParsedCommandLineOfConfigFile(join(checkout, config), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
    const file = parsed?.fileNames.find((name) => !(name.endsWith(".d.ts") || name.includes("/node_modules/")));
    if (file !== undefined) {
      files.push(file);
    }
  }
  return [...new Set(files)];
}

const languageIdOf = (file) => (file.endsWith(".tsx") ? "typescriptreact" : "typescript");

class Server {
  checkout;
  child;
  lastUsed = Date.now();
  /** Client request ids this server still owes an answer, to method. */
  inflight = new Map();
  preOpened = new Set();
  #queue = [];
  #ready = false;
  #calls = new Map();
  started;

  constructor(checkout) {
    this.checkout = checkout;
    const base = [checkout, root, pluginRepo].find((dir) => existsSync(join(dir, TSC_BIN)));
    this.child = spawn(process.execPath, [join(base, TSC_BIN), "--lsp", "--stdio"], { cwd: checkout, stdio: ["pipe", "pipe", "inherit"] });
    this.child.stdout.on(
      "data",
      frameReader((message) => this.#receive(message)),
    );
    this.child.on("exit", () => stop(this, STOP_REASON.exited));
    // A write that races the server's death fails on the pipe; the exit handler above already retires the server.
    this.child.stdin.on("error", (error) => log(`write ${checkout}: ${error.message}`));
    const uri = pathToFileURL(checkout).href;
    this.started = this.#call("initialize", {
      ...clientInitialize,
      rootUri: uri,
      rootPath: checkout,
      workspaceFolders: [{ uri, name: basename(checkout) }],
    }).then((result) => {
      this.#write({ jsonrpc: "2.0", method: "initialized", params: {} });
      this.#openWorlds(base);
      this.#ready = true;
      for (const message of this.#queue.splice(0)) {
        this.#write(message);
      }
      return result;
    });
  }

  // A stopped server's pipe is ended; what still reaches it, such as a queued message, is dropped.
  #write(message) {
    if (this.child.stdin.writable) {
      this.child.stdin.write(frame(message));
    }
  }

  #call(method, params) {
    const id = `${PROXY_ID_PREFIX}${nextProxyId++}`;
    this.#write({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve) => this.#calls.set(id, resolve));
  }

  #openWorlds(base) {
    for (const file of worldFiles(this.checkout, base)) {
      const uri = pathToFileURL(file).href;
      this.preOpened.add(uri);
      this.#write({
        jsonrpc: "2.0",
        method: "textDocument/didOpen",
        params: { textDocument: { uri, languageId: languageIdOf(file), version: 0, text: readFileSync(file, "utf8") } },
      });
    }
    // A restarted server reopens what the client still holds open, from disk: the client skips a second didOpen.
    for (const [uri, { languageId, version }] of openDocuments) {
      const file = fileURLToPath(uri);
      if (!this.preOpened.has(uri) && checkoutOf(uri) === this.checkout && existsSync(file)) {
        this.#write({
          jsonrpc: "2.0",
          method: "textDocument/didOpen",
          params: { textDocument: { uri, languageId, version, text: readFileSync(file, "utf8") } },
        });
      }
    }
  }

  #receive(message) {
    if (message.method === undefined) {
      const call = this.#calls.get(message.id);
      if (call !== undefined) {
        this.#calls.delete(message.id);
        call(message.result);
        return;
      }
      this.inflight.delete(message.id);
      toClient(message);
    } else if (message.id === undefined) {
      toClient(message);
    } else {
      const id = `${PROXY_ID_PREFIX}${nextProxyId++}`;
      serverRequests.set(id, { server: this, id: message.id });
      toClient({ ...message, id });
    }
  }

  call(method, params) {
    return this.started.then(() => this.#call(method, params));
  }

  // A client open of a pre-opened file becomes a full-text change, and its close is dropped, so the world stays loaded.
  forward(message) {
    this.lastUsed = Date.now();
    if (message.id !== undefined && message.method !== undefined) {
      this.inflight.set(message.id, message.method);
    }
    const forwarded = this.#rewrite(message);
    if (forwarded === undefined) {
      return;
    }
    if (this.#ready) {
      this.#write(forwarded);
    } else {
      this.#queue.push(forwarded);
    }
  }

  #rewrite(message) {
    const uri = message.params?.textDocument?.uri;
    if (uri === undefined || !this.preOpened.has(uri)) {
      return message;
    }
    if (message.method === "textDocument/didOpen") {
      const { version, text } = message.params.textDocument;
      return { jsonrpc: "2.0", method: "textDocument/didChange", params: { textDocument: { uri, version }, contentChanges: [{ text }] } };
    }
    return message.method === "textDocument/didClose" ? undefined : message;
  }

  // `ps` reads another process's RSS on Linux and macOS; Windows has no such reader, so the ceiling is off there.
  rssMiB() {
    if (process.platform === "win32") {
      return 0;
    }
    const { stdout } = spawnSync("ps", ["-o", "rss=", "-p", String(this.child.pid)], { encoding: "utf8" });
    return Number(stdout.trim()) / KIB_PER_MIB;
  }
}

// Stops a server and answers what it still owed, so the client retries on a fresh one.
function stop(server, reason) {
  if (servers.get(server.checkout) !== server) {
    return;
  }
  servers.delete(server.checkout);
  log(`stop ${reason} ${server.checkout}`);
  for (const id of server.inflight.keys()) {
    toClient({ jsonrpc: "2.0", id, error: { code: CONTENT_MODIFIED, message: `ts7-lsp: the server for ${server.checkout} stopped (${reason})` } });
  }
  for (const [id, route] of serverRequests) {
    if (route.server === server) {
      serverRequests.delete(id);
    }
  }
  if (reason !== STOP_REASON.exited) {
    server.child.stdin.end();
    setTimeout(() => server.child.kill(), STOP_DEADLINE_MS).unref();
  }
}

function serverFor(checkout) {
  const running = servers.get(checkout);
  if (running !== undefined) {
    return running;
  }
  // Evict the least recently used idle lane server; with every server busy the cap gives way for this one.
  if (servers.size >= MAX_SERVERS) {
    const idle = [...servers.values()].filter((candidate) => candidate.checkout !== root && candidate.inflight.size === 0);
    const oldest = idle.toSorted((a, b) => a.lastUsed - b.lastUsed)[0];
    if (oldest !== undefined) {
      stop(oldest, STOP_REASON.evicted);
    }
  }
  const server = new Server(checkout);
  servers.set(checkout, server);
  log(`start ${checkout} pid ${server.child.pid}`);
  return server;
}

function trackOpenDocument(message) {
  const document = message.params?.textDocument;
  if (message.method === "textDocument/didOpen") {
    openDocuments.set(document.uri, { languageId: document.languageId, version: document.version });
  } else if (message.method === "textDocument/didChange" && openDocuments.has(document.uri)) {
    openDocuments.get(document.uri).version = document.version;
  } else if (message.method === "textDocument/didClose") {
    openDocuments.delete(document.uri);
  }
}

async function shutdownAll(id) {
  await Promise.all([...servers.values()].map((server) => server.call("shutdown", null)));
  toClient({ jsonrpc: "2.0", id, result: null });
}

async function initialize(message) {
  clientInitialize = message.params;
  toClient({ jsonrpc: "2.0", id: message.id, result: await serverFor(root).started });
}

// Exits once every server has closed, or at the deadline after killing the ones that have not.
function exitAll() {
  const stopping = [...servers.values()];
  const closed = stopping.map((server) => new Promise((resolve) => server.child.once("exit", resolve)));
  for (const server of stopping) {
    stop(server, STOP_REASON.exit);
  }
  void Promise.all(closed).then(() => process.exit(0));
  setTimeout(() => {
    for (const server of stopping) {
      server.child.kill();
    }
    process.exit(0);
  }, STOP_DEADLINE_MS);
}

function fromClient(message) {
  if (message.method === undefined) {
    const route = serverRequests.get(message.id);
    serverRequests.delete(message.id);
    route?.server.forward({ ...message, id: route.id });
    return;
  }
  switch (message.method) {
    case "initialize":
      void initialize(message);
      return;
    case "initialized":
      return;
    case "shutdown":
      void shutdownAll(message.id);
      return;
    case "exit":
      exitAll();
      return;
    case "$/cancelRequest": {
      [...servers.values()].find((server) => server.inflight.has(message.params.id))?.forward(message);
      return;
    }
    default:
      break;
  }
  const uri = documentUri(message.params);
  if (uri !== undefined) {
    trackOpenDocument(message);
    serverFor(checkoutOf(uri)).forward(message);
  } else if (message.id !== undefined) {
    serverFor(root).forward(message);
  } else {
    for (const server of servers.values()) {
      server.forward(message);
    }
  }
}

function sweep() {
  const now = Date.now();
  for (const server of [...servers.values()]) {
    const lane = server.checkout !== root;
    if (lane && !existsSync(server.checkout)) {
      stop(server, STOP_REASON.removed);
    } else if (lane && server.inflight.size === 0 && now - server.lastUsed > IDLE_MS) {
      stop(server, STOP_REASON.idle);
    } else if (server.rssMiB() > RSS_CEILING_MIB) {
      stop(server, `${STOP_REASON.rss} ${RSS_CEILING_MIB} MiB`);
    }
  }
}

setInterval(sweep, SWEEP_MS).unref();
process.stdin.on("data", frameReader(fromClient));
process.stdin.on("end", exitAll);
process.on("SIGTERM", exitAll);
