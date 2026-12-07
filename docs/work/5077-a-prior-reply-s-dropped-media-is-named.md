---
kind: bug
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# A prior reply's dropped media is named truthfully to the user

## What

When Anthropic drops a prior reply's media (`backends/anthropic-messages/chat.ts`), the client notice at `packages/client/src/features/chat/lib/warning-notice.ts` says "This model can't see images". That is false for Claude: the media was a past reply's output the wire could not carry back, not an input the model cannot see. Give that case its own words, and check it with ux-reviewer.

## Why

The wave two review found the notice misleads users about what the model can do.

## Done when

A component case shows the prior-reply media notice with its own words, and the plain image notice is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
