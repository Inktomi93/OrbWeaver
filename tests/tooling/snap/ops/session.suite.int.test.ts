// Retained failure traces must carry the native popover's open state and its painted pixels.
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { z } from "zod";
import { readSnapRunIndex } from "../../../../tooling/src/snap/ops/run-report.ts";
import { scaledBudget } from "../../_load-budget.ts";

const CLI_BUDGET_MS = scaledBudget(60_000);
const POPOVER_OPEN_MARKER = "__playwright_popover_open_";
const FIXTURE = `<!doctype html><html data-app-ready="settled"><head><title>popover trace</title><style>
  body { margin:0; background:#000; color:#fff; }
  #popover { position:fixed; inset:100px auto auto 80px; margin:0; width:120px; height:60px; padding:0; border:0; background:#ff00ff; }
  #occluder { position:fixed; inset:100px auto auto 80px; width:120px; height:60px; background:#00ffff; z-index:999999; }
</style></head><body><main><button popovertarget="popover">Open popover</button><div id="occluder"></div>
<div id="popover" popover="manual">Retained popover content</div></main></body></html>`;

// Playwright owns the trace line format; the test declares the members it reads of each event kind it inspects.
const traceEventSchema = z.looseObject({ type: z.string() });
const frameSnapshotSchema = z.looseObject({ snapshot: z.looseObject({ html: z.unknown() }) });
const screencastFrameSchema = z.looseObject({ file: z.string().optional() });

for (const open of [false, true]) {
  test(`a retained failure trace preserves the popover ${open ? "open" : "closed"} state and pixels`, { timeout: CLI_BUDGET_MS }, async ({
    plantedTree,
    runCli,
  }) => {
    const root = await plantedTree({ "popover.html": FIXTURE });
    const result = await runCli(
      "snap",
      [
        "--file",
        join(root, "popover.html"),
        "--no-shot",
        "--no-deadcss",
        ...(open ? ["--click", "button", "--wait-for", "#popover:popover-open"] : []),
        "--expect-visible",
        "#missing",
      ],
      { timeoutMs: CLI_BUDGET_MS },
    );
    await expect(result).toExitWith(EXIT.violations);
    const indexPath = /RESULT snap exit=\d+ index=(\S+)/u.exec(result.stdout)?.[1];
    expect(indexPath).toBeDefined();
    const index = await readSnapRunIndex(String(indexPath));
    const trace = index.artifacts.find(({ channel }) => channel === "playwright-trace");
    expect(trace).toBeDefined();
    const entries = unzipSync(await readFile(join(dirname(String(indexPath)), String(trace?.relativePath))));
    const events = Object.entries(entries)
      .filter(([name]) => name.endsWith(".trace"))
      .flatMap(([, bytes]) =>
        strFromU8(bytes)
          .trim()
          .split("\n")
          .map((line) => traceEventSchema.parse(JSON.parse(line))),
      );
    const snapshots = events.filter(({ type }) => type === "frame-snapshot").map((event) => frameSnapshotSchema.parse(event));
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.some(({ snapshot }) => JSON.stringify(snapshot.html).includes(POPOVER_OPEN_MARKER))).toBe(open);
    const frames = events
      .filter(({ type }) => type === "screencast-frame")
      .map((event) => screencastFrameSchema.parse(event))
      .filter(({ file }) => file !== undefined);
    expect(frames.length).toBeGreaterThan(0);
    const colours = await Promise.all(
      frames.map(async ({ file }) => {
        const bytes = entries[String(file)];
        expect(bytes).toBeDefined();
        const { data, info } = await Promise.resolve(sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true }));
        const offset = (Math.floor((info.height * 130) / 800) * info.width + Math.floor((info.width * 140) / 1280)) * info.channels;
        return [...data.subarray(offset, offset + 3)];
      }),
    );
    expect(colours.some(([red, green, blue]) => (red ?? 0) > 220 && (green ?? 255) < 30 && (blue ?? 0) > 220)).toBe(open);
  });
}
