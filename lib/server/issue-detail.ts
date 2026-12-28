// Issue body + comment thread for the issue panel. Read-only: GET requests
// only, with the viewer's own token. GitHub renders the markdown for us
// (`body_html`), so the panel matches github.com exactly.
import { restClient } from "@/lib/github/client";
import { linkRepo } from "@/lib/settings";
import { renderMarkdown } from "@/lib/markdown/render";
import { parseGitHubItemUrl } from "@/lib/github/url";
import type { IssueComment, IssueDetail, IssueEvent } from "@/lib/client/types";
import type { ReadModel } from "@/lib/sync/read-model";
import { cachedBody, removedItem, removedNote } from "./bodies";
import { fetchIssueEvents } from "./issue-events";

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; detail: IssueDetail }>();

/** Drop expired entries so a long-running server does not keep every issue it ever opened. */
function pruneCache(now: number): void {
  for (const [k, v] of cache) if (now - v.at >= TTL_MS) cache.delete(k);
}

// An opening tag (name, attribute text), honouring quoted values that contain ">".
// A quote opens a value only right after "=", as browsers read it: in
// `<img src=x' onerror=…>` it is part of the value. What starts like a tag and
// is none (a value that never closes) matches as the bare "<", to be escaped.
const TAG = /<([a-z][^\s/>]*)((?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*)>|<(?=[a-z])/gi;
// One attribute, tokenised the way browsers do: `<img/onerror=…>` and
// `<img src="x"onerror=…>` both carry an onerror attribute, and an unquoted
// value runs to the next space, so `href=x/onclick=y` is one href.
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "background"]);

const char = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ");

/** A URL that runs script, after undoing the entity and whitespace tricks browsers ignore. */
function scriptUrl(raw: string): boolean {
  const decoded = raw
    .replace(/^["']|["']$/g, "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => char(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => char(Number(d)))
    .replace(/&colon;/gi, ":")
    .replace(/&(tab|newline);/gi, "")
    .toLowerCase();
  // Browsers ignore control characters and spaces inside the scheme.
  const v = [...decoded].filter((c) => c.charCodeAt(0) > 0x20).join("");
  return /^(javascript|vbscript):/.test(v) || (v.startsWith("data:") && !v.startsWith("data:image/"));
}

/**
 * Defense in depth on top of GitHub's own sanitising: drop active content and
 * inline handlers before the HTML reaches dangerouslySetInnerHTML. Attributes
 * are checked per tag, so text that merely looks like `onx=` is left alone.
 */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|style|iframe|object|embed|form|textarea|noscript)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*\/?\s*(script|style|iframe|object|embed|form|textarea|noscript|meta|link|base|animate|set|animatemotion|animatetransform)\b[^>]*>/gi, "")
    .replace(TAG, (_tag, name: string | undefined, rest: string) => {
      if (name === undefined) return "&lt;";
      const kept: string[] = [];
      const names = new Set<string>();
      for (const [, attr, value] of rest.matchAll(ATTR)) {
        const n = attr!.toLowerCase();
        if (n.startsWith("on")) continue;
        if (value && URL_ATTRS.has(n) && scriptUrl(value)) continue;
        // An opening quote with no closing one would swallow what follows the tag.
        if (value && /^["']/.test(value) && !/^(["'])[\s\S]*\1$/.test(value)) continue;
        names.add(n);
        kept.push(value === undefined ? ` ${attr}` : ` ${attr}=${value}`);
      }
      const tag = name.toLowerCase();
      // Added here, tag by tag: a pass over the finished HTML would also find
      // "<a " inside a quoted value and write its own quotes into it.
      // A footnote's #link stays in the page.
      if (tag === "a" && kept.length && !kept.some((k) => /^ href=["']?#/i.test(k))) kept.unshift(' target="_blank" rel="noreferrer noopener"');
      // Videos in a description must be playable: GitHub sometimes leaves the
      // attributes off, and Electron refuses a video without controls.
      if (tag === "video") for (const attr of ["controls", "playsinline", 'preload="metadata"']) if (!names.has(attr.split("=")[0]!)) kept.push(` ${attr}`);
      return `<${name}${kept.join("")}${/\/\s*$/.test(rest) ? " /" : ""}>`;
    });
}

type RestComment = {
  id: number;
  user?: { login?: string; avatar_url?: string } | null;
  created_at: string;
  body?: string | null;
  body_html?: string | null;
  html_url: string;
};

/** Comments per issue, kept for a minute so the panel and a suggestion share one read. */
const commentsCache = new Map<string, { at: number; comments: IssueComment[]; error: string | null }>();

function pruneComments(now: number): void {
  for (const [k, v] of commentsCache) if (now - v.at >= TTL_MS) commentsCache.delete(k);
}

/** The live comment thread (newest first is the caller's job). One request, no issue body. */
export async function fetchIssueComments(number: number, token: string, repoFull: string, fresh = false): Promise<{ comments: IssueComment[]; error: string | null }> {
  const key = `${repoFull}#${number}`;
  const hit = commentsCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return { comments: hit.comments, error: hit.error };
  const [owner, repo] = repoFull.split("/") as [string, string];
  const rest = restClient(token);
  let comments: IssueComment[] = [];
  let error: string | null = null;
  try {
    const raw = (await rest.paginate(rest.issues.listComments, {
      owner,
      repo,
      issue_number: number,
      per_page: 100,
      mediaType: { format: "full" },
    })) as RestComment[];
    comments = raw.map((c) => ({
      id: String(c.id),
      author: c.user?.login ?? "ghost",
      avatarUrl: c.user?.avatar_url ?? null,
      createdAt: c.created_at,
      bodyHtml: c.body_html ? sanitizeHtml(c.body_html) : null,
      body: c.body ?? "",
      url: c.html_url,
    }));
  } catch (e) {
    error = e instanceof Error ? e.message : "could not load comments";
  }
  pruneComments(Date.now());
  // A failure is not kept: the next read asks again.
  if (error) commentsCache.delete(key);
  else commentsCache.set(key, { at: Date.now(), comments, error });
  return { comments, error };
}

/**
 * `fresh` skips both caches. GitHub signs the attachment URLs in a private
 * repository's HTML for about five minutes, so a video that outlives its URL
 * needs a new rendering, not the cached one.
 */
export async function fetchIssueDetail(number: number, token: string, repoFull: string, fresh = false): Promise<IssueDetail> {
  const key = `${repoFull}#${number}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.detail;
  const [owner, repo] = repoFull.split("/") as [string, string];
  const rest = restClient(token);
  const issue = await rest.issues.get({ owner, repo, issue_number: number, mediaType: { format: "full" } });
  // The thread is cached apart from the body: a suggestion needs only the comments.
  // The history (labels, status, references …) is read alongside it; neither fails the panel.
  const [thread, history] = await Promise.all([fetchIssueComments(number, token, repoFull, fresh), fetchIssueEvents(number, token, repoFull)]);
  const data = issue.data as { body?: string | null; body_html?: string | null };
  const detail: IssueDetail = {
    number,
    body: data.body ?? "",
    bodyHtml: data.body_html ? sanitizeHtml(data.body_html) : null,
    comments: thread.comments,
    commentsError: thread.error,
    events: history.events,
    eventsError: history.error,
    source: "github",
  };
  pruneCache(Date.now());
  // Without its comments or its history it is not kept: opening the issue again asks again.
  if (thread.error || (history.error && !history.events.length)) cache.delete(key);
  else cache.set(key, { at: Date.now(), detail });
  return detail;
}

function repoOf(url: string): string | undefined {
  const parsed = parseGitHubItemUrl(url);
  return parsed ? `${parsed.owner}/${parsed.repo}` : undefined;
}

/**
 * An item that left the read model (S6) is still served by number from the
 * cache, with a "no longer on GitHub" note when it was deleted or moved.
 */
async function removedDetail(number: number, reason: string | null): Promise<IssueDetail | null> {
  const row = await removedItem(number);
  if (!row) return null;
  return {
    number,
    body: row.body ?? "",
    bodyHtml: row.body ? sanitizeHtml(renderMarkdown(row.body, await linkRepo())) : null,
    comments: [],
    commentsError: removedNote(row.reason) ?? reason,
    events: [],
    eventsError: null,
    source: "cache",
  };
}

/** Body from the sync cache (read per item, S5), rendered locally (no comments). */
export async function cachedDetail(store: ReadModel, number: number, reason: string | null): Promise<IssueDetail | null> {
  const issue = store.issueByNumber(number);
  if (!issue) return removedDetail(number, reason);
  const body = await cachedBody(issue.nodeId, issue.body);
  return {
    number,
    body: body ?? "",
    bodyHtml: body ? sanitizeHtml(renderMarkdown(body, repoOf(issue.url))) : null,
    comments: [],
    commentsError: reason,
    events: [],
    eventsError: null,
    source: "cache",
  };
}

const DEMO_COMMENTS = [
  "Reproduced on the latest develop build. Looks related to the recent refactor of the account state.",
  "I can take this one. Should we wait for the design update first?",
  "Design is ready, see the **Figma** link in the parent epic.",
  "Fix is ready, needs a review from someone on the team.",
  "Tested on Windows and macOS, works fine now. Moving to QA.",
  "This also happens with two accounts, adding a note to the test plan.",
];

/** Deterministic fake thread for the demo dataset. */
export async function demoDetail(store: ReadModel, number: number): Promise<IssueDetail | null> {
  const base = await cachedDetail(store, number, null);
  if (!base) return null;
  const users = [...store.ghUsers.values()].map((u) => u.login);
  const issue = store.issueByNumber(number)!;
  const count = number % 4;
  const start = Date.parse(issue.createdAt);
  const span = Math.max(1, Date.parse(issue.updatedAt) - start);
  const comments: IssueComment[] = Array.from({ length: count }, (_, k) => {
    const text = DEMO_COMMENTS[(number + k) % DEMO_COMMENTS.length]!;
    return {
      id: `${number}-${k}`,
      author: users[(number + k * 3) % Math.max(1, users.length)] ?? "ghost",
      avatarUrl: null,
      createdAt: new Date(start + (span * (k + 1)) / (count + 1)).toISOString(),
      body: text,
      bodyHtml: renderMarkdown(text, repoOf(issue.url)),
      url: `${issue.url}#issuecomment-${k}`,
    };
  });
  // A short made-up history, so the sample data shows changes between the comments.
  const author = issue.authorLogin;
  const change = (k: string, kind: IssueEvent["kind"], at: number, parts: IssueEvent["parts"]): IssueEvent => ({ id: `${number}-${k}`, kind, actor: author, avatarUrl: null, createdAt: new Date(at).toISOString(), parts });
  const events: IssueEvent[] = [change("project", "project", start + Math.min(60_000, span / 2), [{ t: "text", v: "added this to the project" }])];
  if (issue.closedAt) {
    events.push(change("closed", "closed", Date.parse(issue.closedAt), [{ t: "text", v: issue.stateReason === "not_planned" ? "closed this as not planned" : "closed this as completed" }]));
  }
  return { ...base, comments, events, source: "demo" };
}
