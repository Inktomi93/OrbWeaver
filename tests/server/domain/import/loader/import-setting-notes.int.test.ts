// A backup whose settings file carries a setting the app cannot read restores the rest, and the run names that setting twice:
// as data on its result, and as a line on its own progress stream, so a background restore is not silent about it.
// @subject packages/server/src/domain/import/workload-contributions.ts
// @subject packages/server/src/domain/import/loader/workload-drivers.ts
import { expect, test } from "@orb/testkit/node";
import { exportLibrary, restoreBundleTally, signedInBox } from "@orb/testkit/node/composed";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";

const settingsFileSchema = z.looseObject({ settings: z.looseObject({ chat: z.record(z.string(), z.unknown()) }) });
// fflate's DOS date reads local time and refuses the epoch, so every entry carries a mid-year stamp.
const ENTRY_MTIME = Date.UTC(2024, 5, 15);

function withBrokenAutoSwipe(bundle: Uint8Array): Uint8Array {
  const repacked: Record<string, Uint8Array> = {};
  let broken = 0;
  for (const [path, bytes] of Object.entries(unzipSync(bundle))) {
    if (!path.startsWith("user-settings/")) {
      repacked[path] = bytes;
      continue;
    }
    const file = settingsFileSchema.parse(JSON.parse(strFromU8(bytes)));
    file.settings.chat["autoSwipe"] = null;
    repacked[path] = strToU8(JSON.stringify(file));
    broken += 1;
  }
  // The positive control on the input: the archive held exactly one settings file, and it now carries the broken value.
  expect(broken).toBe(1);
  return zipSync(repacked, { mtime: ENTRY_MTIME });
}

test("a settings backup with an unreadable setting reports it on the run's result and on its progress stream", async () => {
  await using root = await signedInBox();
  const bundle = withBrokenAutoSwipe(await exportLibrary(root, ["user-settings"]));

  const tally = await restoreBundleTally(root, bundle);
  const principal = await root.principalFor(root.ownerId);
  const [row] = await root.services.workloads.list({ caller: principal, kind: "import-bundle" });

  expect(tally.status).toBe("succeeded");
  if (row === undefined || row.kind !== "import-bundle" || row.poison) {
    throw new Error("the restore left no typed import-bundle workload");
  }
  expect(row.result?.settingNotes).toStrictEqual([{ path: "chat.autoSwipe", outcome: "kept" }]);
  const messages = root.app.workloadEvents
    .getRecentWorkloadEvents(row.id)
    .flatMap((event) => (event.type === "progress" ? [event.progress.message ?? ""] : []));
  expect(messages.filter((message) => message.includes("settings.chat.autoSwipe"))).toHaveLength(1);
});
