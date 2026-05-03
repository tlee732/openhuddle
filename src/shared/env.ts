// Tiny .env loader. No dep — keeps openhuddle's runtime install lean.
//
// Format:
//   - Lines starting with # are comments
//   - KEY=value pairs (no shell expansion)
//   - Values can be wrapped in single or double quotes; the quotes are stripped
//   - Real process.env values take precedence — the file is a fallback
//
// Returns the list of keys that were set (excluding pre-existing ones).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface LoadEnvResult {
  path: string;
  loaded: boolean;
  setKeys: string[];
}

export function loadEnvFile(path = ".env"): LoadEnvResult {
  const absolute = resolve(path);
  let content: string;
  try {
    content = readFileSync(absolute, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { path: absolute, loaded: false, setKeys: [] };
    }
    throw e;
  }
  const setKeys: string[] = [];
  const lines = content.split("\n");
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue; // malformed; skip
    const key = line.slice(0, eq).trim();
    if (key === "") continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key in process.env) continue; // existing env wins
    process.env[key] = value;
    setKeys.push(key);
  }
  return { path: absolute, loaded: true, setKeys };
}
