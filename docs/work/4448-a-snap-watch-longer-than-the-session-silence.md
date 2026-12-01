---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,2,2,1
area: tooling
plan: buddy
---

# A snap watch longer than the session silence budget kills the session

## What

A `--watch 210000 --every 30000` call attached to a named session died with `SESSION DEAD … daemon pid gone; the session daemon sent nothing for 120000ms — treating its socket as wedged`, exit 2, and every capture after it reported `enabled arm emitted no typed fact` for map, eval, shot and app-snapshot. The watch is the documented way to follow a long build, and anything past two minutes of it kills the session it is watching, so a drive that needs to follow more than ~2 minutes has to guess a shorter window or lose the patient. Run slot `reports/runs/snap/main-2130303-2026-12-01T19-57-24-668Z`.

## Why

Following a familiar's build is the reason to use snap at all, and the build is minutes long; the silence budget silently caps the watch below the task.

## Done when

Either the watch keeps the session socket alive for its whole window (a tick counts as traffic), or snap refuses a watch longer than its silence budget at parse with the limit and the way to chain shorter windows; a test drives a watch past 120s and the session survives to print the final RESULT; the help states the cap.

## Evidence

Filled at landing: what ran and where its output is.
