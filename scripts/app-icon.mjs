#!/usr/bin/env node
// The app icon, from its one master (DESIGN-PASS-2 §9): `pnpm desktop:icon`.
//
// desktop/assets/icon/master.svg is the only drawing. This script draws it in
// Chromium (the Playwright one the tests use) and writes everything that ships:
//
//   desktop/assets/icon.icns                    the packaged icon (Finder, the Dock when Deska is not running)
//   desktop/assets/app-icons/deska.png          the Dock icon while Deska runs
//   desktop/assets/app-icons/deska-dark.png     the same in Dark Mode
//   desktop/assets/app-icons/deska-tinted.png   a grey mark for the system to tint (macOS 15+)
//   public/app-icons/deska-128.png              the thumbnail in Settings › Desktop
//
// The variants are the master with its two colours swapped; nothing is drawn twice.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const master = readFileSync(path.join(root, "desktop", "assets", "icon", "master.svg"), "utf8");

/** The master's two colours, and what each variant draws instead. */
export const MASTER = { ground: "#60e198", mark: "#062d16" };
export const VARIANTS = {
  light: MASTER,
  // Dark Mode: the dark surface, and the accent as Deska draws it on dark.
  dark: { ground: "#1c1e20", mark: "#5ad38e" },
  // Tinted: no colour of its own. macOS lays the user's tint over the light parts.
  tinted: { ground: "#1c1c1e", mark: "#e6e6eb" },
};

const variantSvg = ({ ground, mark }) => master.replaceAll(MASTER.ground, "\u0000").replaceAll(MASTER.mark, mark).replaceAll("\u0000", ground);

/** An .icns file: a header, a table of contents, then one PNG per size (types as iconutil names them). */
const ICNS_TYPES = [
  ["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024],
  ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512],
];
function icns(pngBySize) {
  const entry = (type, body) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  };
  const images = ICNS_TYPES.map(([type, size]) => entry(type, pngBySize.get(size)));
  const toc = entry("TOC ", Buffer.concat(images.map((e) => e.subarray(0, 8))));
  const body = Buffer.concat([toc, ...images]);
  return entry("icns", body);
}

async function main() {
  // Loaded here, so reading the colours above (the tests do) starts no browser machinery.
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
  try {
    const draw = async (svg, size) => {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
      const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
      await page.close();
      return png;
    };
    const out = (rel, data) => {
      writeFileSync(path.join(root, rel), data);
      console.log(`${rel}  ${data.length} bytes`);
    };

    const light = variantSvg(VARIANTS.light);
    const sizes = new Map();
    for (const size of new Set(ICNS_TYPES.map(([, s]) => s))) sizes.set(size, await draw(light, size));
    out("desktop/assets/icon.icns", icns(sizes));
    out("desktop/assets/app-icons/deska.png", sizes.get(1024));
    out("public/app-icons/deska-128.png", sizes.get(128));
    out("desktop/assets/app-icons/deska-dark.png", await draw(variantSvg(VARIANTS.dark), 1024));
    out("desktop/assets/app-icons/deska-tinted.png", await draw(variantSvg(VARIANTS.tinted), 1024));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
