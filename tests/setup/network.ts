// No test reaches the network (SPEC §0.2: GitHub is tested with mocks only).
//
// tests/setup/network-guard.mjs refuses what would leave the machine: a socket
// to another host (`fetch` included), a DNS lookup, a UDP datagram, a real
// network client such as `claude` or `gh`. Refusing alone is not enough:
// product code often survives an unreachable GitHub on purpose (a suggestion
// without comments, a panel without history), so the test would pass and the
// request would go unnoticed. This file fails the test that made it. Mocked
// requests (msw, injected clients) never get as far as a socket, and loopback
// stays open for the servers tests start.
//
// Node processes a test starts load the same guard (NODE_OPTIONS) and write
// their refusals to a file this process reads after every test.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach } from "vitest";
import { install } from "./network-guard.mjs";

export { isLocal } from "./network-guard.mjs";

const refused: string[] = [];
install((where) => refused.push(where));

const logDir = mkdtempSync(path.join(os.tmpdir(), "deska-net-guard-"));
const childLog = path.join(logDir, "refused.log");
writeFileSync(childLog, "");
process.env.TEST_NET_GUARD_LOG = childLog;
const childGuard = `--import=${pathToFileURL(path.join(import.meta.dirname, "network-child.mjs")).href}`;
if (!process.env.NODE_OPTIONS?.includes(childGuard)) process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, childGuard].filter(Boolean).join(" ");

/** What the children refused since the last read. */
function childRefusals(): string[] {
  let text = "";
  try {
    text = readFileSync(childLog, "utf8");
    writeFileSync(childLog, "");
  } catch {
    return [];
  }
  return text.split("\n").filter(Boolean);
}

/** The refused destinations so far, this process's and its children's, forgotten once read (the guard's own test reads them). */
export function takeRefused(): string[] {
  return [...refused.splice(0), ...childRefusals()];
}

function failOnRefused(): void {
  const all = takeRefused();
  if (!all.length) return;
  const hosts = [...new Set(all)].join(", ");
  throw new Error(`Unmocked network request to ${hosts}. Tests never leave the machine: mock it (msw or an injected client).`);
}

afterEach(failOnRefused);
// A request made outside a test (a `beforeAll`, or work a test left running).
afterAll(() => {
  try {
    failOnRefused();
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});
