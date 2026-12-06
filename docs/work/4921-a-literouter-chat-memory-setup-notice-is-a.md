---
kind: bug
status: doing
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,2,1,0
area: inference
lane: wt/agent-ac008ee5712f764d7
plan: model-facts
---

# A LiteRouter chat-memory setup notice is a refusal, not a reply

## What

At the default dashboard sliders a plain id and a `:metered` id answer 200 with `finish_reason: "stop"`, zero usage and an assistant message that is LiteRouter's setup notice. Refuse that answer on the LiteRouter row as a refusal that shows LiteRouter's own words and the `:full-context` hint. Detect it from the structured signature (a 200 with a non-empty reply and zero usage), not from the reply text, and report back to the orchestrator if that signature proves too loose on other rows.

## Why

The app stores the notice as the character's message, so the user reads LiteRouter text inside the story. The notice fires before any plan check, and the dashboard budget cannot be read by the API (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/chat-optimization>).

## Done when

A wire case replays the recorded body, and the turn ends as a refusal naming the setting. Nothing is stored as the character's reply, and a normal reply with usage is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
