// The bash Worker: one just-bash interpreter over the seeded workspace, then the files that changed, then exit.
//
// SECURITY: just-bash runs without VM isolation, so this Worker is the boundary and the host treats it as hostile once a
// script runs. It reaches no disk, no database and no network: every filesystem below is in memory, curl does not exist
// because no `network` or `fetch` is passed, python and javascript are off, and sqlite3 is outside the built-in list.
// The host commands are stubs that post one request to the host and print its answer; they run nothing here, and the
// host re-checks the agent's grant before it acts. The host started this Worker with an empty environment, a heap
// limit and a deadline it enforces by terminating the Worker.
import { parentPort, workerData } from "node:worker_threads";
import type { Command, ExecResult } from "just-bash";
import { Bash, decodeBytesToUtf8, defineCommand, InMemoryFs, MountableFs } from "just-bash";
import { BASH_BUILTINS, HOST_COMMAND_NAMES } from "./commands.ts";
import type { HostCommand } from "./contract/index.ts";
import { HOST_COMMANDS, READ_ONLY_MOUNTS } from "./contract/index.ts";
import { SCRATCH_BYTES_MAX, WORK_BYTES_MAX } from "./limits.ts";
import type { FileEntry, HostCommandReply, WorkerMessage } from "./protocol.ts";
import { bashWorkerSeedSchema, hostCommandReplySchema } from "./protocol.ts";
import { readOnlyFs } from "./read-only-fs.ts";

const WORK_ROOT = "/work";

function requirePort(): NonNullable<typeof parentPort> {
  if (parentPort === null) {
    throw new Error("workbench bash worker: missing parent port");
  }
  return parentPort;
}

const port = requirePort();
const seed = bashWorkerSeedSchema.parse(workerData);

function seededFs(entries: readonly FileEntry[], maxTotalBytes?: number): InMemoryFs {
  const fs = new InMemoryFs(undefined, maxTotalBytes === undefined ? {} : { maxTotalBytes });
  for (const [path, bytes] of entries) {
    fs.writeFileSync(`/${path}`, bytes);
  }
  return fs;
}

const work = seededFs(seed.work, WORK_BYTES_MAX);
const fs = new MountableFs({
  base: new InMemoryFs(undefined, { maxTotalBytes: SCRATCH_BYTES_MAX }),
  mounts: [
    { mountPoint: WORK_ROOT, filesystem: work },
    ...READ_ONLY_MOUNTS.map((mount) => ({ mountPoint: `/${mount}`, filesystem: readOnlyFs(seededFs(seed.mounts[mount])) })),
  ],
});

let nextRequest = 0;
const replies = new Map<number, (reply: HostCommandReply) => void>();
port.on("message", (value: unknown) => {
  const reply = hostCommandReplySchema.parse(value);
  const settle = replies.get(reply.id);
  replies.delete(reply.id);
  settle?.(reply);
});

function askHost(request: Omit<Extract<WorkerMessage, { readonly kind: "host-command" }>, "kind" | "id">): Promise<ExecResult> {
  const id = nextRequest;
  nextRequest += 1;
  const { promise, resolve } = Promise.withResolvers<ExecResult>();
  replies.set(id, ({ stdout, stderr, exitCode }) => resolve({ stdout, stderr, exitCode }));
  port.postMessage({ kind: "host-command", id, ...request } satisfies WorkerMessage);
  return promise;
}

async function workFiles(): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  for (const path of work.getAllPaths()) {
    // A symbolic link or a directory is not a workspace file; only regular files leave the Worker.
    if ((await work.lstat(path)).isFile) {
      entries.push([path.slice(1), await work.readFileBuffer(path)]);
    }
  }
  return entries;
}

const usage = (name: string, text: string): ExecResult => ({ stdout: "", stderr: `${name}: ${text}\n`, exitCode: 2 });

const HOST_STUBS: Readonly<Record<HostCommand, (name: string) => Command>> = {
  js: (name) =>
    defineCommand(name, async (args, ctx) => {
      if (args.length > 1) {
        return usage(name, "usage: js [script-file] (reads the script from stdin without a file)");
      }
      const file = args[0];
      const source = file === undefined ? decodeBytesToUtf8(ctx.stdin) : await ctx.fs.readFile(ctx.fs.resolvePath(ctx.cwd, file), "utf8");
      return await askHost({ command: "js", args, source });
    }),
  check: (name) =>
    defineCommand(name, async (args) =>
      args.length > 0 ? usage(name, "usage: check (compiles /work)") : await askHost({ command: "check", args, files: await workFiles() }),
    ),
};

const bash = new Bash({
  fs,
  cwd: WORK_ROOT,
  python: false,
  javascript: false,
  commands: [...BASH_BUILTINS],
  customCommands: HOST_COMMANDS.flatMap((command) => HOST_COMMAND_NAMES[command].map((name) => HOST_STUBS[command](name))),
  executionLimitProfile: "hardened",
  executionLimits: { maxExecutionTimeMs: seed.interpreterTimeMs },
  defenseInDepth: true,
});

const seeded = new Map(seed.work.map(([path, bytes]) => [path, bytes]));
// A filesystem refusal inside a redirection, such as the /work byte cap or a read-only mount, rejects the whole exec
// instead of failing its command. The script ends there with the refusal on stderr, and the files it wrote before
// still come back.
async function execScript(): Promise<ExecResult> {
  try {
    return await bash.exec(seed.script);
  } catch (error) {
    return { stdout: "", stderr: `bash: ${error instanceof Error ? error.message : "the script failed"}\n`, exitCode: 1 };
  }
}

const result = await execScript();
const after = await workFiles();
const present = new Set(after.map(([path]) => path));
const written = after.filter(([path, bytes]) => {
  const before = seeded.get(path);
  return before === undefined || Buffer.compare(before, bytes) !== 0;
});
port.postMessage({
  kind: "finished",
  stdout: result.stdout,
  stderr: result.stderr,
  exitCode: result.exitCode,
  written,
  removed: [...seeded.keys()].filter((path) => !present.has(path)),
} satisfies WorkerMessage);
port.close();
