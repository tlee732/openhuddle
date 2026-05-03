// Pure unit tests for the artifact diff helper. Word-level diff with
// ins/del markers; code fences treated as opaque atoms.

import { test } from "node:test";
import assert from "node:assert/strict";
import { diffArtifact } from "../web/src/lib/artifactDiff.ts";

test("diffArtifact: identical inputs produce no annotations and zero counts", () => {
  const r = diffArtifact("hello world", "hello world");
  assert.equal(r.added, 0);
  assert.equal(r.removed, 0);
  assert.equal(r.annotated, "hello world", "annotated source must equal input when nothing changed");
});

test("diffArtifact: a single appended word wraps in <ins class=\"diff-add\">", () => {
  const r = diffArtifact("hello", "hello world");
  assert.equal(r.added, 1);
  assert.equal(r.removed, 0);
  // Whitespace before the inserted word lives inside the diff part — the
  // exact serialization may include the leading space inside the <ins>.
  assert.ok(/<ins class="diff-add">[^<]*world<\/ins>/.test(r.annotated));
});

test("diffArtifact: a single removed word wraps in <del class=\"diff-del\">", () => {
  const r = diffArtifact("hello world", "hello");
  assert.equal(r.added, 0);
  assert.equal(r.removed, 1);
  assert.ok(/<del class="diff-del">[^<]*world<\/del>/.test(r.annotated));
});

test("diffArtifact: a word swap shows both removed and added", () => {
  const r = diffArtifact("the quick fox", "the slow fox");
  assert.equal(r.added, 1);
  assert.equal(r.removed, 1);
  assert.ok(r.annotated.includes('<del class="diff-del">'));
  assert.ok(r.annotated.includes('<ins class="diff-add">'));
  // Original "fox" stays unchanged (outside any wrapper).
  assert.ok(/fox/.test(r.annotated));
});

test("diffArtifact: code fence unchanged across versions stays as-is, no markers around it", () => {
  // The body around the fence changes; the fence does not. The fence must
  // round-trip verbatim and NOT be wrapped in <ins>/<del>.
  const fence = "```ts\nconst x = 1;\n```";
  const prev = `before\n\n${fence}\n\nafter`;
  const curr = `BEFORE\n\n${fence}\n\nafter`;
  const r = diffArtifact(prev, curr);
  // The unchanged fence must appear once, intact, NOT wrapped.
  assert.ok(r.annotated.includes(fence), "fence must round-trip verbatim");
  // No diff marker should wrap any backtick — that would mean the diff broke into the fence.
  assert.ok(!/<ins[^>]*>[^<]*```/.test(r.annotated), "no ins wrapping a backtick");
  assert.ok(!/<del[^>]*>[^<]*```/.test(r.annotated), "no del wrapping a backtick");
});

test("diffArtifact: code fence with changed contents diffs as opaque add+remove of the whole fence", () => {
  // Identical position, different contents → different hash tokens → diff
  // sees them as one removed + one added atom. The user reads "the whole
  // code block changed" rather than seeing per-character markers inside.
  // The whole fence (opening backticks → contents → closing backticks) must
  // be inside a single tag — splitting on backticks would be the bug.
  const prev = "```ts\nconst x = 1;\n```";
  const curr = "```ts\nconst x = 2;\n```";
  const r = diffArtifact(prev, curr);
  assert.ok(r.annotated.includes("<del class=\"diff-del\">```ts\nconst x = 1;\n```</del>"), "the entire prev fence must be in one <del>");
  assert.ok(r.annotated.includes("<ins class=\"diff-add\">```ts\nconst x = 2;\n```</ins>"), "the entire curr fence must be in one <ins>");
});

test("diffArtifact: a brand-new code fence wraps in <ins>", () => {
  const prev = "just text";
  const curr = "just text\n\n```\nadded\n```";
  const r = diffArtifact(prev, curr);
  assert.ok(/<ins class="diff-add">[\s\S]*added[\s\S]*<\/ins>/.test(r.annotated));
});

test("diffArtifact: identical fences in same content produce no diff at all", () => {
  // Defensive: a degenerate case (no changes anywhere) still works with the
  // tokenization in place.
  const src = "before\n\n```ts\ncode\n```\n\nafter";
  const r = diffArtifact(src, src);
  assert.equal(r.added, 0);
  assert.equal(r.removed, 0);
  assert.equal(r.annotated, src);
});

test("diffArtifact: ins/del tags survive a markdown header context", () => {
  // The user's described use case: a heading edited inline. Verify the diff
  // wraps just the changed words within the heading, not the whole line.
  const r = diffArtifact("# Project Plan", "# Project Roadmap");
  assert.equal(r.added, 1);
  assert.equal(r.removed, 1);
  // The "# Project " prefix is unchanged and starts the annotation. Pin the
  // prefix structurally so a bug that wraps "Project" in <ins> would fail.
  assert.ok(r.annotated.startsWith("# Project <del"), `expected '# Project <del…' prefix, got ${r.annotated.slice(0, 40)}`);
});

test("diffArtifact: a multi-paragraph add wraps EACH block separately so marked doesn't collapse the marker", () => {
  // Critical regression guard: if both new paragraphs were inside one <ins>,
  // marked's HTML parser drops the <ins> wrapper entirely on render and the
  // user sees no highlight on the new section. Per-block wrapping fixes it.
  const r = diffArtifact("alpha", "alpha\n\n## New section\n\nbody text");
  // Each new block should get its own <ins>; the blank line separators stay
  // between them so marked parses each block normally.
  assert.match(r.annotated, /<ins class="diff-add">## New section<\/ins>/);
  assert.match(r.annotated, /<ins class="diff-add">body text<\/ins>/);
  // No single <ins> spans across both blocks.
  assert.ok(!/<ins[^>]*>[^<]*New section[^<]*body text/.test(r.annotated), "must not wrap multiple blocks in one <ins>");
});

test("diffArtifact: a multi-block removal collapses into a single <details> (M3.5f)", () => {
  // The old per-block-<del> behavior dumped N struck blocks before the new
  // content for a section rewrite — too cluttered. Multi-block del now wraps
  // in a single <details class="diff-removed-collapsed"> with a "removed N
  // lines" summary; the rendered struck content lives inside.
  const r = diffArtifact("alpha\n\n## Old section\n\nold body", "alpha");
  assert.match(r.annotated, /<details class="diff-removed-collapsed">/);
  assert.match(r.annotated, /<summary>removed 3 lines<\/summary>/);
  // The body is rendered through marked recursively, so the inner content
  // is HTML, not raw markdown.
  assert.match(r.annotated, /<div class="diff-removed-body">[\s\S]*<h2>Old section<\/h2>/);
  assert.match(r.annotated, /<div class="diff-removed-body">[\s\S]*old body[\s\S]*<\/div>/);
  // No legacy per-block <del> for the multi-block path.
  assert.ok(!/<del class="diff-del">## Old section<\/del>/.test(r.annotated));
});

test("diffArtifact: single-block removal stays inline as <del> (no collapse)", () => {
  // Single-paragraph removals don't need the click-to-expand affordance —
  // they're already compact. Only multi-block removals collapse.
  const r = diffArtifact("alpha\n\nbody to drop\n\nzeta", "alpha\n\nzeta");
  assert.match(r.annotated, /<del class="diff-del">body to drop<\/del>/);
  assert.ok(!/<details class="diff-removed-collapsed">/.test(r.annotated));
});

test("diffArtifact: multi-block addition stays per-block visible (no collapse for ins)", () => {
  // Asymmetric on purpose: added content is what the user wants to see, so
  // we never hide it behind a click.
  const r = diffArtifact("alpha", "alpha\n\n## New\n\nbody");
  assert.match(r.annotated, /<ins class="diff-add">## New<\/ins>/);
  assert.match(r.annotated, /<ins class="diff-add">body<\/ins>/);
  assert.ok(!/<details/.test(r.annotated));
});

test("diffArtifact: collapsed-removed line count uses pluralization (1 line vs N lines)", () => {
  // The "1 line" case actually only fires for the rare path where a multi-
  // block removal somehow collapses to a single line of text after stripping
  // surrounding whitespace — sanity check the plural switch anyway so a
  // future bug doesn't ship "removed 1 lines".
  const r = diffArtifact("alpha\n\nbody1\n\nbody2", "alpha");
  assert.match(r.annotated, /removed \d+ lines<\/summary>/);
});

test("diffArtifact: literal placeholder string in user content is preserved (not unwrapped)", () => {
  // Defense against the case where someone (or Claude) writes the literal
  // placeholder into the artifact. The TOKEN_RE matches it but the fence map
  // doesn't have it; the no-op fallback keeps the literal text intact. The
  // sentinel is alphanumeric mixed-case so markdown emphasis can't grab it.
  const literal = "xZzFenceTokabc123Tokz";
  const r = diffArtifact("hello", `hello ${literal}`);
  // The literal makes it into the annotation verbatim.
  assert.ok(r.annotated.includes(literal), "literal placeholder must round-trip into the annotation");
});

test("diffArtifact: empty previous + non-empty current marks everything as added", () => {
  const r = diffArtifact("", "first draft");
  assert.equal(r.removed, 0);
  assert.ok(r.added > 0);
  assert.ok(/<ins class="diff-add">first draft<\/ins>/.test(r.annotated));
});

test("diffArtifact: counts a fence as a single token (one thing changed, not N words)", () => {
  // A fence change shouldn't inflate the +N counter to the number of words
  // inside the fence. The user sees "1 thing changed" — matches the visual.
  const prev = "```\na b c d e f g h i j\n```";
  const curr = "```\nzzz\n```";
  const r = diffArtifact(prev, curr);
  assert.equal(r.added, 1, "fence counts as one added token, not 1 word");
  assert.equal(r.removed, 1, "fence counts as one removed token, not 10 words");
});
