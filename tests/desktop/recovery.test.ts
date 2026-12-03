// SPEC §4.7: what main offers when the server could not open its database.
// One that is only open in another process must never be offered a restore or
// an empty start: both would move a healthy database aside.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ dialog }));

import { offerRecovery } from "@/desktop/recovery";

type Database = { ok: boolean; error: string | null; inUse: boolean };
let database: Database;
let backups: { name: string; createdAt: string }[];
let calls: { method: string; url: string; body: unknown }[];
let onRecover: (mode: string) => void;
let server: http.Server;
let origin: string;

beforeEach(async () => {
  calls = [];
  backups = [{ name: "deska-backup-2026-11-01T09-00-00Z-daily.json", createdAt: "2026-11-01T09:00:00.000Z" }];
  onRecover = () => {};
  dialog.showMessageBox.mockReset();
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { mode?: string }) : undefined;
      calls.push({ method: req.method!, url: req.url!, body });
      if (req.url === "/api/local-data/recover") onRecover(body?.mode ?? "");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.url === "/api/local-data/status" ? { database, backups: { items: backups } } : { ok: database.ok, restored: body?.mode === "restore" ? backups[0]!.name : null }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

const buttonsShown = () => dialog.showMessageBox.mock.calls.map(([options]) => (options as { buttons: string[] }).buttons);
const recoverModes = () => calls.filter((c) => c.url === "/api/local-data/recover").map((c) => (c.body as { mode: string }).mode);
const inUse = (): Database => ({ ok: false, error: "The database in /data/db is open in another process (pid 4242). Quit Deska there and try again.", inUse: true });

describe("the recovery dialog", () => {
  it("asks nothing when the database opened", async () => {
    database = { ok: true, error: null, inUse: false };
    const quit = vi.fn();
    await offerRecovery(origin, "secret", quit);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it("a database in use offers only Try again and Quit, and Quit changes nothing", async () => {
    database = inUse();
    dialog.showMessageBox.mockResolvedValue({ response: 1 });
    const quit = vi.fn();
    await offerRecovery(origin, "secret", quit);
    expect(buttonsShown()).toEqual([["Try again", "Quit"]]);
    expect((dialog.showMessageBox.mock.calls[0]![0] as { detail: string }).detail).toContain("pid 4242");
    expect(quit).toHaveBeenCalledWith(0);
    expect(recoverModes()).toEqual([]);
  });

  it("Try again asks the server to open it again, until it opens; the database is never replaced", async () => {
    database = inUse();
    let retries = 0;
    onRecover = () => {
      // The other process quits before the second try.
      if (++retries === 2) database = { ok: true, error: null, inUse: false };
    };
    dialog.showMessageBox.mockResolvedValue({ response: 0 });
    const quit = vi.fn();
    await offerRecovery(origin, "secret", quit);
    expect(buttonsShown()).toEqual([
      ["Try again", "Quit"],
      ["Try again", "Quit"],
    ]);
    expect(recoverModes()).toEqual(["retry", "retry"]);
    expect(quit).not.toHaveBeenCalled();
  });

  it("a damaged database still offers the restore", async () => {
    database = { ok: false, error: "Database could not open: PGlite failed to initialize", inUse: false };
    dialog.showMessageBox.mockResolvedValue({ response: 0 });
    await offerRecovery(origin, "secret", vi.fn());
    expect(buttonsShown()).toEqual([["Restore from latest backup", "Start empty", "Quit"]]);
    expect(recoverModes()).toEqual(["restore"]);
  });
});
