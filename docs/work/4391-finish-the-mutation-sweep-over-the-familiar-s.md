---
kind: tooling
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 2,2,0,3,2
area: tests
lane: mutation-followup-2
plan: buddy
---

# Finish the mutation sweep over the familiar's build loop and the workbench

## What

Groups 7 (build loop and remaining verbs) and 8 (workbench commands) of the buddy mutation sweep were not run, and groups 3 to 5 need a rerun on the merged code; the detection module keeps 17 survivors. The cb-mut report lists the tool follow-ups.

## Why

The sweep stopped while the code was still moving; its scores cover only part of the familiar.

## Done when

Each remaining group has a recorded score after its survivors get cases or a stated equivalence, and the tool follow-ups in the cb-mut report are filed or done.

## Evidence

Filled at landing: what ran and where its output is.
