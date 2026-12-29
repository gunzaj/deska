// GitHub Flavored Markdown → HTML, for everything Deska renders itself: task
// descriptions and notes, cached issue bodies when GitHub is out of reach, the
// demo data and AI answers. It follows what github.com renders: headings,
// emphasis, strikethrough, code, tables, task lists, quotes and alerts
// (> [!NOTE]), footnotes, autolinks, :emoji:, @mentions, #123 and the raw HTML
// GitHub allows. Raw HTML is cut down to GitHub's own tag and attribute list;
// the caller still runs sanitizeHtml on the result (defense in depth).
import { Marked, type Token, type Tokens } from "marked";
import markedFootnote from "marked-footnote";
import { gemoji } from "gemoji";
import { displayRepo } from "@/lib/config";

const EMOJI = new Map(gemoji.flatMap((g) => g.names.map((n) => [n, g.emoji] as const)));

// The tags GitHub keeps in user markdown (its HTML sanitization filter).
const TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "blockquote", "br", "caption", "cite", "code", "dd", "del", "details", "dfn", "div", "dl", "dt", "em",
  "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd", "li", "mark", "ol", "p", "picture", "pre",
  "q", "rp", "rt", "ruby", "s", "samp", "small", "source", "span", "strike", "strong", "sub", "summary", "sup", "table", "tbody", "td",
  "tfoot", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "video", "wbr",
]);
const ANY_ATTRS = new Set(["align", "title", "lang", "dir", "width", "height"]);
const TAG_ATTRS: Record<string, string[]> = {
  a: ["href", "name"],
  img: ["src", "alt", "srcset"],
  source: ["src", "srcset", "media", "type"],
  video: ["src", "poster", "controls", "muted", "loop", "playsinline"],
  details: ["open"],
  ol: ["start", "type", "reversed"],
  ul: ["type"],
  li: ["value"],
  td: ["colspan", "rowspan", "valign"],
  th: ["colspan", "rowspan", "valign", "scope"],
  time: ["datetime"],
  q: ["cite"],
  blockquote: ["cite"],
  del: ["cite", "datetime"],
  ins: ["cite", "datetime"],
  abbr: ["title"],
};
const URL_ATTRS = new Set(["href", "src", "poster", "cite"]);
// A quote opens a value only right after "=", as browsers read it. What starts
// like a tag and is none matches as the bare "<", to be shown as text.
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*)>|<(?=[a-zA-Z])/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** A link GitHub keeps: web, mail, or relative (no script or data). */
function safeUrl(v: string): boolean {
  // Browsers ignore control characters and spaces inside a scheme.
  const s = [...v].filter((c) => c.charCodeAt(0) > 0x20).join("").toLowerCase();
  return !/^[a-z][a-z0-9+.-]*:/.test(s) || /^(https?|mailto):/.test(s);
}

/** Raw HTML cut down to GitHub's list: other tags show as text, other attributes go, comments are hidden. */
export function allowedHtml(raw: string): string {
  return raw.replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(TAG, (whole, close: string, rawName: string | undefined, rest: string) => {
    if (rawName === undefined) return "&lt;";
    const name = rawName.toLowerCase();
    if (!TAGS.has(name)) return esc(whole);
    if (close) return `</${name}>`;
    const kept: string[] = [];
    for (const [, rawAttr, rawValue] of rest.matchAll(ATTR)) {
      const attr = rawAttr!.toLowerCase();
      if (!ANY_ATTRS.has(attr) && !TAG_ATTRS[name]?.includes(attr)) continue;
      const value = rawValue === undefined ? "" : rawValue.replace(/^(["'])([\s\S]*)\1$/, "$2");
      if (URL_ATTRS.has(attr) && !safeUrl(value)) continue;
      kept.push(rawValue === undefined ? ` ${attr}` : ` ${attr}="${value.replace(/"/g, "&quot;")}"`);
    }
    return `<${name}${kept.join("")}${/\/\s*$/.test(rest) ? " /" : ""}>`;
  });
}

const ALERTS: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
const ALERT_START = /^<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<\/p>\n?|<br>\n?)/i;

// GitHub's username rule: letters, digits and single hyphens, at most 39.
const MENTION = /(^|[^\w&/@.`])@([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})(?![\w-])/g;
const ISSUE_REF = /(^|[\s(])#(\d+)\b/g;
const SHORTCODE = /:([a-z0-9_+-]+):/g;

/** Text outside code and links: emoji, @mentions and #123 become what GitHub shows. */
function decorate(html: string, repo: string): string {
  return html
    .replace(SHORTCODE, (whole, name: string) => EMOJI.get(name) ?? whole)
    .replace(ISSUE_REF, `$1<a href="https://github.com/${repo}/issues/$2">#$2</a>`)
    .replace(MENTION, '$1<a class="user-mention" href="https://github.com/$2">@$2</a>');
}

type Options = {
  /** `escape` shows raw HTML as text (AI answers); the default keeps what GitHub keeps. */
  html?: "allow" | "escape";
};

const IN_LINK = Symbol("inLink");
type Marked_ = Token & { [IN_LINK]?: boolean };

function markLinkText(tokens: Token[] | undefined) {
  for (const t of tokens ?? []) {
    (t as Marked_)[IN_LINK] = true;
    if ("tokens" in t) markLinkText(t.tokens as Token[] | undefined);
  }
}

function build(repo: string, opts: Options): Marked {
  const m = new Marked({ gfm: true, breaks: true });
  m.use(markedFootnote());
  m.use({
    walkTokens(token) {
      if (token.type === "link") markLinkText((token as Tokens.Link).tokens);
    },
    renderer: {
      html({ text }) {
        return opts.html === "escape" ? esc(text) : allowedHtml(text);
      },
      listitem(item) {
        return `<li${item.task ? ' class="task-list-item"' : ""}>${this.parser.parse(item.tokens)}</li>\n`;
      },
      blockquote({ tokens }) {
        const inner = this.parser.parse(tokens);
        const alert = ALERT_START.exec(inner);
        if (!alert) return `<blockquote>\n${inner}</blockquote>\n`;
        const kind = alert[1]!.toLowerCase();
        // "[!NOTE]" alone in its paragraph, or on the paragraph's first line.
        const rest = alert[0].includes("</p>") ? inner.slice(alert[0].length) : `<p>${inner.slice(alert[0].length)}`;
        return `<div class="markdown-alert markdown-alert-${kind}"><p class="markdown-alert-title">${ALERTS[kind]}</p>\n${rest}</div>\n`;
      },
      text(token) {
        if ("tokens" in token && token.tokens) return this.parser.parseInline(token.tokens);
        const html = "escaped" in token && token.escaped ? token.text : esc(token.text);
        return (token as Marked_)[IN_LINK] || token.type === "escape" ? html : decorate(html, repo);
      },
    },
  });
  return m;
}

const cache = new Map<string, Marked>();

/** Markdown → HTML as github.com renders it. Run sanitizeHtml on the result before showing it. */
export function renderMarkdown(md: string, repo = displayRepo(), opts: Options = {}): string {
  const key = `${repo}\n${opts.html ?? "allow"}`;
  let m = cache.get(key);
  if (!m) cache.set(key, (m = build(repo, opts)));
  return m.parse(md.replace(/\r\n/g, "\n"), { async: false });
}
