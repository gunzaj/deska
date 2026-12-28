// SPEC §4.9: the two providers against test doubles. The `claude` child's
// arguments, environment and folder; the endpoint's request shape and its
// failure modes; the base-URL rule. Nothing real is called.
import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkClaudeCli, callClaude, claudeArgs, claudeCapabilities, claudeEnv, claudeLogin, NOT_SIGNED_IN } from "@/lib/ai/claude";
import { claudeLoginState, LOGIN_WARN_DAYS } from "@/lib/ai/claude-login";
import { callOpenAi, listModels } from "@/lib/ai/openai";
import { checkBaseUrl, isLocalNetworkHost } from "@/lib/ai/url";
import { aiSettingsBody, DEFAULT_AI_SETTINGS, parseAiSettings, withProvider } from "@/lib/ai/types";
import { claudeError, claudeOk, chatOk, fakeClaude, mockEndpoint, type FakeClaude, type MockEndpoint } from "./helpers";

const SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };

describe("AI settings (§4.9)", () => {
  it("keeps a known effort and drops an unknown one", () => {
    expect(parseAiSettings({ ...DEFAULT_AI_SETTINGS, effort: "xhigh" }).effort).toBe("xhigh");
    expect(parseAiSettings({ ...DEFAULT_AI_SETTINGS, effort: "turbo" }).effort).toBe("");
    expect(parseAiSettings({ ...DEFAULT_AI_SETTINGS, effort: 3 }).effort).toBe("");
    expect(parseAiSettings({ ...DEFAULT_AI_SETTINGS, transcribeApi: "local" }).transcribeApi).toBe("local");
    expect(parseAiSettings({ ...DEFAULT_AI_SETTINGS, transcribeApi: "nope" }).transcribeApi).toBe("openai");
    expect(parseAiSettings(undefined)).toEqual(DEFAULT_AI_SETTINGS);
  });
});

describe("base URL (§4.9)", () => {
  it("allows https anywhere and plain http only on this machine or the user's network", () => {
    expect(checkBaseUrl("https://models.example.test/v1/")).toEqual({ ok: true, url: "https://models.example.test/v1" });
    for (const ok of ["http://localhost:11434/v1", "http://127.0.0.1:8080/v1", "http://[::1]:8080/v1", "http://10.1.2.3/v1", "http://172.16.0.9/v1", "http://172.31.255.1/v1", "http://192.168.1.20:1234/v1", "http://studio.local:1234/v1"]) {
      expect(checkBaseUrl(ok).ok, ok).toBe(true);
    }
    for (const bad of ["http://models.example.test/v1", "http://8.8.8.8/v1", "http://172.32.0.1/v1", "http://192.169.0.1/v1", "http://10.0.0.1.example.test/v1", "http://localhost.example.test/v1", "ftp://localhost/v1", "not a url", ""]) {
      expect(checkBaseUrl(bad).ok, bad).toBe(false);
    }
  });

  it("refuses credentials in the URL and drops the query and fragment", () => {
    expect(checkBaseUrl("https://user:pass@localhost/v1").ok).toBe(false);
    expect(checkBaseUrl("https://models.example.test/v1?key=abc#x")).toEqual({ ok: true, url: "https://models.example.test/v1" });
    expect(isLocalNetworkHost("LOCALHOST")).toBe(true);
  });
});

describe("Claude Code provider", () => {
  let fake: FakeClaude;
  beforeEach(() => {
    fake = fakeClaude();
    process.env.DESKA_LOGIN_PATH = fake.path;
  });
  afterEach(() => {
    delete process.env.DESKA_LOGIN_PATH;
    fake.cleanup();
  });

  it("keeps a character whose bytes arrive in two chunks", async () => {
    // The CLI's answer in two writes, cut in the middle of a 3-byte character.
    const text = JSON.stringify(claudeOk({ ok: true, note: "Příliš žluťoučký kůň ✓" }));
    const bytes = Buffer.from(text, "utf8");
    const cut = bytes.indexOf(Buffer.from("✓", "utf8")) + 1;
    const { chmodSync, writeFileSync } = await import("node:fs");
    const file = `${fake.dir}/claude`;
    writeFileSync(
      file,
      `#!${process.execPath}
const out = Buffer.from(${JSON.stringify(bytes.toString("base64"))}, "base64");
process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(out.subarray(0, ${cut}), () => setTimeout(() => process.stdout.write(out.subarray(${cut}), () => process.exit(0)), 150));
});
`,
    );
    chmodSync(file, 0o755);
    const res = await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000 });
    expect(res).toMatchObject({ ok: true, output: { ok: true, note: "Příliš žluťoučký kůň ✓" } });
  });

  it("calls `claude -p` with the SPEC arguments, the prompt on stdin, and returns structured_output and cost", async () => {
    fake.reply({ ...claudeOk({ ok: true }, 0.037), duration_ms: 4_200, duration_api_ms: 3_100 });
    const res = await callClaude({ model: "sonnet", system: "SYSTEM TEXT", user: "USER TEXT", schema: SCHEMA, timeoutMs: 10_000 });
    expect(res).toEqual({ ok: true, output: { ok: true }, costUsd: 0.037, timings: { durationMs: 4_200, apiMs: 3_100 } });
    const [run] = fake.runs();
    expect(run!.args).toEqual(claudeArgs({ schema: SCHEMA, system: "SYSTEM TEXT", model: "sonnet" }));
    expect(run!.args).toEqual(["-p", "--output-format", "json", "--json-schema", JSON.stringify(SCHEMA), "--system-prompt", "SYSTEM TEXT", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--model", "sonnet"]);
    expect(run!.stdin).toBe("USER TEXT");
  });

  it("passes --effort only when one is set and this CLI has the flag", async () => {
    fake.reply(claudeOk({ ok: true }));
    expect(claudeArgs({ schema: SCHEMA, system: "s", model: "opus", effort: "high" })).toEqual([
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(SCHEMA),
      "--system-prompt",
      "s",
      "--tools",
      "",
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--no-session-persistence",
      "--model",
      "opus",
      "--effort",
      "high",
    ]);
    expect(claudeArgs({ schema: SCHEMA, system: "s", model: "opus" })).not.toContain("--effort");

    expect(await claudeCapabilities()).toEqual({ found: true, effort: true });
    await callClaude({ model: "sonnet", effort: "high", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000 });
    expect(fake.runs().at(-1)!.args.slice(-2)).toEqual(["--effort", "high"]);

    // An older CLI without --effort still passes Test connection; the stored
    // effort is left out of the call instead of failing on an unknown option.
    fake.withoutFlag("--effort");
    expect(await checkClaudeCli()).toMatchObject({ ok: true });
    expect(await claudeCapabilities()).toEqual({ found: true, effort: false });
    await callClaude({ model: "sonnet", effort: "high", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000 });
    expect(fake.runs().at(-1)!.args).not.toContain("--effort");
  });

  it("runs in an empty temp folder that is removed afterwards", async () => {
    await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000 });
    const cwd = fake.runs()[0]!.cwd;
    expect(cwd).toMatch(/deska-ai-/);
    expect(existsSync(cwd)).toBe(false);
  });

  it("gives the child no GitHub token and nothing of Deska's, in arguments or environment", async () => {
    const before = { ...process.env };
    Object.assign(process.env, { GITHUB_TOKEN: "ghp_fake_in_env", GH_TOKEN: "gho_fake_in_env", GH_ENTERPRISE_TOKEN: "x", DESKA_LAUNCH_SECRET: "launch-secret-value", DESKA_HOST: "127.0.0.1:1", ELECTRON_RUN_AS_NODE: "1", ANTHROPIC_API_KEY: "kept-for-claude" });
    try {
      await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000 });
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
      Object.assign(process.env, before);
    }
    const run = fake.runs()[0]!;
    const names = Object.keys(run.env);
    expect(names.filter((n) => /^(DESKA_|GITHUB_|GH_|ELECTRON_)/.test(n))).toEqual([]);
    expect(JSON.stringify(run)).not.toMatch(/fake_in_env|launch-secret-value/);
    // The user's own Claude settings still reach it, and PATH is the login-shell one.
    expect(run.env.ANTHROPIC_API_KEY).toBe("kept-for-claude");
    expect(run.env.PATH).toBe(fake.path);
    expect(claudeEnv({ GITHUB_TOKEN: "a", GH_HOST: "b", DESKA_X: "c", HOME: "/h", PORT: "1", NODE_ENV: "production" }, "/p")).toEqual({ HOME: "/h", PATH: "/p" });
  });

  it("tells apart: CLI missing, a required flag missing, not logged in, OK", async () => {
    process.env.DESKA_LOGIN_PATH = "/nonexistent-deska-dir";
    expect(await checkClaudeCli()).toMatchObject({ ok: false, code: "cli-missing" });
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 })).toMatchObject({ ok: false, code: "cli-missing" });

    process.env.DESKA_LOGIN_PATH = fake.path;
    fake.withoutFlag("--json-schema");
    const flag = await checkClaudeCli();
    expect(flag).toMatchObject({ ok: false, code: "cli-flag-missing" });
    expect((flag as { message: string }).message).toContain("--json-schema");

    fake.cleanup();
    fake = fakeClaude();
    process.env.DESKA_LOGIN_PATH = fake.path;
    fake.reply(claudeError("Not logged in · Please run /login"));
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 })).toMatchObject({ ok: false, code: "not-logged-in" });
    fake.reply(claudeOk({ ok: true }));
    expect(await checkClaudeCli()).toMatchObject({ ok: true });
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 })).toMatchObject({ ok: true });
  });

  it("reads an ended sign-in as not signed in and names `claude auth login`", async () => {
    // What Claude Code prints once a subscription sign-in has reached its limit.
    fake.reply(claudeError("Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again."));
    const res = await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 });
    expect(res).toEqual({ ok: false, code: "not-logged-in", message: NOT_SIGNED_IN });
    expect(NOT_SIGNED_IN).toContain("claude auth login");
  });

  it("reads the sign-in and its end from `claude auth status`, and only those two fields", async () => {
    // An older CLI without `auth`: nothing to say.
    expect(await claudeLogin()).toBeNull();
    fake.auth({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: "2027-01-06T15:57:57.424Z", email: "alice@example.com", orgName: "Acme" });
    expect(await claudeLogin()).toEqual({ loggedIn: true, expiresAt: "2027-01-06T15:57:57.424Z" });
    expect(fake.runs()).toEqual([]); // `auth status` is not a model call
    // Signed out, with a non-zero exit, still reads.
    fake.auth({ loggedIn: false, authMethod: "none", loginExpiresAt: null }, 1);
    expect(await claudeLogin()).toEqual({ loggedIn: false, expiresAt: null });
    fake.auth({ loggedIn: true, loginExpiresAt: "not a date" });
    expect(await claudeLogin()).toEqual({ loggedIn: true, expiresAt: null });
    fake.auth("not json");
    expect(await claudeLogin()).toBeNull();
    fake.auth({ authMethod: "claude.ai" });
    expect(await claudeLogin()).toBeNull();
    process.env.DESKA_LOGIN_PATH = "/nonexistent-deska-dir";
    expect(await claudeLogin()).toBeNull();
    // Seven CLI runs: slow when the whole suite runs at once.
  }, 30_000);

  it("times out, cancels, and reports unreadable output", async () => {
    fake.slow(5_000);
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 300 })).toMatchObject({ ok: false, code: "timeout" });
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 200);
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 10_000, signal: ctrl.signal })).toMatchObject({ ok: false, code: "cancelled" });
    fake.slow(0);
    fake.reply("this is not json");
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 })).toMatchObject({ ok: false });
    fake.reply({ type: "result", is_error: false, result: "text only" });
    expect(await callClaude({ model: "sonnet", system: "s", user: "u", schema: SCHEMA, timeoutMs: 5_000 })).toMatchObject({ ok: false, code: "invalid-output" });
  });
});

describe("Claude Code sign-in notice (§4.9)", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const inDays = (d: number) => new Date(now + d * 24 * 60 * 60 * 1000).toISOString();
  it("warns within a week of the end, and says signed out or ended once it has", () => {
    expect(claudeLoginState(null, now)).toBeNull();
    expect(claudeLoginState({ loggedIn: false, expiresAt: null }, now)).toBe("signed-out");
    expect(claudeLoginState({ loggedIn: false, expiresAt: inDays(20) }, now)).toBe("signed-out");
    expect(claudeLoginState({ loggedIn: true, expiresAt: null }, now)).toBe("ok");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(29) }, now)).toBe("ok");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(LOGIN_WARN_DAYS + 0.01) }, now)).toBe("ok");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(LOGIN_WARN_DAYS) }, now)).toBe("expiring");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(0.5) }, now)).toBe("expiring");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(0) }, now)).toBe("expired");
    expect(claudeLoginState({ loggedIn: true, expiresAt: inDays(-3) }, now)).toBe("expired");
  });
});

describe("OpenAI-compatible provider", () => {
  let ep: MockEndpoint;
  beforeEach(async () => void (ep = await mockEndpoint(["zeta", "alpha"])));
  afterEach(() => ep.close());
  const ask = (over: Partial<Parameters<typeof callOpenAi>[0]> = {}) => callOpenAi({ baseUrl: ep.url, key: null, model: "tiny-model", system: "SYS", user: "USR", schemaName: "my schema!", schema: SCHEMA, mode: "json_schema", timeoutMs: 5_000, ...over });

  it("posts chat/completions with a strict json_schema response format and the key as a bearer token", async () => {
    ep.handle(() => [200, chatOk({ ok: true })]);
    expect(await ask({ key: "test-key-123456" })).toEqual({ ok: true, output: { ok: true } });
    const req = ep.requests[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("/v1/chat/completions");
    expect(req.headers.authorization).toBe("Bearer test-key-123456");
    expect(JSON.parse(req.body)).toEqual({
      model: "tiny-model",
      messages: [
        { role: "system", content: "SYS" },
        { role: "user", content: "USR" },
      ],
      response_format: { type: "json_schema", json_schema: { name: "my_schema_", strict: true, schema: SCHEMA } },
    });
  });

  it("sends no Authorization header without a key, and asks for json_object when told to", async () => {
    await ask({ mode: "json_object" });
    expect(ep.requests[0]!.headers.authorization).toBeUndefined();
    expect(JSON.parse(ep.requests[0]!.body).response_format).toEqual({ type: "json_object" });
  });

  it("lists models from GET /models, sorted; a missing /models is an empty list, not an error", async () => {
    expect(await listModels(ep.url, null, 5_000)).toEqual({ ok: true, models: ["alpha", "zeta"] });
    ep.handle(() => [404, { error: { message: "not found" } }]);
    expect(await listModels(ep.url, null, 5_000)).toEqual({ ok: true, models: [] });
  });

  it("tells apart unreachable, 401, unknown model and a refused response format", async () => {
    const dead = await mockEndpoint();
    const deadUrl = dead.url;
    await dead.close();
    expect(await ask({ baseUrl: deadUrl })).toMatchObject({ ok: false, code: "unreachable" });
    expect(await listModels(deadUrl, null, 5_000)).toMatchObject({ ok: false, code: "unreachable" });

    ep.handle(() => [401, { error: { message: "Incorrect API key provided" } }]);
    expect(await ask()).toMatchObject({ ok: false, code: "unauthorized" });
    expect(await listModels(ep.url, null, 5_000)).toMatchObject({ ok: false, code: "unauthorized" });

    ep.handle(() => [404, { error: { message: "The model `nope` does not exist" } }]);
    expect(await ask({ model: "nope" })).toMatchObject({ ok: false, code: "unknown-model" });

    ep.handle(() => [400, { error: { message: "response_format.type json_schema is not supported" } }]);
    expect(await ask()).toMatchObject({ ok: false, schemaRefused: true });
  });

  it("refuses plain http to a public address and never follows a redirect", async () => {
    expect(await ask({ baseUrl: "http://models.example.test/v1" })).toMatchObject({ ok: false, code: "bad-url" });
    expect(await listModels("http://8.8.8.8/v1", null, 1_000)).toMatchObject({ ok: false, code: "bad-url" });
    ep.handle(() => [302, {}]);
    expect(await ask({ key: "test-key-123456" })).toMatchObject({ ok: false, code: "unreachable" });
  });

  it("strips a code fence and reports non-JSON answers as invalid output", async () => {
    ep.handle(() => [200, chatOk('```json\n{"ok": true}\n```')]);
    expect(await ask()).toEqual({ ok: true, output: { ok: true } });
    ep.handle(() => [200, chatOk("sure, here you go")]);
    expect(await ask()).toMatchObject({ ok: false, code: "invalid-output" });
  });

  it("times out", async () => {
    ep.handle(() => [0, {}]);
    expect(await ask({ timeoutMs: 200 })).toMatchObject({ ok: false, code: "timeout" });
  });
});

describe("choosing another provider in Settings", () => {
  const openai = { ...DEFAULT_AI_SETTINGS, provider: "openai" as const, baseUrl: "http://localhost:11434/v1", model: "tiny-model" };

  it("Off can always be saved, whatever the hidden fields were left as", () => {
    let d = withProvider(DEFAULT_AI_SETTINGS, "openai", DEFAULT_AI_SETTINGS);
    expect(d.model).toBe(""); // an endpoint's model has to be typed
    d = withProvider({ ...d, timeoutSec: 0 }, "off", DEFAULT_AI_SETTINGS);
    expect(aiSettingsBody.safeParse(d).success).toBe(true);
    expect(aiSettingsBody.safeParse(withProvider({ ...openai, model: "" }, "off", openai)).success).toBe(true);
  });

  it("back to the saved provider brings its saved model back", () => {
    const claude = withProvider(openai, "claude-code", openai);
    expect(claude.model).toBe("sonnet");
    expect(withProvider(claude, "openai", openai)).toEqual(openai);
    const saved = { ...DEFAULT_AI_SETTINGS, provider: "claude-code" as const, model: "opus" };
    expect(withProvider(withProvider(saved, "openai", saved), "claude-code", saved)).toEqual(saved);
  });

  it("a cleared transcription model is the default its placeholder shows", () => {
    expect(aiSettingsBody.parse({ ...DEFAULT_AI_SETTINGS, transcribeModel: " " }).transcribeModel).toBe("whisper-1");
    expect(aiSettingsBody.safeParse({ ...DEFAULT_AI_SETTINGS, transcribeModel: "two words" }).success).toBe(false);
  });
});
