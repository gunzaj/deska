// Local data safety (SPEC §4.7): when the database will not open, ask once
// whether to restore the latest backup, start empty, or quit. Main is the one
// client with the launch secret, so the server's own API is called from here.
import http from "node:http";
import { dialog } from "electron";

const LAUNCH_COOKIE = "deska_launch"; // lib/desktop/guard.ts

type DbStatus = { database: { ok: boolean; error: string | null }; backups: { items: { name: string; createdAt: string }[] } };

/** A call to the local server's own API, with the launch secret. */
export function localApi<T>(origin: string, secret: string, method: "GET" | "POST" | "PATCH", pathname: string, body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      new URL(pathname, origin),
      { method, headers: { cookie: `${LAUNCH_COOKIE}=${secret}`, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) }, timeout: 120_000 },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            /* not JSON */
          }
          if ((res.statusCode ?? 500) >= 400) reject(new Error((parsed as { error?: string } | null)?.error ?? `request failed (${res.statusCode})`));
          else resolve(parsed as T);
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.end(payload);
  });
}

/**
 * Runs the recovery dialog when the server reports a damaged database. The
 * damaged file is kept; choosing Quit exits through `quit`.
 */
export async function offerRecovery(origin: string, secret: string, quit: (code: number) => void): Promise<void> {
  const status = await localApi<DbStatus>(origin, secret, "GET", "/api/local-data/status");
  if (status.database.ok) return;
  const latest = status.backups.items[0];
  const buttons = latest ? ["Restore from latest backup", "Start empty", "Quit"] : ["Start empty", "Quit"];
  const detail = [
    status.database.error ? `Error: ${status.database.error}` : "",
    latest ? `The latest backup is from ${new Date(latest.createdAt).toLocaleString()}.` : "There is no backup to restore.",
    "The damaged database is kept next to the new one; nothing is deleted.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "Deska",
    message: "Deska could not open its database.",
    detail,
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1,
    noLink: true,
  });
  const choice = buttons[response];
  if (choice === "Quit") {
    quit(0);
    return;
  }
  const result = await localApi<{ restored: string | null }>(origin, secret, "POST", "/api/local-data/recover", { mode: choice === "Start empty" ? "fresh" : "restore" });
  if (choice !== "Start empty" && !result.restored) {
    await dialog.showMessageBox({ type: "warning", title: "Deska", message: "No backup could be restored.", detail: "Deska started with an empty database. The damaged one was kept." });
  }
}
