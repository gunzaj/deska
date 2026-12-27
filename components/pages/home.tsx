"use client";

// Home (HOME-SPEC §3–§5): the cockpit. Everything shown is decided by the pure
// `homeModel`; this file only renders it. Home reads what the client already
// has and changes nothing but a local task's completion.
import Link from "next/link";
import { useMasonry } from "./home-masonry";
import { useFinishedDay } from "./home-finished";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HomeLandscape } from "./home-landscape";
import "./home.css";
import { CalendarPanel } from "../calendar/calendar-panel";
import { useCalendar } from "../calendar/use-calendar";
import { CUSTOMIZE_HOME_EVENT, finishedLine, greetingLine, homeModel, longDate, SUMMARY_NOTHING, summaryIsQuiet } from "@/lib/client/home";
import { moveHomePanel, type HomePanel, type HomeSize } from "@/lib/tasks/model";
import { useConnection } from "../app/connection";
import { useAppData } from "../app/provider";
import { Page } from "../app/shell";
import { useAiReady } from "../ai/use-ai-ready";
import { useTasksOnly } from "../app/tasks-only";
import { useDefaultScope } from "../app/team-scope";
import { Icon } from "../icons";
import { useToday } from "../tasks/notifications";
import { PlanMyDay } from "../tasks/plan-my-day";
import { useTasks } from "../tasks/store";
import { useSnoozes } from "../triage/snoozes";
import { btn } from "../ui/popover";
import { useWatchlist } from "../watch/store";
import { HiddenPanels, HomeEditBar, useHomeLayout } from "./home-customize";
import { Attention, Changes, Epics, MyWork, SprintPanel } from "./home-panels";
import { useScopeAdded } from "./release-risk";

/** A panel's width on the 12-column grid at 900 px and wider; one column below that. */
const SPAN: Record<HomeSize, string> = {
  third: "min-[900px]:col-span-4",
  half: "min-[900px]:col-span-6",
  wide: "min-[900px]:col-span-8",
  full: "min-[900px]:col-span-12",
};

export function HomePage() {
  const router = useRouter();
  const params = useSearchParams();
  const tasksOnly = useTasksOnly();
  const { data } = useAppData();
  const { meta } = data;
  const { tasks, projects, reload, loaded } = useTasks();
  const { today, now, tz } = useToday();
  const feed = useCalendar(today, tz, () => void reload());
  const { scope } = useDefaultScope();
  const { snoozes } = useSnoozes();
  const { changes } = useWatchlist();
  const aiReady = useAiReady();
  const { panels, save } = useHomeLayout();
  const [editing, setEditing] = useState(false);
  // The panel being dragged, and the panel it would land on (before or after it).
  // The ref is the source of truth for the drop handlers: the browser fires
  // dragover before React has committed the state set in dragstart.
  const dragRef = useRef<HomePanel | null>(null);
  const [drag, setDrag] = useState<HomePanel | null>(null);
  const [over, setOver] = useState<{ id: HomePanel; after: boolean } | null>(null);
  useEffect(() => {
    const show = () => setEditing(true);
    window.addEventListener(CUSTOMIZE_HOME_EVENT, show);
    return () => window.removeEventListener(CUSTOMIZE_HOME_EVENT, show);
  }, []);
  // ⌘K "Customize Home" from another page: the page may mount after the event,
  // so it arrives as a URL flag (and is dropped from the URL at once).
  useEffect(() => {
    if (params.get("customize") !== "1") return;
    setEditing(true);
    router.replace("/home", { scroll: false });
  }, [params, router]);

  const current = tasksOnly ? null : (meta.releases.find((r) => r.id === meta.currentReleaseId) ?? null);
  const scopeAdded = useScopeAdded(current);
  const finished = useFinishedDay();
  const model = useMemo(
    () =>
      homeModel({
        data,
        tasks,
        projects,
        today,
        scope,
        tasksOnly,
        snoozes,
        watch: { changes },
        scopeAdded,
        finishedToday: finished.titles.length,
      }),
    [data, tasks, projects, today, scope, tasksOnly, snoozes, changes, scopeAdded, finished.titles.length],
  );
  // "Good morning, Alice": the first name of the GitHub profile. Unknown (no GitHub, or a profile without a name): no greeting.
  const hello = greetingLine(now, useConnection().status?.name);

  const blocks: Record<HomePanel, ReactNode> = {
    work: <MyWork key="work" tabs={model.tabs} />,
    sprint: model.sprint && <SprintPanel key="sprint" sprint={model.sprint} />,
    epics: model.epics && <Epics key="epics" rows={model.epics} />,
    calendar: <CalendarPanel key="calendar" feed={feed} today={today} tz={tz} />,
    attention: model.attention && <Attention key="attention" rows={model.attention} />,
    changes: model.changes && <Changes key="changes" changes={model.changes} />,
  };
  // What this install can show at all: Customize offers only those.
  const available = useMemo(() => {
    const has: Record<HomePanel, boolean> = { work: true, sprint: model.sprint != null, epics: model.epics != null, calendar: true, attention: model.attention != null, changes: model.changes != null };
    return new Set((Object.keys(has) as HomePanel[]).filter((id) => has[id]));
  }, [model]);
  const shown = panels.filter((p) => !p.hidden && available.has(p.id));
  const hidden = panels.filter((p) => p.hidden && available.has(p.id));
  // A two-thirds panel only shares a row with a third. With none shown (tasks-only
  // mode, or the narrow panels hidden) it fills the row instead of leaving a gap.
  const noThird = !shown.some((p) => p.size === "third");
  const span = (size: HomeSize) => SPAN[size === "wide" && noThird ? "full" : size];
  // Panels pack by their real height: no hole under a short panel beside a tall one.
  const gridRef = useMasonry<HTMLDivElement>(shown.map((p) => p.id).join());

  // Every change goes straight to prefs, as in Customize sidebar.
  const apply = (next: typeof panels) => void save(next);
  const move = (id: HomePanel, by: -1 | 1) => {
    const other = shown[shown.findIndex((p) => p.id === id) + by];
    if (other) apply(moveHomePanel(panels, id, other.id, by > 0));
  };
  const resize = (id: HomePanel, size: HomeSize) => apply(panels.map((p) => (p.id === id ? { ...p, size } : p)));
  const setHidden = (id: HomePanel, value: boolean) => apply(panels.map((p) => (p.id === id ? { ...p, hidden: value } : p)));
  const drop = (target: HomePanel, after: boolean) => {
    const moving = dragRef.current;
    if (moving && moving !== target) apply(moveHomePanel(panels, moving, target, after));
    dragRef.current = null;
    setDrag(null);
    setOver(null);
  };

  return (
    <Page
      title="Home"
      // One h1 on the page: the greeting when there is one, the header's title otherwise.
      titleAs={hello ? "div" : "h1"}
      icon={<Icon name="home" size={15} />}
      actions={
        <>
          {aiReady && <PlanMyDay />}
          <button
            type="button"
            onClick={() => setEditing((x) => !x)}
            className={`${btn.icon} ${editing ? "bg-active text-fg" : ""}`}
            aria-label="Customize Home"
            aria-pressed={editing}
            title={editing ? "Done Customizing Home" : "Customize Home"}
          >
            <Icon name="sliders" size={14} />
          </button>
        </>
      }
    >
      <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6" data-home>
        <div className="home-brief relative isolate overflow-hidden rounded-card border border-line bg-surface px-5 py-4" data-home-summary data-home-finished={finished.titles.length ? (finished.live ? "live" : "still") : undefined}>
          <HomeLandscape />
          <div className="home-copy">
            {hello && (
              <h1 className="text-dlg font-semibold tracking-tight" data-home-greeting>
                {hello}
              </h1>
            )}
            <time dateTime={today} className={hello ? "text-dsm text-muted" : "text-dlg font-semibold tracking-tight"}>
              {longDate(today)}
            </time>
            <p className="mt-2.5 flex flex-wrap items-center gap-2 text-dsm text-muted">
              {/* Not before the tasks are here: an unread list is not an empty one. */}
              {loaded && summaryIsQuiet(model.summary) && <span data-home-summary-nothing>{SUMMARY_NOTHING}</span>}
              {model.summary.map((part) => (
                <Link
                  key={part.id}
                  href={part.href}
                  data-home-count={part.id}
                  className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-dxs font-medium transition-colors ${part.critical ? "border-critical/25 bg-critical-soft/70 text-critical hover:bg-critical-soft" : "border-line bg-bg/70 text-fg hover:border-line-field hover:bg-hover"}`}
                >
                  <Icon name={part.critical ? "clock" : part.id === "finished" ? "circleCheck" : part.id === "due" ? "calendar" : part.id === "triage" ? "inbox" : "flag"} size={13} className={`shrink-0 ${part.id === "finished" ? "text-ok-text" : "opacity-80"}`} />
                  <span className="wrap-anywhere">{part.text}</span>
                </Link>
              ))}
            </p>
            {finished.titles.length > 0 && (
              <p className="mt-2 line-clamp-2 text-dxs text-faint" data-home-finished-titles>
                {finishedLine(finished.titles)}
              </p>
            )}
          </div>
        </div>

        {editing && (
          <div data-home-edit-toolbar className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-3 py-2">
            <span className="flex items-center gap-1.5 text-dsm font-semibold">
              <Icon name="sliders" size={14} />
              Customize Home
            </span>
            <span className="text-dxs text-faint">Drag a panel by its handle, choose a width, or hide it.</span>
            <span className="ml-auto flex items-center gap-1.5">
              <button type="button" onClick={() => void save(null)} className="rounded px-1.5 py-0.5 text-dxs text-muted hover:bg-hover active:bg-active hover:text-fg">
                Reset
              </button>
              <button type="button" onClick={() => setEditing(false)} className={btn.outline}>
                Done
              </button>
            </span>
          </div>
        )}

        <div ref={gridRef} className="grid grid-cols-1 gap-4 min-[900px]:grid-flow-row-dense min-[900px]:grid-cols-12" data-home-grid>
          {shown.map((p, i) => {
            const line = drag && over?.id === p.id ? (over.after ? "after" : "before") : null;
            return (
              <div
                key={p.id}
                data-home-widget={p.id}
                data-size={p.size}
                className={`col-span-1 min-w-0 ${span(p.size)} ${drag === p.id ? "z-20 opacity-70" : ""}`}
                onDragOver={
                  editing
                    ? (e) => {
                        const moving = dragRef.current;
                        if (!moving || moving === p.id) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        const r = e.currentTarget.getBoundingClientRect();
                        const after = e.clientY > r.top + r.height / 2;
                        // dragover fires many times a second: keep the state object while nothing changed.
                        setOver((was) => (was?.id === p.id && was.after === after ? was : { id: p.id, after }));
                      }
                    : undefined
                }
                onDrop={
                  editing
                    ? (e) => {
                        if (!dragRef.current) return;
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        drop(p.id, e.clientY > r.top + r.height / 2);
                      }
                    : undefined
                }
              >
                {/* One child holding everything: useMasonry measures it to size the panel's rows. */}
                <div className={`relative rounded-card transition-shadow ${drag === p.id ? "shadow-modal" : ""}`}>
                  {line && (
                    <span
                      aria-hidden
                      className={`anim-fade pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-brand-border shadow-[0_0_8px_var(--brand-border)] ${line === "after" ? "-bottom-2" : "-top-2"}`}
                    />
                  )}
                  {editing && (
                    <HomeEditBar
                      id={p.id}
                      size={p.size}
                      first={i === 0}
                      last={i === shown.length - 1}
                      dragging={drag === p.id}
                      onMove={(by) => move(p.id, by)}
                      onSize={(size) => resize(p.id, size)}
                      onHide={() => setHidden(p.id, true)}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", p.id);
                        e.dataTransfer.effectAllowed = "move";
                        dragRef.current = p.id;
                        setDrag(p.id);
                      }}
                      onDragEnd={() => {
                        dragRef.current = null;
                        setDrag(null);
                        setOver(null);
                      }}
                    />
                  )}
                  {blocks[p.id]}
                </div>
              </div>
            );
          })}
        </div>

        {editing && <HiddenPanels rows={hidden} onShow={(id) => setHidden(id, false)} />}
      </div>
    </Page>
  );
}
