// Reconcile the Appearance manifest with settings leaves, editor ownership, observable carrier arms and the live consumer each row names.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { AppearanceConsumerBinding } from "@orb/kit/appearance-manifest";
import { APPEARANCE_CARRIER_PLANES, APPEARANCE_CHANNEL_ROWS, APPEARANCE_EDITOR_OWNERS } from "@orb/kit/appearance-manifest";
import { expect, test } from "@orb/testkit/node";
import { APPEARANCE_CARRIER_MANIFEST, APPEARANCE_CARRIER_OBSERVABLES, APPEARANCE_OWNER_KEYS } from "#client/lib/appearance-carrier-manifest.ts";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const MANIFEST_ROWS = Object.entries(APPEARANCE_CARRIER_MANIFEST);
// The axes the first frame replays before React mounts; density is seeded into React's first commit instead.
const PREPAINT_KEYS = ["fontScale", "increasedContrast", "reducedMotion"];

test("the manifest, the editor owners and the settings schema name the same keys, each owned once", () => {
  // The declared shape, not a parsed default: an optional leaf with no default is absent from a parse of `{}`.
  const leaves = Object.keys(appearanceSettingsSchema.unwrap().shape).toSorted();
  expect(leaves.length, "the appearance schema resolved to zero leaves").toBeGreaterThan(0);
  expect(Object.keys(APPEARANCE_CARRIER_MANIFEST).toSorted()).toEqual(leaves);
  expect(APPEARANCE_EDITOR_OWNERS.flatMap((owner) => [...APPEARANCE_OWNER_KEYS[owner]]).toSorted()).toEqual(leaves);
  for (const [key, row] of MANIFEST_ROWS) {
    expect(APPEARANCE_OWNER_KEYS[row.owner] as readonly string[], `${key} names an owner that does not list it`).toContain(key);
  }
});

test("every armed row has exactly one observable and two distinct arms", () => {
  const armed = MANIFEST_ROWS.filter(([, row]) => "requiredDistinctArms" in row);
  expect(Object.keys(APPEARANCE_CARRIER_OBSERVABLES).toSorted()).toEqual(armed.map(([key]) => key).toSorted());
  for (const [key, row] of armed) {
    const arms = "requiredDistinctArms" in row ? row.requiredDistinctArms : undefined;
    expect(arms?.length, `${key} arms are malformed`).toBe(2);
    expect(JSON.stringify(arms?.[0]), `${key} arms are equal`).not.toBe(JSON.stringify(arms?.[1]));
  }
});

test("a key reaches CSS through the channel exactly when the root carries it, under one unique name", () => {
  for (const [key, row] of MANIFEST_ROWS) {
    const onRoot = row.carriers.some((carrier) => carrier === "root-html");
    expect(row.channel.kind !== "none", `${key}: a root-carried key needs a channel, any other key none`).toBe(onRoot);
  }
  const names = APPEARANCE_CHANNEL_ROWS.map((row) => row.name);
  expect(new Set(names).size).toBe(names.length);
});

test("every carrier plane carries at least one appearance key", () => {
  for (const plane of APPEARANCE_CARRIER_PLANES) {
    expect(
      MANIFEST_ROWS.some(([, row]) => row.carriers.some((carrier) => carrier === plane)),
      `carrier plane ${plane} reached zero appearance keys`,
    ).toBe(true);
  }
});

test("font scale and the two OS preferences are prepaint; density is hydrated from the prepaint hint", () => {
  const prepaint = MANIFEST_ROWS.filter(([, row]) => row.lifecycle === "prepaint-and-hydrated").map(([key]) => key);
  expect(prepaint.toSorted()).toEqual(PREPAINT_KEYS);
  expect(APPEARANCE_CARRIER_MANIFEST.density.lifecycle).toBe("hydrated-from-prepaint-hint");
});

/** Why a binding names no live consumer, or `null` when its file exists and declares or re-exports its symbol. */
function consumerRefusal(binding: AppearanceConsumerBinding, root: string): string | null {
  const path = join(root, binding.file);
  if (!existsSync(path)) {
    return `${binding.file} does not exist`;
  }
  const text = readFileSync(path, "utf8");
  const declared = new RegExp(`export\\s+(?:default\\s+)?(?:async\\s+)?(?:function\\*?|const|let|class|interface|type|enum)\\s+${binding.symbol}\\b`, "u");
  const reexported = new RegExp(`export\\s*(?:type\\s*)?\\{[^}]*\\b${binding.symbol}\\b[^}]*\\}`, "u");
  return declared.test(text) || reexported.test(text) ? null : `${binding.file} does not export ${binding.symbol}`;
}

test("every row's consumer file exists and exports the symbol it names", () => {
  for (const [key, row] of MANIFEST_ROWS) {
    expect(consumerRefusal(row.consumer, REPO_ROOT), `${key} names a consumer that is not there`).toBeNull();
  }
});

test("a binding whose file is missing, or whose file does not export its symbol, is refused", () => {
  const live = APPEARANCE_CARRIER_MANIFEST.chatStyle.consumer;
  // Control: the live binding passes, so each refusal below is the planted defect and not a broken reader.
  expect(consumerRefusal(live, REPO_ROOT)).toBeNull();
  expect(consumerRefusal({ file: "packages/client/src/lib/no-such-consumer.ts", symbol: live.symbol }, REPO_ROOT)).toMatch(/does not exist/u);
  expect(consumerRefusal({ file: live.file, symbol: "useNoSuchConsumer" }, REPO_ROOT)).toMatch(/does not export useNoSuchConsumer/u);
});
