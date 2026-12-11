---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: client
plan: model-facts
---

# Word lists warn before a ban or strong push-down can wreck replies

## What

Owner asked what guards exist against catastrophic slop-list entries (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Warn, without blocking, in the Word lists editor and the Words status pane when a ban or strong push-down entry is a very common word, very short, punctuation only, or the name of a character or user in a room the preset serves, naming why it is risky.

## Why

Whole-word matching and retry caps stop substring disasters, but nothing warns that banning a word like `the` or `I`, or a character's own name, will break most replies.

## Done when

- [ ] Each risky entry kind shows its warning in the editor and the status pane, proven by CTs, and a normal entry shows none.
- [ ] The common-word set has one home with its source named.

## Evidence

Filled at landing: what ran and where its output is.
