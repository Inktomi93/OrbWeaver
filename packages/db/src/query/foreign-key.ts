// foreign-key — a `foreignKey(...).onDelete(...)` that type-aware lint can resolve however it is asked. drizzle's `foreignKey`
// has a deprecated callback overload first, and a lint asked before the table call has typed its columns resolves the call
// to that overload. This takes the object overload's one generic signature, so the column count and the same-table check
// stay, and builds the builder `foreignKey` returns, so the generated DDL is the same. A db-layer primitive, not a schema file.
import type { AnySQLiteColumn, UpdateDeleteAction } from "drizzle-orm/sqlite-core";
import { ForeignKeyBuilder } from "drizzle-orm/sqlite-core";

type ColumnsOf<TTableName extends string, TColumns extends readonly AnySQLiteColumn[]> = {
  [Key in keyof TColumns]: AnySQLiteColumn<{ tableName: TTableName }>;
};

export function foreignKeyOnDelete<
  TTableName extends string,
  TForeignTableName extends string,
  TColumns extends [AnySQLiteColumn<{ tableName: TTableName }>, ...AnySQLiteColumn<{ tableName: TTableName }>[]],
>(
  config: { readonly name: string; readonly columns: TColumns; readonly foreignColumns: ColumnsOf<TForeignTableName, TColumns> },
  onDelete: UpdateDeleteAction,
): ForeignKeyBuilder {
  return new ForeignKeyBuilder(() => config, { onDelete });
}
