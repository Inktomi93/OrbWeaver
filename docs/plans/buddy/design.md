---
kind: plan
status: active
updated: 2026-11-29
rank: 20
---

# A companion each user keeps builds sandboxed plugins for them

## Goal

A user who wants a plugin nobody makes, or a provider Orbweaver does not ship yet, asks their buddy and gets a working, ordinary sandboxed plugin. They approve it on a host-rendered screen that shows what the plugin can read, reach and add, and choose Install or Install and enable. An enabled plugin runs live in the running app with no reload. The buddy is a small companion character each user hatches and keeps: an avatar beside a workspace and a log, with memory of what the two built together.

## Shape

Settled with the project owner in the concept session (the buddy concept report under `reports/code-reviewer/`, §2). Each ruling has a ledger row. D60 holds the principal's rules. [D362](../../adr/0362-buddy-is-opt-in-private-and-independent-of-core.md) holds the buddy's scope: opt-in, private to its user, same-user restore and core independence. [D363](../../adr/0363-buddy-runs-in-a-sandboxed-bash-worker-with-one-quickjs-engine.md) holds the runtime: the permission-locked bash process, the one QuickJS engine, the fixed tool set and the workspace database. [D364](../../adr/0364-buddy-builds-are-capped-background-jobs.md) holds the build: the connection role, the caps, starter grants through consent and notifications. [D365](../../adr/0365-buddy-sessions-are-snapshot-branches-and-forks-follow-upstream.md) holds sessions, git history and forks. [D366](../../adr/0366-buddy-loop-is-orbweavers-own-with-user-set-context-and-compression.md) holds the loop, the context, compaction, output compression and skills.

- The buddy is optional. The instance switch is on by default, and a user opts in by hatching it. Nothing hatches on its own; one hatch prompt asks, and the user can silence it (D362).
- The buddy is a per-user toggle the user can turn on or off at any time. There is no separate declined state.
- Until a user hatches it there is no buddy row, no workspace data, no connection role binding and no background workload. The hatch prompt writes only the user's answer to their own settings, and the rail shows only an opt-in entry.
- An admin can turn the feature off for the whole instance. The switch is a runtime toggle in `EffectiveAppConfig` (`docs/law/Spine-Config-and-Serialization.md`, nature (b)).
- One buddy per user, locked to that user. It is never shared, exported, cloned into another account, or commanded by anyone else.
- The buddy's user only, at every door, whatever their role. The buddy's user is the user its agent principal's `ownerUserId` points at. Nobody else may chat with the buddy, or open its pane, build stream, logs, approvals or any chat surface it has. A user with the owner role, an admin, a room host and a room co-member are refused like anyone else.
- The buddy may use plugin grants, CEL automation and settings. Settings access is a grant the user approves, like the others. For automation and settings alike, the buddy proposes and the user approves.
- What it builds can do anything a plugin can do, including automation rules, under the approval rules in Shape. A buddy-made CEL rule shows its origin, and the one control that turns off every buddy-made rule covers it.
- The agent loop runs on the server. A build keeps running when the user's tab goes idle or closes.
- The buddy runs on the model the user assigns it, through its connection role in the `TASKS` tuple (`packages/contracts/src/inference/tasks.ts`). The role requires tool calls (D364).
- The buddy role uses background spend (`spend: "background"`), because a build keeps running after the tab closes. The bound connection must allow background spend, and the workspace limit applies on top.
- It builds on the existing plugin system. The buddy produces ordinary sandboxed plugins and never edits Orbweaver itself.
- Plugins flow both ways. The user hands the buddy any plugin they have installed, including the shipped showcase plugins (`packages/showcase-plugins/`), and the buddy forks it into a session to change it. A build installs or updates through the existing install and consent path.
- A fork records its source plugin and version. A fork can follow its upstream through the merge in "Sessions and history".
- Each buddy session is its own workspace. A session starts empty or from a fork. Only the buddy's user lists, reopens and deletes sessions.
- The buddy gets git inside its sandbox, over the workspace's own snapshot graph. Each commit is a snapshot, each session is a branch, and undo is a checkout.
- The buddy only builds and changes plugins. No core feature depends on it, and a core failure reports its own error instead of sending the user to the buddy.
- A workspace can carry an optional spend limit, and every model call in that workspace draws on it. Its spend is shown before a build and while it runs, and at the limit the build stops and asks the user. Chat outside a workspace has no limit.
- Chat is its own area. It never runs workspace tools (bash, write, edit, check, build), and no workspace limit meters it; it still counts in the ledger.
- Installing a project puts an ordinary plugin into Orbweaver, under the same install, consent, update and removal rules as any other. The project keeps its workspace, so the user goes on changing the plugin there, and each later install is a normal update with its own review. A fork is only for a user who wants a separate copy. The limit belongs to the workspace and never follows the plugin: an installed plugin carries no limit, and a fork starts with its own.
- The buddy runs on the server, so it keeps working with no tab open. The user sets how long it may run:
  - the optional spend limit of each workspace;
  - an idle timer, after which the buddy goes to sleep, or "never" to let it run as long as the user wants.
- The instance admin sets a server-wide inactivity ceiling. Past it, the host unloads the buddy's worker and puts the buddy to sleep whatever the user's timer says, so a forgotten buddy cannot hold a worker forever.
- A sleeping buddy holds no worker and runs no background job. It wakes on its user's next message.
- After a fixed number of failed check-and-fix rounds, the build stops and shows the real checker, build or run output, never a paraphrase.
- The context is cache-friendly: a stable prefix, and workspace search through the shell instead of pasted source.
- A result never opens on its own. A landed build, a failed build, a reached cap and a waiting proposal each raise a notification through the notifications domain (`packages/server/src/domain/notifications/`), addressed to the owning user.
- A build the model provider fails ends as `provider-failed` and raises `buddy-model-unreachable`, never `buddy-build-failed`. The provider error's typed kind decides it, never its message. An outage, a rate limit, a stall, and a refused credential, account or model all count, because the user fixes them on the connection. A request the provider refuses as malformed stays a failed build, because it is the host's own fault. A provider failure sets no failure mood, and Continue starts the next build in the session.
- The buddy's kinds join `NOTIFICATION_TYPES` in `packages/contracts/src/notifications/index.ts`. Each carries a deep link that opens the result where it shows up.
- The done message names that place, and nothing tells the user to refresh. An open buddy pane may show the result inline; nothing else navigates on its own.
- Users control the buddy's kinds through the notifications domain's per-kind preference, never a separate buddy setting. That preference is `NOTIFICATION_DELIVERY_DEFAULTS` and the per-kind delivery setting in `packages/contracts/src/notifications/index.ts`.
- The model picker shows the connection's own pricing and capability, and makes no claims about a vendor's terms.
- Workspace content lives in its own SQLite file: snapshots, workspace files, the commit graph and build logs, keyed by the buddy's user id and its agent principal id. Everything else stays in the main database (see "The buddy database").
- The product has one QuickJS engine: the vendored quickjs-ng build the plugin guests run. The buddy's `js` command uses it, and just-bash's python, javascript and sqlite3 stay off.
- The shipped image carries TypeScript. Plugins are built with it, and Orbweaver builds them. `@orb/workbench` brings it only through `@orb/plugin-toolchain`. just-bash's own `typescript` and `sql.js` dependencies are not installed (see the pnpm-workspace.yaml coupled site).
- The /skills mount is a new plugin-author skill set, built for the buddy. It is versioned with the SDK, and ships and bumps with the plugin-authoring release.
- Skills load on demand by name. None is pasted into the prompt.
- The buddy runs Orbweaver's own loop, never an external agent harness. The loop lives in `domain/buddy` over `@orb/inference` and the tool-use registry.
- The tool set is small and fixed: `bash`, `write`, `edit` and `ask_user`. Everything else is a bash custom command. The system prompt is short and stable.
- Budgets use the connection's real usage counts, never a character estimate. A local connection has no money check and still counts tokens.
- The user sets the buddy's context size, a buddy setting only the buddy's user can see or change. It defaults to the assigned model's window and cannot exceed it. It sizes the small-window threshold, the trim start, the send budget and the compaction threshold, and the pane shows the current fill against it.
- Long sessions compact under a buddy-owned compaction instruction in `domain/buddy`, adapted from `.claude/hooks/compact-instructions.sh`. Compaction changes only what is sent; the trimmed transcript stays as the session record.
- The host compresses bash and custom-command output before the model sees it, deterministically and with no model. It never compresses an edit's input (see "Output compression").

Stages, in order, each shippable alone.

1. The loop. A buddy row owned by the user through the normal FK chain that references its D60 agent user row, with grants on that principal (foundation item 4223), the buddy connection role, per-user sessions with git history and forks, a server build workload with a workspace spend limit, the host-rendered approval screen with its Install and Install and enable choices, live install through the normal install funnel, and a basic avatar. This stage proves a non-technical user gets a working plugin.
2. Providers and proposals. Provider plugins (a manifest `providers` entry, claimed per installing user under D265) with the host's own credential form, plus settings and automation proposals through the same approval screen.
3. The companion. Hatching, state animation (idle, thinking, building, proud, asleep), personality, memory of facts about the user with consent before a fact is recalled, and time awareness from last-seen stamps.
   - Memory works like Claude Code's and Codex's memory (owner ruling). Each memory is one structured fact of a closed kind (`BUDDY_MEMORY_KINDS` in `packages/contracts/src/buddy/index.ts`), in the consent-gated `buddy_memories` table of the buddy database. Chat's own memory is a separate subsystem and does not change.
   - A session yields facts in the background once it is finished and idle and holds enough user messages. The extraction is a structured-output call. A reply outside the schema writes nothing.
   - Memory off means the buddy never remembers that time (owner ruling). Turning memory on marks every session read through its newest entry, so no extraction reads what was said while it was off.
   - Every fact passes `redactSecretShapes` (`packages/kit/src/secret-redaction/index.ts`) before it is written.
   - A new fact waits until the user keeps it. Recall reads kept facts only, ranked by use, inside a share of the context size. A fact unused past a window drops. Forget deletes a fact, and the buddy delete purges every fact.
   - Every extraction draws on the session's workspace limit, and none runs at the limit.
   - `packages/server/src/domain/buddy/substrate/memory.ts` holds the idle, short-session and unused-window constants with their reasons.
   - The memory list (not yet built) composes existing parts only:
     - A `Section` (`@orb/ui/layout`) over `buddy.listMemories`, with one `Row` per fact, newest first.
     - Each row shows the fact's kind as a `Badge` (`@orb/ui/badge`), its text as inert `Text` (`@orb/ui/text`) and its use as a `MutedLine` (`packages/client/src/components/muted-line.tsx`): the use count, and when it was last used.
     - A pending row shows a Keep `Button` (`@orb/ui/button`) that calls `buddy.keepMemory({ memoryId })`. Every row shows a Forget `Button` that calls `buddy.forgetMemory({ memoryId })`.
     - A pending row reads as waiting for the user. A kept row reads as remembered.
     - After either call it invalidates `buddy.listMemories`. On failure it shows the refusal through `rethrowUnlessTrpcFailure` and `QueryErrorState`, as the proposals section does.
     - The memory switch beside the list calls `buddy.setMemoryOn`. An empty list shows an `EmptyState` (`@orb/ui/empty-state`) that says facts appear after a finished session.
   - Every user hatches a pet from a bundled set of animated sprites that ship with Orbweaver under a license that allows redistribution (CC0), committed in the repository, so no user needs an image model to get a cute, expressive buddy. Each bundled pack maps its atlas rows onto the buddy's states through one mapping table per pack.
   - The default pack is Cozy Pixel Animals (CC0). Its files ship in `packages/client/public/pets/cozy-pixel-animals/`, each animal is its own creature with no colour variants, and `pnpm buddy:pet-pack` rebuilds the generated data in `packages/contracts/src/buddy/` from the shipped `animals.json`. `BUDDY_PET_PACKS` in `packages/contracts/src/buddy/index.ts` is the registry of every bundled pack.
   - The hatch picker is not yet built. It reads `BUDDY_PET_PACKS["cozy-pixel-animals"]`: the tabs are `categories`, and the icon grid under a tab is each creature whose `category` matches, showing `icon` and labelled with `name`. A pick sets the form's `pet` to `{ pack, creature }`, and the preview plays the creature's `sprite` through `Sprite` in the `idle` pose. The grid composes existing `@orb/ui` parts and mints no primitive. The Pulsar pack lists after it, and its creatures carry variants.
   - "Make your own" is an option at hatch for a user with an image model: the hatch skill generates a sheet to the same atlas contract on that user's own image connection.
   - There are no evolutions.
   - The voice shapes only how the buddy talks, never what it may do. The host writes it from typed companion fields plus the two capped strings the buddy authored at hatch: one line each for name, personality, temperament, form, bond tier, mood and every stat's strength. The tables are `Record`s over each union in `packages/server/src/domain/buddy/substrate/companion.ts`, so a new member fails `tsc`.
   - The form is the strongest stat's archetype: Scholar, Wit, Warden, Trickster or Sage. A tie goes to the stat listed first. It comes from stats, never from the pet, so a drawn pet gets the same voice.
   - A build writes its voice once into the preamble it stores, so a resume sends the same bytes. The chat area writes it per turn, because it is one running thread whose mood moves with every turn.
   - A soul is opt-in at hatch (`soul: true`). The buddy's bound model answers a name and a personality line as structured output, charged to the spend ledger. Each string is cut to one line, scrubbed of secret shapes and capped (`BUDDY_PERSONALITY_MAX`). The user's own name wins. A failed or invalid reply keeps the canned soul for the temperament, and a hatch without `soul` makes no model call. Both souls reach the voice through the same column.
4. Sharing. Buddy-made plugins publish through the existing plugin distribution, which is the contribution path.

How a build runs:

- A build is a durable job in the workloads domain, so it survives an idle tab and resumes or fails with a named reason after a restart. Each build charges the spend ledger under its workspace's limit. One active build per user, a server-wide cap on concurrent buddy loops, and a bounded share of the broker's Workers for buddy test runs under the D349 pool rule, so a build cannot starve the user's live plugins.
- The buddy works in its workspace through `bash`, `write` and `edit`, and asks its user through `ask_user`, which ends the turn. `bash` is vercel-labs just-bash, a TypeScript bash interpreter with a pluggable filesystem, so reading, listing and searching are ordinary shell commands. `write` and `edit` stay structured tools, because the approval diff needs each change as a whole file.
- An ask may offer two to four answer choices, with at most one marked recommended (`buddyAskArgumentsSchema` in `packages/contracts/src/buddy/index.ts`). The choices ride the call's arguments in the session, never the `buddy-needs-input` notice, which names ids only. A malformed list is refused by the field's name and ends nothing, so the model corrects the call.
- The Den's answer choices are not yet built. They compose existing parts only:
  - The Den reads them where `askedQuestion` in `packages/client/src/features/buddy/lib/den-model.ts` reads the question, through the same `buddyAskArgumentsSchema` parse.
  - They show only under the session's open ask: its last entry is the ask, and `buddy.status` reads `asking`.
  - Each choice is a `Button` (`@orb/ui/button`) labelled with its `label`, in one `Row` (`@orb/ui/layout`) under the question line. The recommended one is the `solid` variant and the rest are `outline`, the variant for a secondary action.
  - A tap sends the label through `useSendToBuddy` (`packages/client/src/features/buddy/hooks/use-buddy-mutations.ts`), the door the composer's typed reply takes, so a picked choice is the user's reply. The composer stays open for a reply of the user's own.
  - While the send is pending, every choice button is disabled. On failure the refusal shows through `rethrowUnlessTrpcFailure`, as the composer's does.
- check, build, run, logs, git and js are just-bash custom commands (`customCommands`). Each one re-checks the buddy principal's grants before it acts, because just-bash's security model treats host-supplied commands as trusted code.
- check compiles strict TypeScript against the SDK through the plugin toolchain and refuses forbidden globals and imports. Compiler errors return to the buddy automatically under a capped retry count. check runs in its own permission-locked child process with a heap limit and a deadline, because a pathological recursive type can hang the checker.
- run test-installs the plugin as a dev install scoped to the buddy's user in the broker with only its declared grants, and logs reads the bounded plugin log.
- The build parks at awaiting approval. Nothing installs while the user is away.

The bash runtime (not yet built):

- just-bash runs in a child process under Node's permission model, with no file write, network, child process or worker right, a heap limit and a deadline (D363). Its security model says it runs without VM isolation, and a Worker thread shares the process's authority, so only a separate process can withhold it.
- The bash child turns off python and javascript (`python: false`, `javascript: false`) and leaves out `sqlite3` through the `commands` allowlist. It passes no `network` and no `fetch`, so curl does not exist. Egress stays in the host: a command that needs the network asks the host, which re-checks the grant on every request and makes the call itself.
- `js` is a custom command that also answers to `node`. It runs a script file or stdin once in the plugin guest runtime: the vendored quickjs-ng build, under the plugin guests' memory, CPU and deadline limits.
- A `js` run has no network and no host bridge. It receives only the workspace files the command hands it, and returns its stdout and stderr. It is a guest script, so it has no `require`, `process` or `fs`.
- The command crosses to the host over the child's framed stdin and stdout, and the host runs the script in a fresh, disposed guest in the broker. The bash child never runs JavaScript of its own.
- A `js` result is a convenience for the buddy. Plugin behavior is judged only by `run`.
- The bash child sets `executionLimits` under the `hardened` profile and a small `maxTotalBytes` on the /work InMemoryFs. just-bash's `maxMemoryBytes` option belongs to OverlayFs, which this design does not use.
- The bash child never touches the DB or the host disk, the same rule the plugin workers follow.

The workspace:

- The store is the buddy database in "The buddy database". File contents are stored there by content hash, so the shared content-addressed store and its garbage collector are not involved.
- One WorkspaceFiles interface in the domain's contract: read, write, list, stat and remove over normalized POSIX paths. The boundary holds by construction: the workspace has no path to the host disk.
- When a session opens, the host reads its branch head and sends that snapshot to a fresh bash child.
- The bash child mounts a just-bash MountableFs: an InMemoryFs at /work seeded from the snapshot, and read-only /sdk (SDK declarations and README), /skills (the plugin-author skill set in "The skill set") and /examples (the showcase plugins in `packages/showcase-plugins/`, which the buddy can fork).
- The toolchain gains a file-source seam. The overlay compiler host reads /work from the same in-memory files, and reads the TypeScript lib directory and the SDK from an allowlisted read-only source; every other path does not exist. The CLI keeps its disk adapter.
- At build end the bash child returns the files changed since the last commit. The host commits them as one snapshot on the session's branch, in one transaction.

The buddy database:

- Workspace content lives in its own SQLite file: snapshots, workspace files, the commit graph and build logs. Each row carries the buddy's user id and its agent principal id.
- The buddy row, its grants, approvals, its connection role binding and the plugins it installed stay in the main database. Scope comes from the Principal through the FK chain (`docs/law/Constitution.md` §1), and SQLite cannot enforce a foreign key across files.
- The split buys size, wipe and backup separation. It is not a security boundary: the bash child reaches neither database.
- Backups cover the buddy database like the main one.
- Deleting a user or a buddy deletes its workspace data through an explicit purge step, because no FK cascade crosses the file boundary. A test proves the purge in place of the cascade.
- An orphan sweep removes buddy-database rows whose user or agent principal no longer exists in the main database.

Sessions and history:

- The store is Orbweaver's own snapshot graph in the buddy database, with no new dependency. A snapshot is an immutable map of path to content hash, with parent snapshots, a message and its author. A branch names a head snapshot.
- A session is a branch. A new session starts from an empty root snapshot or from a fork's import snapshot. Deleting a session deletes its branch; the snapshots and blobs only it reached become unreferenced.
- `git` is a just-bash custom command with the subcommands status, diff, add, commit, log, branch, checkout and restore. The subcommand tuple in `@orb/workbench` is the truth.
- status, diff, add and restore run in the bash child against /work and the head it was seeded with. The staging area lives in the child's memory.
- commit, log, branch and checkout cross to the host over the child's framed channel, like check and build. The host re-checks the buddy principal and does every graph read and write. A commit is one transaction.
- checkout re-seeds /work from the chosen snapshot. Undo is a checkout of an earlier snapshot.
- The approval diff is the diff from the snapshot the installed plugin came from, or the empty root, to the proposed snapshot.

Forks (not yet built):

- The host imports the source plugin's files as the fork's first snapshot and records the source plugin id and version on it. Only the buddy's user's own installs and the shipped showcase plugins can be forked.
- A showcase plugin carries its `.ts` source. A plugin installed from a bundle carries only what the bundle holds (`manifest.json`, `main.js`, an optional `ui.js` and images), so its fork starts from built JavaScript.
- A fork follows its upstream by a three-way merge in the host. The base is the import snapshot, the other parents are the fork's head and a new import of the newer upstream version, and the result is a merge commit with two parents.
- A file that changed on one side only merges by itself. For each file that changed on both sides, the buddy's user keeps theirs, takes upstream's, or hands the conflict to the buddy on the session branch.
- The merged result installs as an update through the normal consent path, so a widened grant stops for approval.

The skill set:

- The set lives in `packages/plugin-sdk/skills/` and ships inside the SDK tarball, so it bumps with the plugin-authoring release (`scripts/release-plugin-authoring.ts`, `packages/plugin-authoring-version.txt`) and its version always matches the SDK's.
- Each skill's front matter names the SDK declarations and registry members it covers. `tooling/src/plugin-author-skills/index.ts` checks the set from `pnpm check:plugin-author-support` and before the release step packs the SDK, and `pnpm plugin:author-support` writes the generated index, `skills/README.md`.
- The composition root reads `/sdk`, `/skills` and `/examples` once per process (`packages/server/src/entry/compose/buddy-mounts.ts`) and hands them to every run.
- SDK skills cover every surface: each declaration in `packages/plugin-sdk/` (`main.d.ts`, `shared.d.ts`, `ui.d.ts`, `frame.d.ts` and the README), every capability and permission, the manifest, the toolchain CLI in `packages/plugin-toolchain/`, lifecycle, hooks, prompt transforms, storage, events and limits.
- The prompt-transform skill covers the `{abort}` result: the owner sees "<plugin> stopped this turn: <reason>", other members see that the room's plugin stopped it (`packages/contracts/src/chat/prompt-transform-refusal.ts`).
- The SDK skills are generated from the declarations, or checked against them, so a declared export with no skill coverage fails the check.
- Front-end skills teach building for Orbweaver's UI. They cover how a plugin UI guest renders (`packages/client/src/features/plugin/lib/ui-guest/`), which `@orb/ui` primitives and tokens a plugin can use, theming with light and dark, density and spacing, and accessibility basics.
- The front-end skills derive from `docs/law/UI-Primitives-and-Reuse.md`, `docs/law/UI-Theming-and-Content.md`, `docs/law/UI-Density-Law.md` and `packages/ui/src/tokens/tokens.json`. They teach a plugin author what to do and do not restate the law.
- The showcase plugins are the /examples mount.

The loop (not yet built):

- `domain/buddy` owns the agent loop over `@orb/inference` and the tool-use registry (`packages/server/src/domain/tool-use/`). Connection, credentials, stats, budgets and authz apply to it like any other caller.
- Small-window mode: under a context-size threshold, the loop sends a compact prompt and only the core commands, and unlocks the rest on demand.
- Batch nudge: after consecutive single-lookup steps, the loop adds a one-line reminder to batch to the copy sent to the model.
- Old bulk (tool output and written file bodies) is trimmed only in the copy sent to the model. The transcript and the cached prefix stay unchanged. Reasoning rides back by the carry mode, never by the trim: the current tool chain's reasoning is sent whole, an earlier send's is not sent (D366).
- The model's window is `generationOf(resolved).context.window` (`packages/inference/src/contract/resolved.ts`), from the connection's capability fold. The context size clamps to it the way `windowForPreset` (`packages/contracts/src/inference/capability/reads.ts`) clamps a preset's Max context, so the two caps share one rule.
- A size above the window is clamped, and the pane says why. Changing the assigned model clamps the size again.
- Compaction runs automatically when the fill passes a threshold of the user's context size. The user can also compact by hand at any time, and the pane offers it when the fill nears full.
- The instruction asks for these, adapted from the development compaction rules:
  1. Each decision with its reason.
  2. A section named "Ruled out": each rejected approach with why, or "none".
  3. The buddy's user's rulings and corrections, quoted word for word.
  4. The snapshots, branches and commands that prove the current state.
  5. The task's acceptance items and each one's status.
  6. A section named "Open questions" for the buddy's user, or "none".
  7. A final section named "Next step": the exact next action.
- The host adds the buddy's open state from its own records, never from the model's summary: the session branch and snapshot, failing checks, pending approvals and the cap spent so far.
- After a compaction, the next turn first restates in a few short lines where it is (goal, open state, next step), then acts. This adapts the post-compaction card in `.claude/hooks/session-onboard.sh`.
- Open fact: can chat's tool loop (`packages/server/src/domain/chat/engine/pipeline.ts`) be lifted into a shared engine that the buddy loop also uses?

Output compression (not yet built):

- The engine is pure and deterministic, so it lives in `@orb/kit`. `@orb/workbench` applies it to bash and custom-command output on the host before the model sees it.
- Lossless scrub: strip ANSI codes, minify pretty JSON, collapse blank-line runs, and collapse four or more identical lines into one with a count.
- The scrub also collapses long runs of passing-test and progress lines. A failure line always ends a run.
- Elision: past a size threshold, keep the head and the tail, and keep error-looking lines from the middle verbatim, up to a cap.
- Dedup: when a command's output repeats its previous output, the model gets a marker instead.
- The full output is stored in the buddy database, so `logs` can fetch it.
- Compression never touches a `write` or `edit` result, or a file read that later feeds an edit. The model always edits against text it saw.
- The host cannot know which read a later edit will use. So a read of a /work file passes through uncompressed. If `edit` gets old text the model was never shown verbatim, it refuses and returns the file's current text.

Package shape (not yet built):

- The sandboxed build runtime is a new server-only package, `@orb/workbench`. It holds the bash child process, the overlay compiler host, the checker child process and the snapshot-in, diff-out protocol.
- `@orb/workbench` has no DB access and does I/O only through injected ports, like `@orb/inference`. It depends on `@orb/contracts`, `@orb/kit` and `@orb/plugin-toolchain`, and `@orb/server` imports it.
- The buddy's data stays in a server domain, `domain/buddy`, under the domain template (`docs/law/Core-0-Architecture-and-Structure.md` §4): the buddy row, workspace files, builds and approvals. The principal itself is the agent's `users` row.

The trust model. The buddy reads untrusted text, so it is treated as a prompt-injection target holding a build tool.

1. The buddy's principal is D60's agent principal: a `users` row with `kind` `agent` and `ownerUserId` set to its user, under the `users_agent_shape` check in `packages/db/src/schema/users.ts`. The buddy row references that agent row, and the grant set, including the settings grant, hangs off it.
2. The agent never signs in, and no session `Principal` is ever built for it. Its actions pass `canAgent` over the closed `AGENT_ACTIONS` union (see Coupled sites). The sessions guard that admits only `users.kind = 'human'` stays. Under the buddy's-user-only rule, no chat surface seats the buddy, so the agent case of `chat_participants_kind_shape` stays unused.
3. Foundation item 4223, "The buddy is a D60 agent principal built on the existing agent schema", builds this.
4. The user approves the agent principal's grants at hatch and can change them. The `test-run` grant allows a dev run that reads the user's own data under its declared read caps and sends it to the user's own buddy provider, and the grant's consent text says so. The plugin host's existing capability and authority checks apply to it. A plugin it builds can request at most what the user approves on that plugin's own screen.
5. The buddy never approves. It cannot install, enable, widen grants, create automation rules or change settings. It proposes and the user decides.
6. The host renders every approval screen from the bundle or the diff, never from the buddy's summary: what the plugin can read, which hosts it can reach, which providers it adds, which automation it creates. The buddy's explanation sits beside that, never in its place. The plugin's screen shows the capabilities and the scope the bundle requests and offers Install or Install and enable. Install and enable grants exactly what the installed bundle declares, read back from the install and never from the caller, through the plugin domain's own approve-and-run consent verb. A plugin that does not start stays installed and off, and the user hears why.
7. Credentials never pass through the buddy. A provider plugin declares that it needs a key, and the host shows its own credential form.
8. Automation gets extra visibility. Buddy-made rules show their origin, egress on an automation-triggered plugin is labeled, one control turns off every buddy-made rule, cascade-depth limits and D188 still apply, and triggers without cascade depth stay unoffered.

An update to a buddy-made plugin that asks for more than it had stops for a fresh approval. Growth never gates capability: personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

The Orbweaver expert (not yet built). The buddy knows the app from the app's own registries, never from a second hand-written instruction set:

- A host-side reference reads the live schemas and their own copy: the settings registry and its teaching and explanation text, the automation rule schema and the CEL environment, the connection and provider catalog, and the section and pane map for deep links. Nothing in the buddy restates a setting, a rule field or a provider.
- What the buddy sees follows its human's role. For an owner it sees what an owner sees, for an admin what an admin sees, and for a user what a user sees. The reference and every agent tool filter by that role through the same authorization the human's own doors use, so the buddy never sees or drafts anything its human could not.
- The buddy calls that reference through agent tools on its own tool partition: look up a setting and its explanation, list what a pane holds, describe a rule field, validate a CEL predicate against the real environment.
- It can point the user to a setting with a deep link that opens that pane, and explain the setting with the app's own teaching copy.
- It can draft a settings change, an automation rule or a CEL predicate. The host validates each draft against the same schema the user's own door uses, so the buddy cannot produce an invalid value. The user applies it with one tap on a host-rendered card that shows the old and new value. The buddy never applies a change itself.
- For an admin or the owner, it can draft an instance settings change: the `instanceSettings` kind in `packages/contracts/src/buddy/index.ts`, applied through `updateAppSettings` as the human. Its allowlist is the admin-gated catalog rows that carry an `appKey`, minus the classes in `BUDDY_INSTANCE_SETTINGS_EXCLUDED`. A user's buddy is never offered the kind.
- The instance settings card (not yet built) composes existing parts only:
  - A `Section` (`@orb/ui/layout`) headed by each change's catalog row label, found by its `appKey` in `CONFIG_CATALOG`.
  - A `MutedLine` that says the change applies to the whole server, for every account.
  - One `Row` per change: the `before` value, then the `after` value, each a `Text` (`@orb/ui/text`). An `after` of `null` reads as the server default.
  - One `Button` (`@orb/ui/button`) that applies the card: `buddy.applyProposals` with the card's path for a session file, `buddy.applyDrafts` with the draft id for a chat draft.
  - On success it invalidates `settings.getAppSettingsWithOverrides`. On failure it shows the refusal through `rethrowUnlessTrpcFailure` and `QueryErrorState`, as the proposals section does.
  - Every string in `issues` renders as inert text in the screen's issue list, as `buddySays` does. The host never builds this card for a user who is not an admin, so the client adds no role gate of its own.
- It can help add a custom connection: it fills the non-secret fields (name, base URL, model ids, features) as a validated draft the user applies. When a key is needed, the host opens its own credential form and the user types the key there. The buddy never reads a credential, never sees the form's value, and never calls a connection's test or models endpoint, because either path could carry a key out.
- A new setting, rule field or provider reaches the buddy the moment it is in its registry. A check fails when a registry entry has no teaching copy the reference can serve.

### Owner rulings on the concept's open questions

- Starter grants: a buddy-built plugin asks for the grants its manifest declares, and the normal plugin consent screen covers them, the same as a hand-installed plugin. No narrower starter set.
- Sizing: stage 1 measures one warm compiler per active build on a standard runner, then sets the server-wide build cap from that measurement. Until the cap is set, builds run one at a time.
- Restore: a user's backup carries the buddy row, its workspace database and its memories. A restore brings them back for the same user only, never into another account.

## Mockup

The project owner's starting-point mockup is `~/inktomi-stack/development/instar/design/buddy-showcase/` (`index.html`, `src/body.html`, `src/app.js`, `src/style.css`, `src/sprite.css`, `spritesheet.png` with `atlas.json`, `orb-game-panel.png`, `orb-plugin-consent.png`). It is a reference only; its assets stay out of this repository.

What it shows:

- The Den: a rail tab that is mostly a console log, with the buddy (Charlotte, a silver jumping spider) in a corner beside mood and bond bars, command chips (`/talk`, `/feed`, `/inbox`, `/build`, `/play`) and an inbox of proposals.
- The Workshop: a build log, a workspace file list, the broker test-run budgets, and the existing plugin review screen as the last step.
- The Dungeon: `/play` over the shipped game mode, with the buddy as a party member. `orb-game-panel.png` is the shipped game panel.
- Automation and security pages that describe the shipped rule engine and plugin sandbox.
- `orb-plugin-consent.png`: the shipped Settings, Plugins, Installed review screen with its per-permission lines.

What the plan keeps:

- The layout: a rail tab with the avatar beside the console log and the workspace, command chips, and an inbox where each proposal carries its evidence.
- The avatar: the spritesheet and `atlas.json` contract (`codex-pet-v1`, one row per state at the atlas frame timings). Its rows are idle, running-right, running-left, waving, jumping, failed, waiting, running and review. The companion stage maps its states onto these rows, and asleep has no row yet.
- The consent screen: the approval screen renders with the structure and the app's own copy of the shipped review in `orb-plugin-consent.png`.
- "Proposes, never approves": a proposal hands off to a surface the app owns, and a rule is born switched off until its user approves it, which switches it on.

Where it diverges from the rulings:

- The Den is a room-shared view: "In the room" lists a second person, a co-member feeds the buddy from her phone, and every reader keeps a cursor on one log. The buddy's-user-only rule replaces this; the Den is one user's view.
- The Workshop review has "Viewing as" another room member, and its note says everyone in the room can read a proposal. Under the buddy's-user-only rule, nobody else sees the buddy's proposals, builds or logs.
- A proposal can go to the host's card. Only the buddy's user answers a buddy proposal; a room host has no door to it.
- The buddy joins a shared Dungeon game as a party member. Any surface where other people could talk to the buddy is out under the buddy's-user-only rule.
- The buddy's event signals ride a plugin's event handler, which makes the buddy a plugin. Here the buddy is a server domain whose principal is a D60 agent user row.
- The workspace is rows shaped like the plugin key/value table. Here it is the snapshot graph in the buddy database.
- The mockup has no tool shape for the buddy. The bash, write and edit tools above apply.

## Rejected

- The buddy editing Orbweaver's own code. The project owner ruled that it builds ordinary plugins only.
- The repository's whole-tree typecheck, ESLint and dependency rules on buddy output. A buddy plugin is small, it is checked against a small SDK, and the runtime boundary does not trust it.
- A second permission system for the buddy. Its grants run through the plugin host's existing capability and authority checks.
- The buddy approving, installing, enabling, widening grants or changing settings on its own.
- Approval screens rendered from the buddy's summary.
- node:vfs for the workspace. It is experimental and its mount mode redirects file access for the whole process, which is wrong for a multi-user server; verify the current status before citing it in a ledger row.
- A real directory per user. Containment, symlinks and cross-platform path rules would all become the host's problem.
- A live DB adapter inside the bash child. The child gets a snapshot and returns changed files; the host owns every DB write.
- A virtual file system library in the buddy domain. The domain uses WorkspaceFiles over the buddy database; just-bash's filesystem exists only inside the bash child.
- just-bash in the app process or a Worker thread. A script that escapes the interpreter would hold the app's authority, because a Worker thread shares it.
- OpenCode as the buddy's harness. It is a whole application with its own providers and disk tools, and it bypasses connection, credentials, stats, budgets and authz.
- The pi agent kernel. It is a second provider layer and a second loop beside chat's.
- The repository's own agent skills on /skills. They are written for developing Orbweaver, not for authoring plugins.
- just-bash's js-exec (`javascript: true`). It depends on the separate `run` package, which bundles its own QuickJS build. That is a second engine to patch and track, with semantics that differ from the plugin runtime.
- isomorphic-git on an adapter. It needs a node-fs-shaped `fs` (the `fs.promises` subset of readFile, writeFile, unlink, readdir, mkdir, rmdir, stat and lstat), and just-bash's filesystem is not one. It would also keep a second history as git objects beside the DB snapshot graph, and add a dependency.
- A real git binary. The bash child runs no host binaries and no shell outside just-bash.
- Shared sessions. A session belongs to the buddy's user like everything else the buddy holds.
- Growth that gates capability, such as a level a user must reach before the buddy builds a provider.
- A client-side agent loop. The project owner ruled the loop runs on the server.

## Coupled sites

- packages/plugin-toolchain/src/index.ts: ts.createCompilerHost at :219 and readFile at :217, :265 and :282 read the disk directly; the file-source seam lands here, and the CLI keeps its disk adapter.
- packages/server/src/infra/plugin-host/: the broker, the runtime pool and the README's runtime pin and memory measurements; buddy test runs take a bounded share under D347, D348 and D349.
- packages/server/src/domain/plugin/: the install funnel, consent and activation, and plugin.list invalidation that makes an approved plugin appear live. The path from approval to a live plugin has not been traced end to end.
- packages/server/src/domain/workloads/: the durable build job, admission and boot reclaim.
- packages/server/src/domain/stats/write/ledger-spend.ts: the spend ledger a build charges.
- The memory subsystem (recall and strike) and the character domain, for the companion stage.
- D60, D147, D188, D265, D347, D348 and D349, and the cascade-depth work for automation triggers.
- D60 states the buddy's rules: the buddy's user only, opt-in, user-approved grants, no sign-in and the instance toggle.
- `AGENT_ACTIONS` in @orb/contracts/identity and `canAgent` in `packages/server/src/domain/admin/guard.ts`: the closed tuple D60 rules, with one decision row per action. The custom-command grant re-check (`packages/server/src/domain/buddy/substrate/agent.ts`) calls it for every host command, over the `agent_grants` rows and the three switches. Agents stay sessionless and Principal-less.
- `USER_KINDS` in @orb/contracts/identity carries `agent`, and the `users.kind` CHECK derives from that tuple. The buddy's agent row is minted by `provisionAgentPrincipal` in `domain/sessions` behind `buddy.hatch` and the `EffectiveAppConfig.buddyEnabled` switch.
- AGENTS.md "Package direction", the package list in `docs/law/Core-0-Architecture-and-Structure.md` §2 and .dependency-cruiser.ts gain the line `workbench`: `contracts`, `kit`, `plugin-toolchain`, and `server` adds `workbench`. Not yet built; it lands with the package and its ledger row.
- packages/contracts/src/inference/tasks.ts: the buddy role row in `TASKS` and `TASK_DEFS`, requiring tools. It needs a name other than `agent`, which `RETIRED_TASKS` holds. Every exhaustive consumer of `TASKS` follows, including the connection domain's bindings (packages/server/src/domain/connection/verbs/bindings.ts), resolution in packages/inference/src/resolve/resolve-task.ts and the client's Model roles pane.
- packages/server/src/infra/plugin-host/process-runtime.ts: `runSnippet` on the broker host, which mints a fresh, disposed guest per call under `PLUGIN_SNIPPET_RUNTIME_MAX` admission and sends the `snippet` operation to packages/server/src/infra/plugin-host/worker-runtime.ts. The `js` command runs on `runScript` beside it: the same admission and limits with no chat, no grants and no host bridge, and a parent refusal for any bridge call on a null-bridge binding. Its type is `ProcessPluginHost["runScript"]` in packages/server/src/infra/plugin-host/contract/port.ts.
- scripts/release-plugin-authoring.ts and packages/plugin-authoring-version.txt: the release step packs the skill set with the SDK and bumps it with the SDK version.
- packages/plugin-sdk/ declarations: the skill-coverage check reads every declared export.
- packages/server/src/domain/tool-use/: the registry the buddy loop resolves its tools through.
- packages/server/src/domain/chat/engine/pipeline.ts: chat's tool loop, per the open fact on a shared engine.
- .claude/hooks/compact-instructions.sh and .claude/hooks/session-onboard.sh: the sources the buddy's compaction instruction and post-compaction restatement adapt. The buddy prompt is its own text in `domain/buddy`, so a later edit to a hook does not change it.
- pnpm-workspace.yaml: the `just-bash` catalog entry, pinned to an exact version. Its comment names what a bump owes, like the QuickJS pins: the bash child escape-containment and hostile-limit tests in the Test plan. pnpm overrides scoped to just-bash resolve `run`, `sql.js` and `typescript` to nothing and drop its native optionals `node-liblzma` and `@mongodb-js/zstd`.
- The release image (Dockerfile) and .dockerignore: the image carries the TypeScript build `@orb/plugin-toolchain` depends on, and nothing else of TypeScript. It carries neither `sql.js` nor just-bash's own QuickJS build (`run`), because the pnpm overrides below resolve them to nothing.
- packages/db/src/client/index.ts: the client opens the buddy database as a second file, and `backupBeforeMigrate` (`VACUUM INTO`) and backup retention cover it beside the main file.
- packages/server/src/entry/boot/migrate.ts: boot migrates and backs up the buddy database too.
- The user-delete path and the buddy-delete verb call the buddy-database purge. No verb under `packages/` deletes a `users` row yet (`rg "delete\(users\)"`), so the purge lands with whichever path first does.
- packages/contracts/src/notifications/index.ts: the buddy kinds join `NOTIFICATION_TYPES` and the `NotificationEvent` union as ids-only events. The tuple feeds the `notifications.type` CHECK, so the new kinds ship a numbered migration. Each new kind also gets its delivery default there.
- packages/server/src/domain/settings/effective-config/layer.ts and `EffectiveAppConfig` in packages/contracts/src/settings/index.ts: the instance switch for the buddy feature.
- Backup and restore (the stored-data and portability homes), per the restore question.

## Test plan

- The workspace contract: every verb (read, write, list, stat, remove) and path normalization, with traversal, absolute paths and a host path outside the mounts refused, through the production store.
- The overlay compiler host: a plugin under /work compiles against /sdk; any path outside the allowlist reads as missing; the CLI disk adapter still passes the existing toolchain suites.
- The bounded checker: a pathological recursive type ends at the deadline in the checker child, and the app stays responsive.
- Bash child escape containment: a script that tries to reach the host (process, require, import, the host disk, the DB, the network, the python, javascript and sqlite3 commands) gets nothing, in the style of `tests/server/infra/plugin-host/worker-escape-containment.int.test.ts`.
- Bash child limits: a hostile script hits each limit in turn (each `executionLimits` resource, the /work byte cap, the child's heap and the deadline), and each run ends with that limit named while the app stays responsive.
- The `js` command: a script that hits each limit (guest heap, CPU window, deadline) is stopped with that limit named; a script cannot reach the network; `node` behaves the same as `js`.
- One engine: the bash child's module graph never loads the `run` package, and the install holds no `run`, because the just-bash override resolves it to nothing.
- Skill coverage: a declared export in `packages/plugin-sdk/` with no skill coverage fails the check; the release step packs a skill set whose version equals the SDK's; a skill loads by name and the system prompt carries none.
- The loop: the buddy loop resolves tools only through the tool-use registry and offers only the D363 tool set.
- Small-window mode: a connection under the threshold gets the compact prompt and the core commands, and a locked command unlocks on request.
- Batch nudge: after the set number of consecutive single-lookup steps, the copy sent to the model carries the reminder, and the stored transcript does not.
- Context size: a size above the model's window is clamped with a reason shown; a smaller size turns small-window mode on; trimming starts at the user's size, not the model's window; changing the model clamps the size again.
- Compaction: a pass at the threshold keeps the session goal, the user's rulings and the open state; a manual compact works mid-session; the session record is unchanged after compaction; the turn after a compaction restates where it is before its first tool call.
- Usage-based budgets: a build's budget moves by the connection's reported usage; a local connection counts tokens and runs no money check.
- Bulk trimming: old tool output and written file bodies are trimmed in the copy sent to the model, while the transcript and the cached prefix stay byte-identical; the current tool chain's reasoning reaches the model whole with its provenance, and a compaction turn sends no tool blocks.
- Compression scrub: ANSI codes are stripped; pretty JSON is minified; blank-line runs collapse; four or more identical lines collapse with a count; a passing-test or progress run collapses and a failure line inside it stays.
- Compression elision: output past the threshold keeps its head and tail plus the capped error-looking lines from the middle, verbatim.
- Compression dedup: a repeat of a command's previous output becomes the marker.
- Compression spill: the full output is in the buddy database, and `logs` returns it byte-identical.
- Never on edit input: `write` and `edit` results and a /work file read reach the model uncompressed, and an `edit` with old text the model was never shown is refused with the file's current text.
- Snapshot protocol: a finished build commits one new snapshot whose diff is exactly the changed files; a bash child killed mid-build or mid-commit commits nothing and leaves the branch head where it was; a checkout of an earlier snapshot restores it.
- git: each subcommand through the production bash child and host; a commit is one snapshot on the session branch; log, branch and checkout read the host graph; a git call without the grant is refused.
- Sessions: a session starts empty or from a fork; list, reopen and delete refuse a user with the owner role, an admin, a room host and a room co-member; deleting a session leaves other sessions' snapshots intact and their blobs referenced.
- Forks: a fork records its source plugin and version; forking another user's install is refused; a showcase fork carries its `.ts` source; an upstream merge with no overlap merges by itself; a file changed on both sides waits for keep-theirs, take-upstream or hand-to-buddy; the merged result installs through consent and a widened grant stops for approval.
- Opt-in: a user who never hatches a buddy has zero buddy rows, buddy-database rows, role bindings, jobs and spend, and nothing of the buddy in the prompt; the per-user toggle turns the buddy off and back on; the instance switch off refuses a hatch and every buddy door.
- The buddy database: deleting a user and deleting a buddy each purge that user's workspace rows; the orphan sweep removes rows whose user or agent principal is gone and keeps every live one; a boot backup holds both files.
- Workspace limits: the limit shows before and during a build; a build stops before a step that would cross it and at it, and raising it continues the same build; a plain message turn draws on it; another workspace, an installed plugin and a fork carry none of it; a chat turn is never refused by it; after the fixed number of failed check-and-fix rounds the build stops and shows the failing output.
- Failure output: a failed check, build or run shows the real checker, build or run output to the user.
- Notifications: a landed build, a failed build, a reached cap and a waiting proposal each raise their own kind for the buddy's user, with a deep link that opens the result; the done message names that place; nothing navigates on its own; a muted kind raises no toast.
- Core independence: a core failure reports its own error with the buddy not hatched, and no core path calls the buddy.
- Model picker: the picker shows the bound connection's own pricing and capability.
- Cache-friendly context: two turns of one build send byte-identical prompt prefixes.
- Spend: a buddy build on a connection that does not allow background spend is refused with a plain reason, and the per-build cap stops a build the connection would still fund.
- The buddy's-user-only access: each door (the pane, the build stream, the logs, the approvals and each chat surface) refuses a user with the owner role, an admin, a room host and a room co-member, with one refused case per door for each.
- The buddy role: binding a model without tool calls to the role is refused with a plain reason, and a model with tool calls resolves for it.
- Settings and automation: a buddy settings change or CEL rule waits for the user's approval; an approved buddy rule shows its origin and the one control turns it off.
- Custom commands: check, build, run, logs and js each refuse when the buddy principal lacks the grant, with one refused case per command.
- The build workload: a build survives the tab closing, a restart resumes or fails it with a named reason, the spend cap stops it, and a second active build for the same user is refused.
- Broker share: buddy test runs never take the Workers the user's live plugins hold, under the D349 pool rule.
- The trust model: the buddy principal cannot install, enable, widen grants, create rules or change settings, with one refused case per verb; the approval screen renders from the bundle and diff, so a buddy summary that hides an egress host still shows the host; an update that widens grants stops for approval; a provider key never reaches the buddy.
- Automation: a buddy-made rule shows its origin, the one control disables every buddy-made rule, and D188 and cascade depth still hold.
- Live install: Install leaves the plugin installed and disabled; Install and enable leaves it enabled and running in a running client with no reload, proven by a CT and an e2e run.
- Stage 1's acceptance is a non-technical walk-through from request to a working plugin, checked with pnpm snap and by the project owner.
