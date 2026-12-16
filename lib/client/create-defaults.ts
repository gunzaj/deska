// What the New Issue form starts with (§5 W3): the To do Status and the
// viewer's "My default" team, so the usual case needs no picks. Pure rules here.
import { plainName } from "./format";
import type { DefaultScope } from "./team-scope";

type Option = { id: string; name: string };

/** "To do", "Todo", "📋 To-do" and the like: letters only, lower case. */
const isTodo = (name: string) => plainName(name).toLowerCase().replace(/[^a-z]/g, "") === "todo";

/**
 * The Status option a new issue starts in: the one named To do, else the
 * first option (GitHub's own Status field starts with Todo). None without options.
 */
export function defaultStatus(options: Option[]): string | null {
  return (options.find((o) => isTodo(o.name)) ?? options[0])?.id ?? null;
}

/** The mapped fields the form starts with, keyed as the form keys them (status, dim:<field ID>). */
export function createDefaults(meta: { mapping: { status?: unknown }; fields: { status: Option[] } }, team: Pick<DefaultScope, "dimension" | "optionId"> | null): Record<string, string> {
  const out: Record<string, string> = {};
  const status = meta.mapping.status ? defaultStatus(meta.fields.status) : null;
  if (status) out.status = status;
  if (team && !team.dimension.missing) out[team.dimension.key] = team.optionId;
  return out;
}
