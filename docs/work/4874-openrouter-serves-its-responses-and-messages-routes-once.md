---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,2,2,1
area: inference
plan: model-facts
---

# OpenRouter serves its responses and messages routes once those backends carry routing and cost

## What

From the OpenRouter docs diff and the keys lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): every OpenRouter text model lists chat, responses and messages, but D288 keeps OpenRouter Claude on chat completions because the non-chat backends drop the provider routing block and the models extras, read no OpenRouter billed cost, and dispatch diagnostics on the wire. The route-path machinery (messages on the `/api` base) is built; the rows wait on the backends.

## Why

Under auto a second route carries exactly the turns chat refuses, so adding the routes before the backends carry routing and cost would lose the user's provider pin and bill nothing.

## Done when

The responses and messages backends send the provider routing body and models extras and read OpenRouter's billed cost, with cases; diagnostics key on the server, not the wire; then the OpenRouter responses and messages route rows land with D288 amended in the same commit.

## Evidence

Filled at landing: what ran and where its output is.
