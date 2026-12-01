---
kind: work
status: doing
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,1
area: docs
lane: den-stopped
plan: buddy
---

# The release notes name the pinned-window refusal the buddy role now makes

## What

`aafe742617` (4433) makes the buddy role REFUSE a connection whose generation window is estimated rather than stated: an unpinned local row (an Ollama row on its default floor, an LM Studio list without `max_context_length`) is still offered by `hatchModels` but cannot be bound until a Context window is set under Advanced. That is the item's intent and it is a real behaviour change for a person upgrading with such a row: the sentence at the door names the guessed size (8192) and the way out, but the release notes and the changelog say nothing, so the first report of it will read as a regression.

## Why

A refusal that arrives with no release note is a support ticket written in advance; the people who hatch on a local engine are exactly the ones this release targets.

## Done when

The 0.7.x release notes and the changelog carry one line: a familiar will not hatch on a connection whose window is guessed, and Advanced -> Context window states it; the line links the item.

## Evidence

Filled at landing: what ran and where its output is.
