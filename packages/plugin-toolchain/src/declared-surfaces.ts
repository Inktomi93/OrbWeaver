// Cross-checks a manifest's optional `surfaces` declarations against the surface registrations its authored main
// script makes. The declaration is what the buddy's approval screen renders as "where it appears", so a declaration
// no registration backs would tell the person a place to look that does not exist — the one outcome the field
// exists to prevent. It writes nothing and runs only when the manifest and the source both compiled.
//
// ONE DIRECTION ONLY. A declared surface must be registered, at the declared anchor and with the declared title; a
// registration the manifest leaves undeclared is allowed, because the field is optional (an existing bundle installs
// unchanged) and a literal scan cannot prove a registration list complete — a call built from a spread or computed
// value is open and is never reported. The reverse check would refuse honest plugins.
import type { PluginSurfaceDeclaration } from "@orb/contracts/plugin";
import type { PluginAuthorDiagnostic } from "./contract/index.ts";
import type { SurfaceRegistrations } from "./surface-links.ts";

const OR = " or ";
const LIST_SEPARATOR = ", ";

function at(manifestFile: string, message: string): PluginAuthorDiagnostic {
  return { file: manifestFile, line: 1, column: 1, message };
}

function distinct(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}

/** One diagnostic per declared surface the authored source does not register as declared. */
export function declaredSurfaceProblems(
  manifestFile: string,
  declared: readonly PluginSurfaceDeclaration[],
  registrations: SurfaceRegistrations,
): readonly PluginAuthorDiagnostic[] {
  return declared.flatMap((surface, index): readonly PluginAuthorDiagnostic[] => {
    const matches = registrations.listed.filter((entry) => entry.ids.includes(surface.id));
    if (matches.length === 0) {
      // An open registration carries no literal id, so it may well be this one: nothing is provable against it.
      return registrations.open ? [] : [at(manifestFile, `surfaces[${index}]: no ui.register or ui.registerFrame call registers "${surface.id}"`)];
    }
    const problems: PluginAuthorDiagnostic[] = [];
    // An anchor or title the checker could not resolve is open: the call MAY register this surface as declared,
    // so only a registration whose literal fields all disagree is reported.
    const anchors = matches.flatMap((entry) => (entry.anchors === undefined ? [] : entry.anchors));
    if (matches.every((entry) => entry.anchors !== undefined) && !anchors.includes(surface.anchor)) {
      problems.push(at(manifestFile, `surfaces[${index}]: "${surface.id}" is registered at the ${distinct(anchors).join(OR)} anchor, not "${surface.anchor}"`));
    }
    const titles = matches.flatMap((entry) => (entry.titles === undefined ? [] : entry.titles));
    if (matches.every((entry) => entry.titles !== undefined) && !titles.includes(surface.title)) {
      problems.push(
        at(manifestFile, `surfaces[${index}]: "${surface.id}" is registered with the title ${distinct(titles).join(LIST_SEPARATOR)}, not "${surface.title}"`),
      );
    }
    return problems;
  });
}
