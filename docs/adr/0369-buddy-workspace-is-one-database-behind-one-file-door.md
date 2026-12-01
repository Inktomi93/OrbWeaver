---
kind: adr
status: active
updated: 2026-12-01
---

# The buddy's workspace is one database behind one file door

## Context

The sandbox (D363) needs a workspace the host can send to a child and take back, a place for snapshots, the commit graph and build logs, and a backup that can grow without touching the main database. Scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1), and SQLite cannot enforce a foreign key across files.

## Decision

- Workspace files. One `WorkspaceFiles` interface in the domain's contract is the only door to workspace content: read, write, list, stat and remove over normalized POSIX paths. The workspace has no path to the host disk. The host sends a snapshot to a fresh bash child and takes back the files changed since the last commit. The host owns every database write.
- Workspace database. Snapshots, workspace files, the commit graph and build logs live in their own SQLite file. Each row carries the buddy's user id and its agent principal id. The buddy row, its grants, approvals, role binding and installed plugins stay in the main database, because scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1) and SQLite cannot enforce a foreign key across files. The split buys size, wipe and backup separation, not security: the child reaches neither database. Backup and boot migration cover both files. Deleting a user or a buddy purges its workspace rows through an explicit step, and an orphan sweep removes rows whose user or agent principal no longer exists.

Homes: the second database file in `packages/db/src/client/index.ts` and `packages/server/src/entry/boot/migrate.ts`.

## Consequences

No foreign key cascades across the two database files, so a purge test stands in for the cascade. A backup carries both files, so a restore writes both or neither.

## Alternatives rejected

- A live database adapter inside the child: rejected, the host owns every database write.
- A virtual file system library in the domain: rejected, the domain uses `WorkspaceFiles`, and just-bash's filesystem lives only in the child.
