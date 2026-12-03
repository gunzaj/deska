// No test reaches the network (SPEC §0.2: GitHub is tested with mocks only).
//
// Every outbound connection in Node, `fetch` included, ends in
// `net.Socket.prototype.connect`. This setup file refuses the ones that leave
// the machine and fails the test that made them. Refusing alone is not enough:
// product code often survives an unreachable GitHub on purpose (a suggestion
// without comments, a panel without history), so the test would pass and the
// request would go unnoticed. Mocked requests (msw, injected clients) never get
// as far as a socket, and loopback stays open for the servers tests start.
import net from "node:net";
import { afterAll, afterEach } from "vitest";

type ConnectOptions = { host?: unknown; port?: unknown; path?: unknown };

/** Where a `connect()` call goes, or null for a Unix socket or pipe (always local). */
function destination(args: unknown[]): { host: string; port: string } | null {
  // `net.connect()` hands the prototype its already normalized `[options, callback]`.
  const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === "string") return null;
  if (typeof first === "number") return { host: typeof args[1] === "string" ? args[1] : "localhost", port: String(first) };
  if (first && typeof first === "object") {
    const options = first as ConnectOptions;
    if (typeof options.path === "string") return null;
    return { host: typeof options.host === "string" ? options.host : "localhost", port: String(options.port ?? "") };
  }
  return null;
}

function isLoopback(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  return name === "localhost" || name.endsWith(".localhost") || name === "::1" || /^(::ffff:)?127(\.\d{1,3}){3}$/.test(name);
}

const refused: string[] = [];
const connect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
  const to = destination(args);
  if (!to || isLoopback(to.host)) return Reflect.apply(connect, this, args) as net.Socket;
  const where = `${to.host}:${to.port}`;
  refused.push(where);
  // The caller sees an ordinary connection failure; the test fails in `afterEach`.
  const error = new Error(`Test tried to reach the network (${where}); mock the request instead.`);
  process.nextTick(() => this.destroy(error));
  return this;
} as typeof net.Socket.prototype.connect;

/** The refused destinations so far, forgotten once read (the guard's own test reads them). */
export function takeRefused(): string[] {
  return refused.splice(0);
}

function failOnRefused(): void {
  if (!refused.length) return;
  const hosts = [...new Set(takeRefused())].join(", ");
  throw new Error(`Unmocked network request to ${hosts}. Tests never leave the machine: mock it (msw or an injected client).`);
}

afterEach(failOnRefused);
// A request made outside a test (a `beforeAll`, or work a test left running).
afterAll(failOnRefused);
