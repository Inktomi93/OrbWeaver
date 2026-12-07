---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-ab2ee561d8b75b516
plan: custom-endpoints
---

# Inspect on a Custom connection whose leading protocol is Messages finds the route that inspects

## What

A Custom connection whose leading own route is Anthropic Messages is refused on Inspect with `the "anthropic-messages" backend does not implement "inspect"`. Own routes take their diagnostics from the leading protocol, so the connection gets Anthropic diagnostics while the editor offers Inspect for every connection with a base URL.

Ruling: each task takes its diagnostics from the route that serves it. Inspect runs on the first of the connection's routes whose wire implements inspect, read from a total table over wires. Listing keeps the leading protocol's reader. The editor offers Inspect only when some route implements it.

## Why

A user with a server that answers both protocols, and who ticks Messages first, gets an error from a button the editor shows. Found in the wave three review round of 5068.

## Done when

Inspect succeeds on a Messages-first Custom connection that also ticks chat completions. A Messages-only connection shows no Inspect control. Both are proved red first, through the connection verb and a component case.

## Evidence

Filled at landing: what ran and where its output is.
