// The per-wire posture floors applied AFTER synthesis — the rules that are neither evidence nor a family (and the
// server's tool-choice support and trained- and served-window clamps below, which ride the catalog entry). Each is a
// stage: it answers with the capability it leaves and, where it says a guess, the leaves it states as one
// ({@link Restatement}).
//   • `silencesProse` (D207): on any `auth: endpoint` connection, `tools` stated without a
//     `silencesProse` value ⇒ `silencesProse: true`. A local server measured silencing prose beside tools, so the floor
//     is closed; hosted catalogs carry it absent (they co-emit). Fails closed on an unmeasured wire.
//   • D143(c) as amended by D292: PERMISSIVE modalities for an endpoint row that nobody described. A row whose
//     `declared` block or whose server (the advertised tier) states an input list is taken at its word; a row
//     that states none gets image + video, each a guess of that member and `text` left to the kind floor, never a
//     bare text-only floor (the engine refuses a part it cannot take; a hidden knob refuses one it could).
//   • A hosted route keeps the fail-closed text-only floor for a model nothing describes, each member a guess, so the
//     editor and the add step can tell it from a model stated as text only.
//   • A guessed turn cell stays a guess only on an endpoint row: every hosted route states the fail-closed turns floor.
//   • On a declared endpoint row (`declaresTurns`) a curated or sibling-route statement of a turn cell is a suggestion,
//     never an applied fact: the server is the user's own, and a proxy may handle a vendor model's turns differently. The
//     record keeps the statement as an attempt, so the editor can pre-fill it, and the cell holds the floor's guess until
//     the user declares it. A shipped endpoint row for a named server keeps its measured and curated cells as stated.

import type {
  Capability,
  EstimableTurn,
  GenerationCapability,
  GenerationInputModality,
  GenerationLeaves,
  ProviderDef,
  ReasoningCapability,
  ResolvedRouteFeatures,
  ToolChoiceForm,
} from "@orb/contracts/inference";
import { ESTIMABLE_TURNS, isTurnSuggestion, TURNS_FLOOR } from "@orb/contracts/inference";
import type { LeafPick, ServedWindow, ServerToolChoice } from "../contract/capability.ts";
import { LEAF_PICKS } from "../contract/capability.ts";
import { refusedToolCells, TOOL_CHOICE_CELLS } from "./features.ts";
import { acceptsAssistantPrefill } from "./reads.ts";
import type { CapabilityRecord, Restatement } from "./record.ts";
import { winnerAt } from "./record.ts";

const WINDOW = LEAF_PICKS.window;

// The permissive widen is image + video (D292). Audio and file stay out: a server that takes neither answers an
// attachment with a 400, and no local server family is known to take them unasked.
const PERMISSIVE_WIDEN = ["image", "video"] as const satisfies readonly GenerationInputModality[];

// The context at a clamped window: a stated input cap never sits above the window it is measured against.
function clampInputToWindow(context: GenerationCapability["context"], window: number): GenerationCapability["context"] {
  const { maxInputTokens } = context;
  return maxInputTokens === undefined || maxInputTokens <= window ? context : { ...context, maxInputTokens: window };
}

// The leaves a clamp to a guessed window states only as a guess: the window, and the input cap the clamp lowered to it.
function windowGuesses(before: GenerationCapability["context"], after: GenerationCapability["context"]): readonly LeafPick[] {
  return before.maxInputTokens === after.maxInputTokens ? [WINDOW] : [WINDOW, LEAF_PICKS.maxInputTokens];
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
    guesses: clamped && windowGuessed ? { estimated: windowGuesses(context, window) } : {},
  };
}

/** A route that sends no window runs the server's own, so a larger declared window would budget the history fit past
 *  what the server evaluates. Clamps are silent, as the trained clamp is; a floor keeps the window assumed. */
export function clampToServedWindow(capability: Capability, served: ServedWindow | undefined): Restatement {
  if (capability.kind !== "generation" || served === undefined || capability.generation.context.window <= served.window) {
    return { capability };
  }
  const context = capability.generation.context;
  const clamped = { ...clampInputToWindow(context, served.window), window: served.window };
  return {
    capability: { kind: "generation", generation: { ...capability.generation, context: clamped } },
    guesses: served.estimated ? { estimated: windowGuesses(context, clamped) } : {},
  };
}

/** A route that sends the window with each request (Ollama's native `num_ctx`) runs the one the preset asks for, up to
 *  the trained maximum the trained-window stage stated (`settableWindowMax`); `windowForPreset` applies it per turn. With
 *  no trained maximum stated, `windowForPreset` treats its window like any other row's: a guessed window takes the
 *  preset's number as given for budgeting and a stated or declared one stands. The native row sends the window that
 *  results as `num_ctx`, held to the settable floor either way (`nativeWindow`). `sendsWindow` is the route's alone: a
 *  stated one elsewhere is dropped. */
export function markSentWindow(capability: Capability, sendsWindow: boolean): Restatement {
  if (capability.kind !== "generation") {
    return { capability };
  }
  const { sendsWindow: marked, ...context } = capability.generation.context;
  if (!sendsWindow && marked === undefined) {
    return { capability };
  }
  return {
    capability: { kind: "generation", generation: { ...capability.generation, context: { ...context, ...(sendsWindow ? { sendsWindow: true } : {}) } } },
  };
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
  const stated: Partial<Record<(typeof TOOL_CHOICE_CELLS)[ToolChoiceForm] | "parallelControl", false>> = refusedToolCells(
    (form) => !(toolChoice[form] || TOOL_CHOICE_CELLS[form] in tools),
  );
  if (!(toolChoice.parallel || "parallelControl" in tools)) {
    stated.parallelControl = false;
  }
  return Object.keys(stated).length === 0
    ? { capability }
    : { capability: { kind: "generation", generation: { ...capability.generation, tools: { ...tools, ...stated } } } };
}

/** The tool-choice support a turn's route gives: the forms the route states it carries, over what the server's catalog
 *  reader states for its chat route, because a server that converts another protocol to its chat body can drop a form
 *  its chat route keeps (llama.cpp's Messages route drops `none`). A required choice the server states for the model's
 *  engine ({@link ServerToolChoice.engine}) bounds the route's too. An engine fact that states `named` or `none` carried
 *  bounds nothing, so those forms read the route's list alone. The parallel switch is the route's `parallelToolControl`,
 *  which {@link markRouteFacts} applies. */
export function routeToolChoice(forms: readonly ToolChoiceForm[] | undefined, server: ServerToolChoice | undefined): ServerToolChoice | undefined {
  if (forms === undefined) {
    return server;
  }
  // Only `required` has an engine fact to bound it; `named` and `none` read the route's list alone.
  const carried = (form: ToolChoiceForm): boolean => forms.includes(form) && (form !== "required" || server?.engine !== true || server.required);
  return { required: carried("required"), named: carried("named"), none: carried("none"), parallel: server?.parallel ?? true };
}

// The reasoning a route can steer, where it states which Messages reasoning fields reach its model. With neither a
// budget nor an effort read, no reasoning ask reaches the model, so the fact reads as not steerable and the preset omits
// the controls. A mode whose field the route drops becomes the mode whose field it reads. With no off switch, an off
// ask cannot reach the model, so reasoning is mandatory and the funnel clamps the off up, loudly.
function reasoningOnRoute(reasoning: ReasoningCapability, features: RouteFacts["features"]): ReasoningCapability {
  const reads = features.thinkingReads;
  if (features.reasoningChannel !== "anthropic-thinking" || reads === undefined || !reasoning.enabled || reasoning.mode === "none") {
    return reasoning;
  }
  const budget = reads.includes("budget");
  const effort = reads.includes("effort");
  if (!(budget || effort)) {
    return { ...reasoning, enabled: false };
  }
  const steered = steeredMode(reasoning, budget, effort);
  return reads.includes("off") ? steered : { ...steered, mandatory: true };
}

// A mode whose field the route drops becomes the mode whose field it reads; the route reads at least one.
function steeredMode(reasoning: ReasoningCapability, budget: boolean, effort: boolean): ReasoningCapability {
  if (reasoning.mode === "budget" && !budget) {
    const { budgetRange: _dropped, ...withoutBudget } = reasoning;
    return { ...withoutBudget, mode: "effort" };
  }
  if (reasoning.mode !== "budget" && !effort) {
    return { ...reasoning, mode: "budget" };
  }
  return reasoning;
}

/** The route a connection's turns take, as the route-fact floor reads it: its folded features. The fold already
 *  dropped `antislop` on a metered row and on a route that cannot carry it (`behavedFeatures`). */
export interface RouteFacts {
  readonly features: Pick<
    ResolvedRouteFeatures,
    "contextCompression" | "prefill" | "antislop" | "parallelToolControl" | "samplerCarriage" | "reasoningChannel" | "thinkingReads" | "verbosityField"
  >;
}

/** The controls a route alone decides, stamped over whatever a row stated, because they follow from the code path a
 *  turn takes rather than from the model:
 *  • `contextCompression`: a route whose `features.contextCompression` sends the middle-out plugin.
 *  • `reasoning.seedable`: only a `prefix-flag` continue row carries the authored chain of thought
 *    (`backends/openai-compat/body.ts`), and only where the model takes a prefill.
 *  • `sampling.slopList` and `sampling.slopStrength`: only a route with a sampler body whose connection declares the
 *    antislop proxy sends them (`plan/sampling.ts`).
 *  • `tools.parallelControl: false` on a route whose `features.parallelToolControl` is `none`: it carries no switch.
 *  • `verbosity` emptied on a route whose request has no verbosity field (`features.verbosityField`), so the preset screen
 *    and the funnel both read the same answer.
 *  • `reasoning` narrowed to the Messages reasoning fields the route hands its model (`features.thinkingReads`).
 *  `leaves` are the generation facts the capability was projected from, which say whether the prefill cell is a guess. */
export function markRouteFacts(capability: Capability, route: RouteFacts, leaves: GenerationLeaves | undefined): Restatement {
  if (capability.kind !== "generation" || leaves === undefined) {
    return { capability };
  }
  const generation = capability.generation;
  const { features } = route;
  const { contextCompression: _replacedCompression, verbosity, ...rest } = generation;
  const { slopList: _replacedSlopList, slopStrength: _replacedSlopStrength, ...sampling } = generation.sampling;
  const { antislop } = features;
  const { seedable: _replacedSeed, ...reasoning } = generation.reasoning;
  const seedable = features.prefill === "prefix-flag" && acceptsAssistantPrefill({ generation, leaves });
  const tools = features.parallelToolControl === "none" && generation.tools !== undefined ? { ...generation.tools, parallelControl: false } : generation.tools;
  return {
    capability: {
      kind: "generation",
      generation: {
        ...rest,
        sampling: antislop ? { ...sampling, slopList: true, slopStrength: true } : sampling,
        reasoning: reasoningOnRoute(seedable ? { ...reasoning, seedable: true } : reasoning, features),
        ...(features.contextCompression ? { contextCompression: true } : {}),
        ...(verbosity === undefined ? {} : { verbosity: features.verbosityField ? verbosity : [] }),
        ...(tools === undefined ? {} : { tools }),
      },
    },
  };
}

/** The turn cells whose standing value a suggesting tier stated: a user's own declaration or the server's advertisement is
 *  never among them. */
export function suggestedTurns(record: CapabilityRecord): readonly EstimableTurn[] {
  if (record.kind !== "generation") {
    return [];
  }
  return ESTIMABLE_TURNS.filter((cell) => {
    const winner = winnerAt(record, ["turns", cell]);
    return winner !== undefined && isTurnSuggestion(winner.source);
  });
}

/** `modalitiesStated` = the declaration or the server's list states the input; `rowsStateInput` = a hosted catalog's
 *  advertised entry, a curated row or a measured row does. Only a hosted route reads the second, since an endpoint
 *  row's posture follows its own server alone. `suggested` = the turn cells ({@link suggestedTurns}) an endpoint row
 *  holds at the floor's guess because only a shipped row stated them. */
export function applyEndpointPosture(
  provider: ProviderDef,
  capability: Capability,
  statements: { readonly modalitiesStated: boolean; readonly rowsStateInput: boolean; readonly suggested: readonly EstimableTurn[] },
): Restatement {
  if (capability.kind !== "generation") {
    return { capability };
  }
  const { modalitiesStated, rowsStateInput, suggested } = statements;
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
  const held = suggested.map((cell): LeafPick => ({ keys: ["turns", cell] }));
  if (suggested.length > 0 && generation.turns !== undefined) {
    generation = { ...generation, turns: { ...generation.turns, ...Object.fromEntries(suggested.map((cell) => [cell, TURNS_FLOOR[cell]])) } };
  }
  if (!modalitiesStated && generation.input.length <= 1) {
    // The posture owns the members it adds: `text` is the kind floor every row starts from, and image/video are the
    // permissive widen, so the guessed members are exactly those two.
    return {
      capability: { kind: "generation", generation: { ...generation, input: ["text", ...PERMISSIVE_WIDEN] } },
      guesses: { estimated: [...held, ...PERMISSIVE_WIDEN.map((member): LeafPick => ({ keys: ["input"], member }))] },
    };
  }
  return { capability: { kind: "generation", generation }, guesses: { estimated: held } };
}
