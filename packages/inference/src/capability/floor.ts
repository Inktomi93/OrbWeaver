// The per-wire posture floors applied AFTER synthesis — the rules that are neither evidence nor a family (and the
// server's tool-choice support and trained- and served-window clamps below, which ride the catalog entry). Each is a
// stage: it answers with the capability it leaves and, where it says a guess, the leaves it states as one
// ({@link Restatement}).
//   • `silencesProse` (§6.4, D112): on any `auth: endpoint` connection, `tools` stated without a
//     `silencesProse` value ⇒ `silencesProse: true`. The 36/36 local-Qwen measurement is why the floor is closed;
//     hosted catalogs carry it absent (co-emits, 6/6 measured). Fails closed on an unmeasured wire.
//   • D143(c) as amended by D292: PERMISSIVE modalities for an endpoint row that nobody described. A row whose
//     `declared` block or whose server (the advertised tier) states an input list is taken at its word; a row
//     that states none gets image + video, each a guess of that member and `text` left to the kind floor, never a
//     bare text-only floor (the engine refuses a part it cannot take; a hidden knob refuses one it could).
//   • A hosted route keeps the fail-closed text-only floor for a model nothing describes, each member a guess, so the
//     editor and the add step can tell it from a model stated as text only.
//   • A guessed turn cell stays a guess only on an endpoint row: every hosted route states the fail-closed turns floor.

import type { Capability, ChatApi, Dialect, EndpointFeatures, GenerationCapability, GenerationLeaves, ProviderDef, Wire } from "@orb/contracts/inference";
import { acceptsAssistantPrefill, ESTIMABLE_TURNS, GENERATION_INPUT_MODALITIES } from "@orb/contracts/inference";
import type { LeafPick, ServedWindow, ServerToolChoice } from "../contract/capability.ts";
import type { Restatement } from "./record.ts";

const WINDOW: LeafPick = { keys: ["context", "window"] };

/** The context at a clamped window: a stated input cap never sits above the window it is measured against. */
function clampInputToWindow(context: GenerationCapability["context"], window: number): GenerationCapability["context"] {
  const { maxInputTokens } = context;
  return maxInputTokens === undefined || maxInputTokens <= window ? context : { ...context, maxInputTokens: window };
}

/** A server that states its model's trained maximum clamps any larger window to it at load (Ollama), so a
 *  declared or advertised window above it would budget the history fit past what the server evaluates. A guessed
 *  window the clamp lowers stays a guess. The trained maximum is stated on the context either way. */
export function clampToTrainedWindow(capability: Capability, trained: number | undefined, windowGuessed: boolean): Restatement {
  if (capability.kind !== "generation" || trained === undefined) {
    return { capability };
  }
  const context = capability.generation.context;
  const clamped = context.window > trained;
  const window = clamped ? { ...clampInputToWindow(context, trained), window: trained } : context;
  return {
    capability: { kind: "generation", generation: { ...capability.generation, context: { ...window, trained } } },
    guesses: clamped && windowGuessed ? { estimated: [WINDOW] } : {},
  };
}

/** A route that sends no window runs the server's own, so a larger declared window would budget the history fit past
 *  what the server evaluates. Clamps are silent, as the trained clamp is; a floor keeps the window assumed. */
export function clampToServedWindow(capability: Capability, served: ServedWindow | undefined): Restatement {
  if (capability.kind !== "generation" || served === undefined || capability.generation.context.window <= served.window) {
    return { capability };
  }
  const context = capability.generation.context;
  return {
    capability: {
      kind: "generation",
      generation: { ...capability.generation, context: { ...clampInputToWindow(context, served.window), window: served.window } },
    },
    guesses: served.estimated ? { estimated: [WINDOW] } : {},
  };
}

/** A route that sends the window with each request (Ollama's native `num_ctx`) runs the one the preset asks for, up to
 *  the trained maximum; `windowForPreset` applies it per turn. With no trained maximum stated the route is not marked
 *  settable, so `windowForPreset` treats its window like any other row's: a guessed window takes the preset's number as
 *  given for budgeting and a stated or declared one stands. The native row sends the window that results as `num_ctx`,
 *  held to the settable floor either way (`nativeWindow`). `sendsWindow` marks the route whatever the server states, so the preset
 *  editor can say when the floor raises the window; `settable` marks the trained maximum. Both are the route's alone: a stated one elsewhere is dropped. */
export function markSettableWindow(capability: Capability, sendsWindow: boolean, trained: number | undefined): Restatement {
  if (capability.kind !== "generation") {
    return { capability };
  }
  const { settable: held, sendsWindow: marked, ...context } = capability.generation.context;
  if (!sendsWindow && held === undefined && marked === undefined) {
    return { capability };
  }
  const marks: Partial<Pick<GenerationCapability["context"], "sendsWindow" | "settable">> = sendsWindow
    ? { sendsWindow: true, ...(trained === undefined ? {} : { settable: { max: trained } }) }
    : {};
  return { capability: { kind: "generation", generation: { ...capability.generation, context: { ...context, ...marks } } } };
}

/** A server's own tool-choice support, from the catalog entry its reader filled, laid onto whatever tools block
 *  the fold holds: the advertised one, or tools the user declared (KoboldCpp states none). A form the server
 *  does not force (Ollama and KoboldCpp: neither; llama.cpp: a named choice) is stated `false`, so it goes out as
 *  `auto`, loudly; a `none` it does not carry withdraws the offered tools, and a parallel switch it ignores is
 *  dropped by name. A form the fold already states — a declaration, a curated row — is kept. Applied after
 *  synthesis rather than as advertised evidence because a `tools` cell means "accepts tools[]", which the server
 *  does not say for every model. */
export function applyServerToolChoice(capability: Capability, toolChoice: ServerToolChoice | undefined): Restatement {
  const tools = capability.kind === "generation" ? capability.generation.tools : undefined;
  if (capability.kind !== "generation" || tools === undefined || toolChoice === undefined) {
    return { capability };
  }
  const stated = {
    ...(toolChoice.required || "requiredChoice" in tools ? {} : { requiredChoice: false }),
    ...(toolChoice.named || "namedChoice" in tools ? {} : { namedChoice: false }),
    ...(toolChoice.none || "noneChoice" in tools ? {} : { noneChoice: false }),
    ...(toolChoice.parallel || "parallelControl" in tools ? {} : { parallelControl: false }),
  };
  return Object.keys(stated).length === 0
    ? { capability }
    : { capability: { kind: "generation", generation: { ...capability.generation, tools: { ...tools, ...stated } } } };
}

/** The route a connection's turns take, as the route-fact floor reads it. */
export interface RouteFacts {
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly dialect: Dialect;
  readonly prefill: EndpointFeatures["prefill"];
  /** The connection's folded `antislop` switch; a metered row's was already dropped. */
  readonly antislop: boolean;
}

/** The controls a route alone decides, stamped over whatever a row stated, because they follow from the code path a
 *  turn takes rather than from the model:
 *  • `contextCompression`: only the OpenRouter chat-completions shape sends the middle-out plugin
 *    (`backends/openai-compat/chat.ts`).
 *  • `reasoning.seedable`: only a `prefix-flag` continue row on the chat-completions route carries the authored chain
 *    of thought (`backends/openai-compat/body.ts` rule 5a), and only where the model takes a prefill.
 *  • `sampling.slopList` and `sampling.slopStrength`: only an openai-compatible connection that declares the antislop
 *    proxy sends them (`plan/sampling.ts`).
 *  • `tools.parallelControl: false` on the agent-sdk wire: the bundled runtime exposes no parallel tool control.
 *  `leaves` are the generation facts the capability was projected from, which say whether the prefill cell is a guess. */
export function markRouteFacts(capability: Capability, route: RouteFacts, leaves: GenerationLeaves | undefined): Restatement {
  if (capability.kind !== "generation" || leaves === undefined) {
    return { capability };
  }
  const generation = capability.generation;
  const chatCompletions = route.wire === "openai-compat" && route.api === "chat-completions";
  const { contextCompression: _replacedCompression, ...rest } = generation;
  const { slopList: _replacedSlopList, slopStrength: _replacedSlopStrength, ...sampling } = generation.sampling;
  const antislop = route.wire === "openai-compat" && route.antislop;
  const { seedable: _replacedSeed, ...reasoning } = generation.reasoning;
  const seedable = chatCompletions && route.prefill === "prefix-flag" && acceptsAssistantPrefill({ generation, leaves });
  const tools = route.wire === "agent-sdk" && generation.tools !== undefined ? { ...generation.tools, parallelControl: false } : generation.tools;
  return {
    capability: {
      kind: "generation",
      generation: {
        ...rest,
        sampling: antislop ? { ...sampling, slopList: true, slopStrength: true } : sampling,
        reasoning: seedable ? { ...reasoning, seedable: true } : reasoning,
        ...(chatCompletions && route.dialect === "openrouter" ? { contextCompression: true } : {}),
        ...(tools === undefined ? {} : { tools }),
      },
    },
  };
}

/** `modalitiesStated` = the declaration or the server's list states the input; `rowsStateInput` = a hosted catalog's
 *  advertised entry, a curated row or a measured row does. Only a hosted route reads the second, since an endpoint
 *  row's posture follows its own server alone. */
export function applyEndpointPosture(provider: ProviderDef, capability: Capability, modalitiesStated: boolean, rowsStateInput: boolean): Restatement {
  if (capability.kind !== "generation") {
    return { capability };
  }
  if (provider.auth !== "endpoint") {
    // The guessed-turns relaxation is for the user's own server: a hosted route nobody measured states the fail-closed
    // floor, because its SDK or API refuses what the floor folds (a mid-history system row on Gemini).
    const unstated = !(modalitiesStated || rowsStateInput) && capability.generation.input.length <= 1;
    // Nothing stated the set, so every member standing is the floor's guess, named member by member.
    return {
      capability,
      guesses: {
        stated: ESTIMABLE_TURNS.map((cell): LeafPick => ({ keys: ["turns", cell] })),
        estimated: unstated ? capability.generation.input.map((member): LeafPick => ({ keys: ["input"], member })) : [],
      },
    };
  }
  let generation: GenerationCapability = capability.generation;
  const tools: GenerationCapability["tools"] = generation.tools;
  if (tools !== undefined && !("silencesProse" in tools)) {
    generation = { ...generation, tools: { ...tools, silencesProse: true } };
  }
  if (!modalitiesStated && generation.input.length <= 1) {
    // The posture owns the members it adds: `text` is the kind floor every row starts from, and image/video are the
    // permissive widen, so the guessed members are exactly those two.
    const added = GENERATION_INPUT_MODALITIES.filter((modality) => modality !== "text");
    return {
      capability: { kind: "generation", generation: { ...generation, input: [...GENERATION_INPUT_MODALITIES] } },
      guesses: { estimated: added.map((member): LeafPick => ({ keys: ["input"], member })) },
    };
  }
  return { capability: { kind: "generation", generation } };
}
