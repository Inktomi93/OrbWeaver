---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: B
scores: 1,1,2,1,1
area: inference
lane: wt/agent-a8da8fd3013a6c920
plan: custom-endpoints
---

# Connection writes bound their text, say every refusal and check param reads

## What

These P3 findings come from the 5086 security lane (report `reports/lanes/2026-12-07-cb-w3q-5086-5088.md`):

- Bound the length of declared text-param values and sent-as strings.
- When an extras or transport key is dropped as forbidden, carry a warning. Today it is dropped silently.
- The sent-as editors check forbidden keys inline before Save.
- Resolve reads declared params only for the connection's owner. Confirm the auth path, or add the check.
- A toast-class update says its name, URL and model refusals in words, never silently.

## Why

Each is a small gap in a user-input boundary that the 5086 audit found. None reaches a header, URL or log line today.

## Done when

Each bullet has a case proved red first, and the audit report's five drafts are closed or explained.

## Evidence

Filled at landing: what ran and where its output is.
