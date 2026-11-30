// The bash child process: one just-bash interpreter over the seeded workspace, then the files that changed, then exit.
// ASSUMES(single-replica): the reply table and counters belong to this one run's child process, which no other run or
// replica shares; a replica coordinates runs at the buddy domain's session rows, never inside a child.
//
// SECURITY: just-bash runs without VM isolation, so the host treats this process as hostile once a script runs. Node's
// permission model is the boundary: the host started it with no file write, network, child process or worker right,
// reads granted only for the code it loads, an empty environment, a heap limit and a deadline (`sandbox.ts`). Inside
// that, every filesystem is in memory, curl does not exist because no `network` or `fetch` is passed, python and
// javascript are off, and sqlite3 is outside the built-in list. The host commands are stubs that send one request to
// the host and print its answer; they run nothing here, and the host re-checks the agent's grant before it acts.
// just-bash's defense-in-depth layer runs in its process-lifetime mode, which freezes host intrinsics for good, and
// the run is refused unless that layer reports full protection.
import type { Command, DefenseInDepthConfig, ExecResult } from "just-bash";
import { Bash, DefenseInDepthBox, decodeBytesToUtf8, defineCommand, InMemoryFs, MountableFs } from "just-bash";
import { absentInterpreterCommands } from "./absent-interpreters.ts";
import { BASH_BUILTINS, BUILD_OUTPUT_DIRECTORY, HOST_COMMAND_NAMES, LOGS_PLUGIN_ARG } from "./commands.ts";
import type { HostCommand } from "./contract/index.ts";
import { HOST_COMMANDS, READ_ONLY_MOUNTS } from "./contract/index.ts";
import { gitCommand } from "./git-command.ts";
import { finishWithHost, readHostFrames, sendToHost } from "./host-channel.ts";
import { OUTPUT_CHARS_MAX, SCRATCH_BYTES_MAX, WORK_BYTES_MAX, WORK_FILES_MAX } from "./limits.ts";
import type { BashSeed, ChildMessage, FileEntry, HostCommandReply } from "./protocol.ts";
import { childMessageSchema, hostMessageSchema } from "./protocol.ts";
import { readOnlyFs } from "./read-only-fs.ts";
import { HOST_REFUSED_EXIT, malformedLine } from "./refusal-line.ts";
import { workspaceFs } from "./workspace-fs.ts";

const WORK_ROOT = "/work";
const DEFENSE: DefenseInDepthConfig = { enabled: true, processLifetimeIntrinsicHardening: true };

const replies = new Map<number, (reply: HostCommandReply) => void>();
const { promise: seeded, resolve: seedReceived } = Promise.withResolvers<BashSeed>();
readHostFrames((value) => {
  const message = hostMessageSchema.parse(value);
  if (message.kind === "seed") {
    seedReceived(message);
    return;
  }
  const settle = replies.get(message.id);
  replies.delete(message.id);
  settle?.(message);
});
const seed = await seeded;

function seededFs(entries: readonly FileEntry[], maxTotalBytes?: number): InMemoryFs {
  const fs = new InMemoryFs(undefined, maxTotalBytes === undefined ? {} : { maxTotalBytes });
  for (const [path, bytes] of entries) {
    fs.writeFileSync(`/${path}`, bytes);
  }
  return fs;
}

const work = seededFs(seed.work, WORK_BYTES_MAX);
// Set by any read of a /work file's contents; the host then hands the model the run's output uncompressed.
let readWork = false;
const fs = new MountableFs({
  base: new InMemoryFs(undefined, { maxTotalBytes: SCRATCH_BYTES_MAX }),
  mounts: [
    {
      mountPoint: WORK_ROOT,
      filesystem: workspaceFs(work, () => {
        readWork = true;
      }),
    },
    ...READ_ONLY_MOUNTS.map((mount) => ({ mountPoint: `/${mount}`, filesystem: readOnlyFs(seededFs(seed.mounts[mount])) })),
  ],
});

let nextRequest = 0;
type HostAnswer = ExecResult & { readonly files?: readonly FileEntry[] };

// The host stops the run on a request its message schema refuses, because a forged frame is the only source it
// expects. An honest script can still pass the schema's bounds with a long argument, many arguments, a long `js` script
// or a large file set, so each request meets the host's own schema here first, and one past it is refused as an
// ordinary command: the script goes on and the run keeps its changes.
function askHost(request: Omit<Extract<ChildMessage, { readonly kind: "host-command" }>, "kind" | "id">): Promise<HostAnswer> {
  const message = { kind: "host-command", id: nextRequest, ...request } satisfies ChildMessage;
  if (!childMessageSchema.safeParse(message).success) {
    return Promise.resolve({ stdout: "", stderr: malformedLine(request.command, "size"), exitCode: HOST_REFUSED_EXIT });
  }
  nextRequest += 1;
  const { promise, resolve } = Promise.withResolvers<HostAnswer>();
  replies.set(message.id, ({ stdout, stderr, exitCode, files }) =>
    resolve(files === undefined ? { stdout, stderr, exitCode } : { stdout, stderr, exitCode, files }),
  );
  sendToHost(message);
  return promise;
}

// /work holds no symbolic links (`workspace-fs.ts`), so every entry that is not a directory is a regular file.
async function workFiles(): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  for (const path of work.getAllPaths()) {
    if ((await work.lstat(path)).isFile) {
      entries.push([path.slice(1), await work.readFileBuffer(path)]);
    }
  }
  return entries;
}

// The build output lands in /work past its write admission, so it is counted first, all or nothing: entries count
// directories as the admission does (`workspace-fs.ts`), and bytes count file contents as the /work cap does. An
// output that does not fit would otherwise end the run as a hostile child, at the host's check of what it returns.
function buildOutputFits(current: readonly FileEntry[], output: readonly FileEntry[]): boolean {
  const root = `/${BUILD_OUTPUT_DIRECTORY}`;
  const outsideBuild = (path: string): boolean => path !== root && !path.startsWith(`${root}/`);
  const entries = new Set(work.getAllPaths().filter(outsideBuild));
  for (const [path] of output) {
    const segments = path.split("/");
    for (let end = 1; end <= segments.length; end += 1) {
      entries.add(`/${segments.slice(0, end).join("/")}`);
    }
  }
  const kept = current.filter(([path]) => outsideBuild(`/${path}`));
  const bytes = [...kept, ...output].reduce((sum, [, content]) => sum + content.byteLength, 0);
  return entries.size <= WORK_FILES_MAX && bytes <= WORK_BYTES_MAX;
}

// `run tool <name> <json-args>` is the longest form.
const RUN_ARGS_MAX = 3;

const usage = (name: string, text: string): ExecResult => ({ stdout: "", stderr: `${name}: ${text}\n`, exitCode: 2 });

const HOST_STUBS: Readonly<Record<HostCommand, (name: string) => Command>> = {
  js: (name) =>
    defineCommand(name, async (args, ctx) => {
      if (args.length > 1) {
        return usage(name, "usage: js [script-file] (reads the script from stdin without a file)");
      }
      // A lone dash names standard input, as it does for node.
      const file = args[0] === "-" ? undefined : args[0];
      const source = file === undefined ? decodeBytesToUtf8(ctx.stdin) : await ctx.fs.readFile(ctx.fs.resolvePath(ctx.cwd, file), "utf8");
      return await askHost({ command: "js", args, source });
    }),
  git: () =>
    gitCommand({
      work,
      workFiles,
      head: seed.work,
      askHost: (args, files) => askHost(files === undefined ? { command: "git", args } : { command: "git", args, files }),
    }),
  check: (name) =>
    defineCommand(name, async (args) =>
      args.length > 0 ? usage(name, "usage: check (compiles /work)") : await askHost({ command: "check", args, files: await workFiles() }),
    ),
  // The host answers the whole build output, which replaces the directory, so an output the build no longer makes goes.
  build: (name) =>
    defineCommand(name, async (args) => {
      if (args.length > 0) {
        return usage(name, `usage: build (compiles /work into /work/${BUILD_OUTPUT_DIRECTORY})`);
      }
      const current = await workFiles();
      const { files, ...result } = await askHost({ command: "build", args, files: current });
      if (result.exitCode === 0 && files !== undefined) {
        if (!buildOutputFits(current, files)) {
          return { stdout: "", stderr: malformedLine(name, "size"), exitCode: HOST_REFUSED_EXIT };
        }
        await work.rm(`/${BUILD_OUTPUT_DIRECTORY}`, { recursive: true, force: true });
        for (const [path, bytes] of files) {
          await work.mkdir(`/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
          await work.writeFile(`/${path}`, bytes);
        }
      }
      return result;
    }),
  run: (name) =>
    defineCommand(name, async (args) =>
      args.length > RUN_ARGS_MAX
        ? usage(name, "usage: run | run tool <name> [json-args] | run command <name> (compiles /work and runs it once)")
        : await askHost({ command: "run", args, files: await workFiles() }),
    ),
  logs: (name) =>
    defineCommand(name, async (args) => {
      if (args.length !== 1) {
        return usage(name, `usage: logs <log-id> (prints a run's full output) | logs ${LOGS_PLUGIN_ARG} (prints the installed plugin's log)`);
      }
      // The host reads the plugin's slug from the manifest among the files.
      return await askHost(args[0] === LOGS_PLUGIN_ARG ? { command: "logs", args, files: await workFiles() } : { command: "logs", args });
    }),
};

const defense = DefenseInDepthBox.getInstance(DEFENSE).getStatus();
if (defense.level !== "full" || !defense.contextualDynamicImportProtection || defense.intrinsicProtection !== "process-lifetime") {
  finishWithHost({
    kind: "unprotected",
    detail: `just-bash reports ${defense.level} defense, ${defense.intrinsicProtection} intrinsics: ${defense.reason ?? "no reason given"}`,
  } satisfies ChildMessage);
} else {
  const bash = new Bash({
    fs,
    cwd: WORK_ROOT,
    python: false,
    javascript: false,
    commands: [...BASH_BUILTINS],
    customCommands: [
      ...HOST_COMMANDS.flatMap((command) => HOST_COMMAND_NAMES[command].map((name) => HOST_STUBS[command](name))),
      ...absentInterpreterCommands(),
    ],
    executionLimitProfile: "hardened",
    // stdout and stderr each cross to the host under its message cap; a UTF-8 byte never stands for more than one
    // UTF-16 unit, so this byte bound keeps the text within it.
    executionLimits: { maxExecutionTimeMs: seed.interpreterTimeMs, maxOutputSize: OUTPUT_CHARS_MAX },
    defenseInDepth: DEFENSE,
  });

  // A filesystem refusal inside a redirection, such as the /work byte cap or a read-only mount, rejects the whole exec
  // instead of failing its command. The script ends there with the refusal on stderr, and the files it wrote before
  // still come back.
  const execScript = async (): Promise<ExecResult> => {
    try {
      return await bash.exec(seed.script);
    } catch (error) {
      return { stdout: "", stderr: `bash: ${error instanceof Error ? error.message : "the script failed"}\n`, exitCode: 1 };
    }
  };

  const result = await execScript();
  const before = new Map(seed.work.map(([path, bytes]) => [path, bytes]));
  const after = await workFiles();
  const present = new Set(after.map(([path]) => path));
  finishWithHost({
    kind: "finished",
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    readWork,
    written: after.filter(([path, bytes]) => {
      const seededBytes = before.get(path);
      return seededBytes === undefined || Buffer.compare(seededBytes, bytes) !== 0;
    }),
    removed: [...before.keys()].filter((path) => !present.has(path)),
  } satisfies ChildMessage);
}
