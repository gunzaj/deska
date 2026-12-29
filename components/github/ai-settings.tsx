"use client";

// Settings → AI (SPEC §4.9): provider, model, effort, endpoint, API key,
// timeout, extra instructions, what each feature sends, and Test connection. Off
// by default; nothing leaves the Mac until the chosen provider passes the test.
import { problemText, requestProblem } from "@/lib/client/problem";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AiKeyStatus } from "../../desktop/bridge";
import { claudeLoginState, type ClaudeLogin } from "@/lib/ai/claude-login";
import {
  AI_EFFORTS,
  AI_PROVIDERS,
  CLAUDE_MODELS,
  DEFAULT_AI_SETTINGS,
  DEFAULT_LOCAL_TRANSCRIBE_URL,
  MAX_EXTRA_INSTRUCTIONS,
  MAX_TIMEOUT_SEC,
  MIN_TIMEOUT_SEC,
  TRANSCRIBE_APIS,
  withProvider,
  type AiEffort,
  type AiProvider,
  type AiSettings,
  type TestResult,
  type TranscribeApi,
} from "@/lib/ai/types";

type View = {
  settings: AiSettings;
  hasKey: boolean;
  hasTranscribeKey: boolean;
  verified: boolean;
  claude: { found: boolean; effort: boolean; login: ClaudeLogin | null };
  features: { id: string; name: string; sends: string; milestone: string }[];
  neverSent: string;
  destinations: Record<"claude-code" | "openai", string>;
};

/** A sign-in end date, as in "6 January 2027". */
const loginDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** The Claude Code CLI's sign-in (SPEC §4.9): signed out, ended, ending within a week, or fine. */
function ClaudeLoginNotice({ login }: { login: ClaudeLogin | null }) {
  const state = claudeLoginState(login);
  if (!login || !state) return null;
  const renew = <code className="font-mono">claude auth login</code>;
  if (state === "ok")
    return (
      <p className="text-dxs text-faint" data-claude-login="ok">
        {login.expiresAt ? `Claude Code is signed in until ${loginDate(login.expiresAt)}.` : "Claude Code is signed in."}
      </p>
    );
  const critical = state !== "expiring";
  return (
    <p role={critical ? "alert" : "status"} className={`text-dsm font-medium ${critical ? "text-critical" : "text-warning"}`} data-claude-login={state}>
      {state === "signed-out" && <>Claude Code is not signed in. Run {renew} in a terminal, then Test connection.</>}
      {state === "expired" && login.expiresAt && <>Claude Code&rsquo;s sign-in ended on {loginDate(login.expiresAt)}. Run {renew} in a terminal, then Test connection.</>}
      {state === "expiring" && login.expiresAt && <>Claude Code&rsquo;s sign-in ends on {loginDate(login.expiresAt)}, and AI assist stops working then. Run {renew} in a terminal before that to renew it.</>}
    </p>
  );
}

const PROVIDER_LABEL: Record<AiProvider, string> = { off: "Off", "claude-code": "Claude Code (your own Claude login)", openai: "OpenAI-compatible endpoint" };
const TRANSCRIBE_LABEL: Record<TranscribeApi, string> = { openai: "OpenAI-compatible endpoint", local: "Local dictation app" };
const field = fieldClass("lg");
import { AI_READY_EVENT } from "../ai/use-ai-ready";
import { buttonClass, fieldClass } from "../ui/button";
const button = buttonClass("outline", "md");
const CUSTOM = "__custom";

async function call(url: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: body === undefined && !url.endsWith("/test") ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : requestProblem(res.status));
  return out;
}

export function AiSettingsSection() {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [models, setModels] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  // "Custom…" was picked for the model; a saved model that the list lacks is
  // still shown as a normal, selected option.
  const [customModel, setCustomModel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [keyStatus, setKeyStatus] = useState<AiKeyStatus | null>(null);
  const [transcribeKeyInput, setTranscribeKeyInput] = useState("");
  const [transcribeKeyStatus, setTranscribeKeyStatus] = useState<AiKeyStatus | null>(null);
  // The keys are entered through the desktop shell's bridge, never over HTTP (SPEC §2.3).
  const bridge = typeof window === "undefined" ? undefined : window.deska?.aiKey;
  const transcribeBridge = typeof window === "undefined" ? undefined : window.deska?.transcribeKey;

  const loaded = useRef(false);

  // The endpoint's models (item 5), loaded as soon as Settings opens rather than
  // only after Test connection. It reads the saved settings, so it runs after a
  // save (and on open), not on every keystroke in the Base URL field.
  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const r = (await call("/api/ai/models")) as unknown as { models?: string[]; error?: string | null };
      setModels(Array.isArray(r.models) ? r.models : []);
      setModelsError(typeof r.error === "string" ? r.error : null);
    } catch (e) {
      setModels([]);
      setModelsError(problemText(e));
    } finally {
      setModelsLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const v = (await call("/api/ai/settings")) as unknown as View;
      setView(v);
      // The first load fills the form. A later one (after Test connection) must
      // not overwrite a provider the user picked while it was still arriving.
      if (!loaded.current) {
        loaded.current = true;
        setDraft(v.settings);
      }
      if (v.settings.provider === "openai") void loadModels();
      else setModels([]);
    } catch (e) {
      setMessage({ kind: "error", text: problemText(e) });
    }
    setKeyStatus((await bridge?.status().catch(() => null)) ?? null);
    setTranscribeKeyStatus((await transcribeBridge?.status().catch(() => null)) ?? null);
  }, [bridge, loadModels, transcribeBridge]);
  useEffect(() => void load(), [load]);

  const dirty = !!view && JSON.stringify(view.settings) !== JSON.stringify(draft);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ kind: "ok", text });
    } catch (e) {
      setMessage({ kind: "error", text: problemText(e) });
    } finally {
      setBusy(false);
    }
  }

  const save = async () => {
    const sent = draft;
    const v = (await call("/api/ai/settings", sent)) as unknown as View;
    setView(v);
    window.dispatchEvent(new CustomEvent(AI_READY_EVENT));
    // The answer waits for the CLI: what was typed meanwhile stays, unsaved.
    setDraft((d) => (d === sent ? v.settings : d));
    setCustomModel(false);
    if (v.settings.provider === "openai") void loadModels();
    return v;
  };

  function pickProvider(provider: AiProvider) {
    if (!view) return;
    setDraft((d) => withProvider(d, provider, view.settings));
    setModels([]);
    setModelsError(null);
    setCustomModel(false);
    if (provider === "openai" && view.settings.provider === "openai") void loadModels();
  }

  function pickTranscribeApi(api: TranscribeApi) {
    setDraft((d) => ({
      ...d,
      transcribeApi: api,
      // The local app's server has a usual port; fill it once so the field is
      // not empty. A URL the user already typed is kept.
      transcribeLocalUrl: api === "local" && !d.transcribeLocalUrl ? DEFAULT_LOCAL_TRANSCRIBE_URL : d.transcribeLocalUrl,
    }));
    setMessage(null);
  }

  async function checkTranscribe() {
    await run(async () => {
      const r = (await call("/api/ai/transcribe/check", { baseUrl: draft.transcribeLocalUrl })) as { version?: string | null };
      return r.version ? `Local dictation server is running (version ${r.version}).` : "Local dictation server is running.";
    });
  }

  async function test() {
    await run(async () => {
      if (dirty) await save();
      const r = (await call("/api/ai/test")) as unknown as TestResult;
      window.dispatchEvent(new CustomEvent(AI_READY_EVENT));
      if (r.ok && r.models) setModels(r.models);
      await load();
      if (!r.ok) throw new Error(r.message);
      return r.message;
    });
  }

  async function keyAction(action: "set" | "clear") {
    if (!bridge) return;
    await run(async () => {
      setKeyStatus(action === "set" ? await bridge.set(keyInput) : await bridge.clear());
      setKeyInput("");
      await load();
      return action === "set" ? "Key saved in the keychain. Run Test connection." : "Key removed.";
    });
  }

  async function transcribeKeyAction(action: "set" | "clear") {
    if (!transcribeBridge) return;
    await run(async () => {
      setTranscribeKeyStatus(action === "set" ? await transcribeBridge.set(transcribeKeyInput) : await transcribeBridge.clear());
      setTranscribeKeyInput("");
      await load();
      return action === "set" ? "Transcription key saved in the keychain." : "Transcription key removed.";
    });
  }

  const provider = draft.provider;
  const isClaude = provider === "claude-code";
  const savedModel = view?.settings.provider === provider ? view.settings.model : "";
  const listed = isClaude ? [...CLAUDE_MODELS] : models;
  // A saved model the list does not offer stays selectable (item 5): an endpoint
  // with no /models still shows what is stored.
  const options = Array.from(new Set([...listed, ...(savedModel && !listed.includes(savedModel) ? [savedModel] : [])]));
  const custom = customModel || !draft.model || !options.includes(draft.model);
  return (
    <section id="ai" aria-labelledby="ai-settings" className="space-y-5">
      <h2 id="ai-settings" className="text-dmd font-semibold">
        AI assist
      </h2>
      <p className="text-dsm text-muted">
        Optional help with triage and tasks. It only suggests; you decide. It is off until you choose a provider and it passes Test connection, and it runs only when you ask.
      </p>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-dsm font-medium ${message.kind === "error" ? "text-critical" : ""}`} data-ai-message>
          {message.text}
        </p>
      )}

      <div data-setting="ai-provider" className="space-y-1.5">
        <label htmlFor="ai-provider" className="block text-dsm font-medium">
          Provider
        </label>
        <select id="ai-provider" value={provider} disabled={!view} onChange={(e) => pickProvider(e.target.value as AiProvider)} className={`${field} w-full max-w-sm`}>
          {AI_PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {PROVIDER_LABEL[p]}
            </option>
          ))}
        </select>
        {provider !== "off" && view && <p className="text-dxs text-faint">{view.destinations[provider]}</p>}
        {isClaude && <p className="text-dxs text-faint">Needs the Claude Code CLI (claude) installed and signed in; the Claude desktop app alone is not enough. Deska stores no Anthropic key.</p>}
        {isClaude && view?.settings.provider === "claude-code" && <ClaudeLoginNotice login={view.claude.login} />}
      </div>

      {provider !== "off" && (
        <>
          {provider === "openai" && (
            <div data-setting="ai-base-url" className="space-y-1.5">
              <label htmlFor="ai-base-url" className="block text-dsm font-medium">
                Base URL
              </label>
              <input id="ai-base-url" value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="http://localhost:11434/v1" spellCheck={false} autoCapitalize="off" className={`${field} w-full font-mono`} />
              <p className="text-dxs text-faint">https for any host; plain http only for this machine and your own network.</p>
            </div>
          )}

          <div data-setting="ai-model" className="space-y-1.5">
            <label htmlFor="ai-model" className="block text-dsm font-medium">
              Model
            </label>
            <select
              id="ai-model"
              value={custom ? CUSTOM : draft.model}
              disabled={!view}
              onChange={(e) => {
                const v = e.target.value;
                if (v === CUSTOM) {
                  setCustomModel(true);
                  return;
                }
                setCustomModel(false);
                setDraft({ ...draft, model: v });
              }}
              className={`${field} w-full max-w-sm font-mono`}
            >
              {options.map((m) => (
                <option key={m} value={m}>
                  {m === savedModel && !listed.includes(m) ? `${m} (saved)` : m}
                </option>
              ))}
              <option value={CUSTOM}>Custom…</option>
            </select>
            {custom && (
              <input
                aria-label="Model name"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value.trim() })}
                spellCheck={false}
                autoCapitalize="off"
                placeholder={isClaude ? "claude-sonnet-5-5" : "model name"}
                className={`${field} w-full max-w-sm font-mono`}
              />
            )}
            {isClaude ? (
              <p className="text-dxs text-faint">sonnet, opus and haiku are aliases the CLI resolves to the current model of that kind. A custom name is passed as it is.</p>
            ) : modelsLoading ? (
              <p className="text-dxs text-faint">Loading the endpoint's model list…</p>
            ) : modelsError ? (
              <p className="text-dxs text-faint">Could not list models: {modelsError} You can still type one.</p>
            ) : models.length > 0 ? (
              <p className="text-dxs text-faint">{models.length} models listed by the endpoint. You can also type one.</p>
            ) : (
              <p className="text-dxs text-faint">The endpoint lists no models. Type the model name.</p>
            )}
          </div>

          {isClaude ? (
            view && !view.claude.found ? (
              <p className="text-dxs text-faint">Claude Code is not installed, so there is no effort to choose. Install it, then test the connection.</p>
            ) : view?.claude.effort ? (
              <div data-setting="ai-effort" className="space-y-1.5">
                <label htmlFor="ai-effort" className="block text-dsm font-medium">
                  Effort
                </label>
                <select id="ai-effort" value={draft.effort} onChange={(e) => setDraft({ ...draft, effort: e.target.value as AiEffort })} className={`${field} w-40`}>
                  {AI_EFFORTS.map((e) => (
                    <option key={e || "default"} value={e}>
                      {e || "Default"}
                    </option>
                  ))}
                </select>
                <p className="text-dxs text-faint">Passed to Claude Code as --effort. Default lets the CLI decide.</p>
              </div>
            ) : (
              view && <p className="text-dxs text-faint">This Claude Code version has no --effort option. Update Claude Code to choose an effort.</p>
            )
          ) : (
            <p className="text-dxs text-faint">Effort is not available for this provider.</p>
          )}

          {provider === "openai" && (
            <div data-setting="ai-key" className="space-y-1.5" data-ai-key>
              <label htmlFor="ai-key" className="block text-dsm font-medium">
                API key (optional)
              </label>
              {bridge ? (
                <>
                  <div className="flex max-w-md gap-2">
                    <input id="ai-key" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder={keyStatus?.stored ? "A key is saved" : "none"} className={`${field} flex-1 font-mono`} />
                    <button type="button" disabled={busy || !keyInput.trim()} onClick={() => void keyAction("set")} className={button}>
                      Save Key
                    </button>
                    {keyStatus?.stored && (
                      <button type="button" disabled={busy} onClick={() => void keyAction("clear")} className={button}>
                        Remove Key
                      </button>
                    )}
                  </div>
                  <p className="text-dxs text-faint">Stored encrypted with your macOS keychain. It goes only to this endpoint.</p>
                </>
              ) : (
                <p className="text-dsm text-muted">API keys can be entered in the desktop app only.</p>
              )}
            </div>
          )}

          <div data-setting="ai-timeout" className="space-y-1.5">
            <label htmlFor="ai-timeout" className="block text-dsm font-medium">
              Timeout (seconds)
            </label>
            <input id="ai-timeout" type="number" min={MIN_TIMEOUT_SEC} max={MAX_TIMEOUT_SEC} value={draft.timeoutSec} onChange={(e) => setDraft({ ...draft, timeoutSec: Number(e.target.value) })} className={`${field} w-28`} />
          </div>

          <div data-setting="ai-extra" className="space-y-1.5">
            <label htmlFor="ai-extra" className="block text-dsm font-medium">
              Extra instructions
            </label>
            <textarea
              id="ai-extra"
              value={draft.extraInstructions}
              maxLength={MAX_EXTRA_INSTRUCTIONS}
              onChange={(e) => setDraft({ ...draft, extraInstructions: e.target.value })}
              rows={3}
              placeholder="Team conventions, what your labels mean…"
              className="w-full rounded-md border border-line bg-field p-2.5 text-dsm outline-none hover:border-line-field focus:border-focus"
            />
            <p className="text-dxs text-faint">Added to every prompt.</p>
          </div>

        </>
      )}

      <div data-setting="ai-transcription" className="space-y-3 border-t border-line-soft pt-4" data-ai-transcription>
        <h3 className="text-dsm font-semibold">Transcription (Ramble)</h3>
        <p className="text-dsm text-muted">
          A voice note is turned into text here, then the provider above turns the text into tasks.
          {draft.transcribeApi === "local"
            ? " The local dictation app transcribes it on this Mac with the model you selected there."
            : ` Leave the base URL empty to use the OpenAI-compatible chat endpoint${provider === "openai" && draft.baseUrl ? ` (${draft.baseUrl})` : ""}. Claude Code has no audio input, so set an endpoint here.`}
        </p>
        <div className="space-y-1.5">
          <label htmlFor="ai-transcribe-api" className="block text-dsm font-medium">
            Transcription source
          </label>
          <select
            id="ai-transcribe-api"
            aria-label="Transcription source"
            value={draft.transcribeApi}
            onChange={(e) => pickTranscribeApi(e.target.value as TranscribeApi)}
            className={`${field} w-full max-w-sm`}
          >
            {TRANSCRIBE_APIS.map((api) => (
              <option key={api} value={api}>
                {TRANSCRIBE_LABEL[api]}
              </option>
            ))}
          </select>
        </div>

        {draft.transcribeApi === "openai" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-dsm font-medium">
                Transcription base URL
                <input
                  id="ai-transcribe-url"
                  aria-label="Transcription base URL"
                  value={draft.transcribeBaseUrl}
                  onChange={(e) => setDraft({ ...draft, transcribeBaseUrl: e.target.value })}
                  placeholder={provider === "openai" && draft.baseUrl ? draft.baseUrl : "https://api.example.test/v1"}
                  spellCheck={false}
                  autoCapitalize="off"
                  className={`mt-1 ${field} w-full font-mono`}
                />
              </label>
              <label className="block text-dsm font-medium">
                Transcription model
                <input
                  id="ai-transcribe-model"
                  aria-label="Transcription model"
                  value={draft.transcribeModel}
                  onChange={(e) => setDraft({ ...draft, transcribeModel: e.target.value.trim() })}
                  placeholder="whisper-1"
                  spellCheck={false}
                  autoCapitalize="off"
                  className={`mt-1 ${field} w-full font-mono`}
                />
              </label>
            </div>
            <div className="space-y-1.5" data-ai-transcribe-key>
              <label htmlFor="ai-transcribe-key" className="block text-dsm font-medium">
                Transcription API key (optional)
              </label>
              {transcribeBridge ? (
                <>
                  <div className="flex max-w-md gap-2">
                    <input
                      id="ai-transcribe-key"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      autoCapitalize="off"
                      value={transcribeKeyInput}
                      onChange={(e) => setTranscribeKeyInput(e.target.value)}
                      placeholder={transcribeKeyStatus?.stored ? "A key is saved" : "none"}
                      className={`${field} flex-1 font-mono`}
                    />
                    <button type="button" disabled={busy || !transcribeKeyInput.trim()} onClick={() => void transcribeKeyAction("set")} className={button}>
                      Save Key
                    </button>
                    {transcribeKeyStatus?.stored && (
                      <button type="button" disabled={busy} onClick={() => void transcribeKeyAction("clear")} className={button}>
                        Remove Key
                      </button>
                    )}
                  </div>
                  <p className="text-dxs text-faint">Stored encrypted with your macOS keychain. It goes only to this endpoint.</p>
                </>
              ) : (
                <p className="text-dsm text-muted">Keys can be entered in the desktop app only.</p>
              )}
            </div>
          </>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="ai-transcribe-local-url" className="block text-dsm font-medium">
              Local server URL
            </label>
            <div className="flex max-w-md gap-2">
              <input
                id="ai-transcribe-local-url"
                aria-label="Local transcription server URL"
                value={draft.transcribeLocalUrl}
                onChange={(e) => setDraft({ ...draft, transcribeLocalUrl: e.target.value })}
                placeholder={DEFAULT_LOCAL_TRANSCRIBE_URL}
                spellCheck={false}
                autoCapitalize="off"
                className={`${field} flex-1 font-mono`}
              />
              <button type="button" disabled={busy} onClick={() => void checkTranscribe()} className={button} data-ai-transcribe-check>
                {busy ? "Working…" : "Check Server"}
              </button>
            </div>
            <p className="text-dxs text-faint">
              Start the dictation app and turn on its local server. Deska sends the recording only to this Mac; no key is needed and the model is not copied.
            </p>
          </div>
        )}
      </div>

      <div data-setting="ai-test" className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !dirty} onClick={() => void run(async () => (await save(), provider === "off" ? "Saved. AI assist is off." : "Saved. Run Test connection."))} className={button}>
          Save
        </button>
        {provider !== "off" && (
          <>
            <button type="button" disabled={busy} onClick={() => void test()} className={button} data-ai-test>
              {busy ? "Working…" : "Test Connection"}
            </button>
            <span className="text-dsm text-muted" data-ai-verified>
              {view?.verified && !dirty ? "Tested. AI assist is on." : "Not tested. Nothing is sent until the test passes."}
            </span>
          </>
        )}
      </div>

      {view && (
        <div data-setting="ai-sends" className="space-y-2" data-ai-sends>
          <h3 className="text-dsm font-semibold">What is sent, per feature</h3>
          <ul className="space-y-1.5 text-dsm text-muted">
            {view.features.map((f) => (
              <li key={f.id}>
                <strong className="text-fg">{f.name}:</strong> {f.sends}
              </li>
            ))}
          </ul>
          <p className="text-dsm text-muted">Never sent: {view.neverSent}</p>
          <p className="text-dxs text-faint">The model gets no tools, no files and no network from Deska. Its answers are shown as text; nothing is applied without you accepting it.</p>
        </div>
      )}
    </section>
  );
}
