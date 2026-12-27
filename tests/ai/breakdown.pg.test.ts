// Break Down (SPEC §4.9) on PGlite: what is sent, what comes back, and that a
// suggestion creates nothing.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { resetTables } from "../setup/db";
import type { FakeClaude } from "./helpers";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-e2e-login": "alice" }) }));

const { getDb } = await import("@/db");
const { fixtureSnapshot } = await import("../fixtures/github");
const { importFull } = await import("@/lib/sync/import");
const { PostgresStore } = await import("@/lib/sync/store-postgres");
const { getStore, invalidateReadCache } = await import("@/lib/store");
const { saveMapping, resetSettingsCache, saveAiSettings, saveAiVerified } = await import("@/lib/settings");
const { POST } = await import("@/app/api/issues/[number]/breakdown/route");
const { breakdownInput } = await import("@/lib/ai/breakdown-service");
const { breakdownSchema, breakdownTask } = await import("@/lib/ai/breakdown");
const { AI_FEATURES } = await import("@/lib/ai/features");
const { getJob, idle, resetJobs } = await import("@/lib/ai/runner");
const { DEFAULT_AI_SETTINGS, verifyId } = await import("@/lib/ai/types");
const { claudeOk, fakeClaude } = await import("./helpers");

const post = (number: number, body: unknown) =>
  POST(new NextRequest(`http://127.0.0.1:3000/api/issues/${number}/breakdown`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ number: String(number) }),
  });

let fake: FakeClaude;

beforeAll(async () => {
  await resetTables();
  await importFull(fixtureSnapshot(), new PostgresStore());
  invalidateReadCache();
  await saveMapping((await getStore()).projectFieldMap());
  invalidateReadCache();
});
beforeEach(() => {
  process.env.E2E_AUTH_BYPASS = "1";
  process.env.E2E_BYPASS_ACK = "i-understand";
  resetSettingsCache();
  resetJobs();
  fake = fakeClaude();
  process.env.DESKA_LOGIN_PATH = fake.path;
});
afterEach(async () => {
  await idle().catch(() => undefined);
  delete process.env.DESKA_LOGIN_PATH;
  fake.cleanup();
});

describe("Break Down", () => {
  it("sends only what Settings lists: the issue, its thread, its sub-issues and the note", async () => {
    expect(AI_FEATURES.some((f) => f.id === "epic-breakdown")).toBe(true);
    const task = breakdownTask((await breakdownInput(100, "by platform"))!);
    expect(task.data.map((d) => d.label)).toEqual(["issue", "description", "existing sub-issues", "note"]);
    const text = (label: string) => task.data.find((d) => d.label === label)!.text;
    expect(text("existing sub-issues")).toContain("#101");
    expect(text("note")).toBe("by platform");
    // Without a note there is no block for it.
    expect(breakdownTask((await breakdownInput(100, ""))!).data.map((d) => d.label)).not.toContain("note");
    expect(await breakdownInput(4040, "")).toBeNull();
  });

  it("takes at most 12 tickets, each with a title, and an answer with questions alone", () => {
    const ticket = { title: "Do it", description: "" };
    expect(breakdownSchema.safeParse({ tickets: Array(12).fill(ticket), questions: [] }).success).toBe(true);
    expect(breakdownSchema.safeParse({ tickets: Array(13).fill(ticket), questions: [] }).success).toBe(false);
    expect(breakdownSchema.safeParse({ tickets: [{ title: " ", description: "" }], questions: [] }).success).toBe(false);
    expect(breakdownSchema.safeParse({ tickets: [], questions: ["Which platforms?"] }).success).toBe(true);
  });

  it("off: says why and sends nothing", async () => {
    await saveAiSettings(DEFAULT_AI_SETTINGS);
    const { job } = await (await post(100, {})).json();
    expect(job).toMatchObject({ state: "error", error: { code: "off" } });
    expect(fake.runs()).toHaveLength(0);
  });

  it("on: the answer is the job's result, and no write is queued", async () => {
    const settings = { ...DEFAULT_AI_SETTINGS, provider: "claude-code" as const };
    await saveAiSettings(settings);
    await saveAiVerified(verifyId(settings));
    const result = { tickets: [{ title: "Add the field", description: "So it can be set." }], questions: ["What about old data?"] };
    fake.reply(claudeOk(result));
    const { job } = await (await post(100, { note: "small" })).json();
    await idle();
    expect(getJob(job.id)).toMatchObject({ state: "done", feature: "epic-breakdown", subject: "100", result });
    expect(Number((await getDb().execute(sql`SELECT count(*)::int AS n FROM outbox`)).rows[0]!.n)).toBe(0);
    expect((await post(4040, {})).status).toBe(404);
    expect((await post(100, { note: "x".repeat(1_001) })).status).toBe(400);
  });
});
