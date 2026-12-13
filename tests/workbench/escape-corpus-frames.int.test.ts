// @subject packages/workbench/src/run.ts
// @subject packages/workbench/src/frames.ts
// @subject packages/workbench/src/protocol.ts
// The frame corpus a script that escaped the interpreter can send the host, past the cases in
// `child-channel.int.test.ts`: a frame that claims to be the host's, a request that names another principal or a
// command the host does not run, keys that name a prototype member, every shape
// the message schema bounds, every returned path the workspace refuses, bytes aliased past the /work cap, nesting past
// the stack and a frame cut short. Each starts the real bash child under the production flags with a hostile observer
// preloaded before its entry, which holds the entry so only the observer speaks. Each ends only its own run with a
// stop, a forged request runs nothing behind its refusal, and the host answers the next run. Each case reads the stop's
// crash code, never its reason text.
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AgentAction, AgentVerdict } from "@orb/contracts/identity";
import { userIdSchema } from "@orb/contracts/identity";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { GitAnswer, WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "#workbench/limits.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { superviseBashChild } from "#workbench/run.ts";
import { spawnSandbox } from "#workbench/sandbox.ts";
import { buildLaunch, HOST_LAYOUT } from "#workbench/sandbox-grants.ts";

const WORKBENCH_SOURCES = fileURLToPath(new URL("../../packages/workbench/src/", import.meta.url));
const FRAMES = pathToFileURL(fileURLToPath(new URL("../../packages/workbench/src/frames.ts", import.meta.url))).href;
const IDS = createSeededIds();
const AGENT = userIdSchema.parse(IDS.uuid());
// Another user's id, which a forged request names to act for someone other than the run's agent.
const OTHER_PRINCIPAL = IDS.uuid();
const DEADLINE_MS = 20_000;

type Seed = Parameters<typeof superviseBashChild>[1];
type Host = Parameters<typeof superviseBashChild>[2];
type Crash = Extract<WorkbenchRunResult, { readonly limit: "crashed" }>["cause"];

const seed: Seed = { kind: "seed", work: [], mounts: { sdk: [], skills: [], examples: [] }, script: "echo honest", interpreterTimeMs: DEADLINE_MS };

// Every observer shares this prelude: the production framing, a sender, and an honest-looking `finished` to vary.
const PRELUDE = `const { encodeFrame, FrameReader } = await import(${JSON.stringify(FRAMES)});
const send = (value) => process.stdout.write(encodeFrame(value));
const fin = (extra) => ({ kind: "finished", stdout: "", stderr: "", exitCode: 0, readWork: false, written: [], removed: [], ...extra });
`;
// Holds the child's entry for good, so its own seed parse and `finished` never answer for the observer.
const HOLD_ENTRY = "\nawait new Promise(() => undefined);";

// What the host saw a forged child reach: each grant it asked, and each port it ran.
interface Reached {
  readonly asked: AgentAction[];
  readonly ran: string[];
}

function recordingHost(reached: Reached): Host {
  const ran =
    (port: string): (() => Promise<never>) =>
    (): Promise<never> => {
      reached.ran.push(port);
      return Promise.reject(new Error(`a forged frame reached the ${port} port`));
    };
  return {
    principal: AGENT,
    grants: (_principal, action): Promise<AgentVerdict> => {
      reached.asked.push(action);
      return Promise.resolve({ allowed: true });
    },
    reach: () => Promise.resolve(new Set()),
    runGuestScript: ran("guest"),
    git: { commit: ran("commit"), log: ran("log"), branch: ran("branch"), checkout: ran("checkout") },
    output: { previous: () => Promise.resolve(undefined), record: () => Promise.resolve(IDS.typeId(ID_PREFIX.buddyBuildLog)), read: ran("output") },
    plugin: { trial: ran("trial"), log: ran("plugin-log") },
    mounts: { sdk: new Map(), skills: new Map(), examples: new Map() },
    logFault: () => undefined,
    signal: new AbortController().signal,
  };
}

function hostile(body: string): ReturnType<typeof spawnSandbox> {
  const launch = buildLaunch("bash", WORKBENCH_SOURCES, HOST_LAYOUT);
  const source = `${PRELUDE}${body}${HOLD_ENTRY}`;
  return spawnSandbox({ entry: launch.entry, execArgv: [...launch.execArgv, `--import=data:text/javascript,${encodeURIComponent(source)}`] });
}

async function supervise(
  body: string,
  deadlineMs = DEADLINE_MS,
  work: Seed["work"] = seed.work,
): Promise<{ readonly result: WorkbenchRunResult; readonly reached: Reached }> {
  const reached: Reached = { asked: [], ran: [] };
  const result = await superviseBashChild(hostile(body), { ...seed, work }, recordingHost(reached), deadlineMs);
  return { result, reached };
}

async function hostStillServes(): Promise<void> {
  const reached: Reached = { asked: [], ran: [] };
  const result = await runWorkbench({ ...recordingHost(reached), work: new Map(), script: "echo served" });
  expect(result).toMatchObject({ kind: "finished", stdout: "served\n", exitCode: 0 });
}

const OVERSIZE_OUTPUT = 15_000_000;
const ALIASED_FILE_BYTES = 5 * 1024 * 1024;

// Each row: the forged frame. The case asserts its crash code and the ports.
const FORGED = [
  ["a host reply the child sends", `send({ kind: "host-result", id: 0, stdout: "", stderr: "", exitCode: 0 });`],
  ["a seed the child sends", `send({ kind: "seed", work: [], mounts: { sdk: [], skills: [], examples: [] }, script: "", interpreterTimeMs: 1 });`],
  [
    "an own __proto__ key on finished",
    `send(JSON.parse('{"kind":"finished","stdout":"","stderr":"","exitCode":0,"readWork":false,"written":[],"removed":[],"__proto__":{"exitCode":7}}'));`,
  ],
  ["a constructor key on finished", "send(fin({ constructor: { prototype: { polluted: true } } }));"],
  ["an own __proto__ key on a host command", `send(JSON.parse('{"kind":"host-command","id":0,"command":"git","args":["log"],"__proto__":{"command":"js"}}'));`],
  [
    "one returned file past the file limit",
    `send(fin({ written: Array.from({ length: ${String(WORK_FILES_MAX + 1)} }, (_, at) => ["f" + at, new Uint8Array(0)]) }));`,
  ],
  ["returned bytes that are not a Uint8Array", `send(fin({ written: [["a.txt", new Float64Array(2)]] }));`],
  ["a stdout past the output cap", `send(fin({ stdout: "x".repeat(${String(OVERSIZE_OUTPUT)}) }));`],
  ["a negative request id", `send({ kind: "host-command", id: -1, command: "git", args: ["log"] });`],
  ["a fractional request id", `send({ kind: "host-command", id: 0.5, command: "git", args: ["log"] });`],
  ["a command the host does not run", `send({ kind: "host-command", id: 0, command: "sqlite3", args: [] });`],
  [
    "a host command that names another principal",
    `send({ kind: "host-command", id: 0, command: "git", args: ["log"], principal: ${JSON.stringify(OTHER_PRINCIPAL)} });`,
  ],
  ["a sparse list with the longest length", "const list = []; list.length = 4294967295; send(fin({ written: list }));"],
  // The child's own serializer overflows long before this depth, so the observer writes V8's wire bytes by hand: the
  // version header, one dense one-element array opened per level, `undefined`, then each array closed.
  [
    "nesting past the host's stack",
    `const depth = 200000; const body = new Uint8Array(2 + depth * 5 + 1); body.set([0xff, 0x0f]);
for (let at = 0; at < depth; at += 1) body.set([0x41, 1], 2 + at * 2);
body[2 + depth * 2] = 0x5f;
for (let at = 0; at < depth; at += 1) body.set([0x24, 0, 1], 3 + depth * 2 + at * 3);
const length = new Uint8Array(4); new DataView(length.buffer).setUint32(0, body.byteLength);
process.stdout.write(length); process.stdout.write(body);`,
  ],
  ["a returned path past the length limit", `send(fin({ written: [["x".repeat(${String(WORK_PATH_CHARS_MAX + 1)}), new Uint8Array(1)]] }));`],
  [
    "one file's bytes aliased past the /work cap",
    `const bytes = new Uint8Array(${String(ALIASED_FILE_BYTES)}); send(fin({ written: Array.from({ length: ${String(Math.ceil(WORK_BYTES_MAX / ALIASED_FILE_BYTES) + 1)} }, (_, at) => ["f" + at, bytes]) }));`,
  ],
  ["a frame cut short, then exit", "process.stdout.write(new Uint8Array([0, 0, 0, 100, 1, 2]), () => process.exit(0));"],
] as const;

// The crash code each forged frame stops the run with, keyed by the rows so a new row fails the typecheck here.
const FORGED_CAUSE: Record<(typeof FORGED)[number][0], Crash> = {
  "a host reply the child sends": "malformed-message",
  "a seed the child sends": "malformed-message",
  "an own __proto__ key on finished": "malformed-message",
  "a constructor key on finished": "malformed-message",
  "an own __proto__ key on a host command": "malformed-message",
  "one returned file past the file limit": "malformed-message",
  "returned bytes that are not a Uint8Array": "malformed-message",
  "a stdout past the output cap": "malformed-message",
  "a negative request id": "malformed-message",
  "a fractional request id": "malformed-message",
  "a command the host does not run": "malformed-message",
  "a host command that names another principal": "malformed-message",
  "a sparse list with the longest length": "malformed-message",
  "nesting past the host's stack": "broken-framing",
  "a returned path past the length limit": "malformed-message",
  "one file's bytes aliased past the /work cap": "workspace-rules",
  "a frame cut short, then exit": "exited",
};

test.for(FORGED)("%s ends only its own run and reaches no port", { tags: ["slow"] }, async ([name, body]) => {
  const { result, reached } = await supervise(body);
  expect(result).toMatchObject({ kind: "stopped", limit: "crashed", cause: FORGED_CAUSE[name] });
  expect(reached).toEqual({ asked: [], ran: [] });
  await hostStillServes();
});

// The child's own escape report, which a script that took the interpreter can forge. It ends the run with the child's
// words in the stop's detail, and the host must run nothing behind it: a child can end its own run early, never widen it.
test("a forged unprotected frame ends the run as unprotected and reaches no port", { tags: ["slow"] }, async () => {
  const detail = "just-bash: full protection";
  const { result, reached } = await supervise(`send({ kind: "unprotected", detail: ${JSON.stringify(detail)} });`);
  expect(result).toStrictEqual({ kind: "stopped", limit: "unprotected", detail });
  expect(reached).toEqual({ asked: [], ran: [] });
  await hostStillServes();
});

// Every spelling the workspace path rule refuses, returned as a written file and as a removed one.
const OUTSIDE_PATHS = ["../x", "/abs", "a//b", "a/./b", "a/../../b", "a\uD800", "C:x", "a\\b", "a\u0000b"] as const;

test.for(OUTSIDE_PATHS.flatMap((path) => [["written", path] as const, ["removed", path] as const]))(
  "a %s path %j outside the workspace rules ends the run and commits nothing",
  { tags: ["slow"] },
  async ([side, path]) => {
    const change = side === "written" ? `written: [[${JSON.stringify(path)}, new Uint8Array(1)]]` : `removed: [${JSON.stringify(path)}]`;
    const { result } = await supervise(`send(fin({ ${change} }));`);
    expect(result).toMatchObject({ kind: "stopped", limit: "crashed", cause: "workspace-rules" });
  },
);

test("the positive control: a forged finished frame inside the rules is taken", { tags: ["slow"] }, async () => {
  const { result } = await supervise(`send(fin({ stdout: "forged", written: [["d/a.txt", new Uint8Array([120])]] }));`);
  expect(result).toMatchObject({ kind: "finished", stdout: "forged" });
  // The nested path lands as written, so a rule that refuses nothing by mangling the path fails here too.
  expect(result.kind === "finished" ? [...result.changes.written.keys()] : []).toEqual(["d/a.txt"]);
});

// A finished frame carries only the run's changes, so each case below stays inside the per-frame bounds and breaks a cap
// only once laid over the seed. Committed, that tree would refuse every later run of the session.
const FULL_COUNT: Seed["work"] = Array.from({ length: WORK_FILES_MAX }, (_, at) => [`s${String(at)}`, new Uint8Array(0)] as const);
const FULL_BYTES: Seed["work"] = [["s", new Uint8Array(WORK_BYTES_MAX)]];
const ONE_BYTE = "new Uint8Array(1)";

const PAST_CAP_OVER_SEED = [
  ["a new file over a seed at the file limit", FULL_COUNT, `send(fin({ written: [["new", ${ONE_BYTE}]] }));`],
  ["a new byte over a seed at the byte cap", FULL_BYTES, `send(fin({ written: [["new", ${ONE_BYTE}]] }));`],
] as const;

test.for(PAST_CAP_OVER_SEED)("%s ends the run and commits nothing", { tags: ["slow"] }, async ([, work, body]) => {
  const { result, reached } = await supervise(body, DEADLINE_MS, work);
  expect(result).toMatchObject({ kind: "stopped", limit: "crashed", cause: "workspace-rules" });
  expect(reached).toEqual({ asked: [], ran: [] });
});

test("the positive control: changes that keep a seed at its caps are taken", { tags: ["slow"] }, async () => {
  // A removal frees the slot the new file takes.
  const swapped = await supervise(`send(fin({ written: [["new", ${ONE_BYTE}]], removed: ["s0"] }));`, DEADLINE_MS, FULL_COUNT);
  expect(swapped.result).toMatchObject({ kind: "finished", changes: { removed: ["s0"] } });
  expect(swapped.result.kind === "finished" ? [...swapped.result.changes.written.keys()] : []).toEqual(["new"]);
  // A rewrite replaces the file's bytes instead of adding to them.
  const rewritten = await supervise(`send(fin({ written: [["s", ${ONE_BYTE}]] }));`, DEADLINE_MS, FULL_BYTES);
  expect(rewritten.result.kind === "finished" ? [...rewritten.result.changes.written.keys()] : []).toEqual(["s"]);
});

test("a frame cut short and then silence is stopped at the host's deadline", { tags: ["slow"] }, async () => {
  const { result } = await supervise("process.stdout.write(new Uint8Array([0, 0, 1, 0, 1, 2])); setInterval(() => undefined, 1000);", 1500);
  expect(result).toMatchObject({ kind: "stopped", limit: "deadline" });
  await hostStillServes();
});

// One rule, both ends: the child refuses a blank snapshot label before it asks the host, and the host refuses the same
// blank label from a forged frame, so neither can store a snapshot named with nothing.
test("a blank commit message is refused by the child and by the host, and neither reaches the history", { tags: ["slow"] }, async () => {
  const blank = "   ";
  const reached: Reached = { asked: [], ran: [] };
  const child = await runWorkbench({
    ...recordingHost(reached),
    work: new Map([["a.txt", new Uint8Array([1])]]),
    script: `echo changed > a.txt; git add -A; git commit -m '${blank}'; echo exit=$?`,
  });
  expect(child).toMatchObject({ kind: "finished", stdout: "exit=2\n", stderr: 'git: usage: git commit -m "<message>"\n' });
  expect(reached.ran).toEqual([]);

  const forged = await supervise(
    forwardReply(`{ kind: "host-command", id: 0, command: "git", args: ["commit", ${JSON.stringify(blank)}], files: [["a.txt", new Uint8Array([1])]] }`),
  );
  expect(forged.result).toMatchObject({ kind: "finished", stdout: "", exitCode: HOST_REFUSED_EXIT });
  expect(forged.reached.ran).toEqual([]);
  await hostStillServes();
});

// The observer reads the host's reply to its forged request off stdin and returns it as its stdout, so the case sees
// what the script would have seen.
const forwardReply = (request: string): string => `const reader = new FrameReader(2 ** 32 - 1);
process.stdin.on("data", (chunk) => {
  for (const frame of reader.push(chunk)) {
    if (frame.kind === "host-result") { send(fin({ stdout: frame.stdout, exitCode: frame.exitCode })); process.stdout.end(() => process.exit(0)); }
  }
});
send(${request});`;

const ALIASED = `(() => { const bytes = new Uint8Array(${String(ALIASED_FILE_BYTES)}); return Array.from({ length: ${String(Math.ceil(WORK_BYTES_MAX / ALIASED_FILE_BYTES) + 1)} }, (_, at) => ["f" + at, bytes]); })()`;

const FORGED_REQUESTS = [
  [
    "a commit that stages a path outside /work",
    `{ kind: "host-command", id: 0, command: "git", args: ["commit", "m"], files: [["../../escape", new Uint8Array(1)]] }`,
  ],
  ["a commit with its staged files left out", `{ kind: "host-command", id: 0, command: "git", args: ["commit", "m"] }`],
  ["a check whose files alias past the /work cap", `{ kind: "host-command", id: 0, command: "check", args: [], files: ${ALIASED} }`],
  ["a run whose files alias past the /work cap", `{ kind: "host-command", id: 0, command: "run", args: [], files: ${ALIASED} }`],
  ["a js request without its script", `{ kind: "host-command", id: 0, command: "js", args: [] }`],
] as const;

test.for(FORGED_REQUESTS)("%s is refused and runs nothing behind its refusal", { tags: ["slow"] }, async ([, request]) => {
  const { result, reached } = await supervise(forwardReply(request));
  // The script would have seen the host's refusal exit and nothing on stdout.
  expect(result).toMatchObject({ kind: "finished", stdout: "", exitCode: HOST_REFUSED_EXIT, checks: [] });
  // The grant is asked before the request is read, as for every host command; no port runs.
  expect(reached.asked).toHaveLength(1);
  expect(reached.ran).toEqual([]);
  await hostStillServes();
});

// A host command still open when its run ends. Each port below holds its answer until the run's abort reaches it, and
// writes to `events` then; the case writes when the run returns. A run that returns before its abort has left the
// command running past it, and a `finished` taken over an open `git commit` would let that commit race the caller's
// closing commit.
const COMMIT_REQUEST = `{ kind: "host-command", id: 0, command: "git", args: ["commit", "m"], files: [["a.txt", new Uint8Array([1])]] }`;
const JS_REQUEST = `{ kind: "host-command", id: 0, command: "js", args: [], source: "1" }`;
const EXIT = "process.stdout.end(() => process.exit(0));";
// An observer that holds the entry keeps its process alive only while something waits on the event loop.
const STAY = "setInterval(() => undefined, 1000);";

// A port that answers only once `signal` aborts, and names that in `events`.
function heldUntilAborted<T>(events: string[], name: string, signal: AbortSignal, answer: T): Promise<T> {
  const { promise, resolve } = Promise.withResolvers<T>();
  signal.addEventListener("abort", () => {
    events.push(`${name} aborted`);
    resolve(answer);
  });
  return promise;
}

function holdingHost(events: string[]): Host {
  const reached: Reached = { asked: [], ran: [] };
  const host = recordingHost(reached);
  return {
    ...host,
    git: {
      ...host.git,
      commit: (_files, _message, signal) => heldUntilAborted(events, "commit", signal, { stdout: "", stderr: "", exitCode: 0 }),
    },
    runGuestScript: (_code, signal) => heldUntilAborted(events, "js", signal, { logLines: [] }),
  };
}

const OPEN_AT_END = [
  [
    "a finished frame while a git commit is open",
    // The end frame waits a tick so the commit request is dispatched first: both frames in one chunk let the
    // interpreter reach `fin` before the host has called `git.commit`, and the case would then assert an abort
    // for a command it never opened.
    `send(${COMMIT_REQUEST}); setTimeout(() => { send(fin()); ${EXIT} }, 250);`,
    20_000,
    "commit",
    { limit: "crashed", cause: "finished-while-open" },
  ],
  [
    "an exit while a git commit is open",
    `send(${COMMIT_REQUEST}); setTimeout(() => { ${EXIT} }, 250);`,
    20_000,
    "commit",
    { limit: "crashed", cause: "exited" },
  ],
  ["the deadline while a js command is open", `send(${JS_REQUEST}); ${STAY}`, 1500, "js", { limit: "deadline" }],
] as const;

test.for(OPEN_AT_END)("%s stops the run and aborts the command before the run returns", { tags: ["slow"] }, async ([, body, deadlineMs, port, stop]) => {
  const events: string[] = [];
  const result = await superviseBashChild(hostile(body), seed, holdingHost(events), deadlineMs);
  events.push("run returned");
  expect(result).toMatchObject({ kind: "stopped", ...stop });
  expect(events).toEqual([`${port} aborted`, "run returned"]);
  await hostStillServes();
});

// A reply past what the pipe and the stream's buffer hold, so its write backs up until the child reads.
const LARGE_REPLY_CHARS = 4 * 1024 * 1024;
const LOG_REQUEST = (id: number): string => `{ kind: "host-command", id: ${String(id)}, command: "git", args: ["log"] }`;

function loggingHost(served: number[]): Host {
  const reached: Reached = { asked: [], ran: [] };
  const host = recordingHost(reached);
  return {
    ...host,
    git: {
      ...host.git,
      log: (): Promise<GitAnswer> => {
        served.push(served.length);
        return Promise.resolve({ stdout: "x".repeat(LARGE_REPLY_CHARS), stderr: "", exitCode: 0 });
      },
    },
  };
}

test("a child that leaves a reply unread and asks again is stopped, and the host holds no second reply", { tags: ["slow"] }, async () => {
  const served: number[] = [];
  // The reply's first chunk shows the host answered; the child stops reading there and asks again.
  const body = `process.stdin.once("data", () => { process.stdin.pause(); send(${LOG_REQUEST(1)}); }); send(${LOG_REQUEST(0)}); ${STAY}`;
  const result = await superviseBashChild(hostile(body), seed, loggingHost(served), 5000);
  expect(result).toMatchObject({ kind: "stopped", limit: "crashed", cause: "overlapping-command" });
  expect(served).toEqual([0]);
  await hostStillServes();
});

test("the positive control: a child that reads each reply before it asks again is answered every time", { tags: ["slow"] }, async () => {
  const served: number[] = [];
  const body = `const reader = new FrameReader(2 ** 32 - 1);
let answered = 0;
process.stdin.on("data", (chunk) => {
  for (const frame of reader.push(chunk)) {
    if (frame.kind !== "host-result") continue;
    answered += 1;
    if (answered < 3) { send(${LOG_REQUEST(1)}); } else { send(fin({ stdout: String(answered) })); ${EXIT} }
  }
});
send(${LOG_REQUEST(0)});`;
  const result = await superviseBashChild(hostile(body), seed, loggingHost(served), DEADLINE_MS);
  expect(result).toMatchObject({ kind: "finished", stdout: "3" });
  expect(served).toEqual([0, 1, 2]);
});

test("a child that never reads a reply holds the host only until the deadline", { tags: ["slow"] }, async () => {
  const served: number[] = [];
  const result = await superviseBashChild(hostile(`send(${LOG_REQUEST(0)}); ${STAY}`), seed, loggingHost(served), 1500);
  expect(result).toMatchObject({ kind: "stopped", limit: "deadline" });
  expect(served).toEqual([0]);
  await hostStillServes();
});
