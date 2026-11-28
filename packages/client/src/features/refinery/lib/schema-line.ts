// The readout of a stage that runs the built-in payload schema rather than a saved one.
export const BUILT_IN_SCHEMA_LINE = "Fixed (built-in)";

/** A stage on a saved schema: the schema's name and the version each run is pinned to. */
export function savedSchemaLine(name: string, version: number): string {
  return `${name} · version ${String(version)}`;
}

/** A run's chip when its stage ran on a saved schema: which version the run was produced under, since each save makes a new one. */
export function customRunChip(version: number): string {
  return `Custom schema · version ${String(version)}`;
}

/** The editor's line over a saved schema: what the version counts, and that runs record it. */
export function schemaVersionText(version: number): string {
  return `Version ${String(version)}. Each saved change to the schema makes a new version, and every run records the version it ran under.`;
}
