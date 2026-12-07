---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-ad7c2b18d7c71887b
plan: custom-endpoints
---

# Route behaviour reads wire and transport facts, never a name

## What

Replace the name checks that decide route behaviour with facts.

- The `req.api === "agent-sdk"` checks in `roles/attachment-fit.ts`, `roles/executor.ts`, `roles/document-upload.ts`, `backends/wire/chat-request-witness.ts` and `route/select.ts` read a wire property from `WIRE_DEFS`, as `resolve/availability.ts` does with `runtime`.
- Ollama's native chat becomes a transport table keyed by `NativeChatApi`, replacing the `features.nativeChat === "ollama"` checks in `backends/openai-compat/model.ts`, `roles/attachment-fit.ts` and the resolver.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "do we have our shit set up properly to cleanly be able to support that kind of stuff?"

## Why

A Custom connection that borrows a server's routes behaves correctly only if no code asks which server or runtime it is; today a second runtime-backed wire or native chat transport needs every check found by hand.

## Done when

`ast-grep` finds no `api === "agent-sdk"` or `nativeChat ===` comparison in `packages/inference/src`, and a planted new `NativeChatApi` member fails `tsc` only at the transport table.

## Evidence

Filled at landing: what ran and where its output is.
