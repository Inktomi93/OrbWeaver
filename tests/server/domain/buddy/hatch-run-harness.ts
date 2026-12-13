// The hatch run its suites drive: the image model scripted at its HTTP edge, the connection bound to it, and every row
// drawn on one approved canonical. A verbs case asserts the run's view; a persistence case packs the same run again
// after a drawing's image is gone.

import type { BUDDY_HATCH_MIRRORS } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT } from "@orb/testkit/node/composed";
import { HATCH_IMAGE_MODEL } from "./hatch-wire.ts";

export const MIRRORED_ROW = "running-left" satisfies keyof typeof BUDDY_HATCH_MIRRORS;
/** The rows the model draws; the mirror row answers from its source instead. */
export const DRAWN_ROWS = BUDDY_OWN_SHEET_ROWS.filter((row) => row !== MIRRORED_ROW);

export type HatchCaller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

export async function switchOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

export async function drawer(
  root: ServerTestHarness,
): Promise<{ readonly caller: HatchCaller; readonly principal: Awaited<ReturnType<ServerTestHarness["principalFor"]>> }> {
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const image = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: HATCH_IMAGE_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { image: { edit: true }, context: { window: 32_000 }, output: { modalities: ["image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal, task: "generateImage", connectionId: image.id });
  return { caller: await root.internalCallerFor(member.id), principal };
}

// Every row drawn and the mirrored row set, on the canonical image the caller approved.
export async function drawWholeRun(caller: HatchCaller): Promise<void> {
  const canonical = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: canonical });
  for (const row of DRAWN_ROWS) {
    await caller.buddy.drawHatchRow({ row });
  }
  await caller.buddy.mirrorHatchRow({ row: MIRRORED_ROW });
}
