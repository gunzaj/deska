// The network guard itself (tests/setup/network.ts installs it in the test
// processes; tests/setup/network-child.mjs in every Node process they start).
// Plain JavaScript, so a child loads it with `--import` and no TypeScript.
//
// A test may reach this machine only. Refused, and reported through `onRefused`:
//   - a socket to another host (`fetch`, `http`, `https`, `net`: all end in
//     `net.Socket.prototype.connect`),
//   - a DNS lookup or query for any name that isn't local (the question alone
//     leaves the machine),
//   - a UDP datagram to another host,
//   - starting a real network client (`claude`, `gh`, `curl`, …). A test's own
//     stand-in on a PATH of its own (in the temp folder, or under tests/) runs.
import childProcess from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import { existsSync, realpathSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";

/**
 * Whether `host` is this machine: a loopback name or address in any spelling,
 * or the "any" address a server listening on every interface reports.
 * @param {string} host
 */
export function isLocal(host) {
  let name = String(host).trim().toLowerCase().replace(/\.$/, "");
  if (name.startsWith("[") && name.endsWith("]")) name = name.slice(1, -1);
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (net.isIPv4(name)) return name.startsWith("127.") || name === "0.0.0.0";
  if (net.isIPv6(name)) {
    // One spelling for every way of writing it ("0:0:0:0:0:0:0:1" is "::1").
    const short = new URL(`http://[${name.split("%")[0]}]`).hostname.slice(1, -1);
    if (short === "::1" || short === "::") return true;
    // IPv4 inside IPv6: "::ffff:127.0.0.1" comes out as "::ffff:7f00:1".
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(short);
    if (mapped) return parseInt(mapped[1], 16) >> 8 === 127 || (parseInt(mapped[1], 16) === 0 && parseInt(mapped[2], 16) === 0);
  }
  return false;
}

/** Where a `connect()` call goes, or null for a Unix socket or pipe (always local). */
function destination(args) {
  // `net.connect()` hands the prototype its already normalized `[options, callback]`.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === "string") return null;
  if (typeof first === "number") return { host: typeof args[1] === "string" ? args[1] : "localhost", port: String(first) };
  if (first && typeof first === "object") {
    if (typeof first.path === "string") return null;
    return { host: typeof first.host === "string" ? first.host : "localhost", port: String(first.port ?? "") };
  }
  return null;
}

/** Programs that talk to the network whatever they are asked to do. */
const NETWORK_CLIENTS = new Set(["claude", "gh", "curl", "wget", "ssh", "scp", "nc", "ncat", "telnet", "ftp", "openai"]);

const here = path.dirname(new URL(import.meta.url).pathname);
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** Folders a test's stand-in programs live in. */
const STAND_INS = [real(os.tmpdir()), real(path.resolve(here, ".."))];

/** The file `command` runs, looked up on `PATH` as the system would; null when there is none. */
function onPath(command, PATH) {
  if (command.includes("/")) return existsSync(command) ? command : null;
  for (const dir of (PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const file = path.join(dir, command);
    try {
      if (statSync(file).isFile()) return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** PATH from a spawn's environment: an object, or the `KEY=value` pairs the prototype gets. */
function pathOf(env) {
  if (Array.isArray(env)) return env.find((e) => e.startsWith("PATH="))?.slice(5);
  if (env && typeof env === "object") return env.PATH;
  return process.env.PATH;
}

/** The program a command line starts: the file itself, or the first word a shell (`sh -c "…"`) runs. */
function program(file, args) {
  const base = path.basename(String(file));
  if ((base === "sh" || base === "bash" || base === "zsh") && args) {
    const at = args.indexOf("-c");
    if (at >= 0 && typeof args[at + 1] === "string") return args[at + 1].trim().split(/\s+/)[0] ?? "";
  }
  return String(file);
}

/** The network client `file` would start outside a test's stand-ins, or null when it is fine to run. */
function refusedProgram(file, args, env) {
  const cmd = program(file, args);
  if (!NETWORK_CLIENTS.has(path.basename(cmd))) return null;
  const found = onPath(cmd, pathOf(env));
  if (found === null) return null; // not installed: it fails on its own
  const at = real(found);
  return STAND_INS.some((dir) => at === dir || at.startsWith(dir + path.sep)) ? null : at;
}

const DENIED = [process.execPath, ["-e", "process.stderr.write('refused by the test network guard\\n'); process.exit(127)"]];

let installed = false;

/**
 * Patch this process. `onRefused` gets a short note of each refusal.
 * @param {(where: string) => void} onRefused
 */
export function install(onRefused) {
  if (installed) return;
  installed = true;

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const to = destination(args);
    if (!to || isLocal(to.host)) return Reflect.apply(connect, this, args);
    const where = `${to.host}:${to.port}`;
    onRefused(where);
    // The caller sees an ordinary connection failure; the test fails when it ends.
    const error = new Error(`Test tried to reach the network (${where}); mock the request instead.`);
    process.nextTick(() => this.destroy(error));
    return this;
  };

  const dnsError = (name) => Object.assign(new Error(`Test tried to look up ${name} (DNS leaves the machine); mock the request instead.`), { code: "ENOTFOUND", hostname: name });
  for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
    const promised = api === dns.promises || api === dns.promises.Resolver.prototype;
    for (const key of Object.keys(api).concat(Object.getOwnPropertyNames(api))) {
      if (!/^(lookup|lookupService|resolve[A-Za-z0-9]*|reverse)$/.test(key) || typeof api[key] !== "function") continue;
      const original = api[key];
      if (original.__guarded) continue;
      const guarded = function (name, ...rest) {
        // A name, or for reverse and lookupService an address: local ones are answered on this machine.
        if (typeof name === "string" && isLocal(name)) return Reflect.apply(original, this, [name, ...rest]);
        const label = String(name);
        onRefused(`dns:${label}`);
        const error = dnsError(label);
        if (promised) return Promise.reject(error);
        const cb = rest.findLast((a) => typeof a === "function");
        if (cb) process.nextTick(() => cb(error));
        return undefined;
      };
      guarded.__guarded = true;
      try {
        api[key] = guarded;
      } catch {
        /* read-only: left as it is */
      }
    }
  }

  const send = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function guardedSend(...args) {
    const host = args.slice(1).find((a) => typeof a === "string");
    if (host === undefined || isLocal(host)) return Reflect.apply(send, this, args);
    onRefused(`udp:${host}`);
    const cb = args.findLast((a) => typeof a === "function");
    if (cb) process.nextTick(() => cb(new Error(`Test tried to reach the network (udp ${host}); mock the request instead.`)));
  };
  const udpConnect = dgram.Socket.prototype.connect;
  dgram.Socket.prototype.connect = function guardedUdpConnect(port, host, ...rest) {
    if (typeof host !== "string" || isLocal(host)) return Reflect.apply(udpConnect, this, [port, host, ...rest]);
    onRefused(`udp:${host}:${port}`);
    const cb = rest.findLast((a) => typeof a === "function") ?? (typeof host === "function" ? host : undefined);
    if (cb) process.nextTick(() => cb(new Error(`Test tried to reach the network (udp ${host}); mock the request instead.`)));
  };

  // Every async start (spawn, execFile, exec, fork) goes through the prototype.
  const spawn = childProcess.ChildProcess.prototype.spawn;
  childProcess.ChildProcess.prototype.spawn = function guardedSpawn(options) {
    const refused = options ? refusedProgram(options.file, options.args?.slice(1), options.envPairs) : null;
    if (refused === null) return Reflect.apply(spawn, this, [options]);
    onRefused(`exec:${refused}`);
    return Reflect.apply(spawn, this, [{ ...options, file: DENIED[0], args: [DENIED[0], ...DENIED[1]] }]);
  };
  // The sync ones do not: wrap what the module exports.
  for (const key of ["spawnSync", "execFileSync"]) {
    const original = childProcess[key];
    childProcess[key] = function (file, args, options, ...rest) {
      const list = Array.isArray(args) ? args : [];
      const opts = Array.isArray(args) ? options : args;
      const refused = refusedProgram(file, list, opts?.env);
      if (refused === null) return Reflect.apply(original, this, [file, args, options, ...rest]);
      onRefused(`exec:${refused}`);
      return Reflect.apply(original, this, [DENIED[0], DENIED[1], opts]);
    };
  }
  const execSync = childProcess.execSync;
  childProcess.execSync = function (command, options) {
    const refused = refusedProgram("/bin/sh", ["-c", String(command)], options?.env);
    if (refused === null) return Reflect.apply(execSync, this, [command, options]);
    onRefused(`exec:${refused}`);
    return Reflect.apply(execSync, this, [`"${DENIED[0]}" -e "process.exit(127)"`, options]);
  };
  // `import { lookup } from "node:dns"` and the like see the patched functions too.
  syncBuiltinESMExports();
}
