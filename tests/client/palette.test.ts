import { describe, expect, it } from "vitest";
import { needsGithub, newIssueUrl, searchTasks } from "@/lib/client/palette";
import type { Task } from "@/lib/tasks/model";

const task = (id: string, title: string): Task =>
  ({ id, title, completedAt: null, links: [], labels: [], position: 0, projectId: null }) as unknown as Task;

describe("palette sources (U5)", () => {
  it("builds the New issue link from the configured repo", () => {
    expect(newIssueUrl("acme/widgets")).toBe("https://github.com/acme/widgets/issues/new");
  });

  it("tasks-only mode keeps what works without GitHub and drops the rest", () => {
    const local = ["nav:home", "nav:tasks", "nav:all-tasks", "nav:today", "nav:upcoming", "nav:completed", "act:task", "act:theme", "act:home", "act:help", "settings:github", "task:t1"];
    const github = ["nav:triage", "nav:watching", "nav:my", "nav:all", "nav:backlog", "nav:cur", "nav:plan", "nav:epics", "nav:insights", "nav:stale", "nav:views", "nav:newview", "view:v1", "dim:o1", "rel:it1", "issue:I_1", "tgt:gh", "lookup:12", "search-all", "act:sync", "act:newissue", "act:github"];
    expect(local.filter(needsGithub)).toEqual([]);
    expect(github.filter((id) => !needsGithub(id))).toEqual([]);
  });

  it("finds tasks by title", () => {
    const tasks = [task("1", "Review fee PR"), task("2", "Review fee notes"), task("3", "Other")];
    expect(searchTasks(tasks, "review fee").map((t) => t.id).sort()).toEqual(["1", "2"]);
    expect(searchTasks(tasks, "  ")).toEqual([]);
  });
});
