// The description editor's live preview and formatting commands
// (components/tasks/markdown-editor.tsx). The text stays markdown; every
// construct GitHub renders (lib/markdown/render.ts) is styled as it is typed,
// and its markers hide on every line but the one with the caret.
import { EditorSelection, StateEffect, type EditorState, type Range, type StateCommand } from "@codemirror/state";
import { Decoration, MatchDecorator, ViewPlugin, WidgetType, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

const hidden = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });
const line = (cls: string) => Decoration.line({ class: cls });
const faint = mark("cm-md-mark");
const STYLE = {
  strong: mark("cm-md-strong"),
  em: mark("cm-md-em"),
  strike: mark("cm-md-strike"),
  code: mark("cm-md-code"),
  link: mark("cm-md-link"),
  footnote: mark("cm-md-footnote"),
  html: mark("cm-md-html"),
  comment: mark("cm-md-comment"),
  alertTitle: mark("cm-md-alert-title"),
  olMark: mark("cm-md-olmark"),
};
const LINE = {
  pre: line("cm-md-pre"),
  quote: line("cm-md-quote"),
  hr: line("cm-md-hr"),
  table: line("cm-md-table"),
  tableHead: line("cm-md-table cm-md-thead"),
  heading: [1, 2, 3, 4, 5, 6].map((n) => line(`cm-md-h${n}`)),
  alert: Object.fromEntries(["note", "tip", "important", "warning", "caution"].map((k) => [k, line(`cm-md-alert cm-md-alert-${k}`)])) as Record<string, Decoration>,
};

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-bullet";
    el.textContent = "•";
    return el;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-md-check";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Done" : "Not done");
    // Ticking it keeps the focus (and the caret) in the text.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", () => {
      const at = view.posAtDOM(box);
      const inner = view.state.doc.sliceString(at + 1, at + 2);
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: inner === " " ? "x" : " " } });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const checkbox = (checked: boolean) => Decoration.replace({ widget: new CheckboxWidget(checked) });

class EmojiWidget extends WidgetType {
  constructor(readonly emoji: string) {
    super();
  }
  eq(other: EmojiWidget) {
    return other.emoji === this.emoji;
  }
  toDOM() {
    const el = document.createElement("span");
    el.textContent = this.emoji;
    return el;
  }
}

// GitHub's :shortcode: names, loaded when an editor first opens (the list is large).
let EMOJI: Map<string, string> | null = null;
let emojiLoad: Promise<void> | null = null;
const emojiReady = StateEffect.define<null>();
function loadEmoji(view: EditorView) {
  if (EMOJI) return;
  emojiLoad ??= import("gemoji").then(({ gemoji }) => {
    EMOJI = new Map(gemoji.flatMap((g) => g.names.map((n) => [n, g.emoji] as const)));
  });
  void emojiLoad.then(() => {
    if (view.dom.isConnected) view.dispatch({ effects: emojiReady.of(null) });
  });
}
const SHORTCODE = /:([a-z0-9_+-]+):/g;

/** Lines that hold a selection or the caret: their markers stay visible. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n);
  }
  return lines;
}

const children = (node: SyntaxNode, name: string) => node.getChildren(name);

function livePreview(view: EditorView): DecorationSet {
  const { state } = view;
  const { doc } = state;
  const active = activeLines(state);
  const out: Range<Decoration>[] = [];
  const isActive = (pos: number) => active.has(doc.lineAt(pos).number);
  // CodeMirror throws when a plugin hides a line break: what wraps (a link's title, a box under its dash) stays, faint.
  const wraps = (from: number, to: number) => doc.lineAt(from).to < to;
  /** A marker: hidden off the edited line (with the space after it), faint on it. */
  const marker = (from: number, to: number, withSpace = false) => {
    if (from >= to) return;
    if (isActive(from) || wraps(from, to)) out.push(faint.range(from, to));
    else out.push(hidden.range(from, withSpace && doc.sliceString(to, to + 1) === " " ? to + 1 : to));
  };
  const eachLine = (from: number, to: number, deco: Decoration) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) out.push(deco.range(doc.line(n).from));
  };
  /** Style a span and treat its child markers (**, ~~, `) as markers. */
  const span = (node: SyntaxNode, style: Decoration, markName: string) => {
    out.push(style.range(node.from, node.to));
    for (const m of children(node, markName)) marker(m.from, m.to);
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        const node = ref.node;
        const name = node.name;
        const atx = /^ATXHeading([1-6])$/.exec(name);
        if (atx) {
          out.push(LINE.heading[Number(atx[1]) - 1]!.range(doc.lineAt(node.from).from));
          for (const m of children(node, "HeaderMark")) marker(m.from, m.to, true);
          return;
        }
        const setext = /^SetextHeading([12])$/.exec(name);
        if (setext) {
          const underline = node.getChild("HeaderMark");
          if (underline) {
            eachLine(node.from, underline.from - 1, LINE.heading[Number(setext[1]) - 1]!);
            out.push(faint.range(underline.from, underline.to));
          }
          return;
        }
        switch (name) {
          case "StrongEmphasis":
            span(node, STYLE.strong, "EmphasisMark");
            return;
          case "Emphasis":
            span(node, STYLE.em, "EmphasisMark");
            return;
          case "Strikethrough":
            span(node, STYLE.strike, "StrikethroughMark");
            return;
          case "InlineCode":
            span(node, STYLE.code, "CodeMark");
            return false;
          case "Escape":
            marker(node.from, node.from + 1);
            return false;
          case "FencedCode":
          case "CodeBlock":
            eachLine(node.from, node.to, LINE.pre);
            for (const m of [...children(node, "CodeMark"), ...children(node, "CodeInfo")]) out.push(faint.range(m.from, m.to));
            return false;
          case "Blockquote": {
            eachLine(node.from, node.to, LINE.quote);
            // > [!NOTE] … is a GitHub alert.
            const first = doc.lineAt(node.from);
            const alert = /^\s*>\s?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(first.text);
            if (alert) {
              eachLine(node.from, node.to, LINE.alert[alert[1]!.toLowerCase()]!);
              const start = first.from + first.text.indexOf("[!");
              out.push(STYLE.alertTitle.range(start, start + alert[1]!.length + 3));
            }
            return;
          }
          case "QuoteMark":
            marker(node.from, node.to, true);
            return;
          case "HorizontalRule":
            out.push(LINE.hr.range(doc.lineAt(node.from).from));
            if (!isActive(node.from)) out.push(hidden.range(node.from, node.to));
            else out.push(faint.range(node.from, node.to));
            return false;
          case "Link": {
            const marks = children(node, "LinkMark");
            const text = doc.sliceString(node.from, node.to);
            // [^1] is a footnote reference.
            if (text.startsWith("[^")) {
              out.push(STYLE.footnote.range(node.from, node.to));
              return false;
            }
            // [text](url) or [text][ref]; a bare [text] is only brackets.
            if (marks.length < 2 || (!node.getChild("URL") && !node.getChild("LinkLabel"))) return;
            out.push(STYLE.link.range(marks[0]!.to, marks[1]!.from));
            marker(marks[0]!.from, marks[0]!.to);
            marker(marks[1]!.from, node.to);
            return;
          }
          case "Image":
            out.push(faint.range(node.from, node.to));
            return false;
          case "Autolink":
            out.push(STYLE.link.range(node.from, node.to));
            for (const m of children(node, "LinkMark")) marker(m.from, m.to);
            return false;
          case "URL":
            // A bare https://… (GFM autolink); a link's own URL is handled above.
            if (!/^(Link|Image|Autolink|LinkReference)$/.test(node.parent?.name ?? "")) out.push(STYLE.link.range(node.from, node.to));
            return;
          case "LinkReference": {
            // [^1]: text is a footnote; [ref]: url is a definition, invisible once rendered.
            const label = node.getChild("LinkLabel");
            if (label && doc.sliceString(label.from, label.from + 2) === "[^") out.push(STYLE.footnote.range(label.from, label.to));
            else out.push(faint.range(node.from, node.to));
            return false;
          }
          case "ListMark": {
            const item = node.parent;
            const task = item?.getChild("Task");
            const bulletList = item?.parent?.name === "BulletList";
            if (!bulletList) out.push(STYLE.olMark.range(node.from, node.to));
            else if (isActive(node.from)) out.push(faint.range(node.from, node.to));
            else if (task && !wraps(node.from, task.from)) out.push(hidden.range(node.from, task.from));
            else out.push(bullet.range(node.from, node.to));
            return;
          }
          case "TaskMarker":
            if (isActive(node.from)) out.push(faint.range(node.from, node.to));
            else out.push(checkbox(/x/i.test(doc.sliceString(node.from, node.to))).range(node.from, node.to));
            return;
          case "Table":
            for (let n = doc.lineAt(node.from).number; n <= doc.lineAt(node.to).number; n++) {
              out.push((n === doc.lineAt(node.from).number ? LINE.tableHead : LINE.table).range(doc.line(n).from));
            }
            return;
          case "TableDelimiter":
            out.push(faint.range(node.from, node.to));
            return;
          case "HTMLTag":
          case "HTMLBlock":
          case "ProcessingInstruction":
            out.push(STYLE.html.range(node.from, node.to));
            return false;
          case "Comment":
          case "CommentBlock":
            // Hidden once rendered, as on GitHub.
            out.push(STYLE.comment.range(node.from, node.to));
            return false;
        }
        return;
      },
    });
  }
  // :tada: shows as the emoji, except on the caret's line and in code.
  if (EMOJI) {
    for (const { from, to } of view.visibleRanges) {
      for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
        if (active.has(n)) continue;
        const l = doc.line(n);
        for (const m of l.text.matchAll(SHORTCODE)) {
          const emoji = EMOJI.get(m[1]!);
          const at = l.from + m.index!;
          if (emoji && !inCodeOrLink(view, at)) out.push(Decoration.replace({ widget: new EmojiWidget(emoji) }).range(at, at + m[0].length));
        }
      }
    }
  }
  return Decoration.set(out, true);
}

export const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = livePreview(view);
      loadEmoji(view);
    }
    update(u: ViewUpdate) {
      const emoji = u.transactions.some((t) => t.effects.some((e) => e.is(emojiReady)));
      if (emoji || u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = livePreview(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/** True inside code or a link, where #123, @name and inline tags are plain text. */
function inCodeOrLink(view: EditorView, pos: number): boolean {
  for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1); n; n = n.parent) {
    if (/^(InlineCode|FencedCode|CodeBlock|Link|URL|Autolink|HTMLBlock|Comment|CommentBlock)$/.test(n.name)) return true;
  }
  return false;
}

// Inline HTML GitHub keeps, styled like its result: <ins>under</ins>, <kbd>⌘</kbd> …
const TAG_STYLE: Record<string, Decoration> = Object.fromEntries(
  ["ins", "u", "kbd", "sub", "sup", "mark", "del", "s", "strike", "b", "strong", "i", "em", "small", "code", "samp", "var"].map((t) => [t, mark(`cm-md-tag-${t}`)]),
);

const inlineMatches = new MatchDecorator({
  // #123, @name (GitHub's username rule) and <tag>text</tag> on one line.
  regexp: /(^|[\s(])(#\d+)\b|(^|[^\w&/@.`])(@[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})(?![\w-])|<(ins|u|kbd|sub|sup|mark|del|s|strike|b|strong|i|em|small|code|samp|var)>([^<\n]+)<\/\5>/g,
  decorate: (add, from, _to, m, view) => {
    if (m[2]) {
      const at = from + m[1]!.length;
      if (!inCodeOrLink(view, at)) add(at, at + m[2].length, STYLE.link);
    } else if (m[4]) {
      const at = from + m[3]!.length;
      if (!inCodeOrLink(view, at)) add(at, at + m[4].length, STYLE.link);
    } else if (m[5] && !inCodeOrLink(view, from)) {
      const open = m[5].length + 2;
      add(from + open, from + open + m[6]!.length, TAG_STYLE[m[5]]!);
    }
  },
});

export const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inlineMatches.createDeco(view);
    }
    update(u: ViewUpdate) {
      // The syntax tree decides what is code, so a reparse redoes the matches too.
      this.decorations = syntaxTree(u.startState) !== syntaxTree(u.state) ? inlineMatches.createDeco(u.view) : inlineMatches.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

/** Wrap each selection in open/close, or unwrap it when it is already wrapped. */
export function toggleWrap(open: string, close = open): StateCommand {
  return ({ state, dispatch }) => {
    dispatch(
      state.update(
        state.changeByRange((r) => {
          const before = state.sliceDoc(r.from - open.length, r.from);
          const after = state.sliceDoc(r.to, r.to + close.length);
          if (before === open && after === close) {
            return {
              changes: [{ from: r.from - open.length, to: r.from }, { from: r.to, to: r.to + close.length }],
              range: EditorSelection.range(r.from - open.length, r.to - open.length),
            };
          }
          return { changes: [{ from: r.from, insert: open }, { from: r.to, insert: close }], range: EditorSelection.range(r.from + open.length, r.to + open.length) };
        }),
        { userEvent: "input.format", scrollIntoView: true },
      ),
    );
    return true;
  };
}

/** Put a prefix (> , - , 1. , - [ ] ) on every selected line, or take it off when all have it. */
export function toggleLinePrefix(kind: "quote" | "bullet" | "ordered" | "task"): StateCommand {
  const PATTERN = { quote: /^>\s?/, bullet: /^[-*+]\s(?!\[[ xX]\]\s)/, ordered: /^\d+[.)]\s/, task: /^[-*+]\s\[[ xX]\]\s/ }[kind];
  return ({ state, dispatch }) => {
    const lines = new Set<number>();
    for (const r of state.selection.ranges) {
      for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n);
    }
    const all = [...lines].map((n) => state.doc.line(n));
    const remove = all.every((l) => PATTERN.test(l.text));
    const changes = all.map((l, i) => {
      if (remove) return { from: l.from, to: l.from + PATTERN.exec(l.text)![0].length };
      const prefix = { quote: "> ", bullet: "- ", ordered: `${i + 1}. `, task: "- [ ] " }[kind];
      return { from: l.from, insert: prefix };
    });
    dispatch(state.update({ changes, userEvent: "input.format", scrollIntoView: true }));
    return true;
  };
}

/** GitHub's markdown shortcuts. ⌘K stays the command palette. */
export const formatKeys = [
  { key: "Mod-b", run: toggleWrap("**") },
  { key: "Mod-i", run: toggleWrap("_") },
  { key: "Mod-e", run: toggleWrap("`") },
  { key: "Mod-u", run: toggleWrap("<ins>", "</ins>") },
  { key: "Mod-Shift-x", run: toggleWrap("~~") },
  { key: "Mod-Shift-.", run: toggleLinePrefix("quote") },
  { key: "Mod-Shift-8", run: toggleLinePrefix("bullet") },
  { key: "Mod-Shift-7", run: toggleLinePrefix("ordered") },
  { key: "Mod-Shift-l", run: toggleLinePrefix("task") },
];
