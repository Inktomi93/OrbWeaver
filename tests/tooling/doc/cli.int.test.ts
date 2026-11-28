// The doc cli's exit contract through the REAL binary: misuse is 3, a refusal is 1 with nothing written,
// the read verbs are 0 on the real tree.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { REPO_ROOT } from "../../../tooling/src/floor/artifacts/artifacts.ts";

test("misuse exits 3 and prints the usage", async ({ runCli }) => {
  const res = await runCli("doc", ["frobnicate"]);
  await expect(res).toExitWith(3);
  expect(res.stderr).toContain("usage: pnpm doc <verb>");
});

test("a refused write exits 1 and writes nothing", async ({ runCli }) => {
  const res = await runCli("doc", ["set", "999999", "open"]);
  await expect(res).toExitWith(1);
  expect(res.stderr).toContain("NOTHING WRITTEN");
  expect(res.stdout).toBe("");
});

test("item --from a file that does not exist is misuse and writes nothing", async ({ runCli }) => {
  const res = await runCli("doc", ["item", "--from", "tests/tooling/doc/no-such-batch.json"]);
  await expect(res).toExitWith(3);
  expect(res.stderr).toContain("no such file");
  expect(res.stdout).toBe("");
});

test("show prints a real item's file under its path header, refuses an unknown id by name with exit 1, and writes nothing", async ({ runCli }) => {
  const [file] = readdirSync(join(REPO_ROOT, "docs/work")).filter((name) => /^\d{4}-.*\.md$/u.test(name));
  expect(file, "the worktree carries at least one work item").toBeDefined();
  const id = String(Number(file?.slice(0, 4)));
  const res = await runCli("doc", ["show", id, "999999"]);
  await expect(res).toExitWith(1);
  expect(res.stdout).toContain(`==> docs/work/${file} <==\n---\n`);
  expect(res.stderr).toContain("999999");
  expect(res.stderr).not.toContain("NOTHING WRITTEN");
});

test("<verb> --help and -h exit 0 through the real binary, even on a verb that takes no flags", async ({ runCli }) => {
  const help = await runCli("doc", ["item", "--help"]);
  await expect(help).toExitWith(0);
  expect(help.stdout).toContain("item");
  expect(help.stdout).not.toContain("overview");
  await expect(await runCli("doc", ["overview", "-h"])).toExitWith(0);
});

test("search --json prints the real tree's items as one JSON array the filter keeps", async ({ runCli }) => {
  const res = await runCli("doc", ["search", "--status", "open", "--json"]);
  await expect(res).toExitWith(0);
  const items: unknown = JSON.parse(res.stdout);
  expect(Array.isArray(items) && items.length > 0, "the worktree carries at least one open item").toBe(true);
  expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ state: "open", path: expect.stringMatching(/^docs\/work\/\d{4}-/u) })]));
  expect(items).not.toEqual(expect.arrayContaining([expect.objectContaining({ state: "doing" })]));
});

test("the read verbs exit 0 on the real tree, and help is 0", async ({ runCli }) => {
  await expect(await runCli("doc", ["help"])).toExitWith(0);
  const overview = await runCli("doc", ["overview"]);
  await expect(overview).toExitWith(0);
  expect(overview.stdout).toMatch(/^open \(\d+\)\n/u);
  const due = await runCli("doc", ["due", "docs/adr/*.md"]);
  await expect(due).toExitWith(0);
  expect(due.stdout).toMatch(/doc due — \d+ document\(s\) due for review/u);
});
