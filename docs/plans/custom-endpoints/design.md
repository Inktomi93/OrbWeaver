---
kind: plan
status: active
updated: 2026-12-07
rank: 22
---

# A Custom endpoint is a server the user declares, in the same shape as a built-in row

## Goal

A user adds any OpenAI-compatible server, a hosted vendor or their own box, and gets exactly the routes, samplers and parameters that server takes. It needs no code changes and does not rely on detection.

- The Custom row bakes nothing beyond the OpenAI chat completions standard (`docs/law/Tier-3b-Providers.md` section 10: "An `auth: endpoint` row is FULLY user-declared — nothing is baked").
- Built-in rows, admin rows and a user's Custom connection share one shape. That shape covers the routes, the sampler facts and the typed parameters each server adds.
- No code branches on a server, wire or vendor name. Route behaviour reads wire and transport facts, so a declared route behaves exactly like a built-in one.
- The preset screen needs no new rendering logic. It already renders only what the Chat connection's carriage lists (`packages/client/src/features/preset/components/params-deck.tsx`), so correct connection facts give correct sliders.

**The split between connection and preset.** The connection states what the server can do. The preset states what the user wants from it. Every preset number is clamped to the matching connection limit.

**Which side a new setting goes on.** It belongs to the connection if it is the same for every preset on this server. It belongs to the preset if the user would change it between presets on the same server.

This extends the pattern the context and output limits already follow. The connection holds the ceiling, which is reported by the server, overridden by the user, or guessed. The preset slider spans up to that ceiling and names its source (`packages/client/src/features/preset/components/params-limits.tsx`).

| Setting | Home | Reason |
| - | - | - |
| Context window, max output | Connection (ceiling) | The server's hard limit, the same for every preset |
| Context used, reply length | Preset | The user's choice, carried across servers |
| Which samplers the server takes | Connection | A server fact |
| Hard min and max per sampler | Connection | A server fact; the planner clamps to it (`packages/inference/src/plan/request.ts` `clampRange`) |
| Off value, special values, value format, wire name | Connection | How this server spells a knob |
| Suggested slider range | Connection | Where useful values sit; the preset slider starts there and extends to the hard max |
| Sampler values | Preset | The user's choice |
| This-server parameter definitions | Connection | They describe the server |
| This-server parameter values | Preset | The user's choice |

**Editing a connection fact from the preset screen.** The user may edit a connection fact where they meet it: the context row's door, a slider's "sent as" name, or a slider's range. The edit is labelled with the connection's name and saved on the connection, never in the preset.

Owner words that set this direction (deja:61275a0a-0c69-4e70-a7df-96caa953232b):

- "lets brainstorm on design so its flexible and easy for users and easy to add stuff on so we arent hand maintaining stuff like sampler names vary between providers or their values might be different defaults"
- "for custom we cant really rely on auto detection"
- "the behave as thing and vllm specifics outside of vllm are just an artifact from bits designing for our box not everyone elses"
- "how do we split it logically because we have some limits in connection and then some in presets"

## Shape

The work order follows the steps below. None of it is built yet.

1. **Foundation: route behaviour reads facts, never names.**
   - The `req.api === "agent-sdk"` checks in roles, the request witness and route selection read a wire property from `WIRE_DEFS`, as `resolve/availability.ts` already does with `runtime`.
   - Ollama's native chat becomes a transport table keyed by `NativeChatApi`, replacing the `features.nativeChat === "ollama"` checks in `openai-compat/model.ts`, the attachment converter and the resolver.
   - This must land first: borrowing a server's routes is safe only when no code asks which server it is.
2. **Unbake Custom.**
   - The `custom-openai` row keeps `diagnostics` and `detectServer`. Its vLLM-shaped features go: `thinkingOff: chat_template_kwargs`, `imageEmbedApi: vllm-messages`, and `errorSpellings: [chat-template-roles]`.
   - The two catch-all rows in `capability/sources/curated/local-servers.ts` that give every unknown OpenAI-compatible server `VLLM_SAMPLING` are replaced by the OpenAI standard set: temperature, top-p, frequency and presence penalty, stop, seed, max tokens and logit bias.
   - Git shows each vLLM default was added for the owner's own vLLM box, not from law.
3. **Protocol checklist and server-type picker.**
   - When adding a Custom connection, the user ticks what the server answers: chat completions (on by default), Responses and Anthropic Messages, each with an optional path. Each tick becomes a route of the existing route shape on its wire.
     - Chat completions and Responses are already served on the `openai-compat` wire through `@ai-sdk/openai-compatible` and `@ai-sdk/openai` `.responses()`.
     - Messages is served on the `anthropic-messages` wire.
   - A "what's running here" picker offers the curated local server rows: vLLM, llama.cpp, KoboldCpp, Ollama, LM Studio, and "OpenAI-compatible API (the basics)". Picking one pre-fills the routes, sampler facts and spellings from that row. Detection only pre-selects the picker.
   - A ticked Messages route lists models through its own reader. This settles the open question of a custom Anthropic-protocol row that reads no list.
4. **Sampler facts per server.** Each knob in `SAMPLER_KNOBS` gets one per-server record on the connection: accepted, range, off value, special values with their meaning, wire name and value format.
   - Built-in rows fill these from the servers' source, as the curated rows already cite it.
   - A Custom connection shows them as a grid generated from `SAMPLER_KNOBS`, so a new knob appears with no UI work.
   - The preset keeps one meaning per knob. The planner translates the off value, the special values and the format into the server's spelling.
   - These are capability settings (`declared.generation.sampling`), which ADR 0301 already allows on a connection.
5. **This-server parameters.** A Custom connection declares typed parameters our vocabulary does not model: label, body key, type (number, slider, toggle, select or text), range or options, and default.
   - The preset screen renders them as a "This server" cluster whenever that connection is the Chat connection, and stores the values in the preset.
   - They ride the existing route body extras.
   - A parameter whose body key matches one of our knobs' wire names is refused with a pointer to that knob, so ADR 0156 holds: no second surface for a modelled knob.

## Rejected

- **Three Custom providers, one per protocol.** One server would need three connections with the same URL, key, model list and limits, and the route planner chooses only within one connection.
- **A free-form route editor.** Three fixed protocol ticks with an optional path cover every real server. Free-form routes add a second route grammar for no case on the board.
- **Shareable profile export and import.** No one has asked to share a connection. The bundled picker choices are the curated rows, and export can follow once the shape exists.
- **A "check samplers" button.** It can only catch a rejected field, and the first real turn already surfaces the vendor's refusal naming that field. It is a second path to the same answer.
- **Raw YAML body parameters as the custom-parameter surface,** as the SillyTavern Custom Sliders and CustomParameters extensions do. Untyped values cannot render as preset controls or be checked. The raw route body extras stay for arrays and objects.
- **Keeping vLLM as the default for unknown servers.** It sends vLLM-only fields to every vendor, and it contradicts Tier-3b section 10 and section 116 ("a model name does not establish the serving vendor").
- **Amending ADR 0301.** The sampler facts are capability settings, and the typed parameters are body fields. Those are the two inputs 0301 names for a connection.

## Coupled sites

- `packages/contracts/src/inference/builtin-providers.ts`: the `custom-openai` row and the curated rows' route shape
- `packages/contracts/src/inference/features.ts`: `DEFAULT_SAMPLER_KEYS`, `samplerKeys`, `SAMPLER_ENVELOPE_SPELLINGS` and `NATIVE_CHAT_APIS`
- `packages/contracts/src/inference/capability/generation.ts`: `SAMPLER_KNOBS` and the sampling capability shape
- `packages/contracts/src/inference/capability/override.ts`: the `declared` block, including `routes`
- `packages/inference/src/capability/sources/curated/local-servers.ts`: the `VLLM_SAMPLING` catch-all rows
- `packages/inference/src/resolve/behave-as.ts`: detection and the feature fold
- `packages/inference/src/plan/sampling.ts`: carriage and spelling
- `packages/inference/src/backends/openai-compat/model.ts`: transports, including the native chat check
- `packages/server/src/domain/connection/substrate/connection-patch.ts`: `requireDeclaredRoutes`
- `packages/client/src/features/credentials/`: the add dialog, `connection-extras-editor.tsx` and the capability fact rows
- `packages/client/src/lib/endpoint-feature-leaves.ts`
- `packages/client/src/features/preset/components/params-deck.tsx`
- Reports: `reports/inference-crunch/custom-endpoint-survey.md`, which holds the current-shape map with `path:line` evidence, and `reports/inference-crunch/verified.md`

## Test plan

- **Foundation.** A plant that adds a `NativeChatApi` member or a runtime-backed wire fails `tsc` at the transport table and the wire facts, and nowhere else.
- **Unbake.** A `runChatTurn` case on a Custom connection with no detection sends only the OpenAI standard fields, and none of `chat_template_kwargs`, `top_k`, `min_p` or `repetition_penalty`. It is proved red on the current row.
- **Protocol checklist.** A Custom connection that ticks Responses and Messages resolves three routes, and the route planner picks per task. The Messages route lists models through its own reader. The server patch refuses a route outside the three protocols.
- **Sampler facts.**
  - A preset value of off on top-k reaches each server as its own off spelling.
  - A special value such as a whole-context penalty window reaches it as its own sentinel.
  - Each case is proved red with the translation removed.
- **This-server parameters.**
  - The preset deck renders a declared slider only while its connection is the Chat connection, and the stored value reaches the body under its key.
  - A parameter that shadows a modelled knob's wire name is refused.
- **Preset screen.** A component test shows the deck rendering exactly the knobs a Custom connection accepts after its grid changes.
