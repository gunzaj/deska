"use client";

// Commenting from the issue panel (SPEC §4.8): a text box under the thread that
// posts through POST /api/issues/[n]/comments (the write gate and the outbox).
// The draft stays until GitHub has the comment; a failure puts it back.
import { useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "../ui/spinner";
import { isUnauthorized } from "@/lib/client/session";
import { usePoll } from "@/lib/client/poll";
import { commentDrafts, commentInFlight, queuedComments, sendComment, takePosted, type PostedComment, type QueuedComment } from "@/lib/client/comment-send";
import type { ClientIssue } from "@/lib/client/types";
import { useAppData } from "../app/provider";
import { Icon } from "../icons";
import { Avatar } from "../props";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";
import { useIssueEdits } from "./edits";

type Entry = { idempotencyKey?: string; status: string; error: string | null };

const POLL_MS = 3_000;

export function CommentBox({ issue, onPosted }: { issue: ClientIssue; onPosted: (comment: PostedComment | null) => void }) {
  const { data, avatarOf } = useAppData();
  const { disabledReason } = useIssueEdits();
  const { toast } = useToast();
  const number = issue.number;
  const [text, setText] = useState(() => commentDrafts.get(number) ?? "");
  const [sending, setSending] = useState(() => commentInFlight(number));
  const [queued, setQueued] = useState<QueuedComment | null>(() => queuedComments.get(number) ?? null);
  const onPostedRef = useRef(onPosted);
  onPostedRef.current = onPosted;

  const write = (value: string) => {
    setText(value);
    if (value) commentDrafts.set(number, value);
    else commentDrafts.delete(number);
  };

  // A comment the outbox is still sending (GitHub was slow or failed for a
  // moment): done rows leave the list, so "not listed" means it is posted.
  const check = useCallback(async () => {
    const waiting = queuedComments.get(number);
    if (!waiting) return;
    const res = await fetch("/api/outbox?mine=1", { cache: "no-store" }).catch(() => null);
    if (isUnauthorized(res) || !res?.ok) return;
    const { entries } = (await res.json()) as { entries: Entry[] };
    const entry = entries.find((e) => e.idempotencyKey?.endsWith(`:${waiting.id}`));
    if (entry && (entry.status === "pending" || entry.status === "sending")) return;
    queuedComments.delete(number);
    setQueued(null);
    if (!entry) {
      onPostedRef.current(null);
      return;
    }
    // It never reached GitHub: give the text back, unless a new draft was started.
    if (!commentDrafts.get(number)) {
      commentDrafts.set(number, waiting.body);
      setText(waiting.body);
    }
    toast({ message: `Couldn't post the comment on #${number}: ${entry.error ?? entry.status}`, kind: "error" });
  }, [number, toast]);
  usePoll(check, { every: POLL_MS, enabled: queued != null, immediate: false });

  const send = async () => {
    const body = text.trim();
    if (!body || sending || queued || disabledReason) return;
    const run = sendComment(number, body);
    setSending(run);
    const out = await run;
    if (out.kind === "failed") toast({ message: `Couldn't post the comment: ${out.error}`, kind: "error" });
  };
  // How a request ended, also one that was sent before another issue was opened.
  useEffect(() => {
    let here = true;
    void Promise.resolve(sending).then(() => {
      if (!here) return;
      setSending(null);
      setText(commentDrafts.get(number) ?? "");
      setQueued(queuedComments.get(number) ?? null);
      const made = takePosted(number);
      if (made !== undefined) onPostedRef.current(made);
    });
    return () => {
      here = false;
    };
  }, [sending, number]);

  // Opened on an issue whose comment was still queued: look right away.
  useEffect(() => {
    if (queuedComments.has(number)) void check();
  }, [number, check]);

  const off = disabledReason != null;
  const busy = sending != null || queued != null;
  return (
    <form
      data-comment-box
      className="flex gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <Avatar login={data.meta.viewer} url={avatarOf(data.meta.viewer)} size={26} />
      <div className="min-w-0 flex-1">
        <textarea
          aria-label="Add a comment"
          placeholder={off ? "Commenting is off" : "Add a comment… Markdown works"}
          value={queued ? queued.body : text}
          disabled={off}
          readOnly={busy}
          rows={off ? 1 : 2}
          maxLength={65_536}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
          className="block max-h-[18dvh] min-h-9 w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-dmd outline-none placeholder:text-faint focus:border-[var(--focus)] disabled:resize-none disabled:opacity-60"
        />
        <div className="mt-1.5 flex min-h-7 flex-wrap items-center gap-2">
          <p className="flex min-w-0 items-center gap-1.5 text-dxs text-faint" role={queued ? "status" : undefined}>
            {off ? (
              <>
                <Icon name="lock" size={11} /> {disabledReason}
              </>
            ) : queued ? (
              "GitHub is slow to answer. The comment is sent as soon as it can be."
            ) : (
              "⌘↵ to send"
            )}
          </p>
          <span className="flex-1" />
          {off && !data.meta.demo ? (
            <a href={`${issue.url}#new_comment_field`} target="_blank" rel="noreferrer" className={btn.outline}>
              <Icon name="message" size={13} /> Reply on GitHub
            </a>
          ) : null}
          <button type="submit" disabled={off || busy || !text.trim()} title={disabledReason ?? "Post this comment on GitHub (⌘↵)"} className={btn.outline}>
            {busy && <Spinner label="Sending" on="brand" />}
            Comment
          </button>
        </div>
      </div>
    </form>
  );
}
