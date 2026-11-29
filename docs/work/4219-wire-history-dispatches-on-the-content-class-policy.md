---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: chat
lane: wt/agent-a63175dc57820d914
plan: unwired-code
---

# Wire history dispatches on the content-class policy table

## What

ContentClassPolicy.wire (packages/contracts/src/chat/content-classes.ts) restates WIRE_PART_HANDLERS in packages/server/src/domain/chat/substrate/wire-history.ts and only content-policy.suite binds the two.

## Why

Two homes for one policy drift; .claude/rules/chat.md names the table as the policy home.

## Done when

wire-history dispatches on CONTENT_CLASS_POLICY\[kind].wire, the restated handler map is gone, and content-policy.suite asserts behavior through the dispatch.

## Evidence

Filled at landing: what ran and where its output is.
