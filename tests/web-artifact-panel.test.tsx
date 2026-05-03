// Component-level rendering tests for ArtifactPanel via renderToStaticMarkup.
// State transitions (the highlight pulse re-mount, the relative-time interval)
// fire in useEffect, which doesn't run in server-side render — those are
// excluded from these tests by design. The static render path covers what the
// user sees on first paint.

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { ArtifactPanel } from "../web/src/components/ArtifactPanel.tsx";

void React;

function render(props: {
  content: string | null;
  updatedAt: number | null;
  previousContent?: string | null;
}): string {
  // M3.5d: ArtifactPanel now owns close + width handlers. Tests don't exercise
  // the drag/close paths (those need real DOM events), so stub them.
  // M3.5e: previousContent default is null so existing tests stay focused on
  // the rendered (no-diff) path.
  return renderToStaticMarkup(
    <ArtifactPanel
      content={props.content}
      previousContent={props.previousContent ?? null}
      updatedAt={props.updatedAt}
      width={380}
      onClose={() => undefined}
      onWidthChange={() => undefined}
    />,
  );
}

test("ArtifactPanel: renders empty-state message when content is null", () => {
  const html = render({ content: null, updatedAt: null });
  assert.ok(html.includes("No artifact yet"));
  assert.ok(/empty-message/.test(html));
  // No artifact-meta subtitle when there's nothing to time.
  assert.ok(!html.includes("artifact-meta"));
});

test("ArtifactPanel: renders markdown headings as <h1>/<h2>", () => {
  const html = render({
    content: "# Title\n\n## Subtitle\n\nbody",
    updatedAt: Date.now(),
  });
  assert.ok(/<h1[^>]*>Title<\/h1>/.test(html));
  assert.ok(/<h2[^>]*>Subtitle<\/h2>/.test(html));
  assert.ok(html.includes("body"));
});

test("ArtifactPanel: shows last-updated subtitle when updatedAt is non-null", () => {
  const html = render({ content: "x", updatedAt: Date.now() });
  // Subtitle now lives in the panel header. Format prefix is "Updated ".
  assert.ok(/<span class="panel-subtitle">Updated /.test(html));
});

test("ArtifactPanel: omits the last-updated subtitle when updatedAt is null", () => {
  const html = render({ content: "x", updatedAt: null });
  assert.ok(!html.includes("panel-subtitle"));
});

test("ArtifactPanel: applies the requested width on the panel frame", () => {
  const html = renderToStaticMarkup(
    <ArtifactPanel
      content="x"
      previousContent={null}
      updatedAt={null}
      width={512}
      onClose={() => undefined}
      onWidthChange={() => undefined}
    />,
  );
  // React serializes inline style as "width:512px" (no spaces in static markup).
  assert.ok(/style="width:\s*512px"/.test(html), "width prop must be applied to the frame");
});

test("ArtifactPanel: renders the resize handle and a collapse button", () => {
  // M3.5g: × close became a › collapse arrow with corresponding label change.
  const html = render({ content: "x", updatedAt: null });
  assert.ok(html.includes("resize-handle"), "resize handle must be present");
  assert.ok(/aria-label="Collapse artifact"/.test(html), "collapse button must be labeled");
});

// === diff toggle (M3.5e) ===

test("ArtifactPanel: diff toggle is disabled when there is no previous content", () => {
  const html = render({ content: "first draft", previousContent: null, updatedAt: null });
  // Toggle still rendered (visible), but disabled.
  assert.ok(/<button[^>]*class="view-toggle[^"]*"[^>]*disabled/.test(html));
  // Default label is "Diff" (we're in rendered mode).
  assert.ok(/>Diff</.test(html));
});

test("ArtifactPanel: diff toggle is enabled when previousContent is present", () => {
  const html = render({
    content: "hello world",
    previousContent: "hello",
    updatedAt: null,
  });
  // Enabled toggle (no `disabled` attribute on the view-toggle button).
  assert.ok(/<button[^>]*class="view-toggle[^"]*"(?![^>]*disabled)/.test(html));
});

test("ArtifactPanel: diff toggle shows +N −M counts when there's a meaningful change", () => {
  const html = render({
    content: "hello world",
    previousContent: "hello",
    updatedAt: null,
  });
  // One word added, zero removed.
  assert.ok(/<span class="diff-counts">\+1 −0<\/span>/.test(html));
});

test("ArtifactPanel: diff toggle hides counts when previous === current (no changes)", () => {
  const html = render({
    content: "same",
    previousContent: "same",
    updatedAt: null,
  });
  // Toggle still enabled (previousContent != null), but no count badge since
  // there's nothing to count.
  assert.ok(!/diff-counts/.test(html), "no counts when nothing changed");
});

test("ArtifactPanel: in rendered mode (default), no diff markers appear in the body", () => {
  const html = render({
    content: "hello world",
    previousContent: "hello",
    updatedAt: null,
  });
  // Rendered mode: clean output, no <ins>/<del>.
  assert.ok(!/<ins class="diff-add"/.test(html));
  assert.ok(!/<del class="diff-del"/.test(html));
});

test("ArtifactPanel: server-render of the body has the artifact-body and markdown classes", () => {
  // The pulse class is added by useEffect after a content change, so it isn't
  // present in the server-render snapshot — server render captures the steady
  // state. Just verify the static classes are there; runtime pulse behavior is
  // exercised in the browser, not here.
  const html = render({ content: "x", updatedAt: Date.now() });
  assert.ok(html.includes("artifact-body"), "artifact-body class must be present");
  assert.ok(html.includes("markdown"), "markdown class must be present");
});

test("ArtifactPanel: dangerouslySetInnerHTML strips <script> from the rendered output", () => {
  // End-to-end test that the renderMarkdown sanitization actually flows into
  // the rendered DOM — guards against a future refactor that bypasses
  // renderMarkdown (e.g., calls marked directly).
  const html = render({
    content: "# Safe\n\n<script>alert(1)</script>",
    updatedAt: Date.now(),
  });
  assert.ok(html.includes("Safe"));
  assert.ok(!html.includes("<script"), "script tag must be sanitized before reaching the DOM");
});
