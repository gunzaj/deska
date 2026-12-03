// The suite's network guard (tests/setup/network.ts): a request that would leave
// the machine is refused before any lookup and reported; loopback is let through.
import net from "node:net";
import { describe, expect, it } from "vitest";
import { takeRefused } from "./network";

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

  it("lets loopback through", async () => {
    // Port 9 has no listener: the refusal comes from the system, not from the guard.
    for (const host of ["127.0.0.1", "localhost", "::1"]) expect((await connectError({ host, port: 9 })).message).not.toMatch(/tried to reach the network/);
    expect(takeRefused()).toEqual([]);
  });
});
