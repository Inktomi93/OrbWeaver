import type { ImportReuse } from "@orb/contracts/import";
import type { PortableFile } from "@orb/contracts/portability";
import type {
  ExportedCardScripts,
  ImportCardScriptsArgs,
  ImportGlobalScriptsArgs,
  ImportPresetScriptsArgs,
  RegexScriptCard,
  StRegexScriptFields,
} from "@orb/contracts/regex";
import type { CharacterId, ChatId, PresetId, RegexScriptId, UserId } from "@orb/kit/ids";

/** The rooms each script reaches, keyed by script id. */
export type ResolveRegexScriptRoomsOp = (scriptIds: readonly RegexScriptId[]) => Promise<Map<RegexScriptId, ChatId[]>>;

/** The card lift: a card's by-value scripts become library rows and character attachments. */
export type ImportCardScripts = (args: ImportCardScriptsArgs) => Promise<ImportCardScriptsResult>;

export type ImportPresetScripts = (args: ImportPresetScriptsArgs) => Promise<ImportCardScriptsResult>;

/** What a dry run answers for one script a lift carries: `reuse` says why the lift mints no row for it (an owned row
 *  holds it, or an earlier script of the same run mints it) and is `null` when it mints one; `refused` is the write
 *  door's reason when it would mint one and the door refuses it. An owned row's `enabled` is its own switch, which the
 *  lift keeps whatever the file says. */
export type ScriptPlan =
  | { readonly reuse: Extract<ImportReuse, "library">; readonly enabled: boolean }
  | { readonly reuse: Exclude<ImportReuse, "library"> | null }
  | { readonly refused: string };

/** The preset lifts of a folder run, dry: per preset in run order, per script, what {@link ImportPresetScripts} does
 *  with it. Read-only. */
export type PlanPresetScripts = (args: {
  readonly ownerId: UserId;
  readonly presets: readonly (readonly RegexScriptCard[])[];
}) => Promise<readonly (readonly ScriptPlan[])[]>;

/** Each of the owner's presets that holds scripts, with each attached script's {@link regexScriptContentKey} in the
 *  preset's run order: what a preset import compares a file's own scripts against. Read-only. */
export type ListPresetScriptKeys = (args: { readonly ownerId: UserId }) => Promise<ReadonlyMap<PresetId, readonly string[]>>;

/** Each of the owner's presets that holds scripts, with its attached scripts in run order on the card wire, for a
 *  preset export. Only the owner's own rows are read. */
export type ExportPresetScripts = (args: { readonly ownerId: UserId }) => Promise<ReadonlyMap<PresetId, readonly (RegexScriptCard & StRegexScriptFields)[]>>;

/** Delete those of the named owned scripts that sit on no attachment (global, character, preset or room) and answer how
 *  many went. A script another scope uses is kept, whatever the caller named. */
export type RemoveUnattachedScripts = (args: {
  readonly ownerId: UserId;
  readonly scriptIds: readonly RegexScriptId[];
}) => Promise<{ readonly affected: number }>;

export type ImportGlobalScripts = (args: ImportGlobalScriptsArgs) => Promise<ImportCardScriptsResult>;

/** The card re-embed: the character's attached scripts back out to the card-wire shape. */
export type ExportCardScripts = (args: { readonly ownerId: UserId; readonly characterId: CharacterId }) => Promise<ExportedCardScripts>;

/** Every script the owner owns, one portable file each. */
export type ExportRegexScripts = (args: { readonly ownerId: UserId }) => Promise<readonly PortableFile[]>;

/** Import one `regex/*.json`. `created: false` means it matched an existing row; `notes` names what the file lost. */
export type ImportRegexScript = (args: { readonly ownerId: UserId; readonly bytes: Uint8Array }) => Promise<{
  readonly created: boolean;
  readonly notes: readonly string[];
}>;

/** The host-handoff regex copy takes these args. The copy returns unexecuted statements, so its signature stays
 *  with each consuming domain. */
export interface CopyHandoffRegexScriptsArgs {
  readonly fromOwnerId: UserId;
  readonly toOwnerId: UserId;
  readonly chatId: ChatId;
}

/** How many script rows the handoff regex copy would mint for `toOwnerId`. Read-only. */
export type CountHandoffRegexScripts = (args: CopyHandoffRegexScriptsArgs) => Promise<number>;

/** A script an import left out, by its file's name, and why. */
export interface RegexScriptRefusal {
  readonly name: string;
  readonly reason: string;
}

/** What a regex lift did - the counts the import report surfaces. */
export interface ImportCardScriptsResult {
  /** Fresh library rows minted from the by-value payload. */
  readonly created: number;
  /** Candidates that matched an existing owned row (carried reference OR content-equal) and were attached
   *  rather than cloned. */
  readonly reused: number;
  /** Candidates refused at the write door (their find pattern costs too much to compile), neither stored nor
   *  attached. */
  readonly refused: readonly RegexScriptRefusal[];
}
