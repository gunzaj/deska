"use client";
// A task description editor that shows the formatting while you type. The text
// stays markdown (what is saved and searched), styled the way the saved
// description renders it, which is what GitHub renders (lib/markdown/render.ts).
// The styling and the formatting shortcuts are in ./markdown-live.ts.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Annotation, EditorSelection, EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { formatKeys, inlinePlugin, preview } from "./markdown-live";

export type MarkdownEditorHandle = { hasFocus: () => boolean; focus: () => void; blur: () => void };

type Props = {
  value: string;
  onChange: (text: string) => void;
  /** Esc and ⌘↵ call this (to close the editor); without it they are left to the page (⌘↵ submits a form). */
  onExit?: () => void;
  onBlur?: () => void;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
};

/** Marks a change that came from the value prop, not from typing. */
const fromProp = Annotation.define<boolean>();

export const MarkdownEditor = forwardRef<MarkdownEditorHandle, Props>(function MarkdownEditor({ value, onChange, onExit, onBlur, label, placeholder, autoFocus, className }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onExit, onBlur });
  handlers.current = { onChange, onExit, onBlur };

  useImperativeHandle(ref, () => ({ hasFocus: () => view.current?.hasFocus ?? false, focus: () => view.current?.focus(), blur: () => view.current?.contentDOM.blur() }), []);

  useEffect(() => {
    const extensions: Extension[] = [
      Prec.highest(
        EditorView.domEventHandlers({
          keydown: (e) => {
            const exit = handlers.current.onExit;
            if (!exit || e.isComposing) return false;
            if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
              e.preventDefault();
              e.stopPropagation();
              exit();
              return true;
            }
            return false;
          },
          blur: () => {
            handlers.current.onBlur?.();
          },
        }),
      ),
      history(),
      markdown({ base: markdownLanguage, addKeymap: false }),
      // ⌘↵ is the page's (save and close, or submit the form), not a blank line.
      // Enter continues a list, task list or quote; on a blank second item it does not start a loose list.
      keymap.of([
        ...formatKeys,
        { key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
        { key: "Backspace", run: deleteMarkupBackward },
        ...defaultKeymap.filter((b) => b.key !== "Mod-Enter"),
        ...historyKeymap,
      ]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromProp))) handlers.current.onChange(u.state.doc.toString());
      }),
      preview,
      inlinePlugin,
    ];
    if (placeholder) extensions.push(placeholderExt(placeholder));
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: value, selection: EditorSelection.cursor(value.length), extensions }),
    });
    view.current = v;
    if (autoFocus) v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- built once; value changes are synced below
  }, []);

  // A change from outside (a draft restored, the task edited elsewhere).
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const current = v.state.doc.toString();
    if (current !== value) v.dispatch({ changes: { from: 0, to: current.length, insert: value }, annotations: [fromProp.of(true), Transaction.addToHistory.of(false)] });
  }, [value]);

  return <div ref={host} className={`md-editor ${className ?? ""}`} />;
});
