// E2E — GROUP CHAT mechanics, DETERMINISTIC (zero model turns, runs in the normal lane). Group chat had
// no e2e coverage at all before this file; the arbitration ENGINE is pure + exhaustively unit-tested
// (tests/server/domain/chat/verbs/turn-speaker-policy.suite.int.test.ts), so this spec deliberately tests the OTHER
// half — the mechanics that need no generation and that a unit test cannot reach:
//   1. a solo room CONVERTS to a group (the roster-size-gated group surfaces appear live, off the bus),
//   2. the add/remove roster verbs move the real roster (remove is the newly-wired `removeCharacterFromChat`),
//   3. the group config actually PERSISTS what the Group-behavior section shows (the "lying setting" class: a control
//      that flips in the DOM, never reaches `chats.metadata.group`, and reads back stale after a reload),
//   4. seat knobs (mute · talkativeness) persist PER SEAT.
// Every assertion's ground truth is the SERVER (`chat.getGroupConfig` / `chat.getChat` over the tRPC
// helpers) — the DOM is only ever the second witness, and nothing here pins layout or geometry.
//
// SELF-SEEDING: the DB is shared, so each test mints its OWN characters (unique handles + unique display
// names, so a role/name locator is unambiguous) and its OWN uniquely-titled chat, then removes the
// characters in a finally (removing a character takes its chats with it). `opening: "none"` seeds NO
// greeting rows, so the canon starts genuinely empty.
//
// The group surfaces are roster-size-gated BY CONSTRUCTION (chats-section.tsx): the Character bar renders only
// above 1 character (chat-character-bar.tsx), while the Members tab remains available to the host even in a
// solo room and the group-behavior controls only appear for a host of a >1-character room. So asserting
// their PRESENCE/ABSENCE is a statement about the ROSTER, not about pixels.
//
// IA NOTE (panel-redesign consolidation — this spec's pre-consolidation "Group TAB" pins are updated, not
// dodged): the standalone Group tab is GONE. Its whole body is now the host+group-gated "Group behavior"
// SECTION of the ONE "This chat" tab (settings-context-tab.tsx), so the roster gate that used to add/remove
// a TAB now adds/removes a SECTION — same behavior, same `showGroup` predicate, one less tab. Every control
// below (Narrator · Label each speaker · Advanced · the policy/visibility selects) is byte-identical; only
// the navigation to them changed (`openGroupBehaviorSection`).

import { characterHandleSchema } from "@orb/contracts/character";
import { GROUP_POLICY_LABELS } from "@orb/contracts/chat";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { HOST_BAND, openContextSections } from "@orb/testkit/ct";
import { present } from "@orb/testkit/iso";
import { CHAT_CONTEXT_TAB_LABELS, CHAT_CONTEXT_TABLIST_NAME } from "#client/features/chat/lib/chat-context-tab-labels.ts";
import {
  CHAT_GROUP_BEHAVIOR_NAME,
  GROUP_OWN_CARD_ONLY_NAME,
  GROUP_POLICY_FIELD_NAME,
  GROUP_SPEAKER_TAGS_NAME,
  GROUP_VISIBILITY_FIELD_NAME,
} from "#client/features/chat/lib/chat-settings-names.ts";
import { GROUP_ADVANCED_LABEL, GROUP_VISIBILITY_LABELS } from "#client/features/chat/lib/group-config-model.ts";
import { MEMBER_TALKATIVENESS_NAME, memberRemoveName } from "#client/features/chat/lib/members-names.ts";
import { GROUP_OUTPUT_LABELS } from "#client/features/chat/lib/metadata.ts";
import { rowActionsName } from "#client/lib/row-qualifiers.ts";
import { talkativenessControlName } from "#client/lib/talkativeness.ts";
import {
  characterChipNames,
  characterChips,
  openChatByTitle,
  openContextTab,
  openDetailPanel,
  openGroupBehaviorSection,
  openMemberRowMenu,
} from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { runName } from "./support/run-names.ts";
import { WAIT_ROUND_TRIP_MS, WAIT_SURFACE_MS, WAIT_UI_MS } from "./support/timeouts.ts";
import type { TrpcClientOutput } from "./support/trpc.ts";
import {
  addCharacterToChat,
  characterSeats,
  deleteChat,
  getChatDetail,
  getGroupConfig,
  mintFreshCharacter,
  removeCharacter,
  startGroupChat,
} from "./support/trpc.ts";

type RosterSeat = TrpcClientOutput<"chat.getChat">["participants"][number];

/** A spec-owned character pair: unique handles (idempotent re-mint across crashed runs) + unique DISPLAY names, so a
 *  `getByRole(..., { name })` locator can never collide with a seeded library card. */
const CHARACTERS = [
  { handle: characterHandleSchema.parse("e2e-group-alpha"), name: "Groupspec Alpha" },
  { handle: characterHandleSchema.parse("e2e-group-bravo"), name: "Groupspec Bravo" },
] as const;

interface SeededCharacters {
  readonly characterIds: readonly CharacterId[];
  readonly cleanup: () => Promise<void>;
}

async function mintCharacters(count: number): Promise<SeededCharacters> {
  const chosen = CHARACTERS.slice(0, count);
  const characterIds: CharacterId[] = [];
  for (const member of chosen) {
    characterIds.push(await mintFreshCharacter(member.handle, member.name, `${member.name} greeting.`));
  }
  return {
    characterIds,
    cleanup: async (): Promise<void> => {
      for (const id of characterIds) {
        await removeCharacter(id).catch(() => null);
      }
    },
  };
}

/** The room's PRESENT character seat for one character (the roster read is present-only, so a removed
 *  member is simply absent). */
/** `cardScope` exists on the per-speaker arm only; the narrator arm carries none. */
async function cardScope(chatId: ChatId): Promise<string | undefined> {
  const config = await getGroupConfig(chatId);
  return config.output === "per-speaker" ? config.cardScope : undefined;
}

function seatFor(seats: readonly RosterSeat[], characterId: CharacterId): RosterSeat | undefined {
  return seats.find((s) => s.characterId === characterId);
}

test("a solo room converts to a group: the character bar and Group-behavior section appear live while Members remains available", async ({ page }) => {
  const characters = await mintCharacters(2);
  const title = runName("e2e-group-convert");
  const chat = await startGroupChat({ characterIds: characters.characterIds.slice(0, 1), title });
  try {
    await openChatByTitle(page, title);
    await openDetailPanel(page);

    // SOLO: one character ⇒ no character bar and the "This chat" tab carries NO Group-behavior section. The
    // Members tab is still available because hosts can manage identity and seat state in solo rooms.
    await expect(characterChips(page)).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: CHAT_CONTEXT_TABLIST_NAME }).getByRole("tab", { name: CHAT_CONTEXT_TAB_LABELS.members, exact: true }),
    ).toBeVisible();
    await openContextTab(page, CHAT_CONTEXT_TAB_LABELS.settings);
    // OPEN THE HOST BAND BEFORE CLAIMING THE SECTION IS ABSENT. The tab is an index of disclosures
    // (#830) and a closed panel is REMOVED from the DOM, so this count was 0 for a solo room and a group
    // room alike — a negative that could not fail. With the band open the claim is about `showGroup`, which
    // is what this line was always meant to pin.
    await openContextSections(page, HOST_BAND);
    await expect(page.getByRole("heading", { name: CHAT_GROUP_BEHAVIOR_NAME })).toHaveCount(0);

    // The conversion itself — the server-side seat insert; the open room must learn about it off the
    // chat bus (`chatUpdated` → getChat refetch), with NO reload.
    await addCharacterToChat(chat.id, present(characters.characterIds[1]));

    await expect.poll(async () => (await characterChipNames(page)).length, { timeout: WAIT_SURFACE_MS }).toBe(2);
    expect(await characterChipNames(page)).toEqual(expect.arrayContaining([CHARACTERS[0].name, CHARACTERS[1].name]));
    await expect(
      page.getByRole("tablist", { name: CHAT_CONTEXT_TABLIST_NAME }).getByRole("tab", { name: CHAT_CONTEXT_TAB_LABELS.members, exact: true }),
    ).toBeVisible({
      timeout: WAIT_UI_MS,
    });
    // …and the group-behavior controls arrive with it, live, inside the "This chat" tab.
    await openGroupBehaviorSection(page);

    // The roster is really two present character seats server-side, not just two chips.
    expect((await characterSeats(chat.id)).map((s) => s.displayName)).toEqual([CHARACTERS[0].name, CHARACTERS[1].name]);
  } finally {
    await deleteChat(chat.id).catch(() => null);
    await characters.cleanup();
  }
});

test("removing a character through the Members row menu drops the seat server-side and shrinks the room back to solo", async ({ page }) => {
  const characters = await mintCharacters(2);
  const title = runName("e2e-group-remove");
  const chat = await startGroupChat({ characterIds: characters.characterIds, title });
  try {
    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openContextTab(page, CHAT_CONTEXT_TAB_LABELS.members);

    // The newly-wired `removeCharacterFromChat`, driven through its ONE user-facing affordance.
    await openMemberRowMenu(page, CHARACTERS[1].name);
    await page.getByRole("menuitem", { name: memberRemoveName(CHARACTERS[1].name) }).click();

    // Server truth first: the seat is gone from the PRESENT roster (leftSeq-stamped out).
    await expect.poll(async () => (await characterSeats(chat.id)).map((s) => s.displayName), { timeout: WAIT_SURFACE_MS }).toEqual([CHARACTERS[0].name]);
    // …and the room re-reads it: back below the group floor, so the character bar unmounts.
    await expect.poll(async () => characterChips(page).count(), { timeout: WAIT_SURFACE_MS }).toBe(0);
  } finally {
    await deleteChat(chat.id).catch(() => null);
    await characters.cleanup();
  }
});

test("group config round-trips through the Group-behavior section: output / speaker tags / policy / card visibility persist and survive a reload", async ({
  page,
}) => {
  const characters = await mintCharacters(2);
  const title = runName("e2e-group-config");
  const chat = await startGroupChat({ characterIds: characters.characterIds, title });
  try {
    // The starting point is the canonical default (per-speaker × natural × sheet) — so every flip below is
    // a real change, not a coincidental match.
    const before = await getGroupConfig(chat.id);
    expect(before.output).toBe("per-speaker");
    expect(before.policy).toBe("natural");

    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openGroupBehaviorSection(page);

    // `output` is the union DISCRIMINATOR — flipping it re-derives the coupled speakerTags default
    // (narrator ⇒ true), so the speakerTags flip comes AFTER, and lands on `false`.
    await page.getByRole("button", { name: GROUP_OUTPUT_LABELS.narrator, exact: true }).click();
    await page.getByRole("switch", { name: GROUP_SPEAKER_TAGS_NAME }).click();
    await page.getByRole("button", { name: GROUP_ADVANCED_LABEL, exact: true }).click();
    await page.getByRole("combobox", { name: GROUP_POLICY_FIELD_NAME }).click();
    await page.getByRole("option", { name: GROUP_POLICY_LABELS.pooled, exact: true }).click();
    await page.getByRole("combobox", { name: GROUP_VISIBILITY_FIELD_NAME }).click();
    await page.getByRole("option", { name: GROUP_VISIBILITY_LABELS.full, exact: true }).click();

    // THE ANTI-LYING-SETTING ASSERTION: every flip must have reached `chats.metadata.group`. The form
    // autosaves on a debounce, so poll the SERVER read rather than racing the write.
    await expect
      .poll(
        async () => {
          const config = await getGroupConfig(chat.id);
          return { output: config.output, policy: config.policy, speakerTags: config.speakerTags, visibility: config.memberCardVisibility };
        },
        { timeout: WAIT_ROUND_TRIP_MS },
      )
      .toEqual({ output: "narrator", policy: "pooled", speakerTags: false, visibility: "full" });
    // The narrator arm carries NO cardScope (the narrator ⇒ merged constraint is unrepresentable, not
    // merely unset) — proof the whole DISCRIMINATED UNION was rewritten, not one field patched.
    expect("cardScope" in (await getGroupConfig(chat.id))).toBe(false);

    // …and the tab RE-READS it after a full reload (the other half of the lying-setting class: persisted
    // but never re-hydrated).
    await page.reload();
    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openGroupBehaviorSection(page);
    await expect(page.getByRole("button", { name: GROUP_OUTPUT_LABELS.narrator, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("switch", { name: GROUP_SPEAKER_TAGS_NAME })).toHaveAttribute("aria-checked", "false");
  } finally {
    await deleteChat(chat.id).catch(() => null);
    await characters.cleanup();
  }
});

test("per-speaker card scope persists: scoping each character to their own card round-trips through the Group-behavior section", async ({ page }) => {
  const characters = await mintCharacters(2);
  const title = runName("e2e-group-scope");
  const chat = await startGroupChat({ characterIds: characters.characterIds, title });
  try {
    expect(await cardScope(chat.id)).toBe("merged");

    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openGroupBehaviorSection(page);
    // `cardScope` is per-speaker-ONLY, so its control exists only on that arm (the default) — under
    // Advanced, beside the policy select.
    await page.getByRole("button", { name: GROUP_ADVANCED_LABEL, exact: true }).click();
    await page.getByRole("switch", { name: GROUP_OWN_CARD_ONLY_NAME }).click();

    await expect.poll(() => cardScope(chat.id), { timeout: WAIT_ROUND_TRIP_MS }).toBe("scoped");

    await page.reload();
    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openGroupBehaviorSection(page);
    await page.getByRole("button", { name: GROUP_ADVANCED_LABEL, exact: true }).click();
    await expect(page.getByRole("switch", { name: GROUP_OWN_CARD_ONLY_NAME })).toHaveAttribute("aria-checked", "true");
  } finally {
    await deleteChat(chat.id).catch(() => null);
    await characters.cleanup();
  }
});

test("seat knobs are per-seat: muting one member and re-weighting another persist independently", async ({ page }) => {
  const characters = await mintCharacters(2);
  const title = runName("e2e-group-seats");
  const chat = await startGroupChat({ characterIds: characters.characterIds, title });
  const [alphaId, bravoId] = [present(characters.characterIds[0]), present(characters.characterIds[1])];
  try {
    const seeded = await characterSeats(chat.id);
    const baselineWeight = seatFor(seeded, alphaId)?.talkativeness ?? 0;
    expect(baselineWeight).toBeGreaterThan(0);

    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openContextTab(page, CHAT_CONTEXT_TAB_LABELS.members);

    // Mute BRAVO through the row menu (the canonical action home).
    await openMemberRowMenu(page, CHARACTERS[1].name);
    await page.getByRole("menuitem", { name: `Mute ${CHARACTERS[1].name}` }).click();
    // Base UI keeps a CLOSING popup mounted (and in the a11y tree) through its exit animation, so opening
    // the next row's menu back-to-back leaves BRAVO's dying menu and ALPHA's live one both matchable — a
    // strict-mode collision, not an app defect. Gate on the first menu actually being gone.
    await expect(page.getByRole("menuitem", { name: MEMBER_TALKATIVENESS_NAME })).toHaveCount(0);

    // Re-weight ALPHA through the anchored talkativeness slider. Base UI commits a KEYBOARD adjustment via
    // `onValueCommitted`, one step per ArrowLeft (step 0.05) — `Home`/`End` do NOT move the underlying
    // range input in this build, verified live, so the arrow is the honest gesture.
    await openMemberRowMenu(page, CHARACTERS[0].name);
    await page.getByRole("menuitem", { name: MEMBER_TALKATIVENESS_NAME }).click();
    const slider = page.getByRole("slider", { name: talkativenessControlName(CHARACTERS[0].name) });
    await expect(slider).toBeVisible({ timeout: WAIT_UI_MS });
    await slider.press("ArrowLeft");
    await slider.press("ArrowLeft");

    // Both knobs land on their OWN seat and neither bleeds into the other: ALPHA got lighter but stayed
    // unmuted, BRAVO got muted at its untouched default weight.
    await expect
      .poll(async () => seatFor(await characterSeats(chat.id), alphaId)?.talkativeness ?? null, { timeout: WAIT_ROUND_TRIP_MS })
      .toBeLessThan(baselineWeight);
    const knobbed = await characterSeats(chat.id);
    expect(seatFor(knobbed, alphaId)?.disabled).toBe(false);
    expect(seatFor(knobbed, bravoId)?.disabled).toBe(true);
    expect(seatFor(knobbed, bravoId)?.talkativeness).toBe(baselineWeight);
    const alphaWeight = seatFor(knobbed, alphaId)?.talkativeness ?? null;

    // The room re-reads BOTH after a reload (the roster is DB truth, not session state).
    await page.reload();
    await openChatByTitle(page, title);
    await openDetailPanel(page);
    await openContextTab(page, CHAT_CONTEXT_TAB_LABELS.members);
    await expect(page.getByRole("button", { name: rowActionsName(CHARACTERS[1].name), exact: true })).toBeVisible({ timeout: WAIT_SURFACE_MS });
    const persisted = (await getChatDetail(chat.id)).participants;
    expect(seatFor(persisted, bravoId)?.disabled).toBe(true);
    expect(seatFor(persisted, alphaId)?.talkativeness).toBe(alphaWeight);
    // The muted seat is legible as muted in the row's accessible NAME (member-rows.ts `rowAccessibleName`).
    await expect(page.getByRole("button", { name: `${CHARACTERS[1].name}: character, muted` })).toBeVisible({ timeout: WAIT_UI_MS });
  } finally {
    await deleteChat(chat.id).catch(() => null);
    await characters.cleanup();
  }
});
