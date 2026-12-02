---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
lane: den-polish
plan: buddy
---

# The familiar has three token numbers, and only one of them is the window

## What

Three settings bound three different things and all read as "the token limit": the session's context size, which starts at the model's window (`buddy-copy.ts:389-392`); the reply's output cap, 32,768 by default and a preset knob (`packages/server/src/domain/buddy/contract/loop.ts:141-149`); and the Workshop's Token limit, which is spend and can be "No limit" (`buddy-copy.ts:296-299`).

A reader who meets the output cap first reasonably asks why the familiar's window is capped at it — the owner did, in this round — which means the three surfaces do not say which one bounds what.

## Why

Two of the three are safe to raise or clear and one is the only bound on history; a person who clears the wrong one either loses their spend cap or keeps a small context thinking they removed a limit. The wording is the whole fix, and it is cheap where the mechanism is already right.

## Done when

Each of the three surfaces says what it bounds in its own line — what the session keeps in view, what one reply may emit, what a build may spend — and the familiar's settings say which of them is the one that trims history. A test asserts the three names are distinct strings so a later copy pass cannot collapse them again.

## Evidence

Filled at landing: what ran and where its output is.
