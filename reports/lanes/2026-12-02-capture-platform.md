---
kind: lane-report
lane: capture-platform
item: 4607, 4617
date: 2026-12-02
status: complete
---

# capture-platform: the test-only capture view is deleted; the server-platform P3 bundle is closed

Lane `capture-platform`, worktree `/home/inktomi/.local/share/opencode/worktree/4337ed/capture-platform`,
cut from `main`.

Items: **4607** — `wireViewOfCapture` had no production reader; **4617** — the six server-platform P3 findings
from `reports/code-reviewer/2026-12-02-unpushed-d-server-platform.md` (F4–F8 plus the automation-domain test gap).

## 4607 — deleted, with the no-use evidence

`wireViewOfCapture` was exported through the components door and called by exactly one file:
`tests/client/components/_wire-view-stories.tsx:13`. `codegraph callers wireViewOfCapture` returns that story and
the two import statements, nothing else; `rg "contracts/debug" packages/client` returned only the three files
this change deletes. The live-capture data has one reader, and it is not the client: `/api/_debug/wire/captures`
is registered at `packages/server/src/foundation/observability/debug/routes.ts:414-430` and read by the `wire-tap`
CLI (`tooling/src/wire-tap/ops/captures.ts:22`). No Den, instance or chat screen shows a captured provider body.

Option (a) would have meant inventing a client surface (and a settings knob) for a read nothing asks for, which the
item forbids. Deletion is the recorded answer:

- deleted `packages/client/src/components/wire-view-capture.ts`, `tests/client/components/_wire-view-stories.tsx`
  and `tests/client/components/wire-view.ct.tsx`;
- removed the door export (`components/index.ts`) and the capture-only copy (`WIRE_CAPTURE_*` in
  `wire-view-names.ts`);
- corrected the two headers that claimed a capture source: `components/wire-view.tsx` (now one source, the stored
  variant) and `features/chat/components/variant-wire-viewer.tsx`;
- un-exported `WireMessage`/`WireTool`, which the deleted adapter was the only external importer of (knip caught
  them on the first pass).

`WireViewer`, `WireSlabSection` and `WireView` stay: the chat viewer builds a `WireView` in
`variant-wire-viewer.tsx:87-117` and renders it at `:201`, and four CTs mount that viewer
(`variant-wire-injections`, `variant-wire-macros`, `variant-wire-no-prompt`, `chat-reads-boundary`). Only the
capture adapter and its CT were test-only.

## 4617 — the six findings

| Finding | Fix |
| - | - |
| F4 unwired `buddyStep` filter | Deleted the member from `WireCaptureFilter` (`foundation/observability/contract/wire-capture.ts`), both filter branches and `sameStep` (`debug/wire-capture.ts`), and narrowed `recentTurnOutcomes` to `Pick<WireCaptureFilter, "chatId" \| "limit">`. Verified the four call sites pass no step filter: `debug/routes.ts:428,441`, `debug/bug-report.ts:178,185`. The row fields `buddyStep` stay — the buddy trace and `buddyTurnOutcome` write them. |
| F5 exported `STALE_RULE_FINGERPRINT` | Now a private const in `automation/verbs/check-rule-update.ts:17-19`; the comment states the real mechanism: the card (`entry/compose/buddy-proposal-ops.ts:130`) and the approval (`:160`) both call `checkRuleUpdate`, neither imports the string. `apply-proposals.int.test.ts` no longer imports it: the approval case asserts `BUDDY_OP_CODES.approvalRefused` plus the untouched row; the card case asserts one issue naming the path. |
| F6 lift before the cheap checks | `ToolDraft.argsSchema` is now `() => z.ZodType<A>`; `registerTool` evaluates it after the name regex and collision check (`substrate/register-tool.ts:64-79`). All three registrars pass thunks; the plugin's untrusted lift is deferred (`verbs/register-plugin-tool.ts:113`). The `instanceof z.ZodObject` guard reads a second binding so its narrowing cannot erase `A` in the run closure. |
| F7 stale cite | `tool-use/contract/results.ts:70` now cites `substrate/register-tool.ts`. |
| F8 copied refusal literal | `tests/workbench/check-verdict.test.ts` imports `stopped` and builds `outsideRefusal`/`overCapRefusal` through it, comparing the whole `CompileOutcome`. |
| Tests | New `tests/server/domain/automation/verbs/check-rule-dry-runs.int.test.ts`: `checkRuleUpdate` passes on the row it read, refuses a moved row (stale fingerprint) and a place the row does not watch, and writes nothing; `checkRuleFromPreset` plans a global preset field-for-field with the row the mint writes, refuses both scope crossings and an outsider at the chat preset's host gate, and writes nothing. |

## Verification

Run on the final tree; every output read.

- `pnpm typecheck packages/server/tsconfig.json packages/client/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json` — exit 0, all five programs (the script also runs `packages/server/tsconfig.router.json`).
- `pnpm test tests/server/domain/automation tests/server/domain/tool-use tests/server/foundation/observability tests/server/entry/debug-gate-admission.int.test.ts tests/workbench` — 439 passed, 3 failed, none in the changed surface: two `tests/workbench/run.int.test.ts` cases require prebuilt showcase bundles (the suite's own message), one 5 s timeout in `settings-read.int.test.ts` under the 58-file parallel run.
  - `pnpm --filter @orb/showcase-plugins build` — 9 bundles built, exit 0.
  - Rerun of those two files alone — 72 passed, exit 0 (the timeout was load).
- `pnpm test` on the directly changed suites — `check-rule-dry-runs` 2 passed, `apply-proposals` 26 passed, `check-verdict` 11 passed.
- `pnpm knip` — exit 0; `pnpm knip:prod` — exit 0 (five pre-existing tag hints in `transport/trpc/context.ts`, untouched).
- `pnpm depcruise` — 0 violations, 10,675 modules / 71,134 dependencies.
- `pnpm exec biome check <15 changed files> --diagnostic-level=error` — clean.
- `pnpm lint:eslint:changed` — exit 0, 15 files.

No CT was added (one was deleted), so `pnpm test:ct` was not run; the surviving wire renderer keeps its four chat
CTs. `tests/server/transport` was not run: no transport file changed, and `stream-order`'s
`transport/trpc/stream/frame-queue.ts` was not touched.

## What this lane did not do

- Did not edit either work item or call `pnpm doc land`; the orchestrator closes 4607/4617 on these receipts.
- Did not add a client capture surface, a settings knob or a `buddyStep` query parameter.
- Did not touch board-number cites or any `stream-order`-owned file.
