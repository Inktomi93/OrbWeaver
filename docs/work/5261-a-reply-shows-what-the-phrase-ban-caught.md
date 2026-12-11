---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: chat
lane: wt/agent-a6db13da80b1d43fc
plan: model-facts
---

# A reply shows what the phrase ban caught

## What

Owner: "do we have any type of small indicator that it actually worked or did anything?" (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Record on each generated variant how many phrases the native ban cut and which list entries, and show it quietly on the message: a count in the message's info or wire trace for every member, and the caught phrases for the host only.

## Why

Today only failures surface (a phrase kept after retries, or one the connection cannot ban); a successful catch leaves no trace, so the user cannot tell the ban does anything.

## Done when

- [ ] A reply where the ban cut phrases shows the count, and the host sees the phrases, proven by a composed-root test and a CT.
- [ ] The chat bus carries the count only, never phrase text, and a reply with no cuts shows nothing.

## Evidence

Filled at landing: what ran and where its output is.
