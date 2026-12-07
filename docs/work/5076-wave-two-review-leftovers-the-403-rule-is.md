---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
lane: wt/agent-a254ac99b205009ef
plan: model-facts
---

# Wave two review leftovers: the 403 rule is pinned and DeepSeek ids stay inside their path

## What

Fix the findings in `reports/code-reviewer/2026-12-07-wave2.md`:

- Add a red-first case that pins the 403 security rule on the stream-error path of `turnFailureClassifier` (`backends/openai-compat/server-refusals.ts`). Removing the rule currently leaves every suite green.
- Refuse a stored DeepSeek file id that is a dot segment (`.` or `..`) in `roles/document-upload.ts`. Make the odd-id test fail when the encoding is removed.
- An upload join must not cross a key replace. A turn on a new key must not join the old key's upload still in flight.
- Test hygiene:
  - import `UPLOAD_PATH`, `PARSE_USD` and the LiteRouter provider id from production;
  - add a case showing that another LiteRouter 502 is still retried.

## Why

The 403 rule is a security boundary that no test holds. A dot-segment id would ask the wrong DeepSeek path. A turn started during a key replace sends the old account's file id and fails.

## Done when

- Deleting the 403 rule turns the new case red.
- A `..` id is refused before any request.
- A turn on a replaced key starts its own upload, proved red first.
- The LiteRouter suite shows another 502 retried.

## Evidence

Filled at landing: what ran and where its output is.
