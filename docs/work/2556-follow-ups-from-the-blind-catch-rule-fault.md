---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 3,2,1,1,2
area: tests
plan: typed-enforcers
---

# Follow-ups from the blind-catch rule: fault tests the harness cannot script, and literals in its tests

## What

The blind-catch rule landed with its sites narrowed, and its two code reviews left work outside its done line. Fault tests are owed for the rerank pick and for the distill and score sweeps, where a fault now fails the run: the composed root has no way to make one statement of a read fail or to hold a summarize responder open. No test times an abort against the agent SDK probes, because the scripted SDK child answers at once. The follow-up fault log names the targeted message because no turn id reaches the follow-up. A host that does not resolve is now logged as a security refusal line beside real policy refusals. Tests spell a decrypt error name and HTTP status codes as literals because importing them needs a door the dependency rules refuse, and several server files each keep a private constant for the same status. Source: the gate lane report for the blind-catch rule under reports/lanes and its two reviews under reports/code-reviewer.

## Why

Each is a behaviour the rule's fixes changed with no test holding it, or a copy that the test rules exist to stop.

## Done when

The composed root gains a scripted read fault and a held responder by a design the testkit owner approves, and the three fault tests use them through production entries. An abort during each SDK probe has a test. The follow-up log line carries the turn id. A host that does not resolve logs apart from a policy refusal. The status codes and the error name have one production home the tests import through an existing door.

## Evidence

Filled at landing: what ran and where its output is.
