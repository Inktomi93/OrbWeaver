---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A pinned route that sends with a fallback never says Auto would carry the whole turn

## What

A pinned connection whose route composes only with a fallback still sends, which is right, but when an unpinned route would compose the turn with only demanded candidates the user is never told; the `routeOffer` exists only on a pinned refusal. Carry the offer on the sent turn as a warning with a payload naming the route Auto would use, through the warning vocabulary, and show it where the turn's warnings show. Source: the residual lane's report on 4769.

## Why

A user pinned to a route that silently degrades a turn has no way to learn a better route exists.

## Done when

A pinned turn that sent with a fallback while another route would compose cleanly raises one warning naming that route, with a case and a CT; a pin with no better route raises none.

## Evidence

Filled at landing: what ran and where its output is.
