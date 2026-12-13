import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, normalize, relative } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { vi } from "vitest";
import { parseDevToolsLicenses, verifyDevToolsAssets } from "../../../../tooling/src/floor/devtools/devtools-assets.ts";

// The manifest is slash-authored even when its filesystem census uses Windows separators.
vi.mock("node:path", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:path")>();
  return { ...actual, normalize: actual.win32.normalize, relative: actual.win32.relative };
});

test("Windows normalization and filesystem census preserve the exact committed DevTools closure", ({ repoRoot }) => {
  expect(normalize("licenses/devtools-frontend/LICENSE")).toBe("licenses\\devtools-frontend\\LICENSE");
  expect(relative("/closure", "/closure/licenses/LICENSE")).toBe("licenses\\LICENSE");
  const closure = verifyDevToolsAssets(`${repoRoot}/tooling/src/snap/lib/devtools-frontend`);
  expect(closure.manifest.resources.length).toBe(closure.pin.resourceCount);
  expect(closure.filesByUrl.size).toBe(closure.pin.resourceCount);
  expect([...closure.filesByUrl.keys()]).toContain(`/serve_rev/@${closure.pin.devtoolsFrontendRevision}/inspector.html`);
});

test("Windows asset validation still refuses noncanonical and escaping declared members", ({ repoRoot, scratch }) => {
  cpSync(join(repoRoot, "tooling/src/snap/lib/devtools-frontend"), scratch, { recursive: true });
  const licensePath = join(scratch, "licenses.json");
  const licenses = parseDevToolsLicenses(JSON.parse(readFileSync(licensePath, "utf8")));
  if (licenses.families[0]?.notices[0] === undefined) {
    throw new Error("the real closure has no license notice for the path control");
  }
  // The first family's first notice names the planted path; every other member stays as the closure ships it.
  const withFirstNotice = (file: string): typeof licenses => ({
    ...licenses,
    families: licenses.families.map((family, familyIndex) =>
      familyIndex === 0 ? { ...family, notices: family.notices.map((notice, noticeIndex) => (noticeIndex === 0 ? { ...notice, file } : notice)) } : family,
    ),
  });
  for (const path of ["../escape", "/absolute", "licenses//LICENSE", "licenses/../LICENSE", "C:/escape", "licenses\\LICENSE"]) {
    writeFileSync(licensePath, JSON.stringify(withFirstNotice(path)));
    expect(() => verifyDevToolsAssets(scratch)).toThrow("is not a canonical relative path");
  }
});
