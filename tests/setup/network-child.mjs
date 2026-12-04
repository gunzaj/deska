// Loaded with `--import` into every Node process a test starts (NODE_OPTIONS,
// set by tests/setup/network.ts): the same guard as in the test process. A
// child cannot fail the test itself, so it writes each refusal to the file the
// test process reads after every test.
import { appendFileSync } from "node:fs";
import process from "node:process";
import { install } from "./network-guard.mjs";

const log = process.env.TEST_NET_GUARD_LOG;
install((where) => {
  if (!log) return;
  try {
    appendFileSync(log, `${where}\n`);
  } catch {
    /* the test process is gone */
  }
});
