---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-aa749038c9b598503
plan: unwired-code
---

# UX fix train residue: copy asserts, env copies, a scroll key and two copy calls

## What

From the UX fix train review: tests/kit/cel/parse-reason.test.ts:19-32 and tests/kit/macro/card-field-diagnostics.test.ts:28-30 assert copy strings; preset-readout-macro-diagnostics.ct.tsx:2's header claims chip severity no case asserts; the comment in the rule template chat variables int test (line 88) misstates the leak output; the test-rule dry run reads the tester's globals (test-rule.ts:28) while the live run reads the owner's; prompt-transforms.ts:42-49 builds its own env beside buildCelEnv; the plugin args error list (use-plugin-command-args-commit.tsx:129) is keyed by text so a repeat failure does not scroll; the Preview names a line only past line 1 while the field names lines on any newline; a connection minted on an own-server admin row stores 'added by an admin' in its name.

## Why

Each is a small drift between a test and its claim, two homes for one env, or copy a user reads.

## Done when

The copy asserts import their copy, the comments match, the dry run reads the rule owner's globals, prompt transforms use buildCelEnv, a repeat failure scrolls again, line naming agrees, and a minted connection name drops the marker, each with its test where behavior changes.

## Evidence

Filled at landing: what ran and where its output is.
