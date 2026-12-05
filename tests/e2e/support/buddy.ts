// The buddy's e2e machinery: the calls a buddy spec seeds and reads through, the rig that turns the instance switch on,
// authors a tool-calling connection (to the live engine, or to a recorded provider tape), and takes all of it down again,
// and the Den's doors and rows as a spec walks them on either shell regime.
//
// Everything a spec asserts here is host-owned: a status, a notice row, a workload row, a transcript entry. Nothing reads
// the model's prose for meaning.

import type { AgentAction } from "@orb/contracts/identity";
import type { NotificationType } from "@orb/contracts/notifications";
import { ACTIVE_WORKLOAD_STATUSES, BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId, UserConnectionId } from "@orb/kit/ids";
import type { NewConnection } from "@orb/testkit/browser/spec";
import { TOOLS_DECLARED_CAPABILITY } from "@orb/tooling/floor/http/local-engine";
import { operatorKey, operatorKeyNamesForProvider, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { processEnvValue } from "@orb/tooling/floor/process/process-env";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { DEN_RAIL_NAMES, DEN_RAIL_STATE_PREFIX, DEN_SECTION_LABEL } from "#client/features/buddy/lib/buddy-copy.ts";
import { contentRegionName } from "#client/lib/context-pane-names.ts";
import { waitForAppReady } from "./chat-room.ts";
import { DEV_TARGET_ALLOWED, localEngineBaseUrl, setupEngineModel } from "./modes.ts";
import { openRailSection } from "./shell-nav.ts";
import { WAIT_STREAM_MS, WAIT_SURFACE_MS } from "./timeouts.ts";
import type { TrpcClientOutput } from "./trpc.ts";
import { engineConnectionInput, getUserSettings, tapeConnectionInput, trpc, updateSettingsSection } from "./trpc.ts";

/** What every scratch row a buddy spec creates starts with, so a crashed run's leftovers are recognizable. */
export const BUDDY_SCRATCH_PREFIX = "cb-e2e-";

/** The Den rail entry's name in any state: the bare label, or the label and the state it carries (working, asking,
 *  asleep, or a count waiting for approval). A phone's You sheet names the bare label. */
const DEN_RAIL_NAME = new RegExp(`^(?:${RegExp.escape(DEN_RAIL_NAMES.idle)}|${RegExp.escape(DEN_RAIL_STATE_PREFIX)}.+)$`, "u");

const BUDDY_NOTICE_PREFIX = "buddy-";

/** The notification kinds the buddy raises. */
export type BuddyNoticeType = Extract<NotificationType, `${typeof BUDDY_NOTICE_PREFIX}${string}`>;

type InboxItem = TrpcClientOutput<"notifications.list">["items"][number];
type WorkloadRow = TrpcClientOutput<"workloads.list">[number];

/** One buddy build's workload row. */
export type BuddyBuildRow = Extract<WorkloadRow, { readonly kind: typeof BUDDY_BUILD_WORKLOAD_KIND; readonly poison: false }>;

/** What the buddy is doing, as `buddy.status` reports it. */
export async function buddyActivity(): Promise<TrpcClientOutput<"buddy.status">["activity"]> {
  return (await trpc.buddy.status.query()).activity;
}

/** The caller's buddy builds, oldest first, those of `sessionId` alone when one is given. A build's row outlives its
 *  buddy's delete, so the unscoped list also holds every earlier case's builds. */
export async function buddyBuilds(sessionId?: BuddyBranchId): Promise<readonly BuddyBuildRow[]> {
  const rows = await trpc.workloads.list.query({ kind: BUDDY_BUILD_WORKLOAD_KIND });
  return rows
    .filter(
      (row): row is BuddyBuildRow => row.kind === BUDDY_BUILD_WORKLOAD_KIND && !row.poison && (sessionId === undefined || row.params.sessionId === sessionId),
    )
    .toSorted((a, b) => a.createdAt - b.createdAt);
}

/** The newest buddy build of `sessionId`, once one exists. */
export async function latestBuddyBuild(sessionId: BuddyBranchId): Promise<BuddyBuildRow | undefined> {
  return (await buddyBuilds(sessionId)).at(-1);
}

/** The builds that still hold their session: queued, running or being stopped. */
export async function activeBuddyBuilds(): Promise<readonly BuddyBuildRow[]> {
  const active: readonly string[] = ACTIVE_WORKLOAD_STATUSES;
  return (await buddyBuilds()).filter((row) => active.includes(row.status));
}

/**
 * Where the builds of `sessionId` stand: `"absent"` before the list shows a row, `"active"` while one holds the session,
 * `"ended"` once one exists and none is active.
 *
 * `absent` IS NOT "FINISHED". `buddy.send` queues the build and returns its ref, so a caller that has just sent can read
 * the row a beat later; a wait for "no active build" that treats an empty list as done judges a build that has not been
 * listed yet as one that has already ended — measured 2026-12-02: the install case returned its build wait in 317 ms
 * and judged a transcript no build had written.
 */
export async function buildsPhase(sessionId: BuddyBranchId): Promise<"absent" | "active" | "ended"> {
  const builds = await buddyBuilds(sessionId);
  if (builds.length === 0) {
    return "absent";
  }
  const active: readonly string[] = ACTIVE_WORKLOAD_STATUSES;
  return builds.some((row) => active.includes(row.status)) ? "active" : "ended";
}

/** Open one workspace session for the buddy to build in. */
export function startBuddySession(name: string): Promise<TrpcClientOutput<"buddy.startSession">> {
  return trpc.buddy.startSession.mutate({ name });
}

/** Send the buddy a message in a session, which queues a build. */
export function sendToBuddy(sessionId: BuddyBranchId, text: string): Promise<TrpcClientOutput<"buddy.send">> {
  return trpc.buddy.send.mutate({ sessionId, text });
}

/** The caller's newest notice of `type` about `sessionId`, or `undefined` while none has arrived. */
export async function buddyNotice(type: BuddyNoticeType, sessionId: BuddyBranchId): Promise<InboxItem | undefined> {
  const { items } = await trpc.notifications.list.query({});
  return items.find((item) => item.type === type && "sessionId" in item.payload && item.payload.sessionId === sessionId);
}

/**
 * What a session's builds left behind, as one line of JSON for a failing assertion's message: how the newest build ended,
 * each tool it called with its first arguments and result, and the notices raised about the session. It is a diagnostic
 * for the person reading a red; no case asserts on any of it.
 */
export async function buddyOutcome(sessionId: BuddyBranchId): Promise<string> {
  const build = await latestBuddyBuild(sessionId);
  const transcript = await trpc.buddy.transcript.query({ sessionId });
  const { items } = await trpc.notifications.list.query({});
  return JSON.stringify({
    build: build === undefined ? null : { status: build.status, end: build.result?.end ?? null, steps: build.result?.steps ?? null, error: build.error },
    tools: transcript.flatMap((entry) =>
      entry.kind === "tool" ? [{ name: entry.name, isError: entry.isError, arguments: entry.arguments.slice(0, 160), result: entry.result.slice(0, 200) }] : [],
    ),
    reply: build?.result?.reply.slice(0, 300) ?? null,
    notices: items.flatMap((item) => ("sessionId" in item.payload && item.payload.sessionId === sessionId ? [item.type] : [])),
  });
}

async function dismissBuddyNotices(): Promise<void> {
  const { items } = await trpc.notifications.list.query({});
  for (const item of items.filter((candidate) => candidate.type.startsWith(BUDDY_NOTICE_PREFIX))) {
    await trpc.notifications.dismiss.mutate({ notificationId: item.id });
  }
}

/** Stop every running build, then delete the buddy with its sessions. A build holds its session, so the delete waits for
 *  the stop to settle. */
async function removeBuddy(): Promise<void> {
  if (!(await trpc.buddy.status.query()).hatched) {
    return;
  }
  for (const row of await activeBuddyBuilds()) {
    await trpc.workloads.cancel.mutate({ id: row.id });
  }
  await expect.poll(async () => (await activeBuddyBuilds()).length, { timeout: WAIT_STREAM_MS }).toBe(0);
  await trpc.buddy.delete.mutate();
}

/** A set-up buddy stack: the connection its model rides on. Disposing it takes down everything the rig made. */
export interface BuddyRig extends AsyncDisposable {
  readonly connectionId: UserConnectionId;
  /** The scratch connection's label, which the hatch picker lists it under. */
  readonly connectionLabel: string;
  /** The model id the hatch ran on — the scorecard's provenance line. */
  readonly model: string;
  /** The LOCAL ENGINE lane this rig's buddy runs on, named so a case can ask the engine's `/running` whether it is
   *  still resident; `null` for a tape or hosted arm, which touch no local engine and must never be probed for a
   *  swap. On llama-swap this is the CONFIGURED lane id: `/running` lists what is loaded under that id, so a pin by
   *  alias would read as absent (see `engineConnectionInput`). */
  readonly engineLane: string | null;
}

/** A loopback tape peer (`support/tape-provider.ts`) the rig plays the buddy's model from instead of the live engine. */
export interface BuddyRigTape {
  readonly baseUrl: string;
  readonly model: string;
}

/** A hosted provider the rig plays the buddy's model through: the key reaches the app only as
 *  `credentials.add`'s body, and the rig deletes the credential row it made when it disposes. */
export interface BuddyRigHosted {
  readonly providerId: string;
  readonly model: string;
  /** The secret itself. Never printed, never stored on a row, never returned by a read. */
  readonly key: string;
}

/** The model a scorecard run measures, or `{}` to let the rig resolve the engine's own first lane. */
export interface BuddyScorecardArm {
  readonly model?: string;
  readonly hosted?: BuddyRigHosted;
}

const SCORECARD_MODEL_ENV = "E2E_BUDDY_SCORECARD_MODEL";

/**
 * The scorecard arm this run measures, from `E2E_BUDDY_SCORECARD_MODEL`: a bare id pins a lane on the local engine, and
 * `provider:model` measures a hosted provider. The hosted arm is OPT-IN by that name so a routine live run never spends
 * a hosted call; its key is read by NAME through the operator key table (the process env wins over the main checkout's
 * `.env`), the same door snap's stage seed uses. Nothing here prints a value.
 *
 * With no env the arm is the engine's own choice, and the row names the model it resolved (`rig.model`). It cannot be
 * pinned to a lane the engine does not LIST: the hatch refuses a window only the resolver guessed, and the engine states
 * a window for the ids in its list — an alias it serves on request has none. A pin is for a host whose list names it.
 */
export function scorecardArm(): BuddyScorecardArm {
  const selected = processEnvValue(SCORECARD_MODEL_ENV)?.trim() ?? "";
  if (selected === "") {
    return {};
  }
  const separator = selected.indexOf(":");
  if (separator === -1) {
    return { model: selected };
  }
  const providerId = selected.slice(0, separator);
  const model = selected.slice(separator + 1);
  if (providerId === "" || model === "") {
    throw new Error(`${SCORECARD_MODEL_ENV}=${selected} is neither a model id nor provider:model`);
  }
  const names = operatorKeyNamesForProvider(providerId);
  if (names.length === 0) {
    throw new Error(`${SCORECARD_MODEL_ENV}=${selected}: no operator key reaches provider ${providerId}`);
  }
  const mainEnv = readMainEnv();
  for (const name of names) {
    const key = operatorKey(name, mainEnv);
    if (key !== null) {
      return { hosted: { providerId, model, key } };
    }
  }
  throw new Error(`${SCORECARD_MODEL_ENV}=${selected}: ${names.join(" and ")} are set in neither the environment nor the main checkout's .env`);
}

/**
 * The hosted arm a spec names by provider and model, with the key read by NAME through the operator table — the same
 * door {@link scorecardArm} uses, so no value is ever printed or stored here. A provider the operator holds no key for
 * is refused before any call, so a caller can record its cells as unmeasurable instead of failing at the hatch.
 */
export function hostedArmFor(providerId: string, model: string): BuddyRigHosted {
  const names = operatorKeyNamesForProvider(providerId);
  const mainEnv = readMainEnv();
  for (const name of names) {
    const key = operatorKey(name, mainEnv);
    if (key !== null) {
      return { providerId, model, key };
    }
  }
  throw new Error(
    `e2e: no operator key reaches provider ${providerId}: ${
      names.length === 0 ? "the provider has no key name" : `${names.join(" and ")} are set in neither the environment nor the main checkout's .env`
    }`,
  );
}

/**
 * Store the hosted arm's key as a credential and return the connection input that names it. The credential's removal is
 * deferred on the rig's stack BEFORE the connection's own defer registers, so the stack unwinds connection-first and no
 * row ever references a deleted credential. A stack with no credential storage refuses the arm here, before any call.
 */
async function hostedConnectionInput(stack: AsyncDisposableStack, hosted: BuddyRigHosted, label: string): Promise<NewConnection> {
  if (!(await trpc.credentials.storageStatus.query()).enabled) {
    throw new Error("e2e: this stack keeps no credential storage, so the scorecard's hosted arm cannot hold a key");
  }
  for (const stale of (await trpc.credentials.list.query()).filter((row) => row.label === label && row.provider === hosted.providerId)) {
    await trpc.credentials.remove.mutate({ credentialId: stale.id });
  }
  const credential = await trpc.credentials.add.mutate({ provider: hosted.providerId, label, key: hosted.key });
  stack.defer(async () => {
    await trpc.credentials.remove.mutate({ credentialId: credential.id });
  });
  return {
    label,
    providerId: hosted.providerId,
    credentialId: credential.id,
    baseUrl: null,
    model: hosted.model,
    declared: TOOLS_DECLARED_CAPABILITY,
    allowBackground: true,
  };
}

/**
 * The lane a rig's ENGINE arm pins: the case's own arm when it names one, else the lane THIS RUN named
 * (`setupEngineModel`), else `undefined` — the engine's own choice.
 *
 * WHY THE RUN'S LANE. A live boot must name its lane (`global-setup.ts`), and a rig that resolved the engine's root list
 * instead would bind the FIRST id the listing names — a different lane on llama-swap, which then loads under the run's
 * own feet and evicts the lane every pinned case behind it measures. Measured 2026-12-02: one unpinned rig bound
 * `llm-27b`, the three pinned cases after it starved at their turn budgets, and the engine was still swapping lanes when
 * the run ended. A named run therefore names EVERY engine rig, and a rig only resolves when nobody named one.
 */
function engineArmLane(model: string | undefined): string | undefined {
  const named = model ?? setupEngineModel();
  return named === "" ? undefined : named;
}

/**
 * Turn the instance buddy switch on as the admin, author a connection that declares tool calls — to the live engine, or
 * to `tape` — and hatch a buddy on it with `grants` approved, or, with `hatch: false`, leave the user unhatched and make
 * the hatch prompt ask again. The hatch binds the buddy role itself and the delete releases
 * it, so disposing restores the bindings by deleting the buddy. A buddy already hatched at the start is a crashed run's
 * leftover and is deleted, except on the operator's own dev stack, where it is real and the rig refuses.
 *
 * A tape hatch makes no model call of its own (the rig never asks for a soul), so every request the tape sees belongs to
 * a turn the spec itself sent.
 */
export async function buddyRig(options: {
  readonly hatch: boolean;
  readonly grants?: readonly AgentAction[];
  /** Play the buddy's model from this peer rather than the local engine, so a routine run needs no model at all. */
  readonly tape?: BuddyRigTape;
  /** Pin the engine's model id: the scorecard's per-model arm, measured by the cases themselves. */
  readonly model?: string;
  /** Play the buddy's model from this hosted provider instead of the local engine (4548's second arm). */
  readonly hosted?: BuddyRigHosted;
}): Promise<BuddyRig> {
  if (options.tape !== undefined && options.hosted !== undefined) {
    throw new Error("e2e: a buddy rig plays either a tape or a hosted provider, not both");
  }
  await using construction = new AsyncDisposableStack();
  const priorSwitch = (await trpc.settings.getAppSettingsWithOverrides.query()).overrides.buddyEnabled;
  await trpc.settings.updateAppSettings.mutate({ partial: { buddyEnabled: true } });
  construction.defer(async () => {
    await trpc.settings.updateAppSettings.mutate({ partial: { buddyEnabled: priorSwitch ?? null } });
  });

  if ((await trpc.buddy.status.query()).hatched) {
    if (DEV_TARGET_ALLOWED) {
      throw new Error("e2e: a buddy is already hatched on the dev stack; the rig deletes only a harness stack's leftover");
    }
    await removeBuddy();
  }
  await dismissBuddyNotices();

  const tape = options.tape;
  const hosted = options.hosted;
  const suffix = hosted?.providerId ?? (tape === undefined ? "engine" : "tape");
  const label = `${BUDDY_SCRATCH_PREFIX}${suffix}`;
  for (const stale of (await trpc.connection.list.query()).filter((row) => row.label === label)) {
    await trpc.connection.remove.mutate({ connectionId: stale.id });
  }
  const hostedInput = hosted === undefined ? undefined : await hostedConnectionInput(construction, hosted, label);
  const input =
    hostedInput ??
    (tape === undefined
      ? // The hatch's own binding write reads the engine's facts (`requireStatedWindow`'s `list` reach), so the rig must
        // not make a second `/v1/models` listing: on llama-swap that request selects a lane and unloads a concurrent
        // run's model, which is why the e2e setup refuses to make it (`global-setup`).
        {
          ...(await engineConnectionInput(trpc, localEngineBaseUrl(), engineArmLane(options.model), { readFacts: false })),
          label,
          declared: TOOLS_DECLARED_CAPABILITY,
        }
      : tapeConnectionInput(tape, label));
  const connection = await trpc.connection.create.mutate(input);
  construction.defer(async () => {
    await trpc.connection.remove.mutate({ connectionId: connection.id });
  });

  // Registered after the connection, so it runs before the connection goes: the delete releases the buddy role's binding.
  construction.defer(async () => {
    await removeBuddy();
    await dismissBuddyNotices();
  });
  if (options.hatch) {
    await trpc.buddy.hatch.mutate({ connectionId: connection.id, grants: [...(options.grants ?? [])] });
  } else {
    // An unhatched user is met by the hatch prompt, the product's first door to the Den form, until they have answered it
    // enough times. Ask from the first time, so a spec that hatches through the UI always finds it, and put the count back.
    const priorAsks = (await getUserSettings()).config.buddy.hatchPrompt;
    await updateSettingsSection("buddy", { hatchPrompt: 0 });
    construction.defer(async () => {
      await updateSettingsSection("buddy", { hatchPrompt: priorAsks });
    });
  }
  const stack = construction.move();
  // Only the row that points at THIS box's engine names a lane its `/running` can be asked about. A hosted arm's row
  // carries no base URL and a tape's carries the tape peer, so neither is ever probed for a swap it cannot suffer.
  const engineLane = input.baseUrl === localEngineBaseUrl() ? input.model : null;
  return { connectionId: connection.id, connectionLabel: label, model: input.model, engineLane, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** The Den's content region: the session's console, or its Changes. */
export function denOf(page: Page): Locator {
  return page.getByRole("main", { name: contentRegionName(DEN_SECTION_LABEL), exact: true });
}

/** The Den's list, which a phone opens the section ON and where a session is picked. A collapsed (or phone-hidden)
 *  list is not mounted, so a caller reads it only when it is there. */
function denListOf(page: Page): Locator {
  return page.getByRole("region", { name: DEN_SECTION_LABEL, exact: true });
}

/**
 * Open the Den's surface. Reaching the section is a rail entry on a desktop and a You-sheet row on a phone, and a
 * phone opens the Den on its LIST where a desktop may draw both panes at once.
 */
export async function openDen(page: Page): Promise<Locator> {
  await page.goto("/");
  await waitForAppReady(page);
  await openRailSection(page, DEN_RAIL_NAME);
  const list = denListOf(page);
  const den = denOf(page);
  await expect(list.or(den).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
  await expect(den).toBeVisible({ timeout: WAIT_SURFACE_MS });
  return den;
}

/**
 * Open the Den on ONE session's console. The list pane can paint AFTER the content region (and its rows only once the
 * sessions read lands), so a one-shot `list.isVisible()` sample picked whichever session the surface defaulted to
 * whenever the row was a beat late. The row's own click waits for its actionability, and the shell's h1 — the screen's
 * one heading — names the picked session, so the wait below proves the console handed back is that session's.
 */
export async function openDenSession(page: Page, sessionName: string): Promise<Locator> {
  const den = await openDen(page);
  await denListOf(page).getByRole("button", { name: sessionName, exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: sessionName, exact: true })).toBeVisible({ timeout: WAIT_SURFACE_MS });
  return den;
}

/**
 * The collapsed lines of the Den log's activity rows, in the order they are drawn. A row is a disclosure, so its body is
 * a button and that button's accessible name IS its label (`ListRow`'s accessible-name contract); a message or a host
 * note is neither, which is what makes "the work between two messages" countable from the outside.
 */
export function denActivityLabels(log: Locator): Promise<readonly string[]> {
  return log.getByRole("button").evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const label = node.getAttribute("aria-label");
      return label === null ? [] : [label];
    }),
  );
}
