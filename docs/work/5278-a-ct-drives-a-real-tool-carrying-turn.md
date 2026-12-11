---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,2,0,1,1
area: chat
plan: model-facts
---

# A CT drives a real tool-carrying turn into the room for the tools-on notices

## What

The tools-on prefill notices (`tail_prefill_suppressed_by_tools` on a plain send, the Continue notice on Continue) are proven per code in CT with a scripted warning frame, and only server suites prove which code each turn raises. Drive a plain send and a Continue with tools on through the composed root into the room in a CT, or report the testkit gap if no path runs a tool-carrying turn in CT.

## Why

A scripted frame cannot catch the server raising the wrong code for the turn the user took, which is the 5267 defect. From the lt5 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

One CT shows the plain-send turn's real notice with no Continue wording and the Continue turn's notice, both from real turns, or the missing testkit path is filed with evidence.

## Evidence

Filled at landing: what ran and where its output is.
