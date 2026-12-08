// Native library operations retain their exact wire captures; private rows never enter the portable envelope.
import { ASSET_LIST_LIMIT_MAX } from "@orb/contracts/assets";
import type { RulePresetId } from "@orb/contracts/automation";
import { createCharacterSchema } from "@orb/contracts/character";
import { SHIPPED_PROMPT_CACHE } from "@orb/contracts/inference";
import { createRegexScriptSchema } from "@orb/contracts/regex";
import { createRosterPresetSchema } from "@orb/contracts/roster-preset";
import { createTagSchema, TAG_TARGET_TYPES } from "@orb/contracts/tag";
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import {
  auditLogs,
  characterPersonas,
  characterTags,
  documents as documentCanon,
  personas,
  presets,
  rosterPresetMembers,
  rosterPresetRules,
  rosterPresets,
  tags as tagCanon,
  worldBooks,
  worldEntries,
} from "@orb/db";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import type { CorpusLibraryRelations, CorpusRegexLibrary, CorpusWorldInfoLibrary } from "../iso/corpus.ts";
import type { seedCorpusActors } from "./corpus-actors.ts";
import type { TrpcCapture } from "./corpus-read.ts";
import type { seedCorpusLibraries } from "./corpus-seed.ts";
import { settleCorpusWorkloads } from "./corpus-workloads.ts";
import type { AuditLogRow } from "./factories/credentials.ts";
import { captureDocumentChunks } from "./factories/rows/embedding-generation.ts";
import { captureRegexRows, seedCharacterRegexScriptRows, seedChatRegexScriptRows, seedPresetRegexScriptRows } from "./factories/rows/regex.ts";
import { seedRosterPresetRows } from "./factories/rows/roster-preset.ts";
import { seedCharacterTagRows, seedChatTagRows, seedPersonaTagRows, seedPresetTagRows, seedTagRows, seedWorldBookTagRows } from "./factories/rows/tag.ts";
import { captureWorldBookRows, seedCharacterBookRows, seedWorldBookRows, seedWorldEntryRows } from "./factories/rows/world-info.ts";
import { seedGlobalRegexScriptRows, seedRegexScriptRows } from "./factories/rows.ts";
import type { TrpcInput, TrpcProcedurePath, TrpcWireOutput } from "./route-trpc.ts";
import type { ServerTestHarness } from "./server.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Library = Awaited<ReturnType<typeof seedCorpusLibraries>>;
type Actors = Awaited<ReturnType<typeof seedCorpusActors>>;

export const CORPUS_LIBRARY_RULE_PRESET = "openerChips" satisfies RulePresetId;

interface WorldViews {
  readonly character: Awaited<ReturnType<Caller["character"]["create"]>>;
  readonly book: Awaited<ReturnType<typeof seedWorldBookRows>>;
  readonly first: Awaited<ReturnType<typeof seedWorldEntryRows>>;
  readonly second: Awaited<ReturnType<typeof seedWorldEntryRows>>;
  readonly replacement: Awaited<ReturnType<typeof seedWorldBookRows>>;
  readonly ordered: TrpcCapture<"worldInfo.applyEntryOrder">;
  readonly orderedEntries: TrpcCapture<"worldInfo.listEntries">;
  readonly demoted: TrpcCapture<"worldInfo.listForCharacter">;
  readonly exported: TrpcCapture<"worldInfo.exportBook">;
  readonly collision: Awaited<ReturnType<Caller["worldInfo"]["createBook"]>>;
  readonly imported: TrpcCapture<"worldInfo.importFile">;
  readonly repeated: TrpcCapture<"worldInfo.importFile">;
  readonly deleted: TrpcCapture<"worldInfo.removeBook">;
  readonly persisted: Awaited<ReturnType<typeof captureWorldBookRows>>;
  readonly books: TrpcCapture<"worldInfo.listBooks">;
  readonly detail: TrpcCapture<"worldInfo.getBook">;
  readonly usage: TrpcCapture<"worldInfo.listBooksWithUsage">;
  readonly targets: TrpcCapture<"worldInfo.listAttachmentsForBook">;
  readonly characterBooks: TrpcCapture<"worldInfo.listForCharacter">;
  readonly personaBooks: TrpcCapture<"worldInfo.listForPersona">;
  readonly globalBooks: TrpcCapture<"worldInfo.listGlobal">;
  readonly chatBooks: TrpcCapture<"worldInfo.listForChat">;
  readonly inheritedBooks: TrpcCapture<"worldInfo.listForChat">;
}

interface RegexViews {
  readonly scripts: readonly Awaited<ReturnType<typeof seedRegexScriptRows>>[];
  readonly first: Awaited<ReturnType<typeof seedRegexScriptRows>>;
  readonly second: Awaited<ReturnType<typeof seedRegexScriptRows>>;
  readonly before: TrpcCapture<"regex.listForChat">;
  readonly ordered: TrpcCapture<"regex.applyScopeOrder">;
  readonly after: TrpcCapture<"regex.listForChat">;
  readonly displayOff: TrpcCapture<"regex.listDisplayScripts">;
  readonly displayOn: TrpcCapture<"regex.listDisplayScripts">;
  readonly exported: TrpcCapture<"regex.exportScript">;
  readonly imported: TrpcCapture<"regex.importScriptFile">;
  readonly repeated: TrpcCapture<"regex.importScriptFile">;
  readonly bulk: TrpcCapture<"regex.bulkSetEnabled">;
  readonly detached: TrpcCapture<"regex.detachFromChat">;
  readonly detachedAgain: TrpcCapture<"regex.detachFromChat">;
  readonly deleted: TrpcCapture<"regex.removeScript">;
  readonly persisted: Awaited<ReturnType<typeof captureRegexRows>>;
  readonly list: TrpcCapture<"regex.listScripts">;
  readonly usage: TrpcCapture<"regex.listScriptUsage">;
  readonly global: TrpcCapture<"regex.listGlobal">;
  readonly character: TrpcCapture<"regex.listForCharacter">;
  readonly preset: TrpcCapture<"regex.listForPreset">;
}

interface TagViews {
  readonly tag: Awaited<ReturnType<typeof seedTagRows>>;
  readonly pending: TrpcCapture<"tag.listPendingSuggestions">;
  readonly before: TrpcCapture<"tag.listTagsWithUsage">;
  readonly accepted: Awaited<ReturnType<typeof seedCharacterTagRows>>;
  readonly usage: TrpcCapture<"tag.listTagsWithUsage">;
  readonly vocabulary: TrpcCapture<"tag.listTagFilterVocabulary">;
  readonly reaches: readonly TrpcCapture<"tag.listAttachedEntities">[];
  readonly pendingAfter: TrpcCapture<"tag.listPendingSuggestions">;
}

interface PersonaViews {
  readonly duplicate: TrpcCapture<"persona.duplicate">;
  readonly exported: TrpcCapture<"persona.export">;
  readonly imported: TrpcCapture<"persona.import">;
  readonly repeated: TrpcCapture<"persona.import">;
  readonly disconnected: TrpcCapture<"persona.disconnectFromCharacter">;
  readonly deleted: TrpcCapture<"persona.remove">;
  readonly connected: TrpcCapture<"persona.listConnectedToCharacter">;
  readonly characters: TrpcCapture<"persona.listConnectedCharacters">;
}

interface RosterViews {
  readonly addedCharacter: Awaited<ReturnType<Caller["character"]["create"]>>;
  readonly room: Awaited<ReturnType<Caller["chat"]["startChat"]>>;
  readonly persisted: Awaited<ReturnType<typeof seedRosterPresetRows>>;
  readonly detail: TrpcCapture<"rosterPreset.get">;
  readonly applied: TrpcCapture<"rosterPreset.applyToChat">;
  readonly appliedAgain: TrpcCapture<"rosterPreset.applyToChat">;
  readonly ruleCatalog: TrpcCapture<"automation.listRulePresets">;
  readonly firstRules: TrpcCapture<"automation.listRules">;
  readonly repeatedRules: TrpcCapture<"automation.listRules">;
  readonly list: TrpcCapture<"rosterPreset.list">;
  readonly chat: TrpcCapture<"chat.getChat">;
}

interface PresetViews {
  readonly detail: TrpcCapture<"preset.get">;
  readonly inactive: TrpcCapture<"preset.listUsage">;
  readonly active: TrpcCapture<"preset.listUsage">;
  readonly restored: TrpcCapture<"preset.listUsage">;
  readonly previous: TrpcWireOutput<"settings.getUserSettings">["config"]["seeds"]["defaultPresetId"];
  readonly restoredDefault: PresetViews["previous"];
  readonly list: TrpcCapture<"preset.list">;
  readonly effective: TrpcCapture<"preset.resolveEffective">;
}

interface DocumentViews {
  readonly created: TrpcCapture<"databank.createFromText"> & { readonly output: Awaited<ReturnType<Caller["databank"]["createFromText"]>> };
  readonly intake: Awaited<ReturnType<Caller["workloads"]["list"]>>;
  readonly settledIntake: Awaited<ReturnType<typeof settleCorpusWorkloads>>;
  readonly repeated: TrpcCapture<"databank.createFromText">;
  readonly chunks: Awaited<ReturnType<typeof captureDocumentChunks>>;
  readonly reindexed: TrpcCapture<"databank.reindex">;
  readonly jobs: Awaited<ReturnType<typeof settleCorpusWorkloads>>;
  readonly repeatedChunks: Awaited<ReturnType<typeof captureDocumentChunks>>;
  readonly detail: TrpcCapture<"databank.get">;
  readonly metadata: TrpcCapture<"databank.get">;
  readonly list: TrpcCapture<"databank.list">;
  readonly health: TrpcCapture<"databank.bankHealth">;
  readonly global: TrpcCapture<"databank.listGlobal">;
  readonly attachments: TrpcCapture<"databank.listAttachments">;
  readonly active: TrpcCapture<"databank.listActiveForChat">;
  readonly assets: TrpcCapture<"assets.listOwned">;
  readonly gallery: TrpcCapture<"assets.listGallery">;
  readonly blobs: TrpcCapture<"assets.resolveBlobRefs">;
}

interface CapturedEffects {
  readonly world: Awaited<ReturnType<typeof captureWorldBookRows>>;
  readonly regex: Awaited<ReturnType<typeof captureRegexRows>>;
  readonly chunks: Awaited<ReturnType<typeof captureDocumentChunks>>;
  readonly audit: readonly AuditLogRow[];
  readonly canon: {
    readonly books: readonly (typeof worldBooks.$inferSelect)[];
    readonly entries: readonly (typeof worldEntries.$inferSelect)[];
    readonly documents: readonly (typeof documentCanon.$inferSelect)[];
    readonly tags: readonly (typeof tagCanon.$inferSelect)[];
    readonly characterTags: readonly (typeof characterTags.$inferSelect)[];
    readonly personas: readonly (typeof personas.$inferSelect)[];
    readonly personaRelations: readonly (typeof characterPersonas.$inferSelect)[];
    readonly presets: readonly (typeof presets.$inferSelect)[];
    readonly rosters: readonly (typeof rosterPresets.$inferSelect)[];
    readonly members: readonly (typeof rosterPresetMembers.$inferSelect)[];
    readonly rules: readonly (typeof rosterPresetRules.$inferSelect)[];
  };
}

interface LibraryViews {
  readonly publication: { readonly worldInfo: CorpusWorldInfoLibrary; readonly regex: CorpusRegexLibrary; readonly relations: CorpusLibraryRelations };
  readonly world: WorldViews;
  readonly regex: RegexViews;
  readonly tags: TagViews;
  readonly persona: PersonaViews;
  readonly roster: RosterViews;
  readonly preset: PresetViews;
  readonly documents: DocumentViews;
  readonly refusals: {
    readonly errors: readonly (Error | undefined)[];
    readonly foreignBlobs: TrpcWireOutput<"assets.resolveBlobRefs">;
    readonly before: CapturedEffects;
    readonly after: CapturedEffects;
  };
}

async function read<P extends TrpcProcedurePath>(input: TrpcInput<P>, invoke: (input: TrpcInput<P>) => Promise<TrpcWireOutput<P>>): Promise<TrpcCapture<P>> {
  return { input, output: await invoke(input) };
}

async function refused<T>(operation: Promise<T>): Promise<Error | undefined> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return error;
  }
}

async function effects(root: ServerTestHarness, world: WorldViews, regex: RegexViews, document: DocumentViews): Promise<CapturedEffects> {
  const [bookRows, entryRows, documentRows, tagRows, tagRelations, personaRows, personaRelations, presetRows, rosterRows, memberRows, ruleRows] =
    await Promise.all([
      root.db.select().from(worldBooks).orderBy(worldBooks.id),
      root.db.select().from(worldEntries).orderBy(worldEntries.id),
      root.db.select().from(documentCanon).orderBy(documentCanon.id),
      root.db.select().from(tagCanon).orderBy(tagCanon.id),
      root.db.select().from(characterTags).orderBy(characterTags.characterId, characterTags.tagId),
      root.db.select().from(personas).orderBy(personas.id),
      root.db.select().from(characterPersonas).orderBy(characterPersonas.characterId, characterPersonas.personaId),
      root.db.select().from(presets).orderBy(presets.id),
      root.db.select().from(rosterPresets).orderBy(rosterPresets.id),
      root.db.select().from(rosterPresetMembers).orderBy(rosterPresetMembers.presetId, rosterPresetMembers.characterId),
      root.db.select().from(rosterPresetRules).orderBy(rosterPresetRules.presetId, rosterPresetRules.rulePresetId),
    ]);
  return {
    world: await captureWorldBookRows(root.db, world.book.id),
    regex: await captureRegexRows(
      root.db,
      regex.scripts.map((script) => script.id),
    ),
    chunks: await captureDocumentChunks(root.db, document.created.output.document.id),
    audit: await root.db.select().from(auditLogs).orderBy(auditLogs.id),
    canon: {
      books: bookRows,
      entries: entryRows,
      documents: documentRows,
      tags: tagRows,
      characterTags: tagRelations,
      personas: personaRows,
      personaRelations,
      presets: presetRows,
      rosters: rosterRows,
      members: memberRows,
      rules: ruleRows,
    },
  };
}

/** Isolate the actual world-library stages from unrelated corpus producers. */
export async function seedWorldInfoLibraryViews(root: ServerTestHarness, library: Library, caller: Caller, other: Caller): Promise<WorldViews> {
  const principal = await root.principalFor(root.ownerId);
  const character = await caller.character.create({
    input: createCharacterSchema.parse({
      handle: "library-lifecycle",
      name: "Library lifecycle keeper",
      description: "Keeps the native library's ordered history.",
    }),
  });
  const book = await seedWorldBookRows(root, {
    principal,
    input: createBookSchema.parse({ name: "Native lifecycle ledger" }),
  });
  const first = await seedWorldEntryRows(root, {
    principal,
    bookId: book.id,
    input: createEntrySchema.parse({ title: "Outer archive", content: "The outer archive preserves the first witness." }),
  });
  await root.services.worldInfo.updateEntry({ principal, entryId: first.id, input: { keys: ["archive"] } });
  const second = await seedWorldEntryRows(root, {
    principal,
    bookId: book.id,
    input: createEntrySchema.parse({ title: "Inner archive", content: "The inner archive preserves the second witness." }),
  });
  await root.services.worldInfo.updateEntry({ principal, entryId: second.id, input: { keys: ["witness"] } });
  await seedCharacterBookRows(root, { principal, characterId: character.id, bookId: book.id, role: "primary" });
  const ordered = await read<"worldInfo.applyEntryOrder">(
    { bookId: book.id, orderedEntryIds: [second.id, first.id, second.id] },
    caller.worldInfo.applyEntryOrder,
  );
  const orderedEntries = await read<"worldInfo.listEntries">({ bookId: book.id }, caller.worldInfo.listEntries);
  const replacement = await seedWorldBookRows(root, {
    principal,
    input: createBookSchema.parse({ name: "Native replacement ledger" }),
  });
  await seedCharacterBookRows(root, {
    principal,
    characterId: character.id,
    bookId: replacement.id,
    role: "primary",
  });
  const demoted = await read<"worldInfo.listForCharacter">({ characterId: character.id }, caller.worldInfo.listForCharacter);
  const exported = await read<"worldInfo.exportBook">({ bookId: book.id }, caller.worldInfo.exportBook);
  const collision = await other.worldInfo.createBook({ input: createBookSchema.parse({ name: book.name }) });
  await other.worldInfo.createEntry({
    bookId: collision.id,
    input: createEntrySchema.parse({ title: "Foreign archive", content: "The other owner preserves different native canon." }),
  });
  const imported = await read<"worldInfo.importFile">(exported.output, other.worldInfo.importFile);
  const repeated = await read<"worldInfo.importFile">(exported.output, other.worldInfo.importFile);
  const disposable = await caller.worldInfo.duplicateBook({ bookId: replacement.id });
  const deleted = await read<"worldInfo.removeBook">({ bookId: disposable.id }, caller.worldInfo.removeBook);
  return {
    character,
    book,
    first,
    second,
    replacement,
    ordered,
    orderedEntries,
    demoted,
    exported,
    collision,
    imported,
    repeated,
    deleted,
    persisted: await captureWorldBookRows(root.db, book.id),
    books: await read<"worldInfo.listBooks">(undefined, caller.worldInfo.listBooks),
    detail: await read<"worldInfo.getBook">({ bookId: library.world.book.id }, caller.worldInfo.getBook),
    usage: await read<"worldInfo.listBooksWithUsage">(undefined, caller.worldInfo.listBooksWithUsage),
    targets: await read<"worldInfo.listAttachmentsForBook">({ bookId: library.world.book.id }, caller.worldInfo.listAttachmentsForBook),
    characterBooks: await read<"worldInfo.listForCharacter">({ characterId: library.character.id }, caller.worldInfo.listForCharacter),
    personaBooks: await read<"worldInfo.listForPersona">({ personaId: library.persona.id }, caller.worldInfo.listForPersona),
    globalBooks: await read<"worldInfo.listGlobal">(undefined, caller.worldInfo.listGlobal),
    chatBooks: await read<"worldInfo.listForChat">({ chatId: library.room.chat.id }, caller.worldInfo.listForChat),
    inheritedBooks: await read<"worldInfo.listForChat">({ chatId: library.room.chat.id, includeInherited: true }, caller.worldInfo.listForChat),
  };
}

/** Isolate the actual regex-library stages from unrelated corpus producers. */
export async function seedRegexLibraryViews(root: ServerTestHarness, library: Library, caller: Caller, other: Caller): Promise<RegexViews> {
  const principal = await root.principalFor(root.ownerId);
  const scripts: Awaited<ReturnType<typeof seedRegexScriptRows>>[] = [];
  for (const [index, replacement] of ["archivist", "witness"].entries()) {
    scripts.push(
      await seedRegexScriptRows(root, {
        principal,
        input: createRegexScriptSchema.parse({
          name: `Native display ledger ${index}`,
          findRegex: "ledger",
          replaceString: replacement,
          targets: ["USER_INPUT", "AI_OUTPUT", "REASONING"],
          passes: ["display"],
        }),
      }),
    );
  }
  const [first, second] = scripts;
  if (first === undefined || second === undefined) {
    throw new Error("native ordered script population omitted a real script");
  }
  await seedGlobalRegexScriptRows(root, { principal, scriptId: first.id });
  await seedCharacterRegexScriptRows(root, { principal, characterId: library.character.id, scriptId: first.id });
  await seedPresetRegexScriptRows(root, { principal, presetId: library.preset.id, scriptId: first.id });
  for (const script of scripts) {
    await seedChatRegexScriptRows(root, { principal, chatId: library.room.chat.id, scriptId: script.id });
  }
  const before = await read<"regex.listForChat">({ chatId: library.room.chat.id }, caller.regex.listForChat);
  const ordered = await read<"regex.applyScopeOrder">(
    { scope: { kind: "chat", chatId: library.room.chat.id }, orderedScriptIds: [second.id, first.id] },
    caller.regex.applyScopeOrder,
  );
  const after = await read<"regex.listForChat">({ chatId: library.room.chat.id }, caller.regex.listForChat);
  // The host's display set with the room's regex master on, then off: the same read, two answers.
  const displayOn = await read<"regex.listDisplayScripts">({ chatId: library.room.chat.id }, caller.regex.listDisplayScripts);
  await caller.chat.setRegexAllow({ chatId: library.room.chat.id, lever: { kind: "master", enabled: false } });
  const displayOff = await read<"regex.listDisplayScripts">({ chatId: library.room.chat.id }, caller.regex.listDisplayScripts);
  await caller.chat.setRegexAllow({ chatId: library.room.chat.id, lever: { kind: "master", enabled: true } });
  const exported = await read<"regex.exportScript">({ scriptId: first.id }, caller.regex.exportScript);
  const imported = await read<"regex.importScriptFile">({ fileText: exported.output.fileText }, other.regex.importScriptFile);
  const repeated = await read<"regex.importScriptFile">({ fileText: exported.output.fileText }, other.regex.importScriptFile);
  const disposable = await caller.regex.duplicateScript({ scriptId: second.id });
  const bulk = await read<"regex.bulkSetEnabled">({ scriptIds: [disposable.id], enabled: false }, caller.regex.bulkSetEnabled);
  await caller.regex.attachToChat({ chatId: library.room.chat.id, scriptId: disposable.id });
  const detached = await read<"regex.detachFromChat">({ chatId: library.room.chat.id, scriptId: disposable.id }, caller.regex.detachFromChat);
  const detachedAgain = await read<"regex.detachFromChat">({ chatId: library.room.chat.id, scriptId: disposable.id }, caller.regex.detachFromChat);
  const deleted = await read<"regex.removeScript">({ scriptId: disposable.id }, caller.regex.removeScript);
  return {
    scripts,
    first,
    second,
    before,
    ordered,
    after,
    displayOff,
    displayOn,
    exported,
    imported,
    repeated,
    bulk,
    detached,
    detachedAgain,
    deleted,
    persisted: await captureRegexRows(
      root.db,
      scripts.map((script) => script.id),
    ),
    list: await read<"regex.listScripts">(undefined, caller.regex.listScripts),
    usage: await read<"regex.listScriptUsage">({ scriptId: first.id }, caller.regex.listScriptUsage),
    global: await read<"regex.listGlobal">(undefined, caller.regex.listGlobal),
    character: await read<"regex.listForCharacter">({ characterId: library.character.id }, caller.regex.listForCharacter),
    preset: await read<"regex.listForPreset">({ presetId: library.preset.id }, caller.regex.listForPreset),
  };
}

/** Keep pending and adopted observations before later library changes. */
export async function seedTagLibraryViews(root: ServerTestHarness, library: Library, caller: Caller): Promise<TagViews> {
  const principal = await root.principalFor(root.ownerId);
  const tag = await seedTagRows(root, {
    principal,
    input: createTagSchema.parse({ name: "Native lifecycle label" }),
  });
  await seedCharacterTagRows(root, { principal, characterId: library.character.id, tagId: tag.id, status: "pending" });
  await seedChatTagRows(root, { principal, chatId: library.room.chat.id, tagId: tag.id });
  await seedWorldBookTagRows(root, { principal, worldBookId: library.world.book.id, tagId: tag.id });
  await seedPersonaTagRows(root, { principal, personaId: library.persona.id, tagId: tag.id });
  await seedPresetTagRows(root, { principal, presetId: library.preset.id, tagId: tag.id });
  const pending = await read<"tag.listPendingSuggestions">({ characterId: library.character.id }, caller.tag.listPendingSuggestions);
  const before = await read<"tag.listTagsWithUsage">(undefined, caller.tag.listTagsWithUsage);
  const accepted = await seedCharacterTagRows(root, { principal, characterId: library.character.id, tagId: tag.id });
  return {
    tag,
    pending,
    before,
    accepted,
    usage: await read<"tag.listTagsWithUsage">(undefined, caller.tag.listTagsWithUsage),
    vocabulary: await read<"tag.listTagFilterVocabulary">(undefined, caller.tag.listTagFilterVocabulary),
    reaches: await Promise.all(
      TAG_TARGET_TYPES.map((targetType) => read<"tag.listAttachedEntities">({ tagId: tag.id, targetType }, caller.tag.listAttachedEntities)),
    ),
    pendingAfter: await read<"tag.listPendingSuggestions">({ characterId: library.character.id }, caller.tag.listPendingSuggestions),
  };
}

/** Isolate native persona portability and relation stages from unrelated corpus producers. */
export async function seedPersonaLibraryViews(library: Library, caller: Caller, other: Caller): Promise<PersonaViews> {
  const duplicate = await read<"persona.duplicate">({ personaId: library.persona.id }, caller.persona.duplicate);
  const exported = await read<"persona.export">({ personaId: duplicate.output.id }, caller.persona.export);
  const imported = await read<"persona.import">({ fileText: exported.output.fileText }, other.persona.import);
  const repeated = await read<"persona.import">({ fileText: exported.output.fileText }, other.persona.import);
  const disconnected = await read<"persona.disconnectFromCharacter">(
    { personaId: duplicate.output.id, characterId: library.character.id },
    caller.persona.disconnectFromCharacter,
  );
  const deleted = await read<"persona.remove">({ personaId: duplicate.output.id }, caller.persona.remove);
  return {
    duplicate,
    exported,
    imported,
    repeated,
    disconnected,
    deleted,
    connected: await read<"persona.listConnectedToCharacter">({ characterId: library.character.id }, caller.persona.listConnectedToCharacter),
    characters: await read<"persona.listConnectedCharacters">({ personaId: library.persona.id }, caller.persona.listConnectedCharacters),
  };
}

async function rosterViews(root: ServerTestHarness, library: Library, caller: Caller): Promise<RosterViews> {
  const principal = await root.principalFor(root.ownerId);
  const addedCharacter = await caller.character.create({
    input: createCharacterSchema.parse({
      handle: "library-roster",
      name: "Native roster witness",
      description: "Preserves its own seat in the native library party.",
    }),
  });
  const room = await caller.chat.startChat({ characterIds: [library.character.id], opening: "none" });
  const ruleCatalog = await read<"automation.listRulePresets">(undefined, caller.automation.listRulePresets);
  const input = createRosterPresetSchema.parse({
    name: "Native library party",
    anchorPersonaId: library.persona.id,
    groupConfig: { policy: "list", cardScope: "scoped", output: "per-speaker" },
    members: [
      { kind: "character", characterId: addedCharacter.id, position: 9, talkativeness: 0.25, disabled: true },
      { kind: "character", characterId: library.character.id, position: 41, talkativeness: 0.75, disabled: false },
    ],
    rules: [{ rulePresetId: CORPUS_LIBRARY_RULE_PRESET, knobs: {} }],
  });
  const persisted = await seedRosterPresetRows(root, { principal, input });
  const detail = await read<"rosterPreset.get">({ presetId: persisted.preset.id }, caller.rosterPreset.get);
  const applied = await read<"rosterPreset.applyToChat">(
    { presetId: persisted.preset.id, chatId: room.chat.id, timeZone: UTC_TIME_ZONE },
    caller.rosterPreset.applyToChat,
  );
  const firstRules = await read<"automation.listRules">({ chatId: room.chat.id }, caller.automation.listRules);
  const appliedAgain = await read<"rosterPreset.applyToChat">(applied.input, caller.rosterPreset.applyToChat);
  const repeatedRules = await read<"automation.listRules">({ chatId: room.chat.id }, caller.automation.listRules);
  return {
    addedCharacter,
    room,
    persisted,
    detail,
    applied,
    appliedAgain,
    ruleCatalog,
    firstRules,
    repeatedRules,
    list: await read<"rosterPreset.list">(undefined, caller.rosterPreset.list),
    chat: await read<"chat.getChat">({ chatId: room.chat.id }, caller.chat.getChat),
  };
}

async function presetViews(library: Library, actors: Actors, caller: Caller): Promise<PresetViews> {
  // A default connection stays silent about markers its route cannot place; a stored cache setting is the user's choice and still
  // warns, so the readout's cache warnings need the text connection to store one.
  await caller.connection.update({ connectionId: actors.connections.text.id, patch: { promptCache: SHIPPED_PROMPT_CACHE } });
  const settings = await caller.settings.getUserSettings();
  const previous = settings.config.seeds.defaultPresetId;
  const detail = await read<"preset.get">({ id: library.preset.id }, caller.preset.get);
  const inactive = await read<"preset.listUsage">({ id: library.preset.id }, caller.preset.listUsage);
  let active: TrpcCapture<"preset.listUsage">;
  try {
    await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: library.preset.id } });
    active = await read<"preset.listUsage">({ id: library.preset.id }, caller.preset.listUsage);
  } finally {
    await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: previous } });
  }
  return {
    detail,
    inactive,
    active,
    restored: await read<"preset.listUsage">({ id: library.preset.id }, caller.preset.listUsage),
    previous,
    restoredDefault: (await caller.settings.getUserSettings()).config.seeds.defaultPresetId,
    list: await read<"preset.list">(undefined, caller.preset.list),
    effective: await read<"preset.resolveEffective">(
      { id: library.preset.id, target: { kind: "connection", connectionId: actors.connections.text.id } },
      caller.preset.resolveEffective,
    ),
  };
}

async function documentViews(root: ServerTestHarness, library: Library, caller: Caller): Promise<DocumentViews> {
  const input = {
    name: "Native lifecycle source",
    text: "The native archive records an intact intake and its independently preserved witness.",
    destination: { kind: "global" as const },
  };
  const created = { input, output: await caller.databank.createFromText(input) };
  const id = created.output.document.id;
  const intake = (await caller.workloads.list()).filter((job) => !job.poison && job.kind === "databank-ingest" && job.params.documentId === id);
  if (intake.length !== 1) {
    throw new Error("native document intake has no unique admitted queue receipt");
  }
  const settledIntake = await settleCorpusWorkloads(root, caller, intake);
  const chunks = await captureDocumentChunks(root.db, id);
  const repeated = await read<"databank.createFromText">(input, caller.databank.createFromText);
  const reindexInput = { scope: { kind: "document" as const, documentId: id }, mode: "chunk-embed" as const };
  const queuedBefore = new Set((await caller.workloads.list()).map((job) => job.id));
  const reindexed = await read<"databank.reindex">(reindexInput, caller.databank.reindex);
  const reindexJobs = (await caller.workloads.list()).filter((job) => job.kind === "databank-reindex" && !queuedBefore.has(job.id));
  if (reindexJobs.length !== 1) {
    throw new Error("native databank reindex left no unique admitted workload");
  }
  const jobs = await settleCorpusWorkloads(root, caller, reindexJobs);
  return {
    created,
    intake,
    settledIntake,
    repeated,
    chunks,
    reindexed,
    jobs,
    repeatedChunks: await captureDocumentChunks(root.db, id),
    detail: await read<"databank.get">({ id, includeText: true }, caller.databank.get),
    metadata: await read<"databank.get">({ id }, caller.databank.get),
    list: await read<"databank.list">({ search: "Native lifecycle source", limit: 1 }, caller.databank.list),
    health: await read<"databank.bankHealth">(undefined, caller.databank.bankHealth),
    global: await read<"databank.listGlobal">(undefined, caller.databank.listGlobal),
    attachments: await read<"databank.listAttachments">({ id: library.document.id }, caller.databank.listAttachments),
    active: await read<"databank.listActiveForChat">({ chatId: library.room.chat.id }, caller.databank.listActiveForChat),
    assets: await read<"assets.listOwned">({ kinds: ["gallery"], limit: ASSET_LIST_LIMIT_MAX }, caller.assets.listOwned),
    gallery: await read<"assets.listGallery">({ subjectCharacterId: library.character.id, limit: ASSET_LIST_LIMIT_MAX }, caller.assets.listGallery),
    blobs: await read<"assets.resolveBlobRefs">({ assetIds: [library.asset.assetId] }, caller.assets.resolveBlobRefs),
  };
}

/** Produce missing library projections through actual writers/readers without changing earlier corpus cohorts. */
export async function seedCorpusLibraryViews(root: ServerTestHarness, library: Library, actors: Actors): Promise<LibraryViews> {
  const caller = await root.internalCallerFor(root.ownerId);
  const other = await root.internalCallerFor(actors.secondUserId);
  const world = await seedWorldInfoLibraryViews(root, library, caller, other);
  const regex = await seedRegexLibraryViews(root, library, caller, other);
  const tags = await seedTagLibraryViews(root, library, caller);
  const persona = await seedPersonaLibraryViews(library, caller, other);
  const roster = await rosterViews(root, library, caller);
  const preset = await presetViews(library, actors, caller);
  const documents = await documentViews(root, library, caller);
  await root.settleBackground();
  const before = await effects(root, world, regex, documents);
  const errors = await Promise.all([
    refused(other.worldInfo.getBook({ bookId: world.book.id })),
    refused(other.worldInfo.listAttachmentsForBook({ bookId: world.book.id })),
    refused(other.regex.listScriptUsage({ scriptId: regex.first.id })),
    refused(other.regex.applyScopeOrder({ scope: { kind: "chat", chatId: library.room.chat.id }, orderedScriptIds: [regex.second.id, regex.first.id] })),
    refused(other.tag.listAttachedEntities({ tagId: tags.tag.id, targetType: "character" })),
    refused(other.persona.listConnectedCharacters({ personaId: library.persona.id })),
    refused(other.rosterPreset.get({ presetId: roster.persisted.preset.id })),
    refused(other.rosterPreset.applyToChat({ presetId: roster.persisted.preset.id, chatId: roster.room.chat.id, timeZone: UTC_TIME_ZONE })),
    refused(other.preset.listUsage({ id: library.preset.id })),
    refused(other.databank.listAttachments({ id: library.document.id })),
    refused(other.databank.listActiveForChat({ chatId: library.room.chat.id })),
    refused(caller.worldInfo.importFile({ fileText: "{" })),
    refused(caller.regex.importScriptFile({ fileText: "{" })),
    refused(caller.persona.import({ fileText: "{" })),
  ]);
  const foreignBlobs = await other.assets.resolveBlobRefs({ assetIds: [library.asset.assetId] });
  const after = await effects(root, world, regex, documents);
  await root.settleBackground();
  const viewer = await caller.sessions.me();
  const [characterReach, chatReach, worldBookReach, personaReach, presetReach] = tags.reaches;
  if (characterReach === undefined || chatReach === undefined || worldBookReach === undefined || personaReach === undefined || presetReach === undefined) {
    throw new Error("native tag publication omitted an attachment target capture");
  }
  return {
    world,
    regex,
    tags,
    persona,
    roster,
    preset,
    documents,
    refusals: { errors, foreignBlobs, before, after },
    publication: {
      relations: {
        viewerUserId: viewer.userId,
        ids: {
          tagId: tags.tag.id,
          characterId: library.character.id,
          personaId: library.persona.id,
          rosterPresetId: roster.persisted.preset.id,
          rosterChatId: roster.room.chat.id,
          presetId: library.preset.id,
          connectionId: actors.connections.text.id,
        },
        reads: {
          tagPending: tags.pending,
          tagPendingAfter: tags.pendingAfter,
          tagBefore: tags.before,
          tagUsage: tags.usage,
          tagVocabulary: tags.vocabulary,
          characterReach,
          chatReach,
          worldBookReach,
          personaReach,
          presetReach,
          personaConnected: persona.connected,
          personaCharacters: persona.characters,
          rosterDetail: roster.detail,
          rosterList: roster.list,
          rosterApplied: roster.applied,
          rosterAppliedAgain: roster.appliedAgain,
          rosterChat: roster.chat,
          ruleCatalog: roster.ruleCatalog,
          presetDetail: preset.detail,
          presetList: preset.list,
          presetInactive: preset.inactive,
          presetActive: preset.active,
          presetRestored: preset.restored,
          presetEffective: preset.effective,
          rulesFirst: roster.firstRules,
          rulesRepeated: roster.repeatedRules,
        },
      },
      worldInfo: {
        viewerUserId: viewer.userId,
        ids: {
          libraryBookId: library.world.book.id,
          orderedBookId: world.book.id,
          entryId: world.first.id,
          demotedCharacterId: world.character.id,
          characterId: library.character.id,
          personaId: library.persona.id,
          chatId: library.room.chat.id,
        },
        reads: {
          orderedEntries: world.orderedEntries,
          demoted: world.demoted,
          books: world.books,
          detail: world.detail,
          usage: world.usage,
          targets: world.targets,
          characterBooks: world.characterBooks,
          personaBooks: world.personaBooks,
          globalBooks: world.globalBooks,
          chatBooks: world.chatBooks,
          inheritedBooks: world.inheritedBooks,
        },
      },
      regex: {
        viewerUserId: viewer.userId,
        ids: { scriptId: regex.first.id, characterId: library.character.id, presetId: library.preset.id, chatId: library.room.chat.id },
        reads: {
          before: regex.before,
          after: regex.after,
          displayOff: regex.displayOff,
          displayOn: regex.displayOn,
          list: regex.list,
          usage: regex.usage,
          global: regex.global,
          character: regex.character,
          preset: regex.preset,
        },
      },
    },
  };
}
