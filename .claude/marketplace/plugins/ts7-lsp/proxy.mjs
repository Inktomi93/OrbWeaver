// Runs one TypeScript 7.1 native language server per git checkout and routes each LSP message to the server of
// the checkout that holds its document. The session's checkout is the proxy's cwd. A lane is a git worktree under
// it: a directory whose `.git` file points into a `worktrees/` admin directory. Any other nested repository belongs
// to the checkout around it.
// One server per checkout is a memory guard: tsgo keeps a dropped project's parsed files alive in its parse cache,
// so a single server that loads worktree after worktree grows without bound. Each server here only ever holds
// its own checkout's worlds.
// Each server loads every typecheck world up front. tsgo searches references only in projects it has loaded, and
// it loads a project only when one of its files is opened, so without this a find-references on a kit or contracts
// symbol misses every other world. Root `references` alone do not load projects, so this opens one file per world.
// The root `tsconfig.json` is a solution file referencing every world, so files in worlds with other names
// (`tsconfig.node.json`, the test worlds, the router and showcase author configs) map to their real program.
// The proxy holds the text of every document the client has open, applying each change itself. A server that
// starts, or starts again, opens those documents from that text, so a stop never loses an unsaved buffer.
// A lane server stops after an idle period with no request or document change, when its checkout is deleted, or
// when a new checkout needs its slot (least recently used first). The server cap is hard: past it, a request for a
// new lane is refused while every lane server has a request in flight. Any server whose RSS passes the ceiling is
// stopped and starts again on its next message.
// Bound: at most the cap of servers, each stopped at the next sweep once past the ceiling: 32 GiB with the
// defaults below. Normal use is about 3.5 GiB per live checkout. The session's own server never idles out.
// `soak.mjs` measures it.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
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
// How long a stop or a shutdown waits for a server before giving up on it.
const STOP_DEADLINE_MS = 5000;
// The client retries a request that fails with ContentModified, so a request cut off by a stop gets a fresh server.
const CONTENT_MODIFIED = -32_801;
const REQUEST_FAILED = -32_803;
const PROXY_ID_PREFIX = "ts7-lsp:";
const STOP_REASON = { idle: "idle", removed: "checkout removed", evicted: "evicted", rss: "rss ceiling", exited: "exited", exit: "exit", failed: "failed" };
const DOCUMENT_SYNC = new Set(["textDocument/didOpen", "textDocument/didChange", "textDocument/didClose", "textDocument/didSave"]);

const root = process.cwd();
// The plugin's own repository supplies the compiler for a checkout without installed dependencies.
const pluginRepo = join(import.meta.dirname, "../../../..");
const TSC_BIN = "node_modules/@typescript/native/bin/tsc";

/** @type {Map<string, Server>} */
const servers = new Map();
/** Every server process not yet exited, stopped ones included. */
const children = new Set();
/** Documents the client has open: uri to languageId, version and current text. */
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
const replyError = (id, code, message) => toClient({ jsonrpc: "2.0", id, error: { code, message } });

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

// A linked worktree's `.git` is a file naming its admin directory, `<repository>/.git/worktrees/<name>`.
function isWorktree(dir) {
  const dotGit = join(dir, ".git");
  if (!(existsSync(dotGit) && statSync(dotGit).isFile())) {
    return false;
  }
  const gitdir = /^gitdir: (.+)$/mu.exec(readFileSync(dotGit, "utf8"))?.[1];
  return gitdir !== undefined && basename(dirname(gitdir.trim())) === "worktrees";
}

// The nearest worktree holding the document, else the root.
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
    if (isWorktree(dir)) {
      return dir;
    }
    dir = dirname(dir);
  }
  return root;
}

const documentUri = (params) => params?.textDocument?.uri ?? params?.item?.uri;

// LSP positions count UTF-16 code units, as JavaScript strings do.
function offsetAt(text, { line, character }) {
  let offset = 0;
  for (let current = 0; current < line; current++) {
    const next = text.indexOf("\n", offset);
    if (next === -1) {
      return text.length;
    }
    offset = next + 1;
  }
  return Math.min(offset + character, text.length);
}

function applyChanges(text, changes) {
  return changes.reduce(
    (current, change) =>
      change.range === undefined
        ? change.text
        : current.slice(0, offsetAt(current, change.range.start)) + change.text + current.slice(offsetAt(current, change.range.end)),
    text,
  );
}

function trackOpenDocument(message) {
  const document = message.params.textDocument;
  if (message.method === "textDocument/didOpen") {
    openDocuments.set(document.uri, { languageId: document.languageId, version: document.version, text: document.text });
  } else if (message.method === "textDocument/didChange") {
    const open = openDocuments.get(document.uri);
    if (open !== undefined) {
      open.version = document.version;
      open.text = applyChanges(open.text, message.params.contentChanges);
    }
  } else if (message.method === "textDocument/didClose") {
    openDocuments.delete(document.uri);
  }
}

// One file per world: every tracked tsconfig that compiles files, the set `scripts/typecheck.ts` checks. The file
// is one the config's own program includes, so opening it loads that world.
function worldFiles(checkout, base) {
  const ts = createRequire(join(base, "package.json"))("typescript");
  const configs = execFileSync("git", ["ls-files", "*tsconfig*.json"], { cwd: checkout, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split("\n")
    .filter(Boolean);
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
  /** The proxy's own requests to this server, to their settle functions. */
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
    children.add(this.child);
    this.child.on("exit", () => {
      children.delete(this.child);
      stop(this, STOP_REASON.exited);
    });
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
      try {
        this.#openDocuments(base);
      } catch (error) {
        stop(this, `${STOP_REASON.failed}: ${error.message}`, REQUEST_FAILED);
        throw error;
      }
      this.#ready = true;
      for (const message of this.#queue.splice(0)) {
        this.#write(message);
      }
      return result;
    });
    // `stop` answers the client for a server that never started; nothing else waits on this rejection.
    this.started.catch(() => undefined);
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
    return new Promise((resolve, reject) => this.#calls.set(id, { resolve, reject }));
  }

  // Every world from disk, then each document the client holds open in this checkout from the proxy's copy.
  #openDocuments(base) {
    const documents = new Map();
    for (const file of worldFiles(this.checkout, base)) {
      const uri = pathToFileURL(file).href;
      this.preOpened.add(uri);
      documents.set(uri, { languageId: languageIdOf(file), version: 0, text: readFileSync(file, "utf8") });
    }
    for (const [uri, document] of openDocuments) {
      if (checkoutOf(uri) === this.checkout) {
        documents.set(uri, document);
      }
    }
    for (const [uri, { languageId, version, text }] of documents) {
      this.#write({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, languageId, version, text } } });
    }
  }

  #receive(message) {
    if (message.method === undefined) {
      const call = this.#calls.get(message.id);
      if (call !== undefined) {
        this.#calls.delete(message.id);
        call.resolve(message.result);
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

  /** Rejects every request the proxy itself still waits on, such as `initialize` or `shutdown`. */
  abandonCalls(reason) {
    for (const { reject } of this.#calls.values()) {
      reject(new Error(`ts7-lsp: the server for ${this.checkout} stopped (${reason})`));
    }
    this.#calls.clear();
  }

  // Document changes reach a server only once it is ready: before that, its start opens the proxy's copy of each
  // document, which already holds them. A client open of a pre-opened file becomes a full-text change, and its
  // close is dropped, so the world stays loaded.
  forward(message, { activity = true } = {}) {
    if (activity) {
      this.lastUsed = Date.now();
    }
    if (message.id !== undefined && message.method !== undefined) {
      this.inflight.set(message.id, message.method);
    }
    if (DOCUMENT_SYNC.has(message.method) && !this.#ready) {
      return;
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

// Stops a server and answers what it still owed. A transient stop answers ContentModified, so the client retries
// on a fresh server; a server that cannot start answers RequestFailed.
function stop(server, reason, code = CONTENT_MODIFIED) {
  if (servers.get(server.checkout) !== server) {
    return;
  }
  servers.delete(server.checkout);
  log(`stop ${reason} ${server.checkout}`);
  for (const id of server.inflight.keys()) {
    replyError(id, code, `ts7-lsp: the server for ${server.checkout} stopped (${reason})`);
  }
  server.abandonCalls(reason);
  for (const [id, route] of serverRequests) {
    if (route.server === server) {
      serverRequests.delete(id);
    }
  }
  if (reason !== STOP_REASON.exited) {
    server.child.stdin.end();
    setTimeout(() => server.child.kill("SIGKILL"), STOP_DEADLINE_MS).unref();
  }
}

// The server for a checkout, started if needed. At the cap it takes the slot of the least recently used lane
// server with no request in flight; the session's own server takes the oldest lane slot even then. With no slot
// it returns undefined.
function serverFor(checkout) {
  const running = servers.get(checkout);
  if (running !== undefined) {
    return running;
  }
  if (servers.size >= MAX_SERVERS) {
    const lanes = [...servers.values()].filter((candidate) => candidate.checkout !== root).toSorted((a, b) => a.lastUsed - b.lastUsed);
    const slot = lanes.find((candidate) => candidate.inflight.size === 0) ?? (checkout === root ? lanes[0] : undefined);
    if (slot === undefined) {
      return;
    }
    stop(slot, STOP_REASON.evicted);
  }
  const server = new Server(checkout);
  servers.set(checkout, server);
  log(`start ${checkout} pid ${server.child.pid}`);
  return server;
}

async function shutdownAll(id) {
  const deadline = new Promise((resolve) => setTimeout(resolve, STOP_DEADLINE_MS).unref());
  await Promise.race([Promise.allSettled([...servers.values()].map((server) => server.call("shutdown", null))), deadline]);
  toClient({ jsonrpc: "2.0", id, result: null });
}

async function initialize(message) {
  clientInitialize = message.params;
  try {
    toClient({ jsonrpc: "2.0", id: message.id, result: await serverFor(root).started });
  } catch (error) {
    replyError(message.id, REQUEST_FAILED, error.message);
  }
}

// Exits once every server has closed, or at the deadline after killing the ones that have not.
// A server stopped earlier may still be closing, so this waits on every child, not only the running servers.
// Every stop armed its SIGKILL before this deadline, so a child that ignores the end of its input dies first.
function exitAll() {
  const closed = [...children].map((child) => new Promise((resolve) => child.once("exit", resolve)));
  for (const server of [...servers.values()]) {
    stop(server, STOP_REASON.exit);
  }
  void Promise.all(closed).then(() => process.exit(0));
  setTimeout(() => process.exit(0), STOP_DEADLINE_MS);
}

function routeDocumentMessage(message, uri) {
  if (DOCUMENT_SYNC.has(message.method)) {
    trackOpenDocument(message);
  }
  const checkout = checkoutOf(uri);
  const server = serverFor(checkout);
  if (server !== undefined) {
    server.forward(message);
  } else if (message.id !== undefined) {
    replyError(message.id, CONTENT_MODIFIED, `ts7-lsp: all ${MAX_SERVERS} servers are busy; ${checkout} waits for a free one`);
  }
}

function fromClient(message) {
  if (message.method === undefined) {
    const route = serverRequests.get(message.id);
    serverRequests.delete(message.id);
    route?.server.forward({ ...message, id: route.id }, { activity: false });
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
      [...servers.values()].find((server) => server.inflight.has(message.params.id))?.forward(message, { activity: false });
      return;
    }
    default:
      break;
  }
  const uri = documentUri(message.params);
  if (uri !== undefined) {
    routeDocumentMessage(message, uri);
  } else if (message.id !== undefined) {
    serverFor(root)?.forward(message);
  } else {
    for (const server of servers.values()) {
      server.forward(message, { activity: false });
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
