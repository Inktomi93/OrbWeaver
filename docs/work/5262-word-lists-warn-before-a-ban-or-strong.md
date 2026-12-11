---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: client
lane: wt/agent-a6db13da80b1d43fc
plan: model-facts
---

# Word lists warn before a ban or strong push-down can wreck replies

## What

Owner asked what guards exist against catastrophic slop-list entries (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Warn, without blocking, in the Word lists editor and the Words status pane when a ban or strong push-down entry is a very common word, very short, or punctuation only, naming why it is risky. A preset knows no room, so a name collision is judged at turn time: when a ban entry matches the name of a character or user in that room, the turn raises a named warning through the turn's warning path, beside the slop list's existing name exclusion.

## Why

Whole-word matching and retry caps stop substring disasters, but nothing warns that banning a word like `the` or `I`, or a character's own name, will break most replies.

## Done when

- [ ] Each room-free risky entry kind shows its warning in the editor and the status pane, proven by CTs, and a normal entry shows none.
- [ ] A ban entry matching a name in the room raises the named turn warning, proven through the composed root.
- [ ] The common-word set has one home with its source named.

## Evidence

Filled at landing: what ran and where its output is.
