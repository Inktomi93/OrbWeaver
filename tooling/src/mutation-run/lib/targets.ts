// The files `pnpm test:mutation:targets` runs, one row each. Add or remove a target by adding or removing its row;
// `--candidates` prints what the change history ranks and this list lacks. A row names `tests` only when the lookup in
// ./target-tests.ts misses the tests that reach the file; those tests then replace the lookup.
//
// A row is a run that landed a verdict, never a plan: every file the buddy sweep covers has a row, and a file left out
// is one the sweep's own report names with its reason, never one silently missing. A target enters here when its run's
// report does.

/** One file the hand-run mutation pass covers, and why it is worth the run. */
export interface MutationTarget {
  readonly file: string;
  readonly tests?: readonly string[];
  readonly reason: string;
}

export const MUTATION_TARGETS: readonly MutationTarget[] = [
  { file: "packages/server/src/infra/plugin-host/process-runtime.ts", reason: "the plugin runtime pool and the parent side of each guest process" },
  { file: "packages/server/src/domain/chat/verbs/turn.ts", reason: "the turn front door: gate, identity, connection, speakers, round" },
  { file: "packages/server/src/entry/lifecycle.ts", reason: "boot and shutdown order" },
  { file: "packages/server/src/domain/chat/engine/engine.ts", reason: "the turn lifecycle shell around one speaker" },
  { file: "packages/server/src/domain/chat/verbs/read.ts", reason: "chat reads and the membership gate on each" },
  { file: "packages/server/src/infra/plugin-host/budgets.ts", reason: "the plugin host's abuse limits" },
  { file: "packages/ui/src/content/theme-scope/clamp.ts", reason: "the theme value boundary: parse, clamp or drop" },
  { file: "packages/server/src/domain/chat/verbs/edit.ts", reason: "canon edits on slots and variants" },
  { file: "packages/server/src/infra/plugin-host/membrane.ts", reason: "the capability-gated host calls a plugin makes" },
  { file: "packages/server/src/domain/chat/persistence/queries.ts", reason: "membership-scoped chat, canon and stream-log reads" },
  { file: "packages/server/src/infra/network/egress.ts", reason: "outbound address and port policy" },
  { file: "packages/server/src/domain/connection/verbs/connections.ts", reason: "the one writer of connection rows and its refusals" },
  { file: "packages/client/src/data/invalidation.ts", reason: "which cached reads a bus event or mutation refreshes" },
  { file: "packages/server/src/domain/chat/engine/pipeline.ts", reason: "the per-turn pipeline: request, stream, history fit" },
  { file: "packages/inference/src/backends/openai-compat/chat.ts", reason: "one chat turn on the OpenAI-compatible wire" },
  { file: "packages/server/src/domain/stats/persistence/rebuild-from-canon.ts", reason: "the stats rebuild from canon" },
  { file: "packages/inference/src/resolve/resolve-task.ts", reason: "the resolver from task and principal to connection and model" },
  {
    file: "packages/inference-next/src/identity/model-key.ts",
    reason: "the one model-key fold every fact lookup reads: each fold rule, each spelling it leaves alone, and the distinct pairs it must never merge",
  },
  {
    file: "packages/inference-next/src/capability/record.ts",
    reason: "the capability fact record: each leaf at its declared granularity, every attempt and its winner, and the marks derived from them",
  },
  {
    file: "packages/inference-next/src/capability/synthesize.ts",
    reason: "the capability fold: the tier order, the catalog miss, the budget-mode exception and the two derived leaves",
  },
  {
    file: "packages/inference-next/src/capability/explain.ts",
    reason: "the explainer: every leaf with its attempts, roles and cites, and the wire projection that marks only the record's own winner",
  },
  {
    file: "packages/inference-next/src/capability/sources/sibling-route/openrouter.ts",
    reason: "the sibling-route whitelist: the leaves another route's catalog may fill, the ones it never takes, and stated against estimated",
  },
  {
    file: "packages/inference-next/src/plan/compose.ts",
    reason:
      "the conflict table and the search that picks each turn's axes: every row, every fallback's justification, and the refusal that names the colliding axes",
  },
  {
    file: "packages/inference-next/src/plan/tools.ts",
    reason:
      "the tools planner: the choice offered tools ride under, a forced choice's fallback, a choice the model refuses, and each wire's answer to tools its route cannot carry",
  },
  {
    file: "packages/inference-next/src/plan/sampling.ts",
    reason:
      "the sampling planner: each api's carriage of a sampler, the row's body spelling with its envelope and stage order, and the drop warning for a sampler carried nowhere",
  },
  {
    file: "packages/inference-next/src/route/select.ts",
    reason: "the route a turn is sent on: the first offered route in row order that composes it, or the refusal that names every route",
  },
  { file: "packages/server/src/domain/chat/context.ts", reason: "the chat context and the subsystem ops it binds" },
  { file: "packages/server/src/domain/buddy/substrate/context.ts", reason: "the copy, trim and compaction arithmetic every step reads" },
  {
    file: "packages/server/src/domain/buddy/substrate/prompt.ts",
    tests: [
      "tests/server/domain/buddy/substrate/**/*.test.ts",
      "tests/server/domain/buddy/verbs/loop.int.test.ts",
      "tests/server/domain/buddy/verbs/loop-wires.int.test.ts",
    ],
    reason: "the system prompt and its assembly, the one string the model always receives",
  },
  {
    file: "packages/server/src/domain/buddy/substrate/side-turn.ts",
    tests: ["tests/server/domain/buddy/substrate/side-turn.test.ts"],
    reason:
      'the one structured side turn: the bounded retry with its appended issues, the usage of every answered attempt, and the one-item reply whose absent item fails the turn instead of answering ""',
  },
  {
    file: "packages/server/src/domain/buddy/substrate/companion.ts",
    reason: "the hatch's defaults, the mood's decay and hold, the bond tiers, sleep and the ceiling, and the voice block every step sends",
  },
  {
    file: "packages/server/src/domain/buddy/persistence/loop.ts",
    reason: "the session record's append and its backward walk for the newest unanswered ask",
  },
  {
    file: "packages/server/src/primitives/serde/buddy/index.ts",
    reason: "the backup part's schema, its caps and its export clip",
  },
  {
    file: "packages/server/src/domain/buddy/substrate/portability.ts",
    reason: "a session part's closure, its whole-graph check, and the refusal text a restore reports",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/portability.ts",
    tests: ["tests/server/domain/buddy/persistence/backup.int.test.ts", "tests/server/domain/buddy/persistence/workspace-caps.int.test.ts"],
    reason: "the restore front door: the foreign-owner refusals, the free session name, the hatch rollback and the workspace cap a part must pass",
  },
  {
    file: "packages/server/src/domain/buddy/persistence/portability.ts",
    reason: "the backup's reads and a restore's writes: the held-id lookups, the whole-part insert, and the unreadable-row guard",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/approval.ts",
    tests: [
      "tests/server/domain/buddy/verbs/approval.int.test.ts",
      "tests/server/domain/buddy/verbs/apply-proposals.int.test.ts",
      "tests/server/domain/buddy/verbs/discard-proposals.int.test.ts",
      "tests/server/domain/buddy/verbs/draft-refusals.int.test.ts",
      "tests/server/domain/buddy/verbs/provider-key.int.test.ts",
      "tests/server/domain/buddy/verbs/instance-settings.int.test.ts",
    ],
    reason:
      "the approval screen and its two answers: the per-item pin, the diff base, the install doors and every refusal they write; a failed activation answers its own error from the typed `SetGrantResult.activation`, so no branch reads the row's nullable `lastError`",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/chat.ts",
    tests: [
      "tests/server/domain/buddy/verbs/chat.int.test.ts",
      "tests/server/domain/buddy/verbs/chat-rounds.int.test.ts",
      "tests/server/domain/buddy/verbs/connection-drafts.int.test.ts",
      "tests/server/domain/buddy/verbs/instance-settings.int.test.ts",
      "tests/server/domain/buddy/verbs/preset-knobs.int.test.ts",
      "tests/server/domain/buddy/verbs/voice.int.test.ts",
    ],
    reason: "the chat area's one running thread: the prompt-room fit, the round ceiling, the cancel and the clipped tool answer",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/hatch.ts",
    tests: [
      "tests/server/domain/buddy/persistence/hatch.int.test.ts",
      "tests/server/domain/buddy/verbs/companion.int.test.ts",
      "tests/server/domain/buddy/verbs/hatch-cancel.int.test.ts",
      "tests/server/domain/buddy/verbs/hatch-models.int.test.ts",
      "tests/server/domain/buddy/verbs/needs-input.int.test.ts",
      "tests/server/domain/buddy/verbs/toggle.int.test.ts",
      "tests/server/domain/buddy/verbs/voice.int.test.ts",
    ],
    reason:
      "the opt-in: the model judge and its picker, the mint-keep-rollback of the buddy, the soul's cancel arm, and what the status reads as work, ask or sleep",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/hatch-run.ts",
    tests: ["tests/server/domain/buddy/persistence/drawn-sheets.int.test.ts", "tests/server/domain/buddy/verbs/hatch-run.int.test.ts"],
    reason:
      "the draw-your-own run: the disabled gate, the lock draft's wire name and prompt, the canonical approval and the stale row, the drawn row and the mirror, and the pack that dresses the familiar; the lock's one-item reply is read by `sideTurnReplyOf`, whose absent-item case the substrate test forces",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/agent-tools.ts",
    tests: [
      "tests/server/domain/buddy/verbs/agent-partition.int.test.ts",
      "tests/server/domain/buddy/verbs/agent-tools.int.test.ts",
      "tests/server/domain/buddy/verbs/loop.int.test.ts",
      "tests/server/domain/buddy/verbs/needs-input.int.test.ts",
    ],
    reason:
      "the familiar's own tools: the write and edit refusals, the shown-text set, the ask slot and its notice, the run's step trace, and the trial a call's ran names",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/expert-tools.ts",
    tests: [
      "tests/server/domain/buddy/verbs/expert-reach.int.test.ts",
      "tests/server/domain/buddy/verbs/expert-tools.int.test.ts",
      "tests/server/domain/buddy/verbs/instance-settings.int.test.ts",
    ],
    reason:
      "the settings and automation-rule experts: the catalog listing and its seats, the rule index and its presets, the corrupt-row and missing-reference refusals, and both full-answer boundaries; the catalog placement check is a registration-time assertion whose gap message the suite forces with a phantom setting",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/fork.ts",
    tests: ["tests/server/domain/buddy/verbs/fork.int.test.ts", "tests/server/domain/buddy/verbs/plugin-run.int.test.ts"],
    reason:
      "a fork and its upstream merge: the source and install reads, the never-installed base, the per-file conflict and its stale pin, and the bundle entries a merge keeps or drops",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/memory.ts",
    tests: ["tests/server/domain/buddy/verbs/memory.int.test.ts"],
    reason:
      "the familiar's facts: the capped and open build refusals, the timer's quiet and reported exits, the extraction's structured answer and retry, the spend and recall windows, and the delete's purge",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/drafts.ts",
    tests: [
      "tests/server/domain/buddy/persistence/drafts.int.test.ts",
      "tests/server/domain/buddy/verbs/apply-proposals.int.test.ts",
      "tests/server/domain/buddy/verbs/discard-drafts.int.test.ts",
      "tests/server/domain/buddy/verbs/draft-refusals.int.test.ts",
      "tests/server/domain/buddy/verbs/expert-reach.int.test.ts",
      "tests/server/domain/buddy/verbs/instance-settings.int.test.ts",
    ],
    reason:
      "the chat-area drafts: the write-time parse and card checks, the review's issue versus card split and its re-read grants, the apply's stale pin and per-kind ops, and the discard's own-user scope",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/sessions.ts",
    tests: [
      "tests/server/domain/buddy/persistence/workspace-caps.int.test.ts",
      "tests/server/domain/buddy/verbs/fork-listing.int.test.ts",
      "tests/server/domain/buddy/verbs/pane-reads.int.test.ts",
      "tests/server/domain/buddy/verbs/sessions.int.test.ts",
    ],
    reason:
      "the session verbs: the taken name as a conflict while the session-cap refusal stays distinct, the live-build delete refusal, the fork origin on a listing, and the caller's own-user scope over list, delete and files",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/history.ts",
    tests: ["tests/server/domain/buddy/verbs/session-history.int.test.ts"],
    reason:
      "a session's history, diff and restore: the first-parent line and its pages, the per-file diff and its reach scope, the restore's live, open-row and mid-read build refusals, its message and nothing-to-restore, and a fork's parentless import root files",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/chat-tools.ts",
    tests: [
      "tests/server/domain/buddy/verbs/connection-drafts.int.test.ts",
      "tests/server/domain/buddy/verbs/expert-reach.int.test.ts",
      "tests/server/domain/buddy/verbs/provider-key.int.test.ts",
    ],
    reason:
      "the chat-area connection tools: the propose grant and pre-hatch refusals, the catalog's non-secret fields, the draft check and its not-JSON answer, and the no-lookup, no-dial, no-key reach",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/pane-reads.ts",
    tests: ["tests/server/domain/buddy/verbs/pane-reads.int.test.ts"],
    reason:
      "the pane's reads: the connection's own pricing and metered flag, the workspace limit against spend, the latest build's spend and turns over assistant and compaction rows, and a cancel, a forbidden row and a real fault kept apart from no model",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/react.ts",
    tests: ["tests/server/domain/buddy/verbs/reactions.int.test.ts"],
    reason:
      "a host event's reaction: the pool line by event key, the cooldown and its failure bypass, the switch, one line per event, the model's own cleaned line and its refusals, the question-held build that says nothing, and a refused model-line write that logs its event and lands the pool line",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/delete.ts",
    tests: ["tests/server/domain/buddy/persistence/purge.int.test.ts", "tests/server/domain/buddy/verbs/sessions.int.test.ts"],
    reason:
      "deleting a buddy and the orphan sweep: every buddy-database table and the build workloads emptied while another user's rows and other work stay, the drawings and hatch run unlisted, the principal and workspace gone so the next hatch is empty, and both orphan arms (a missing agent and a missing owner)",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/trace.ts",
    tests: [
      "tests/server/domain/buddy/verbs/build.int.test.ts",
      "tests/server/domain/buddy/verbs/loop-wires.int.test.ts",
      "tests/server/domain/buddy/verbs/hatch-run.int.test.ts",
    ],
    reason:
      "the two process-wide trace reads: the owner gate asked at the verb as well as the router, a build's records and steps bounded by the caller's limit, and the hatch fires filtered to the caller and bounded by the limit",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/pet.ts",
    tests: ["tests/server/domain/buddy/persistence/drawn-pets.int.test.ts", "tests/server/domain/buddy/verbs/pet.int.test.ts"],
    reason:
      "the pet door and the drawings list: the caller's own hatched familiar dressed with an owned sheet or a bundled creature, the drawn sheets newest first and capped at the newest, and a switched-off instance listing none",
  },
  {
    file: "packages/server/src/domain/buddy/verbs/set-grants.ts",
    tests: [
      "tests/server/domain/buddy/verbs/agent-tools.int.test.ts",
      "tests/server/domain/buddy/verbs/grants.int.test.ts",
      "tests/server/domain/buddy/verbs/run-workbench.int.test.ts",
    ],
    reason:
      "the approval set: a replaced whole set read back in the tuple's order, a subset answered without the actions left out, and the read refused before a hatch and while the instance switch is off",
  },
];
