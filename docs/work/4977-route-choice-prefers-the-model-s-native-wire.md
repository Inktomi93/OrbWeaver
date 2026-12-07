---
kind: decision
status: blocked
updated: 2026-12-07
priority: P2
challenge: A
scores: 3,1,2,1,2
area: inference
blocked: owner
plan: model-facts
---

# Route choice prefers the model's native wire and weighs a folded system row

## What

The route selector (`chooseRoute` in `packages/inference/src/route/select.ts`) ranks routes only by compose axes, then row order. Two proposed changes, decided together: among routes that all carry the turn whole, prefer the model's native wire (stated on its curated row: Claude on Messages, GPT on Responses, Gemini native); and count a folded mid-chat system row as a given-up axis, so a route that keeps the row in place beats one that folds it. Owner asked in chat whether route choice is just whatever comes first (deja:61275a0a-0c69-4e70-a7df-96caa953232b).

## Why

Ties go to hand-ordered rows, so Claude on OpenRouter goes through chat translation instead of Messages, and a turn whose system row one route keeps is folded on another; both change behaviour on every multi-route row.

## Done when

The owner rules; the chosen ranking is built with resolve cases on OpenRouter, LiteRouter, Google and DeepSeek rows, and the cross-route suite confirms it live.

## Evidence

Filled at landing: what ran and where its output is.
