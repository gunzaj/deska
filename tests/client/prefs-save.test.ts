// Settings saved while an earlier save is still on its way.
import { expect, it } from "vitest";
import { prefsSaver } from "@/lib/client/prefs-save";
import type { Prefs } from "@/lib/tasks/model";

const PREFS: Prefs = { tz: "Europe/Berlin", browserNotifications: false, sidebar: null, defaultTeam: null, startPage: null, home: null, notify: null };

/** A server whose answers take `ms` and may fail, and what reached it in the order it finished. */
function server(answers: { ms: number; ok: boolean }[]) {
  const stored: Partial<Prefs>[] = [];
  const send = async (p: Partial<Prefs>) => {
    const a = answers.shift()!;
    await new Promise((r) => setTimeout(r, a.ms));
    if (a.ok) stored.push(p);
    return a.ok;
  };
  return { stored, save: prefsSaver(send) };
}

it("keeps the last pick when the first request is the slow one", async () => {
  const { stored, save } = server([{ ms: 30, ok: true }, { ms: 1, ok: true }]);
  await Promise.all([save({ tz: "Asia/Tokyo" }, PREFS), save({ tz: "UTC" }, { ...PREFS, tz: "Asia/Tokyo" })]);
  expect(stored).toEqual([{ tz: "Asia/Tokyo" }, { tz: "UTC" }]);
});

it("an older failed save does not take back a newer change", async () => {
  const { save } = server([{ ms: 5, ok: false }, { ms: 1, ok: true }]);
  const undo = await Promise.all([save({ tz: "Asia/Tokyo", defaultTeam: "Web" }, PREFS), save({ tz: "UTC" }, { ...PREFS, tz: "Asia/Tokyo", defaultTeam: "Web" })]);
  expect(undo).toEqual([{ defaultTeam: null }, {}]);
});

it("puts back what the server has when every save failed", async () => {
  const { save } = server([{ ms: 1, ok: false }, { ms: 1, ok: false }, { ms: 1, ok: false }]);
  const undo = await Promise.all([save({ tz: "Asia/Tokyo" }, PREFS), save({ tz: "UTC" }, { ...PREFS, tz: "Asia/Tokyo" })]);
  expect(undo).toEqual([{}, { tz: "Europe/Berlin" }]);
  // And the next change starts from there again.
  expect(await save({ tz: "UTC" }, PREFS)).toEqual({ tz: "Europe/Berlin" });
});
