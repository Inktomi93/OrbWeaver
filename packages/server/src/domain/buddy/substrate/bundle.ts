// domain/buddy/substrate/bundle — a session's files as the plugin domain takes them: a deterministic zip, and the
// identity a manifest names. The plugin domain's funnel judges everything else when the bytes reach it.
import { PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ASSET_ENTRY_RE, PLUGIN_UI_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { builtBundle, storedBuildOutput } from "@orb/workbench";
import { zipSync } from "fflate";
import { z } from "zod";

type Files = ReadonlyMap<string, Uint8Array>;

// fflate's zipSync takes its DOS date from local time and refuses 1980-01-01, so a mid-year UTC stamp keeps the packed
// bundle identical on every host.
// 2020-06-01T00:00:00Z.
const BUNDLE_MTIME_MS = 1_590_969_600_000;

/** `files` as bundle bytes, the same on every host for the same files. */
export function zipBundle(files: Files): Uint8Array {
  return zipSync(Object.fromEntries([...files].map(([path, bytes]) => [path, [bytes, { mtime: BUNDLE_MTIME_MS }] as const])));
}

// The identity half of a manifest; the plugin domain's funnel judges the rest when the user installs.
const manifestIdentitySchema = z.object({ id: pluginManifestSchema.shape.id, version: pluginManifestSchema.shape.version }).strip();

/** The slug and version a manifest's bytes name, or `undefined` when they name none. */
export function manifestIdentityOf(bytes: Uint8Array | undefined): z.output<typeof manifestIdentitySchema> | undefined {
  const parsed = bytes === undefined ? undefined : manifestIdentitySchema.safeParse(parseJson(new TextDecoder().decode(bytes)));
  return parsed?.success === true ? parsed.data : undefined;
}

const manifestNameSchema = z.object({ name: pluginManifestSchema.shape.name }).strip();

/** The display name a manifest's bytes give, or `undefined` when they give none. */
export function manifestNameOf(bytes: Uint8Array | undefined): string | undefined {
  const parsed = bytes === undefined ? undefined : manifestNameSchema.safeParse(parseJson(new TextDecoder().decode(bytes)));
  return parsed?.success === true ? parsed.data.name : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    // Unparseable text is a manifest that names nothing; anything else is a fault.
    if (err instanceof SyntaxError) {
      return undefined;
    }
    throw err;
  }
}

/** Whether a path is one the plugin bundle carries. */
export const isBundleEntry = (path: string): boolean =>
  path === PLUGIN_MANIFEST_ENTRY || path === PLUGIN_MAIN_ENTRY || path === PLUGIN_UI_ENTRY || PLUGIN_UI_ASSET_ENTRY_RE.test(path);

/** The bundle entries a snapshot would install as it is stored, with no compile: its own `main.js`, or else its
 *  stored build output. `undefined` when it holds neither. */
export function storedBundle(files: Files): Files | undefined {
  if (!files.has(PLUGIN_MANIFEST_ENTRY)) {
    return undefined;
  }
  if (files.has(PLUGIN_MAIN_ENTRY)) {
    return new Map([...files].filter(([path]) => isBundleEntry(path)));
  }
  const output = storedBuildOutput(files);
  return output.size === 0 ? undefined : builtBundle(files, output);
}
