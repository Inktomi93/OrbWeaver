---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Nothing lets a turn state a service tier, logit bias, user or prediction

## What

The OpenAI chat route now reaches its typed options through the native factory, but no request field or setting states `serviceTier`, `logitBias`, `user` or `prediction`; they ride only as row extras. Decide which have a named consumer and give those a statement surface through the request witness, or record that none has one. Source: lane report `reports/lanes/2026-12-04-model-facts-4653-4689-4693.md`.

## Why

A route option nobody can state is a channel with no writer.

## Done when

Each option either has a stated field carried by the witness table with a case, or a recorded reason no surface asks for it.

## Evidence

No option needs a new statement surface, and none has a named consumer.

- `logitBias` already has one. The preset states it (`params.logitBias` in `packages/contracts/src/preset/index.ts`), the preset editor writes it (`packages/client/src/features/preset/components/logit-bias-editor.tsx`), the resolver carries it as `ResolvedSampling.logitBias`, and `spellSampling` in `packages/inference-next/src/plan/sampling.ts` spells it. The native OpenAI chat route sends it in the raw body beside the other samplers (`openAiNativeShape` in `packages/inference-next/src/backends/openai-compat/chat.ts`). Cases: `tests/inference-next/plan/sampling.int.test.ts`, `tests/inference-next/backends/openai-compat/body-shaping.int.test.ts` and, for the editor, `tests/client/features/preset/components/preset-advanced-reach.ct.tsx`. The item's premise is wrong for this option. One gap stays outside this item: no case sends a bias through the native OpenAI route, whose case file is `tests/inference-next/backends/openai-compat/openai-native-chat.int.test.ts`.
- `serviceTier` has no surface by ruling. The plan lists service tiers as out until a surface can consume them (`docs/plans/model-facts/design.md`, Goal and Rejected). A row still states one through `extras.service_tier`, which the native route writes and its case reads.
- `user` has no surface. No preset, setting, contract field, plan or ruling names an end-user id or a safety identifier, and no vendor refuses a request without one.
- `prediction` has no surface. Only the vendor-metadata witness reads its token counts, and it records that no request states a prediction (`packages/inference-next/src/backends/wire/vendor-metadata-witness.ts`).

D107 (`docs/adr/0107-declared-knob-wired-or-cited-as-dormant.md`) rules that a declared field nobody writes or reads is a dead switch, so a request field for `serviceTier`, `user` or `prediction` with no writer would break it. Each of the three becomes a request or preset field when a surface asks for it, with a case in the request witness table.

Survey: `codegraph_explore` on `logitBias ResolvedSampling spellSampling openAiNativeShape preset params logitBias`. `ast-grep` over `packages` for `serviceTier`, `logitBias` and `prediction`, with `-l ts` and `-l tsx`: `logitBias` matched 4 times in `plan/request.ts` and the old `funnel/resolve-chat.ts`, the other two matched nothing. Second method, `rg -i` over the tree: `serviceTier` and prediction appear only in witness text, comments and tests.
