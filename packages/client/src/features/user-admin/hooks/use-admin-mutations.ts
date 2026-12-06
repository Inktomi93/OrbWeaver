// The Admin pane's mutations, one createEntityMutation per verb. None are busDriven: the admin verbs act
// on other users' rows so the actor's own bus never carries them. Row writes invalidate their reads;
// process restart reconciles no cached row and instead awaits a new live process identity.

import type { EffectiveAppConfig } from "@orb/contracts/settings";
import type { InvalidateQueryFilters } from "@tanstack/react-query";
import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { createEntityMutation } from "#data";
import { ADMIN_PROVIDER_FAILURE_TOAST } from "../lib/user-admin-names.ts";

/** Restart has no row to invalidate. Both failures are stated on screen: the open confirmation states a refusal, and the
 *  control's status line states a lost response. */
export const useRestartServer = createEntityMutation<inferInput<Trpc["admin"]["restart"]>, inferOutput<Trpc["admin"]["restart"]>>({
  options: (trpc) => trpc.admin.restart.mutationOptions({ retry: false }),
  invalidates: () => [],
  failureShownInline: "RestartServerControl: the confirmation's alert for a refusal, its status line for a lost response",
});

/** Mint a loginable local human (handle + password + role). Invalidates the user table. */
export const useCreateUser = createEntityMutation<inferInput<Trpc["admin"]["createUser"]>, unknown>({
  options: (trpc) => trpc.admin.createUser.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listUsers.queryFilter()],
  errorToast: "Couldn't create the user. That handle may already be taken.",
});

/** Grant/revoke the delegated `admin` role (owner-only server-side — `requireOwner`). */
export const useSetRole = createEntityMutation<inferInput<Trpc["admin"]["setRole"]>, unknown>({
  options: (trpc) => trpc.admin.setRole.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listUsers.queryFilter()],
  errorToast: "Couldn't change the role.",
});

/** Enable/disable an account (disable also revokes the target's live sessions server-side). */
export const useSetEnabled = createEntityMutation<inferInput<Trpc["admin"]["setEnabled"]>, unknown>({
  options: (trpc) => trpc.admin.setEnabled.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listUsers.queryFilter(), trpc.admin.listSessions.pathFilter()],
  errorToast: "Couldn't change the account's enabled state.",
});

/** B5 — link an existing non-owner human row to a stable SSO subject (owner/agent targets + a subject bound
 *  elsewhere are refused server-side). Invalidates the user table so the linked row leaves the linkable set. */
export const useLinkSsoIdentity = createEntityMutation<inferInput<Trpc["admin"]["linkSsoIdentity"]>, unknown>({
  options: (trpc) => trpc.admin.linkSsoIdentity.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listUsers.queryFilter()],
  errorToast: "Couldn't link the SSO identity. That subject may already be linked to another account.",
});

/** Set a user's local password (revokes all of their live sessions server-side). */
export const useResetPassword = createEntityMutation<inferInput<Trpc["admin"]["resetPassword"]>, unknown>({
  options: (trpc) => trpc.admin.resetPassword.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listSessions.pathFilter()],
  errorToast: "Couldn't reset the password.",
});

/** Revoke ONE session (the per-device kick). */
export const useRevokeSession = createEntityMutation<inferInput<Trpc["admin"]["revokeSession"]>, unknown>({
  options: (trpc) => trpc.admin.revokeSession.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listSessions.pathFilter()],
  errorToast: "Couldn't revoke the session.",
});

/** Revoke EVERY live session for a user (the kick-all sweep). */
export const useRevokeUserSessions = createEntityMutation<inferInput<Trpc["admin"]["revokeUserSessions"]>, inferOutput<Trpc["admin"]["revokeUserSessions"]>>({
  options: (trpc) => trpc.admin.revokeUserSessions.mutationOptions(),
  invalidates: (trpc) => [trpc.admin.listSessions.pathFilter()],
  errorToast: "Couldn't revoke the sessions.",
});

/** Write an AppSettings-override PATCH from an admin settings SECTION (Phase B ③: memory tuning, summarizer,
 *  rate limits). Same admin-gated `updateAppSettings` path; a field value = an override, `null` = clear it
 *  to the floor. Invalidates `getAppSettingsWithOverrides` (these sections' floor-vs-override read). */
export const useUpdateAppOverrides = createEntityMutation<inferInput<Trpc["settings"]["updateAppSettings"]>, EffectiveAppConfig>({
  options: (trpc) => trpc.settings.updateAppSettings.mutationOptions(),
  invalidates: (trpc) => [trpc.settings.getAppSettingsWithOverrides.queryFilter()],
  errorToast: "Couldn't save the setting.",
});

/** Refresh ONE provider's model catalog (`GET /models` → write the KV snapshot, warm the cache) — the
 *  OpenRouter row is the only built-in with an enriched hosted list; the agent-sdk daemon catalog is warmed on
 *  demand under the calling user's OWN `claude-sub` row (inference program §4 callout), never here.
 *  Invalidates the reads that DERIVE from the snapshot — the per-connection picker list + the capability
 *  descriptor. */
export const useRefreshCatalog = createEntityMutation<inferInput<Trpc["connection"]["refreshCatalog"]>, inferOutput<Trpc["connection"]["refreshCatalog"]>>({
  options: (trpc) => trpc.connection.refreshCatalog.mutationOptions(),
  invalidates: (trpc) => [trpc.connection.catalogModels.queryFilter(), trpc.connection.resolveChatCapability.queryFilter()],
  errorToast: "Couldn't refresh the model catalog.",
});

// An admin provider row write changes what every user's picker offers, so each one invalidates the picker read too.
const providerRowReads = (trpc: Trpc): readonly InvalidateQueryFilters[] => [
  trpc.connection.adminProviders.queryFilter(),
  trpc.connection.providersAvailable.queryFilter(),
];

/** Add an admin provider row. The dialog states its own refusal inline and passes `failureShownInline`. */
export const useCreateAdminProvider = createEntityMutation<inferInput<Trpc["connection"]["createAdminProvider"]>, unknown>({
  options: (trpc) => trpc.connection.createAdminProvider.mutationOptions(),
  invalidates: providerRowReads,
  errorToast: ADMIN_PROVIDER_FAILURE_TOAST.add,
});

/** Edit an admin provider row's editable fields. The dialog states its own refusal inline. */
export const useUpdateAdminProvider = createEntityMutation<inferInput<Trpc["connection"]["updateAdminProvider"]>, unknown>({
  options: (trpc) => trpc.connection.updateAdminProvider.mutationOptions(),
  invalidates: providerRowReads,
  errorToast: ADMIN_PROVIDER_FAILURE_TOAST.save,
});

/** Remove an admin provider row; connections on it stay and read "Provider unavailable". */
export const useRemoveAdminProvider = createEntityMutation<inferInput<Trpc["connection"]["removeAdminProvider"]>, unknown>({
  options: (trpc) => trpc.connection.removeAdminProvider.mutationOptions(),
  invalidates: providerRowReads,
  errorToast: ADMIN_PROVIDER_FAILURE_TOAST.remove,
});

/** The inline single-card embed (admin-only; drives the GPU embed engine). Reconciles nothing;
 *  the caller renders the returned ok inline. */
export const useEmbedCharacterCard = createEntityMutation<inferInput<Trpc["admin"]["embedCharacterCard"]>, inferOutput<Trpc["admin"]["embedCharacterCard"]>>({
  options: (trpc) => trpc.admin.embedCharacterCard.mutationOptions(),
  invalidates: () => [],
  errorToast: "Couldn't embed the card. Check the character id.",
});
