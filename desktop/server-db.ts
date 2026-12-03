// The server's open database, closed from the server entry on quit. The entry
// is compiled apart from db/, so it reaches the instance db/index.ts keeps on
// `globalThis` and calls its `close` (`closeDb`): PGlite flushes its files and
// the directory's pid lockfile (db/lock.ts) is removed.
const DB = Symbol.for("deska.db");

type OpenDb = { close(): Promise<void> };

/** Close the database this process opened, if any. */
export async function closeServerDb(): Promise<void> {
  await (globalThis as Record<symbol, OpenDb | undefined>)[DB]?.close();
}
