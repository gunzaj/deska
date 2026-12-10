import { describe, expect, it } from "vitest";
import { releaseChoices, releasesOn, viewerToday, withViewerToday } from "@/lib/client/today";
import type { ClientRelease, WireData } from "@/lib/client/types";

const releases: ClientRelease[] = [
  { id: "R1", title: "Sprint 1", startDate: "2026-10-27", duration: 14, endDate: "2026-11-10" },
  { id: "R2", title: "Sprint 2", startDate: "2026-11-10", duration: 14, endDate: "2026-11-24" },
  { id: "R3", title: "Sprint 3", startDate: "2026-11-24", duration: 14, endDate: "2026-12-08" },
];

describe("the viewer's today", () => {
  // Tuesday 01:30 in UTC+2 is still Monday 23:30 UTC.
  const now = new Date("2026-11-09T23:30:00Z");

  it("is the date in the viewer's zone, not the UTC date the server used", () => {
    expect(now.toISOString().slice(0, 10)).toBe("2026-11-09");
    expect(viewerToday(now, "Africa/Cairo")).toBe("2026-11-10"); // UTC+2, no DST in November
    expect(viewerToday(now, "America/New_York")).toBe("2026-11-09");
  });

  it("re-resolves today and the current / next / previous Release on the client", () => {
    const wire = { meta: { today: "2026-11-09", releases, currentReleaseId: "R1", nextReleaseId: "R2", previousReleaseId: null }, issues: [] } as unknown as WireData;
    const local = withViewerToday(wire, viewerToday(now, "Africa/Cairo"));
    expect(local.meta).toMatchObject({ today: "2026-11-10", currentReleaseId: "R2", nextReleaseId: "R3", previousReleaseId: "R1" });
    expect(withViewerToday(wire, "2026-11-09")).toBe(wire);
  });

  it("resolves Releases like the server does", () => {
    expect(releasesOn(releases, "2026-11-23")).toEqual({ currentReleaseId: "R2", nextReleaseId: "R3", previousReleaseId: "R1" });
  });

  it("on a day outside every iteration there is no current one, and next and previous go by date (§4.1)", () => {
    // After the last sprint.
    expect(releasesOn(releases, "2027-01-01")).toEqual({ currentReleaseId: null, nextReleaseId: null, previousReleaseId: "R3" });
    // Before the first.
    expect(releasesOn(releases, "2026-10-01")).toEqual({ currentReleaseId: null, nextReleaseId: "R1", previousReleaseId: null });
    // A break between two: R1 ended on the 10th, R2 starts on the 17th.
    const gap: ClientRelease[] = [releases[0]!, { id: "R2", title: "Sprint 2", startDate: "2026-11-17", duration: 14, endDate: "2026-12-01" }];
    expect(releasesOn(gap, "2026-11-12")).toEqual({ currentReleaseId: null, nextReleaseId: "R2", previousReleaseId: "R1" });
    expect(releasesOn([], "2026-11-12")).toEqual({ currentReleaseId: null, nextReleaseId: null, previousReleaseId: null });
  });
});

describe("the Releases offered for a new issue", () => {
  // Out of order on purpose: the list is ordered by date, not as given.
  const many: ClientRelease[] = ["2026-11-24", "2026-09-01", "2026-12-22", "2026-10-13", "2026-09-29", "2026-12-08", "2026-10-27", "2026-11-10", "2026-09-15"].map((startDate) => {
    const end = new Date(`${startDate}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 14);
    return { id: startDate, title: startDate, startDate, duration: 14, endDate: end.toISOString().slice(0, 10) };
  });
  const ids = (today: string, list = many) => releaseChoices(list, today).map((r) => r.id);

  it("starts with the current one, then the later ones soonest first, then the last three that ended", () => {
    expect(ids("2026-11-12")).toEqual(["2026-11-10", "2026-11-24", "2026-12-08", "2026-12-22", "2026-10-27", "2026-10-13", "2026-09-29"]);
  });

  it("counts a Release as ended on its exclusive end date", () => {
    expect(ids("2026-11-24")[0]).toBe("2026-11-24");
    expect(ids("2026-11-23")[0]).toBe("2026-11-10");
  });

  it("with none in progress starts with the next one, and after the last one keeps the three newest", () => {
    const gap = many.filter((r) => r.id !== "2026-11-10");
    expect(ids("2026-11-12", gap).slice(0, 2)).toEqual(["2026-11-24", "2026-12-08"]);
    expect(ids("2027-03-01")).toEqual(["2026-12-22", "2026-12-08", "2026-11-24"]);
    expect(ids("2026-01-01")).toHaveLength(many.length);
    expect(releaseChoices([], "2026-11-12")).toEqual([]);
  });

  it("keeps the issue's own Release however old, in its place by date", () => {
    const kept = releaseChoices(many, "2026-11-12", "2026-09-01").map((r) => r.id);
    expect(kept).toEqual([...ids("2026-11-12"), "2026-09-01"]);
    expect(releaseChoices(many, "2026-11-12", "2026-10-27").map((r) => r.id)).toEqual(ids("2026-11-12"));
    expect(releaseChoices(many, "2026-11-12", "gone").map((r) => r.id)).toEqual(ids("2026-11-12"));
  });
});
