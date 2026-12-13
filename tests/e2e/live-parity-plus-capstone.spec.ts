// E2E (#26 CAPSTONE): the exhaustive full-system proof for the parity-plus FEATURE WAVES P3–P6 (D110) —
// deception/omniscience, immersive HTML cards, CYOA + plot + the wand, each proven FE = BE = DB against the
// real running stack. The rpg-lite DATA planes + the hand-plane backbone are proven in rpg-lite-loop.spec.ts
// (SPEC 1–8); THIS file owns the four NEW dramatic capabilities that landed with D110.
//
// THE DETERMINISM POSTURE (why these don't fire a live 8B for the content): the P3/P4/P5 grammars (`<lie …/>`,
// `:::card`, `:::choices`) are model-EMITTED in production, but an 8B emits them unreliably (honest-arms
// ceiling, plan-for-small-hardware) — so proving the RENDER + REVEAL + STRIP + STEER SEAMS on a flaky emission
// would be a flaky test of the wrong thing. Instead each capstone plants the exact grammar in a REAL canon row
// via `chat.editMessage` (a genuine durable body the reveal/render/tokenize seams read the same as a model's),
// OR seeds the snapshot plane via the hand door (`editSnapshot`) — the seam under test is the SERVER STRIP /
// HOST REVEAL / CLIENT TOKENIZE / STEER RESOLVE, not the 8B's grammar compliance. The wand steer proves LIVE
// state reached the prompt via `previewAssembly` (the real gather→build, no generation). Where a live model
// turn IS the point (the loop), that lives in rpg-lite-loop.spec.ts.
//
// OPT-IN (`@live`): these ride the same @live gate as the loop (they share the seed harness + the coherent-route
// pin + the WIRE_CAPTURE stack). Run with:  E2E_LIVE=1 pnpm e2e live-parity-plus-capstone.spec.ts
//
// SECURITY NOTE (P3 member-strip): the SERVER-STRIP of hidden bytes from a MEMBER's payload is the security-
// critical invariant (§3.6). It cannot be driven at THIS layer — the e2e stack runs single-user AUTH_MODE, so
// the only principal is the HOST, and there is no member view to read a stripped payload from. The member-strip
// is exhaustively unit/domain-tested (member-visibility.ts + read.int + content-classes.contract). The capstone
// proves the HOST side end-to-end (the lie is in host canon + the reveal eye parses it) and the reasoning-strip
// WIRING (deception-active flips the game verdict) — see the report for the precise boundary.

import { characterHandleSchema } from "@orb/contracts/character";
import { CARD_FRAME_ROUTE, cardFrameMintResponseSchema } from "@orb/contracts/chat";
import { buildCardFrameCsp } from "@orb/kit/card-frame";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { CharacterHandle, CharacterId, ChatId, MessageId } from "@orb/kit/ids";
import { revealActionName } from "@orb/ui/lib";
import type { Page, Response } from "@playwright/test";
import { RPG_CONTEXT_TAB_LABELS } from "#client/features/rpg/lib/rpg-names.ts";
import { contextToggleLabel } from "#client/lib/context-toggle-label.ts";
import { GAME_STRIP_LABEL } from "#client/lib/registry-contracts.ts";
import { IMMERSIVE_CARD_LABELS } from "../../packages/ui/src/content/immersive-card/control-labels.ts";
import { assistantRows, messageRow, openContextTab, openNewestChat, witnessTurn } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { CASE_LIVE_LOOP_MS, CASE_LIVE_TURN_MS, CASE_STREAM_MS, WAIT_ROUND_TRIP_MS, WAIT_SHORT_MS, WAIT_SURFACE_MS } from "./support/timeouts.ts";
import {
  activateTurnPreset,
  createLiteGame,
  deleteChat,
  editMessage,
  editSnapshot,
  fetchDebugErrors,
  getConfigView,
  getTrackerView,
  listCanon,
  mintFreshCharacter,
  pinChatToLocalEngine,
  removeCharacter,
  requireWireCaptures,
  restoreChatBinding,
  revealHidden,
  sendGameSteerTurn,
  setFeatureKnobs,
  startChat,
  wireMessagesText,
} from "./support/trpc.ts";

const GM_NAME = "Thornwick";
const GM_GREETING = "The lantern gutters as you step into the Rusted Gate tavern.";

/** Seed a fresh lite game on a virgin chat with a spec-owned character, with `chat` bound to the harness's
 *  local-engine connection — the WRITE-CAPABLE pick the lite loop needs (globalSetup already binds it;
 *  seedGame re-binds + restores so the spec is isolated on the shared single-user rows). Returns the ids +
 *  a cleanup handle (deletes the chat, removes the character AND restores the prior binding). The chat is
 *  deleted explicitly: removing a character cascades its seat, never the chat row. A UNIQUE card handle per
 *  spec keeps serial specs from colliding on the shared dev DB. */
async function seedGame(
  handle: CharacterHandle,
): Promise<{ readonly chatId: ChatId; readonly characterId: CharacterId; readonly cleanup: () => Promise<void> }> {
  const priorChatBinding = await pinChatToLocalEngine();
  const characterId = await mintFreshCharacter(handle, GM_NAME, GM_GREETING);
  const chatId = await startChat([characterId]);
  await createLiteGame(chatId);
  const cleanup = async (): Promise<void> => {
    await deleteChat(chatId);
    await removeCharacter(characterId);
    await restoreChatBinding(priorChatBinding);
  };
  return { chatId, characterId, cleanup };
}

/** Open the CONTEXT panel on a GAME chat and land on its takeover (a game chat renders a "Game state" rail —
 *  a TOOLBAR since #112, not a tablist — instead of the shared "Detail" strip; `rpg.status` is the defaultTab
 *  so the Status body lands without a click). Idempotent. */
async function openGamePanel(page: Page): Promise<void> {
  const show = page.getByRole("button", { name: contextToggleLabel(true) });
  if ((await show.count()) > 0) {
    await show.first().click();
  }
  await expect(page.getByRole("toolbar", { name: GAME_STRIP_LABEL })).toBeVisible({ timeout: WAIT_SURFACE_MS });
}

/** The greeting assistant row id (the durable row `startChat` seeded) — the deterministic edit target for the
 *  planted P3/P4/P5 content. A lite game's greeting is the first + only assistant row until a live turn runs. */
async function greetingRowId(chatId: ChatId): Promise<MessageId> {
  const canon = await listCanon(chatId);
  const assistant = canon.find((m) => m.role === "assistant");
  if (assistant === undefined) {
    throw new Error(`e2e: chat ${chatId} has no greeting assistant row to edit`);
  }
  return assistant.id;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// P3 — DECEPTION / OMNISCIENCE: a `<lie …/>` planted in a real assistant body is (a) parsed by the HOST reveal
// eye (`rpg.revealHidden` — the truth the host sees + the standing-lie inventory), (b) surfaced on the FE Veiled
// ledger, and (c) enabling deception flips the game DECEPTION-ACTIVE (the config verdict that drives the member
// reasoning-strip). The member-payload strip is a single-user-unreachable wire layer (see the file header +
// report) — proven at the unit/domain layer; here we prove the whole HOST plane + the deception-active gate.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const LIE_TAG = '<lie character="Thornwick" type="identity" truth="he is the smuggler the guards seek" reason="to keep the party from turning him in"/>';

test("P3 deception: a planted lie is host-revealed (eye + standing-lie inventory) and enabling deception is BE-active", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p3"));
  try {
    // ── BE: enabling deception makes the game DECEPTION-ACTIVE. `getConfigView` is the host-truth read the
    // teaching + the reasoning-strip both derive from — off by default, on after the toggle. ──
    expect((await getConfigView(chatId)).deception).toBe(false);
    await setFeatureKnobs(chatId, { deception: true, hiddenContentReveal: true });
    expect((await getConfigView(chatId)).deception).toBe(true);

    // ── DB/BE: plant the lie in the greeting assistant row (a real durable canon body — the reveal derives
    // from stored bodies, so an edited body reads exactly as a model-emitted one would). The host reveal eye
    // parses the span + builds the standing-lie inventory. ──
    const greeting = await greetingRowId(chatId);
    await editMessage(chatId, greeting, `The old man smiles warmly. "Just a traveller, friends." ${LIE_TAG}`);

    const reveal = await revealHidden(chatId);
    // The per-message eye: the lie span parsed with its labelled fields (character/type/truth/reason).
    const revealedForRow = reveal.messages.find((m) => m.messageId === greeting);
    expect(revealedForRow).toBeDefined();
    const lieSpan = revealedForRow?.spans.find((s) => s.tag === "lie");
    expect(lieSpan).toBeDefined();
    const truthField = lieSpan?.fields.find((f) => f.key === "truth");
    expect(truthField?.value).toBe("he is the smuggler the guards seek");
    // The standing-lie inventory groups it under the lying character.
    const thornwickLies = reveal.standingLies.flatMap((g) => g.lies).filter((l) => l.character === "Thornwick");
    expect(thornwickLies.some((l) => l.truth === "he is the smuggler the guards seek")).toBe(true);

    // ── FE: the Status tab's Veiled ledger (rpg-veiled-section, wired to rpg.revealHidden, host-only) renders
    // the same server-truth — the host CAN see the deception on the panel. The truth string is the comparand. ──
    await openNewestChat(page);
    await openGamePanel(page);
    await openContextTab(page, RPG_CONTEXT_TAB_LABELS.status);
    // The truth sits behind its reveal gate, out of the DOM until the host asks for it.
    const veiled = page.locator('[data-slot="rpg-veiled-section"]');
    await expect(veiled).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(veiled).not.toContainText("he is the smuggler the guards seek");
    await veiled.getByRole("button", { name: revealActionName("the truth for Thornwick") }).click();
    await expect(veiled).toContainText("he is the smuggler the guards seek", { timeout: WAIT_SURFACE_MS });

    // ── The trust-boundary floor (host side): the lie bytes ride the HOST's own canon read verbatim (the host
    // reads hidden — a member never would). The RENDER filter hides the raw tag from the host transcript prose,
    // but the reveal eye above is the host's window. No error ring from any of the above. ──
    const canon = await listCanon(chatId);
    expect(canon.find((m) => m.id === greeting)?.content).toContain("truth=");
    expect(await fetchDebugErrors()).toEqual([]);
  } finally {
    await cleanup();
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// P4 — IMMERSIVE HTML: a `:::card` fence planted in a real assistant body settles as the routed ImmersiveCard under
// the D294 grant (its own document and policy, the authored markup inside that document), the lifecycle chrome works
// (collapsed → expand → view-raw shows the exact source), the Scene tab's card archive lists it, and the raw HTML
// never leaks into the main transcript DOM. A refused mint is a separate case: the card stays on the srcdoc floor.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const CARD_TITLE = "Zandik's letter";
const CARD_MARKER = "MEET·ME·AT·THE·DOCKS·CAPSTONE";
const CARD_FENCE = `:::card title="${CARD_TITLE}"\n<p>${CARD_MARKER}</p>\n:::`;
const CARD_FRAME_SELECTOR = '[data-slot="sandbox-frame"]';
const MINT_REFUSED_STATUS = HTTP_STATUS.serviceUnavailable;
// The reviewed sandbox grants, spelled out on purpose: they are the contract under test, so a widened production
// constant must fail here rather than flow into both the expectation and the frame.
const ROUTED_SANDBOX_GRANT = "allow-scripts";
const FLOOR_SANDBOX_GRANT = "";

const isCardFrameMint = (response: Response): boolean => response.request().method() === "POST" && new URL(response.url()).pathname === CARD_FRAME_ROUTE;
const isCardFrameDocument = (response: Response): boolean =>
  response.request().method() === "GET" && new URL(response.url()).pathname.startsWith(`${CARD_FRAME_ROUTE}/`);

test("P4 immersive HTML: a planted :::card settles routed under the D294 grant, view-raw shows source, archive lists it, no DOM leak", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p4"));
  try {
    // BE: the card teaching knob is on by default (getConfigView truth); the render is toggle-independent, so
    // we assert the default and move on (a stored card renders regardless of a later toggle-off).
    expect((await getConfigView(chatId)).immersiveHtml).toBe(true);

    // DB/BE: plant the card fence in the greeting row. The client tokenizes stored bodies into content blocks,
    // so an `html-card` block lands from this edit exactly as from a model emission.
    const greeting = await greetingRowId(chatId);
    await editMessage(chatId, greeting, `The old man slides a folded paper across the table.\n${CARD_FENCE}`);

    // Every answer, not the first: a theme that settles after the first paint changes the mint body, and that re-mints.
    const mints: Response[] = [];
    const frameDocuments: Response[] = [];
    page.on("response", (response) => {
      if (isCardFrameMint(response)) {
        mints.push(response);
      } else if (isCardFrameDocument(response)) {
        frameDocuments.push(response);
      }
    });
    await openNewestChat(page);

    // ── FE: the ImmersiveCard chrome renders (the tierB lifecycle) — title band present, sandboxed body. ──
    const card = page.locator('[data-slot="immersive-card"]').first();
    await expect(card).toBeVisible({ timeout: WAIT_ROUND_TRIP_MS });
    await expect(card.locator('[data-slot="immersive-card-title"]')).toContainText(CARD_TITLE);

    // The srcdoc floor paints first, so the frame's attributes prove nothing until delivery settles: read the frame
    // once it is routed, then the mint that named its document, then that document's own response.
    const iframe = card.locator(CARD_FRAME_SELECTOR);
    await expect(iframe).toHaveAttribute("data-delivery", "routed", { timeout: WAIT_ROUND_TRIP_MS });
    await expect(iframe).toHaveAttribute("sandbox", ROUTED_SANDBOX_GRANT);
    const src = await iframe.getAttribute("src");
    const answered = await Promise.all(
      mints.filter((response) => response.ok()).map(async (response) => cardFrameMintResponseSchema.parse(await response.json())),
    );
    const minted = answered.find((answer) => answer.url === src);
    if (minted === undefined) {
      throw new Error(`the routed frame names ${String(src)}, which no mint answered`);
    }
    expect(minted.granted.interactive).toBe(true);
    const documentOf = (): Response | undefined => frameDocuments.find((response) => new URL(response.url()).pathname === src);
    await expect.poll(() => documentOf()?.status(), { timeout: WAIT_ROUND_TRIP_MS }).toBe(200);
    const servedPolicy = documentOf()?.headers()["content-security-policy"];
    expect(servedPolicy).toBe(
      buildCardFrameCsp({ allowExternalMedia: minted.granted.externalMedia, allowInlineData: minted.granted.inlineData }, "document", "interactive"),
    );
    expect(servedPolicy?.split("; ")).toContain(`sandbox ${ROUTED_SANDBOX_GRANT}`);
    await expect(card.frameLocator(CARD_FRAME_SELECTOR).getByText(CARD_MARKER)).toBeVisible();
    // The raw fence/HTML never leaked into the card chrome's own text content (it's inside the iframe document).
    await expect(card).not.toContainText(":::card");
    await expect(card).not.toContainText("<p>");

    // ── LIFECYCLE: view-raw toggles the exact stored source into a code echo (the "read the code" arm). ──
    await card.getByRole("button", { name: IMMERSIVE_CARD_LABELS.rawSource }).click();
    const raw = card.locator('[data-slot="immersive-card-raw"]');
    await expect(raw).toBeVisible({ timeout: WAIT_SHORT_MS });
    await expect(raw).toContainText(CARD_MARKER);
    // Toggle back to rendered (the button label flips to "Show rendered card").
    await card.getByRole("button", { name: IMMERSIVE_CARD_LABELS.renderedCard }).click();
    await expect(raw).toBeHidden({ timeout: WAIT_SHORT_MS });

    // EXPAND: the lightbox opens at full size, labelled by the card title (§4.7).
    await card.getByRole("button", { name: IMMERSIVE_CARD_LABELS.fullscreen }).click();
    await expect(page.locator('[data-slot="immersive-card-lightbox-body"]')).toBeVisible({ timeout: WAIT_SHORT_MS });
    await page.keyboard.press("Escape");

    // ── FE (Scene archive): the Scene tab lists the card by title (rpg-card-archive — the visible-transcript
    // card list, newest first). The card is discoverable from the game panel, not just inline. ──
    await openGamePanel(page);
    await openContextTab(page, RPG_CONTEXT_TAB_LABELS.scene);
    const archive = page.locator('[data-slot="rpg-card-archive"]');
    await expect(archive).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(archive).toContainText(CARD_TITLE);

    expect(await fetchDebugErrors()).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("P4 immersive HTML: a refused mint leaves the card on the script-dead srcdoc floor with its authored bytes", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p4-floor"));
  try {
    await editMessage(chatId, await greetingRowId(chatId), `The old man slides a folded paper across the table.\n${CARD_FENCE}`);
    await page.route(`**${CARD_FRAME_ROUTE}`, (route) => route.fulfill({ status: MINT_REFUSED_STATUS }));
    const [refused] = await Promise.all([page.waitForResponse(isCardFrameMint, { timeout: WAIT_ROUND_TRIP_MS }), openNewestChat(page)]);
    expect(refused.status()).toBe(MINT_REFUSED_STATUS);

    const iframe = page.locator('[data-slot="immersive-card"]').first().locator(CARD_FRAME_SELECTOR);
    await expect(iframe).toHaveAttribute("data-delivery", "srcdoc");
    await expect(iframe).toHaveAttribute("sandbox", FLOOR_SANDBOX_GRANT);
    await expect(iframe).not.toHaveAttribute("src");
    // A floor document runs no script, so its bytes are read off the attribute that carries them.
    await expect(iframe).toHaveAttribute("srcdoc", new RegExp(CARD_MARKER, "u"));
  } finally {
    await cleanup();
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// P5 — CYOA + PLOT + WAND: (a) a `:::choices` fence renders clickable buttons and clicking one SENDS that text as
// the user's turn (a reply starts); (b) the snapshot-resident plot plane advances + is swipe-consistent (a
// second read is byte-identical — clone-forward, no base mutation) + the act rail renders it; (c) the wand Plot
// submenu steer resolves LIVE off `{{rpgSceneState}}` (previewAssembly with `gameSteer` carries the seeded state
// into the assembled prompt). Config: cyoa default OFF (we flip it), plot default ON.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHOICE_OPTION = "Draw your blade and demand answers";
const CHOICES_FENCE = `The tension breaks.\n:::choices\n1. ${CHOICE_OPTION}\n2. Slip quietly out the back\n3. Buy the stranger a drink\n:::`;

test("P5 CYOA: a planted :::choices renders clickable buttons and clicking one sends it as the user's turn", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_LIVE_LOOP_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p5-cyoa"));
  try {
    // BE: cyoa defaults OFF; flip it on (the standing-mode knob). The render is toggle-independent — a stored
    // choices fence renders regardless — but the flip proves the knob is real (config truth).
    const defaults = await getConfigView(chatId);
    expect(defaults.cyoa).toBe(false);
    expect(defaults.cyoaChoiceBehavior).toBe("compose");
    // `compose` only fills the draft; this case proves the immediate send, so it selects that behavior.
    await setFeatureKnobs(chatId, { cyoa: true, cyoaChoiceBehavior: "send" });
    const configured = await getConfigView(chatId);
    expect(configured.cyoa).toBe(true);
    expect(configured.cyoaChoiceBehavior).toBe("send");

    const greeting = await greetingRowId(chatId);
    await editMessage(chatId, greeting, CHOICES_FENCE);

    await openNewestChat(page);
    await openGamePanel(page);

    // ── FE: the choices block renders numbered clickable buttons (message-choices). ──
    const choices = page.locator('[data-slot="message-choices"]').first();
    await expect(choices).toBeVisible({ timeout: WAIT_ROUND_TRIP_MS });
    const optionButton = choices.getByRole("button", { name: new RegExp(CHOICE_OPTION.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")) });
    await expect(optionButton).toBeVisible();

    // The greeting is the ONLY assistant row before the click.
    await expect(assistantRows(page)).toHaveCount(1, { timeout: WAIT_SURFACE_MS });

    // ── CLICK → SEND: clicking the option sends its TEXT as the user's next turn (a choice IS a user turn).
    // The proof it fired the send: a NEW user row with exactly the option text lands in canon (DB) AND renders (FE),
    // independent of the live reply's content — the send is the seam under test, not the model's answer. ──
    const held = await witnessTurn({ page, chatId }, CHOICE_OPTION, () => optionButton.click());
    await expect(messageRow(page, held.userMessageId)).toContainText(CHOICE_OPTION, { timeout: WAIT_SURFACE_MS });

    // The choice drove a real turn end-to-end: a NEW assistant row after that user row.
    const { assistantId } = await held.awaitReply();
    await expect(messageRow(page, assistantId)).toBeVisible({ timeout: WAIT_SURFACE_MS });
  } finally {
    await cleanup();
  }
});

test("P5 plot: the snapshot plot plane renders on the act rail, advances, and a re-read is swipe-consistent", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_STREAM_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p5-plot"));
  try {
    // BE: plot progression defaults ON (config truth).
    expect((await getConfigView(chatId)).plotProgression).toBe(true);
    // A game with no plot authored has a null plot plane (the rail renders nothing — no invented acts).
    expect((await getTrackerView(chatId)).plot).toBeNull();

    // ── DB/BE: hand-seed the plot plane (`plot` is a hand-editable snapshot key — the deterministic door; a
    // live 8B authors it via update_scene.plot in prod). Act 1 of a 3-act spine. ──
    await editSnapshot(chatId, {
      plot: {
        act: 1,
        title: "The Rusted Gate",
        acts: [
          { title: "Arrival", summary: "The party reaches Ashfell" },
          { title: "The Hunt", summary: "" },
          { title: "Reckoning", summary: "" },
        ],
      },
    });
    const seeded = await getTrackerView(chatId);
    expect(seeded.plot?.act).toBe(1);
    expect(seeded.plot?.title).toBe("The Rusted Gate");
    expect(seeded.plot?.acts.map((a) => a.title)).toEqual(["Arrival", "The Hunt", "Reckoning"]);

    // SWIPE-CONSISTENCY: every plane resolves from ONE current snapshot, so a back-to-back re-read is byte-
    // identical — a read never mutates the base (clone-forward). This is the swipe-consistency contract the
    // panel relies on to re-resolve the whole view as one.
    const reread = await getTrackerView(chatId);
    expect(JSON.stringify(reread.plot)).toBe(JSON.stringify(seeded.plot));

    // ADVANCE: move to act 2 (a hand edit — the applier keeps acts.length >= act). The base's earlier read is
    // untouched (the object we already hold), and the new read reflects the advance.
    await editSnapshot(chatId, { plot: { act: 2, title: "The Rusted Gate", acts: seeded.plot?.acts ?? [] } });
    const advanced = await getTrackerView(chatId);
    expect(advanced.plot?.act).toBe(2);
    expect(seeded.plot?.act).toBe(1); // the earlier read we hold is unmutated — swipe/clone-forward, no base write

    // ── FE: the Quests tab's act rail (rpg-act-rail) renders the plot — the current act embered. ──
    await openNewestChat(page);
    await openGamePanel(page);
    await openContextTab(page, RPG_CONTEXT_TAB_LABELS.quests);
    // The rail is a COMPACT design: the story title + the CURRENT (embered) act's title + a dot rail
    // (● I ◉ II ○ III) — it does NOT render every act's title as text. Assert the current act title + the
    // story title (the embered-act witness — act 2's "The Hunt", not act 1's "Arrival").
    const rail = page.locator('[data-slot="rpg-act-rail"]');
    await expect(rail).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(rail).toContainText("The Hunt"); // act 2's title, the embered current act
    await expect(rail).toContainText("The Rusted Gate"); // the story title

    expect(await fetchDebugErrors()).toEqual([]);
  } finally {
    await cleanup();
  }
});

test("P5 wand: a Plot-submenu game steer fires a real turn and resolves LIVE off {{rpgSceneState}} on the wire", {
  tag: "@live",
}, async () => {
  test.setTimeout(CASE_LIVE_LOOP_MS);
  const { chatId, cleanup } = await seedGame(characterHandleSchema.parse("e2e-pp-p5-wand"));
  try {
    // Seed a KNOWN scene state the steer's `{{rpgSceneState}}` macro must resolve into the provider prompt.
    const marker = "Ashfell Night Market";
    await editSnapshot(chatId, { location: marker, recentEvents: ["A hooded figure watches from the shadows"] });

    // Fire the wand's "Grounded twist" steer (kind "twist") on a REAL turn — its kit-homed SYSTEM template
    // embeds `{{rpgSceneState}}`, resolved through the macro engine against the game turn's gather feed. The
    // steer injects as a depth-0 system injection into the assembled HISTORY, so it rides the vLLM `messages`
    // array (NOT the previewAssembly prefix) — the wire capture is the honest instrument. The prompt must carry
    // BOTH the steer's template markers (the twist prose) AND the seeded location (proof `{{rpgSceneState}}`
    // resolved against THIS game's live snapshot, not an empty string). The model's answer is irrelevant here.
    const restoreTurnPreset = await activateTurnPreset("e2e-steer-turn", { maxOutputTokens: 24 });
    try {
      await sendGameSteerTurn(chatId, "twist");
    } finally {
      await restoreTurnPreset();
    }

    const [turnCapture] = await requireWireCaptures(chatId, "vllm");
    const promptText = wireMessagesText(turnCapture);
    // The twist template's markers ("Story steer" heading + "complication" ask) reached the prompt…
    expect(promptText).toContain("Story steer");
    expect(promptText).toContain("complication");
    // …AND the seeded scene state resolved LIVE into it (the `{{rpgSceneState}}` proof — not an empty macro).
    expect(promptText).toContain(marker);

    expect(await fetchDebugErrors()).toEqual([]);
  } finally {
    await cleanup();
  }
});
