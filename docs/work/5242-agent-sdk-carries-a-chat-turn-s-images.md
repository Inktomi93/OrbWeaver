---
kind: bug
status: doing
updated: 2026-12-11
priority: P1
challenge: A
scores: 2,2,2,2,2
area: inference
lane: wt/agent-a4e95b58d5b118d05
plan: model-facts
---

# agent-sdk carries a chat turn's images and follows the shared error, stop and span rules

## What

A chat turn's images on agent-sdk reach the runtime through `promptImages`, as `roles/attachment-fit.ts` already claims; agent-sdk's max_output retry flag, unclassified-failure retry, stop-word table, structured-reply fold, terminal-tool schema path and span events follow the shared homes. Findings: `reports/sweep/2026-12-11-dup-agentsdk-locallight.md` P1 and P2-2 to P2-7.

## Why

Attachment fit marks images carried, but only side-gen sets `promptImages`, so a chat image becomes the text marker with no warning; the backend also diverges from every sibling on retry, stop words and span events.

## Done when

A chat turn with an image reaches the runtime with the image, proven red without the fix, and each listed P2 is fixed with a test or refused with evidence.

## Evidence

Filled at landing: what ran and where its output is.
