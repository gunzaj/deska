import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "@/lib/server/issue-detail";
import { allowedHtml, renderMarkdown } from "@/lib/markdown/render";

const md = (s: string) => renderMarkdown(s, "acme/widgets");

describe("sanitizeHtml", () => {
  it("drops scripts, inline handlers and javascript: URLs", () => {
    const out = sanitizeHtml(`<p onclick="x()">hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)><iframe src="https://evil"></iframe>`);
    expect(out).not.toMatch(/script|onclick|onerror|javascript:|iframe/i);
    expect(out).toContain("<p>hi</p>");
  });

  it("renders images in a description", () => {
    expect(sanitizeHtml(md("![A widget](https://github.com/acme/widgets/assets/1/a.png)")).trim()).toBe(
      '<p><img src="https://github.com/acme/widgets/assets/1/a.png" alt="A widget"></p>',
    );
  });

  it("opens links in a new tab without opener, and keeps a footnote link in the page", () => {
    expect(sanitizeHtml('<a href="https://github.com">gh</a>')).toBe('<a target="_blank" rel="noreferrer noopener" href="https://github.com">gh</a>');
    expect(sanitizeHtml('<a href="#footnote-1">1</a>')).toBe('<a href="#footnote-1">1</a>');
  });
});

describe("renderMarkdown (GitHub Flavored Markdown)", () => {
  it("renders headings, lists, task lists, code, #123 and bold, and escapes stray HTML", () => {
    const html = md("## Steps\n\n1. Open <Widget>\n- [x] done\n- [ ] todo\n\n```js\nconst a = '<b>';\n```\nSee #123 and **bold**");
    expect(html).toContain("<h2>Steps</h2>");
    expect(html).toContain("<li>Open &lt;Widget&gt;</li>");
    expect(html).toContain('<li class="task-list-item"><input checked="" disabled="" type="checkbox"> done</li>');
    expect(html).toContain('<pre><code class="language-js">const a = &#39;&lt;b&gt;&#39;;\n</code></pre>');
    expect(html).toContain('<a href="https://github.com/acme/widgets/issues/123">#123</a>');
    expect(html).toContain("<strong>bold</strong>");
    expect(html).not.toContain("<Widget>");
  });

  it("renders every heading level, italics, strikethrough and bold italics", () => {
    const html = md("# One\n###### Six\n\n*it* _also_ ~~gone~~ ***both***");
    expect(html).toContain("<h1>One</h1>");
    expect(html).toContain("<h6>Six</h6>");
    expect(html).toContain("<em>it</em> <em>also</em> <del>gone</del> <em><strong>both</strong></em>");
  });

  it("renders quotes, rules, tables, nested lists and line breaks as GitHub does", () => {
    const html = md("> quoted\n\n---\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n\n- top\n  - nested\n\nline one\nline two");
    expect(html).toContain("<blockquote>\n<p>quoted</p>\n</blockquote>");
    expect(html).toContain("<hr>");
    expect(html).toMatch(/<th align="left">a<\/th>\s*<th align="right">b<\/th>/);
    expect(html).toMatch(/<li>top<ul>\s*<li>nested<\/li>/);
    expect(html).toContain("<p>line one<br>line two</p>");
  });

  it("renders alerts", () => {
    expect(md("> [!WARNING]\n> Mind the gap")).toContain('<div class="markdown-alert markdown-alert-warning"><p class="markdown-alert-title">Warning</p>\n<p>Mind the gap</p>');
    expect(md("> [!note]\n>\n> Later")).toContain('<p class="markdown-alert-title">Note</p>\n<p>Later</p>');
  });

  it("renders footnotes, autolinks, emoji and @mentions", () => {
    const html = md("Claim[^1] :tada: at https://example.com by @alice, not dave@example.com or `@bob`\n\n[^1]: Source.");
    expect(html).toContain('href="#footnote-1"');
    expect(html).toMatch(/<li id="footnote-1">[\s\S]*Source\./);
    expect(html).toContain("🎉");
    expect(html).toContain('<a href="https://example.com">https://example.com</a>');
    expect(html).toContain('<a class="user-mention" href="https://github.com/alice">@alice</a>');
    expect(html).not.toContain("github.com/example.com");
    expect(html).toContain("<code>@bob</code>");
    expect(html).not.toContain("github.com/bob");
  });

  it("leaves a #123 or @name inside a link alone", () => {
    const html = md("[see #12 @carol](https://example.com)");
    expect(html).toBe('<p><a href="https://example.com">see #12 @carol</a></p>\n');
  });

  it("keeps the HTML GitHub allows and shows the rest as text", () => {
    const html = md("<ins>under</ins> <kbd>⌘</kbd> H<sub>2</sub>O x<sup>2</sup>\n\n<details open><summary>More</summary>\n\nHidden\n</details>");
    expect(html).toContain("<ins>under</ins> <kbd>⌘</kbd> H<sub>2</sub>O x<sup>2</sup>");
    expect(html).toContain("<details open><summary>More</summary>");
  });

  it("strips active HTML, styles, handlers and script URLs", () => {
    const html = sanitizeHtml(md(`<div style="position:fixed" class="x" onclick="a()">hi</div>\n\n<script>alert(1)</script>\n\n<a href="javascript:alert(1)">x</a> <img src=x onerror=alert(1)> <iframe src="https://evil"></iframe> <!-- note -->`));
    expect(html).not.toMatch(/<script|<iframe|style=|class="x"|onclick|onerror|javascript:|note/i);
    expect(html).toContain("<div>hi</div>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("allowedHtml rebuilds tags with only the allowed attributes", () => {
    expect(allowedHtml(`<img src="https://x.dev/a.png" alt=hi data-x=1 style="a">`)).toBe('<img src="https://x.dev/a.png" alt="hi">');
    expect(allowedHtml(`<a href=" JaVaScRiPt:x" title='t'>`)).toBe('<a title="t">');
    expect(allowedHtml(`<svg onload=x>`)).toBe("&lt;svg onload=x&gt;");
  });

  it("shows raw HTML as text when asked (AI answers)", () => {
    expect(renderMarkdown("<ins>x</ins>", "acme/widgets", { html: "escape" })).toBe("<p>&lt;ins&gt;x&lt;/ins&gt;</p>\n");
  });
});
