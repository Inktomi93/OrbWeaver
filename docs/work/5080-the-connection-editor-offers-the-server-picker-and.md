---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-a7bf8fe0994a18b3c
plan: custom-endpoints
---

# The connection editor offers the server picker, and detection pre-selects it

## What

The add dialog has the "What is it?" picker from 5068, but the connection editor does not. Add it to the editor. Pre-select the picker from the server detection answer where one exists, and let the user's choice win.

## Why

A user who wants to change what their Custom server is, after adding it, has no control. Detection was meant to pre-fill the choice, per the custom-endpoints plan.

## Done when

The editor shows the picker. A detected server pre-selects it, and a user pick overrides the detection, proved by a component case that fails first.

## Evidence

Filled at landing: what ran and where its output is.
