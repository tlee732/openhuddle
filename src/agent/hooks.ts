// PreToolUse policy: decides whether a tool call is allowed before any
// filesystem I/O happens. Returns a deny reason rather than throwing so the
// caller can return an is_error tool_result and let Claude see why.
//
// Two rules:
//   - Read/Glob/Grep: requested path must resolve inside the workspace.
//     Symlinks are followed via fs.realpath when the path exists, so a symlink
//     placed inside the workspace that points outside is denied.
//   - Edit/Write: file_path must resolve to the artifact path exactly. We use
//     path.resolve (no symlink resolution) here because the artifact may not
//     yet exist on first Write — the host already consented to the artifact
//     path at start time.

import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

export type HookResult = { ok: true } | { ok: false, reason: string };

export interface ReadGlobGrepHookOptions {
  workspace: string;
  requestedPath: string;
}

export async function preReadGlobGrep(opts: ReadGlobGrepHookOptions): Promise<HookResult> {
  if (typeof opts.requestedPath !== "string" || opts.requestedPath.length === 0) {
    return { ok: false, reason: "path must be a non-empty string" };
  }
  // The tool descriptions say "absolute path"; relative paths would resolve
  // against the server process's cwd (potentially outside the workspace),
  // which is a confusing surprise. Reject up front for clarity.
  if (!isAbsolute(opts.requestedPath)) {
    return { ok: false, reason: `path must be absolute, got: ${opts.requestedPath}` };
  }

  let workspaceReal: string;
  try {
    workspaceReal = await realpath(opts.workspace);
  } catch {
    // Workspace dir doesn't exist or is unreadable. This is a host-side
    // configuration problem — fail closed.
    return { ok: false, reason: `workspace not accessible: ${opts.workspace}` };
  }

  const requestedAbs = resolve(opts.requestedPath);
  // Realpath the deepest existing ancestor and re-append the missing tail. This
  // handles three cases uniformly: (a) file exists → realpath returns its real
  // path, defeating symlink escape; (b) file missing but parent exists → real
  // parent + basename; (c) deeper-missing — walk up until something exists.
  // Critical for macOS where /tmp realpaths to /private/tmp; without the walk-
  // up, a missing file under /tmp would fail-compare against a workspace
  // realpath'd to /private/tmp.
  const resolved = await realpathOfDeepestAncestor(requestedAbs);

  if (!isInside(resolved, workspaceReal)) {
    return {
      ok: false,
      reason: `path outside workspace: ${opts.requestedPath} resolved to ${resolved}, workspace is ${workspaceReal}`,
    };
  }
  return { ok: true };
}

async function realpathOfDeepestAncestor(p: string): Promise<string> {
  const tail: string[] = [];
  let current = p;
  while (true) {
    try {
      const real = await realpath(current);
      if (tail.length === 0) return real;
      return join(real, ...tail.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) {
        // Hit the filesystem root without finding any existing ancestor.
        // Shouldn't happen for absolute paths under a valid workspace, but
        // fall back to lexical resolve so we still produce a comparable path.
        return resolve(p);
      }
      tail.push(basename(current));
      current = parent;
    }
  }
}

export interface EditWriteHookOptions {
  artifact: string;
  filePath: string;
}

export function preEditWrite(opts: EditWriteHookOptions): HookResult {
  if (typeof opts.filePath !== "string" || opts.filePath.length === 0) {
    return { ok: false, reason: "file_path must be a non-empty string" };
  }
  // Lexical resolve only — the artifact may not exist yet on first Write, so
  // realpath isn't safe. Both artifact and filePath were resolved against
  // their respective roots upstream (artifact via cli/start.ts, filePath via
  // path.resolve here), so a string-equality check after resolve is faithful.
  if (resolve(opts.filePath) !== resolve(opts.artifact)) {
    return {
      ok: false,
      reason: `Edit/Write only allowed on the configured artifact (${opts.artifact}), not ${opts.filePath}`,
    };
  }
  return { ok: true };
}

// Path containment check that's careful about prefix matching: workspace
// `/foo/bar` should accept `/foo/bar/baz` but reject `/foo/bar2/baz`. The sep
// suffix on workspace prevents the prefix-confusion class.
function isInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  return child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}
