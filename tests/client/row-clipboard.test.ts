import { describe, expect, it } from "vitest";
import { droppedText, issueClip, taskClip, writeClip } from "@/lib/client/row-clipboard";

const A = { number: 412, title: "Export fails on large files", url: "https://github.com/acme/widgets/issues/412" };
const B = { number: 7, title: 'Tabs <b>"jump"</b> & flicker', url: "https://github.com/acme/widgets/issues/7" };

/** A DataTransfer for a test: what was set, by format. */
function transfer(data: Record<string, string> = {}) {
  return { data, setData: (f: string, v: string) => void (data[f] = v), getData: (f: string) => data[f] ?? "" };
}

describe("a row on the pasteboard (DESIGN-PASS-2 §6)", () => {
  it("one issue: its line, its GitHub address, and a link with the same text", () => {
    expect(issueClip([A])).toEqual({
      text: "#412 Export fails on large files",
      urls: ["https://github.com/acme/widgets/issues/412"],
      html: '<a href="https://github.com/acme/widgets/issues/412">#412 Export fails on large files</a>',
    });
  });

  it("several rows give one line each, and a title is text, never markup", () => {
    const clip = issueClip([A, B]);
    expect(clip.text.split("\n")).toEqual(["#412 Export fails on large files", '#7 Tabs <b>"jump"</b> & flicker']);
    expect(clip.urls).toHaveLength(2);
    expect(clip.html).toBe(
      '<a href="https://github.com/acme/widgets/issues/412">#412 Export fails on large files</a><br><a href="https://github.com/acme/widgets/issues/7">#7 Tabs &lt;b&gt;&quot;jump&quot;&lt;/b&gt; &amp; flicker</a>',
    );
  });

  it("a task is its title, and a deska:// link that opens it again (DESIGN-PASS-2 §10)", () => {
    expect(taskClip([{ id: "0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e", title: "Call <the> bank" }])).toEqual({
      text: "Call <the> bank",
      html: '<a href="deska://task/0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e">Call &lt;the&gt; bank</a>',
      urls: ["deska://task/0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e"],
    });
  });

  it("writes all three formats, for an issue and for a task", () => {
    const issue = transfer();
    writeClip(issue, issueClip([A, B]));
    expect(Object.keys(issue.data).sort()).toEqual(["text/html", "text/plain", "text/uri-list"]);
    expect(issue.data["text/uri-list"]).toBe("https://github.com/acme/widgets/issues/412\r\nhttps://github.com/acme/widgets/issues/7");
    const task = transfer();
    writeClip(task, taskClip([{ id: "0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e", title: "Call the bank" }]));
    expect(Object.keys(task.data).sort()).toEqual(["text/html", "text/plain", "text/uri-list"]);
    expect(task.data["text/plain"]).toBe("Call the bank");
    expect(task.data["text/uri-list"]).toBe("deska://task/0b9c2d5e-7a41-4c3b-9f6e-1d2a3b4c5d6e");
  });
});

describe("what a drop on Inbox says", () => {
  it("its text on one line", () => {
    expect(droppedText(transfer({ "text/plain": "  Renew the\n domain  " }))).toBe("Renew the domain");
  });

  it("else its first address, skipping the list's comments", () => {
    expect(droppedText(transfer({ "text/uri-list": "# from a browser\r\nhttps://example.com/a\r\nhttps://example.com/b" }))).toBe("https://example.com/a");
  });

  it("nothing for a drop without text (files, an image)", () => {
    expect(droppedText(transfer())).toBeNull();
    expect(droppedText(transfer({ "text/plain": "   " }))).toBeNull();
  });

  it("is cut to a line Quick Add can hold", () => {
    expect(droppedText(transfer({ "text/plain": "x".repeat(2000) }))).toHaveLength(500);
  });
});
