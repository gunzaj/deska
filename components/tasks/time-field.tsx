"use client";

import { useEffect, useRef, useState } from "react";
import { parseTime } from "@/lib/tasks/dates";
import { fieldClass, type ControlSize } from "../ui/button";
import { Popover } from "../ui/popover";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
/** The hour a minute lands on when none is chosen yet: the app's all-day default. */
const DEFAULT_HOUR = "09";

const cell = (on: boolean) =>
  `h-7 rounded-md text-dsm tabular-nums transition-colors ${on ? "bg-brand font-semibold text-brand-on" : "text-fg hover:bg-hover active:bg-active"}`;

/**
 * A time of day, typed or picked. Typing takes "9", "930", "9:30", "2pm";
 * the panel is two small grids, every hour and the minutes in fives, so any
 * usual time is two clicks and nothing scrolls. An odd minute (09:47) is typed.
 */
export function TimeField({
  value,
  onChange,
  label,
  disabled,
  size = "sm",
  className = "w-[5.25rem]",
  placeholder = "Add time",
}: {
  value: string | null;
  onChange: (t: string | null) => void;
  label: string;
  disabled?: boolean;
  size?: ControlSize;
  className?: string;
  placeholder?: string;
}) {
  const anchor = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);

  const set = (t: string | null) => {
    setDraft(t ?? "");
    if (t !== value) onChange(t);
  };
  /** Saves what was typed; text that isn't a time goes back to the saved one. */
  const commit = (text: string) => {
    if (text.trim() === "") set(null);
    else set(parseTime(text) ?? value);
  };
  const [hh, mm] = (parseTime(draft) ?? value ?? "").split(":") as [string?, string?];

  return (
    <>
      <input
        ref={anchor}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          // A complete HH:MM saves as typed; anything shorter waits for Enter or blur.
          if (/^\d{2}:\d{2}$/.test(v) && parseTime(v)) set(parseTime(v));
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={(e) => {
          commit(e.currentTarget.value);
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(e.currentTarget.value);
            setOpen(false);
          } else if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`${fieldClass(size)} tabular-nums placeholder:text-faint ${className}`}
      />
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={236} label={label}>
        {/* Clicks keep the caret in the field, so a pick can still be corrected by typing. */}
        <div className="flex flex-col gap-1.5 p-2" onMouseDown={(e) => e.preventDefault()}>
          <p className="px-1 text-dxs font-semibold text-faint">Hour</p>
          <div className="grid grid-cols-6 gap-0.5">
            {HOURS.map((h) => (
              <button key={h} type="button" tabIndex={-1} aria-label={`${h} hours`} aria-pressed={h === hh} onClick={() => set(`${h}:${mm ?? "00"}`)} className={cell(h === hh)}>
                {h}
              </button>
            ))}
          </div>
          <p className="px-1 pt-1 text-dxs font-semibold text-faint">Minute</p>
          <div className="grid grid-cols-6 gap-0.5">
            {MINUTES.map((m) => (
              <button
                key={m}
                type="button"
                tabIndex={-1}
                aria-label={`${m} minutes`}
                aria-pressed={m === mm}
                onClick={() => {
                  set(`${hh ?? DEFAULT_HOUR}:${m}`);
                  setOpen(false);
                }}
                className={cell(m === mm)}
              >
                :{m}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-line pt-1.5">
            <span className="px-1 text-dxs text-faint">Or type it: 9, 930, 2pm</span>
            {value && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  set(null);
                  setOpen(false);
                }}
                className="h-6 rounded-md px-1.5 text-dxs font-medium text-muted hover:bg-hover hover:text-fg"
              >
                No time
              </button>
            )}
          </div>
        </div>
      </Popover>
    </>
  );
}
