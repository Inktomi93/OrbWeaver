---
kind: adr
status: active
updated: 2026-11-30
---

# Buddy sessions are branches over a snapshot graph, and a fork follows its upstream

## Context

The familiar needs history and undo, and a way to change a plugin the user already has. The off-the-shelf answer, a real git history on a node-fs-shaped filesystem, would keep a second history beside the workspace database and add a dependency. The buddy plan (`docs/plans/buddy/design.md`) rules the history instead. The runtime that hosts it is D363, the build job around it is D364 and the loop that drives it is D366.

## Decision

The familiar keeps its history in Orbweaver's own snapshot graph, one branch per session.

**Sessions and history.**

- Each session is its own workspace. A session is a branch over a snapshot graph in the workspace database (D363), with no new dependency. A snapshot is an immutable map of path to content hash, with parent snapshots, a message and its author. File contents are stored by content hash in the workspace database, so the shared content-addressed store and its garbage collector are not involved.
- A session starts empty or from a fork's import snapshot. Only the familiar's user lists, reopens and deletes sessions. Deleting a session deletes its branch with the snapshots and blobs no other session reaches, so a user at a workspace cap can free space.
- `git` is a just-bash custom command with the subcommands status, diff, add, commit, log, branch, checkout and restore. The subcommand tuple in `@orb/workbench` is the truth. status, diff, add and restore run in the bash child against `/work` and the head it was seeded with. commit, log, branch and checkout cross to the host, which re-checks the buddy principal and does every graph read and write. A commit is one transaction, and a finished build commits one snapshot. Undo is a checkout of an earlier snapshot.
- The approval diff is the diff from the snapshot the installed plugin came from, or the empty root, to the proposed snapshot (D364).

**Forks.**

- The user can hand the familiar any plugin they have installed, including the shipped showcase plugins, and the familiar forks it into a session. Only the familiar's user's own installs and the shipped showcase plugins can be forked.
- The host imports the source plugin's files as the fork's first snapshot and records the source plugin id and version on it. A showcase plugin carries its `.ts` source. A plugin installed from a bundle carries only what the bundle holds, so its fork starts from built JavaScript.
- A fork follows its upstream by a three-way merge in the host. The base is the import snapshot, and the other parents are the fork's head and a new import of the newer upstream version. The result is a merge commit with two parents. A file changed on one side merges by itself. For a file changed on both sides, the familiar's user keeps theirs, takes upstream's, or hands the conflict to the familiar on the session branch. The merged result installs as an update through the normal consent path, so a widened grant stops for approval.

Homes: the snapshot graph and its purge in the workspace database (D363); the showcase plugins in `packages/showcase-plugins/` (D160); the install and consent path in `packages/server/src/domain/plugin/` (D280).

## Consequences

One history exists, in one database, and a backup, a restore or a purge moves it as a unit (D362, D363). The familiar needs no git dependency and no host binary. The product owns a small snapshot graph and a three-way merge. The buddy plan's test plan names the cases for snapshots, git, sessions and forks.

## Alternatives rejected

- isomorphic-git on an adapter: rejected, it needs a node-fs-shaped `fs` that just-bash's filesystem is not, it would keep a second history as git objects beside the snapshot graph. It is already a server dependency for plugin installs from git (`packages/server/src/infra/network/plugin-git.ts`), so the dependency is not the reason.
- A real git binary: rejected, the bash child runs no host binaries and no shell outside just-bash.
