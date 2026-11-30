// The one generator of an owner password nobody typed: the container's first boot (`docker/entrypoint.sh`) and the
// operator reset (`packages/server/src/entry/reset-owner-password.ts`). The entrypoint imports this file by path before
// the app starts, so it imports nothing but `node:crypto`.
import { randomBytes } from "node:crypto";

// 120 random bits as 20 base64url characters: no character a shell or a paste mangles.
const GENERATED_PASSWORD_BYTES = 15;

/** A fresh random password. */
export function generatePassword(): string {
  return randomBytes(GENERATED_PASSWORD_BYTES).toString("base64url");
}
