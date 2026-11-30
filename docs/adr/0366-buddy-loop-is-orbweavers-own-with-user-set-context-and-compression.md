---
kind: adr
status: active
updated: 2026-11-30
---

# The buddy loop is Orbweaver's own, with a user-set context, compaction and deterministic output compression

## Context

The familiar needs a loop that reaches models through the product's connections, a context that stays small enough for local models and cheap for hosted ones, and plugin-author knowledge that does not bloat every prompt. Each has an off-the-shelf answer that brings a second provider layer or a second skill source. The buddy plan (`docs/plans/buddy/design.md`) rules each one. The runtime that hosts the loop is D363, the build job around it is D364 and the session history under it is D365.

## Decision

The familiar runs on Orbweaver's own loop, with a context the user sizes and the host trims.

**The loop.**

- The loop lives in `domain/buddy`, over `@orb/inference` and the tool-use registry (`packages/server/src/domain/tool-use/`). Connection, credentials, stats, budgets and authz apply to it like any other caller. It resolves tools only through the registry's workspace area and offers only the fixed workspace tool set (D363). The familiar's chat area is a separate turn with its own area of tools, and it never runs this loop.
- Whether chat's tool loop in `packages/server/src/domain/chat/engine/pipeline.ts` lifts into an engine the buddy loop shares is not decided.

**The context.**

- The context is cache-friendly: a stable prefix, and workspace search through the shell instead of pasted source.
- The user sets the familiar's context size, a familiar setting only the familiar's user can see or change. It defaults to the assigned model's window and cannot exceed it. The window is `generationOf(resolved).context.window` (`packages/inference/src/contract/resolved.ts`). The size clamps to it the way `windowForPreset` (`packages/contracts/src/inference/capability/reads.ts`) clamps a preset's Max context, so the two share one rule. The size sets the small-window threshold, the trim start, the send budget and the compaction threshold.
- Under the small-window threshold, the loop sends a compact prompt and only the core commands, and unlocks the rest on demand. After consecutive single-lookup steps, the loop adds a one-line batch reminder to the copy sent to the model.
- Old bulk (tool output and written file bodies) is trimmed only in the copy sent to the model. The transcript and the cached prefix stay unchanged.
- Reasoning rides back by the house carry mode `tool-chain`, never by the trim. Anthropic requires a tool-use turn's thinking blocks back with its tool results ("Required: within a tool-use turn, pass thinking blocks back"), and refuses a carried block whose prefix changed unless the request asks to drop it. So the current tool chain's reasoning is sent whole with its provenance, an earlier send's reasoning is not sent, and the wire asks to drop a block whose prefix a trim changed.
- A compaction turn is offered no tools, so its copy writes every tool call and result as text. Anthropic refuses tool blocks in a request that defines no tools.
- Long sessions compact under a familiar-owned instruction in `domain/buddy`, adapted from `.claude/hooks/compact-instructions.sh`. It asks for each decision with its reason, the ruled-out approaches, the familiar user's rulings quoted word for word, the state that proves where the work stands, the acceptance items with their status, the open questions and the exact next step. Compaction changes only what is sent, and the trimmed transcript stays as the session record. The host adds the open state from its own records, never from the model's summary. The next turn after a compaction restates where it is before it acts.

**Output compression.**

- The host compresses bash and custom-command output before the model sees it, deterministically and with no model. The engine is pure and lives in `@orb/kit`, and `@orb/workbench` applies it.
- It scrubs without loss (ANSI codes, pretty JSON, blank-line runs, repeated lines and long runs of passing-test and progress lines, where a failure line always ends a run). Past a size threshold it keeps the head, the tail and capped error-looking lines from the middle. It replaces a repeat of the previous output with a marker. The full output is stored in the workspace database, so `logs` returns it byte-identical.
- Compression never touches a `write` or `edit` result, or a read of a `/work` file. The model always edits against text it saw. An `edit` with old text the model was never shown verbatim is refused, and the refusal returns the file's current text.

**Skills.**

- The `/skills` mount is a new plugin-author skill set built for the familiar and versioned with the SDK. It ships and bumps with the plugin-authoring release (`scripts/release-plugin-authoring.ts`, `packages/plugin-authoring-version.txt`), so its version always matches the SDK's. `/sdk` and `/examples` are read-only mounts of the SDK declarations and the showcase plugins.
- A skill loads on demand by name, and none is pasted into the prompt.
- The SDK skills cover every declaration in `packages/plugin-sdk/` and are generated from the declarations or checked against them, so a declared export with no skill coverage fails the check. The front-end skills derive from `docs/law/UI-Primitives-and-Reuse.md`, `docs/law/UI-Theming-and-Content.md`, `docs/law/UI-Density-Law.md` and `packages/ui/src/tokens/tokens.json`. They teach a plugin author what to do and do not restate the law.

## Consequences

The familiar needs no external agent harness, and every model call passes the product's own budget and authz checks. The product owns a compression engine and a compaction instruction. A bump to the SDK ships a new skill set, and the coverage check fails a release that skips one. The buddy plan's test plan names the cases for each part.

## Alternatives rejected

- OpenCode as the familiar's harness: rejected, it is a whole application with its own providers and disk tools, and it bypasses connection, credentials, stats, budgets and authz.
- The pi agent kernel: rejected, it is a second provider layer and a second loop beside chat's.
- The repository's own agent skills on `/skills`: rejected, they are written for developing Orbweaver, not for authoring plugins.
