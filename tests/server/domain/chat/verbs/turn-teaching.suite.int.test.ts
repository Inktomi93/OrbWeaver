// @subject packages/server/src/domain/chat/teaching-contribution.ts
// @subject packages/server/src/domain/chat/verbs/turn.ts
// What the model is taught on a real turn, read from the native provider bytes: the choices teach (its frame, the
// host's override, the game's own copy) and the react tool's attachment. Knob precedence for the choices teach has
// its own cases in turn-offer-choices.suite.int.test.ts.
import type { ChatWarningCode } from "@orb/contracts/chat";
import { CHAT_REACT_TOOL_NAME, reactToolArgsSchema } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import type { ProseOverrides } from "@orb/contracts/prose";
import { PROSE_SLOTS, resolveProseText } from "@orb/contracts/prose";
import { createRegexScriptSchema } from "@orb/contracts/regex";
import type { JsonValue } from "@orb/kit/json";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, connectDevice, seedChatInvite } from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { SETTINGS_ADJUSTED_CODE } from "#contracts/chat/bus.ts";
import { REACTION_ANONYMOUS_REACTOR, REACTION_WHOLE_MESSAGE_TARGET, reactionNote } from "#server/domain/chat/substrate/reaction-note.ts";
import { coreFrame, coreProse, coreSse } from "../engine/core-physical.ts";
import { inputMessages, invitePerson, messageText, personaRoom, seatPersona } from "../persona-cache-physical.ts";
import type { ProviderPath } from "../scenario-physical.ts";
import { MESSAGES_PATH, textRoom, wireOf, wireText } from "../scenario-physical.ts";
import { TAIL_ROSTER } from "./turn-lifetimes-roster.ts";
import { turnRpgReply, turnRpgRoom, turnToolsRoom } from "./turn-rpg-physical.ts";

const CHOICES_TEACH = PROSE_SLOTS["rpg.reminder.cyoaTeach"].text;

function framed(teach: string, prose: ProseOverrides = {}): string {
  return resolveProseText("chat.teach.choicesFrame", prose, { teach });
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

async function send(h: ChatRoot): Promise<void> {
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hi" });
  expect(outcome.aborted).toBe(false);
}

/** Every string of the newest request the act itself sent. */
async function newestWire(h: ChatRoot, act: () => Promise<unknown>, path?: ProviderPath): Promise<string> {
  const { newest } = await wireOf(h, act, path);
  return wireText(newest);
}

/** Run one turn and read the request it made; the flush it schedules settles first, so no bytes cross turns. */
async function newestWireAfter(h: ChatRoot, turn: () => Promise<{ readonly aborted: boolean }>): Promise<string> {
  return await newestWire(h, async () => {
    expect((await turn()).aborted).toBe(false);
    await h.root.settleBackground();
  });
}

test("the choices teach reaches the model inside its frame, and the frame is the host's to replace", async () => {
  const prose: ProseOverrides = { "chat.teach.choicesFrame": { text: "<<{{teach}}>>", baseVersion: 1 } };
  await using shipped = await textRoom(["ok"]);
  await shipped.root.services.chat.setOfferChoices({ principal: shipped.owner, chatId: shipped.chatId, enabled: true });
  expect(occurrences(await newestWire(shipped, () => send(shipped)), framed(CHOICES_TEACH))).toBe(1);

  await using custom = await textRoom(["ok"], { promptConfig: { ...DEFAULT_PROMPT_CONFIG, prose } });
  await custom.root.services.chat.setOfferChoices({ principal: custom.owner, chatId: custom.chatId, enabled: true });
  const wire = await newestWire(custom, () => send(custom));
  expect(occurrences(wire, `<<${CHOICES_TEACH}>>`)).toBe(1);
  expect(wire).not.toContain(framed(CHOICES_TEACH));
});

test("a host's rewrite of the teach is what the model reads, with {{user}} and {{char}} rendered as names", async () => {
  const override = "Offer {{user}} three ways to answer {{char}}.";
  const prose: ProseOverrides = { "rpg.reminder.cyoaTeach": { text: override, baseVersion: 1 } };
  await using h = await personaRoom(["ok", "ok"], { promptConfig: { ...DEFAULT_PROMPT_CONFIG, prose } });
  await h.root.services.chat.setOfferChoices({ principal: h.owner, chatId: h.chatId, enabled: true });
  const [character] = h.characters;
  if (character === undefined) {
    throw new Error("the persona room seated no character");
  }

  const bare = await newestWire(h, () => send(h), MESSAGES_PATH);
  expect(bare).toContain(framed(`Offer ${DEFAULT_PERSONA_NAME} three ways to answer ${character.name}.`, prose));
  expect(bare).not.toContain("{{user}}");
  expect(bare).not.toContain(CHOICES_TEACH);

  await seatPersona(h, h.owner, "Alex", "A traveller.");
  const named = await newestWire(h, () => send(h), MESSAGES_PATH);
  expect(named).toContain(framed(`Offer Alex three ways to answer ${character.name}.`, prose));
});

test("in a labelled multi-human room the teach never reads as part of the player's line", async () => {
  await using h = await personaRoom(["ok"]);
  const bob = await invitePerson(h);
  const online = new AbortController();
  using _presence = { [Symbol.dispose]: (): void => online.abort() };
  await connectDevice(h.root, h.owner.userId, online.signal);
  await connectDevice(h.root, bob.userId, online.signal);
  await h.root.services.chat.setOfferChoices({ principal: h.owner, chatId: h.chatId, enabled: true });
  await seatPersona(h, h.owner, "Alice", "A guide.");
  const { outcome, newest } = await wireOf(h, () => h.root.services.chat.send({ principal: bob, chatId: h.chatId, content: "bob speaks" }), MESSAGES_PATH);
  expect(outcome.aborted).toBe(false);
  const rows = inputMessages(newest).map(messageText);
  const line = rows.find((row) => row.includes("bob speaks"));
  expect(line).toBeDefined();
  expect(line).not.toContain(CHOICES_TEACH);
  expect(rows.filter((row) => row.includes(CHOICES_TEACH))).toEqual([framed(CHOICES_TEACH)]);
});

test("the player's dice stamp is honoured by the turns answering it and by no later turn", async () => {
  const roll = PROSE_SLOTS["rpg.reminder.playerRolledDice"].text;
  await using h = await turnRpgRoom(Array.from({ length: 5 }, () => (): Response => turnRpgReply("The keeper nods.")));
  const params = { principal: h.owner, chatId: h.chatId };
  const { stamp } = await h.root.services.rpg.rollDice({ ...params, notation: "d20" });
  const rolled = await newestWireAfter(h, () => h.root.services.chat.send({ ...params, content: `I leap the gap. ${stamp}` }));
  expect(occurrences(rolled, roll)).toBe(1);

  const reply = (await h.root.services.chat.listMessages(params)).messages.findLast(({ role }) => role === "assistant");
  if (reply === undefined) {
    throw new Error("the rolled send wrote no reply");
  }
  // A swipe of the answering slot reads the stored message: it carries no pending text of its own.
  const swiped = await newestWireAfter(h, () => h.root.services.chat.swipe({ ...params, messageId: reply.id }));
  expect(occurrences(swiped, roll)).toBe(1);

  const generated = await newestWireAfter(h, () => h.root.services.chat.generate(params));
  expect(generated).not.toContain(roll);

  const plain = await newestWireAfter(h, () => h.root.services.chat.send({ ...params, content: "I walk on." }));
  expect(plain).not.toContain(roll);

  const oldSwipe = await newestWireAfter(h, () => h.root.services.chat.swipe({ ...params, messageId: reply.id }));
  expect(oldSwipe).not.toContain(roll);
});

const ROLL_NOTE = PROSE_SLOTS["rpg.reminder.playerRolledDice"].text;
const TOOLS_UNSUPPORTED = "tools_unsupported" satisfies ChatWarningCode;
const STAMP = "[dice: d20 → 7]";

function replies(count: number): (() => Response)[] {
  return Array.from({ length: count }, () => (): Response => turnRpgReply("The keeper nods."));
}

/** Whether each provider request the act sent carried the roll note, oldest first. */
async function rollNotes(h: ChatRoot, act: () => Promise<unknown>): Promise<boolean[]> {
  return (await wireOf(h, act)).bodies.map((body) => wireText(body).includes(ROLL_NOTE));
}

test("an auto-mode beat answers another character, so only the turns answering the player's stamp carry the note", async () => {
  await using h = await turnRpgRoom(replies(4), {
    characters: TAIL_ROSTER.slice(0, 2),
    group: { output: "per-speaker", policy: "list", allowSelfResponses: false, autoMode: true, autoModeMaxTurns: 2, autoModeDelayMs: 0 },
  });
  const notes = await rollNotes(h, async () => {
    await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: `I leap. ${STAMP}` });
    await h.root.settleBackground();
  });
  // The group send's two speakers both answer the player; the two chained beats answer each other.
  expect(notes).toEqual([true, true, false, false]);
});

test("a generate on the stamped tail answers it; a generate on any later tail does not", async () => {
  await using h = await turnRpgRoom(replies(2));
  const params = { principal: h.owner, chatId: h.chatId };
  await h.root.services.chat.commitMessage({ ...params, content: `I leap. ${STAMP}` });
  const notes = await rollNotes(h, async () => {
    await h.root.services.chat.generate(params);
    await h.root.settleBackground();
    await h.root.services.chat.generate(params);
    await h.root.settleBackground();
  });
  expect(notes).toEqual([true, false]);
});

test("a hidden stamped message is off the wire, so a swipe is not told its roll", async () => {
  await using h = await turnRpgRoom(replies(2));
  const params = { principal: h.owner, chatId: h.chatId };
  const sent = await rollNotes(h, async () => {
    await h.root.services.chat.send({ ...params, content: `I leap. ${STAMP}` });
    await h.root.settleBackground();
  });
  const { messages } = await h.root.services.chat.listMessages(params);
  const user = messages.find(({ role }) => role === "user");
  const reply = messages.findLast(({ role }) => role === "assistant");
  if (user === undefined || reply === undefined) {
    throw new Error("the send wrote no rows");
  }
  await h.root.services.chat.setMessageHidden({ ...params, messageId: user.id, hidden: true });
  const swiped = await rollNotes(h, async () => {
    await h.root.services.chat.swipe({ ...params, messageId: reply.id });
    await h.root.settleBackground();
  });
  expect([...sent, ...swiped]).toEqual([true, false]);
});

// Each queued send is a moment apart, so the drain takes them in the order they were sent.
const QUEUE_STEP_MS = 1000;

test("two sends queued while the host is away drain into replies that each answer their own send's stamp", async () => {
  await using h = await turnRpgRoom(replies(4));
  const member = await h.root.principalFor((await h.root.actor()).id);
  const invite = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: member.handle } });
  await h.root.services.chat.acceptInvite({ principal: member, inviteId: invite.inviteId });
  const queue = async (content: string): Promise<void> => {
    h.root.clock.advance(QUEUE_STEP_MS);
    const outcome = await h.root.services.chat.send({ principal: member, chatId: h.chatId, content });
    expect(outcome.messages.map(({ role }) => role)).toEqual(["user"]);
  };
  const drain = async (): Promise<void> => {
    expect(await h.root.services.chat.drainDeferredTurns({ hostUserId: h.owner.userId })).toEqual({ ran: 2, dropped: 0 });
    await h.root.settleBackground();
  };

  await queue(`I leap. ${STAMP}`);
  await queue("I walk on.");
  const stampedFirst = await rollNotes(h, drain);
  await queue("I walk on.");
  await queue(`I leap. ${STAMP}`);
  const stampedLast = await rollNotes(h, drain);

  expect({ stampedFirst, stampedLast }).toEqual({ stampedFirst: [true, false], stampedLast: [false, true] });
});

test("a queued send hidden before the drain is told about no roll, not a later send's", async () => {
  await using h = await turnRpgRoom(replies(2));
  const member = await h.root.principalFor((await h.root.actor()).id);
  const invite = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: member.handle } });
  await h.root.services.chat.acceptInvite({ principal: member, inviteId: invite.inviteId });
  for (const content of ["I walk on.", `I leap. ${STAMP}`]) {
    h.root.clock.advance(QUEUE_STEP_MS);
    await h.root.services.chat.send({ principal: member, chatId: h.chatId, content });
  }
  const [plain] = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.filter(({ role }) => role === "user");
  if (plain === undefined) {
    throw new Error("the queued sends wrote no user rows");
  }
  await h.root.services.chat.setMessageHidden({ principal: h.owner, chatId: h.chatId, messageId: plain.id, hidden: true });

  const notes = await rollNotes(h, async () => {
    expect(await h.root.services.chat.drainDeferredTurns({ hostUserId: h.owner.userId })).toEqual({ ran: 2, dropped: 0 });
    await h.root.settleBackground();
  });
  expect(notes).toEqual([false, true]);
});

test("a USER_INPUT regex that strips the stamp leaves nothing for the note to answer", async () => {
  await using h = await turnRpgRoom(replies(1));
  const script = await h.root.services.regex.createScript({
    principal: h.owner,
    input: createRegexScriptSchema.parse({
      name: "Strip dice",
      findRegex: "/\\[dice:[^\\]]*\\]/g",
      replaceString: "",
      targets: ["USER_INPUT"],
      passes: ["save"],
    }),
  });
  await h.root.services.regex.attachGlobal({ principal: h.owner, scriptId: script.id });
  const wire = await newestWire(h, async () => {
    await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: `I leap. ${STAMP}` });
    await h.root.settleBackground();
  });
  expect(wire).toContain("I leap.");
  expect(wire).not.toContain(STAMP);
  expect(wire).not.toContain(ROLL_NOTE);
});

test("a dice stamp quoted as code is not a roll", async () => {
  const roll = PROSE_SLOTS["rpg.reminder.playerRolledDice"].text;
  await using h = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")]);
  const params = { principal: h.owner, chatId: h.chatId };
  const { stamp } = await h.root.services.rpg.rollDice({ ...params, notation: "d20" });
  const wire = await newestWireAfter(h, () => h.root.services.chat.send({ ...params, content: `Rolls look like \`${stamp}\`.` }));
  expect(wire).not.toContain(roll);
});

const GAME_ARMS = [
  { title: "a game that already teaches the choices stands the room's own teach down", cyoa: true, room: true, taught: 1, framedCount: 0 },
  { title: "the game's own teach alone is taught once, unframed", cyoa: true, room: false, taught: 1, framedCount: 0 },
  { title: "a game that does not teach the choices leaves the room's teach standing, framed", cyoa: false, room: true, taught: 1, framedCount: 1 },
  { title: "neither the game nor the room teaches the choices", cyoa: false, room: false, taught: 0, framedCount: 0 },
] as const;

test.for(GAME_ARMS)("$title", async (arm) => {
  await using h = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")]);
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, patch: { cyoa: arm.cyoa } });
  await h.root.services.chat.setOfferChoices({ principal: h.owner, chatId: h.chatId, enabled: arm.room });
  const wire = await newestWire(h, () => send(h));
  expect(occurrences(wire, CHOICES_TEACH)).toBe(arm.taught);
  expect(occurrences(wire, framed(CHOICES_TEACH))).toBe(arm.framedCount);
});

test("a host's rewrite of the teach is the one teach on a game turn that also has the room's knob on", async () => {
  const rewrite = "CHOICES: offer three, in the voice of the scene.";
  const prose: ProseOverrides = { "rpg.reminder.cyoaTeach": { text: rewrite, baseVersion: 1 } };
  await using h = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")], { promptConfig: { ...DEFAULT_PROMPT_CONFIG, prose } });
  await h.root.services.rpg.updateConfig({ principal: h.owner, chatId: h.chatId, patch: { cyoa: true } });
  await h.root.services.chat.setOfferChoices({ principal: h.owner, chatId: h.chatId, enabled: true });
  const wire = await newestWire(h, () => send(h));
  // Both resolutions read the host's rewrite, so the containment check sees a duplicate and the room stands down.
  expect(occurrences(wire, rewrite)).toBe(1);
  expect(occurrences(wire, CHOICES_TEACH)).toBe(0);
});

test("a game's state block is accounted under its own budget source and reaches the model, and a plain chat has none", async () => {
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")]);
  const preview = await game.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: game.owner, chatId: game.chatId });
  const state = preview.budget.sources.find((source) => source.source === "game-state");
  expect(state?.tokens).toBeGreaterThan(0);
  // The wire stubs a stored card, so the block's own opening line is the needle that survives to the provider.
  const opening = state?.text.split("\n")[0] ?? "";
  expect(opening).not.toBe("");
  const wire = await newestWire(game, () => send(game));
  expect(wire).toContain(opening);

  await using plain = await textRoom([]);
  const plainPreview = await plain.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: plain.owner, chatId: plain.chatId });
  expect(nonEmpty(plainPreview.budget.sources).some((source) => source.source === "game-state")).toBe(false);
});

// The game-state note and a preset's tail-prefill assistant both claim the depth-0 slot, and only one row can
// end the array. The continuation row owns the tail — the model needs an assistant row to continue, and the
// vendor accepts the fixed order unchanged (a system note above a `prefix` continue row: continuation 3/3,
// seed steering undamaged, `docs/law/deepseek-api-surface.md`). Red-proof: drop the tail tie-break from
// `spliceOrder` (`assembly/injections.ts`) and the note merges last, the array ends on the note, and the
// first assertion fails on both role and stamp.
test("the game-state note is taught ABOVE a tail-prefill assistant, leaving the model a row to continue", async () => {
  // The cheap game's DEDICATED post-commit tool round is the plan's second reply; the assertions read the
  // narrator request, which is what the splice ordering acts on.
  await using game = await turnRpgRoom(
    [(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("", "Registered observatory")],
    {},
    "cheap",
  );
  // The capability half: a row that continues a trailing assistant and carries mid-conversation system rows.
  await bindPrefillRefusedBesideTools(game);
  const tailOpen = "The keeper's hand stops halfway to the bell.";
  await game.root.services.chat.setChatInjection({
    principal: game.owner,
    chatId: game.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: tailOpen,
  });
  const preview = await game.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: game.owner, chatId: game.chatId });
  const stateOpening = preview.budget.sources.find((source) => source.source === "game-state")?.text.split("\n")[0] ?? "";
  expect(stateOpening).not.toBe("");
  const messages = inputMessages((await wireOf(game, () => send(game))).bodies[0]);
  // The whole chain in the last row: the preset's own text, assistant-role, and stamped to continue.
  expect(messages.at(-1)).toMatchObject({ role: "assistant", prefix: true });
  expect(JSON.stringify(messages.at(-1))).toContain(tailOpen);
  // And the note is still taught — above the tail, not behind it.
  expect(messages.slice(0, -1).some((row) => JSON.stringify(row).includes(stateOpening))).toBe(true);

  // Positive control: with no prefill row authored, the note keeps the tail slot it holds today; the
  // tie-break is conditional on the continuation row, not a blanket reorder.
  await using plain = await turnRpgRoom(
    [(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("", "Registered observatory")],
    {},
    "cheap",
  );
  const plainMessages = inputMessages((await wireOf(plain, () => send(plain))).bodies[0]);
  expect(JSON.stringify(plainMessages.at(-1))).toContain(stateOpening);
});

/** Binds the room's chat task to a custom row that takes tools and continues a trailing assistant row, on routes
 *  that state no `prefillWithTools`, so they keep the OpenAI-shaped default: the stamp is refused beside tools. */
async function bindPrefillRefusedBesideTools(h: ChatRoot): Promise<void> {
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
      },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

// The other half of the prefill verdict: on a route whose `prefillWithTools` is `refused` (the OpenAI-shaped
// default), TOOLS stand a tail prefill down — the turn route answers its prefill with not-honored and the notice.
// The authored row still rides, normalized to a plain message; the CONTINUATION intent drops, and the author is
// told — the same no-silent-vanish ruling as `prefill_reasoning_dropped`. A plain send is no Continue, so the notice is
// the authored prefill's own and never the Continue verb's.
test("a folded turn that carries tools stands the tail prefill down and says so", async () => {
  // Folded mode: the terminal state tools ride the narrator request, which is the suppression condition.
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")]);
  const prefillRow = await game.root.services.connection.create({
    principal: game.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
      },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
      ],
    },
  });
  await game.caller.connection.setBinding({ task: "chat", connectionId: prefillRow.id });
  await game.root.services.chat.setChatInjection({
    principal: game.owner,
    chatId: game.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });
  const adjustments: string[] = [];
  const unsubscribe = game.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === game.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      adjustments.push(event.adjustment);
    }
  });
  try {
    const { bodies } = await wireOf(game, () => send(game));
    await game.root.settleBackground();
    // The row itself still rides the request, un-stamped: the tools get the turn end, the words get heard.
    const messages = inputMessages(bodies[0]);
    expect(nonEmpty(messages).some((row) => JSON.stringify(row).includes("prefix"))).toBe(false);
  } finally {
    unsubscribe();
  }
  expect(adjustments).toContain(WARNING_CODE.tailPrefillSuppressedByTools);
  expect(adjustments).not.toContain(WARNING_CODE.prefillSuppressedByTools);

  // Positive control: the SAME room in cheap mode honors the prefill (the case above) and carries no notice —
  // the suppression is made of tools on the turn, not of the game mode's name.
  const cheapAdjustments: string[] = [];
  // The preset states the authored chain of thought (`params.reasoningSeed`): the domain forwards it to the
  // transport, which stamps it on the continue row the tail injection produces. Seed-marked text is the
  // needle; it rides only if the whole preset→pipeline→bridge→transport hop holds.
  const seedPreset = {
    ...DEFAULT_PROMPT_CONFIG,
    params: { ...DEFAULT_PROMPT_CONFIG.params, reasoningSeed: "SEED-MARKER the sky is blue, so the answer is short." },
  };
  await using cheap = await turnRpgRoom(
    [(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("", "Registered observatory")],
    { promptConfig: seedPreset },
    "cheap",
  );
  const cheapRow = await cheap.root.services.connection.create({
    principal: cheap.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
        // A seed has a chain of thought to seed only on a model that reasons (D68).
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"] },
      },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
      ],
    },
  });
  await cheap.caller.connection.setBinding({ task: "chat", connectionId: cheapRow.id });
  await cheap.root.services.chat.setChatInjection({
    principal: cheap.owner,
    chatId: cheap.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });
  const cheapUnsubscribe = cheap.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === cheap.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      cheapAdjustments.push(event.adjustment);
    }
  });
  try {
    const { bodies } = await wireOf(cheap, () => send(cheap));
    await cheap.root.settleBackground();
    // The seed rode the request: the continue row carries it and the stamped thinking is the model's own.
    const rows = JSON.stringify(inputMessages(bodies[0]));
    expect(rows).toContain("SEED-MARKER the sky is blue, so the answer is short.");
    expect(rows).toContain('"prefix":true');
    expect(cheapAdjustments).not.toContain(WARNING_CODE.tailPrefillSuppressedByTools);
    expect(cheapAdjustments).not.toContain(WARNING_CODE.prefillSuppressedByTools);
  } finally {
    cheapUnsubscribe();
  }
});

// A Continue whose tools stand its row down is told so with the Continue's own notice: the row rides unstamped, the
// model writes a new reply, and the user learns why. No authored prefill is involved, so nothing else would say it.
test("a folded Continue that carries tools stands its row down and raises the Continue's notice", async () => {
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("He rings it twice.")]);
  await bindPrefillRefusedBesideTools(game);
  const sent = await game.root.services.chat.send({ principal: game.owner, chatId: game.chatId, content: "hi" });
  await game.root.settleBackground();
  const reply = sent.messages.findLast((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the send wrote no reply to continue");
  }
  const adjustments: string[] = [];
  const unsubscribe = game.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === game.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      adjustments.push(event.adjustment);
    }
  });
  try {
    const { bodies } = await wireOf(game, () => game.root.services.chat.continueTurn({ principal: game.owner, chatId: game.chatId, messageId: reply.id }));
    await game.root.settleBackground();
    // The tools rode the Continue's request, and its trailing row went unstamped.
    expect(Array.isArray(toolsOf(bodies[0]))).toBe(true);
    expect(JSON.stringify(inputMessages(bodies[0]))).not.toContain('"prefix":true');
  } finally {
    unsubscribe();
  }
  expect(adjustments).toContain(WARNING_CODE.prefillSuppressedByTools);
  expect(adjustments).not.toContain(WARNING_CODE.tailPrefillSuppressedByTools);
});

// A Continue in a room whose prompt also ends on an authored prefill raises the Continue's notice alone: the turn the
// user took is the Continue, so the authored prefill's notice, which names no action, would say the same stand-down twice.
test("a folded Continue over an authored tail prefill raises the Continue's notice and not the prefill's", async () => {
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("He rings it twice.")]);
  await bindPrefillRefusedBesideTools(game);
  const sent = await game.root.services.chat.send({ principal: game.owner, chatId: game.chatId, content: "hi" });
  await game.root.settleBackground();
  const reply = sent.messages.findLast((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the send wrote no reply to continue");
  }
  await game.root.services.chat.setChatInjection({
    principal: game.owner,
    chatId: game.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });
  const adjustments: string[] = [];
  const unsubscribe = game.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === game.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      adjustments.push(event.adjustment);
    }
  });
  try {
    const { bodies } = await wireOf(game, () => game.root.services.chat.continueTurn({ principal: game.owner, chatId: game.chatId, messageId: reply.id }));
    await game.root.settleBackground();
    // The premise: the authored prefill rode the Continue's request beside its tools.
    expect(JSON.stringify(inputMessages(bodies[0]))).toContain("The keeper's hand stops halfway to the bell.");
    expect(Array.isArray(toolsOf(bodies[0]))).toBe(true);
  } finally {
    unsubscribe();
  }
  expect(adjustments).toContain(WARNING_CODE.prefillSuppressedByTools);
  expect(adjustments).not.toContain(WARNING_CODE.tailPrefillSuppressedByTools);
});

// The stand-down is the route's answer, not a rule of its own: a custom row that declares its route honors a
// prefill beside tools keeps the stamped continue row on a tool-carrying turn and raises no notice. Data alone
// decides, so a custom connection reaches the honored arm with no code naming it.
test("a folded turn on a route that declares a prefill honored beside tools keeps the continue row and says nothing", async () => {
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods.")]);
  const honoredRow = await game.root.services.connection.create({
    principal: game.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
      },
      server: { detectServer: false },
      routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag", prefillWithTools: "honored" } }],
    },
  });
  await game.caller.connection.setBinding({ task: "chat", connectionId: honoredRow.id });
  await game.root.services.chat.setChatInjection({
    principal: game.owner,
    chatId: game.chatId,
    position: "in_chat",
    depth: 0,
    role: "assistant",
    content: "The keeper's hand stops halfway to the bell.",
  });
  const adjustments: string[] = [];
  const unsubscribe = game.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
    if (event.type === "warning" && event.chatId === game.chatId && event.code === SETTINGS_ADJUSTED_CODE) {
      adjustments.push(event.adjustment);
    }
  });
  try {
    const { bodies } = await wireOf(game, () => send(game));
    await game.root.settleBackground();
    // The tools rode this very request, so the honored stamp is not the toolless arm.
    expect(Array.isArray(toolsOf(bodies[0]))).toBe(true);
    expect(JSON.stringify(inputMessages(bodies[0]))).toContain('"prefix":true');
  } finally {
    unsubscribe();
  }
  expect(adjustments).not.toContain(WARNING_CODE.tailPrefillSuppressedByTools);
  expect(adjustments).not.toContain(WARNING_CODE.prefillSuppressedByTools);
});

/** Binds the room's chat task to a custom row whose model states a tool capability and whose route declares no tool
 *  carriage: a model that calls tools on a route that cannot carry them. */
async function bindUncarriedToolsRow(h: ChatRoot): Promise<void> {
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        turns: { assistantPrefill: true, midConversationSystem: true, historySystemRows: true },
      },
      server: { detectServer: false },
      routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { toolCarriage: "none" } }],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
}

// A model that calls tools is not a route that carries them: on the no-carriage row the folded turn sends no tools
// array, though its model states a tool capability.
test("a folded turn on a route that declares no tool carriage sends no tools, though the model calls them", async () => {
  await using game = await turnRpgRoom([(): Response => turnRpgReply("The keeper nods."), (): Response => turnRpgReply("The keeper nods.")]);
  // Positive control: on the shipped tools row the same folded room sends the tools array.
  const carried = await wireOf(game, () => send(game));
  await game.root.settleBackground();
  expect(Array.isArray(toolsOf(carried.bodies[0]))).toBe(true);
  await bindUncarriedToolsRow(game);
  const { bodies } = await wireOf(game, () => send(game));
  await game.root.settleBackground();
  expect(toolsOf(bodies[0])).toBeUndefined();
});

// A stored tool exchange replays only where the route carries tools. On the no-carriage row nothing replays, so the
// react reply is plain prose that merges with the assistant reply after it, as any two same-role rows do; a turn that
// read the model's tool capability would hold the tool row apart for a replay the route cannot send.
test("on a route that declares no tool carriage a stored tool exchange replays as prose and merges with its neighbour", async () => {
  await using h = await turnToolsRoom([
    (): Response =>
      coreSse([
        coreFrame({
          choices: [
            {
              delta: {
                ["tool_calls"]: [
                  {
                    index: 0,
                    id: "react-replayed",
                    type: "function",
                    function: { name: CHAT_REACT_TOOL_NAME, arguments: JSON.stringify(reactToolArgsSchema.parse({ character: "Aria", emoji: "👍" })) },
                  },
                ],
              },
            },
          ],
        }),
        terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 4, completionTokens: 2 } }),
      ]),
    (): Response => coreProse("Reacted."),
    (): Response => coreProse("The second word."),
    (): Response => coreProse("The third word."),
  ]);
  await h.root.services.chat.setReactionsEnabled({ principal: h.owner, chatId: h.chatId, enabled: true });
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: true });
  await h.root.services.chat.commitMessage({ principal: h.owner, chatId: h.chatId, content: "Something to react to." });
  const reacted = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  // The stored reply holds an executed tool exchange the history could replay.
  expect(reacted.messages[0]?.toolCalls.map(({ toolCallId, isError }) => ({ toolCallId, isError }))).toEqual([
    { toolCallId: "react-replayed", isError: false },
  ]);
  await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  await bindUncarriedToolsRow(h);
  // The prompt preview reads the same route fact: each stored reply keeps its own row, and the wire makes them one turn.
  const trace = await h.root.services.chat.getShapeTrace({ principal: h.owner, chatId: h.chatId, signal: new AbortController().signal });
  expect(trace.rows.filter((row) => row.role === "assistant")).toHaveLength(2);
  const warnings: string[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        warnings.push(event.code);
      }
    }),
  );
  const { bodies } = await wireOf(h, () => h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId }));
  // The react tool was gathered for the turn, and the route's own answer drops it with the room told.
  expect(warnings).toContain(TOOLS_UNSUPPORTED);
  const assistants = inputMessages(bodies[0]).flatMap((row) =>
    row !== null && typeof row === "object" && !Array.isArray(row) && row["role"] === "assistant" ? [JSON.stringify(row)] : [],
  );
  expect(toolsOf(bodies[0])).toBeUndefined();
  expect(assistants.join("")).not.toContain("tool_calls");
  // One delivered assistant row carries both replies.
  expect(assistants.filter((row) => row.includes("Reacted.") && row.includes("The second word."))).toHaveLength(1);
});

/** The `tools` field of one provider request body, absent when the body states none. */
function toolsOf(body: JsonValue | undefined): JsonValue | undefined {
  return body !== null && typeof body === "object" && !Array.isArray(body) ? body["tools"] : undefined;
}

/** The tool declarations the act's newest provider request carried, one serialized declaration each. */
async function declaredTools(h: ChatRoot, act: () => Promise<unknown>): Promise<readonly string[]> {
  const { newest: body } = await wireOf(h, act);
  const tools = toolsOf(body);
  return Array.isArray(tools) ? tools.map((tool) => JSON.stringify(tool)) : [];
}

const REACT_ARMS = [
  { title: "the host's opt-in carries into a room that never chose", host: { charactersCanReact: true }, attached: true },
  { title: "the room's choice wins over the host's opt-in", host: { charactersCanReact: true }, room: { charactersCanReact: false }, attached: false },
  { title: "the room's opt-in attaches it over a host default of off", host: {}, room: { charactersCanReact: true }, attached: true },
  { title: "no opt-in anywhere attaches nothing", host: {}, attached: false },
  { title: "the room's reaction plane off outranks the opt-in", host: { charactersCanReact: true }, room: { reactionsEnabled: false }, attached: false },
  { title: "the host's reaction plane off carries into a room that never chose", host: { charactersCanReact: true, reactionsEnabled: false }, attached: false },
  {
    title: "the room's plane on restores it over a host plane of off",
    host: { charactersCanReact: true, reactionsEnabled: false },
    room: { reactionsEnabled: true },
    attached: true,
  },
] as const;

test.for(REACT_ARMS)("the react tool: $title", async (arm) => {
  await using h = await turnToolsRoom([(): Response => coreProse("ok")]);
  await h.caller.settings.updateUserSettingsSection({ section: "chat", patch: arm.host });
  const room: { readonly charactersCanReact?: boolean; readonly reactionsEnabled?: boolean } = "room" in arm ? arm.room : {};
  if (room.charactersCanReact !== undefined) {
    await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: room.charactersCanReact });
  }
  if (room.reactionsEnabled !== undefined) {
    await h.root.services.chat.setReactionsEnabled({ principal: h.owner, chatId: h.chatId, enabled: room.reactionsEnabled });
  }
  const declared = (await declaredTools(h, () => send(h))).some((tool) => tool.includes(CHAT_REACT_TOOL_NAME));
  expect(declared).toBe(arm.attached);
});

test("two contributions that emit the identical injection reach the model once", async () => {
  // The host's frame turns the choices teach into exactly the note the reaction attribution writes for a reaction
  // to a line reading the same words: two contributions, one placement, one content.
  const line = "hello there";
  const note = reactionNote(REACTION_ANONYMOUS_REACTOR, "👍", REACTION_WHOLE_MESSAGE_TARGET, line);
  const prose: ProseOverrides = {
    "rpg.reminder.cyoaTeach": { text: line, baseVersion: 1 },
    "chat.teach.choicesFrame": { text: reactionNote(REACTION_ANONYMOUS_REACTOR, "👍", REACTION_WHOLE_MESSAGE_TARGET, "{{teach}}"), baseVersion: 1 },
  };
  await using h = await textRoom(["ok", "ok"], { promptConfig: { ...DEFAULT_PROMPT_CONFIG, prose } });
  const said = (await h.root.services.chat.commitMessage({ principal: h.owner, chatId: h.chatId, content: line })).messages[0];
  if (said === undefined) {
    throw new Error("commitMessage returned no row");
  }
  await h.root.services.chat.toggleReaction({ principal: h.owner, chatId: h.chatId, variantId: said.selectedVariantId, emoji: "👍" });

  // Positive control: the reaction alone teaches the note once, so the doubled case below is a collision and not a miss.
  expect(occurrences(await newestWire(h, () => send(h)), note)).toBe(1);

  await h.root.services.chat.setOfferChoices({ principal: h.owner, chatId: h.chatId, enabled: true });
  expect(occurrences(await newestWire(h, () => send(h)), note)).toBe(1);
});

test("two identical host-authored injections both reach the model; only contributions are collapsed", async () => {
  await using h = await textRoom(["ok"]);
  const line = "SAY IT TWICE";
  for (const order of [0, 1]) {
    await h.root.services.chat.setChatInjection({ principal: h.owner, chatId: h.chatId, position: "in_chat", depth: 0, role: "system", content: line, order });
  }
  expect(occurrences(await newestWire(h, () => send(h)), line)).toBe(2);
});
