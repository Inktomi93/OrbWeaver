import type { EmitAutomationEvent } from "@orb/contracts/automation";
import type { PluginNotificationPost, PluginQuickReplySurface } from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import type { EmitNotification } from "#src/ports/notifications.ts";

export interface PluginFeedbackDeps {
  readonly db: Db;
  readonly emit: EmitNotification;
  readonly notify: EmitAutomationEvent;
}
export interface PluginFeedbackOps {
  readonly postNotification: PluginNotificationPost["post"];
  readonly surfaceQuickReply: PluginQuickReplySurface["surface"];
}
