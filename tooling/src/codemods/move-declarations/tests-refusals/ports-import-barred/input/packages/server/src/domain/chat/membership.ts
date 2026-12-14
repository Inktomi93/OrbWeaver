import type { RowId } from "#src/infra/rows.ts";

export interface ChatMembership {
  readonly row: RowId;
}

export const stays = 1;
