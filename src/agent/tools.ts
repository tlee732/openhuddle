// Tool definitions, handlers, and the gated executor that composes them with
// the PreToolUse hooks. The executor is what the runtime calls; it returns a
// tool_result regardless of outcome (denial, error, or success), so Claude
// always gets feedback and can recover.

import { glob, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { preEditWrite, preReadGlobGrep } from "./hooks.js";

// Anthropic tool definition shape. Matches the SDK's `tools` parameter exactly
// so we can pass through unchanged.
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolExecutorInput {
  tool_name: string;
  input: Record<string, unknown>;
  abortSignal?: AbortSignal;
}

export interface ToolExecutorResult {
  // Mirrors Anthropic's tool_result block shape. `is_error: true` means the
  // tool ran but returned a failure (e.g., file not found, denied by hook);
  // Claude sees the failure and can decide to try something else.
  is_error: boolean;
  content: string;
}

export type ToolExecutor = (input: ToolExecutorInput) => Promise<ToolExecutorResult>;

const READ_DEFAULT_LIMIT = 2000;
const READ_MAX_LINE_LENGTH = 2000;
const GLOB_MAX_RESULTS = 1000;
const GREP_MAX_RESULTS = 200;

// ===== Tool schemas =====

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "Read",
    description:
      "Read a file from the workspace and return its content with line numbers. Use this to inspect any file the team is discussing.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path to the file." },
        offset: { type: "number", description: "Line number to start from (1-indexed). Default 1." },
        limit: { type: "number", description: `Maximum lines to read. Default ${READ_DEFAULT_LIMIT}.` },
      },
      required: ["path"],
    },
  },
  {
    name: "Glob",
    description:
      "Find files in the workspace matching a glob pattern (e.g. `**/*.ts`, `src/*.json`). Returns a sorted list of matching paths. Use this to discover what files exist before reading them.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern relative to the search path." },
        path: { type: "string", description: "Directory to search. Defaults to the workspace root." },
      },
      required: ["pattern"],
    },
  },
  {
    name: "Grep",
    description:
      "Search workspace files for a regex pattern. Returns matching file paths with the matched line(s). Use this to find where something is defined or referenced.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "JavaScript-style regex (no surrounding slashes)." },
        path: { type: "string", description: "Directory to search. Defaults to the workspace root." },
        glob: { type: "string", description: "Optional file glob to filter (e.g. `**/*.ts`)." },
      },
      required: ["pattern"],
    },
  },
  {
    name: "Edit",
    description:
      "Replace exact text in the artifact file. `old_string` must match exactly once unless `replace_all` is true. Use this for surgical edits — preferred over Write when the change is small.",
    input_schema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Must be the configured artifact path." },
        old_string: { type: "string", description: "Exact text to find. Must be unique unless replace_all is true." },
        new_string: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every occurrence. Default false." },
      },
      required: ["file_path", "old_string", "new_string"],
    },
  },
  {
    name: "Write",
    description:
      "Overwrite the artifact file with new content. Creates the file (and parent directories) if they don't exist. Use this for the initial draft or full rewrites; prefer Edit for incremental changes.",
    input_schema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Must be the configured artifact path." },
        content: { type: "string", description: "Full new file content." },
      },
      required: ["file_path", "content"],
    },
  },
];

// ===== Executor factory =====

export interface ToolExecutorOptions {
  workspace: string;
  artifact: string;
  // Called after a successful Edit or Write with the new full artifact content.
  // Bootstrap wires this to session.appendAndBroadcast({type: "artifact_updated"}).
  // Tests can omit it.
  onArtifactUpdated?: (content: string) => Promise<void> | void;
}

export function createToolExecutor(opts: ToolExecutorOptions): ToolExecutor {
  return async ({ tool_name, input }) => {
    try {
      switch (tool_name) {
        case "Read":
          return await runRead(input, opts);
        case "Glob":
          return await runGlob(input, opts);
        case "Grep":
          return await runGrep(input, opts);
        case "Edit":
          return await runEdit(input, opts);
        case "Write":
          return await runWrite(input, opts);
        default:
          return { is_error: true, content: `unknown tool: ${tool_name}` };
      }
    } catch (e) {
      // Last-resort attribution — the runtime's safeExec already wraps too,
      // but a typed message here means a bug in our code surfaces clearly.
      return { is_error: true, content: `${tool_name} unhandled error: ${(e as Error).message ?? String(e)}` };
    }
  };
}

// ===== Read =====

async function runRead(input: Record<string, unknown>, opts: ToolExecutorOptions): Promise<ToolExecutorResult> {
  const path = input.path;
  if (typeof path !== "string") return { is_error: true, content: "Read: `path` must be a string" };
  const offset = typeof input.offset === "number" && input.offset > 0 ? Math.floor(input.offset) : 1;
  const limit = typeof input.limit === "number" && input.limit > 0 ? Math.floor(input.limit) : READ_DEFAULT_LIMIT;

  const hook = await preReadGlobGrep({ workspace: opts.workspace, requestedPath: path });
  if (!hook.ok) return { is_error: true, content: hook.reason };

  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    return { is_error: true, content: `Read: ${(e as NodeJS.ErrnoException).code ?? "error"} reading ${path}` };
  }

  const lines = raw.split("\n");
  const totalLines = lines.length;
  const startIdx = offset - 1;
  if (startIdx >= totalLines) {
    return {
      is_error: false,
      content: `(no content: offset ${offset} is past end of file at line ${totalLines})`,
    };
  }
  const sliced = lines.slice(startIdx, startIdx + limit);
  const numbered = sliced
    .map((line, i) => {
      const lineNo = String(startIdx + i + 1).padStart(6, " ");
      const truncated = line.length > READ_MAX_LINE_LENGTH ? `${line.slice(0, READ_MAX_LINE_LENGTH)}…[truncated]` : line;
      return `${lineNo}\t${truncated}`;
    })
    .join("\n");
  const shownEnd = startIdx + sliced.length;
  const header =
    sliced.length < totalLines
      ? `(showing lines ${offset}-${shownEnd} of ${totalLines})\n`
      : "";
  return { is_error: false, content: `${header}${numbered}` };
}

// ===== Glob =====

async function runGlob(input: Record<string, unknown>, opts: ToolExecutorOptions): Promise<ToolExecutorResult> {
  const pattern = input.pattern;
  if (typeof pattern !== "string") return { is_error: true, content: "Glob: `pattern` must be a string" };
  const searchPath = typeof input.path === "string" ? resolve(input.path) : opts.workspace;

  const hook = await preReadGlobGrep({ workspace: opts.workspace, requestedPath: searchPath });
  if (!hook.ok) return { is_error: true, content: hook.reason };

  const matches: string[] = [];
  try {
    // Per-match containment: fs.glob accepts absolute patterns, `..`
    // traversal, AND follows directory symlinks. Without this check, a pattern
    // like "/Users/.../.ssh/*" or "../../etc/*" would silently exfiltrate
    // out-of-workspace paths into the chat transcript. Skip silently rather
    // than fail-fast — Claude shouldn't need to know about denied matches.
    for await (const match of glob(pattern, { cwd: searchPath })) {
      const matchAbs = resolve(searchPath, match);
      const matchHook = await preReadGlobGrep({ workspace: opts.workspace, requestedPath: matchAbs });
      if (!matchHook.ok) continue;
      matches.push(match);
      if (matches.length >= GLOB_MAX_RESULTS) break;
    }
  } catch (e) {
    return { is_error: true, content: `Glob: ${(e as Error).message}` };
  }

  matches.sort();
  if (matches.length === 0) {
    return { is_error: false, content: `(no matches for ${pattern} in ${searchPath})` };
  }
  const truncatedNote = matches.length >= GLOB_MAX_RESULTS ? `\n(truncated at ${GLOB_MAX_RESULTS} results)` : "";
  return { is_error: false, content: matches.join("\n") + truncatedNote };
}

// ===== Grep =====

async function runGrep(input: Record<string, unknown>, opts: ToolExecutorOptions): Promise<ToolExecutorResult> {
  const pattern = input.pattern;
  if (typeof pattern !== "string") return { is_error: true, content: "Grep: `pattern` must be a string" };
  const searchPath = typeof input.path === "string" ? resolve(input.path) : opts.workspace;
  const fileGlob = typeof input.glob === "string" ? input.glob : "**/*";

  const hook = await preReadGlobGrep({ workspace: opts.workspace, requestedPath: searchPath });
  if (!hook.ok) return { is_error: true, content: hook.reason };

  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (e) {
    return { is_error: true, content: `Grep: invalid regex: ${(e as Error).message}` };
  }

  const hits: string[] = [];
  let truncated = false;
  try {
    outer: for await (const match of glob(fileGlob, { cwd: searchPath })) {
      const fullPath = resolve(searchPath, match);
      // Per-match containment: same vector as Glob — pattern can be absolute
      // or contain `..`, and directory symlinks are followed. Without this,
      // Grep would happily readFile and dump matched lines from anywhere on
      // the host filesystem into the chat. Skip silently.
      const matchHook = await preReadGlobGrep({ workspace: opts.workspace, requestedPath: fullPath });
      if (!matchHook.ok) continue;
      let content: string;
      try {
        content = await readFile(fullPath, "utf8");
      } catch {
        // skip unreadable / binary; matches `rg`'s default behavior
        continue;
      }
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          hits.push(`${match}:${i + 1}: ${lines[i]}`);
          if (hits.length >= GREP_MAX_RESULTS) {
            truncated = true;
            break outer;
          }
        }
      }
    }
  } catch (e) {
    return { is_error: true, content: `Grep: ${(e as Error).message}` };
  }

  if (hits.length === 0) {
    return { is_error: false, content: `(no matches for /${pattern}/ in ${relative(opts.workspace, searchPath) || "."})` };
  }
  const note = truncated ? `\n(truncated at ${GREP_MAX_RESULTS} matches)` : "";
  return { is_error: false, content: hits.join("\n") + note };
}

// ===== Edit =====

async function runEdit(input: Record<string, unknown>, opts: ToolExecutorOptions): Promise<ToolExecutorResult> {
  const filePath = input.file_path;
  const oldString = input.old_string;
  const newString = input.new_string;
  const replaceAll = input.replace_all === true;

  if (typeof filePath !== "string") return { is_error: true, content: "Edit: `file_path` must be a string" };
  if (typeof oldString !== "string") return { is_error: true, content: "Edit: `old_string` must be a string" };
  if (typeof newString !== "string") return { is_error: true, content: "Edit: `new_string` must be a string" };
  if (oldString.length === 0) return { is_error: true, content: "Edit: `old_string` cannot be empty" };
  if (oldString === newString) return { is_error: true, content: "Edit: `old_string` and `new_string` must differ" };

  const hook = preEditWrite({ artifact: opts.artifact, filePath });
  if (!hook.ok) return { is_error: true, content: hook.reason };

  let current: string;
  try {
    current = await readFile(opts.artifact, "utf8");
  } catch (e) {
    return {
      is_error: true,
      content: `Edit: cannot read artifact at ${opts.artifact}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}. Use Write to create it first.`,
    };
  }

  const occurrences = countOccurrences(current, oldString);
  if (occurrences === 0) {
    return { is_error: true, content: `Edit: \`old_string\` not found in artifact` };
  }
  if (occurrences > 1 && !replaceAll) {
    return {
      is_error: true,
      content: `Edit: \`old_string\` matches ${occurrences} places in artifact; pass replace_all: true or use a longer unique string`,
    };
  }

  // Use split/join for both branches. String.prototype.replace and replaceAll
  // both apply $-substitution to the replacement string per ECMA-262 — so a
  // new_string of "$& tail" would expand the match and Claude's intent would
  // silently diverge from what's written. split/join treats new_string as a
  // literal.
  const next = replaceAll
    ? current.split(oldString).join(newString)
    : replaceFirstLiteral(current, oldString, newString);
  try {
    await writeFile(opts.artifact, next, "utf8");
  } catch (e) {
    return { is_error: true, content: `Edit: write failed: ${(e as Error).message}` };
  }

  if (opts.onArtifactUpdated) await opts.onArtifactUpdated(next);

  const replaced = replaceAll ? `${occurrences} occurrences replaced` : "1 occurrence replaced";
  return { is_error: false, content: `Edit: ${replaced} in ${opts.artifact}` };
}

// ===== Write =====

async function runWrite(input: Record<string, unknown>, opts: ToolExecutorOptions): Promise<ToolExecutorResult> {
  const filePath = input.file_path;
  const content = input.content;
  if (typeof filePath !== "string") return { is_error: true, content: "Write: `file_path` must be a string" };
  if (typeof content !== "string") return { is_error: true, content: "Write: `content` must be a string" };

  const hook = preEditWrite({ artifact: opts.artifact, filePath });
  if (!hook.ok) return { is_error: true, content: hook.reason };

  try {
    await mkdir(dirname(opts.artifact), { recursive: true });
    await writeFile(opts.artifact, content, "utf8");
  } catch (e) {
    return { is_error: true, content: `Write: ${(e as Error).message}` };
  }

  if (opts.onArtifactUpdated) await opts.onArtifactUpdated(content);
  return { is_error: false, content: `Write: wrote ${content.length} bytes to ${opts.artifact}` };
}

// ===== helpers =====

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count++;
    pos = idx + needle.length;
  }
}

// Literal first-occurrence replacement. Avoids String.prototype.replace's
// implicit $-substitution in the replacement string.
function replaceFirstLiteral(haystack: string, needle: string, replacement: string): string {
  const idx = haystack.indexOf(needle);
  if (idx === -1) return haystack;
  return haystack.slice(0, idx) + replacement + haystack.slice(idx + needle.length);
}

