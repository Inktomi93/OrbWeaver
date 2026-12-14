---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The unwired scans name libraries and repo places by code facts, not text

## What

Rows in the unwired scans match a library, framework, type or repo path by text: codes `REASON_CARRIER` and exact literal vocabularies, `D117_DOOR`, port-targets `CONCEPTS`, boundaries `NESTED_READS`, procedures `HONO_VERBS` with `app.route` and `basePath` unmodelled, open-sends pino and ai-sdk tables, params `PARAMS_HOMES`, list-methods by name, port-census `Pick` by text, field-sort regex over git log, sites `RUNTIME_PROTOCOL_NAMES` and the tv prefilter and the window regex, union-slots `sameValueReads` and `returnedType` and `propertyName` by text, optional-pairs `getText` and its tag regex, coverage `BARE_RUNNER_TEST`, `PACKAGE_EFFECT_CLASS` by name, `MEMBER_KINDS` holding two meanings, fields `as SendDestination`, trial-ledger checking only a `verdict` key, `NO_SITES` bucketing in scan.ts, and `editorLineOf` falling back to line one.

## Why

A text match breaks silently when a user file spells the same name or a path moves, so a scan row appears or vanishes for a reason no code fact supports.

## Done when

Each listed site matches by symbol or declaring module with a case that fails on the text form, or carries an ADR line saying why text is the contract.

## Evidence

Filled at landing: what ran and where its output is.
