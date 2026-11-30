// drizzle-kit config for the buddy database, a second SQLite file with its own migration chain (D363). Generate with
// `pnpm --filter @orb/db exec drizzle-kit generate --name <what-changed> --config=drizzle.buddy.config.ts`. The column
// naming convention in `drizzle.config.ts` holds here too.

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/buddy/schema.ts",
  out: "./src/buddy/migrations",
  strict: true,
  verbose: true,
});
