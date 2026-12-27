// The repository's issue templates for the New Issue form (SPEC §4.8). Read from
// GitHub when the form asks, a GraphQL query and nothing else. A repository
// without templates, a token that may not read them, or GitHub being away all
// mean the same to the form: no template picker.
import { gqlClient } from "@/lib/github/client";
import { issueBody } from "@/lib/issue-text";

export type IssueTemplate = {
  /** The template's name; GitHub shows the same. */
  name: string;
  about: string | null;
  title: string;
  body: string;
  /** Label and Type node IDs; the form keeps those Deska knows. */
  labelIds: string[];
  typeId: string | null;
};

const QUERY = `query DeskaIssueTemplates($owner:String!, $name:String!) {
  repository(owner:$owner, name:$name) {
    issueTemplates { name about title body type { id } labels(first:20) { nodes { id } } }
  }
}`;

type Answer = {
  repository: {
    issueTemplates?:
      | {
          name: string;
          about?: string | null;
          title?: string | null;
          body?: string | null;
          type?: { id: string } | null;
          labels?: { nodes?: ({ id: string } | null)[] | null } | null;
        }[]
      | null;
  } | null;
};

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; templates: IssueTemplate[] }>();

/** The templates that carry some text; one that only configures a GitHub form has nothing to fill in here. */
export async function fetchIssueTemplates(token: string, repoFull: string): Promise<IssueTemplate[]> {
  const hit = cache.get(repoFull);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.templates;
  const [owner, name] = repoFull.split("/") as [string, string];
  const res = await gqlClient(token)<Answer>(QUERY, { owner, name });
  const templates = (res?.repository?.issueTemplates ?? [])
    .map((t) => ({
      name: t.name,
      about: t.about?.trim() || null,
      title: t.title?.trimStart() ?? "",
      body: issueBody(t.body),
      labelIds: (t.labels?.nodes ?? []).flatMap((l) => (l ? [l.id] : [])),
      typeId: t.type?.id ?? null,
    }))
    .filter((t) => t.body || t.title);
  cache.set(repoFull, { at: Date.now(), templates });
  return templates;
}

/** Tests only. */
export function resetIssueTemplates(): void {
  cache.clear();
}
