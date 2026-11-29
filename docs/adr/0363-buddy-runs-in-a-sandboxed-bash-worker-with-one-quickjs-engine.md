---
kind: adr
status: active
updated: 2026-11-29
---

# The buddy builds in a permission-locked bash process with one QuickJS engine and a workspace database

## Context

The buddy runs scripts a model wrote and reads untrusted text, so it is a prompt-injection target that holds a build tool. just-bash is a TypeScript bash interpreter with a pluggable filesystem. Its own security model says it runs without VM isolation and trusts host-supplied custom commands. It also offers python, javascript and sqlite3 commands, and its javascript command depends on a separate package that bundles its own QuickJS build.

## Decision

The buddy runtime is one bash child process over one QuickJS engine, with a fixed tool set and a workspace in its own SQLite file. `@orb/workbench` holds the process boundary and the host commands; the rest is not yet built.

- Process boundary. just-bash runs in a child process under Node's permission model, never in the app process or a Worker thread, because a Worker holds the whole process's authority. The child holds no file write, network, child process or worker right. It reads only the code it loads, through grants built from module resolution, and a grant set that cannot be built refuses the run instead of widening. `node:sqlite`, which the model does not gate, and string code generation are off. It gets an empty environment, a heap limit and a deadline, and talks to the host only in length-prefixed frames on stdin and stdout: Node's IPC channel routes internal messages past any parse, and a forged one ends the parent. Home: `packages/workbench/src/sandbox-grants.ts`.
- Interpreter limits. The child runs the `hardened` profile, caps output at the host's message limit, and refuses a `/work` write the host would refuse. just-bash's defense-in-depth runs in its process-lifetime mode, and the child refuses the script without full protection. It passes no `network` and no `fetch`.
- Brokered network. The child never holds a network right. A command that needs the network sends the request to the host, which re-checks the grant on every request and makes the call itself. Not yet built.
- Interpreters off. `python: false` and `javascript: false`, and `sqlite3` is left out of the `commands` allowlist.
- One engine. The product has one QuickJS engine: the vendored quickjs-ng build the plugin guests run. The `js` custom command, which also answers to `node`, crosses to the host over the child's channel. The host runs the script in a fresh, disposed guest in the broker under the plugin guests' memory, CPU and deadline limits. The guest has no network, no host bridge and no `require`, `process` or `fs`, and it receives only the workspace files the command hands it. The bash child never runs JavaScript of its own. A `js` result is a convenience: plugin behavior is judged only by `run`.
- Fixed tool set. The workspace area's tool set is `bash`, `write` and `edit`, and nothing else. check, build, run, logs, git and js are just-bash custom commands. `write` and `edit` stay structured tools because the approval diff needs each change as a whole file. The system prompt stays short and stable.
- Two areas. The buddy's tools sit in two partitions of the tool-use registry's agent map, each with its own execution context (`AgentToolArea` in `packages/contracts/src/tool-use/index.ts`). The workspace area holds the fixed set above and runs only in a session's build. The chat area holds the expert tools of `docs/plans/buddy/design.md` (the setting, pane, rule and CEL lookups, deep links, the setting, rule and CEL drafts, and the connection list and connection draft). A chat turn never resolves a workspace tool, and no project limit meters it (D364).
- Grants re-checked. just-bash treats host-supplied commands as trusted code, so each custom command re-checks the buddy principal's grants through `canAgent` (D60) before it acts.
- Bounded check. check compiles strict TypeScript against the SDK through `@orb/plugin-toolchain` and refuses forbidden globals and imports. It runs in its own permission-locked child with a heap limit and a deadline, because a pathological recursive type can hang the checker. The app process never loads the compiler.
- Workspace files. One `WorkspaceFiles` interface in the domain's contract is the only door to workspace content: read, write, list, stat and remove over normalized POSIX paths. The workspace has no path to the host disk. The host sends a snapshot to a fresh bash child and takes back the files changed since the last commit. The host owns every database write.
- Workspace database. Snapshots, workspace files, the commit graph and build logs live in their own SQLite file. Each row carries the buddy's user id and its agent principal id. The buddy row, its grants, approvals, role binding and installed plugins stay in the main database, because scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1) and SQLite cannot enforce a foreign key across files. The split buys size, wipe and backup separation. It is not a security boundary, because the child reaches neither database. Backup and boot migration cover both files. Deleting a user or a buddy purges its workspace rows through an explicit step, and an orphan sweep removes rows whose user or agent principal no longer exists.
- Package. The runtime is a new server-only package, `@orb/workbench`. It holds the bash child, the overlay compiler host, the checker child and the snapshot-in, diff-out protocol. It has no database access and does I/O only through injected ports, like `@orb/inference`. It depends on `@orb/contracts`, `@orb/kit` and `@orb/plugin-toolchain`, and `@orb/server` imports it. The buddy's own data stays in the server domain `domain/buddy`. The release image carries the TypeScript build the toolchain needs and no other TypeScript: pnpm overrides scoped to just-bash resolve `run`, `sql.js` and `typescript` to nothing and drop its native optionals `node-liblzma` and `@mongodb-js/zstd`, so the image carries neither just-bash's QuickJS build nor `sql.js`.

Homes: the toolchain's file-source seam in `packages/plugin-toolchain/src/index.ts`; the `js` path beside `runSnippet` in `packages/server/src/infra/plugin-host/process-runtime.ts`; the second database file in `packages/db/src/client/index.ts` and `packages/server/src/entry/boot/migrate.ts`; the just-bash pin and its overrides in `pnpm-workspace.yaml`, whose comment names the escape-containment and hostile-limit tests a bump owes.

## Consequences

A script that escapes the interpreter holds the child's authority and nothing more: reads of the code it loads and a pipe whose every frame the host parses, one host command at a time. Node documents its permission model as a control for trusted code, so the boundary narrows an escape and does not close it. The model does not gate process signals: an escaped script can make the app open its inspector through `process._debugProcess`. The plugin broker shares this residual, and starting the app and the broker with `--disable-sigusr1` is the fix. Each run and each `check` costs a process start. The buddy costs a second database file and a new package. Every just-bash bump owes the containment and limit tests the plan's test plan names. No foreign key cascades across the two database files, so a purge test stands in for the cascade.

## Alternatives rejected

- The repository's whole-tree typecheck, ESLint and dependency rules on buddy output: rejected, a buddy plugin is small, it is checked against a small SDK, and the runtime boundary does not trust it.
- `node:vfs` for the workspace: rejected, it is stability 1 (experimental) and its mount mode redirects file access for the whole process, which is wrong for a multi-user server.
- A real directory per user: rejected, containment, symlinks and cross-platform path rules would all become the host's problem.
- A live database adapter inside the child: rejected, the child gets a snapshot and returns changed files, and the host owns every database write.
- A virtual file system library in the buddy domain: rejected, the domain uses `WorkspaceFiles` over the workspace database, and just-bash's filesystem exists only inside the child.
- just-bash in the app process or a `node:worker_threads` Worker: rejected, a Worker shares the process's authority, so it gives a hard stop and a heap bound but no isolation.
- A network right for the child with an allow-list: rejected, the grant re-check and the call belong to the host.
- just-bash's `js-exec` (`javascript: true`): rejected, it depends on the separate `run` package, which bundles its own QuickJS build. That is a second engine to patch and track, with semantics that differ from the plugin runtime.
