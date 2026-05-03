// Tests for the tool handlers via the executor. Each test creates a tempDir
// workspace + artifact path so the filesystem state is isolated. Avoid
// touching anything outside the temp roots.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createToolExecutor, type ToolExecutor } from "../src/agent/tools.ts";
import { tempDir, type TempDir } from "./helpers.ts";

interface ToolHarness {
  workspace: TempDir;
  artifact: string;
  executor: ToolExecutor;
  artifactUpdates: string[];
}

function makeHarness(): ToolHarness {
  const workspace = tempDir();
  const artifact = join(workspace.path, "prd.md");
  const artifactUpdates: string[] = [];
  const executor = createToolExecutor({
    workspace: workspace.path,
    artifact,
    onArtifactUpdated: (content) => {
      artifactUpdates.push(content);
    },
  });
  return { workspace, artifact, executor, artifactUpdates };
}

// ===== Read =====

test("tools.Read: reads a file with line-numbered output", async () => {
  const h = makeHarness();
  try {
    const filePath = join(h.workspace.path, "src.ts");
    await writeFile(filePath, "first\nsecond\nthird", "utf8");
    const result = await h.executor({ tool_name: "Read", input: { path: filePath } });
    assert.equal(result.is_error, false);
    assert.ok(result.content.includes("\tfirst"));
    assert.ok(result.content.includes("\tsecond"));
    assert.ok(result.content.includes("\tthird"));
    // Line numbers right-padded to 6 chars.
    assert.ok(result.content.includes("     1\t"));
    assert.ok(result.content.includes("     2\t"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Read: respects offset and limit", async () => {
  const h = makeHarness();
  try {
    const filePath = join(h.workspace.path, "src.ts");
    const content = Array.from({ length: 100 }, (_, i) => `line${i + 1}`).join("\n");
    await writeFile(filePath, content, "utf8");
    const result = await h.executor({
      tool_name: "Read",
      input: { path: filePath, offset: 10, limit: 3 },
    });
    assert.equal(result.is_error, false);
    assert.ok(result.content.includes("line10"));
    assert.ok(result.content.includes("line12"));
    assert.ok(!result.content.includes("line13"), "limit must cap output");
    assert.ok(!result.content.includes("line9"), "offset must skip earlier lines");
    assert.ok(result.content.includes("(showing lines 10-12 of 100)"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Read: returns is_error for a non-existent file (handler-level failure, not hook)", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({
      tool_name: "Read",
      input: { path: join(h.workspace.path, "ghost.ts") },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("Read:"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Read: denied by hook for a path outside the workspace", async () => {
  const h = makeHarness();
  const outside = tempDir();
  try {
    const outsidePath = join(outside.path, "secret.txt");
    await writeFile(outsidePath, "nope", "utf8");
    const result = await h.executor({ tool_name: "Read", input: { path: outsidePath } });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("outside workspace"));
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

test("tools.Read: missing path returns is_error", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({ tool_name: "Read", input: {} });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("`path` must be a string"));
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Glob =====

test("tools.Glob: returns sorted matches for a pattern", async () => {
  const h = makeHarness();
  try {
    await mkdir(join(h.workspace.path, "src"), { recursive: true });
    await writeFile(join(h.workspace.path, "src", "b.ts"), "", "utf8");
    await writeFile(join(h.workspace.path, "src", "a.ts"), "", "utf8");
    await writeFile(join(h.workspace.path, "src", "c.txt"), "", "utf8");
    const result = await h.executor({ tool_name: "Glob", input: { pattern: "src/*.ts" } });
    assert.equal(result.is_error, false);
    const lines = result.content.split("\n");
    assert.deepStrictEqual(lines, ["src/a.ts", "src/b.ts"]);
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Glob: empty matches yields a clear no-match message (not is_error)", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({ tool_name: "Glob", input: { pattern: "**/*.nope" } });
    assert.equal(result.is_error, false, "empty match is not an error");
    assert.ok(result.content.includes("no matches"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Glob: denied when path argument is outside workspace", async () => {
  const h = makeHarness();
  const outside = tempDir();
  try {
    const result = await h.executor({
      tool_name: "Glob",
      input: { pattern: "*", path: outside.path },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("outside workspace"));
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

// ===== Grep =====

test("tools.Grep: finds matching lines and reports file:line", async () => {
  const h = makeHarness();
  try {
    await writeFile(join(h.workspace.path, "a.ts"), "alpha\nbravo\ncharlie", "utf8");
    await writeFile(join(h.workspace.path, "b.ts"), "delta\nbravo two\necho", "utf8");
    const result = await h.executor({ tool_name: "Grep", input: { pattern: "bravo" } });
    assert.equal(result.is_error, false);
    assert.ok(result.content.includes("a.ts:2: bravo"));
    assert.ok(result.content.includes("b.ts:2: bravo two"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Grep: invalid regex returns is_error with the parse message", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({ tool_name: "Grep", input: { pattern: "(unclosed" } });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("invalid regex"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Grep: zero matches yields a clear no-match message (not is_error)", async () => {
  const h = makeHarness();
  try {
    await writeFile(join(h.workspace.path, "a.ts"), "nothing here", "utf8");
    const result = await h.executor({ tool_name: "Grep", input: { pattern: "xyzzyx" } });
    assert.equal(result.is_error, false);
    assert.ok(result.content.includes("no matches"));
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Edit =====

test("tools.Edit: replaces a unique old_string and triggers onArtifactUpdated", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "# Title\n\nold body", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "old body", new_string: "new body" },
    });
    assert.equal(result.is_error, false);
    assert.equal(await readFile(h.artifact, "utf8"), "# Title\n\nnew body");
    assert.deepStrictEqual(h.artifactUpdates, ["# Title\n\nnew body"]);
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: ambiguous old_string is rejected unless replace_all is set", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "TODO\n\nnotes\n\nTODO", "utf8");
    const ambiguous = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "TODO", new_string: "DONE" },
    });
    assert.equal(ambiguous.is_error, true);
    assert.ok(ambiguous.content.includes("matches 2 places"));
    // No artifact update should have fired.
    assert.equal(h.artifactUpdates.length, 0);
    // File unchanged.
    assert.equal(await readFile(h.artifact, "utf8"), "TODO\n\nnotes\n\nTODO");
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: replace_all replaces every occurrence", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "TODO\n\nnotes\n\nTODO", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "TODO", new_string: "DONE", replace_all: true },
    });
    assert.equal(result.is_error, false);
    assert.equal(await readFile(h.artifact, "utf8"), "DONE\n\nnotes\n\nDONE");
    assert.ok(result.content.includes("2 occurrences replaced"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: missing old_string is rejected as not-found, not as a hook denial", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "alpha", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "beta", new_string: "gamma" },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("not found"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: empty old_string rejected (matches infinitely)", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "x", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "", new_string: "y" },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("cannot be empty"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: old_string === new_string rejected (no-op edit)", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "x", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "x", new_string: "x" },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("must differ"));
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: file_path different from artifact is denied by hook", async () => {
  const h = makeHarness();
  try {
    await writeFile(join(h.workspace.path, "notes.md"), "stuff", "utf8");
    const result = await h.executor({
      tool_name: "Edit",
      input: {
        file_path: join(h.workspace.path, "notes.md"),
        old_string: "stuff",
        new_string: "things",
      },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("only allowed on the configured artifact"));
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Write =====

test("tools.Write: creates the artifact and triggers onArtifactUpdated", async () => {
  const h = makeHarness();
  try {
    const newContent = "# fresh\n\nnotes";
    const result = await h.executor({
      tool_name: "Write",
      input: { file_path: h.artifact, content: newContent },
    });
    assert.equal(result.is_error, false);
    assert.equal(await readFile(h.artifact, "utf8"), newContent);
    assert.deepStrictEqual(h.artifactUpdates, [newContent]);
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Write: creates parent directories when missing", async () => {
  const ws = tempDir();
  const artifact = join(ws.path, "deep", "nested", "prd.md");
  const updates: string[] = [];
  const executor = createToolExecutor({
    workspace: ws.path,
    artifact,
    onArtifactUpdated: (c) => {
      updates.push(c);
    },
  });
  try {
    const result = await executor({
      tool_name: "Write",
      input: { file_path: artifact, content: "first draft" },
    });
    assert.equal(result.is_error, false);
    assert.equal(await readFile(artifact, "utf8"), "first draft");
  } finally {
    ws.cleanup();
  }
});

test("tools.Write: overwrites existing artifact content", async () => {
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "old", "utf8");
    const result = await h.executor({
      tool_name: "Write",
      input: { file_path: h.artifact, content: "new" },
    });
    assert.equal(result.is_error, false);
    assert.equal(await readFile(h.artifact, "utf8"), "new");
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Write: file_path different from artifact is denied", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({
      tool_name: "Write",
      input: { file_path: join(h.workspace.path, "leak.md"), content: "x" },
    });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("only allowed on the configured artifact"));
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Security: workspace escape via Glob/Grep pattern =====

test("tools.Glob: skips matches whose absolute pattern resolves outside the workspace (security)", async () => {
  // Plant a "secret" outside the workspace and ask Glob with an absolute
  // pattern that targets it. fs.glob will produce the match; the per-match
  // hook check must skip it. Without this defense, an absolute pattern fully
  // bypasses the searchPath-only hook.
  const h = makeHarness();
  const outside = tempDir();
  try {
    await writeFile(join(outside.path, "leak.txt"), "TARGET", "utf8");
    const result = await h.executor({
      tool_name: "Glob",
      input: { pattern: join(outside.path, "*.txt") },
    });
    assert.equal(result.is_error, false);
    // Either the matches list is empty or the no-match message is returned.
    assert.ok(!result.content.includes("leak.txt"), "leak.txt MUST NOT be returned");
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

test("tools.Glob: skips matches reached via .. traversal (security)", async () => {
  const h = makeHarness();
  const outside = tempDir();
  try {
    await writeFile(join(outside.path, "leak.txt"), "TARGET", "utf8");
    // Pattern that walks up out of searchPath. fs.glob returns the matches as
    // path strings starting with "../" relative to cwd.
    const upward = `../../${basename(outside.path)}/*.txt`;
    const result = await h.executor({ tool_name: "Glob", input: { pattern: upward } });
    assert.equal(result.is_error, false);
    assert.ok(!result.content.includes("leak.txt"));
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

test("tools.Glob: skips matches reached through directory symlinks pointing outside (security)", async () => {
  // Plant a directory symlink inside the workspace that points outside, then
  // glob with `**/*` — fs.glob follows the dir symlink and surfaces external
  // files. The per-match hook (realpath-based) must catch the escape.
  const h = makeHarness();
  const outside = tempDir();
  try {
    await writeFile(join(outside.path, "leak.txt"), "TARGET", "utf8");
    await symlink(outside.path, join(h.workspace.path, "escape"));
    const result = await h.executor({ tool_name: "Glob", input: { pattern: "**/*.txt" } });
    assert.equal(result.is_error, false);
    assert.ok(!result.content.includes("leak.txt"), "symlinked-out leak.txt MUST NOT be returned");
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

test("tools.Grep: skips matches whose pattern path resolves outside the workspace (security)", async () => {
  const h = makeHarness();
  const outside = tempDir();
  try {
    await writeFile(join(outside.path, "leak.env"), "ANTHROPIC_API_KEY=sk-ant-xxx", "utf8");
    const upward = `../../${basename(outside.path)}/*.env`;
    const result = await h.executor({
      tool_name: "Grep",
      input: { pattern: "ANTHROPIC", glob: upward },
    });
    assert.equal(result.is_error, false);
    assert.ok(!result.content.includes("ANTHROPIC_API_KEY"), "secret MUST NOT be exfiltrated to chat");
    assert.ok(!result.content.includes("sk-ant"), "secret MUST NOT be exfiltrated to chat");
  } finally {
    h.workspace.cleanup();
    outside.cleanup();
  }
});

// ===== Edit: $-substitution literal handling =====

test("tools.Edit: new_string with $& is written literally (no $-substitution)", async () => {
  // String.prototype.replace performs $-substitution in its replacement string
  // (e.g., $& expands to the match). split/join treats it literally. This test
  // pins down the literal behavior so a "simplification" to .replace() would
  // fail loudly.
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "FOO", "utf8");
    await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "FOO", new_string: "$& tail" },
    });
    assert.equal(await readFile(h.artifact, "utf8"), "$& tail");
  } finally {
    h.workspace.cleanup();
  }
});

test("tools.Edit: replace_all with $$ is written literally (no $-substitution)", async () => {
  // The replace_all path uses split/join (already safe), but lock it in: a
  // future refactor to String.prototype.replaceAll would silently corrupt
  // shell scripts ($VAR), Perl/awk, jQuery ($('selector')), and LaTeX.
  const h = makeHarness();
  try {
    await writeFile(h.artifact, "x x x", "utf8");
    await h.executor({
      tool_name: "Edit",
      input: { file_path: h.artifact, old_string: "x", new_string: "$$bar", replace_all: true },
    });
    assert.equal(await readFile(h.artifact, "utf8"), "$$bar $$bar $$bar");
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Read: offset past end =====

test("tools.Read: offset past end of file returns clean message (not inverted line range)", async () => {
  const h = makeHarness();
  try {
    const filePath = join(h.workspace.path, "src.ts");
    await writeFile(filePath, "a\nb\nc", "utf8");
    const result = await h.executor({
      tool_name: "Read",
      input: { path: filePath, offset: 100 },
    });
    assert.equal(result.is_error, false);
    assert.ok(result.content.includes("past end of file"));
    // Negative regression: ensure no inverted-range header like "lines 100-3 of 3".
    assert.ok(!/showing lines 100-\d+ of 3/.test(result.content));
  } finally {
    h.workspace.cleanup();
  }
});

// ===== Executor dispatch =====

test("tools.executor: unknown tool name returns is_error", async () => {
  const h = makeHarness();
  try {
    const result = await h.executor({ tool_name: "DropTable", input: {} });
    assert.equal(result.is_error, true);
    assert.ok(result.content.includes("unknown tool"));
  } finally {
    h.workspace.cleanup();
  }
});
