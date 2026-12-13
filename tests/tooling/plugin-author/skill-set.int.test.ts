// The plugin-author skill set ships in the SDK (D366). A declared SDK name no skill covers fails, a covered name that is
// not part of the SDK or its registries fails, and a stale index fails. The release step packs the SDK through the same
// check, so the packed tarball carries every skill at the SDK's version, and a set with a gap is never packed.
// @subject tooling/src/plugin-author-skills/index.ts
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { spawnNiced } from "@orb/tooling/floor/process/proc";
import { z } from "zod";
import { packPluginSdk, SKILL_INDEX, SKILLS_DIRECTORY, SkillSetError, skillSetProblems } from "../../../tooling/src/plugin-author-skills/index.ts";

const packedManifestSchema = z.looseObject({ version: z.string() });

const SDK = fileURLToPath(new URL("../../../packages/plugin-sdk", import.meta.url));
const AUTHORING_VERSION = fileURLToPath(new URL("../../../packages/plugin-authoring-version.txt", import.meta.url));

/** Run `body` over a scratch copy of the shipped SDK; the copy is removed whether the body returned or threw. */
async function withSdkCopy(body: (copy: string, scratch: string) => Promise<void>): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "orb-skill-set-"));
  try {
    const copy = join(scratch, "plugin-sdk");
    await cp(SDK, copy, { recursive: true, filter: (source) => !source.includes("node_modules") });
    await body(copy, scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function editSkill(copy: string, file: string, edit: (text: string) => string): Promise<void> {
  const path = join(copy, SKILLS_DIRECTORY, file);
  await writeFile(path, edit(await readFile(path, "utf8")));
}

test("the shipped skill set passes, and an uncovered SDK name, a stray covered name and a stale index each fail", async () => {
  await withSdkCopy(async (copy) => {
    expect(await skillSetProblems(copy)).toEqual([]);

    await editSkill(copy, "chat.md", (text) => text.replace("covers: ChatHandle, ", "covers: "));
    expect(await skillSetProblems(copy)).toEqual(["no skill covers ChatHandle"]);

    await editSkill(copy, "chat.md", (text) => text.replace("covers: ", "covers: ChatHandle, ChatHandel, "));
    expect(await skillSetProblems(copy)).toEqual(["chat covers ChatHandel, which the SDK and the registries do not name"]);

    await editSkill(copy, "chat.md", (text) => text.replace("ChatHandel, ", ""));
    await writeFile(join(copy, SKILLS_DIRECTORY, "extra.md"), "---\nname: extra\ndescription: More.\ncovers: orb\n---\n\n# Extra\n");
    expect(await skillSetProblems(copy)).toEqual([`${SKILLS_DIRECTORY}/${SKILL_INDEX} is stale; run pnpm plugin:author-support`]);
  });
});

test("a declaration the SDK adds fails until a skill covers it, and a malformed front matter is refused by file", async () => {
  await withSdkCopy(async (copy) => {
    await writeFile(join(copy, "main.d.ts"), `${await readFile(join(copy, "main.d.ts"), "utf8")}\ninterface PluginNewSurface {}\n`);
    expect(await skillSetProblems(copy)).toEqual(["no skill covers PluginNewSurface"]);

    await editSkill(copy, "chat.md", (text) => text.replace("name: chat", "name: Chat"));
    await expect(skillSetProblems(copy)).rejects.toThrow(/^chat\.md: the name must be the file's stem/u);
  });
});

test("the release step packs every skill at the SDK's version, and refuses to pack a set with a gap", { tags: ["slow"] }, async () => {
  await withSdkCopy(async (copy, scratch) => {
    const packed = join(scratch, "packed");
    await packPluginSdk(SDK, packed);
    const [tarball] = await readdir(packed);
    expect(tarball).toMatch(/^orb-plugin-sdk-.+\.tgz$/u);
    const unpacked = join(scratch, "unpacked");
    await mkdir(unpacked);
    const extracted = await spawnNiced("tar", ["-xzf", join(packed, tarball ?? ""), "-C", unpacked], { cwd: scratch });
    expect(extracted.code).toBe(0);
    const manifest = packedManifestSchema.parse(JSON.parse(await readFile(join(unpacked, "package", "package.json"), "utf8")));
    expect(manifest.version).toBe((await readFile(AUTHORING_VERSION, "utf8")).trim());
    expect((await readdir(join(unpacked, "package", SKILLS_DIRECTORY))).toSorted()).toEqual((await readdir(join(SDK, SKILLS_DIRECTORY))).toSorted());

    await editSkill(copy, "chat.md", (text) => text.replace("covers: ChatHandle, ", "covers: "));
    const refused = join(scratch, "refused");
    await expect(packPluginSdk(copy, refused)).rejects.toThrow(SkillSetError);
    await expect(readdir(refused)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
