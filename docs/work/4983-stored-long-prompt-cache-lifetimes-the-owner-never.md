---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,1,1
area: server
plan: model-facts
---

# Stored long prompt-cache lifetimes the owner never picked reset to the shortest

## What

Owner ruling (deja:61275a0a-0c69-4e70-a7df-96caa953232b): an unset prompt-cache lifetime now defaults to the shortest per route, but autosave may have stored the long lifetime on connections where the owner never picked it. Reset every stored long lifetime to unset, through a numbered migration or the settings repair path, so each connection follows the shortest default; the owner re-picks long where wanted.

## Why

The owner asked for shortest by default, and stored values written before that ruling keep paying for the long cache.

## Done when

After the change no stored connection holds the long lifetime, a connection re-picked to long after it keeps it, and the migration or repair has a red-first case.

## Evidence

Filled at landing: what ran and where its output is.
