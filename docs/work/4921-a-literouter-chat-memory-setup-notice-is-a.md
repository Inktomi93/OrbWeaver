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

LiteRouter answers plain and `:metered` ids, at the dashboard's default memory sliders, with its own fixed notice ("Chat memory setup required for this model…") as a 200 reply, and the app stored it as the character's message. Live probes found no structured field, header, status or usage difference on a stream (`docs/law/literouter-api-surface.md`, Probe rows). Owner ruling (deja:61275a0a-0c69-4e70-a7df-96caa953232b, "Match the vendor notice"): treat LiteRouter's fixed notice text as a vendor error signature on LiteRouter routes only, matched as an exact prefix with its fixed second line, and refuse the turn with LiteRouter's own words. This is not parsing model prose.

## Why

The app stores the notice as the character's message, so the user reads LiteRouter text inside the story. The notice fires before any plan check, and the dashboard budget cannot be read by the API (`docs/law/literouter-api-surface.md`, <https://docs.literouter.com/chat-optimization>).

## Done when

A wire case replays the recorded body, and the turn ends as a refusal naming the setting. Nothing is stored as the character's reply, and a normal reply with usage is unchanged.

## Evidence

Filled at landing: what ran and where its output is.
