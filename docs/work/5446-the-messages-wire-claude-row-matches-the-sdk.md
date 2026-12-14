---
kind: bug
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The Messages-wire Claude row matches the SDK's own id rule

## What

The Messages-wire row in `packages/inference/src/capability/sources/curated/anthropic.ts` matches `^(anthropic/)?claude[-/]`, while `@ai-sdk/anthropic` drops top_p beside temperature on any id containing `claude-`. A prefixed id on a user-configured Messages server, such as `us.anthropic.claude-sonnet-4-6`, loses top_p with no warning. Match the SDK's unanchored `claude-` rule.

## Why

The row exists to state the SDK's wire behaviour; a narrower spelling lets the SDK drop a knob the plan still counts as sent.

## Done when

A case for a prefixed Claude id on the Messages wire states the pair refusal and warns on the dropped knob, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
