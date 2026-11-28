// A tag made by the Labels New label door and a tag made by attaching a name both record that the user made them.
// @subject packages/server/src/domain/tag/verbs/create.ts
// @subject packages/server/src/domain/tag/verbs/attach-card-tag-by-name.ts
import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";

test("a tag created through the router and a tag created by attaching a name both read back as manual", async ({ ownerCaller, harness, services }) => {
  const created = await ownerCaller.tag.createTag({ input: { name: "origin-created" } });
  const owner = await harness.principalFor(harness.ownerId);
  const card = await services.character.create({
    principal: owner,
    input: createCharacterSchema.parse({ handle: "origin-card", name: "Origin card", description: "origin" }),
  });
  expect(await services.tag.attachCardTagByName({ ownerId: owner.userId, characterId: card.id, tagName: "origin-attached" })).toBe(true);

  const library = await ownerCaller.tag.listTagsWithUsage();
  expect(library.filter(({ name }) => name === "origin-created" || name === "origin-attached").map(({ name, source }) => ({ name, source }))).toEqual([
    { name: "origin-attached", source: "manual" },
    { name: "origin-created", source: "manual" },
  ]);
  expect(created.source).toBe("manual");
});

test("a source the caller names on create is kept, so a default never overwrites an explicit origin", async ({ ownerCaller }) => {
  const adopted = await ownerCaller.tag.createTag({ input: { name: "origin-adopted", source: "card" } });
  expect(adopted.source).toBe("card");
});
