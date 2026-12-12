---
kind: bug
status: doing
updated: 2026-12-12
priority: P1
challenge: S
scores: 3,2,2,2,3
area: inference
lane: wt/agent-a5f86daa01a184405
plan: inference-flow
---

# Pre-turn route questions answer for the route the turn is sent on

## What

The chat pipeline asks whether tools ride (`carriesOfferedTools`, `packages/server/src/domain/chat/engine/pipeline.ts` `attachTools`) and whether a prefill survives tools (`prefillVerdictOf`) from the connection's first offered route, while the route selector then sends the turn on another route (D288, D68). On OpenAI with `auto` and the GPT-6.x family, Chat Completions strikes tool calls and Responses carries them, so every chat turn with tools withholds them and raises `tools_unsupported` while the turn goes out on Responses; on OpenRouter Claude a Continue with tools is stood down though the Messages route keeps the prefill. The same first-route read sits in `domain/chat/verbs/read.ts`, RPG (`readonly-axis.ts`, `delivery.ts`, `flush.ts`) and buddy (`connection.ts`). Answer every pre-turn route question for the route the selector will send on, through one inference door, and refuse the first-route reader. Source: `reports/code-reviewer/2026-12-11-inference-read-12-chat-seam.md` F1, F2, L1.

## Why

Tools silently vanish on a current flagship family and Continue is wrongly refused, both with notices that blame the route the user is not on.

## Done when

On a multi-route connection whose routes disagree, the tool and prefill verdicts match the route the turn is sent on, proven by composed-root tests for the GPT-6.x and OpenRouter Claude cases red first; no domain reads the first offered route for a per-turn verdict, held by a rule or a door type.

## Evidence

Filled at landing: what ran and where its output is.
