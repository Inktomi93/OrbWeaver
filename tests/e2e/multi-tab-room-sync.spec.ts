// E2E — the HUB gap: SAME user, TWO tabs, BOTH INSIDE THE SAME ROOM. multi-tab-sync.spec.ts deliberately
// stays LIST-only (its header explains why: orb has no `/chat/$id` URL, so a room can't be deep-linked),
// which left IN-ROOM cross-tab sync — the per-chat bus fan, the thing a second device actually depends on
// — verified nowhere. This spec closes that: two pages in ONE browser context (same session) each open the
// SAME chat by clicking its list row, then a mutation in tab A must reach tab B's OPEN ROOM live, with no
// reload and no user gesture in B.
//
// The two tabs are genuinely independent subscribers: each holds its own multiplexed socket with the chat ROOM attached, and its
// own QueryClient (staleTime Infinity + refetchOnWindowFocus off — the bus is the ONLY freshness driver),
// so a passive tab that updates can only have done so off the bus. That is exactly what makes these
// assertions load-bearing: if the bus fan regresses, multi-device divergence is SILENT.
//
// Split by cost: membership + config sync are DETERMINISTIC (model-free roster/metadata writes); the
// transcript/turn fan needs a real turn and is tagged `@live` (local vLLM, zero hosted spend). Unlike the
// optional characterization suites, backend absence here is a required-live failure, not a passing test.
//
// Self-seeded: spec-owned characters (unique handles + display names) and a uniquely-titled chat, torn
// down in a finally — never `listChats()[0]` on the shared DB.

import { characterHandleSchema } from "@orb/contracts/character";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import type { Page } from "@playwright/test";
import { CHAT_CONTEXT_TAB_LABELS } from "#client/features/chat/lib/chat-context-tab-labels.ts";
import { CHAT_STOP_NAME, CHAT_STOPPING_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { CHAT_ADD_CHARACTER_NAME, CHAT_ADD_CHARACTER_PLACEHOLDER, memberRemoveName } from "#client/features/chat/lib/members-names.ts";
import { GROUP_OUTPUT_LABELS } from "#client/features/chat/lib/metadata.ts";
import {
  assistantRows,
  characterChipNames,
  characterChips,
  messageRow,
  openChatByTitle,
  openContextTab,
  openDetailPanel,
  openGroupBehaviorSection,
  openMemberRowMenu,
  sendHeldTurn,
} from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { runName } from "./support/run-names.ts";
import { WAIT_LIVE_TURN_MS, WAIT_ROUND_TRIP_MS, WAIT_SETTLE_MS, WAIT_STREAM_MS, WAIT_SURFACE_MS } from "./support/timeouts.ts";
import type { GroupConfigInput } from "./support/trpc.ts";
import { assistantTurns, characterSeats, deleteChat, getGroupConfig, mintFreshCharacter, removeCharacter, startGroupChat } from "./support/trpc.ts";

const CHARACTERS = [
  { handle: characterHandleSchema.parse("e2e-hub-alpha"), name: "Hubspec Alpha" },
  { handle: characterHandleSchema.parse("e2e-hub-bravo"), name: "Hubspec Bravo" },
  { handle: characterHandleSchema.parse("e2e-hub-cirrus"), name: "Hubspec Cirrus" },
] as const;

const LIVE_TIMEOUT_MS = 180_000;

/** The composer's in-flight Stop affordance (composer.tsx) — present for the whole turn, and only gone once
 *  the bus's turnCompleted/turnAborted closes the slot. Both label states, since it spins while stopping. */
const STOP_AFFORDANCE = new RegExp(`^(?:${RegExp.escape(CHAT_STOP_NAME)}|${RegExp.escape(CHAT_STOPPING_NAME)})$`, "u");

interface Room {
  readonly chatId: ChatId;
  readonly characterIds: readonly CharacterId[];
  readonly title: string;
}

/** Seed the room the two tabs will share: `count` spec-owned characters, `opening: "none"` (empty canon),
 *  a unique title so a list-row locator can only match this chat. */
async function seedRoom(label: string, count: number, groupConfig?: GroupConfigInput): Promise<Room> {
  const characterIds: CharacterId[] = [];
  for (const member of CHARACTERS.slice(0, count)) {
    characterIds.push(await mintFreshCharacter(member.handle, member.name, `${member.name} greeting.`));
  }
  const title = runName(`e2e-hub-${label}`);
  // The founding characters are the first two; any extra minted character is the one tab A will SEAT mid-test.
  const chat = await startGroupChat({ characterIds: characterIds.slice(0, 2), title, ...(groupConfig === undefined ? {} : { groupConfig }) });
  return { chatId: chat.id, characterIds, title };
}

async function teardown(room: Room): Promise<void> {
  await deleteChat(room.chatId).catch(() => null);
  for (const id of room.characterIds) {
    await removeCharacter(id).catch(() => null);
  }
}

/** Put a page INSIDE the room and wait until its own chat-bus subscription is observably live — otherwise
 *  a mutation fired from the sibling tab can land before this tab is subscribed and the assertion races. */
async function joinRoom(page: Page, title: string): Promise<void> {
  await openChatByTitle(page, title);
  await expect(characterChips(page).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
}

test("a roster change in tab A reaches tab B's open room live (seat added, then removed)", async ({ browser }) => {
  const room = await seedRoom("roster", 3);
  const ctx = await browser.newContext();
  try {
    const tabA = await ctx.newPage();
    const tabB = await ctx.newPage();
    await joinRoom(tabA, room.title);
    await joinRoom(tabB, room.title);
    expect(await characterChipNames(tabB)).toHaveLength(2);

    // Tab A seats the third character through the CONTEXT panel's CHARACTERS door — a REAL user gesture, not an
    // API poke. It used to reach the character bar's twin of the same door, which #490 removed (§13: one action,
    // one home — the two were visible at the same time); the door itself is unchanged, only its address, and
    // this is the same panel the removal half of this test opens ten lines down. Tab A must be the
    // FOREGROUND tab for it: the picker is an anchored Popover, and an anchored layer in a backgrounded page
    // never settles open (Base UI dismisses on the window's focus loss). That is also the honest scenario —
    // the human acts in the tab they are looking at; tab B's passivity is the property under test.
    await tabA.bringToFront();
    await openDetailPanel(tabA);
    await openContextTab(tabA, CHAT_CONTEXT_TAB_LABELS.members);
    await tabA.getByRole("button", { name: CHAT_ADD_CHARACTER_NAME, exact: true }).click();
    await tabA.getByRole("option", { name: CHARACTERS[2].name, exact: true }).click();
    await expect.poll(async () => (await characterChipNames(tabA)).length, { timeout: WAIT_SURFACE_MS }).toBe(3);

    // THE load-bearing assertion: tab B never touched anything, yet its OPEN ROOM shows the new member.
    await expect.poll(async () => (await characterChipNames(tabB)).length, { timeout: WAIT_SURFACE_MS }).toBe(3);
    expect(await characterChipNames(tabB)).toContain(CHARACTERS[2].name);
    // The multi-add picker remains open intentionally; finish that gesture before using the room again.
    await tabA.getByPlaceholder(CHAT_ADD_CHARACTER_PLACEHOLDER, { exact: true }).press("Escape");
    await expect(tabA.getByPlaceholder(CHAT_ADD_CHARACTER_PLACEHOLDER, { exact: true })).toBeHidden();

    // …and the symmetric drop fans the same way (the seat leaves B's room with no reload).
    await openDetailPanel(tabA);
    await openContextTab(tabA, CHAT_CONTEXT_TAB_LABELS.members);
    await openMemberRowMenu(tabA, CHARACTERS[2].name);
    await tabA.getByRole("menuitem", { name: memberRemoveName(CHARACTERS[2].name) }).click();

    await expect.poll(async () => (await characterSeats(room.chatId)).length, { timeout: WAIT_SURFACE_MS }).toBe(2);
    await expect.poll(async () => (await characterChipNames(tabB)).length, { timeout: WAIT_SURFACE_MS }).toBe(2);
    expect(await characterChipNames(tabB)).not.toContain(CHARACTERS[2].name);
  } finally {
    await ctx.close();
    await teardown(room);
  }
});

test("a group-config change in tab A reaches tab B's open Group-behavior section live", async ({ browser }) => {
  const room = await seedRoom("config", 2);
  const ctx = await browser.newContext();
  try {
    const tabA = await ctx.newPage();
    const tabB = await ctx.newPage();
    await joinRoom(tabA, room.title);
    await joinRoom(tabB, room.title);
    // BOTH tabs sit on the "This chat" tab's Group-behavior section (the panel-redesign home of the former
    // Group tab), so B's `chat.getGroupConfig` read is already mounted and cached — the only thing that can
    // refresh it is a bus-driven invalidation.
    for (const tab of [tabA, tabB]) {
      await openDetailPanel(tab);
      await openGroupBehaviorSection(tab);
    }
    await expect(tabB.getByRole("button", { name: GROUP_OUTPUT_LABELS["per-speaker"], exact: true })).toHaveAttribute("aria-pressed", "true");

    await tabA.getByRole("button", { name: GROUP_OUTPUT_LABELS.narrator, exact: true }).click();
    // The write really landed (so a red below is a SYNC failure, never a lost write).
    await expect.poll(async () => (await getGroupConfig(room.chatId)).output, { timeout: WAIT_ROUND_TRIP_MS }).toBe("narrator");

    // THE load-bearing assertion: tab B's open Group-behavior section re-reads the room's behavior off the bus.
    await expect(tabB.getByRole("button", { name: GROUP_OUTPUT_LABELS.narrator, exact: true })).toHaveAttribute("aria-pressed", "true", {
      timeout: WAIT_SURFACE_MS,
    });
  } finally {
    await ctx.close();
    await teardown(room);
  }
});

test("a turn driven in tab A streams into tab B's open transcript", { tag: "@live" }, async ({ browser }) => {
  test.setTimeout(LIVE_TIMEOUT_MS);
  // `list` policy pins the round to EXACTLY the two seated characters, in roster order — so the teardown
  // gate below knows precisely how many rows the round owes before the room is quiescent.
  const room = await seedRoom("turn", 2, { output: "per-speaker", policy: "list" });
  const ctx = await browser.newContext();
  try {
    const tabA = await ctx.newPage();
    const tabB = await ctx.newPage();
    await joinRoom(tabA, room.title);
    await joinRoom(tabB, room.title);
    await expect(assistantRows(tabB)).toHaveCount(0);

    // A unique body so `getByText` in tab B is unambiguous proof it received THIS message.
    const probe = runName("hub-probe");
    const held = await sendHeldTurn({ page: tabA, chatId: room.chatId }, probe);

    // The human line fans first (persistUserMessage emits `messageCommitted` before the AI round runs)…
    await expect(messageRow(tabB, held.userMessageId)).toContainText(probe, { timeout: WAIT_SETTLE_MS });
    // …and then the character's turn lands in the passive tab's transcript too.
    const { assistantId } = await held.awaitReply();
    await expect(messageRow(tabB, assistantId)).toBeVisible({ timeout: WAIT_LIVE_TURN_MS });

    // Let the WHOLE round finish before teardown. An assistant ROW in the DOM appears while the reply is
    // still streaming, and tearing the room down mid-round makes the next `delta` chat_events insert violate
    // its chatId FK — which crashes the dev server outright (an unhandled rejection, observed 2026-07-25;
    // reported as a separate robustness finding). Two gates, because the round owes TWO speakers: every row
    // is durable in canon, AND tab A's Stop affordance has closed (it stays up until the bus's
    // turnCompleted/turnAborted lands, so its absence is the honest "nothing is in flight" signal).
    await expect.poll(async () => (await assistantTurns(room.chatId)).length, { timeout: WAIT_LIVE_TURN_MS }).toBe(2);
    await expect(tabA.getByRole("button", { name: STOP_AFFORDANCE })).toHaveCount(0, { timeout: WAIT_STREAM_MS });
  } finally {
    await ctx.close();
    await teardown(room);
  }
});
