---
kind: law
status: active
updated: 2026-12-05
---

# OpenAI API surface — vendor facts for the direct Chat Completions route

The measured vendor surface of the direct OpenAI API (`https://api.openai.com/v1`). This doc is the citation home for a probe against OpenAI proper. Per-model capability rulings live in `packages/inference/src/capability/sources/curated/openai.ts`, and the SDK surface is in `docs/law/ai-sdk-surface.md`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://developers.openai.com/api/docs> | What the vendor promises |
| Probe | A live call with the operator probe key, read through `tooling/src/floor/process/operator-keys.ts` | What the vendor does |

Probe outranks Docs.

## Top-level `verbosity` on Chat Completions

The compatible route sends the SDK option `textVerbosity` as the top-level body field `verbosity` (`@ai-sdk/openai-compatible@3.0.75`). OpenAI reads the field on `/v1/chat/completions`:

- An unknown value answers 400 `Invalid value: 'bogus'. Supported values are: 'low', 'medium', and 'high'.`, so the server parses the field.
- On one prompt, `low` and `high` move the reply length in opposite directions from the request with no field.

A plain OpenAI-compatible server can take the same field and drop it in silence. `docs/law/deepseek-api-surface.md` records DeepSeek doing so.

The probe sends the prompt `Explain why the sky is blue.` to `gpt-5-nano` with `reasoning_effort: minimal`, once with no field and once per value. The capture holds each request body without its message, the status, the `x-request-id` header, the error, the usage and the reply length in characters.

```jsonl
{"dated":"2026-12-05","prompt":"Explain why the sky is blue."}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600},"status":200,"requestId":"req_16253342dc1d418dabe2dc7495d83597","error":null,"usage":{"prompt_tokens":13,"completion_tokens":182,"total_tokens":195,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":879}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"low"},"status":200,"requestId":"req_77edd283c47c4531a3480225f76203d3","error":null,"usage":{"prompt_tokens":13,"completion_tokens":143,"total_tokens":156,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":671}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"high"},"status":200,"requestId":"req_db1d61f7457b4cf99055430a92617397","error":null,"usage":{"prompt_tokens":13,"completion_tokens":270,"total_tokens":283,"prompt_tokens_details":{"cached_tokens":0,"audio_tokens":0},"completion_tokens_details":{"reasoning_tokens":0,"audio_tokens":0,"accepted_prediction_tokens":0,"rejected_prediction_tokens":0}},"replyChars":1342}
{"request":{"model":"gpt-5-nano","reasoning_effort":"minimal","max_completion_tokens":600,"verbosity":"bogus"},"status":400,"requestId":"req_6b407de41dc842e7a72eeb74f138b014","error":"Invalid value: 'bogus'. Supported values are: 'low', 'medium', and 'high'.","usage":null,"replyChars":null}
```
