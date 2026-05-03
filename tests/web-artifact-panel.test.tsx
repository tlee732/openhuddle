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

function render(props: { content: string | null; updatedAt: number | null }): string {
  // M3.5d: ArtifactPanel now owns close + width handlers. Tests don't exercise
  // the drag/close paths (those need real DOM events), so stub them.
  return renderToStaticMarkup(
    <ArtifactPanel
      {...props}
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
      updatedAt={null}
      width={512}
      onClose={() => undefined}
      onWidthChange={() => undefined}
    />,
  );
  // React serializes inline style as "width:512px" (no spaces in static markup).
  assert.ok(/style="width:\s*512px"/.test(html), "width prop must be applied to the frame");
});

test("ArtifactPanel: renders the resize handle and a close button", () => {
  const html = render({ content: "x", updatedAt: null });
  assert.ok(html.includes("resize-handle"), "resize handle must be present");
  assert.ok(/aria-label="Close artifact"/.test(html), "close button must be labeled");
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
