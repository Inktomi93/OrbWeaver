// A manifest's surface declarations are what the approval screen says about where a plugin appears, so the trust edge
// bounds them: the declaration is optional and additive (an existing bundle installs unchanged), each entry carries the
// registration vocabulary's own id, anchor and title, and declaring any surface needs a UI capability to register it.
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_SURFACES_MAX, pluginManifestSchema } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";

const SURFACE = { id: "dice", anchor: "page", title: "Two Dice" } as const;

const manifest = (over: Record<string, unknown>): unknown => ({
  id: "dice",
  name: "Dice",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Rolls dice.",
  capabilities: ["ui.surface"],
  ...over,
});

const issuePaths = (input: unknown): string[] => {
  const result = pluginManifestSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
};

test("a manifest with no surfaces declares nothing and parses", () => {
  expect(pluginManifestSchema.safeParse(manifest({})).success).toBe(true);
  expect(pluginManifestSchema.safeParse(manifest({ surfaces: [] })).success).toBe(true);
});

test("a declared surface carries the registration's id, anchor and title", () => {
  expect(pluginManifestSchema.safeParse(manifest({ surfaces: [SURFACE] })).success).toBe(true);
  expect(issuePaths(manifest({ surfaces: [{ ...SURFACE, id: "Bad-Id" }] }))).toContain("surfaces.0.id");
  expect(issuePaths(manifest({ surfaces: [{ ...SURFACE, anchor: "sidebar" }] }))).toContain("surfaces.0.anchor");
  expect(issuePaths(manifest({ surfaces: [{ ...SURFACE, title: "" }] }))).toContain("surfaces.0.title");
  // 200 is far past the shell label cap the declaration shares with `host.ui.register`; the case proves the cap is
  // enforced at this path, and the number itself stays in `surface-declaration.ts`, where both schemas read it.
  expect(issuePaths(manifest({ surfaces: [{ ...SURFACE, title: "x".repeat(200) }] }))).toContain("surfaces.0.title");
});

test("declaring a surface needs a UI capability, and one id is declared once", () => {
  expect(issuePaths(manifest({ capabilities: [], surfaces: [SURFACE] }))).toContain("capabilities");
  // `ui.frame` registers its surface through `ui.registerFrame`, so it admits a declaration with no `ui.surface`.
  expect(pluginManifestSchema.safeParse(manifest({ capabilities: ["ui.frame"], surfaces: [SURFACE] })).success).toBe(true);
  expect(issuePaths(manifest({ surfaces: [SURFACE, SURFACE] }))).toContain("surfaces.1.id");
});

test("the declaration list is bounded to what an approval screen can read", () => {
  const over = Array.from({ length: PLUGIN_SURFACES_MAX + 1 }, (_, index) => ({ ...SURFACE, id: `dice_${String(index)}` }));
  expect(issuePaths(manifest({ surfaces: over }))).toContain("surfaces");
});
