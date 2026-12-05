---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,2,1,2,1
area: connections
plan: model-facts
---

# The model list for a new chat connection mixes in models that cannot chat

## What

On Google AI Studio the add dialog's model list offers speech, image, embedding, music, robotics, research and computer-use models beside the chat models, with no mark that tells them apart, and shows only the first fifty. The Google reader in `packages/inference/src/catalog/google.ts` labels every `generateContent` model `generation`, so a kind filter alone cannot separate them: the distinction needs a stated source, such as a curated Gemini row or the listing's own method and name facts. The picker (`packages/client/src/features/credentials/lib/model-picker-model.ts`) never reads the kind.

## Why

A first user can pick a model that cannot chat and only find out when the first turn fails.

## Done when

The list for a chat connection shows chat-capable models first or only, and any other model it shows carries a visible capability mark.

## Evidence

Filled at landing: what ran and where its output is.
