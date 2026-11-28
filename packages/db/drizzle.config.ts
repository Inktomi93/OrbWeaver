// drizzle-kit config — points the generator at the schema barrel. `generate` is runnable now
// (`pnpm --filter @orb/db exec drizzle-kit generate`) and diffs `src/schema/index.ts` → SQL in
// `src/migrations/`. The `0000_baseline` is generated from the complete prelaunch schema. Dialect `sqlite` is the
// offline, credential-free generator target; the runtime is `node:sqlite` (the emitted DDL is identical).
//
// CONVENTION (Wave-1 must follow): name every column explicitly in snake_case (e.g. `text("created_at")`).
// No `casing` transform is configured, so an omitted column name would NOT be snake-cased — and the
// runtime `drizzle()` call would then disagree with the generated DDL. Explicit names avoid that.

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema/index.ts",
  out: "./src/migrations",
  strict: true,
  verbose: true,
});
