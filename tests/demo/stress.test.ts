// The worst-case dataset (DESIGN-PASS-2 §4): what it promises a layout is checked against.
import { describe, expect, it } from "vitest";
import { DEMO_REPO, STRESS_ISSUES, STRESS_LABELS_MAX, STRESS_TITLE_MAX, stressSnapshot } from "@/lib/demo/generate";
import { demoSeed, seedSnapshot } from "@/lib/db-bootstrap";
import { importFull } from "@/lib/sync/import";
import { MemoryStore } from "@/lib/sync/store-memory";

const NOW = new Date("2026-12-01T09:00:00Z");
const snap = stressSnapshot(NOW);
const field = (name: string) => snap.fields.find((f) => f.name === name)!;

/** How many project items carry each option of a single-select or iteration field. */
function usage(fieldId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of snap.projectItems) {
    const v = item.dims?.[fieldId];
    if (v) out.set(v, (out.get(v) ?? 0) + 1);
  }
  return out;
}
const tally = (values: string[]) => values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>());

describe("stress dataset", () => {
  it("has 1,200 issues, each with its own number, all in the sample repository", () => {
    expect(snap.issues).toHaveLength(STRESS_ISSUES);
    expect(STRESS_ISSUES).toBe(1200);
    expect(new Set(snap.issues.map((i) => i.number)).size).toBe(STRESS_ISSUES);
    expect(snap.issues.every((i) => i.url === `https://github.com/${DEMO_REPO}/issues/${i.number}`)).toBe(true);
  });

  it("has a title of every length from 1 to 240, none padded with spaces", () => {
    const lengths = new Set(snap.issues.map((i) => i.title.length));
    expect(STRESS_TITLE_MAX).toBe(240);
    for (let n = 1; n <= STRESS_TITLE_MAX; n++) expect(lengths.has(n), `a title of ${n} characters`).toBe(true);
    expect(Math.max(...lengths)).toBe(STRESS_TITLE_MAX);
    expect(snap.issues.every((i) => i.title === i.title.trim())).toBe(true);
  });

  it("has right-to-left titles, short and long", () => {
    const rtl = snap.issues.filter((i) => /^[֐-ࣿ]/.test(i.title));
    expect(rtl.length).toBeGreaterThan(50);
    expect(Math.min(...rtl.map((i) => i.title.length))).toBeLessThanOrEqual(10);
    expect(Math.max(...rtl.map((i) => i.title.length))).toBe(STRESS_TITLE_MAX);
  });

  it("has issues with 0, 1 and 12 labels, and never more", () => {
    const counts = new Set(snap.issues.map((i) => i.labelIds.length));
    expect(STRESS_LABELS_MAX).toBe(12);
    expect(counts.has(0) && counts.has(1) && counts.has(STRESS_LABELS_MAX)).toBe(true);
    expect(Math.max(...counts)).toBe(STRESS_LABELS_MAX);
    const known = new Set(snap.labels.map((l) => l.id));
    expect(snap.issues.every((i) => new Set(i.labelIds).size === i.labelIds.length && i.labelIds.every((l) => known.has(l)))).toBe(true);
  });

  it("has every count at 0 and at 1: a status, a sprint, a team, a label and a person", () => {
    const zeroAndOne = (all: string[], used: Map<string, number>) => {
      const counts = all.map((id) => used.get(id) ?? 0);
      return counts.includes(0) && counts.includes(1);
    };
    expect(zeroAndOne(field("Status").options!.map((o) => o.id), usage(field("Status").id))).toBe(true);
    expect(zeroAndOne(field("Release").iterations!.map((o) => o.id), usage(field("Release").id))).toBe(true);
    expect(zeroAndOne(field("Team").options!.map((o) => o.id), usage(field("Team").id))).toBe(true);
    expect(zeroAndOne(snap.labels.map((l) => l.id), tally(snap.issues.flatMap((i) => i.labelIds)))).toBe(true);
    expect(zeroAndOne(snap.ghUsers.map((u) => u.githubId), tally(snap.issues.flatMap((i) => i.assigneeIds)))).toBe(true);
  });

  it("has issues with no sub-issues, and a parent with exactly one", () => {
    const parents = snap.issues.filter((i) => (i.subTotal ?? 0) > 0);
    expect(parents.map((p) => p.subTotal)).toEqual([1]);
    expect(snap.issues.filter((i) => i.parentNodeId === parents[0]!.nodeId)).toHaveLength(1);
  });

  it("has a current sprint with issues in it and none of them done", () => {
    const today = Date.parse(`${NOW.toISOString().slice(0, 10)}T12:00:00Z`);
    const current = field("Release").iterations!.find((r) => {
      const start = Date.parse(`${r.startDate}T00:00:00Z`);
      return start <= today && today < start + r.duration * 86_400_000;
    })!;
    const done = field("Status").options!.find((o) => o.name.includes("Done"))!.id;
    const byNode = new Map(snap.issues.map((i) => [i.nodeId, i]));
    const inSprint = snap.projectItems.filter((p) => p.releaseIter === current.id);
    expect(inSprint.length).toBeGreaterThan(100);
    expect(inSprint.some((p) => p.statusOpt === done || byNode.get(p.issueNodeId)!.state === "closed")).toBe(false);
  });

  it("has three people whose avatars show the same initials, together on some issues", () => {
    // components/props.tsx Avatar: the first two letters or digits of the login.
    const initials = (login: string) => login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toLowerCase();
    const same = snap.ghUsers.filter((u) => initials(u.login) === "al");
    expect(same.map((u) => u.login)).toEqual(["alice", "alba-demo", "alvin-demo"]);
    const ids = same.map((u) => u.githubId);
    expect(snap.issues.filter((i) => ids.every((id) => i.assigneeIds.includes(id))).length).toBeGreaterThan(100);
  });

  it("is the same dataset every time, apart from dates that follow today", () => {
    const again = stressSnapshot(NOW);
    expect(again.issues.map((i) => [i.title, i.labelIds, i.assigneeIds, i.state])).toEqual(snap.issues.map((i) => [i.title, i.labelIds, i.assigneeIds, i.state]));
    expect(again.projectItems).toEqual(snap.projectItems.map((p) => ({ ...p })));
  });

  it("imports cleanly", async () => {
    const store = new MemoryStore();
    await importFull(snap, store);
    expect(store.issueByNumber(20000)?.title).toBe(snap.issues[0]!.title);
    expect(store.issueByNumber(20000 + STRESS_ISSUES - 1)?.nodeId).toBe(snap.issues.at(-1)!.nodeId);
    expect(store.itemForIssue(snap.issues[1]!.nodeId)?.itemId).toBe("PVTI_stress_20001");
  });

  it("is what DESKA_DEMO_SEED=stress seeds", () => {
    expect(demoSeed({ DESKA_DEMO_SEED: "stress" })).toBe("stress");
    expect(demoSeed({ DESKA_DEMO_SEED: "nope" })).toBeNull();
    expect(seedSnapshot("stress").issues).toHaveLength(STRESS_ISSUES);
  });
});
