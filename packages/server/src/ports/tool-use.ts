import type { Principal } from "@orb/contracts/identity";
import type { ChatAuthority } from "@orb/contracts/plugin";
import type { ToolDescriptor, ToolExecutionData, ToolHandlerResult, ToolSource } from "@orb/contracts/tool-use";
import type { ChatId, UserId } from "@orb/kit/ids";

/** The areas an agent's tools sit in (D363, D366). A `workspace` tool acts in a session's files and its build; a
 *  `chat` tool answers from the app's own registries and never touches a workspace. Each area is its own partition, so
 *  a chat turn can never resolve a workspace tool, nor a build a chat one. */
const AGENT_TOOL_AREAS = ["workspace", "chat"] as const;
export type AgentToolArea = (typeof AGENT_TOOL_AREAS)[number];

interface AgentToolExecutionBase extends ToolExecutionData {
  readonly chatId: null;
  readonly turnId: null;
  readonly membership: null;
}

/** What each area's tool receives: the human the agent acts for as `principal`, and no chat. A workspace tool also
 *  gets the key of the live loop run, which the registrant reads its run state by. */
interface AgentToolExecutionByArea {
  readonly workspace: AgentToolExecutionBase & { readonly area: "workspace"; readonly runKey: string };
  readonly chat: AgentToolExecutionBase & { readonly area: "chat" };
}
export type AgentToolExecutionData<Area extends AgentToolArea = AgentToolArea> = AgentToolExecutionByArea[Area];

/** An agent's compose-time tool in one area. It carries no `can()` ceiling: the agent gate (`canAgent`, D60) and the
 *  registrant's own checks decide what each act may do. */
export interface AgentToolHandlerDefinition<A, Signal, Area extends AgentToolArea = AgentToolArea> extends Omit<ToolDescriptor<A>, "source" | "capability"> {
  readonly source: Extract<ToolSource, "agent">;
  readonly area: Area;
  readonly handler: (args: A, exec: AgentToolExecutionData<Area> & { readonly signal: Signal }) => Promise<ToolHandlerResult>;
}

/** A RUNTIME plugin-tool registration, less the guest `invoke` closure (it takes an `AbortSignal`, so the
 *  domains that run it declare it). The args schema arrives as raw JSON Schema from an untrusted guest; the
 *  ceiling runs as the INSTALLING principal, not the turn caller; `name` is already the namespaced
 *  `plugin_<slug'>_<name>`. */
export interface PluginToolSpecData {
  readonly name: string;
  readonly displayName?: string;
  readonly replayHistory?: boolean;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly installer: Principal;
  /** Fresh room authority for the captured INSTALLER. The caller's membership cannot authorize a resident
   *  tool: the injected chat operation reads the installer's seat before asking the kernel. */
  readonly resolveInstallerAuthority: (chatId: ChatId) => Promise<ChatAuthority>;
}

/** The deregistration handle a plugin registration returns. Deactivation calls `unregister` so a disabled
 *  plugin's tool never stays resolvable. */
export interface PluginToolHandle {
  readonly unregister: () => void;
}

/** Direct-drive reachability, the test half: may `userId` point at tool `name` themselves? */
export type IsToolDrivableByOp = (name: string, userId: UserId) => boolean;

/** Direct-drive reachability, the enumeration half: every contributor tool `userId` may drive right now. */
export type ListDrivableToolNamesOp = (userId: UserId) => readonly string[];

/** Resolve names against `driverUserId`'s view of the registry. The resolved set is opaque to a consumer:
 *  it names it as the type parameter and hands it back to the projection and execute ops. */
export type ResolveToolsOp<TSet> = (driverUserId: UserId, names: readonly string[]) => TSet;
