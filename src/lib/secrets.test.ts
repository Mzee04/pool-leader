import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

describe("secret handling", () => {
  it("keeps the CoinGecko key out of client components and documents a blank env example", () => {
    const root = path.resolve(__dirname, "../..");
    const example = readFileSync(path.join(root, ".env.example"), "utf8");
    expect(example).toMatch(/COINGECKO_API_KEY=/);
    expect(example).not.toMatch(/COINGECKO_API_KEY=.+/);
    const ignore = readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(ignore).toMatch(/\.env\*/);

    const clientRoots = [path.join(root, "src/components"), path.join(root, "src/app")];
    const offenders: string[] = [];
    for (const dir of clientRoots) {
      for (const file of walk(dir)) {
        if (file.includes(`${path.sep}api${path.sep}`)) continue;
        const text = readFileSync(file, "utf8");
        if (/process\.env\.COINGECKO_API_KEY|x-cg-pro-api-key/.test(text)) offenders.push(file);
        if (text.includes('"use client"') && /from ["']@\/lib\/(cg|map)["']/.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
