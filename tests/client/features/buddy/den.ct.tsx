// The Den (D362, D364) through the composed section door over a real root: the buddy runs with its model scripted at the
// HTTP edge. Before the hatch the Den is only its offer; hatched, it shows the session's console, a queued build holds the
// prompt, a finished build lands in the Workshop's log with each step's spend, a build stopped at the workspace limit
// resumes when the limit is raised, and a proposal's Review hands off to the approval screen, whose approval installs the
// plugin. The hatch form takes a model, a name, a temperament and a pet: it offers the connections that make tool calls,
// opens the add-connection flow when there is none, sends the picked model and says a refused pick beside Hatch; the
// habitat shows the companion the server works out, and a treat moves its mood and its warmth. The console prints each
// check run, and a build stopped on failing checks or at the limit closes the console on the checker's output or the stop.
// @subject packages/client/src/features/buddy/surfaces/den-content-surface.tsx

import { spawn } from "node:child_process";
import {
  ADD_CONNECTION_DOOR,
  bindRefusal,
  connectionSummary,
  contextPaneLabel,
  DIALOG_VERBS,
  MODEL_ROLES_DOOR,
  MODEL_ROLES_OPEN_NAME,
  SET_CONTEXT_WINDOW_NAME,
  settingGloss,
} from "@orb/client/lib";
import { BUDDY_PET_DEFAULT, BUDDY_PET_PACKS, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { BUDDY_IDLE_MINUTES_DEFAULT } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { UserConnectionId } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { LAYOUT_SUBPIXEL_PX } from "@orb/testkit/browser/spec";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME, finiteReplies, LIGHT_TONE_THEME, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { z } from "zod";
import {
  BUILD_STATE_WORDS,
  DEN_BAND_LOADING_NAME,
  DEN_BOND_LABEL,
  DEN_BOND_TIER_WORDS,
  DEN_BUILD_FAILED_DETAIL_HINT,
  DEN_BUILD_FAILED_LINE,
  DEN_BUSY_NOTE,
  DEN_CHECK_PASSED_LINE,
  DEN_COCOON_NUDGE_NAME,
  DEN_CONTEXT_LABEL,
  DEN_DEFAULT_PET_NAME,
  DEN_FAILED_CHECKS_LINE,
  DEN_FAMILIAR_LOADING_NAME,
  DEN_HATCH_ACTION,
  DEN_HATCH_NEEDS_MODEL,
  DEN_HATCH_TITLE,
  DEN_LIST_HATCH_ACTION,
  DEN_LOADING_LINE,
  DEN_LOG_NAME,
  DEN_MOOD_LINE,
  DEN_NO_SESSION_TITLE,
  DEN_OPEN_SETTINGS,
  DEN_PROMPT_NAME,
  DEN_RAISE_LIMIT_ACTION,
  DEN_SECTION_LABEL,
  DEN_SEND_NAME,
  DEN_SLEEP_MINUTES_LABEL,
  DEN_STAT_WORDS,
  DEN_VIEW_WORDS,
  denBashExitLine,
  denBondReadout,
  denCheckFailedLine,
  denContextReadout,
  denReviewProposalName,
  HATCH_ADD_CONNECTION,
  HATCH_CONFIRM_ACTION,
  HATCH_LOOK_DRAWN,
  HATCH_LOOK_SURPRISE,
  HATCH_MODEL_LABEL,
  HATCH_MODEL_NONE,
  HATCH_MODEL_PICK_ACTION,
  HATCH_MODEL_SUBJECT,
  HATCH_MORE_CHOICES_ACTION,
  HATCH_NAME_LABEL,
  HATCH_PET_LABEL,
  HATCH_PET_TABS_NAME,
  HATCH_POPUP_TITLE,
  HATCH_PREVIEW_LABEL,
  HATCH_SOUL_LABEL,
  HATCH_TEMPERAMENT_WORDS,
  WORKSHOP_BUDGET_TOKENS_LABEL,
  WORKSHOP_CAPPED_LINE,
  WORKSHOP_FAILURE_DETAILS,
  WORKSHOP_FILES_NAME,
  WORKSHOP_LIMIT_SAVE,
  WORKSHOP_LIMIT_TOKENS_NAME,
  WORKSHOP_LIMIT_USD_NAME,
  WORKSHOP_LOG_NAME,
  WORKSHOP_STOP_NAME,
  WORKSHOP_UNREACHABLE_LINE,
  workshopLimitEstimateLine,
  workshopSpend,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { HATCH_IMAGE_NO_ROLE } from "#client/features/buddy/lib/hatch-run-copy.ts";
import { PLUGIN_INSTALL_NAME } from "#client/features/plugin/lib/plugin-copy.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, giveTreat, serveDenDoors, sessionRow, USAGE } from "./_buddy-world.ts";
import { openHatchChoices, openHatchPopup } from "./_hatch-drive.ts";
import type { DenStory } from "./_shell-stories.tsx";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
// Room for one scripted step and not a second, so the build stops at the limit before its second step.
const ONE_STEP_LIMIT = STEP_TOKENS + 1;
const RAISED_LIMIT = 100_000;
const ASK = "Make me a dice roller.";
const REPLY = "Here is your dice roller.";
const SESSION = "dice";
const PET_NAME = "Pip";
const SHORT_IDLE = 15;
const IDLE_MINUTES_LABEL = CONFIG_CATALOG.buddy.sleep.settings["idle-minutes"].label;
const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];
// A pet from a category other than the default pet's, so the pick has to change tabs.
const PICK = ((): { readonly id: string; readonly name: string; readonly category: string } => {
  const home = PACK.creatures[BUDDY_PET_DEFAULT.creature]?.category;
  const found = Object.entries(PACK.creatures).find(([, creature]) => creature.category !== home);
  if (found === undefined) {
    throw new Error("the pet pack holds one category only");
  }
  return { id: found[0], name: found[1].name, category: found[1].category };
})();
// The Den's doors, and what the hatch, the care row, the context size and the add-connection and Model roles screens add.
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "buddy.hatch",
  "buddy.hatchModels",
  "buddy.hatchRun",
  "buddy.drawnPets",
  "buddy.feed",
  "buddy.setContextSize",
  "credentials.list",
  "connection.providersAvailable",
] as const;
const REGIMES = [
  { name: "desktop", width: WIDTH, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

test.use({ viewport: { width: 1280, height: 900 } });

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

const MANIFEST_VALUE = pluginManifestSchema.parse({
  id: "dice-roller",
  name: "Dice roller",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Rolls dice.",
  capabilities: [],
});
const MANIFEST = JSON.stringify(MANIFEST_VALUE);

/** A structured answer the buddy's model gives, a hatch's soul or a reaction's line, on the tool the request forces. */
interface StructuredReply {
  readonly structured: { readonly name: string; readonly personality: string } | { readonly line: string };
}

const choiceSchema = z.object({ ["tool_choice"]: z.union([z.string(), z.object({ function: z.object({ name: z.string() }) })]).optional() });

// The tool a structured request forces, or `null` for a free turn.
function forcedToolOf(body: string | undefined): string | null {
  const choice = choiceSchema.parse(JSON.parse(body ?? "{}")).tool_choice;
  return choice === undefined || typeof choice === "string" ? null : choice.function.name;
}

/** A reply that has the provider refuse the connection's credentials, from that call on. */
const MODEL_REFUSES = { refuses: true } as const;
type ScriptedReply = CorpusProviderCompletion | StructuredReply | typeof MODEL_REFUSES;

/** A completion `take` scripts: a structured reply rides the tool the request forces, or its JSON text. */
function answered(next: CorpusProviderCompletion | StructuredReply, body: string | undefined): CorpusProviderCompletion {
  if (!("structured" in next)) {
    return next;
  }
  const payload = JSON.stringify(next.structured);
  const forced = forcedToolOf(body);
  return forced === null ? { text: payload, toolCalls: [], usage: USAGE } : { text: "", toolCalls: [{ name: forced, argumentsJson: payload }], usage: USAGE };
}

/** A root with the buddy switched on, its model scripted at the HTTP edge by `take`. Each model call takes one reply;
 *  once a reply has the provider refuse, every later call is refused too, as a revoked key is, and takes none. */
async function buddyHarness(take: () => ScriptedReply): Promise<Harness> {
  let current: CorpusProviderCompletion | StructuredReply | undefined;
  let refusing = false;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      if (current === undefined) {
        throw new Error("a completion ran without a model call at the edge");
      }
      return answered(current, body);
    },
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      const next = refusing ? MODEL_REFUSES : take();
      if ("refuses" in next) {
        refusing = true;
        return new Response(JSON.stringify({ error: { message: "scripted credentials refusal" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      current = next;
    }
    return await provider.execute(request);
  };
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createCorpusHarness(undefined, {
      pluginSpawn: spawn,
      providerFetch: edge,
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

/** One of the caller's own generation connections at the corpus endpoint, made through the door the Connections list
 *  uses: `tools` says whether its model makes tool calls, which the buddy task needs. */
async function generationModel(
  caller: Caller,
  { label, tools, allowBackground }: { readonly label: string; readonly tools: boolean; readonly allowBackground: boolean },
): Promise<{ readonly id: UserConnectionId; readonly summary: string }> {
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label,
    allowBackground,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, ...(tools ? { tools: { parallel: false } } : {}) },
      server: { detectServer: false },
    },
  });
  return { id: connection.id, summary: connectionSummary(connection) };
}

/** One user of the root; `hatched` also hatches the buddy, grants its build actions and binds its model. */
async function buddyUser(root: Harness, hatched: boolean): Promise<Caller> {
  const caller = await root.internalCallerFor(root.ownerId);
  if (!hatched) {
    return caller;
  }
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  // The hatch judges the model and binds it to the buddy role.
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: model.id });
  return caller;
}

async function runBuild(root: Harness, workloadId: Parameters<NonNullable<Harness["runAdmittedWorkload"]>>[0]): Promise<void> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
}

async function serveDen(page: Page, corpus: CorpusPlayback, caller: Caller, overrides: TrpcRoutes = {}): Promise<void> {
  await serveDenDoors({ page, corpus }, caller, PROCEDURES, overrides);
}

test("before the hatch the Den offers the cocoon and one Hatch that opens the popup, where a missing tool-call model waits and opens the add-connection flow", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies("den-prehatch", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  // The corpus owner's connections make tool calls; the case is a user with none.
  for (const connection of await caller.connection.list()) {
    await caller.connection.remove({ connectionId: connection.id });
  }
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true })).toHaveCount(0);
  // Nothing of the buddy exists yet: the cocoon is the only picture, and its familiar is the hatch's surprise.
  await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: DEN_COCOON_NUDGE_NAME, exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: new RegExp(`^${RegExp.escape(HATCH_PREVIEW_LABEL)}: `, "u") })).toHaveCount(0);
  // The Den keeps only its offer: every choice is the popup's, which its one Hatch control opens.
  await expect(page.getByRole("textbox", { name: HATCH_NAME_LABEL, exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true })).toHaveCount(0);

  const popup = await openHatchPopup(page);
  // A buddy is born with a model that makes tool calls, and the user has none, so the popup's Hatch waits and says why.
  const hatch = popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true });
  await expect(hatch).toBeDisabled();
  await expect(hatch).toHaveAccessibleDescription(DEN_HATCH_NEEDS_MODEL);
  await expect(popup.getByText(DEN_HATCH_NEEDS_MODEL, { exact: true })).toBeVisible();
  await expect(popup.getByRole("combobox")).toHaveCount(0);
  await expect(popup.getByText(HATCH_MODEL_NONE, { exact: true })).toBeVisible();
  // The requirement is the same notice the image model gets: its reason, what to do, and the door, in one box.
  const notice = popup.locator('[data-slot="den-hatch-gate"]');
  await expect(notice.getByText(DEN_HATCH_NEEDS_MODEL, { exact: true })).toBeVisible();
  await notice.getByRole("button", { name: HATCH_ADD_CONNECTION, exact: true }).click();
  await expect(page.locator('[data-slot="config-target-readout"]')).toHaveAttribute(
    "data-config-target",
    [ADD_CONNECTION_DOOR.group, ADD_CONNECTION_DOOR.sub, ADD_CONNECTION_DOOR.setting].join("/"),
  );
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
});

test("every pet tile shows its whole picture inside its art box in every category, and a pick previews in the habitat once the popup closes", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies("den-pet-tiles", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  // Surprise me is not a pick: the pack's grid shows no tile as chosen until the user picks one.
  const pets = popup.getByRole("radiogroup", { name: HATCH_PET_LABEL, exact: true });
  await expect(pets.getByRole("radio", { checked: true })).toHaveCount(0);
  // A temperament is a choice its words name: no picture area, only its emote beside the name.
  const curious = popup.getByRole("radio", { name: HATCH_TEMPERAMENT_WORDS.curious.label, exact: true });
  await expect(curious.locator('[data-slot="picker-cell-art"]')).toBeHidden();
  await expect(curious.locator('[data-slot="picker-cell-meta"] [data-slot="sprite"]')).toHaveCount(1);
  // The pet kinds run past the pane, and the strip says so with the shell's edge fade: the end that hides tabs dissolves,
  // and the other end does once the strip has scrolled.
  const tabs = popup.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true });
  await expect(tabs).toHaveAttribute("data-fade-end", "");
  await expect(tabs).not.toHaveAttribute("data-fade-start", "");
  await tabs.evaluate((strip) => {
    strip.scrollLeft = strip.scrollWidth;
  });
  await expect(tabs).toHaveAttribute("data-fade-start", "");
  await expect(tabs).not.toHaveAttribute("data-fade-end", "");

  let tiles = 0;
  for (const category of PACK.categories) {
    await tabs.getByRole("tab", { name: category, exact: true }).click();
    const panel = popup.getByRole("tabpanel", { name: category, exact: true });
    const art = panel.locator('[data-slot="picker-cell-art"]');
    await expect(art.first()).toBeVisible();
    const overshoot = await art.evaluateAll((boxes) =>
      boxes.map((box) => {
        const outer = box.getBoundingClientRect();
        const inner = (box.querySelector('[data-slot="sprite"]') ?? box).getBoundingClientRect();
        return Math.max(outer.left - inner.left, inner.right - outer.right, outer.top - inner.top, inner.bottom - outer.bottom);
      }),
    );
    tiles += overshoot.length;
    for (const reach of overshoot) {
      expect(reach).toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
    }
  }
  // The control: the sweep reached every creature the pack offers.
  expect(tiles).toBe(Object.keys(PACK.creatures).length);

  // A pick is the habitat's familiar beside the cocoon, which the Den shows once the popup is out of the way. A pack pet
  // also outranks nothing: picked while Draw my own is chosen, the look follows the pick back to the surprise, so the
  // pack pet is the pet the hatch sends rather than a drawing it would lose to.
  await popup.getByRole("radio", { name: HATCH_LOOK_DRAWN, exact: true }).click();
  await expect(popup.getByRole("radio", { name: HATCH_LOOK_DRAWN, exact: true })).toBeChecked();
  await tabs.getByRole("tab", { name: PICK.category, exact: true }).click();
  const pickedPet = popup.getByRole("radio", { name: PICK.name, exact: true });
  // The pets are pictures: the picture area shows.
  await expect(pickedPet.locator('[data-slot="picker-cell-art"]')).toBeVisible();
  await pickedPet.click();
  await expect(pickedPet).toBeChecked();
  await expect(popup.getByRole("radio", { name: HATCH_LOOK_SURPRISE, exact: true })).toBeChecked();
  await expect(page.getByRole("img", { name: `${HATCH_PREVIEW_LABEL}: ${PICK.name}`, exact: true })).toHaveCount(0);
  await popup.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole("img", { name: `${HATCH_PREVIEW_LABEL}: ${PICK.name}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: DEN_COCOON_NUDGE_NAME, exact: true })).toBeVisible();
});

test("closing the hatch popup gives focus back to the Den's Hatch", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-hatch-focus", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // The Hatch opens the popup with no dialog trigger of its own, so Base UI has nowhere to return focus unless the popup
  // names it: the close hands focus back to the control the reader pressed.
  const hatch = page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true });
  const popup = await openHatchPopup(page);
  await popup.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(hatch).toBeFocused();
});

test("the hatch offers only models that make tool calls, a model that refuses background work disabled with its reason", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-hatch-models", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const chatOnly = await generationModel(caller, { label: "Talker", tools: false, allowBackground: true });
  const foreground = await generationModel(caller, { label: "Foreground", tools: true, allowBackground: false });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  const picker = popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true });
  await expect(picker).toBeVisible();
  // The one required step comes before the folded choices, so it is never scrolled past.
  const top = async (locator: Locator): Promise<number> => (await locator.boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  const more = popup.getByRole("button", { name: HATCH_MORE_CHOICES_ACTION, exact: true });
  expect(await top(picker)).toBeLessThan(await top(more));
  await openHatchChoices(popup);
  const optional = [
    popup.getByRole("textbox", { name: HATCH_NAME_LABEL, exact: true }),
    popup.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }),
    popup.getByRole("radio", { name: HATCH_TEMPERAMENT_WORDS.curious.label, exact: true }),
  ];
  for (const later of optional) {
    expect(await top(picker)).toBeLessThan(await top(later));
  }
  await expect(popup.getByText(HATCH_MODEL_NONE, { exact: true })).toHaveCount(0);
  await picker.click();
  const refused = page.getByRole("option", { name: foreground.summary });
  await expect(refused).toBeDisabled();
  await expect(refused).toContainText(bindRefusal({ allowBackground: false }, BUDDY_TASK) ?? "");
  await expect(page.getByRole("option", { name: chatOnly.summary })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const hatch = popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true });
  await expect(hatch).toBeDisabled();
  await expect(hatch).toHaveAccessibleDescription(DEN_HATCH_NEEDS_MODEL);
  // With a model to pick, the notice's door is the picker.
  await popup.getByRole("button", { name: HATCH_MODEL_PICK_ACTION, exact: true }).click();
  await expect(picker).toBeFocused();
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
});

test("a picked model hatches the buddy with the picked name, temperament and pet, and binds the buddy role to it", async ({ corpus, mount, page }) => {
  // The soul switch is on by default, so the hatch asks the picked model for a soul; the user's own name wins over its.
  using replies = finiteReplies<ScriptedReply>("den-hatch-picked", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  await popup.getByRole("textbox", { name: HATCH_NAME_LABEL, exact: true }).fill(PET_NAME);
  await popup.getByRole("radio", { name: HATCH_TEMPERAMENT_WORDS.curious.label, exact: true }).click();
  await popup.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }).getByRole("tab", { name: PICK.category, exact: true }).click();
  await popup.getByRole("radio", { name: PICK.name, exact: true }).click();
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  const hatch = popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true });
  await expect(popup.getByText(DEN_HATCH_NEEDS_MODEL, { exact: true })).toHaveCount(0);
  await hatch.click();
  // The popup closes before the hatch is sent, so the cocoon plays in the Den rather than behind the form.
  await expect(popup).toHaveCount(0);

  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.companion()).toMatchObject({
    name: PET_NAME,
    temperament: "curious",
    pet: { pack: BUDDY_PET_DEFAULT.pack, creature: PICK.id },
  });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)?.binding?.connectionId).toBe(model.id);
});

/** The familiar's pane: the shell's details pane around the band and the Familiar tab. */
function familiarPane(page: Page): Locator {
  return page.getByRole("complementary", { name: contextPaneLabel(DEN_SECTION_LABEL), exact: true });
}

test("a hatch whose companion read is still in flight names the load in the pane, and the name lands when it settles", async ({ corpus, mount, page }) => {
  // The pane mounts only after the hatch, so its companion read STARTS after the Den is interactive. Held here, the read
  // is provably in flight: the pane must name what it waits for, never stand as unnamed grey bars. The app-ready
  // marker the snapshot gates on is stamped by the production entry, which a CT story does not mount; the hatch's own
  // completion (`DEN_NO_SESSION_TITLE`) is the same "the Den is up" fact at this layer.
  using replies = finiteReplies<ScriptedReply>("den-hatch-pending-pane", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  const companionRead = trpcHold<"buddy.companion">();
  await serveDen(page, corpus, caller, { "buddy.companion": companionRead });
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  await popup.getByRole("textbox", { name: HATCH_NAME_LABEL, exact: true }).fill(PET_NAME);
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();

  const pane = familiarPane(page);
  // Both guarded regions read the companion, so both name the wait in visible words, and every stand-in bar sits inside
  // the named region whose settled shape it holds. Each region's line is asserted inside that region: bars
  // under a name only a screen reader hears fail the case.
  const bandPending = pane.getByRole("status", { name: DEN_BAND_LOADING_NAME, exact: true });
  const familiarPending = pane.getByRole("status", { name: DEN_FAMILIAR_LOADING_NAME, exact: true });
  await expect(bandPending).toBeVisible();
  await expect(familiarPending).toBeVisible();
  await expect(bandPending.getByText(DEN_LOADING_LINE, { exact: true })).toBeVisible();
  await expect(familiarPending.getByText(DEN_FAMILIAR_LOADING_NAME, { exact: true })).toBeVisible();
  const bars = await pane.locator('[data-slot="skeleton"]').count();
  expect(bars).toBeGreaterThan(0);
  await expect(pane.getByRole("status").locator('[data-slot="skeleton"]')).toHaveCount(bars);
  // The familiar is not on screen yet, so no name stands in for it.
  await expect(pane.getByRole("heading", { level: 2, name: PET_NAME, exact: true })).toHaveCount(0);

  // The read settles LATE, never not at all: the moment the server answers, the band names the familiar.
  companionRead.release(await caller.buddy.companion());
  await expect(pane.getByRole("heading", { level: 2, name: PET_NAME, exact: true })).toBeVisible();
  await expect(pane.getByText(DEN_LOADING_LINE, { exact: true })).toHaveCount(0);
  await expect(pane.getByText(DEN_FAMILIAR_LOADING_NAME, { exact: true })).toHaveCount(0);
  await expect(bandPending).toHaveCount(0);
  await expect(familiarPending).toHaveCount(0);
});

test("a hatched familiar's name reaches its pane, so the post-hatch read settles rather than hanging", async ({ corpus, mount, page }) => {
  // No hold: this is the production path the snapshot caught mid-read. If the read never settled, the name would never
  // arrive and this case would fail on its own wait rather than on a timing assumption.
  using replies = finiteReplies<ScriptedReply>("den-hatch-pane-name", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  await popup.getByRole("textbox", { name: HATCH_NAME_LABEL, exact: true }).fill(PET_NAME);
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();

  const pane = familiarPane(page);
  await expect(pane.getByRole("heading", { level: 2, name: PET_NAME, exact: true })).toBeVisible();
  await expect(pane.getByRole("status", { name: DEN_BAND_LOADING_NAME, exact: true })).toHaveCount(0);
});

test("the soul switch is on by default, so an unnamed buddy takes the name its model writes", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<ScriptedReply>("den-hatch-soul", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  await expect(popup.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true })).toBeChecked();
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  // The reply plan's disposal proves the one soul call; the name is the model's.
  expect((await caller.buddy.companion()).name).toBe("Moss");
});

test("with the soul switch off the hatch calls no model and the buddy keeps no name it did not get", async ({ corpus, mount, page }) => {
  // An empty plan: any model call overdraws it, and its disposal fails the case.
  using replies = finiteReplies<ScriptedReply>("den-hatch-no-soul", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await openHatchChoices(popup);
  const soul = popup.getByRole("switch", { name: HATCH_SOUL_LABEL, exact: true });
  await soul.click();
  await expect(soul).not.toBeChecked();
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect((await caller.buddy.companion()).name).toBeNull();
});

test("a pick the server refuses at the hatch is said beside Hatch, and nothing hatches", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-hatch-refused", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  // Background work is turned off after the pick, so the hatch's own judgement refuses it.
  await caller.connection.update({ connectionId: model.id, patch: { allowBackground: false } });
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();

  // The popup closes on its way to the hatch; the refusal is said beside the Den's Hatch, naming the buddy's work, the
  // subject the hatch form passes to the binding refusal's line.
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: HATCH_MODEL_SUBJECT })).toBeVisible();
  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
});

test("a connection whose window is guessed says where to state it, and the same pick hatches once the connection states it", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies<ScriptedReply>("den-hatch-guessed-window", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  // The row a person adds for their own server: it reports nothing, so the familiar would run on the 8192-token guess.
  const guessed = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "My server",
    allowBackground: true,
    declared: { kind: "generation", generation: { input: ["text"], tools: { parallel: false } }, server: { detectServer: false } },
  });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: connectionSummary(guessed) }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(popup).toHaveCount(0);

  // The refusal is said beside Hatch — inside the hatch itself, not a toast that passes in five seconds — naming the pick
  // the popup is no longer showing, with the door to that connection's window row, and it leaves the row on offer.
  const refusal = page.locator('[data-slot="den-hatch"]').getByRole("alert").filter({ hasText: "My server" });
  await expect(refusal).toBeVisible();
  await expect(refusal.getByRole("button", { name: SET_CONTEXT_WINDOW_NAME, exact: true })).toBeVisible();
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });

  // Stating the window on the connection is the whole fix, and the same pick hatches.
  await caller.connection.update({
    connectionId: guessed.id,
    patch: {
      declared: {
        kind: "generation",
        generation: { input: ["text"], tools: { parallel: false }, context: { window: 32_000 } },
        server: { detectServer: false },
      },
    },
  });
  const again = await openHatchPopup(page);
  await again.locator('[data-slot="dialog-footer"]').getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)?.binding?.connectionId).toBe(guessed.id);
});

test("Surprise me hatches a random creature and temperament under the name its model writes", async ({ corpus, mount, page }) => {
  using replies = finiteReplies<ScriptedReply>("den-hatch-surprise", [{ structured: { name: "Moss", personality: "Quiet and kind." } }]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // The cocoon is the only picture before the hatch, so the surprise's creature is not given away.
  await expect(page.getByRole("img", { name: new RegExp(`^${RegExp.escape(HATCH_PREVIEW_LABEL)}: `, "u") })).toHaveCount(0);
  const popup = await openHatchPopup(page);
  // Surprise me is the default look: the user picks no creature and no temperament, and the hatch still has both.
  await expect(popup.getByRole("radio", { name: HATCH_LOOK_SURPRISE, exact: true })).toBeChecked();
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();

  const companion = await caller.buddy.companion();
  // The name is the model's: the hatch left the name empty, and the reply plan's disposal proves its one soul call.
  expect(companion.name).toBe("Moss");
  expect(BUDDY_TEMPERAMENTS).toContain(companion.temperament);
  expect(companion.pet.pack).toBe(BUDDY_PET_DEFAULT.pack);
  expect(companion.pet.pack === BUDDY_PET_DEFAULT.pack && Object.hasOwn(PACK.creatures, companion.pet.creature)).toBe(true);
});

test("Draw my own with no Image generation model says why, opens Model roles, and cannot hatch", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-hatch-draw-no-role", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  const model = await generationModel(caller, { label: "Builder", tools: true, allowBackground: true });
  // The corpus owner draws on a model the corpus binds; the case is a user with none.
  await caller.connection.setBinding({ task: "generateImage", connectionId: null });
  expect((await caller.connection.listBindings()).find((view) => view.task === "generateImage")?.resolved ?? null).toBeNull();
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const popup = await openHatchPopup(page);
  await popup.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: model.summary }).click();
  await popup.getByRole("radio", { name: HATCH_LOOK_DRAWN, exact: true }).click();
  // The choice says why it cannot draw, and the held Hatch names that same reason.
  await expect(popup.getByText(HATCH_IMAGE_NO_ROLE, { exact: true })).toBeVisible();
  const hatch = popup.getByRole("button", { name: HATCH_CONFIRM_ACTION, exact: true });
  await expect(hatch).toBeDisabled();
  await expect(hatch).toHaveAccessibleDescription(HATCH_IMAGE_NO_ROLE);
  await popup.getByRole("button", { name: MODEL_ROLES_OPEN_NAME, exact: true }).click();
  await expect(page.locator('[data-slot="config-target-readout"]')).toHaveAttribute(
    "data-config-target",
    [MODEL_ROLES_DOOR.group, MODEL_ROLES_DOOR.sub, ""].join("/"),
  );
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  expect(await caller.buddy.hatchRun()).toBeNull();
});

test("the habitat shows the companion, its bond and context meters announce what they show, and a treat moves its line and its warmth", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies("den-habitat", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  const before = await caller.buddy.companion();
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
  await expect(page.getByText(DEN_MOOD_LINE[before.mood], { exact: true })).toBeVisible();
  const warmth = page.getByRole("meter", { name: DEN_STAT_WORDS.warmth, exact: true });
  await expect(warmth).toHaveAttribute("aria-valuenow", String(before.stats.warmth));
  // A screen reader hears the bond's tier and its unit, and the context's unit, as the readout beside each bar says them.
  const context = await caller.buddy.context({ sessionId: session.id });
  await expect(page.getByRole("meter", { name: DEN_BOND_LABEL, exact: true })).toHaveAttribute(
    "aria-valuetext",
    denBondReadout(DEN_BOND_TIER_WORDS[before.bond.tier], before.bond.xp, before.bond.nextTierXp),
  );
  // The number sits in the bar's own row, beside it.
  await expect(
    page
      .locator('[data-slot="den-bond"]')
      .getByText(denBondReadout(DEN_BOND_TIER_WORDS[before.bond.tier], before.bond.xp, before.bond.nextTierXp), { exact: true }),
  ).toBeVisible();
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  await expect(page.getByRole("meter", { name: DEN_CONTEXT_LABEL, exact: true })).toHaveAttribute(
    "aria-valuetext",
    denContextReadout(context.fill, context.size),
  );

  await giveTreat(page);
  await expect(warmth).toHaveAttribute("aria-valuenow", String(before.stats.warmth + 1));
  // The treat is a host event the familiar reacts to, so the bubble says its line in place of the mood's own.
  const fed = await caller.buddy.companion();
  expect(fed).toMatchObject({ mood: "playful", reaction: { event: "fed" } });
  await expect(page.locator('[data-slot="den-line"]')).toHaveText(present(fed.reaction).line);
});

test("the sleep row writes the idle timer, turns it to never, and brings the count back", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-sleep", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.startSession({ name: SESSION });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const idle = async (): Promise<unknown> => (await caller.settings.getUserSettings()).config.buddy.idleMinutes;
  await page.getByRole("button", { name: DEN_OPEN_SETTINGS, exact: true }).click();

  // The house row under the Den's own teach scope: its catalog leaf, its teaching copy, its action cell.
  const row = page.locator('[data-slot="den-sleep"] [data-slot="setting-row"]');
  await expect(row).toHaveAttribute("data-setting", "idle-minutes");
  await expect(row.locator('[data-slot="field-description"]')).toHaveText(settingGloss(CONFIG_CATALOG.buddy.sleep.settings["idle-minutes"].teach.summary));
  await expect(row.locator('[data-slot="setting-row-actions"]')).toHaveCount(1);

  const sleeps = page.getByRole("switch", { name: IDLE_MINUTES_LABEL, exact: true });
  const minutes = page.getByRole("textbox", { name: DEN_SLEEP_MINUTES_LABEL, exact: true });
  await expect(sleeps).toBeChecked();
  await expect(minutes).toHaveValue(String(BUDDY_IDLE_MINUTES_DEFAULT));
  await minutes.fill(String(SHORT_IDLE));
  await minutes.blur();
  await expect.poll(idle).toBe(SHORT_IDLE);

  await sleeps.click();
  await expect(minutes).toHaveCount(0);
  await expect.poll(idle).toBe("never");

  await sleeps.click();
  await expect(minutes).toHaveValue(String(SHORT_IDLE));
  await expect.poll(idle).toBe(SHORT_IDLE);
});

test("a hatched, idle Den shows the session's console and sends a message as a queued build that holds the prompt", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-idle", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS.idle, { exact: true })).toBeVisible();
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await prompt.fill(ASK);
  await page.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();

  // The message joins the transcript when the build runs; until then the prompt has taken it and the build is queued.
  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  await expect(prompt).toHaveValue("");
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).toBeDisabled();
  await expect(prompt).toHaveAccessibleDescription(DEN_BUSY_NOTE);
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  await expect(page.getByRole("button", { name: WORKSHOP_STOP_NAME, exact: true })).toBeVisible();
  const [build] = await caller.workloads.list({ kind: "buddy-build" });
  expect(build).toMatchObject({ status: "queued", params: { sessionId: session.id, text: ASK } });
});

test("a finished build shows in the Workshop's log with the buddy's reply and the Finished state", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-finished", [step([], REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS.finished, { exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(REPLY);
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  const log = page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true });
  await expect(log).toContainText(REPLY);
  // The reply's step carries what it spent; the scripted connection has no cost, so it reads tokens only.
  await expect(log).toContainText(workshopSpend(STEP_TOKENS, null));
  await expect(page.getByRole("button", { name: WORKSHOP_STOP_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).toHaveCount(0);
});

test("a build stopped at the workspace limit says so, and raising the limit resumes it", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-capped", [step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }])]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await caller.buddy.setLimit({ sessionId: session.id, limit: { tokens: ONE_STEP_LIMIT, usd: null } });
  const capped = await caller.buddy.send({ sessionId: session.id, text: ASK });
  await runBuild(root, capped.id);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS.capped, { exact: true })).toBeVisible();
  // The step's write was refused before it ran, because the next send (the step's reported usage) would pass the
  // limit: both the console and the Workshop say the stop and the estimate it weighed.
  const estimate = workshopLimitEstimateLine(STEP_TOKENS);
  // The console closes on the stop rather than an empty line, and its raise action opens the Workshop's limit.
  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(WORKSHOP_CAPPED_LINE);
  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(estimate);
  await page.getByRole("button", { name: DEN_RAISE_LIMIT_ACTION, exact: true }).click();
  await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
  await expect(page.getByRole("status").filter({ hasText: WORKSHOP_CAPPED_LINE })).toContainText(estimate);
  // The call the gate refused before it ran answers in the registry's `{ error }` shape; the log prints its reason, not
  // the JSON it arrived in.
  const buildLog = page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true });
  await expect(buildLog).toContainText("refused: the workspace limit");
  await expect(buildLog).not.toContainText(`{"error"`);
  await expect(page.getByRole("meter", { name: WORKSHOP_BUDGET_TOKENS_LABEL, exact: true })).toBeVisible();
  // The scripted connection has no cost, so the editor offers its token half and no money half.
  const limit = page.getByRole("textbox", { name: WORKSHOP_LIMIT_TOKENS_NAME, exact: true });
  await expect(limit).toBeVisible();
  await expect(page.getByRole("textbox", { name: WORKSHOP_LIMIT_USD_NAME, exact: true })).toHaveCount(0);
  await limit.fill(String(RAISED_LIMIT));
  await page.getByRole("button", { name: WORKSHOP_LIMIT_SAVE, exact: true }).click();

  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  expect((await caller.buddy.budget({ sessionId: session.id })).workspace?.limit).toEqual({ tokens: RAISED_LIMIT, usd: null });
  const builds = await caller.workloads.list({ kind: "buddy-build" });
  expect(builds.find((row) => row.status === "queued")).toMatchObject({ params: { sessionId: session.id, resumes: capped.id } });
});

test("the console prints each check run, and a build stopped on failing checks closes on the checker's own output", async ({ corpus, mount, page }) => {
  // Each check is a real typecheck of the workspace in the guest, so the case runs long.
  test.slow();
  // The run of failing checks the server stops on. The reply plan's disposal fails the case if the server stops sooner
  // or later.
  const failingRun = 3;
  const bashCheck = step([{ name: "bash", args: { script: "check" } }]);
  using replies = finiteReplies<ScriptedReply>("den-failed-checks", [
    step([{ name: "write", args: { path: "main.ts", content: "const count: number = 3;\nvoid count;\n" } }]),
    bashCheck,
    step([{ name: "write", args: { path: "main.ts", content: 'const count: number = "three";\nvoid count;\n' } }]),
    ...Array.from({ length: failingRun }, () => bashCheck),
    // A failed build asks the buddy's own model for its line, past the cooldown.
    { structured: { line: "Oh no." } },
  ]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  const [build] = await caller.workloads.list({ kind: "buddy-build" });
  const failed = build?.kind === "buddy-build" && !build.poison ? build.result?.failedCheck : undefined;
  expect(failed?.output).toMatch(/not assignable to type 'number'/u);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS["failed-checks"], { exact: true })).toBeVisible();
  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  // Every step of the build ran between the ask and no reply, so the whole session is ONE run: its checks and their
  // verdicts sit inside that row's disclosure, which opens on the work the build really did.
  await log.getByRole("button", { expanded: false }).click();
  await expect(log.getByText(DEN_CHECK_PASSED_LINE)).toHaveCount(1);
  await expect(log.getByText(denCheckFailedLine(failed?.exitCode ?? 0))).toHaveCount(failingRun);
  await expect(log).toContainText(DEN_FAILED_CHECKS_LINE);
  await expect(log).toContainText(failed?.output.split("\n", 1)[0] ?? "");
  await expect(page.getByRole("button", { name: DEN_RAISE_LIMIT_ACTION, exact: true })).toHaveCount(0);
});

test("a build whose model provider refuses the connection closes the console on a host line saying the model is out of reach", async ({
  corpus,
  mount,
  page,
}) => {
  using replies = finiteReplies<ScriptedReply>("den-provider-failed", [MODEL_REFUSES]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS["provider-failed"], { exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(WORKSHOP_UNREACHABLE_LINE);
  // Positive control on the edge: the build ended as the provider's failure, not as a failed build.
  const [build] = await caller.workloads.list({ kind: "buddy-build" });
  expect(build).toMatchObject({ status: "succeeded", result: { end: "provider-failed" } });
});

test("the Workshop's build log prints a bash call's exit and output as fields, not the JSON it answered with", async ({ corpus, mount, page }) => {
  const printed = "hello from the guest";
  using replies = finiteReplies<ScriptedReply>("den-bash-fields", [step([{ name: "bash", args: { script: `echo ${printed}` } }]), step([], REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  // The tool's own answer, read back: JSON that carries the output as an escaped string.
  const [call] = (await caller.buddy.transcript({ sessionId: session.id })).filter((entry) => entry.kind === "tool");
  expect(call?.kind === "tool" ? call.result : "").toContain(`"exitCode"`);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();

  const log = page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true });
  await expect(log).toContainText(denBashExitLine(0));
  await expect(log).toContainText(printed);
  await expect(log).not.toContainText(`"exitCode"`);
});

test("a build that broke says so in the console, keeps the server's reason under Details in Changes, and the pet holds its hurt recoil", async ({
  corpus,
  mount,
  page,
}) => {
  // A first step that fills the context, so the next one compacts first; the model answers the compaction with no summary
  // twice, so the loop fails the build and names why.
  const smallSize = 20_000;
  const overflow = { promptTokens: smallSize - 1000, completionTokens: 10 };
  using replies = finiteReplies<ScriptedReply>("den-build-broke", [
    { ...step([{ name: "bash", args: { script: "echo hi" } }]), usage: overflow },
    step([], "no summary"),
    step([], "still no summary"),
  ]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  await caller.buddy.setContextSize({ tokens: smallSize });
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  const [build] = await caller.workloads.list({ kind: "buddy-build" });
  // The reason is the server's own, read back through the door: a failed build, with a named failure.
  expect(build).toMatchObject({ status: "failed", error: expect.stringMatching(/\S/u) });
  const reason = build?.error ?? "";
  // Reduced motion holds a playing pose on its first frame, so the held frame below is the one the pose itself asks for.
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark", contrast: "no-preference", forcedColors: "none" });
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS.failed, { exact: true })).toBeVisible();
  // The kit's hurt rows open on a white or red flash frame, so the pose holds the row's last frame, the recoil itself.
  const pet = page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true });
  await expect(pet).toHaveAttribute("data-pose", "hurt");
  await expect(pet).toHaveAttribute("data-frame", String(present(PACK.creatures[BUDDY_PET_DEFAULT.creature]).sprite.rows.hurt.frames - 1));
  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(log).toContainText(DEN_BUILD_FAILED_LINE);
  // The server's reason names hosts, models and codes, so the console points at it rather than printing it.
  await expect(log).toContainText(DEN_BUILD_FAILED_DETAIL_HINT);
  await expect(log).not.toContainText(reason);
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  const detail = page.locator('[data-slot="workshop-failure-detail"]');
  await expect(detail).toBeHidden();
  await page.getByRole("button", { name: WORKSHOP_FAILURE_DETAILS, exact: true }).click();
  await expect(detail).toHaveText(reason);
});

test("a proposal's Review lands on the session's Changes and its approval screen, and approving installs the plugin", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-approval", [
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
    step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
    step([], REPLY),
  ]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  // The corpus owner already holds plugins; the case reads only the one the approval installs.
  const held = new Set((await caller.plugin.list()).map((plugin) => plugin.id));
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(page.getByText(BUILD_STATE_WORDS.proposal, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
  await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
  await expect(page.getByRole("table", { name: WORKSHOP_FILES_NAME, exact: true }).getByText(PLUGIN_MANIFEST_ENTRY, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true }).click();

  await expect(page.getByText(BUILD_STATE_WORDS.finished, { exact: true })).toBeVisible();
  expect((await caller.plugin.list()).filter((plugin) => !held.has(plugin.id))).toMatchObject([{ slug: "dice-roller", status: "disabled" }]);
});

test("a build notice's deep link opens that build's session on its Changes, not the newest one", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-deep-link", [step([], REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const built = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: built.id, text: ASK })).id);
  // A later session is what the Den shows with no deep link, so the link has to move it.
  root.clock.advance(MS_PER_MINUTE);
  const newest = await caller.buddy.startSession({ name: "later" });
  expect((await caller.buddy.listSessions()).toSorted((a, b) => b.updatedAt - a.updatedAt)[0]?.id).toBe(newest.id);
  await serveDen(page, corpus, caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, { deepLink: built.id });

  await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
  await expect(page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true })).toContainText(REPLY);
  await expect(sessionRow(page, SESSION)).toHaveAttribute("aria-current", "true");
});

// The looks the Den is shot in: Hearth (no seed), each dark and light seed the owner named, and a dark and a light custom
// theme a user builds. The art takes its color from each, so these shots are the pane's visual evidence.
const LOOKS = [
  { name: "hearth" },
  { name: "mocha", seed: "mocha" },
  { name: "light", seed: "light" },
  { name: "custom-dark", tokens: DARK_CUSTOM_THEME },
  { name: "custom-light", tokens: LIGHT_TONE_THEME },
] as const satisfies readonly { readonly name: string; readonly seed?: string; readonly tokens?: object }[];

async function setSeed(page: Page, seed: string | null): Promise<void> {
  await page.evaluate((name) => {
    if (name === null) {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.dataset["theme"] = name;
    }
  }, seed);
}

for (const look of LOOKS) {
  for (const regime of REGIMES) {
    test(`the hatch and the Den in the ${look.name} look at ${regime.name} width`, async ({ corpus, mount, page }, testInfo) => {
      // A build that leaves a plugin, so the Workshop shows the approval screen and its diff of a one-line manifest.
      using replies = finiteReplies(`den-look-${look.name}-${regime.name}`, [
        step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
        step([], REPLY),
      ]);
      await using root = await buddyHarness(() => replies.take());
      await page.setViewportSize(regime.viewport);
      const fresh = await buddyUser(root, false);
      await serveDen(page, corpus, fresh);
      const seed = "seed" in look ? look.seed : null;
      const tokens = "tokens" in look ? { tokens: look.tokens } : {};
      await denViewport(page, regime.width);
      const hatch = await mount<typeof DenStory>(STORY, { ...tokens });
      // The list is the whole screen on a phone, so the hatch is reached through its door there; a desktop has the form beside the list.
      if (regime.name === "phone") {
        await page.getByRole("button", { name: DEN_LIST_HATCH_ACTION, exact: true }).click();
      }
      await expect(page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true })).toBeVisible();
      // The providers apply the user's own appearance on mount, so the seed goes on after it.
      await setSeed(page, seed);
      await testInfo.attach(`hatch-${look.name}-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      // The popup is where the hatch is chosen, so it is shot as its own surface.
      await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
      await expect(page.getByRole("dialog", { name: HATCH_POPUP_TITLE, exact: true })).toBeVisible();
      await testInfo.attach(`hatch-popup-${look.name}-${regime.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await hatch.unmount();

      const caller = await buddyUser(root, true);
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
      await page.unrouteAll();
      await serveDen(page, corpus, caller);
      await denViewport(page, regime.width);
      await mount<typeof DenStory>(STORY, { ...tokens });
      await expect(page.getByText(BUILD_STATE_WORDS.proposal, { exact: true })).toBeVisible();
      await setSeed(page, seed);
      await testInfo.attach(`den-${look.name}-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
      await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
      await expect(page.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toBeVisible();
      await testInfo.attach(`workshop-${look.name}-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  }
}

/** The proposal state's Den and Workshop at both widths in the shipped default theme, attached as the pane's visual evidence. */
for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport });
    test("the Den and the Workshop hold a proposal at this width", async ({ corpus, mount, page }, testInfo) => {
      using replies = finiteReplies("den-shots", [
        step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
        step([], REPLY),
      ]);
      await using root = await buddyHarness(() => replies.take());
      const caller = await buddyUser(root, true);
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
      await serveDen(page, corpus, caller);
      await denViewport(page, regime.width);
      await mount<typeof DenStory>(STORY, {});
      await expect(page.getByText(BUILD_STATE_WORDS.proposal, { exact: true })).toBeVisible();
      await testInfo.attach(`den-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
      await expect(page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeChecked();
      await expect(page.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toBeVisible();
      await testInfo.attach(`workshop-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  });
}
