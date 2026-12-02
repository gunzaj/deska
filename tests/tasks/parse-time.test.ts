import { describe, expect, it } from "vitest";
import { parseTime } from "@/lib/tasks/dates";

describe("parseTime: a typed due time", () => {
  it.each([
    ["9", "09:00"],
    ["930", "09:30"],
    ["0930", "09:30"],
    ["9:30", "09:30"],
    ["9.30", "09:30"],
    ["14", "14:00"],
    ["1445", "14:45"],
    ["23:59", "23:59"],
    ["2pm", "14:00"],
    ["2:15 PM", "14:15"],
    ["12am", "00:00"],
    ["12pm", "12:00"],
    [" 7a ", "07:00"],
  ])("%s → %s", (text, time) => expect(parseTime(text)).toBe(time));

  it.each(["", "24", "9:60", "13pm", "0am", "9:3", "soon", "12345"])("rejects %j", (text) => expect(parseTime(text)).toBeNull());
});
