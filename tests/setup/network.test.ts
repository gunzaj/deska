// The suite's network guard (tests/setup/network.ts): a request that would leave
// the machine is refused before any lookup and reported; loopback is let through.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import dns from "node:dns";
import { lookup } from "node:dns/promises";
import dgram from "node:dgram";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isLocal, takeRefused } from "./network";

const connectError = (options: net.NetConnectOpts) =>
  new Promise<Error>((resolve) => {
    net.connect(options).once("error", resolve);
  });

describe("network guard", () => {
  it("refuses an outbound request and records where it was going", async () => {
    await expect(fetch("https://api.github.com/repos/acme/widgets")).rejects.toThrow();
    expect((await connectError({ host: "192.0.2.1", port: 80 })).message).toMatch(/tried to reach the network \(192\.0\.2\.1:80\)/);
    // Reading the record clears it, so this test does not fail itself.
    expect(takeRefused()).toEqual(["api.github.com:443", "192.0.2.1:80"]);
  });

  it("lets loopback through, in every spelling", async () => {
    // Port 9 has no listener: the refusal comes from the system, not from the guard.
    for (const host of ["127.0.0.1", "localhost", "::1", "0:0:0:0:0:0:0:1", "0.0.0.0", "::", "::ffff:127.0.0.1"]) {
      expect((await connectError({ host, port: 9 })).message, host).not.toMatch(/tried to reach the network/);
    }
    expect(takeRefused()).toEqual([]);
  });

  it("knows a local address from another one", () => {
    for (const host of ["localhost", "app.localhost", "127.0.0.2", "[::1]", "0:0:0:0:0:0:0:1", "::", "0.0.0.0", "::ffff:127.0.0.1", "::ffff:7f00:1"]) expect(isLocal(host), host).toBe(true);
    for (const host of ["example.com", "192.0.2.1", "::ffff:192.0.2.1", "2001:db8::1", "10.0.0.1", "localhost.example.com"]) expect(isLocal(host), host).toBe(false);
  });

  it("refuses a DNS lookup of a name that isn't local, in every API", async () => {
    await expect(lookup("example.com")).rejects.toMatchObject({ code: "ENOTFOUND" });
    await expect(new Promise((resolve, reject) => dns.resolve4("example.org", (e, a) => (e ? reject(e) : resolve(a))))).rejects.toThrow(/look up example\.org/);
    await expect(new dns.promises.Resolver().resolveTxt("example.net")).rejects.toThrow(/look up example\.net/);
    expect(takeRefused()).toEqual(["dns:example.com", "dns:example.org", "dns:example.net"]);
    expect((await lookup("localhost")).address).toMatch(/^(127\.|::1$)/);
    expect(takeRefused()).toEqual([]);
  });

  it("refuses a UDP datagram to another host", async () => {
    const socket = dgram.createSocket("udp4");
    try {
      await expect(new Promise((resolve, reject) => socket.send("x", 53, "192.0.2.1", (e) => (e ? reject(e) : resolve(null))))).rejects.toThrow(/udp 192\.0\.2\.1/);
    } finally {
      socket.close();
    }
    expect(takeRefused()).toEqual(["udp:192.0.2.1"]);
  });

  it("refuses the network in a Node process a test starts, and reports it here", () => {
    const run = spawnSync(process.execPath, ["-e", "fetch('https://example.com').then(() => console.log('reached'), () => console.log('refused'))"], { encoding: "utf8" });
    expect(run.stdout.trim()).toBe("refused");
    expect(takeRefused()).toEqual(["example.com:443"]);
  });

  it("refuses to start a real network client, and runs a test's stand-in", ({ skip }) => {
    // A real curl outside the temp folder and tests/: it is not run.
    const real = spawnSync("curl", ["--version"], { encoding: "utf8" });
    if (real.error) skip();
    expect(real.status).toBe(127);
    expect(takeRefused()).toEqual([expect.stringMatching(/^exec:.*\/curl$/)]);

    // A stand-in on a PATH of its own runs.
    const dir = mkdtempSync(path.join(os.tmpdir(), "deska-guard-"));
    try {
      writeFileSync(path.join(dir, "claude"), "#!/bin/sh\necho stand-in\n");
      chmodSync(path.join(dir, "claude"), 0o755);
      const fake = spawnSync("claude", [], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:/usr/bin:/bin` } });
      expect(fake.stdout.trim()).toBe("stand-in");
      expect(takeRefused()).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
