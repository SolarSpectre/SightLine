import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const appRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const entry = join(appRoot, "src/ui/App.tsx");

/** Metro's order: `x.web.ts`, `x.ts`, `x.web.tsx`, `x.tsx`, then `x/index.*`. */
function resolveLocal(
  from: string,
  specifier: string,
  platforms: string[],
): string {
  const base = join(dirname(from), specifier);
  const suffixes = ["ts", "tsx"].flatMap((ext) => [
    ...platforms.map((platform) => `.${platform}.${ext}`),
    `.${ext}`,
  ]);
  const found = [
    base,
    ...suffixes.map((suffix) => base + suffix),
    ...suffixes.map((suffix) => join(base, "index") + suffix),
  ].find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
  if (!found) {
    throw new Error(
      `Cannot resolve ${specifier} from ${relative(appRoot, from)}`,
    );
  }
  return found;
}

/** First import chain from App.tsx to `target` in the Metro bundle for `platforms`. */
function importChain(
  target: string,
  platforms: string[],
): string[] | undefined {
  const importer = new Map<string, string | undefined>([[entry, undefined]]);
  const chainTo = (file: string): string[] => {
    const parent = importer.get(file);
    return [...(parent ? chainTo(parent) : []), relative(appRoot, file)];
  };
  const queue = [entry];
  for (const file of queue) {
    const source = readFileSync(file, "utf8");
    const { importedFiles } = ts.preProcessFile(source, true, true);
    for (const { fileName } of importedFiles) {
      if (fileName === target) {
        return [...chainTo(file), target];
      }
      if (!fileName.startsWith(".")) {
        continue;
      }
      const next = resolveLocal(file, fileName, platforms);
      if (!importer.has(next)) {
        importer.set(next, file);
        queue.push(next);
      }
    }
  }
  return undefined;
}

describe("app sync store platform split", () => {
  it("keeps expo-sqlite out of the web bundle", () => {
    expect(importChain("expo-sqlite", ["web"])).toBeUndefined();
  });

  it("keeps expo-sqlite in the Android bundle", () => {
    expect(importChain("expo-sqlite", ["android", "native"])).toEqual(
      expect.arrayContaining(["src/ui/App.tsx", "expo-sqlite"]),
    );
  });
});
