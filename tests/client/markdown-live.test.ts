import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import type { DecorationSet, EditorView } from "@codemirror/view";
import { preview } from "@/components/tasks/markdown-live";

/** The parts of `text` the live preview replaces (hides or draws as a widget), with the caret on the last line. */
function replaced(text: string): string[] {
  const state = EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: [markdown({ base: markdownLanguage })] });
  ensureSyntaxTree(state, text.length, 5_000);
  // The plugin reads only these of the view; a real one needs a page.
  const view = { state, visibleRanges: [{ from: 0, to: text.length }], dom: { isConnected: false } } as unknown as EditorView;
  const plugin = (preview as unknown as { create(v: EditorView): { decorations: DecorationSet } }).create(view);
  const out: string[] = [];
  plugin.decorations.between(0, text.length, (from, to, d) => {
    if (d.point && to > from) out.push(text.slice(from, to));
  });
  return out;
}

describe("the description editor's live preview", () => {
  it("hides a link's markers away from the caret", () => {
    expect(replaced('see [docs](https://example.com "title")\n\nend')).toEqual(["[", '](https://example.com "title")']);
  });

  // CodeMirror throws on a plugin that replaces a line break.
  it("never replaces across a line break", () => {
    for (const text of ['see [docs](https://example.com\n"title") more\n\nend', 'see [docs](https://example.com "a\ntitle") more\n\nend', "-\n  [ ] task\n\nend", "[a][b\nc]\n\n[b c]: https://example.com\n\nend"])
      expect(replaced(text).filter((t) => t.includes("\n")), text).toEqual([]);
  });
});
