// Unit tests for the PreToolUse hooks. Hooks are pure policy — given a
// workspace/artifact path and a requested path, return ok or a denial reason.
// The tests cover the symlink-escape attack and the prefix-confusion edge case.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { preEditWrite, preReadGlobGrep } from "../src/agent/hooks.ts";
import { tempDir } from "./helpers.ts";

test("hooks: preReadGlobGrep allows a file inside the workspace", async () => {
  const dir = tempDir();
  try {
    const filePath = join(dir.path, "foo.ts");
    await writeFile(filePath, "// hi", "utf8");
    const result = await preReadGlobGrep({ workspace: dir.path, requestedPath: filePath });
    assert.deepStrictEqual(result, { ok: true });
  } finally {
    dir.cleanup();
  }
});

test("hooks: preReadGlobGrep denies a path outside the workspace (sibling dir)", async () => {
  const ws = tempDir();
  const outside = tempDir();
  try {
    const outsideFile = join(outside.path, "secret.txt");
    await writeFile(outsideFile, "shh", "utf8");
    const result = await preReadGlobGrep({ workspace: ws.path, requestedPath: outsideFile });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.reason.includes("outside workspace"));
  } finally {
    ws.cleanup();
    outside.cleanup();
  }
});

test("hooks: preReadGlobGrep denies symlink escape — symlink inside workspace pointing outside", async () => {
  // The classic confused-deputy: attacker plants a symlink at `workspace/escape`
  // that targets `/etc/passwd` (or any out-of-workspace path). Without realpath,
  // a lexical containment check would let the read through. With realpath, the
  // symlink resolves to its target and the check fires.
  const ws = tempDir();
  const outside = tempDir();
  try {
    const outsideFile = join(outside.path, "secret.txt");
    await writeFile(outsideFile, "shh", "utf8");
    const symlinkPath = join(ws.path, "escape");
    await symlink(outsideFile, symlinkPath);

    const result = await preReadGlobGrep({ workspace: ws.path, requestedPath: symlinkPath });
    assert.equal(result.ok, false, "symlink escape MUST be denied");
    if (!result.ok) assert.ok(result.reason.includes("outside workspace"));
  } finally {
    ws.cleanup();
    outside.cleanup();
  }
});

test("hooks: preReadGlobGrep handles prefix-confusion (workspace=/a/foo must reject /a/foobar)", async () => {
  // Two sibling temp dirs that share a string prefix at the OS level. We
  // construct a path-shaped probe inside the second to verify isInside doesn't
  // get fooled.
  const dirA = tempDir();
  try {
    // Build a sibling whose name starts with the same chars as dirA's basename.
    const sibling = `${dirA.path}-sibling`;
    await mkdir(sibling, { recursive: true });
    try {
      const probe = join(sibling, "file.ts");
      await writeFile(probe, "x", "utf8");
      const result = await preReadGlobGrep({ workspace: dirA.path, requestedPath: probe });
      assert.equal(result.ok, false, "prefix-confused sibling must be denied");
    } finally {
      // best-effort cleanup of the sibling we manually created
      const { rmSync } = await import("node:fs");
      try {
        rmSync(sibling, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  } finally {
    dirA.cleanup();
  }
});

test("hooks: preReadGlobGrep allows a non-existent path inside the workspace (Glob/Grep on a typo)", async () => {
  const dir = tempDir();
  try {
    const ghost = join(dir.path, "does-not-exist.ts");
    const result = await preReadGlobGrep({ workspace: dir.path, requestedPath: ghost });
    // The hook's job is to enforce containment; whether the file exists is the
    // tool handler's problem. Allow so the handler can return a proper "not
    // found" tool_result.
    assert.deepStrictEqual(result, { ok: true });
  } finally {
    dir.cleanup();
  }
});

test("hooks: preReadGlobGrep denies when workspace itself doesn't exist (host config error)", async () => {
  const result = await preReadGlobGrep({
    workspace: "/tmp/openhuddle-definitely-not-a-real-dir-" + Math.random(),
    requestedPath: "/tmp/foo",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.reason.includes("workspace not accessible"));
});

test("hooks: preReadGlobGrep rejects non-string requestedPath", async () => {
  const dir = tempDir();
  try {
    // Cast through unknown to simulate a malformed call site.
    const result = await preReadGlobGrep({ workspace: dir.path, requestedPath: 42 as unknown as string });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.reason.includes("non-empty string"));
  } finally {
    dir.cleanup();
  }
});

test("hooks: preReadGlobGrep rejects empty requestedPath", async () => {
  const dir = tempDir();
  try {
    const result = await preReadGlobGrep({ workspace: dir.path, requestedPath: "" });
    assert.equal(result.ok, false);
  } finally {
    dir.cleanup();
  }
});

test("hooks: preReadGlobGrep rejects relative requestedPath", async () => {
  // Relative paths would resolve against process cwd — usually outside the
  // workspace and a confusing surprise. The tool descriptions say "absolute".
  const dir = tempDir();
  try {
    const result = await preReadGlobGrep({ workspace: dir.path, requestedPath: "foo.ts" });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.reason.includes("must be absolute"));
  } finally {
    dir.cleanup();
  }
});

// === preEditWrite ===

test("hooks: preEditWrite allows the artifact path exactly", () => {
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: "/w/prd.md" });
  assert.deepStrictEqual(result, { ok: true });
});

test("hooks: preEditWrite denies a different path even inside the workspace", () => {
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: "/w/notes.md" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.reason.includes("only allowed on the configured artifact"));
});

test("hooks: preEditWrite normalizes paths via resolve before comparing", () => {
  // Both sides resolve to the same absolute path despite the . and trailing
  // slash differences. The hook should accept.
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: "/w/./prd.md" });
  assert.deepStrictEqual(result, { ok: true });
});

test("hooks: preEditWrite denies a path that's a symlink-style suffix attack", () => {
  // /w/prd.md vs /w/prd.md.bak — close but not equal.
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: "/w/prd.md.bak" });
  assert.equal(result.ok, false);
});

test("hooks: preEditWrite rejects non-string filePath", () => {
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: 42 as unknown as string });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.reason.includes("non-empty string"));
});

test("hooks: preEditWrite rejects empty filePath", () => {
  const result = preEditWrite({ artifact: "/w/prd.md", filePath: "" });
  assert.equal(result.ok, false);
});
