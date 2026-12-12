# OC branch merge and review fixes

Commits: 034110cacb (merge), 0c6f3274c6 (inference), 3ac8b4986f (client), 7af4e449ba (task-list order).

## Survey
codegraph index built in the worktree (`scripts/worktree-codegraph-index.sh`). Findings were located from the reviewers' file:line and `rg` over packages and tests (servedTierWarning, STANDARD_TIER, SYSTEM_FINGERPRINT_*, serviceTierStandard, axisCarriedLines, MAX_OUTPUT_NAME, creditsReply). No ast-grep counts run.

## Merge resolutions (14 conflicted paths; the brief said 13, tasks.md was the 14th)
- embedding.ts: main's labels + branch's markup-free reasons. embed-space-facts.ts: both imports.
- route-choice.int.test.ts, inference-turn-steps.test.ts, review-mirror.py: main's.
- server-type CT: main's hunk. params-deck: both import sets; ReasoningModeField placeholder uses MODEL_DEFAULT_LABEL.
- draft-models-check: main's gate. own-server CT: main's stale pair + branch key-once test; unused imports dropped.
- staged-facts CT: branch's. readout CT: main's hunk. finished-list CT: main's loop for both counts + branch's tail control.
- docs/work/README.md and docs/plans/model-facts/tasks.md: joined by hand. `pnpm doc index` is refused by the guard (board is the orchestrator's); regenerate both. After the hand join the doc check (tests/tooling/doc/ops/check.int.test.ts) is green.
- Merge-time floor: typecheck client, inference, contracts, tsconfig.node.json, tsconfig.tests-dom.json (exit 0); route-choice + tests/contracts + space-facts-preview (805 passed); inference-turn-steps (30 passed); five conflicted CTs each passed (own-server 19, server-type, staged-facts, readout 5, finished-list 4).

## Fixes, with red evidence
- A1: draft-models-check.tsx `addressKey` gate on the List models catch. CT `a List models read refused after the user changed the address...` red on old file (Expected false, Received true; control passes), green with gate.
- A2-1: servedTierWarning reads `features.serviceTierStandard`; Anthropic provider row and Google native route state `standard` (builtin-providers.ts). Red: chat-wire router case (OPENROUTER_MESSAGES, priority) and Google relay case, both failed before the change.
- A2-2: fetch.ts reshapedUsage carries the reply's whole `usage` under the mapped token totals. Red: 3 new reply-reshape-carry cases (reasoning tokens, cache counts, cost; JSON and stream; mapped path still wins).
- A2-3: SYSTEM_FINGERPRINT_WIRE_KEY now only in contract/wire-vocabulary.ts; STANDARD_TIER only in builtin-providers.ts (inference copies removed).
- A2-4: reasoning.int.test.ts agent-sdk case uses an effort-mode model with defaultEffort minimal. Red with `args.effortAsked` removed from reasoning.ts:910 (1 failed), restored.
- A2-5: model-matrix-openai.md "Execution mode" table; two probe lines in model-matrix-openai-2.md (ids from the 2026-12-08 audit). G17 is marked UNPROBED (suspicion S1 stays open).
- F3: readout CT checks the dropped-effort row against the room's own notice description, uses PRESET_MAX_OUTPUT_LABEL. Red with the preview reworded to the toast's past tense (plant in adjustment-notice.ts), restored.
- F4: CREDITS_REPLY_LABELS + labelledEnum/format on the leaf. Red: staged-facts credits case with plain enum ("OpenRouter's reply" absent, raw `openrouter` shown).
- F5: staged-facts reads DEFAULT_SLEEPING_KEY for the row. Red with `unset: NOT_SET` (received "not set").
- F6: removed "media"/"estimate" and the two warning-notice copy assertions (data/behavior checks instead). F7: header. F8: MAX_OUTPUT_NAME export dropped; CT reads PRESET_MAX_OUTPUT_LABEL.
- A4: SERVER_URL_HELP in credentials-names.ts; `axisCarriedLine` in compose-axis-words.ts, called by readout-parts and the readout CT.

## Checks
typecheck (client, inference, contracts, node, tests-dom) exit 0 after fixes; node suites: reply-reshape, chat-wire, google, openai-compat (375), plan/resolve/roles/contracts (1536), capability/conformance/anthropic/google/server connection (806), warning-notice + client lib (233); CTs after fixes: own-server, staged-facts, staged-turn-notices, readout, list-on-input, own-server-rows all exit 0; `pnpm lint:eslint:changed` 234 files exit 0; `pnpm depcruise` clean (11324 modules); biome clean on touched paths.

## Flags
- `pnpm doc index` owed (docs/work/README.md, tasks.md hand-joined).
- main has moved 2 commits past this branch's base; re-merge before landing.
- S1 (healthcare ids match the pro-mode row), S2, S3 stay open as the reviewers left them.
- finished-list CT final run was not repeated after the merge commit; it passed at merge time and nothing in it changed since.
