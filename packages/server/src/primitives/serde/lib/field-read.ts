// The tolerant field read every SillyTavern grammar reads through. Each field is read through its own schema, one field
// at a time, so a field the file spells wrong drops to its default alone, is named in the read's notes, and never
// refuses the file. A value that is absent or JSON `null` has nothing to drop. A list (or a map) keeps every item its
// schema reads.

import type { ImportFieldNote } from "@orb/contracts/import";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";

/** How a field that fails its schema keeps what it can: a list item by item, a map entry by entry. */
export type FieldHeal = "items" | "entries";

/** The note reason for a value its field schema cannot read. */
export const MALFORMED_FIELD = "not a readable value for this field, so it was left out";

function lostItems(lost: number, total: number): string {
  return `${String(lost)} of its ${String(total)} items are not readable values for this field, so they were left out`;
}

/** Whether the schema reads the value. A caught schema (one ending in `.catch`) answers success with `undefined` for a
 *  value it refused, so that counts as not read. */
export function readsAs(schema: z.core.$ZodType, value: unknown): boolean {
  const parsed = z.safeParse(schema, value);
  return parsed.success && parsed.data !== undefined;
}

/** One field read: where it sits, the notes a drop is named in, and how a failing value keeps what it can. `notes` is
 *  null where a drop loses nothing the owner wrote: the raw value is kept whole elsewhere (a residue, an entry's
 *  metadata), or the field is a reference the app carries for itself. */
export interface FieldRead {
  readonly value: unknown;
  readonly field: string;
  readonly notes: ImportFieldNote[] | null;
  readonly heal?: FieldHeal | undefined;
}

/** The part of the value its schema reads, as the file spelled it, or undefined when none is. */
function keptRaw(schema: z.core.$ZodType, { value, field, notes, heal }: FieldRead): unknown {
  if (value === undefined || value === null || readsAs(schema, value)) {
    return value ?? undefined;
  }
  if (heal === "items" && Array.isArray(value)) {
    const kept = value.filter((item) => readsAs(schema, [item]));
    notes?.push({ field, reason: lostItems(value.length - kept.length, value.length) });
    return kept;
  }
  if (heal === "entries" && isPlainObject(value)) {
    const entries = Object.entries(value);
    const kept = entries.filter(([key, item]) => readsAs(schema, { [key]: item }));
    notes?.push({ field, reason: lostItems(entries.length - kept.length, entries.length) });
    return Object.fromEntries(kept);
  }
  notes?.push({ field, reason: MALFORMED_FIELD });
  return undefined;
}

/** One field read through its schema, or undefined when nothing of it reads. */
export function readValue<T>(schema: z.ZodType<T>, read: FieldRead): T | undefined {
  const kept = keptRaw(schema, read);
  return kept === undefined ? undefined : schema.parse(kept);
}

/** Every field of a partial field object, each read through its own schema. The object parse then reads only what
 *  each field schema already read, so it cannot refuse. */
export function readFields<Shape extends z.core.$ZodShape>(fields: z.ZodObject<Shape>, read: (key: string) => FieldRead): z.output<z.ZodObject<Shape>> {
  const kept: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(fields.shape)) {
    kept[key] = keptRaw(schema, read(key));
  }
  return fields.parse(kept);
}

/** Name a value the file holds (not absent, not JSON null) in a shape its reader cannot read; the caller leaves it out. */
export function noteUnreadable(value: unknown, readable: boolean, field: string, notes: ImportFieldNote[]): void {
  if (value !== undefined && value !== null && !readable) {
    notes.push({ field, reason: MALFORMED_FIELD });
  }
}
