---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# Wrap-up surfaces the UX review could not reach get their rendered check

## What

Render-check the surfaces the review did not reach, each in its own state: the no-URL notice (admin provider with no base URL), the 5106 tools refusal (llama.cpp without `--jinja`), the 5159 context-size warning (Agent SDK connection), a falling-back axis tag, the sleep-key 'not set' leaf, the earlier-reply media notice (Anthropic plus generated media), the per-request flat fee, the token-scores section for a non-host member, and light theme.

## Why

The UX review reached about half the surfaces; the rest need states the stage did not hold (`reports/ux-reviewer/2026-12-09-inference-wrapup-surfaces.md`, 'Not reached').

## Done when

Each listed state has a CT or snap capture, or a stated reason it cannot be staged.

## Evidence

Staged:

- No-URL notice: tests/client/features/credentials/components/connection-editor-no-server-url.ct.tsx.
- Sleep-key 'not set' leaf and per-request flat fee: tests/client/features/credentials/components/connection-editor-staged-facts.ct.tsx.
- Earlier-reply media notice, the 5159 context-size warning (as the turn notice the send raises) and the service-tier note: tests/client/features/chat/components/staged-turn-notices.ct.tsx.
- Token-scores / wire-trace entry for a non-host member: tests/client/features/chat/components/message-wire-trace-host-only.ct.tsx.

Not stageable, with the reason:

- 5159 warning in the preset readout: the Agent SDK backend raises it at send time; the readout preview never produces it.
- 5106 llama.cpp tools refusal as a rendered line: it answers only a turn that offers tools, and the corpus room attaches none (turnCarriesTools in packages/server/src/domain/chat/engine/pipeline.ts). Words and fix are covered by tests/inference/backends/openai-compat/server-refusals.int.test.ts and tests/client/features/chat/lib/server-fact-words.test.ts.
- Falling-back axis tag: no readout state the corpus reaches shows it; the fallback itself is proven in compose.int.test.ts.
- Light theme: the account pins a dark theme and no stage hook selects another; the snap --theme gate is the door, and a light capture is the owner's run.
