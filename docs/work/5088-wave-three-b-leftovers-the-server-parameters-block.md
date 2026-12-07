---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-afadae1b303843d04
plan: custom-endpoints
---

# Wave three b leftovers: the server parameters block on hosted rows and test literals

## What

- The connection editor shows the "Server parameters" block on hosted connections, and the server accepts declared params there. Show and accept it only on own-server (`auth: endpoint`) rows, and refuse it elsewhere, proved red first.
- Test literals in the 5069, 5070 and 5071 suites copy production values. Import them instead.
- Two refusal cases assert only the error code. Make them assert the reason too.

## Why

These are the wave three b review P3s that no lane fix leg took up.

## Done when

- A hosted connection shows no Server parameters block, and a write that declares params is refused.
- The listed tests import production values and assert the refusal reasons.

## Evidence

Filled at landing: what ran and where its output is.
