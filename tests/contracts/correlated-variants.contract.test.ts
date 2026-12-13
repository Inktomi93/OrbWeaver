import { automationActionSchema, automationActionViewSchema, testRunResultSchema } from "@orb/contracts/automation";
import { characterSummarySchema } from "@orb/contracts/character";
import { chatSummarySchema, messageWindowSchema } from "@orb/contracts/chat";
import { chatInspectionSchema } from "@orb/contracts/debug";
import { authConfigShareSchema } from "@orb/contracts/identity";
import { generateImageActionArgsSchema, generatePictureRequestSchema } from "@orb/contracts/imagery";
import { cachePolicySchema, connectionBindingSchema } from "@orb/contracts/inference";
import { inboxViewSchema } from "@orb/contracts/notifications";
import { regexScriptBehaviorSchema, regexScriptBehaviorWriteSchema } from "@orb/contracts/regex";
import { statsFreshnessSchema } from "@orb/contracts/stats";
import { ID_PREFIX, mintTypeId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { makeChatSummaryView } from "@orb/testkit/node/helpers";

test("relay projections withhold links when down but allow an anonymous up relay", () => {
  for (const value of [
    { state: "up", url: null },
    { state: "up", url: "https://relay.test" },
    { state: "off", url: null },
  ]) {
    expect(authConfigShareSchema.parse(value)).toEqual(value);
  }
  expect(authConfigShareSchema.safeParse({ state: "off", url: "https://relay.test" }).success).toBe(false);
});

test("effective cache controls preserve unknown facts without contradictory active controls", () => {
  const prefix = { action: "none", format: "cache-control", ttl: null, cacheSystem: false, historyDepth: null };
  const implicit = { supported: null, disableApplied: false, minimumRetentionSeconds: null, refreshOnHit: null, retention: null };
  const replay = { supported: false, enabled: false, ttlSeconds: null, refresh: false };
  const policy = { prefix, implicit, replay };
  expect(cachePolicySchema.parse(policy)).toEqual(policy);
  expect(cachePolicySchema.parse({ ...policy, prefix: { ...prefix, action: "markers", format: "openai-breakpoint" } }).prefix.ttl).toBeNull();
  for (const changes of [
    { prefix: { ...prefix, action: "markers", format: null } },
    { prefix: { ...prefix, cacheSystem: true } },
    { replay: { ...replay, enabled: true } },
    { replay: { ...replay, refresh: true } },
    // Replay the route cannot carry has no layer that decided it.
    { replay: { ...replay, provenance: "default" } },
  ]) {
    expect(cachePolicySchema.safeParse({ ...policy, ...changes }).success).toBe(false);
  }
});

test("source windows distinguish unavailable endpoints from a resolved empty page", ({ ids }) => {
  const id = mintTypeId(ID_PREFIX.message, ids.next);
  const empty = {
    outcome: "deleted",
    anchorMessageId: null,
    anchorSeq: null,
    endSeq: null,
    messages: [],
    identities: [],
    hasBefore: false,
    hasAfter: false,
  };
  expect(messageWindowSchema.parse(empty)).toEqual(empty);
  const resolved = { ...empty, outcome: "resolved", anchorMessageId: id, anchorSeq: 1, endSeq: 1 };
  expect(messageWindowSchema.parse(resolved)).toEqual(resolved);
  expect(messageWindowSchema.safeParse({ ...empty, outcome: "resolved" }).success).toBe(false);
  expect(messageWindowSchema.safeParse({ ...resolved, outcome: "unavailable" }).success).toBe(false);
});

test("freshness requires the rollup timestamp exactly when data exists", () => {
  for (const value of [
    { hasData: false, computedAt: null },
    { hasData: true, computedAt: 0 },
  ]) {
    expect(statsFreshnessSchema.parse(value)).toEqual(value);
  }
  for (const value of [
    { hasData: true, computedAt: null },
    { hasData: false, computedAt: 0 },
  ]) {
    expect(statsFreshnessSchema.safeParse(value).success).toBe(false);
  }
});

test("free imagery requires text while template modes retain optional overrides", () => {
  expect(generateImageActionArgsSchema.parse({}).mode).toBe("scenario");
  const action = automationActionSchema.parse({ type: "generate_image" });
  expect(action).toMatchObject({ mode: "scenario" });
  expect(automationActionViewSchema.parse(action)).toEqual(action);
  expect(automationActionViewSchema.safeParse({ ...action, privateInput: true }).success).toBe(false);
  for (const schema of [generatePictureRequestSchema, generateImageActionArgsSchema]) {
    expect(schema.safeParse({ mode: "free", prompt: "portrait" }).success).toBe(true);
    expect(schema.safeParse({ mode: "character_multimodal" }).success).toBe(true);
    expect(schema.safeParse({ mode: "scenario", prompt: "override" }).success).toBe(true);
    expect(schema.safeParse({ mode: "free" }).success).toBe(false);
    expect(schema.safeParse({ mode: "free", prompt: "   " }).success).toBe(false);
  }
});

test("debug existence does not invent a chat for a missing row", ({ ids }) => {
  const missing = { found: false, chat: null, lock: null, participants: [], messages: [], sessionFrameCount: 0, recentEvents: [] };
  const found = {
    ...missing,
    found: true,
    chat: {
      id: mintTypeId(ID_PREFIX.chat, ids.next),
      title: null,
      starred: false,
      archived: false,
      temporary: false,
      startedAt: null,
      parentChatId: null,
      forkedAt: null,
      createdAt: 0,
      updatedAt: 0,
    },
    participants: [
      { id: mintTypeId(ID_PREFIX.chatParticipant, ids.next), kind: "human", role: "member", userId: null, characterId: null, characterName: null },
    ],
  };
  expect(chatInspectionSchema.parse(found)).toEqual(found);
  expect(chatInspectionSchema.safeParse({ ...found, found: false }).success).toBe(false);
  expect(chatInspectionSchema.parse(missing)).toEqual(missing);
  expect(chatInspectionSchema.safeParse({ ...missing, found: true }).success).toBe(false);
});

test("dry-run arms cannot claim both rendered text and a render error", () => {
  for (const arm of [{ type: "set_variable" }, { type: "set_variable", renderedPreview: "" }, { type: "set_variable", error: "invalid macro" }]) {
    expect(testRunResultSchema.parse({ predicate: true, arms: [arm] }).arms).toEqual([arm]);
  }
  expect(testRunResultSchema.safeParse({ predicate: true, arms: [{ type: "set_variable", renderedPreview: "text", error: "invalid macro" }] }).success).toBe(
    false,
  );
});

test("notification views correlate outer and payload types", ({ ids }) => {
  const value = {
    id: mintTypeId(ID_PREFIX.notification, ids.next),
    type: "plugin-disabled",
    payload: { type: "plugin-disabled", recipientUserId: "recipient", pluginId: mintTypeId(ID_PREFIX.plugin, ids.next) },
    actionable: false,
    seq: 1,
    readAt: null,
    dismissedAt: null,
    createdAt: 0,
  };
  expect(inboxViewSchema.parse(value)).toEqual(value);
  expect(inboxViewSchema.safeParse({ ...value, type: "invite" }).success).toBe(false);
});

test("binding actors require exactly their own identity and retain deleted connection targets", ({ ids }) => {
  const common = { id: mintTypeId(ID_PREFIX.connectionBinding, ids.next), task: "chat", connectionId: null };
  const user = { ...common, actorKind: "user", userId: "owner", ruleId: null, pluginId: null };
  expect(connectionBindingSchema.parse(user)).toEqual(user);
  const ruleId = mintTypeId(ID_PREFIX.automationRule, ids.next);
  const rule = { ...common, actorKind: "automation-rule", userId: null, ruleId, pluginId: null };
  expect(connectionBindingSchema.parse(rule)).toEqual(rule);
  const plugin = { ...common, actorKind: "plugin-grant", userId: null, ruleId: null, pluginId: mintTypeId(ID_PREFIX.plugin, ids.next) };
  expect(connectionBindingSchema.parse(plugin)).toEqual(plugin);
  for (const actorKind of ["agent", "chat", "system", ""]) {
    expect(connectionBindingSchema.safeParse({ ...user, actorKind }).success, `"${actorKind}" must not parse as a binding actor kind`).toBe(false);
  }
  expect(connectionBindingSchema.safeParse({ ...user, userId: null }).success).toBe(false);
  expect(connectionBindingSchema.safeParse({ ...user, ruleId }).success).toBe(false);
});

// A refine on the parse-on-read schema would brick a stored row, so the pass pairing is refused at writes only.
test("a stored regex behavior reads with any pass pairing while a write refuses the save pass beside an ephemeral one", () => {
  const behavior = { findRegex: "x", replaceString: "y", targets: ["AI_OUTPUT"] };
  for (const passes of [["save"], ["display"], ["prompt"], ["display", "prompt"]]) {
    expect(regexScriptBehaviorWriteSchema.safeParse({ ...behavior, passes }).success, passes.join("+")).toBe(true);
  }
  expect(regexScriptBehaviorSchema.safeParse({ ...behavior, passes: ["save", "display"] }).success).toBe(true);
  expect(regexScriptBehaviorWriteSchema.safeParse({ ...behavior, passes: ["save", "display"] }).error?.issues.map(({ path }) => path)).toEqual([["passes"]]);
});

test("game posture distinguishes a paused game from an engaged game", () => {
  const summary = makeChatSummaryView();
  for (const flags of [
    { isGame: false, gamePaused: false },
    { isGame: false, gamePaused: true },
    { isGame: true, gamePaused: false },
  ]) {
    expect(chatSummarySchema.parse({ ...summary, ...flags })).toEqual({ ...summary, ...flags });
  }
  expect(chatSummarySchema.safeParse({ ...summary, isGame: true, gamePaused: true }).success).toBe(false);
  expect(chatSummarySchema.safeParse({ ...summary, privateInput: true }).success).toBe(false);
});

test("character resume identity and its timestamp form one recency witness", ({ ids }) => {
  const summary = {
    id: mintTypeId(ID_PREFIX.character, ids.next),
    handle: "recency",
    name: "Recency",
    starred: false,
    archived: false,
    themeOverride: null,
    avatarAssetId: null,
    avatarHash: null,
    createdAt: 0,
    tokenSize: 0,
    tags: [],
    elevatorPitch: null,
    lastChattedAt: null,
    lastChatId: null,
    chatCount: 0,
    provenance: "authored",
    nameIsAmbiguous: false,
  };
  const known = { ...summary, lastChattedAt: 0, lastChatId: mintTypeId(ID_PREFIX.chat, ids.next) };
  expect(characterSummarySchema.parse(summary)).toEqual(summary);
  expect(characterSummarySchema.parse(known)).toEqual(known);
  expect(characterSummarySchema.safeParse({ ...summary, lastChattedAt: 0 }).success).toBe(false);
  expect(characterSummarySchema.safeParse({ ...known, lastChattedAt: null }).success).toBe(false);
});

test("a picture request states its ratio as whole-number W:H and its seed as a bounded non-negative integer", () => {
  const free = { mode: "free", prompt: "portrait" } as const;
  expect(generatePictureRequestSchema.parse({ ...free, aspectRatio: "21:9", seed: 0 })).toMatchObject({ aspectRatio: "21:9", seed: 0 });
  for (const aspectRatio of ["0:9", "21:0", "-1:9", "1.5:1", "16:9:1", "16x9", "16:"]) {
    expect(generatePictureRequestSchema.safeParse({ ...free, aspectRatio }).success, aspectRatio).toBe(false);
  }
  for (const seed of [-1, 1.5, 2_147_483_648]) {
    expect(generatePictureRequestSchema.safeParse({ ...free, seed }).success, String(seed)).toBe(false);
  }
});
