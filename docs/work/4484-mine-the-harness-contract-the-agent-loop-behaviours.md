---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,3,1,2,2
area: buddy
lane: harness-parity
plan: buddy
---

# Mine the harness contract: the agent-loop behaviours OpenCode and Claude Code have that we do not

## What

Three behaviours were already found by reading upstream rather than guessing, and each changed a decision: the `question` tool AWAITS the answer inside the turn (4463 was written the wrong way until we read it), instructions render into ONE system array with a single history mapper and tool results as `ToolResultPart` with ids (4481), and generation knobs live on a preset rather than a per-send intent (4483, which is also this repo's own 3804). Finish the comparison deliberately: read OpenCode's session/runner and Claude Code's documented loop behaviour, and for each named behaviour below say where our home is (`path:line`) and whether we match, differ on purpose, or lack it. Do NOT read for a rewrite and do NOT copy code — behaviour only, described in our vocabulary. Behaviours: (1) compaction: when it fires, what the summary must contain, what is kept verbatim, and how a resumed build reads it; (2) abort: what a cancelled turn does with an in-flight tool call and what the model is told; (3) retry: what a failed stream retries from, and which local calls are re-run; (4) loop detection and step budget: how a repeated failing call is stopped; (5) permission/question gating: what the model sees when a call is refused or a question dismissed; (6) instruction precedence: cwd/AGENTS-style discovery order and what wins; (7) skills and tool guidance: how they reach the system block and when they are loaded; (8) background/subagent work: what is a separate turn versus part of the parent's. For each, the smallest honest adopt/decline, and board an item only where adopting changes behaviour.

## Why

Every hunch this week cost a live run; the two that were settled by reading upstream were settled in minutes and one of them corrected a ruling we had already written down. The remaining unknowns in the buddy loop are the same class of question.

## Done when

A report names each of the eight behaviours, its upstream source, our home or its absence, and a verdict (matches / differs by ruling / lacks it), with a one-line adopt-or-decline for each; every adopt is a boarded item with a path:line and a testable Done-when, and every decline names the ruling or the reason. No file in our tree changed as part of the comparison itself.

## Evidence

Filled at landing: what ran and where its output is.
