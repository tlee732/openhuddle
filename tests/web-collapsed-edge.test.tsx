// Render-shape tests for CollapsedEdge — the thin clickable strip rendered
// in place of a hidden panel. State transitions (hover, click → onExpand)
// fire in the live DOM and aren't covered by static render; the structural
// invariants ARE testable here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { CollapsedEdge } from "../web/src/components/CollapsedEdge.tsx";

void React;

test("CollapsedEdge: left side renders right-pointing chevron (expand direction)", () => {
  const html = renderToStaticMarkup(
    <CollapsedEdge side="left" label="Show participants" onExpand={() => undefined} />,
  );
  assert.ok(html.includes("›"), "left strip must show right-pointing chevron");
  assert.ok(/class="collapsed-edge left"/.test(html));
});

test("CollapsedEdge: right side renders left-pointing chevron", () => {
  const html = renderToStaticMarkup(
    <CollapsedEdge side="right" label="Show artifact" onExpand={() => undefined} />,
  );
  assert.ok(html.includes("‹"), "right strip must show left-pointing chevron");
  assert.ok(/class="collapsed-edge right"/.test(html));
});

test("CollapsedEdge: aria-label and title use the supplied label (accessibility)", () => {
  const html = renderToStaticMarkup(
    <CollapsedEdge side="right" label="Show artifact" onExpand={() => undefined} />,
  );
  assert.ok(html.includes('aria-label="Show artifact"'));
  assert.ok(html.includes('title="Show artifact"'));
});

test("CollapsedEdge: unread dot renders only when hasUnread is true", () => {
  const without = renderToStaticMarkup(
    <CollapsedEdge side="right" label="Show artifact" onExpand={() => undefined} />,
  );
  assert.ok(!without.includes("collapsed-edge-unread"), "no dot by default");

  const withUnread = renderToStaticMarkup(
    <CollapsedEdge side="right" label="Show artifact" hasUnread onExpand={() => undefined} />,
  );
  assert.ok(withUnread.includes("collapsed-edge-unread"), "dot renders when hasUnread=true");
});

test("CollapsedEdge: renders as a <button> so click + keyboard activation work", () => {
  // <button> gets Enter/Space activation for free; a div would need explicit
  // role and key handling.
  const html = renderToStaticMarkup(
    <CollapsedEdge side="left" label="Show participants" onExpand={() => undefined} />,
  );
  assert.ok(/^<button[\s>]/.test(html), "outer element must be a button");
  assert.ok(/type="button"/.test(html), "explicit type=button so it doesn't accidentally submit a form");
});
