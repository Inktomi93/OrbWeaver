// domain/buddy/substrate/bundle — a session's files as the plugin domain takes them: a deterministic zip, and the
// identity a manifest names. The plugin domain's funnel judges everything else when the bytes reach it.
import { pluginManifestSchema } from "@orb/contracts/plugin";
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
