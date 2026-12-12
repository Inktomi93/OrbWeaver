// The imagery quiet-extraction shaper, homed in chat because it needs chat's TWO
// things: a bounded recent-history window and the ONE MacroContext ({{char}}/{{user}} resolution). A STANDALONE
// factory (not a ChatContext op) built at compose from db + summarize + getCard. It resolves the mode
// template's macros against the subject/roster card, frames the recent canon as
// context, and runs the summarize side-LLM (low temp, a small keyword budget). Returns the raw reply text +
// that call's spend; imagery normalizes it (processReply) and decides empty-is-error. Never persisted, never
// streamed — the spend is attributed by imagery to the initiating principal.
//
// IMGMAC (owner ruling: YES) — THE USER-MACRO PLANE REACHES HERE. This shaper called `processMacros` with the
// process default registry and NOTHING else, so an imagery mode template could resolve `{{char}}`/`{{user}}`
// and nothing a host ever authored: `{{house_style}}` survived into the image prompt as literal braces, and
// the settings surface had to carry a written exemption saying so. The template now renders against a PER-CALL
// registry built from the SAME two authoring homes and the SAME shadow policy a turn uses
// (`buildTurnUserMacros` — preset defs + game defs, game wins on a name clash), over the chat's persisted picks
// bag. It is NOT a turn: the prng is stable and no draw record is persisted (the preview posture), so two
// extractions of one scene resolve identically. A chat that declared no macros takes the null fast path and is
// byte-identical to before.

import { SIDE_GEN_POSTURES } from "@orb/contracts/preset";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { resolveSideGenSampling, soleReplyOf } from "@orb/inference";
import { projectBodyForSummary } from "@orb/kit/content";
import type { ChatId } from "@orb/kit/ids";
import type { MacroRegistry, ProcessMacroOptions } from "@orb/kit/macro";
import { processMacros } from "@orb/kit/macro";
import type { ExtractQuiet, ExtractQuietDeps, ExtractQuietParams, ExtractQuietResult } from "../contract/context.ts";
import { loadParticipants } from "../persistence/participants-read.ts";
import { loadCanonHistory, loadStoredUserMacroValues } from "../persistence/queries.ts";
import { buildTurnUserMacros } from "../substrate/assembly-access.ts";
import { assemblyTimeZone } from "../substrate/assembly-time-zone.ts";
import { characterIdsOf, firstCharacterIdOf } from "../substrate/participant-actor.ts";
import { hostUserIdOf } from "../substrate/participants-host.ts";
import { isPromptEligible } from "../substrate/prompt-eligibility.ts";

/** How many recent canon rows the extractor reads as scene context (the same window `smart` arbitration uses). */
const RECENT_WINDOW = 10;

/** IMGMAC — the PER-CALL user-macro render registry for one imagery mode template. Builds over BOTH authoring
 *  homes with the ruled shadow (`buildTurnUserMacros` owns the policy), the chat's persisted picks bag, and a
 *  STABLE prng (`() => 0`): an extraction is not a turn — it persists no draw record, so a random-pick input
 *  must not consume a turn's entropy or vary between two extractions of the same scene (the preview builder's
 *  posture, `verbs/read.ts::buildPreviewRegistry`). `undefined` ⇒ neither home declared anything ⇒ the caller
 *  falls back to the process singleton, byte-identically to before this plane existed. */
async function resolveUserMacroRegistry(deps: ExtractQuietDeps, chatId: ChatId): Promise<MacroRegistry | undefined> {
  const defs = await deps.resolveUserMacroDefs(chatId);
  if (defs.preset.length === 0 && defs.game.length === 0) {
    return; // the null fast path — no values read, no registry allocated
  }
  const built = buildTurnUserMacros({
    preset: { source: { kind: "preset", id: defs.presetId }, defs: defs.preset },
    ...(defs.game.length > 0 ? { game: { source: { kind: "game", id: chatId }, defs: defs.game } } : {}),
    values: await loadStoredUserMacroValues(deps.db, chatId),
    prng: () => 0,
  });
  return built?.registry;
}

export function createExtractQuiet(input: DbAssemblyInput<ExtractQuietDeps>): ExtractQuiet {
  const deps: ExtractQuietDeps = { ...input, db: databaseForOwner(input.db) };
  return async (p: ExtractQuietParams): Promise<ExtractQuietResult> => {
    // {{char}} = the subject (or the roster's first present character). The host's card is read only for a character
    // the room seats; any other subject is read as the funder, so a lane that funds itself (a plugin installer, a rule
    // author) cannot name a host character outside the room and receive its name in the prompt.
    const participants = await loadParticipants(deps.db, p.chatId);
    const hostUserId = hostUserIdOf(participants);
    const subjectId = p.subjectCharacterId ?? firstCharacterIdOf(participants);
    const cardOwner = hostUserId !== null && subjectId !== null && characterIdsOf(participants).includes(subjectId) ? hostUserId : p.funderUserId;
    const charName = subjectId !== null ? ((await deps.getCard({ ownerId: cardOwner, characterId: subjectId }))?.name ?? "") : "";

    // The bounded recent-history window (ineligible rows dropped), as the scene the extractor reads.
    // VIEWER-CLAMPED FIRST: `loadCanonHistory` is a room-plane (floorless) reader, but this product is a model
    // DISTILLATION handed back to ONE human (`imagery.extractPrompt` returns the prompt string on the wire), so
    // rows below that caller's own D16 floor must never enter the scene. Unlike a turn reply this is not one
    // shared utterance, so clamping it per reader is coherent (it forks nothing). Filtering BEFORE the window
    // slice is deliberate — a clamped caller still gets a full RECENT_WINDOW of rows they may actually see.
    // Floor 0 (the common `full` case) is inert: `messages.seq` is 1-based.
    //
    // PROMPT ELIGIBILITY IS PART OF THAT SAME "may actually see", so it is resolved on the
    // same side of the slice: a tail of prompt-hidden rows must not starve the window of the ten real rows it
    // exists to carry. And the verdict is the SHARED one (`isPromptEligible` — the host's hide AND the row's
    // declared purpose), not a local re-spell: this is a prompt boundary into a side model, so a `comment` row
    // (D129 `prompt:"never"`) is no more sendable here than it is to the compaction marker.
    const canon = await loadCanonHistory(deps.db, p.chatId);
    const recent = canon
      .filter((m) => m.seq >= p.historyFloorSeq && isPromptEligible(m))
      .slice(-RECENT_WINDOW)
      // §3.6 / D106 summary-plane strip (the compaction-sink ruling): the extractor's distillation is handed
      // back on the wire (and can seed a durable, member-peekable prompt), so hidden-class spans NEVER enter the
      // model's scene — a lie's truth must not launder into an image prompt. Cards collapse to their stub too.
      .map((m) => projectBodyForSummary(m.content))
      .join("\n");

    // Resolve the template's identity macros against the ONE MacroContext. {{user}} defaults to "User" until a
    // template needs the anchor persona (criterion-to-add: a custom instruction that reads {{user}} → thread the
    // anchor-persona name here). The transcript is passed raw (its own {{macros}} are reference context, and
    // re-resolving volatile macros with a side context would misrender — the `smart` arbiter reads raw too).
    const macroOptions: ProcessMacroOptions = {
      char: charName,
      user: "User",
      persona: "",
      scenario: "",
      characterNames: charName.length > 0 ? [charName] : [],
      timezone: assemblyTimeZone(p.timeZone),
      nowMs: deps.now(),
      env: {},
    };
    const instruction = processMacros(p.instruction, macroOptions, await resolveUserMacroRegistry(deps, p.chatId));

    const scene = recent.length > 0 ? recent : "(the conversation is just starting)";
    // The funder's Utility-role preset over the `extract_quiet` posture (temp 0.4, 320 out — near-deterministic
    // keyword extraction): this runs on the funder's summarize connection.
    const posture = resolveSideGenSampling(SIDE_GEN_POSTURES.extract_quiet, await deps.resolveUtilityPresetParams(p.funderUserId));
    const res = await deps.summarize(p.funderUserId, [{ systemPrompt: instruction, userPrompt: `Recent conversation:\n${scene}` }], {
      ...posture,
      signal: p.signal,
    });
    // An empty reply is a blank text that cost nothing the provider stated.
    const reply = soleReplyOf(res);
    if (reply.kind === "empty") {
      return { text: "", costUsd: null, estimated: false };
    }
    const { text, usage } = reply.item;
    return { text: text.trim(), costUsd: usage.costUsd ?? null, estimated: usage.costProvenance === "estimated" };
  };
}
