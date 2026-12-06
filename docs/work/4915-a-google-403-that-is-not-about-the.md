---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,2,1,0
area: inference
plan: model-facts
---

# A Google 403 that is not about the key never strikes the key

## What

Set `forbiddenIsNotCredentialVerdict: true` on the `google` row (`packages/contracts/src/inference/builtin-providers.ts:14-25`) and keep `API_KEY_INVALID` as the key verdict (`packages/inference/src/backends/http/error-classify.ts:213-262`).

## Why

Live, a missing `cachedContents/{id}` answers `403 PERMISSION_DENIED` `CachedContent not found (or permission denied)` with no `ErrorInfo` reason, and a missing file answers the same shape. Today `judgesTheKey` reads that 403 as the key's verdict, so a user whose `cachedContent` extra names an expired cache gets a healthy key judged bad (`docs/law/google-gemini-api-surface.md`).

## Done when

The recorded body `{"error":{"code":403,"message":"CachedContent not found (or permission denied)","status":"PERMISSION_DENIED"}}` classifies as a refusal and not `auth_failed` in `tests/inference/backends/google/key-refusal.int.test.ts`, and a bad key still reads as `auth_failed`.

## Evidence

Filled at landing: what ran and where its output is.
