---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: client
plan: model-facts
---

# The client never shows which mechanism counted a history fit or an explanation

## What

The token-count planner labels every count with its mechanism (`endpoint` or `quad-chars`) and the server fit reads it, but neither the chat's context readout nor the connection explain view shows it, so a user cannot tell a measured count from an estimate. Show the mechanism where a count is shown. Source: the 4738 lane report on the token-count and media planners.

## Why

A labelled count that no surface shows is a reported thing with no reader.

## Done when

The context readout and the explain view name the count's mechanism, with CTs.

## Evidence

Filled at landing: what ran and where its output is.
