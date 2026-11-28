---
kind: plan
status: active
updated: 2026-11-28
rank: 20
---

# A companion each user keeps builds sandboxed plugins for them

## Goal

A user who wants a plugin nobody makes, or a provider Orbweaver does not ship yet, asks their buddy and gets a working, ordinary sandboxed plugin that they approve on a host-rendered screen and see live in the running app with no reload. The buddy is a small companion character each user hatches and keeps: an avatar beside a workspace and a log, with memory of what the two built together.

## Shape

Settled with the owner in the concept session (the buddy concept report under `reports/code-reviewer/`, §2). Each needs a ledger row before stage 1 builds on it.

- One buddy per user, locked to that user. It is never shared, exported, cloned into another account, or commanded by anyone else.
- The buddy may use plugin grants and automation. What it builds can do anything a plugin can do, including automation rules, under the approval rules in Shape.
- The agent loop runs on the server. A build keeps running when the user's tab goes idle or closes.
- It builds on the existing plugin system. The buddy produces ordinary sandboxed plugins and never edits Orbweaver itself.

Stages, in order, each shippable alone.

1. The loop. A buddy row owned by the user through the normal FK chain, its own principal and grant set, a per-user workspace, a server build workload with a spend cap, the host-rendered approval screen, live install through the normal install funnel, and a basic avatar. This stage proves a non-technical user gets a working plugin.
2. Providers and proposals. Provider plugins (a manifest `providers` entry, claimed per owner under D265) with the host's own credential form, plus settings and automation proposals through the same approval screen.
3. The companion. Hatching, state animation (idle, thinking, building, proud, asleep), personality, memory through the existing memory subsystem with consent before a memory about the user is written, and time awareness from last-seen stamps.
4. Sharing. Buddy-made plugins publish through the existing plugin distribution, which is the contribution path.

How a build runs:

- A build is a durable job in the workloads domain, so it survives an idle tab and resumes or fails with a named reason after a restart. Each build charges the spend ledger under a per-build cap. One active build per user, a server-wide cap on concurrent buddy loops, and a bounded share of the broker's Workers for buddy test runs under the D349 pool rule, so a build cannot starve the user's live plugins.
- The buddy works in its workspace through direct tools: read, write, edit, list, grep, check, build, run and logs. A shell-style layer over the same workspace can come later.
- check compiles strict TypeScript against the SDK through the plugin toolchain and refuses forbidden globals and imports. Compiler errors return to the buddy automatically under a capped retry count. check runs in a Worker with resourceLimits and a deadline, because a pathological recursive type can hang the checker.
- run test-installs the plugin as an owner-scoped dev install in the broker with only its declared grants, and logs reads the bounded plugin log.
- The build parks at awaiting approval. Nothing installs while the user is away.

The workspace:

- A workspace-files table over the existing content-addressed store, owned through the FK chain, covered by backups.
- Each build takes a snapshot. Two snapshots give the approval diff and one-click undo of a buddy run.
- Mounts: /sdk (SDK declarations and README), /skills (plugin-authoring guidance), /examples (the showcase plugins), all read-only, and /work, the buddy's writable area.
- One WorkspaceFiles interface in the domain's contract: read, write, list, stat and remove over normalized POSIX paths. The boundary holds by construction: the workspace has no path to the host disk.
- The toolchain gains a file-source seam. An overlay compiler host serves /work from the workspace and the TypeScript lib directory and the SDK from an allowlisted read-only disk path; every other path does not exist. The CLI keeps its disk adapter.

The trust model. The buddy reads untrusted text, so it is treated as a prompt-injection target holding a build tool.

1. The buddy is a principal with its own grant set. The user approves its grants at hatch and can change them. The plugin host's existing capability and authority checks apply to it. A plugin it builds can request at most what the user approves on that plugin's own screen.
2. The buddy never approves. It cannot install, enable, widen grants, create automation rules or change settings. It proposes and the user decides.
3. The host renders every approval screen from the bundle or the diff, never from the buddy's summary: what the plugin can read, which hosts it can reach, which providers it adds, which automation it creates. The buddy's explanation sits beside that, never in its place.
4. Credentials never pass through the buddy. A provider plugin declares that it needs a key, and the host shows its own credential form.
5. Automation gets extra visibility. Buddy-made rules show their origin, egress on an automation-triggered plugin is labeled, one control turns off every buddy-made rule, cascade-depth limits and D188 still apply, and triggers without cascade depth stay unoffered.

An update to a buddy-made plugin that asks for more than it had stops for a fresh approval. Growth never gates capability: personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

### Owner questions

From the concept's §9, plus the forks the tree check found.

- Skill sets: which documents form the read-only /skills mount? The repository's agent skills are written for developing Orbweaver, so this probably needs a new plugin-author set.
- Starter grants: do buddy-built plugins start with a narrower grant set, such as UI surfaces, storage and declared egress, and earn more later?
- Weak models: what does a model without tool calls get? The working answer is chat only, no building.
- Sizing: the server-wide build cap comes from a measurement of a warm compiler per active build. Measure first, then set the cap.
- Restore: does a user's backup and restore carry the buddy and its memories? The working answer is yes, for the same user only.
- Package direction: the server may import contracts, db, default-content, inference, kit and showcase-plugins, not plugin-toolchain (AGENTS.md, Package direction). A server-side check needs either that edge, with its ledger row, or the compile seam moved into a package the server may import.
- Compiler in the image: the release image drops the TypeScript compiler on purpose (ce247f368e removed the last path that carried it). A server-side check puts the TypeScript 6 compatibility build back into the shipped image.
- The buddy as a principal: D60 records agents as first-class principals as the design of record only; its machinery was removed. The buddy's principal either revives D60's shape through an amended row or takes a new row that narrows it.

## Rejected

- The buddy editing Orbweaver's own code. The owner ruled that it builds ordinary plugins only.
- The repository's whole-tree typecheck, ESLint and dependency rules on buddy output. A buddy plugin is small, it is checked against a small SDK, and the runtime boundary does not trust it.
- A second permission system for the buddy. Its grants run through the plugin host's existing capability and authority checks.
- The buddy approving, installing, enabling, widening grants or changing settings on its own.
- Approval screens rendered from the buddy's summary.
- node:vfs for the workspace. It is experimental and its mount mode redirects process file access, which is wrong for a multi-user server; verify the current status before citing it in a ledger row.
- A virtual file system library for the core. The workspace contract over the content-addressed store is enough.
- Growth that gates capability, such as a level a user must reach before the buddy builds a provider.
- A client-side agent loop. The owner ruled the loop runs on the server.

## Coupled sites

- packages/plugin-toolchain/src/index.ts: ts.createCompilerHost at :219 and readFile at :217, :265 and :282 read the disk directly; the file-source seam lands here, and the CLI keeps its disk adapter.
- packages/server/src/infra/plugin-host/: the broker, the runtime pool and the README's runtime pin and memory measurements; buddy test runs take a bounded share under D347, D348 and D349.
- packages/server/src/domain/plugin/: the install funnel, consent and activation, and plugin.list invalidation that makes an approved plugin appear live. The path from approval to a live plugin has not been traced end to end.
- packages/server/src/domain/workloads/: the durable build job, admission and boot reclaim.
- packages/server/src/domain/stats/write/ledger-spend.ts: the spend ledger a build charges.
- The memory subsystem (recall and strike) and the character domain, for the companion stage.
- D60, D147, D188, D265, D347, D348 and D349, and the cascade-depth work for automation triggers.
- The release image (Dockerfile) and the package direction rules in AGENTS.md and .dependency-cruiser.ts, per the owner questions.
- Backup and restore (the stored-data and portability homes), per the restore question.

## Test plan

- The workspace contract: every verb (read, write, list, stat, remove) and path normalization, with traversal, absolute paths and a host path outside the mounts refused, through the production store.
- The overlay compiler host: a plugin under /work compiles against /sdk; any path outside the allowlist reads as missing; the CLI disk adapter still passes the existing toolchain suites.
- The bounded checker: a pathological recursive type ends at the deadline in a Worker, and the app stays responsive.
- The build workload: a build survives the tab closing, a restart resumes or fails it with a named reason, the spend cap stops it, and a second active build for the same user is refused.
- Broker share: buddy test runs never take the Workers the user's live plugins hold, under the D349 pool rule.
- The trust model: the buddy principal cannot install, enable, widen grants, create rules or change settings, with one refused case per verb; the approval screen renders from the bundle and diff, so a buddy summary that hides an egress host still shows the host; an update that widens grants stops for approval; a provider key never reaches the buddy.
- Automation: a buddy-made rule shows its origin, the one control disables every buddy-made rule, and D188 and cascade depth still hold.
- Live install: an approved plugin appears in a running client with no reload, proven by a CT and an e2e run.
- Stage 1's acceptance is a non-technical walk-through from request to a working plugin, checked with pnpm snap and by the owner.
