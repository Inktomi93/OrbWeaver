// domain/preset/persistence/word-list-names — the Word lists library's two reads and writes into the owner's presets
// (D358). A preset attaches library lists by name in `params.wordLists` and names its slop list in `params.slopList`, so
// the library asks which presets name a list, and a rename may carry those names along. The word-lists domain never
// touches the presets table; compose binds these two producers to its injected ops.
//
// - A preset whose stored config this build cannot read faithfully is skipped by both: its names are unknown, and a
//   rewrite would replace the blob with a stand-in.
// - The rename is a statement, not a write: the library batches it with its own rename, so a preset never names a list
//   the library no longer holds under that name.

import type { PromptConfig } from "@orb/contracts/preset";
import { PROMPT_CONFIG_SCHEMA_VERSION, promptConfigConfig } from "@orb/contracts/preset";
import type { WordListUse } from "@orb/contracts/word-lists";
import { presets } from "@orb/db";
import type { DatabaseHandle, StatementToken } from "@orb/db/wiring";
import { databaseForOwner, statementToken } from "@orb/db/wiring-owner";
import type { PresetId, UserId } from "@orb/kit/ids";
import { and, eq } from "drizzle-orm";
import type { PresetsNamingWordListOp } from "#src/ports/word-lists.needs.ts";
import { listOwned } from "./queries.ts";

interface ReadPreset {
  readonly id: PresetId;
  readonly name: string;
  readonly config: PromptConfig;
}

function usesOf(config: PromptConfig, listName: string): WordListUse[] {
  const uses: WordListUse[] = [];
  if (config.params.wordLists?.includes(listName) === true) {
    uses.push("attached");
  }
  if (config.params.slopList === listName) {
    uses.push("slop");
  }
  return uses;
}

async function readPresets(handle: DatabaseHandle, ownerId: UserId): Promise<ReadPreset[]> {
  const rows = await listOwned(databaseForOwner(handle), ownerId);
  return rows.flatMap((row) => {
    const outcome = promptConfigConfig.parseOutcome(row.config, row.schemaVersion);
    return outcome.intact ? [{ id: row.id, name: row.name, config: outcome.value }] : [];
  });
}

/** The owner's presets that name the list `listName`, oldest first. */
export function createPresetsNamingWordList(handle: DatabaseHandle): PresetsNamingWordListOp {
  return async (ownerId, listName) =>
    (await readPresets(handle, ownerId)).flatMap((preset) => {
      const uses = usesOf(preset.config, listName);
      return uses.length === 0 ? [] : [{ id: preset.id, name: preset.name, uses }];
    });
}

function renamed(config: PromptConfig, from: string, to: string): PromptConfig {
  const { wordLists, slopList } = config.params;
  return {
    ...config,
    params: {
      ...config.params,
      ...(wordLists === undefined ? {} : { wordLists: [...new Set(wordLists.map((name) => (name === from ? to : name)))] }),
      ...(slopList === from ? { slopList: to } : {}),
    },
  };
}

/** The statements that rename the list `from` to `to` in every owned preset that names it, stamped `at`. */
export function createRenameWordListInPresets(
  handle: DatabaseHandle,
): (ownerId: UserId, from: string, to: string, at: number) => Promise<readonly StatementToken[]> {
  return async (ownerId: UserId, from: string, to: string, at: number): Promise<readonly StatementToken[]> => {
    const db = databaseForOwner(handle);
    return (await readPresets(handle, ownerId))
      .filter((preset) => usesOf(preset.config, from).length > 0)
      .map((preset) =>
        statementToken(
          db
            .update(presets)
            .set({ config: renamed(preset.config, from, to), schemaVersion: PROMPT_CONFIG_SCHEMA_VERSION, updatedAt: at })
            .where(and(eq(presets.id, preset.id), eq(presets.ownerId, ownerId))),
        ),
      );
  };
}
