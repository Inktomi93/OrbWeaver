---
kind: work
status: open
updated: 2026-12-11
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

- Sleep-key 'not set' leaf and per-request flat fee: tests/client/features/credentials/components/connection-editor-staged-facts.ct.tsx, now reading both from the leaf table.

- Earlier-reply media notice, the 5159 context-size warning (as the turn notice the send raises) and the service-tier note, each in the dark and the Light seed theme with a contrast read: tests/client/features/chat/components/staged-turn-notices.ct.tsx.

- Wire-trace entry for the host and for a member who joined through an invite: tests/client/features/chat/components/message-wire-trace-host-only.ct.tsx.

- The llama.cpp tools refusal as a rendered line and its fix: tests/client/features/chat/components/reply-failure-notice.ct.tsx (5212). The hosted room offers the reaction tool when characters may react, so no corpus change was needed.

- Token-scores section of the wire viewer, for the host: tests/client/features/chat/components/variant-wire-logprobs.ct.tsx. A non-host member never reaches it: the wire-trace entry is host-only, which message-wire-trace-host-only.ct.tsx pins.

Not stageable, with the reason:

- 5159 warning in the preset readout: the Agent SDK backend raises it at send time and the readout preview never does; it is staged as the turn notice instead.
- Falling-back axis tag: no state the readout can reach raises a fallback, because the preview asks with no tools, tail or formats (5211). The tag and its word table are removed.
