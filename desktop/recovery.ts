// Local data safety (SPEC §4.7): when the database will not open, ask once
// whether to restore the latest backup, start empty, or quit. Main is the one
// client with the launch secret, so the server's own API is called from here.
import http from "node:http";
import { dialog } from "electron";

const LAUNCH_COOKIE = "deska_launch"; // lib/desktop/guard.ts

type DbStatus = { database: { ok: boolean; error: string | null; inUse?: boolean }; backups: { items: { name: string; createdAt: string }[] } };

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
 * The database is open in another process (db/lock.ts). Nothing is wrong with
 * it, so the only choices are to try again or quit: restoring or starting
 * empty here would move a healthy database aside. True for "Try again".
 */
async function askInUse(error: string | null): Promise<boolean> {
  const buttons = ["Try again", "Quit"];
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "Deska",
    message: "Deska's database is in use.",
    detail: [error ?? "", "Another Deska process has the database open (a second copy of Deska, or a sync running in a terminal). Quit it, then try again.", "Your data was not changed."].filter(Boolean).join("\n\n"),
    buttons,
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return buttons[response] === "Try again";
}

/**
 * Runs the recovery dialog when the server reports a database it could not
 * open. A damaged one can be restored or replaced (it is kept aside); one that
 * is only in use can be tried again, nothing else. Choosing Quit exits through
 * `quit`.
 */
export async function offerRecovery(origin: string, secret: string, quit: (code: number) => void): Promise<void> {
  let status = await localApi<DbStatus>(origin, secret, "GET", "/api/local-data/status");
  while (!status.database.ok && status.database.inUse) {
    if (!(await askInUse(status.database.error))) {
      quit(0);
      return;
    }
    await localApi(origin, secret, "POST", "/api/local-data/recover", { mode: "retry" });
    status = await localApi<DbStatus>(origin, secret, "GET", "/api/local-data/status");
  }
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
