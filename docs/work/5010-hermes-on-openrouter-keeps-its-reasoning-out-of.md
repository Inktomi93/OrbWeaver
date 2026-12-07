---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Hermes on OpenRouter keeps its reasoning out of the visible reply

## What

State the inline reasoning tags for Hermes on the OpenRouter route, or strip them, so the reasoning lands in the reasoning channel.

## Why

A live probe showed Hermes on OpenRouter returns its reasoning inline in `content`, so the user sees raw reasoning text.

## Done when

A Hermes turn's visible text holds no reasoning and the reasoning channel does, pinned with a recorded reply.

## Evidence

Filled at landing: what ran and where its output is.
