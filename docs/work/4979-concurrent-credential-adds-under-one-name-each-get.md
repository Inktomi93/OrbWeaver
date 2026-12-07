---
kind: bug
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,0,1,1,0
area: server
plan: model-facts
---

# Concurrent credential adds under one name each get a distinct label

## What

From the forwarding lane: credentials `add` retries once on a label collision, so three or more concurrent adds under one name end in a typed conflict. Move it to the re-read-and-mint loop the connection create and relabel verbs now use.

## Why

A burst of key adds fails where connection creates succeed, for the same race.

## Done when

A concurrent case with several adds under one name gives each a distinct label, red on the old verb.

## Evidence

Filled at landing: what ran and where its output is.
