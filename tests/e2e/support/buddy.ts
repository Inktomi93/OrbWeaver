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
import { TOOLS_DECLARED_CAPABILITY } from "@orb/tooling/floor/http/local-engine";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { DEN_RAIL_NAMES, DEN_RAIL_STATE_PREFIX, DEN_SECTION_LABEL } from "#client/features/buddy/lib/buddy-copy.ts";
import { contentRegionName } from "#client/lib/context-pane-names.ts";
import { waitForAppReady } from "./chat-room.ts";
import { DEV_TARGET_ALLOWED } from "./modes.ts";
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
}

/** A loopback tape peer (`support/tape-provider.ts`) the rig plays the buddy's model from instead of the live engine. */
export interface BuddyRigTape {
  readonly baseUrl: string;
  readonly model: string;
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
}): Promise<BuddyRig> {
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
  const label = `${BUDDY_SCRATCH_PREFIX}${tape === undefined ? "engine" : "tape"}`;
  for (const stale of (await trpc.connection.list.query()).filter((row) => row.label === label)) {
    await trpc.connection.remove.mutate({ connectionId: stale.id });
  }
  const input = tape === undefined ? { ...(await engineConnectionInput(trpc)), label, declared: TOOLS_DECLARED_CAPABILITY } : tapeConnectionInput(tape, label);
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
  return { connectionId: connection.id, connectionLabel: label, [Symbol.asyncDispose]: () => stack.disposeAsync() };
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
 * Open the Den and, with `sessionName`, the console of that session. Reaching the section is a rail entry on a desktop
 * and a You-sheet row on a phone, and a phone opens the Den on its LIST where a desktop may draw both panes at once — so
 * the session row is picked wherever the list is drawn, and the content region is read only once that pick has landed
 * (a phone's folded console is inert, and inert content is not in the accessibility tree until it is the screen).
 */
export async function openDen(page: Page, sessionName?: string): Promise<Locator> {
  await page.goto("/");
  await waitForAppReady(page);
  await openRailSection(page, DEN_RAIL_NAME);
  const list = denListOf(page);
  const den = denOf(page);
  await expect(list.or(den).first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
  if (sessionName !== undefined && (await list.isVisible())) {
    await list.getByRole("button", { name: sessionName, exact: true }).first().click();
  }
  await expect(den).toBeVisible({ timeout: WAIT_SURFACE_MS });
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
