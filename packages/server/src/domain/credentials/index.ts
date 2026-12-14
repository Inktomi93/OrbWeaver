// domain/credentials — FRONT DOOR: the only legal external import. Cross-boundary types (ResolvedSecret,
// CredentialHealth) live in @orb/contracts/credentials;
// callers import them from there directly, not through this front door.

export { CREDENTIALS_OP_CODES } from "./contract/errors.ts";
export type { CredentialsService } from "./contract/service.ts";
export { createCredentialHealthThrottle } from "./health/throttle.ts";
// The parsed-document ids a chat turn reuses per key, injected into the inference runtime at the composition root.
export { createDocumentUploadStore } from "./persistence/document-uploads.ts";
// Boot's credentials-key settlement (`entry/boot/boot-secrets`) refuses to mint a key while this is true.
// A boot verb that reads or writes rows of every owner takes `BootDatabaseHandle`, which only boot mints (D335).
export { hasSealedCredentials } from "./persistence/key-dependents.ts";
export { createOwnedCredentialProvider } from "./persistence/owned.ts";
export { createProviderKeysHeld } from "./persistence/provider-keys.ts";
export { createCredentialsService } from "./service.ts";
export { credentialHealthSchema, credentialStorageStatusSchema } from "./substrate/index.ts";
