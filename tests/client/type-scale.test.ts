// UI pass §2: five type steps, and nothing else. This is the gate the sweep
// left behind (the old tree's type-scale spec did not come across): an
// arbitrary `text-[13.5px]` or a stray `leading-*` fails here before it reaches
// a screen, so a list cannot reflow one row at a time.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".tsx"))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((f) => !f.includes(`${path.sep}node_modules${path.sep}`));
}

const FILES = [...sources("app"), ...sources("components")];

describe("the type scale is the only type scale", () => {
  it("finds the source files it means to check", () => {
    expect(FILES.length).toBeGreaterThan(50);
  });

  it("has no arbitrary pixel text size", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/text-\[\d+(?:\.\d+)?px\]/g)) offenders.push(`${path.relative(ROOT, file)}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("leaves line-height to the step", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      const text = readFileSync(file, "utf8");
      // leading-tight, leading-7, …: the step carries its own line-height.
      for (const m of text.matchAll(/\bleading-(?:none|tight|snug|normal|relaxed|loose|\d+)\b/g)) offenders.push(`${path.relative(ROOT, file)}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
});
