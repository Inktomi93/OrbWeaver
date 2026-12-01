---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: S
scores: 3,2,3,2,3
area: tests
lane: buddy-journey
plan: buddy
---

# The Den reads as a conversation on desktop and phone, driven by a real e2e

## What

The buddy e2e suite asserts host facts (a notice row, a build status, a stored transcript) and reads the console as a log; no case proves what a person reads when they open the Den, type what they want and wait, and no buddy case runs on a phone. Build the journey the product promises: ask for a plugin in the prompt box, then assert the person's own message renders as a message, the familiar's reply renders as a reply, and between them one activity row whose counts grow while the build runs and whose expansion shows each tool's exact command and its output; then review, install, and find the plugin under Plugin pages. Run it under the dev front door (`E2E_DEV_CLIENT=1`) so `__orb` proves no console error was raised and the rows it asserts are the rows that rendered, and run the same journey in a Pixel 7 cell so the phone fold does not swallow the conversation. The @live suite keeps the real-model facts; this one is the reading experience.

## Why

Using the familiar feels crunchy because nothing tests the reading experience: the suite proves the machine worked, not that the person could follow it, and the phone is never driven.

## Done when

One journey, desktop and phone, against the taped build (4444): the user's message, the familiar's reply and the activity row between them are all asserted with their production names; the activity row's counts grow while the step is held; expanding it shows a command and its full output; the review names where the plugin appears and installing it lands it under Plugin pages; `__orb` reports no console error during the run; the same spec passes in both projects.

## Evidence

Filled at landing: what ran and where its output is.
