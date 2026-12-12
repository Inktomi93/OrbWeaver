// `orb-plugin pack` writes the same bytes in every time zone. A zip entry's DOS date has no zone, so a packer that stamps
// it from an epoch through local getters splits the committed corpus between an author's box and a UTC runner.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/tooling";
import { spawnNiced } from "@orb/tooling/floor/process/proc";

const MANIFEST = {
  id: "zone-probe",
  name: "Zone Probe",
  version: "0.1.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "A plugin packed in two time zones.",
  capabilities: [],
} as const;

// UTC and the furthest zone ahead of it: the epoch the packer once stamped falls on a different hour and day there.
const ZONES = ["UTC", "Pacific/Kiritimati"] as const;

test("pack writes byte-identical bundles under different time zones", async ({ repoRoot, scratch }) => {
  const pluginDirectory = join(scratch, "zone-probe");
  await mkdir(pluginDirectory, { recursive: true });
  await writeFile(join(pluginDirectory, PLUGIN_MANIFEST_ENTRY), JSON.stringify(MANIFEST));
  await writeFile(join(pluginDirectory, "main.ts"), "const host = orb.host(1);\n");
  const cli = join(repoRoot, "packages/plugin-toolchain/src/cli.ts");
  const sdk = join(repoRoot, "packages/plugin-sdk");

  const bundles: Buffer[] = [];
  for (const zone of ZONES) {
    const out = join(scratch, `${zone.replaceAll("/", "-")}.zip`);
    const packed = await spawnNiced(process.execPath, [cli, "pack", pluginDirectory, "--sdk", sdk, "--out", out], { cwd: repoRoot, env: { ["TZ"]: zone } });
    await expect(packed).toExitWith(0);
    bundles.push(await readFile(out));
  }

  expect(bundles[0]?.byteLength).toBeGreaterThan(0);
  expect(bundles[1]).toEqual(bundles[0]);
});
