---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
plan: model-facts
---

# Agent-sdk connections accept an Anthropic API key

## What

Owner, this session: "we should wire up our agent sdk to also accept an api key from anthropic so we can properly test the agent sdk without our sub". Add a `claude-api` agent-sdk provider row with `auth: apiKey` beside the subscription row; the child process receives exactly its connection's credential through a discriminated credential, never one from the host environment.

## Why

The agent-sdk wire can only be tested live on the subscription token, so its behaviour is unproven without spending the subscription.

## Done when

A subscription connection's child env carries no API key even when the host sets one; an API-key connection's carries exactly its key and no token; no secret reaches a log line, capture or error; one live turn runs through the real agent-sdk wire on the operator key; the provider label and sign-in verdict are right per auth mode; `docs/law/Tier-3b-Providers.md` §10.1 and §11.5 are amended with a new ADR; each case is red on revert.

## Evidence

Filled at landing: what ran and where its output is.
