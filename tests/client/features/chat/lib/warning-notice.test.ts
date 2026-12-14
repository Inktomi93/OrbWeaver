// @subject packages/client/src/features/chat/lib/warning-notice.ts
// What a dropped-setting notice follows: the cause the server raised, the knob's own number, and the counts it was given.
// Each case reads the notice for a warning and compares it with another notice or with the input; the preview cases check the tense and the data a sentence carries, never its wording.

import { resolvedWarningText } from "@orb/client/lib";
import type { AdjustedKnob, ChatWarning, KnobDropCause, PlainChatWarningCode } from "@orb/contracts/chat";
import {
  ADJUSTED_KNOB_NAMES,
  ADJUSTED_KNOBS,
  IMAGE_FEATURE_DROPPED_CODE,
  OWN_SERVER_FEATURES_IGNORED_CODE,
  REGEX_NOT_APPLIED_OVERFLOW_CODE,
  REGEX_SCRIPT_NOT_APPLIED_CODE,
  SETTINGS_ADJUSTED_CODE,
} from "@orb/contracts/chat";
import type { OwnServerFeature, ResolvedWarning } from "@orb/contracts/inference";
import { OWN_SERVER_FEATURES, WARNING_CODE } from "@orb/contracts/inference";
import { groupThousands } from "@orb/kit/strings";
import { expect, test } from "@orb/testkit/node";
import { turnDropsNotice, warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import { ANTISLOP_NAME, PHRASE_BAN_NAME, SAMPLER_ENVELOPE_NAME } from "#client/lib/endpoint-feature-leaves.ts";
import { CHAT_WARNING_CODES, PROVIDER_ADJUSTMENT_KINDS } from "#contracts/chat/bus.ts";

const KNOB_DROPPED = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped } as const;
const dropped = (knob: AdjustedKnob): ChatWarning => ({ ...KNOB_DROPPED, knob });
const TOP_K = dropped("topK");
const MIN_P = dropped("minP");
const phrases = (cause: KnobDropCause | undefined, counts?: { readonly dropped: number; readonly sent: number }): ChatWarning => ({
  ...KNOB_DROPPED,
  knob: "bannedStrings",
  ...(cause === undefined ? {} : { cause }),
  ...(counts === undefined ? {} : { droppedCount: counts.dropped, sentCount: counts.sent }),
});

// The notice is the user's only word on a ban that stopped working, so what it says must follow the cause the server raised.
test("a whole banned-phrase drop says a different thing for each cause, and none of them is the reason a model's own knob gives", () => {
  const sequence = warningNotice(phrases("sequence"));
  const tokenizer = warningNotice(phrases("tokenizer"));
  const unstated = warningNotice(phrases(undefined));
  const modelKnob = warningNotice(TOP_K);
  expect(new Set([sequence.description, tokenizer.description, unstated.description, modelKnob.description]).size).toBe(4);
});

// The knobs whose names are plural nouns, stated here so a label or a verb that drifts from them fails.
const PLURAL_KNOBS: readonly AdjustedKnob[] = ["bannedStrings", "stop", "drySequenceBreakers", "replyMedia", "parallelToolCalls", "logprobs", "wordLists"];

// A title built from a knob's label takes the verb its number asks for. The verb is whatever follows the label, so the
// check never spells it: every knob of one number reads the same tail, and the two numbers read different ones.
test("a dropped knob's title agrees with the number of its name, for every knob", () => {
  const tails = (ofPlural: boolean): Set<string> =>
    new Set(
      ADJUSTED_KNOBS.filter((knob) => PLURAL_KNOBS.includes(knob) === ofPlural).map((knob) => {
        const label = ADJUSTED_KNOB_NAMES[knob].label;
        const { title } = warningNotice(dropped(knob));
        expect(title.startsWith(label)).toBe(true);
        return title.slice(label.length);
      }),
    );
  const singular = tails(false);
  const plural = tails(true);
  // Both groups are drawn, so agreement within each is not vacuous.
  expect([singular.size, plural.size]).toEqual([1, 1]);
  expect([...singular]).not.toEqual([...plural]);
});

test("a partial drop says how many were dropped and how many were sent, so each count changes the notice", () => {
  const partial = (counts: { readonly dropped: number; readonly sent: number }, cause: KnobDropCause = "sequence"): ReturnType<typeof warningNotice> =>
    warningNotice(phrases(cause, counts));
  const base = partial({ dropped: 2, sent: 3 });
  expect(base.title).toContain("2");
  expect(base.description).toContain("3");
  expect(partial({ dropped: 5, sent: 3 }).title).not.toEqual(base.title);
  expect(partial({ dropped: 2, sent: 4 }).description).not.toEqual(base.description);
  // One dropped reads in the singular, and the cause still decides the way out.
  expect(partial({ dropped: 1, sent: 3 }).title).not.toEqual(partial({ dropped: 2, sent: 3 }).title.replace("2", "1"));
  expect(partial({ dropped: 2, sent: 3 }, "tokenizer").description).not.toEqual(base.description);
});

const stopClip = (counts?: { readonly dropped: number; readonly sent: number }): ChatWarning => ({
  ...KNOB_DROPPED,
  knob: "stop",
  ...(counts === undefined ? {} : { droppedCount: counts.dropped, sentCount: counts.sent }),
});

test("a clipped stop list states how many were asked for and how many were kept, and not the banned-phrase reason", () => {
  // Six asked for, four kept: the notice must carry both numbers, and each count moves it.
  const clipped = warningNotice(stopClip({ dropped: 2, sent: 4 }));
  expect(clipped.description).toContain("6");
  expect(clipped.description).toContain("4");
  expect(warningNotice(stopClip({ dropped: 3, sent: 4 })).description).not.toEqual(clipped.description);
  expect(warningNotice(stopClip({ dropped: 2, sent: 5 })).description).not.toEqual(clipped.description);
  // A phrase list with the same counts gives its own reason, and a stop list that did not ride at all keeps the plain notice.
  expect(clipped.description).not.toEqual(warningNotice(phrases("sequence", { dropped: 2, sent: 4 })).description);
  const whole = warningNotice(stopClip());
  expect(whole).not.toEqual(clipped);
  expect(whole.description).not.toContain("6");
  expect(whole.description).not.toContain("4");
});

test("a grouped turn counts a partly sent list apart from the settings that did not ride, and keeps how many were sent", () => {
  const counts = { dropped: 4, sent: 9 };
  const grouped = turnDropsNotice([TOP_K, MIN_P, phrases("sequence", counts)]);
  const control = turnDropsNotice([TOP_K, MIN_P]);
  // Two settings did not ride; the phrase list did in part, so it is not a third thing the reply ran without.
  expect(control.title).toContain("2");
  expect(grouped.title).toContain("2");
  expect(grouped.title).not.toContain("3");
  expect(grouped.title).not.toEqual(control.title);
  // The partial line keeps its sent count; a group with no partial list has none to keep.
  expect(grouped.description).toContain(String(counts.sent));
  expect(control.description).not.toContain(String(counts.sent));
});

test("an image setting the wire has no channel for raises a notice of its own, apart from the size and the count", () => {
  const feature = warningNotice({ code: WARNING_CODE.imageFeatureDropped });
  expect(feature.title).not.toBe("");
  for (const code of [WARNING_CODE.imageSizeDropped, WARNING_CODE.imageCountDropped]) {
    expect(feature.title, code).not.toEqual(warningNotice({ code }).title);
  }
});

test("a dropped ratio and seed are one notice that names both settings and carries each value, and a picture that lost one says only that one", () => {
  const code = WARNING_CODE.imageFeatureDropped;
  const both = warningNotice({ code, aspectRatio: "21:9", seed: 4242 });
  // Two settings would wrap the title to two bold lines, so it names them and the description carries what was asked.
  expect(both.title).not.toContain("21:9");
  expect(both.title).not.toContain("4242");
  expect(both.description).toContain("21:9");
  expect(both.description).toContain("4242");
  const ratioOnly = warningNotice({ code, aspectRatio: "21:9" });
  const seedOnly = warningNotice({ code, seed: 4242 });
  expect(ratioOnly.title).toContain("21:9");
  expect(ratioOnly.title).not.toContain("4242");
  expect(seedOnly.title).toContain("4242");
  expect(seedOnly.title).not.toContain("21:9");
  expect(new Set([both.title, ratioOnly.title, seedOnly.title, warningNotice({ code }).title]).size).toBe(4);
});

test("a clamped context window names both windows in its title, so a grouped notice keeps them, and each figure changes the notice", () => {
  const clamped = (askedWindow: number, appliedWindow: number): ChatWarning => ({
    code: SETTINGS_ADJUSTED_CODE,
    adjustment: WARNING_CODE.contextWindowClamped,
    askedWindow,
    appliedWindow,
  });
  const base = warningNotice(clamped(300_000, 150_000));
  expect(base.title).toContain(groupThousands(300_000));
  expect(base.title).toContain(groupThousands(150_000));
  expect(base.title).not.toContain("300000");
  expect(warningNotice(clamped(400_000, 150_000)).title).not.toEqual(base.title);
  expect(warningNotice(clamped(300_000, 100_000)).title).not.toEqual(base.title);
  // A warning without its figures still says it ran at the window, and reads differently from the figured one.
  const bare = warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.contextWindowClamped });
  expect(bare.title).not.toEqual(base.title);
  const group = turnDropsNotice([clamped(300_000, 150_000), TOP_K]);
  expect(group.description).toContain(base.title);
});

test("a thinking budget that was cut names the budget that ran in its title, grouped", () => {
  const cut = (appliedBudget: number): ChatWarning => ({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.reasoningBudgetClamped, appliedBudget });
  const notice = warningNotice(cut(12_000));
  expect(notice.title).toContain(groupThousands(12_000));
  expect(warningNotice(cut(8000)).title).not.toEqual(notice.title);
  expect(warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.reasoningBudgetClamped }).title).not.toEqual(notice.title);
});

test("a grouped notice keeps the cause of each continuation that was lost, because the two causes have different fixes", () => {
  const byTools = warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillSuppressedByTools });
  const byRoute = warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillContinuationLost });
  expect(byTools.title).not.toEqual(byRoute.title);
  const grouped = turnDropsNotice([
    { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillSuppressedByTools },
    { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.prefillContinuationLost },
  ]);
  expect(grouped.description).toContain(byTools.title);
  expect(grouped.description).toContain(byRoute.title);
});

/** The name each own-server feature's row carries, which the notice must use to send the user to it. */
const OWN_SERVER_ROW_NAMES: Readonly<Record<OwnServerFeature, string>> = {
  samplerEnvelope: SAMPLER_ENVELOPE_NAME,
  antislop: ANTISLOP_NAME,
  phraseBan: PHRASE_BAN_NAME,
};
const ownServer = (features: OwnServerFeature[]): ChatWarning => ({ code: OWN_SERVER_FEATURES_IGNORED_CODE, features });

// A user told to turn off two options, who set one, finds the other already off and cannot tell what the notice meant.
test("a dropped own-server option names only the options the turn dropped, by their rows' names", () => {
  for (const feature of OWN_SERVER_FEATURES) {
    const notice = warningNotice(ownServer([feature]));
    expect(notice.description, feature).toContain(OWN_SERVER_ROW_NAMES[feature]);
    for (const other of OWN_SERVER_FEATURES.filter((candidate) => candidate !== feature)) {
      expect(notice.description, feature).not.toContain(OWN_SERVER_ROW_NAMES[other]);
    }
  }
  const all = warningNotice(ownServer([...OWN_SERVER_FEATURES]));
  for (const feature of OWN_SERVER_FEATURES) {
    expect(all.description).toContain(OWN_SERVER_ROW_NAMES[feature]);
  }
  // One option and several read differently, so a grouped notice keeps which it was.
  expect(all.title).not.toEqual(warningNotice(ownServer(["antislop"])).title);
});

// A grouped notice lists titles alone, so two outcomes that share a title read as one the second time they are said.
test("a conflict between two settings names both, and the one that was kept", () => {
  const conflict: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobConflict, knob: "topP", keptKnob: "temperature" };
  const notice = warningNotice(conflict);
  expect(notice.title).toContain("Top-P");
  expect(notice.title).toContain("Temperature");
  expect(notice.description).toContain("Temperature was kept");
  // The readout previews a turn not yet sent; it still names both settings by the labels the contracts give them.
  const preview = resolvedWarningText({ code: WARNING_CODE.samplingKnobConflict, message: "x", knob: "topP", keptKnob: "temperature" });
  expect(preview).toContain(ADJUSTED_KNOB_NAMES.topP.label);
  expect(preview).toContain(ADJUSTED_KNOB_NAMES.temperature.label);
});

// A word the toast uses for what a turn already did. A preview of a turn not yet sent must not use one.
const PAST_TENSE = /\b(was|were|wasn't|weren't|did|didn't|couldn't|had|hadn't|reasoned|continued|wrote|chose|changed|became|went out|sent as)\b/u;

// The classes a resolver can raise: the compatibility class is chat's own sentence for an SDK code, so a preview never meets it.
const PREVIEWED: Readonly<Record<Extract<(typeof PROVIDER_ADJUSTMENT_KINDS)[number], ResolvedWarning["code"]>, ResolvedWarning>> = {
  [WARNING_CODE.samplingKnobDropped]: { code: WARNING_CODE.samplingKnobDropped, message: "x", knob: "topK" },
  [WARNING_CODE.samplingKnobConflict]: { code: WARNING_CODE.samplingKnobConflict, message: "x", knob: "topP", keptKnob: "temperature" },
  [WARNING_CODE.samplingKnobClamped]: { code: WARNING_CODE.samplingKnobClamped, message: "x", knob: "temperature", value: 2 },
  [WARNING_CODE.effortDropped]: { code: WARNING_CODE.effortDropped, message: "x" },
  [WARNING_CODE.effortClamped]: { code: WARNING_CODE.effortClamped, message: "x", appliedEffort: "low" },
  [WARNING_CODE.adaptiveBudgetDropped]: { code: WARNING_CODE.adaptiveBudgetDropped, message: "x" },
  [WARNING_CODE.displayDropped]: { code: WARNING_CODE.displayDropped, message: "x" },
  [WARNING_CODE.verbosityDropped]: { code: WARNING_CODE.verbosityDropped, message: "x" },
  [WARNING_CODE.reasoningModeDropped]: { code: WARNING_CODE.reasoningModeDropped, message: "x" },
  [WARNING_CODE.dynamicContextDemoted]: { code: WARNING_CODE.dynamicContextDemoted, message: "x" },
  [WARNING_CODE.reasoningMandatoryClamp]: { code: WARNING_CODE.reasoningMandatoryClamp, message: "x", appliedEffort: "high" },
  [WARNING_CODE.reasoningBudgetClamped]: { code: WARNING_CODE.reasoningBudgetClamped, message: "x", appliedBudget: 4096 },
  [WARNING_CODE.effortMayFillOutputCap]: { code: WARNING_CODE.effortMayFillOutputCap, message: "x" },
  [WARNING_CODE.contextWindowClamped]: { code: WARNING_CODE.contextWindowClamped, message: "x", askedWindow: 5_000_000, appliedWindow: 200_000 },
  [WARNING_CODE.toolResultErrorDropped]: { code: WARNING_CODE.toolResultErrorDropped, message: "x" },
  [WARNING_CODE.reasoningDroppedForPrefill]: { code: WARNING_CODE.reasoningDroppedForPrefill, message: "x" },
  [WARNING_CODE.prefillReasoningDropped]: { code: WARNING_CODE.prefillReasoningDropped, message: "x" },
  [WARNING_CODE.prefillSuppressedByTools]: { code: WARNING_CODE.prefillSuppressedByTools, message: "x" },
  [WARNING_CODE.tailPrefillSuppressedByTools]: { code: WARNING_CODE.tailPrefillSuppressedByTools, message: "x" },
  [WARNING_CODE.prefillContinuationLost]: { code: WARNING_CODE.prefillContinuationLost, message: "x" },
  [WARNING_CODE.toolChoiceDowngraded]: { code: WARNING_CODE.toolChoiceDowngraded, message: "x" },
  [WARNING_CODE.toolsWithheldByRoute]: { code: WARNING_CODE.toolsWithheldByRoute, message: "x" },
  [WARNING_CODE.carryReasoningDowngraded]: { code: WARNING_CODE.carryReasoningDowngraded, message: "x" },
  [WARNING_CODE.cacheControlAdjusted]: { code: WARNING_CODE.cacheControlAdjusted, message: "x" },
  [WARNING_CODE.pinnedRouteFellBack]: { code: WARNING_CODE.pinnedRouteFellBack, message: "x" },
  [WARNING_CODE.toolCallCutByOutputCap]: { code: WARNING_CODE.toolCallCutByOutputCap, message: "x" },
  [WARNING_CODE.rowReattachSkipped]: { code: WARNING_CODE.rowReattachSkipped, message: "x" },
  [WARNING_CODE.historyReshapedForRoleFloor]: { code: WARNING_CODE.historyReshapedForRoleFloor, message: "x" },
};

test("the readout words every settings class as a turn not yet sent, with no verb of the toast's past tense", () => {
  const toastWordsAPast = PROVIDER_ADJUSTMENT_KINDS.filter((kind) => {
    const { description, title } = warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment: kind });
    return PAST_TENSE.test(`${title} ${description}`);
  });
  // Positive control: the toast does speak in the past for these classes, so the pattern can see what it forbids.
  expect(toastWordsAPast.length).toBeGreaterThan(0);
  for (const warning of Object.values(PREVIEWED)) {
    expect(resolvedWarningText(warning), warning.code).not.toMatch(PAST_TENSE);
  }
});

test("no two fixed notices share a title", () => {
  const plain = CHAT_WARNING_CODES.filter(
    (code): code is PlainChatWarningCode =>
      code !== SETTINGS_ADJUSTED_CODE &&
      code !== IMAGE_FEATURE_DROPPED_CODE &&
      code !== OWN_SERVER_FEATURES_IGNORED_CODE &&
      code !== REGEX_SCRIPT_NOT_APPLIED_CODE &&
      code !== REGEX_NOT_APPLIED_OVERFLOW_CODE,
  );
  const titles = [
    ...plain.map((code) => warningNotice({ code }).title),
    ...PROVIDER_ADJUSTMENT_KINDS.map((adjustment) => warningNotice({ code: SETTINGS_ADJUSTED_CODE, adjustment }).title),
    warningNotice(ownServer(["antislop"])).title,
    warningNotice(ownServer([...OWN_SERVER_FEATURES])).title,
  ];
  expect(plain.length).toBeGreaterThan(0);
  expect(new Set(titles).size).toBe(titles.length);
});

test("a prior reply's dropped media says the reply's own media was not carried back, and the plain image notice still says the model cannot see images", () => {
  const prior = warningNotice({ code: "prior_reply_media_dropped" });
  expect(`${prior.title} ${prior.description}`).not.toContain("can't see");
  expect(prior.description).toContain("earlier reply");
  expect(warningNotice({ code: "image_dropped" }).description).toContain("This model can't see images");
});

test("a grouped turn counts a phrase the ban kept as kept, not dropped, and lists each drop by its title alone", () => {
  const kept: ChatWarning = { ...KNOB_DROPPED, knob: "bannedStrings", cause: "kept-after-retries" };
  const skipped: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.reasoningDroppedForPrefill };
  const grouped = turnDropsNotice([skipped, kept]);
  expect(grouped.title).toBe("This reply dropped 1 setting and kept 1 listed phrase");
  // Each title carries its fact; the full reasons stay in the drops' own notices, or the group outgrows the toast cap.
  for (const drop of [skipped, kept]) {
    expect(grouped.description).toContain(warningNotice(drop).title);
    expect(grouped.description).not.toContain(warningNotice(drop).description);
  }
});

test("a grouped turn counts a clamped setting as changed, not as one the reply dropped", () => {
  const drop: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.samplingKnobDropped, knob: "topK" };
  const clamp: ChatWarning = { code: SETTINGS_ADJUSTED_CODE, adjustment: WARNING_CODE.effortClamped, appliedEffort: "low" };
  expect(turnDropsNotice([clamp, { ...clamp, appliedEffort: "high" }]).title).toBe("This reply changed 2 settings");
  expect(turnDropsNotice([drop, clamp, TOP_K]).title).toBe("This reply dropped 2 settings and changed 1 other");
  expect(turnDropsNotice([drop, clamp]).title).toBe("This reply dropped 1 setting and changed 1 other");
});

test("the readout words a clamp in the present tense, and leaves a warning the room has no copy for as the resolver wrote it", () => {
  const clamped: ResolvedWarning = {
    code: WARNING_CODE.effortClamped,
    message: 'effort "minimal" sent as "low": model lists low, medium, high',
    appliedEffort: "low",
  };
  const text = resolvedWarningText(clamped);
  // The preview carries the level the route settled on, and is the room's wording, not the resolver's.
  expect(text).toContain(clamped.appliedEffort);
  expect(text).not.toBe(clamped.message);
  const record: ResolvedWarning = { code: WARNING_CODE.backgroundTaskDegraded, message: "background work was skipped" };
  expect(resolvedWarningText(record)).toBe("background work was skipped");
});
