---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: automation
lane: wt/agent-a91583c908be328c9
plan: authorization-and-visibility
---

# A transform_draft rule stops rewriting drafts once its author no longer hosts the room

## What

buildRuleTransform.apply (packages/server/src/domain/automation/engine/prompt-transforms.ts:96-99) checks only that the turn's chat matches, never host authority, and the registered transform set is rebuilt only on rule edits, so a transform_draft rule keeps rewriting member drafts (user_input) or the prompt the new host pays for (assembled_dynamic) after its author hands the room over, is kicked or is disabled. Its template reads the author's own globals live on every turn (authorGlobals in prompt-transforms.ts:46), so a former host keeps steering the room by setting a global on their own account.

## Why

A former host keeps editing what current members send, which crosses the room's authority boundary.

## Done when

apply returns the draft unchanged when holdsChatHostAuthority(spec.chatId, rule.ownerId) is false, with AuthorityDeps wired into PromptTransformIndexDeps at compose; two-user int tests show the transform stops after a host handoff, after a kick and for a disabled author, each red first, and that a global set by the former host no longer reaches the room.

## Evidence

Filled at landing: what ran and where its output is.
