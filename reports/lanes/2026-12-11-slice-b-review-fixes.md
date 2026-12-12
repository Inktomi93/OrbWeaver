# Slice B review fixes (F1-F12)

Survey: codegraph_explore on the reasoning delta seam (backends `onDelta` emit sites, `runChatTurn` callers, `resolveChat`), `codegraph_callers runChatTurn`; rg over `packages/inference/src` for `thinkingDisplay|hidesReasoning` (2 files), `budgetRange` (google.ts 4 hits, anthropic.ts 2), `runChatTurn` outside backends (executor.ts only).

## Findings

- F1 (A1): `roles/executor.ts` `hidingReasoning` and `withoutReasoningText` wrap every chat turn on every wire: no reasoning delta leaves a turn whose `thinkingDisplay` is `omitted`, and the result's `reasoning` is empty and bare-text parts are dropped; parts with replay provenance keep it with text blanked. `exclude` is still sent. Cite in `hosted-routers.ts` states 2026-12-10 probe truth with generation ids; ids recorded in the audit report. Red: `tests/inference/roles/reasoning-hidden-display.int.test.ts` failed on the unfixed executor (two reasoning deltas leaked), green after; the shown-display case is the positive control.
- F2 (A2): tests per clause (see below). Flash-Lite minimum: vendor thinking page (`?generate-content=true`) states 512 to 24576 for 2.5 Flash Lite; the native per-id row at `google.ts` already says 512 and the law's `G.budgetRange` names it. The shared `G.budget` 1024 row is the non-native default. No change.
- F3: `select-field.tsx`: an unset field with a `placeholder` renders the placeholder (the ghost). Carry's clear item is "App default", not "Model default". Red: new CT "an unset display and carry select show the value they run at" failed with the old line (`Received: "Model default"`), green after.
- F4: one home `forms/editor/bound-fields/clear-item.ts` (`CLEAR_VALUE`, `clearItem`); `MODEL_DEFAULT_LABEL` and `APP_DEFAULT_LABEL` in `features/preset/lib/preset-names.ts`. EffortField, SelectField and the message-handling select use them; params-limits and params-deck placeholders use the constant.
- F5: bullet 1 fixed (new `G.levelsFull` row, law row added; red: OpenRouter test for four ids failed with the row's levels set to low and high). Bullets 2 and 3 refuted: `google.ts:821-844` states per-id native `budgetRange` rows (flash 1-24576, flash-lite 512-24576, pro 128-32768); `rg budgetRange` finds four hits in that file, and `google-matrix-facts.int.test.ts:433-453` already read them.
- F6: `advertised/openai-compat.ts` `modeIsGuess` marks `reasoning.mode` a guess where a list says only that a model thinks, so NanoGPT and LiteRouter keep curated adaptive and budget modes. Red: both cases failed with the guess disabled.
- F7: `deepseek-state-round.suite.int.test.ts` reads the third body (structured `response_format`, no tools). Strengthening; no production change.
- F8: ADR 0041 line 17 states the clamp-to-edge and gap-drop for a default effort.
- F9: probe ids recorded in `reports/inference-reasoning-audit/2026-12-08-verified.md`, section "Probe records for the Slice B rows". The two `msg_bdrk_` ids were truncated in the original commit and cannot be recovered; the 48-char Grok id was never kept.
- F10: refused. The item files were deleted at landing; the evidence exists only in the landing commit messages `0f77b56f82` and `a85382d0d9` (rg for both shas in docs, reports, packages, tests: no hit). A merged commit is not amended, and the board tools are not mine. Closing shas for the orchestrator: 5110 `67ae386d20`, 5111 `11f057af22`, 5124 `6887142a25`, 5115 `3c89d4cabf`, 5116 `6418a19fc4`, 5117 `2054eab625`, 5123 `a98a7bec32`, 5126 `10cc7ac4b4`, 5127 `433e36e0d7`, 5128 `b4b8b0e4fd`, 5148 `c559f456f6`.
- F11: file header of `hosted-routers.ts` now admits the OpenRouter reasoning row.
- F12: first half refused: the measured OpenRouter row and the curated row are different tiers (advertised outranks curated, measured outranks advertised, `EVIDENCE_TIERS`), and a planted break in the curated row alone left the OpenRouter case green while breaking both turned it red, so both are needed. Second half not done: no OpenAI matrix row was added for o3-pro and the codex ids (flag for the orchestrator; the law file is `docs/law/model-matrix-openai.md`).

## A2 per clause

- 5139: `chat-wire.int.test.ts` (direct, Opus and Sonnet 4.6 at low to max) and `openrouter-reasoning-wire.int.test.ts` (OpenRouter chat, same levels). Red on OpenRouter only (curated opus row set to `effort` plus the measured regex without 4.6: `max` failed). The direct case is a regression guard; the code spelled it right before the row change.
- 5140: per-id cases on direct (`openai-tool-effort-routes`, codex ids) and OpenRouter (`openrouter-reasoning-wire`, o3-pro and codex), levels sent and clamp warning. Red: curated 5.1-codex levels widened failed the direct cases; o3-pro red needed both rows widened.
- 5141: stream half in `openai-tool-effort-routes`: a Responses server returns the summary only to a request that asked; red with the 5.5 `defaultEffort` removed.
- 5143: `chat-wire` Mythos Preview medium; red with levels `["max"]`.
- 5145: `gemini-25-budget.int.test.ts` native ranges per id (red: flash-lite floor 1024) and an OpenRouter cap case at 24576.
- 5149: `advertised-reasoning-fold` catalog-loaded wire cases on chat and Messages for Haiku, Sonnet and Opus 4.5 (red with the guess fold narrowed to adaptive), Opus 4.5 added to the fold list, Haiku effort case sends a token budget.

## Floor

- `pnpm test` 94 files in the touched dirs, 938 passed; `tests/inference/resolve tests/inference/capability tests/inference/catalog tests/contracts/inference` 120 files passed.
- `pnpm test:ct` params-deck-applies and params-deck-route-carriage: 12 passed.
- `pnpm typecheck` node, inference, client, tests-dom, tests-iso: clean. `pnpm depcruise`: clean. `pnpm lint:eslint:changed`: 25 files, exit 0. `pnpm test:tools` doc check and cite tests: 30 passed.
- Shared-file hunks with the sibling lane: none in route/select, backends or dependency-cruiser. `packages/inference/src/roles/executor.ts` and `plan/reasoning.ts` (one export) are mine.
