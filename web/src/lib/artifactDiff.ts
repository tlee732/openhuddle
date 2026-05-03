// Word-level diff between two artifact versions, returning a markdown string
// where added words are wrapped in <ins class="diff-add"> and removed words
// in <del class="diff-del">. The annotated source is rendered through
// renderMarkdown like any other artifact content; <ins>/<del> are HTML5
// standard tags and pass through DOMPurify's default allowlist.
//
// Code fences are diffed AS OPAQUE ATOMS: the contents inside ``` … ``` are
// never broken open, so markers can't appear mid-fence (they would render as
// literal text inside a code block, which looks like garbage). A code block
// changed → struck-through old fence + highlighted new fence; unchanged →
// rendered as-is.
//
// Identical fences across prev and curr collapse to the same hash-based
// placeholder during diffing, so they're treated as unchanged even though
// they appear in different positions of the diff array.

import { diffWordsWithSpace } from "diff";
import { renderMarkdown } from "./renderMarkdown";

export interface ArtifactDiffResult {
  // Markdown source with <ins class="diff-add"> / <del class="diff-del">
  // wrappers. Pass to renderMarkdown to get the final HTML.
  annotated: string;
  // Word counts for the toggle button label. Counted on the placeholder-
  // tokenized source so a fenced block (one token) counts as one word —
  // matches what the user sees as "1 thing changed."
  added: number;
  removed: number;
}

const FENCE_RE = /```[\s\S]*?```/g;
// Token sentinels: must be made entirely of \w characters (letters, digits,
// underscores). jsdiff's word boundary regex treats anything outside \w as
// a separator, so non-\w sentinels (PUA chars, control chars) cause the
// token to split across diff parts and the fence map lookup misses. The
// `__zzfence__` prefix is plain ASCII and exceedingly unlikely to occur in
// user-written markdown; the djb2 hash makes each fence's token unique.
// Mixed-case alphanumeric only — avoids `__`/`*` characters that markdown's
// emphasis parser would interpret as bold/italic if the literal placeholder
// somehow ended up rendered (e.g., user wrote it into the artifact verbatim).
const TOKEN_PREFIX = "xZzFenceTok";
const TOKEN_SUFFIX = "Tokz";
const TOKEN_RE = new RegExp(`${TOKEN_PREFIX}[0-9a-z]+${TOKEN_SUFFIX}`, "g");

export function diffArtifact(previous: string, current: string): ArtifactDiffResult {
  const fenceMap = new Map<string, string>();
  const tokenize = (src: string): string =>
    src.replace(FENCE_RE, (match) => {
      const token = `${TOKEN_PREFIX}${djb2(match)}${TOKEN_SUFFIX}`;
      fenceMap.set(token, match);
      return token;
    });

  const prevT = tokenize(previous);
  const currT = tokenize(current);

  const parts = diffWordsWithSpace(prevT, currT);
  let annotated = "";
  let added = 0;
  let removed = 0;
  for (const part of parts) {
    const restored = restoreFences(part.value, fenceMap);
    if (part.added) {
      annotated += wrapPerBlock(restored, "ins", "diff-add");
      added += countWords(part.value);
    } else if (part.removed) {
      annotated += wrapPerBlock(restored, "del", "diff-del");
      removed += countWords(part.value);
    } else {
      annotated += restored;
    }
  }
  return { annotated, added, removed };
}

// Wrap text in `<tag class="cls">…</tag>` PER BLOCK. Markdown blocks (paragraph,
// heading, list) are separated by blank lines. A single <ins>/<del> wrapping
// multiple blocks gets re-balanced by marked into degenerate output (the tag
// collapses, leaving block content unhighlighted), so we emit one wrapper per
// block. The blank-line separators between blocks stay outside the wrappers,
// so marked still parses each block correctly.
//
// Special case for multi-block <del>: collapse into a single <details>
// summary so a section rewrite doesn't spew N struck-through blocks before
// the user gets to the new content. The summary shows "removed N lines" and
// the full struck-through markdown lives behind a click. Multi-block <ins>
// stays per-block visible — added content is what the user wants to see.
function wrapPerBlock(text: string, tag: "ins" | "del", cls: string): string {
  if (text.length === 0) return "";
  const blocks = text.split(/\n\n+/);
  const nonEmptyBlocks = blocks.filter((b) => b.length > 0);

  if (tag === "del" && nonEmptyBlocks.length > 1) {
    // The removed content is rendered through marked recursively so the
    // markdown inside the <details> displays as headings/lists/etc. — not
    // raw markdown source. DOMPurify allows <details>/<summary> by default
    // and re-runs on the inner render so the safety boundary is preserved.
    const lineCount = text.replace(/^\n+|\n+$/g, "").split("\n").length;
    const renderedHtml = renderMarkdown(text);
    return (
      `<details class="diff-removed-collapsed">` +
      `<summary>removed ${lineCount} ${lineCount === 1 ? "line" : "lines"}</summary>` +
      `<div class="diff-removed-body">${renderedHtml}</div>` +
      `</details>`
    );
  }

  const sep = text.match(/\n\n+/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.length === 0) {
      // Boundary fragment (leading/trailing/double blank lines) — keep the
      // surrounding whitespace but don't wrap empty content.
      out.push("");
    } else {
      out.push(`<${tag} class="${cls}">${block}</${tag}>`);
    }
    if (i < sep.length) out.push(sep[i]);
  }
  return out.join("");
}

function restoreFences(value: string, map: Map<string, string>): string {
  return value.replace(TOKEN_RE, (token) => map.get(token) ?? token);
}

function countWords(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

// djb2 string hash — deterministic and fast. Used so identical fenced blocks
// across the two inputs produce identical placeholder tokens (and thus diff
// as unchanged), without depending on a crypto API.
function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}
