import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("repository checks", () => {
  it("keeps the conformance facts in step with their generator", () => {
    expect(() => execFileSync("python3", ["scripts/make_conformance.py", "--check"], { cwd: root, stdio: "pipe" })).not.toThrow();
  });

  it("flags a bare Node built-in that is easy to forget, such as assert", () => {
    const dir = mkdtempSync(join(tmpdir(), "kns-imports-"));
    writeFileSync(join(dir, "bad.ts"), 'import { ok } from "assert";\n');
    expect(() => execFileSync("node", ["scripts/check-imports.mjs", dir], { cwd: root, stdio: "pipe" })).toThrow();
  });
});
