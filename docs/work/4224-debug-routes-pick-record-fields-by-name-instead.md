---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: server
lane: wt/agent-a63175dc57820d914
plan: unwired-code
---

# Debug routes pick record fields by name instead of dumping whole

## What

RequestRecord (foundation/observability contract/logging.ts) rides whole dumps at debug/routes.ts and bug-report.ts; wireCaptureSchema and WireCaptureSink ride c.json({ captures }); GlobalSettingView rides rows: await appSettingRows().

## Why

D360 credits a read by name, never a whole dump; unread members hide inside dumps.

## Done when

Each route projects the fields a person reads by name and unread members are deleted.

## Evidence

Filled at landing: what ran and where its output is.
