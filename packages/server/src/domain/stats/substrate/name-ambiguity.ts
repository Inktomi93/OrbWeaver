// Stamps each character row with the library's name-collision verdict, asked once for the names on the rows. The verdict
// is the character domain's (`character.list` gives the same one), over the whole library, so a row's label never
// depends on which page or month it was read in.

import type { UserId } from "@orb/kit/ids";
import type { StatsContext } from "../contract/service.ts";

export async function withNameAmbiguity<T extends { readonly name: string }>(
  ctx: Pick<StatsContext, "readAmbiguousCharacterNames">,
  ownerId: UserId,
  rows: readonly T[],
): Promise<(T & { nameIsAmbiguous: boolean })[]> {
  const ambiguous = new Set(
    await ctx.readAmbiguousCharacterNames(
      ownerId,
      rows.map((row) => row.name),
    ),
  );
  return rows.map((row) => ({ ...row, nameIsAmbiguous: ambiguous.has(row.name.toLowerCase()) }));
}
