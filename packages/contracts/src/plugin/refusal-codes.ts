// The coded refusals of plugin install, update, grant and action verbs: what a client keys each refusal on.

/** Each plugin refusal code by name. */
export const PLUGIN_REFUSAL_CODE = {
  actionFailed: "plugin_action_failed",
  bundleFetchFailed: "plugin_bundle_fetch_failed",
  capabilityNotGranted: "plugin_capability_not_granted",
  cardDataUnwritable: "plugin_card_data_unwritable",
  commandArgsInvalid: "plugin_command_args_invalid",
  commandMissing: "plugin_command_missing",
  commandModeMismatch: "plugin_command_mode_mismatch",
  downgradeRefused: "plugin_downgrade_refused",
  draftUnavailable: "plugin_draft_unavailable",
  gitSourceFailed: "plugin_git_source_failed",
  hostVersionUnserved: "plugin_host_version_unserved",
  manifestInvalid: "plugin_manifest_invalid",
  netHostsUnacknowledged: "plugin_net_hosts_unacknowledged",
  noGitSource: "plugin_no_git_source",
  noSourceUrl: "plugin_no_source_url",
  notEnabled: "plugin_not_enabled",
  notShowcase: "plugin_not_showcase",
  reachUnacknowledged: "plugin_reach_unacknowledged",
  surfaceMissing: "plugin_surface_missing",
} as const;
