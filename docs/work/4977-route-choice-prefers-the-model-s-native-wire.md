---
kind: decision
status: open
updated: 2026-12-07
priority: P2
challenge: A
scores: 3,1,2,1,2
area: inference
plan: model-facts
---

# Route choice prefers the model's native wire among routes that carry the turn whole

## What

Among offered routes that all carry a turn whole (`carriesWhole` in `packages/inference/src/route/select.ts`), prefer the model's native wire: Claude on Messages, GPT on Responses, Gemini on its native API, stated on the model's curated row, never inferred from the id. Row order breaks any tie left. Owner ruling (deja:61275a0a-0c69-4e70-a7df-96caa953232b): a folded mid-chat system row is not a loss, because the fold keeps it in place as a framed note at the end of the user turn (`foldEntry` in `packages/server/src/domain/chat/assembly/shape.ts`), so it does not weigh in route choice. The preset readout preview (`presetRouteOf`) and the pin's `auto` offer follow the same ranking.

## Why

Ties go to hand-ordered rows, so Claude on OpenRouter goes through chat translation instead of Messages, which carries its cache markers, thinking signatures and reasoning replay natively.

## Done when

Resolve cases on OpenRouter, LiteRouter, Google and DeepSeek rows show a tied turn on the native wire and a turn only one route carries whole unchanged, and the live cross-route suite confirms it.

## Evidence

Filled at landing: what ran and where its output is.
