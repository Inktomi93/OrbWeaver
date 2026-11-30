---
kind: adr
status: active
updated: 2026-11-30
---

# The buddy builds in a permission-locked bash process with one QuickJS engine and a workspace database

## Context

The buddy runs scripts a model wrote and reads untrusted text, so it is a prompt-injection target that holds a build tool. just-bash is a TypeScript bash interpreter with a pluggable filesystem. Its own security model says it runs without VM isolation and trusts host-supplied custom commands. It also offers python, javascript and sqlite3 commands.

## Decision

The buddy runtime is one bash child process over one QuickJS engine, with a fixed tool set and a workspace in its own SQLite file. `@orb/workbench` holds the process boundary and the host commands.

- Process boundary. just-bash runs in a child process under Node's permission model. The child holds no file write, network, child process or worker right. It reads only the code it loads, through grants built from module resolution, and a grant set that cannot be built refuses the run instead of widening. `node:sqlite`, which the model does not gate, and string code generation are off. A preload deletes, before any module loads, the calls that reach other same-user processes: `process.kill` and its binding, `process._debugProcess`, `os.setPriority` and `v8.setFlagsFromString`. It gets an empty environment, a heap limit and a deadline. It talks to the host only in length-prefixed frames on stdin and stdout: Node's IPC channel routes internal messages past any parse, and a forged one ends the parent. Homes: `packages/workbench/src/sandbox-grants.ts`, `packages/workbench/src/sandbox-preload.ts`.
- Interpreter limits. The child runs the `hardened` profile, caps output at the host's message limit, and refuses a `/work` write the host would refuse. just-bash's defense-in-depth runs in its process-lifetime mode, and the child refuses the script without full protection. It passes no `network` and no `fetch`.
- Brokered network. The child never holds a network right. A command that needs the network sends the request to the host, which re-checks the grant on every request and makes the call itself. Not yet built.
- Interpreters off: `python: false`, `javascript: false`, and no `sqlite3` in `commands`.
- One engine. The product has one QuickJS engine: the vendored quickjs-ng build the plugin guests run. The `js` custom command, also named `node`, runs its script on the host in a fresh, disposed broker guest under the plugin guests' memory, CPU and deadline limits. The guest has no network, no host bridge and no `require`, `process` or `fs`, and it gets only the files the command hands it. A `js` result is a convenience; only `run` judges plugin behavior.
- Fixed tool set. The workspace area's tool set is `bash`, `write`, `edit` and `ask_user`, and nothing else. check, build, run, logs, git and js are just-bash custom commands. `write` and `edit` stay structured tools because the approval diff needs each change as a whole file. `ask_user` ends the turn on a question, so the host acts on a structured ask and never reads the reply's prose.
- Two areas. The buddy's tools sit in two partitions of the registry's agent map, each with its own execution context (`AgentToolArea` in `packages/contracts/src/tool-use/index.ts`). The workspace area holds the fixed set and runs only in a build. The chat area holds the expert tools of `docs/plans/buddy/design.md`. A chat turn never resolves a workspace tool (D364).
- Grants re-checked. just-bash treats host-supplied commands as trusted code, so each custom command re-checks the buddy principal's grants through `canAgent` (D60) before it acts. The host keeps a finished run's /work changes only under `workspace-write`.
- Bounded check. check compiles strict TypeScript against the SDK through `@orb/plugin-toolchain` and refuses forbidden globals and imports. It runs in its own permission-locked child with a heap limit and a deadline, because a pathological recursive type can hang the checker. The app process never loads the compiler.
- Workspace files. One `WorkspaceFiles` interface in the domain's contract is the only door to workspace content: read, write, list, stat and remove over normalized POSIX paths. The workspace has no path to the host disk. The host sends a snapshot to a fresh bash child and takes back the files changed since the last commit. The host owns every database write.
- Workspace database. Snapshots, workspace files, the commit graph and build logs live in their own SQLite file. Each row carries the buddy's user id and its agent principal id. The buddy row, its grants, approvals, role binding and installed plugins stay in the main database, because scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1) and SQLite cannot enforce a foreign key across files. The split buys size, wipe and backup separation, not security: the child reaches neither database. Backup and boot migration cover both files. Deleting a user or a buddy purges its workspace rows through an explicit step, and an orphan sweep removes rows whose user or agent principal no longer exists.
- Package. The runtime is a server-only package, `@orb/workbench`. It holds the bash child, the checker child and the snapshot-in, diff-out protocol, with no database access and I/O only through injected ports. `@orb/server` imports it. The buddy's own data stays in the server domain `domain/buddy`. The release image carries no TypeScript but the toolchain's: pnpm overrides scoped to just-bash resolve `run`, `sql.js` and `typescript` to nothing and drop its native optionals.

Homes: the toolchain's file-source seam in `packages/plugin-toolchain/src/index.ts`; the `js` path beside `runSnippet` in `packages/server/src/infra/plugin-host/process-runtime.ts`; the second database file in `packages/db/src/client/index.ts` and `packages/server/src/entry/boot/migrate.ts`; the just-bash pin and its overrides in `pnpm-workspace.yaml`, whose comment names the escape-containment and hostile-limit tests a bump owes.

## Consequences

A script that escapes the interpreter holds the child's authority and nothing more: reads of the code it loads and a pipe whose every frame the host parses, one host command at a time. Node's permission model is a control for trusted code, so the boundary narrows an escape. The string code generation flag does not cover `node:vm`: after an escape the permission model holds, not the flag. No Node scope gates signals, so the preload holds them; the model refuses `process.binding` and FFI, the ways back that `tests/workbench/escape-corpus-node.int.test.ts` tries. A V8 memory bug past that is accepted. The plugin broker runs a copy of the preload, and `--disable-sigusr1` keeps the app's inspector shut. The agent-sdk child is native, not Node: SIGUSR1 ends it and opens no listener (Linux, observed, not pinned). Every just-bash bump owes the containment and limit tests the plan's test plan names. No foreign key cascades across the two database files, so a purge test stands in for the cascade.

Three limits are accepted, each with its reason:

- The child's heap limit (`--max-old-space-size`) bounds V8's heap and does not count ArrayBuffer memory, which lives off the heap. A script can hold more than the limit through buffers. The deadline and the host's kill bound the run, and a portable per-process memory cap does not exist on all three platforms.
- The host deserializes frames from a child that may have escaped (`packages/workbench/src/frames.ts`). The length cap bounds each frame, and bytes that do not deserialize end that run, but `v8.deserialize` of hostile bytes is parser exposure that a plain pipe cannot remove. A bug in it is a V8 memory bug past the permission boundary, the residual risk named above.
- The host ends a workbench child with a forced kill (`kill` in `packages/workbench/src/sandbox.ts`). This is a scoped exception to the plugin host's rule to stop a child by closing its IPC channel: the workbench child has no IPC channel by design, because Node's IPC messages reach an internal handler before any parse. A forced kill ends a process at once on all three platforms, and the child cannot signal any other process. The plugin host keeps the rule.

## Alternatives rejected

- Whole-tree typecheck, ESLint and dependency rules on buddy output: rejected, the plugin is small, checked against a small SDK, and untrusted at run time.
- `node:vfs` for the workspace: rejected, it is experimental and its mount mode redirects file access for the whole process.
- A real directory per user: rejected, containment, symlinks and cross-platform paths would become the host's problem.
- A live database adapter inside the child: rejected, the host owns every database write.
- A virtual file system library in the domain: rejected, the domain uses `WorkspaceFiles`, and just-bash's filesystem lives only in the child.
- just-bash in the app process or a `node:worker_threads` Worker: rejected, a Worker shares the process's authority: a hard stop and a heap bound, no isolation.
- A network right for the child with an allow-list: rejected, the host owns the grant re-check and the call.
- just-bash's `js-exec` (`javascript: true`): rejected, its `run` package bundles a second QuickJS build to patch and track, with semantics that differ from the plugin runtime.
