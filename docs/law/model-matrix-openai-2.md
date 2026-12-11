---
kind: law
status: active
updated: 2026-12-06
---

# OpenAI model fact matrix — probe record

The PROBE cells of `docs/law/model-matrix-openai.md` rest on these requests. Each request used the operator probe key, read in process through `tooling/src/floor/process/operator-keys.ts`, a one-line prompt and an output cap of 64 or less. A Chat request is named `chat-*`, a Responses request `resp-*`.

## Effort sets each model names

A Chat request with `reasoning_effort: "bogus"` answers 400 `unsupported_value` and lists the values the model takes on Chat. A Responses request with an unsupported `reasoning.effort` lists the Responses set.

| Model | Chat set | Responses set |
| - | - | - |
| `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol`, `gpt-6-astra` | `low`, `medium`, `high`, `xhigh` | `gpt-6-astra`: `low`, `medium`, `high`, `xhigh`, `max` |
| `gpt-6-sol`, `gpt-6-luna`, `gpt-6.1-terra`, `gpt-5.6-luna` | `none`, `low`, `medium`, `high`, `xhigh` | `gpt-6-luna` takes `max` (200) |
| `gpt-5.5`, `gpt-5.2` | `none`, `low`, `medium`, `high`, `xhigh` | not probed |
| `gpt-5.4-nano` | `none`, `low`, `medium`, `high`, `xhigh` | the same; `max` answers 400 |
| `gpt-5.1` | `none`, `low`, `medium`, `high` | not probed |
| `gpt-5-nano` | `minimal`, `low`, `medium`, `high` | not probed |
| `chat-latest` | `medium` | not probed |
| `gpt-5.3-codex` | 404 `This model is not supported in the v1/chat/completions endpoint. Use the v1/responses endpoint instead.` | not probed |

## Requests

```jsonl
{"dated":"2026-12-06"}
{"probe":"chat-turns-mid-system-gpt-6.2-sol","status":200,"id":"req_d34c7f5927cc45cf86a476285f9e3b63","obeyed":true}
{"probe":"chat-turns-user-user-gpt-6.2-sol","status":200,"id":"req_eddd6b2c19db415cb8d4646a699fdaa3","obeyed":true}
{"probe":"chat-turns-assistant-assistant-gpt-6.2-sol","status":200,"id":"req_ef1c36a6537446d7b36c850d8b8fc2c5","obeyed":true}
{"probe":"chat-turns-opens-on-assistant-gpt-6.2-sol","status":200,"id":"req_c3897be6ac1d44d790736eedeaea54c2","obeyed":true}
{"probe":"chat-turns-mid-system-gpt-6.1-terra","status":200,"id":"req_db6707eb42394afbb05d9aa4269c0041","obeyed":true}
{"probe":"chat-turns-user-user-gpt-6.1-terra","status":200,"id":"req_49833cab46ab495ea487fb47093aa0fe","obeyed":true}
{"probe":"chat-turns-assistant-assistant-gpt-6.1-terra","status":200,"id":"req_da1529a4181b496c946a639ed523a698","obeyed":true}
{"probe":"chat-turns-opens-on-assistant-gpt-6.1-terra","status":200,"id":"req_ac23fa836b454eac90931a64f9bc6453","obeyed":true}
{"probe":"chat-turns-mid-system-gpt-6.2-astra","status":200,"id":"req_8a2da2e08c394474aa1fb7a89be7fd6a","obeyed":true}
{"probe":"chat-turns-user-user-gpt-6.2-astra","status":200,"id":"req_1a9da3c833fc425885d50479a7f595fc","obeyed":true}
{"probe":"chat-turns-assistant-assistant-gpt-6.2-astra","status":200,"id":"req_455f8cafbc2941b1b21790b5e4a5bc5c","obeyed":true}
{"probe":"chat-turns-opens-on-assistant-gpt-6.2-astra","status":200,"id":"req_b94b6aafe68f42a5a76f317597d9912c","obeyed":true}
{"probe":"chat-turns-mid-system-chat-latest","status":200,"id":"req_5702abf227414c59affaa8a6f7077710","obeyed":true}
{"probe":"chat-turns-user-user-chat-latest","status":200,"id":"req_c93ab7361d1d48609fe3f5ddec287cad","obeyed":true}
{"probe":"chat-turns-assistant-assistant-chat-latest","status":200,"id":"req_ba1ce316e88e421db714c83ea6758fbf","obeyed":true}
{"probe":"chat-turns-opens-on-assistant-chat-latest","status":200,"id":"req_4ee6bb8a57de43f4926a09d9dc55b7cc","obeyed":true}
{"probe":"resp-turns-gpt-5.3-codex","status":200,"shapes":4}
{"probe":"resp-turns-gpt-6.2-sol-healthcare","status":200,"shapes":4}
{"probe":"resp-turns-gpt-5.4-pro","status":200,"shapes":4}
{"probe":"chat-tools-129-gpt-5.4-nano","status":400,"id":"req_7783934f06f14c93a9b0a93fb96e74a7","code":"array_above_max_length"}
{"probe":"chat-tools-129-gpt-6-luna","status":400,"id":"req_b31c6acd3b484931945cba72a4a8d1b5","code":"array_above_max_length"}
{"probe":"chat-tools-low-gpt-5.4-nano","status":400,"id":"req_099196627971446ca473e0b2ae386bc2","param":"reasoning_effort"}
{"probe":"chat-tools-low-gpt-5.4-mini","status":400,"id":"req_317631fa26654d568c4e23ecd897acc8","param":"reasoning_effort"}
{"probe":"chat-tools-low-gpt-5.5","status":400,"id":"req_e026d5d1a937419b87de8e9dd29711be","param":"reasoning_effort"}
{"probe":"chat-tools-low-gpt-5.6-luna","status":400,"id":"req_e80e072b1bf14faf9d683c35c7f4e8ea","param":"reasoning_effort"}
{"probe":"chat-tools-default-gpt-5.6-luna","status":400,"id":"req_1315748a0af749bb8483341b8cbfdda0","param":"reasoning_effort"}
{"probe":"chat-tools-none-gpt-5.6-luna","status":200,"id":"req_f20c03638abc48c8bac76805203db92f","toolCall":true}
{"probe":"chat-tools-low-gpt-6.2-sol","status":400,"id":"req_1f4c70c3a35841d5958240357e4f8ca5","param":"reasoning_effort"}
{"probe":"chat-tools-low-gpt-6-astra","status":400,"id":"req_d3fa3e7ce17440fa99e7a3c5213be785","param":"reasoning_effort"}
{"probe":"chat-tools-none-gpt-6-astra","status":400,"id":"req_f3d27591a64a40679fa86098d4bc44be","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-tools-low-gpt-5.2","status":200,"id":"req_e4504b2f73fd4959b11dd709eb8a290f","toolCall":true}
{"probe":"chat-tools-low-gpt-5.1","status":200,"id":"req_4ffe4eea290d4763aa8148f8c7f7084e","finish":"length"}
{"probe":"chat-tools-low-gpt-5-nano","status":200,"id":"req_00686b7afa58403081ded7c21b8c93e1","finish":"length"}
{"probe":"chat-tools-chat-latest","status":200,"id":"req_b50822d2941f4c3ea2310e8f3d27509d","toolChoice":"required","toolCall":true}
{"probe":"resp-tools-low-gpt-5.4-nano","status":200,"id":"req_cba5d8ae5f1c414db7fb67fb7195221e","toolChoice":"required","toolCall":true}
{"probe":"resp-tools-low-gpt-6-astra-validate","status":400,"id":"req_ca1ab104051d41a29b23dff6eb7b8e7b","param":"reasoning.effort","code":"unsupported_value"}
{"probe":"resp-forced-named-low-gpt-6-luna","status":200,"id":"req_ec99315557354ae3b8a5ff424107a9de","toolCall":true}
{"probe":"resp-forced-required-low-gpt-6-luna","status":200,"id":"req_13f078a9ec7544458147565f3b1f5979","toolCall":true}
{"probe":"resp-forced-named-low-gpt-6.2-sol","status":200,"id":"req_df66e3a56b0048f58a2157e0b3d3322d","toolCall":true}
{"probe":"chat-forced-named-none-gpt-6-luna","status":200,"id":"req_13c87987a0454c149b3cca8bc66290d0","toolCall":true}
{"probe":"chat-forced-named-low-gpt-5.4-nano","status":400,"id":"req_fd8a2d33e32246579292edcbc739b936","param":"reasoning_effort"}
{"probe":"chat-parallel-false-gpt-6-luna","status":200,"id":"req_61f29ec2410843d7983bf4e677f81248","toolCall":true}
{"probe":"chat-129-tools-gpt-6-luna","status":400,"id":"req_5a67029efcf54e46988f5882ac5ab2c8","param":"tools","code":"array_above_max_length"}
{"probe":"nanogpt-chat-tools-128-gpt-4o","status":200,"id":"chatcmpl-2d7006c5-874c-47bd-b004-71faca404226"}
{"probe":"nanogpt-chat-tools-129-gpt-4o","status":400,"id":"req_bd01cecc-9148-48f1-8182-7fc0bb404755","code":"too_many_tools"}
{"probe":"nanogpt-chat-tools-128-gpt-4.1","status":200,"id":"chatcmpl-0ae61cb0-eb9b-4074-81a4-8430bdec9f45"}
{"probe":"nanogpt-chat-tools-129-gpt-4.1","status":400,"id":"req_600bd467-7ab4-4181-b5ef-6c89e8f2283d","code":"too_many_tools"}
{"probe":"literouter-chat-tools-129-gpt-4o","status":200,"id":"chatcmpl-38i9ujxkgt2"}
{"probe":"literouter-chat-tools-129-gpt-4o-mini-payg","status":200,"id":"chatcmpl-48cpb2gmroh"}
{"probe":"chat-schema-low-gpt-6-luna","status":200,"id":"req_671fe80d7b314a3ab83e4a38de642ab6"}
{"probe":"resp-schema-low-gpt-6.2-sol","status":200,"id":"req_c3450b5cc37d44dd91d7a7e8a0451a73"}
{"probe":"chat-json-object-low-gpt-6.2-sol","status":200,"id":"req_159c376103574fa5899c9cb9e965bed6"}
{"probe":"chat-schema-tools-none-gpt-6-luna","status":200,"id":"req_34391fe4fbbf42faba2773f5a9c4502e","toolCall":true}
{"probe":"chat-schema-tools-low-gpt-6-luna","status":400,"id":"req_ab17a1eed1c645b4abb251049a509ec8","param":"reasoning_effort"}
{"probe":"resp-schema-tools-low-gpt-6-luna","status":200,"id":"req_f573e447a32a4e4cbc4f43b0a40e2a16","toolCall":true}
{"probe":"resp-schema-tools-forced-low-gpt-6.2-sol","status":200,"id":"req_8eb962c5486b4af7843438df5fe5c96b","toolChoice":"required","toolCall":true}
{"probe":"chat-effort-max-gpt-6-luna","status":400,"id":"req_63932cd24d8f425891d2667c9e26507c","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"resp-effort-max-gpt-6-luna","status":200,"id":"req_5b384795a4a8417897d13032d26e8f05","incomplete":"max_output_tokens"}
{"probe":"resp-mode-pro-gpt-6-luna","status":200,"id":"req_9029269e2f8a4511afc74635df92e44a","echoedMode":"pro"}
{"probe":"resp-mode-pro-gpt-5.5","status":400,"id":"req_04f6f12e6ab444129963898c35789bfb","param":"reasoning.mode"}
{"probe":"chat-effort-max-gpt-5.4-nano","status":400,"id":"req_3dce3e676c1744448911a45d06a411c8","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"resp-effort-max-gpt-5.4-nano","status":400,"id":"req_caede6af8ebe4bb58c4ee728940b7031","param":"reasoning.effort","code":"unsupported_value"}
{"probe":"chat-effort-minimal-gpt-6-luna","status":400,"id":"req_17d3d984b92b41b0a5dfe14a84d14f45","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-chat-latest","status":400,"id":"req_03ff2c5b581a4e9f8a3af579ee349124","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6-sol","status":400,"id":"req_199ea690cec0401eb74ecdfdb6c3a72d","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6.1-terra","status":400,"id":"req_ff273eea96c6480ba4a7c8f13e254766","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6.2-sol","status":400,"id":"req_4f5aebcf9d9c420d81b60cd3154b1fef","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6-astra","status":400,"id":"req_02bfd3e88f924461bffbaefc10026a96","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5.6-luna","status":400,"id":"req_79e09cd4c6d04ebcb9365d0d4f271c38","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6.1-sol","status":400,"id":"req_5c5f8a99cbd1486f9b5aa644efa609c8","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-6.2-astra","status":400,"id":"req_f67c69f7e2054a45be8295abd41cdd71","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5.5","status":400,"id":"req_8801eb2170e941b19bee40d00c17ca8e","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5.2","status":400,"id":"req_4c53249d52c94e5aa2a70976115c9036","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5.1","status":400,"id":"req_84902f10827449769ce506cd5d1cd878","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5-nano","status":400,"id":"req_701e9a0ba194476681a4ed5fad13b006","param":"reasoning_effort","code":"unsupported_value"}
{"probe":"chat-effort-bogus-gpt-5.3-codex","status":404,"id":"req_d9c3a372f5d44fb39045aa1cbcffa630","param":"model"}
{"probe":"chat-assistant-first-gpt-6-luna","status":200,"id":"req_8d50e8b2711d46e6af0877de6c0bba93"}
{"probe":"chat-developer-and-mid-system-gpt-6.2-sol","status":200,"id":"req_de7339ddc67848d6beb86552ec5bdcf4","obeyedMidSystem":true}
{"probe":"resp-system-mid-gpt-6.2-sol","status":200,"id":"req_8dcb144c1de14666b001f94e3648e71d","obeyedMidSystem":true}
{"probe":"resp-instructions-only-gpt-6-luna","status":200,"id":"req_56c3e1aed0344d9ba77ff194927df016","input":"one assistant row"}
{"probe":"chat-prefill-gpt-6-luna","status":200,"id":"req_73187c72082c484f9492cce9e19e1b8f","continued":true}
{"probe":"chat-temp-low-gpt-6.2-sol","status":400,"id":"req_8a0177dee455435cac0ed31fd2a4df4f","param":"temperature","code":"unsupported_value"}
{"probe":"resp-temp-low-gpt-6.2-sol","status":400,"id":"req_b05fdd46fc2a4ffc95d8196cdfcfb299","param":"temperature","code":"unsupported_parameter"}
{"probe":"chat-temp-none-gpt-6-luna","status":200,"id":"req_2d769454a70a47958871e3b92d93193b","sent":"temperature, top_p"}
{"probe":"resp-temp-none-gpt-6-luna","status":200,"id":"req_bef904c18c564b729f5bab3f78dd5113"}
{"probe":"chat-temp-low-gpt-6.1-terra","status":200,"id":"req_c30482199f0b40a784ac27712cb7e8c3","effort":"none"}
{"probe":"chat-temp-gpt-5-nano-minimal","status":400,"id":"req_78dbaaa38e7747c8804cb6e5b7201189","param":"temperature","code":"unsupported_value"}
{"probe":"chat-schema-chat-latest","status":400,"id":"req_9d801b9672be408ca7e62e5fa6381e77","param":"temperature","code":"unsupported_value"}
{"probe":"chat-seed-none-gpt-6-luna","status":200,"id":"req_e6ebc942525142bcbd9404a1ae937ce5"}
{"probe":"chat-seed-low-gpt-6-luna","status":200,"id":"req_e2d9cd429c1744de9cc0612eb9640e30"}
{"probe":"chat-stop-seed-logitbias-none-gpt-6-luna","status":400,"id":"req_1d8016c5a3524373bae73e2cab2101f7","param":"logit_bias","code":"unsupported_parameter"}
{"probe":"chat-stop-none-gpt-6-luna","status":400,"id":"req_1e74a3da67cf4638a2932187c98bde0d","param":"stop","code":"unsupported_parameter"}
{"probe":"chat-stop-low-gpt-6-luna","status":400,"id":"req_c1498bf239894bd6ba9339c316f623cf","param":"stop","code":"unsupported_parameter"}
{"probe":"chat-stop-none-gpt-5.4-nano","status":400,"id":"req_4881dd3180854c299ef5147ec05aedf9","param":"stop","code":"unsupported_parameter"}
{"probe":"chat-freq-none-gpt-6-luna","status":500,"id":"req_36fb3102804a48bcbf2f5c19e14f65eb"}
{"probe":"chat-freq-none-gpt-6-luna","status":500,"id":"req_c563b2c8d05846b29b6c5a4042ddb03b"}
{"probe":"chat-pres-none-gpt-6-luna","status":500,"id":"req_996ec98e9bac42eb982ac04fc4f2b5ad"}
{"probe":"chat-freq-low-gpt-6-luna","status":400,"id":"req_3d2c515e32c54a25bd0db2acbd8568c9","param":"frequency_penalty","code":"unsupported_parameter"}
{"probe":"chat-freq-none-gpt-5.4-nano","status":200,"id":"req_55203bba13f14b58b14d75e0e5e43d30"}
{"probe":"chat-max-tokens-gpt-6-luna","status":400,"id":"req_04da74e3f68d4ed6906c02cb131fc11d","param":"max_tokens","code":"unsupported_parameter"}
{"probe":"chat-n2-gpt-6-luna","status":200,"id":"req_c086ff97a62c4335b57af5acc50db428"}
{"probe":"chat-pdf-file-gpt-6-luna","status":200,"id":"req_5ed15b619d0945de831aa23b77394464","read":"the PDF text"}
```
