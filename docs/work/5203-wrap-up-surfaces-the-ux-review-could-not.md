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
- Earlier-reply media notice, the 5159 context-size warning (as the turn notice the send raises) and the service-tier note, each in the dark and the Light seed theme with a contrast read: tests/client/features/chat/components/staged-turn-notices.ct.tsx.
- Wire-trace entry for the host and for a member who joined the room through an invite: tests/client/features/chat/components/message-wire-trace-host-only.ct.tsx. Red: with the host check dropped from showWireTraceFor in message-actions-row\.tsx, the member case fails (expected 0 items, received 1); restored.

Not stageable, boarded:

- 5159 warning in the preset readout: the Agent SDK backend raises it at send time and the readout preview never does; it is staged as the turn notice instead.
- Falling-back axis tag: the readout's preview asks with no tools, tail or formats, so no state raises a fallback (5211).
- llama.cpp tools refusal as a rendered line: the corpus room offers no tools (5212).
