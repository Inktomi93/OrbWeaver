---
kind: law
status: active
updated: 2026-12-05
---

# Anthropic API surface — vendor facts for the direct Messages wire

The measured vendor surface of the direct Anthropic Messages API (`https://api.anthropic.com/v1/messages`). This doc is the citation home for the measured rows in `packages/inference/src/capability/sources/measured/anthropic.ts`. Per-model capability rulings live in that file and in `packages/inference/src/capability/sources/curated/anthropic.ts`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Probe | A live call with the operator probe key, read through `tooling/src/floor/process/operator-keys.ts` | What the vendor does |
| Package | `@ai-sdk/anthropic` at the pin in `docs/law/ai-sdk-surface.md` | What the SDK strips before sending |

Probe outranks the package. The SDK strips the samplers of a model its `getModelCapabilities` table marks `rejectsSamplingParameters`, so only a raw request shows the API answer.

## Sampler fields per model

| Models | `temperature` | `top_p` | `top_k` | `stop_sequences` | Pair rule |
| - | - | - | - | - | - |
| `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-opus-4-5`, `claude-haiku-4-5` | 0 to 1; 1.5 answers 400 `temperature: range: 0..1` | 0 to 1; 1.5 answers 400 `top_p: range: 0..1` | 0, 40 and 100000 answer 200 | 200 | `temperature` with `top_p` answers 400 `cannot both be specified for this model` |
| `claude-opus-4-7`, `claude-opus-4-8`, `claude-opus-5`, `claude-opus-5-5`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-fable-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-haiku-5-5` | 400 `` `temperature` is deprecated for this model``; the default 1 answers 200 | 400 deprecated | 400 deprecated | 200 | none applies |

The probe sends one field per request on a `max_tokens: 4` request with the user text `Say hi.`. A 200 shows the API took the field. It does not show the field changed the reply.

## Sampler probe capture

The capture holds every request of the probe: the model, the sampler fields sent, the status, the `request-id` header, the error message and the token usage. The models are the key's own `GET /v1/models` list.

```jsonl
{"dated":"2026-12-05","endpoint":"https://api.anthropic.com/v1/messages","anthropicVersion":"2023-06-01","maxTokens":4}
{"model":"claude-fable-5-2","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iH5N55PMSPRnSAUpH","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iHsVNb4Dq15kYVqiA","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-2","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iLUkcUw6D3LMuzgBH","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5-2","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iLyGTueUq3v6C7u4o","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iMWGEXA6VxnvEGQ27","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-2","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iN31uSYM2ryuq2Agq","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-2","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2iQEioMqLiJy8CXAo8","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iQkEa47bMBDVxR5By","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iRFFQLwk1Kq3TrXAd","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-haiku-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iUPWYbuqu4NVKPdvi","error":"temperature: range: 0..1","usage":null}
{"model":"claude-haiku-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iUxVJHTJ94ZAgj8ra","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iVUVPpZz58ckQcLww","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-haiku-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iW2EPCKaJySDJhMDc","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-haiku-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2iYjhUR5Y2DfQXUAad","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2iZHwGy4d97CXqCASv","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iZqRkakzJwj6eV3DQ","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-sonnet-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2ieUEKJ9RhSngCXkPC","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2iezyx2aHVhduTzprw","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2ifXUwkouYZV7iusPZ","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2ig4UjPEcTp6N6KvYX","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-sonnet-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2imJFKwwaM9J1FgCxb","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2imnX9LZEvvqUEPgBo","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2inHXoBJjssCWxhbmm","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-opus-5-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2ipNnnY8Hz7Le4Eown","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-5-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2ipuJ2LmFfKitRc1oT","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2iqQJLhoyKcTEGUdaF","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-5-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iqvZ4p6sU61dRsM44","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-opus-5-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2it8m8JG3g2irq2Vfo","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2itkxsnNVEA3dWf4G9","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"temperature":1},"status":200,"requestId":"req_011Chj2iuJTddEcKMbo1eVrm","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-1","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2iwaso2Cit2YfgKoUd","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5-1","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2ix7NkSdC51tz59Dfp","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"top_k":40},"status":400,"requestId":"req_011Chj2ixf7gnkLBw4GW1n4h","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5-1","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2iyBNY2SWTNAydfDrS","error":null,"usage":{"input_tokens":13,"output_tokens":4}}
{"model":"claude-fable-5-1","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2j1ggj47LuHjNTmuCh","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2j2CwTKDr3bJiY2MMe","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2j2oexTcThzaiSL1UE","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2j86eUg8WVnMxQ5AVa","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2j8fdQqHDrKpnkJCUg","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2j9AtbVTioEtUJ4kJY","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2j9hPXM7QnV9CrmvWt","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jFEGZBjhHssRDwbim","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jFiXtpD6bawtboWfL","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jGEJAizZXcpM7QtPf","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-sonnet-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jLDQbL7T3r4Uidwop","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jLjQnp28Wqew31H8r","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jMERQUW7m65DgAYtv","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jMjSC3DrtW4kB5um9","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-sonnet-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jRVQQrV4BtcMvTHR2","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jS1umeXxFnSzn2kyi","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jSZQR7Sp6dwbCMsRT","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-fable-5","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jZBWvfW9L7wWLUVWu","error":"temperature: range: 0..1","usage":null}
{"model":"claude-fable-5","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jZfHfaWqwJ2NavAY5","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jaAYgLznG4RAh2f7o","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-fable-5","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jag4S36nku39tkGUK","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-fable-5","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jgYXN3dkzrCKM8AmG","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jh6mNHEh4VZpdXrDJ","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jhdWsHaPkPmKfYaki","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-4-8","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2jkQhFcBgBKYruHTHt","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-8","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jm2uDsbESmpKSGP4b","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jn69gkB3zdt4tLNsc","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-8","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2joF6ytnscG8YS26Xn","error":null,"usage":{"input_tokens":11,"output_tokens":4}}
{"model":"claude-opus-4-8","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2jrQMnYHXN9vrgWAU7","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"temperature":0.7},"status":400,"requestId":"req_011Chj2jrv7RWWh5a2FzL567","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"temperature":1},"status":200,"requestId":"req_011Chj2jsVb6MKg6xWDDvZ8d","error":null,"usage":{"input_tokens":16,"output_tokens":4}}
{"model":"claude-opus-4-7","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2juzAMRDjHkEeZQmMa","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-7","request":{"top_p":0.9},"status":400,"requestId":"req_011Chj2jvvxd5e1sHDjXXPQo","error":"`top_p` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"top_k":40},"status":400,"requestId":"req_011Chj2jxA8P385iQem9WBYm","error":"`top_k` is deprecated for this model.","usage":null}
{"model":"claude-opus-4-7","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2jxo5htiGDEtZLbVay","error":null,"usage":{"input_tokens":16,"output_tokens":4}}
{"model":"claude-opus-4-7","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2k11nGhMrUBpCufGZx","error":"`temperature` is deprecated for this model.","usage":null}
{"model":"claude-sonnet-4-6","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2k1VJeBpkFK46TYdvE","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":1},"status":200,"requestId":"req_011Chj2k3EEQ8TPJdWXhh6d9","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2k4UtBR64LeA8WBfGc","error":"temperature: range: 0..1","usage":null}
{"model":"claude-sonnet-4-6","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2k5191UwfYegRCTzq5","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":40},"status":200,"requestId":"req_011Chj2k6jpSfQDeMQdFBq43","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2k8XURC4Uwx9PFH4M2","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kA6UkA16QGAyLnZL6","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-opus-4-6","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kAa17JaNJjbAaMdCF","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":1},"status":200,"requestId":"req_011Chj2kH1xBC45edjH9aymG","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2kP6KRXrXVneQeYfiw","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-6","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2kPbLN8pFyHADqQfRT","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":40},"status":200,"requestId":"req_011Chj2kWEC7xw4at84pN58N","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2kc6fGHWvTvCVcKSDN","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kipiqdbKQHSjrKAeC","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kjLUiZiSkj5NvXYgC","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":1},"status":200,"requestId":"req_011Chj2knPHWCPRFbwu8CWpV","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2kq2HaGCZAiEcuSVF2","error":"temperature: range: 0..1","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2kqXoHrKwARdG2QA4c","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":40},"status":200,"requestId":"req_011Chj2ktPwmHGpzhXAuVLzY","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2kwKoNoS3ibH3TKi1x","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2kymQ45SB7dfQMu8cU","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0.7},"status":200,"requestId":"req_011Chj2kzLsr1KTrdDKeCXYY","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":1},"status":200,"requestId":"req_011Chj2m27Y7SFYhKPoECJ4G","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":1.5},"status":400,"requestId":"req_011Chj2m3xQmdShPYFPwrkkd","error":"temperature: range: 0..1","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":0.9},"status":200,"requestId":"req_011Chj2m4Tg9S7YoM2JvysXd","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":40},"status":200,"requestId":"req_011Chj2m6A83Zy5s82MwNC6n","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"stop_sequences":["ZZZ"]},"status":200,"requestId":"req_011Chj2m83E6jZNEwxgAP9he","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0.7,"top_p":0.9},"status":400,"requestId":"req_011Chj2m9yowN8Fice4KJGVk","error":"`temperature` and `top_p` cannot both be specified for this model. Please use only one.","usage":null}
{"model":"claude-sonnet-4-6","request":{"temperature":0},"status":200,"requestId":"req_011Chj2nJ9DwdQvxtkWm2cmn","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2nKz6r6w8YShC2fPfT","error":"top_p: range: 0..1","usage":null}
{"model":"claude-sonnet-4-6","request":{"top_p":0},"status":200,"requestId":"req_011Chj2nLc4M8EH75YCaWZH8","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":0},"status":200,"requestId":"req_011Chj2nNWesCGSbQus6U4Vn","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2nPwE7B1mtGqnLiPbZ","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-sonnet-4-6","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2nRrKNGhzzHSt7jX6u","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"temperature":0},"status":200,"requestId":"req_011Chj2nTYXB6Kqu6MrnVTg7","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2na2Sk62mrdvrsjYPG","error":"top_p: range: 0..1","usage":null}
{"model":"claude-opus-4-6","request":{"top_p":0},"status":200,"requestId":"req_011Chj2nag98wvyafrGPeEJW","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":0},"status":200,"requestId":"req_011Chj2ngUtayMehYrD7v6aj","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2nnhwY5fheM9ehyErQ","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-6","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2ntq3Z1eaHWVweZ3oK","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"temperature":0},"status":200,"requestId":"req_011Chj2o1m1QiUpBasoS9LRC","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2o4tGxghyCRfterWLr","error":"top_p: range: 0..1","usage":null}
{"model":"claude-opus-4-5-20251101","request":{"top_p":0},"status":200,"requestId":"req_011Chj2o5Q2ys8XUbhr3959i","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":0},"status":200,"requestId":"req_011Chj2o851zmynTehodfK5V","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2oAhXVjKoTH74wDup6","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-opus-4-5-20251101","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2oD1Rqa28m2SWZcfmr","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"temperature":0},"status":200,"requestId":"req_011Chj2oGJNgsmd1P1QWnvuf","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":1.5},"status":400,"requestId":"req_011Chj2oJ9zkj4ing5G1f9jM","error":"top_p: range: 0..1","usage":null}
{"model":"claude-haiku-4-5-20251001","request":{"top_p":0},"status":200,"requestId":"req_011Chj2oJhyvet2ufkZPguw6","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":0},"status":200,"requestId":"req_011Chj2oLMTMMcbVLocc944E","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":100000},"status":200,"requestId":"req_011Chj2oN6P4JyPuxB8bGXZN","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
{"model":"claude-haiku-4-5-20251001","request":{"top_k":-1},"status":200,"requestId":"req_011Chj2oPmqBSBD3q4pF9mkt","error":null,"usage":{"input_tokens":10,"output_tokens":4}}
```
