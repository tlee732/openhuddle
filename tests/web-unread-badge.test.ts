// Pure tests for the unread-badge predicate and the resize-clamp helper.
// Both live in lib/unreadBadge.ts so they're testable without a render
// harness.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ARTIFACT_DEFAULT_WIDTH,
  ARTIFACT_MAX_WIDTH,
  ARTIFACT_MIN_WIDTH,
  clampArtifactWidth,
  shouldShowUnreadBadge,
} from "../web/src/lib/unreadBadge.ts";

// === unread badge ===

test("unread badge: not shown when artifact panel is open (regardless of state)", () => {
  assert.equal(shouldShowUnreadBadge(true, 5, null), false);
  assert.equal(shouldShowUnreadBadge(true, 5, 0), false);
  assert.equal(shouldShowUnreadBadge(true, null, null), false);
});

test("unread badge: not shown when no artifact has ever been written", () => {
  assert.equal(shouldShowUnreadBadge(false, null, null), false);
});

test("unread badge: shown when artifact exists and user has never opened the panel", () => {
  // Joiner who saw the header before any artifact event arrives — they
  // deserve the dot the moment one shows up.
  assert.equal(shouldShowUnreadBadge(false, 5, null), true);
});

test("unread badge: shown when artifactSeq advances past seenSeq", () => {
  assert.equal(shouldShowUnreadBadge(false, 7, 5), true);
});

test("unread badge: NOT shown when artifactSeq equals seenSeq (already acknowledged)", () => {
  assert.equal(shouldShowUnreadBadge(false, 5, 5), false);
});

test("unread badge: NOT shown when artifactSeq is older than seenSeq (defensive)", () => {
  assert.equal(shouldShowUnreadBadge(false, 3, 5), false);
});

// === width clamp ===

test("clampArtifactWidth: in-range value passes through", () => {
  assert.equal(clampArtifactWidth(400), 400);
});

test("clampArtifactWidth: below minimum returns the minimum", () => {
  assert.equal(clampArtifactWidth(50), ARTIFACT_MIN_WIDTH);
  assert.equal(clampArtifactWidth(0), ARTIFACT_MIN_WIDTH);
  assert.equal(clampArtifactWidth(-100), ARTIFACT_MIN_WIDTH);
});

test("clampArtifactWidth: above maximum returns the maximum", () => {
  assert.equal(clampArtifactWidth(5000), ARTIFACT_MAX_WIDTH);
});

test("clampArtifactWidth: NaN/Infinity falls back to the default (defensive)", () => {
  // Drag math could produce NaN if startX is corrupted; fall back to the
  // sane default so the panel doesn't snap to zero.
  assert.equal(clampArtifactWidth(NaN), ARTIFACT_DEFAULT_WIDTH);
  assert.equal(clampArtifactWidth(Infinity), ARTIFACT_DEFAULT_WIDTH);
  assert.equal(clampArtifactWidth(-Infinity), ARTIFACT_DEFAULT_WIDTH);
});

test("clampArtifactWidth: edge values exactly at min/max", () => {
  assert.equal(clampArtifactWidth(ARTIFACT_MIN_WIDTH), ARTIFACT_MIN_WIDTH);
  assert.equal(clampArtifactWidth(ARTIFACT_MAX_WIDTH), ARTIFACT_MAX_WIDTH);
});
