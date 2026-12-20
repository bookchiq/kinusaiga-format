// Fails if any TypeScript file under src/ imports a Node-only module, so the
// library keeps working in browsers. Pass a directory to check instead of src/.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const NODE_BUILTINS = new Set([
  "fs", "path", "child_process", "os", "url", "crypto", "stream", "buffer", "util",
  "events", "http", "https", "net", "zlib", "process", "worker_threads",
]);

// Matches the module specifier of `import ... from "x"`, `import "x"`,
// `export ... from "x"` and `import("x")`.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"']+)\1/g;

function isNodeOnly(specifier) {
  if (specifier.startsWith("node:")) return true;
  const top = specifier.split("/")[0];
  return NODE_BUILTINS.has(top);
}

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) files.push(path);
  }
  return files;
}

/** Returns one `{ file, specifier }` per Node-only import found under `dir`. */
export function findNodeImports(dir) {
  const found = [];
  for (const file of sourceFiles(dir)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(SPECIFIER)) {
      if (isNodeOnly(match[2])) found.push({ file, specifier: match[2] });
    }
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? fileURLToPath(new URL("../src", import.meta.url));
  const found = findNodeImports(dir);
  for (const { file, specifier } of found) {
    console.error(`${file}: imports Node-only module "${specifier}"`);
  }
  if (found.length > 0) process.exit(1);
  console.log("No Node-only imports in src/.");
}
