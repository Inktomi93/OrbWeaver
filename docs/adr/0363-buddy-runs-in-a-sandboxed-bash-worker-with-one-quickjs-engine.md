---
kind: adr
status: active
updated: 2026-11-29
---

# The buddy builds in a sandboxed bash Worker with one QuickJS engine and a workspace database

## Context

The buddy runs scripts a model wrote and reads untrusted text, so it is a prompt-injection target that holds a build tool. just-bash is a TypeScript bash interpreter with a pluggable filesystem. Its own security model says it runs without VM isolation and trusts host-supplied custom commands. It also offers python, javascript and sqlite3 commands, and its javascript command depends on a separate package that bundles its own QuickJS build. The product already vendors one quickjs-ng build for the plugin guests and patches and tracks it. The buddy plan (`docs/plans/buddy/design.md`) keeps the workspace out of the main database and off the host disk.

## Decision

The buddy runtime is one bash Worker over one QuickJS engine, with a fixed tool set and a workspace in its own SQLite file. Not yet built: every part of it.

- Worker. just-bash runs inside a `node:worker_threads` Worker with `resourceLimits` and a deadline, never in the app process, because only a Worker the host can terminate gives a hard stop. The Worker sets `executionLimits` under the `hardened` profile and a small `maxTotalBytes` on the `/work` InMemoryFs. It passes no `network` and no `fetch`, so egress stays in the host. It never touches a database or the host disk, the same rule the plugin workers follow.
- Interpreters off. `python: false` and `javascript: false`, and `sqlite3` is left out of the `commands` allowlist.
- One engine. The product has one QuickJS engine: the vendored quickjs-ng build the plugin guests run. The `js` custom command, which also answers to `node`, crosses to the host over the Worker message port. The host runs the script in a fresh, disposed guest in the broker under the plugin guests' memory, CPU and deadline limits. The guest has no network, no host bridge and no `require`, `process` or `fs`, and it receives only the workspace files the command hands it. The Worker never runs JavaScript of its own. A `js` result is a convenience: plugin behavior is judged only by `run`. The `run` package is not installed: a pnpm override scoped to just-bash resolves `run` to nothing, and the bash Worker's module graph never loads it.
- Fixed tool set. The model gets `bash`, `write` and `edit`, and nothing else. check, build, run, logs, git and js are just-bash custom commands. `write` and `edit` stay structured tools because the approval diff needs each change as a whole file. The system prompt stays short and stable.
- Grants re-checked. just-bash treats host-supplied commands as trusted code, so each custom command re-checks the buddy principal's grants through `canAgent` (D60) before it acts.
- Bounded check. check compiles strict TypeScript against the SDK through `@orb/plugin-toolchain` and refuses forbidden globals and imports. It runs in a Worker with `resourceLimits` and a deadline, because a pathological recursive type can hang the checker.
- Workspace files. One `WorkspaceFiles` interface in the domain's contract is the only door to workspace content: read, write, list, stat and remove over normalized POSIX paths. The workspace has no path to the host disk. The host sends a snapshot to a fresh Worker and takes back the files changed since the last commit. The host owns every database write.
- Workspace database. Snapshots, workspace files, the commit graph and build logs live in their own SQLite file. Each row carries the buddy's user id and its agent principal id. The buddy row, its grants, approvals, role binding and installed plugins stay in the main database, because scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1) and SQLite cannot enforce a foreign key across files. The split buys size, wipe and backup separation. It is not a security boundary, because the Worker reaches neither database. Backup and boot migration cover both files. Deleting a user or a buddy purges its workspace rows through an explicit step, and an orphan sweep removes rows whose user or agent principal no longer exists.
- Package. The runtime is a new server-only package, `@orb/workbench`. It holds the just-bash Worker, the overlay compiler host, the checker Worker and the snapshot-in, diff-out protocol. It has no database access and does I/O only through injected ports, like `@orb/inference`. It depends on `@orb/contracts`, `@orb/kit` and `@orb/plugin-toolchain`, and `@orb/server` imports it. The buddy's own data stays in the server domain `domain/buddy`. The package direction in `AGENTS.md`, the package list in `docs/law/Core-0-Architecture-and-Structure.md` §2 and `.dependency-cruiser.ts` gain the `workbench` line when the package lands. The release image carries the TypeScript build the toolchain needs and no other TypeScript: pnpm overrides scoped to just-bash resolve `run`, `sql.js` and `typescript` to nothing and drop its native optionals `node-liblzma` and `@mongodb-js/zstd`, so the image carries neither just-bash's QuickJS build nor `sql.js`.

Homes: the toolchain's file-source seam in `packages/plugin-toolchain/src/index.ts`; the `js` path beside `runSnippet` in `packages/server/src/infra/plugin-host/process-runtime.ts`; the second database file in `packages/db/src/client/index.ts` and `packages/server/src/entry/boot/migrate.ts`; the just-bash pin and its overrides in `pnpm-workspace.yaml`, whose comment names the escape-containment and hostile-limit tests a bump owes.

## Consequences

A script that escapes the interpreter holds the Worker's authority and nothing more: no database, no disk, no network and no second JavaScript engine to patch. A hung checker or a hostile script ends at its limit while the app stays responsive. The buddy costs a second database file and a new package. Every just-bash bump owes the containment and limit tests the plan's test plan names. No foreign key cascades across the two database files, so a purge test stands in for the cascade. Not yet built.

## Alternatives rejected

- The repository's whole-tree typecheck, ESLint and dependency rules on buddy output: rejected, a buddy plugin is small, it is checked against a small SDK, and the runtime boundary does not trust it.
- `node:vfs` for the workspace: rejected, it is stability 1 (experimental) and its mount mode redirects file access for the whole process, which is wrong for a multi-user server.
- A real directory per user: rejected, containment, symlinks and cross-platform path rules would all become the host's problem.
- A live database adapter inside the Worker: rejected, the Worker gets a snapshot and returns changed files, and the host owns every database write.
- A virtual file system library in the buddy domain: rejected, the domain uses `WorkspaceFiles` over the workspace database, and just-bash's filesystem exists only inside the Worker.
- just-bash in the app process: rejected, a script that escapes the interpreter would hold the app's authority, and only a Worker can be terminated mid-run.
- just-bash's `js-exec` (`javascript: true`): rejected, it depends on the separate `run` package, which bundles its own QuickJS build. That is a second engine to patch and track, with semantics that differ from the plugin runtime.
