// The API route wrapper (v5 4.1): auth, parsing, error shapes, cache headers, Origin check.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

let viewer: string | null = "alice";
vi.mock("@/lib/session", () => ({ getViewerLogin: async () => viewer }));

const { HttpError, route, originAllowed, issueNumberParams } = await import("@/lib/server/route");

const post = (body: unknown, headers: Record<string, string> = {}, url = "http://app.test/api/x") =>
  new NextRequest(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });

beforeEach(() => {
  viewer = "alice";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("route()", () => {
  it("answers 401 JSON without a session and never runs the handler", async () => {
    viewer = null;
    const handler = vi.fn();
    const res = await route({ auth: "viewer" }, handler)(new NextRequest("http://app.test/api/x"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("hands the viewer, parsed body, query and params to the handler and sends its value as JSON", async () => {
    const POST = route(
      { auth: "viewer", body: z.object({ n: z.number() }), query: z.object({ q: z.string() }), params: z.object({ id: z.string() }) },
      ({ viewer, body, query, params }) => ({ viewer, n: body.n, q: query.q, id: params.id }),
    );
    const res = await POST(post({ n: 3 }, {}, "http://app.test/api/x?q=hi"), { params: Promise.resolve({ id: "abc" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ viewer: "alice", n: 3, q: "hi", id: "abc" });
  });

  it("a bad or missing body is a 400 with the label and at most 5 trimmed issues", async () => {
    const POST = route({ auth: "viewer", body: z.object({ a: z.string(), b: z.string(), c: z.string(), d: z.string(), e: z.string(), f: z.string() }), invalid: "invalid thing" }, () => ({}));
    for (const req of [post({}), post("not json")]) {
      const res = await POST(req);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe("invalid thing");
      expect(body.issues.length).toBeLessThanOrEqual(5);
      expect(body.issues[0]).toEqual({ path: expect.any(Array), message: expect.any(String) });
    }
  });

  it("an HttpError answers with its status and text", async () => {
    const res = await route({ auth: "viewer" }, () => {
      throw new HttpError(404, "nothing here", { hint: "x" });
    })(new NextRequest("http://app.test/api/x"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "nothing here", hint: "x" });
  });

  it("any other error is a generic JSON 500 that leaks nothing, and is logged", async () => {
    const res = await route({ auth: "viewer" }, () => {
      throw new Error('relation "outbox" does not exist at db.internal:5432');
    })(new NextRequest("http://app.test/api/x"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal error" });
    expect(console.error).toHaveBeenCalled();
  });

  it("sets no-store unless the handler chose its own cache-control", async () => {
    const plain = await route({ auth: "viewer" }, () => ({}))(new NextRequest("http://app.test/api/x"));
    expect(plain.headers.get("cache-control")).toBe("no-store");
    const own = await route({ auth: "viewer" }, () => NextResponse.json({}, { headers: { "cache-control": "private, max-age=60" } }))(new NextRequest("http://app.test/api/x"));
    expect(own.headers.get("cache-control")).toBe("private, max-age=60");
  });

  it("refuses a cross-origin mutation, but not a same-origin one or one without Origin", async () => {
    const POST = route({ auth: "viewer" }, () => ({ ok: true }));
    const evil = await POST(post({}, { origin: "https://evil.example" }));
    expect(evil.status).toBe(403);
    expect((await POST(post({}, { origin: "null" }))).status).toBe(403);
    expect((await POST(post({}, { origin: "http://app.test" }))).status).toBe(200);
    expect((await POST(post({}))).status).toBe(200);
  });

  it("does not apply the Origin check to reads", async () => {
    const GET = route({ auth: "viewer" }, () => ({ ok: true }));
    const res = await GET(new NextRequest("http://app.test/api/x", { headers: { origin: "https://evil.example" } }));
    expect(res.status).toBe(200);
  });

  it("public routes run without a local user, but still refuse a cross-origin mutation", async () => {
    viewer = null;
    const handler = route({ auth: "public" }, () => ({ ran: true }));
    expect((await handler(new NextRequest("http://app.test/api/x"))).status).toBe(200);
    expect((await handler(post({}, { origin: "https://evil.example" }))).status).toBe(403);
  });

  it("public routes answer 403 outside the desktop app and the test bypass", async () => {
    viewer = null;
    const handler = route({ auth: "public" }, () => ({ ran: true }));
    // Production-ish, no desktop guard and no e2e bypass: a bare `next dev`/`next start`.
    vi.stubEnv("NODE_ENV", "production");
    try {
      const res = await handler(new NextRequest("http://192.168.1.5:3000/api/local-data/export"));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "not available" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("issueNumberParams", () => {
  const parse = async (number: string) => {
    const GET = route({ auth: "viewer", params: issueNumberParams, invalid: "bad issue number" }, ({ params }) => ({ number: params.number, type: typeof params.number }));
    const res = await GET(new NextRequest(`http://app.test/api/issues/${encodeURIComponent(number)}`), { params: Promise.resolve({ number }) });
    return { status: res.status, body: await res.json() };
  };

  it("accepts a plain decimal number and hands it on as a number", async () => {
    expect(await parse("101")).toEqual({ status: 200, body: { number: 101, type: "number" } });
    expect(await parse("999999999")).toEqual({ status: 200, body: { number: 999999999, type: "number" } });
  });

  it("refuses anything Number() would silently reinterpret", async () => {
    for (const bad of ["0x10", "1e3", " 7 ", "007", "#7", "0", "-1", "1.5", "", "1234567890"]) {
      const { status, body } = await parse(bad);
      expect(status, bad).toBe(400);
      expect(body.error, bad).toBe("bad issue number");
    }
  });
});

describe("originAllowed()", () => {
  it("accepts the Host and X-Forwarded-Host hosts only", () => {
    const req = (origin: string, headers: Record<string, string> = {}) => new NextRequest("http://internal:3000/api/x", { method: "POST", headers: { origin, ...headers } });
    expect(originAllowed(req("https://deska.example", { "x-forwarded-host": "deska.example" }))).toBe(true);
    expect(originAllowed(req("https://deska.example"))).toBe(false);
    expect(originAllowed(req("https://other.example"))).toBe(false);
  });
});
