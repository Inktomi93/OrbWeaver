/** The coded refusals and failures of the owner's Start sharing switch (`share.enableSignIn`, the wire's `cause.code`). */
export const SIGN_IN_SWITCH_CODES = {
  notSingleUser: "sign_in_not_single_user",
  container: "sign_in_container",
  unsupervised: "sign_in_unsupervised",
  ownerFallbackExported: "sign_in_owner_fallback_exported",
  passwordUnconfirmed: "sign_in_password_unconfirmed",
  envWriteFailed: "sign_in_env_write_failed",
} as const;
