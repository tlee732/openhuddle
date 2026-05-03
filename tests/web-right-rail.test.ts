// Pure tests for the unread-badge predicate. The full RightRail component is
// not unit-tested here (would require a state-aware render harness); the badge
// logic — the only non-trivial part — is extracted as a pure function.

import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldShowUnreadBadge } from "../web/src/components/RightRail.tsx";

test("unread badge: not shown when user is on the artifact tab (regardless of state)", () => {
  assert.equal(shouldShowUnreadBadge("artifact", 5, null), false);
  assert.equal(shouldShowUnreadBadge("artifact", 5, 0), false);
  assert.equal(shouldShowUnreadBadge("artifact", null, null), false);
});

test("unread badge: not shown when no artifact has ever been written", () => {
  assert.equal(shouldShowUnreadBadge("participants", null, null), false);
});

test("unread badge: shown when artifact exists and user has never opened the tab", () => {
  // First-load case: a session resume that already has artifact content; the
  // user lands on Participants. seenSeq starts null because the user hasn't
  // acknowledged anything yet. (M3.5c's RightRail initializes seenSeq from
  // the first observed artifactSeq via useState's lazy init, so in practice
  // this case fires only on a fresh artifact_updated arriving while the user
  // is on Participants — which is exactly the desired UX.)
  assert.equal(shouldShowUnreadBadge("participants", 5, null), true);
});

test("unread badge: shown when artifactSeq advances past seenSeq", () => {
  assert.equal(shouldShowUnreadBadge("participants", 7, 5), true);
});

test("unread badge: NOT shown when artifactSeq equals seenSeq (already acknowledged)", () => {
  assert.equal(shouldShowUnreadBadge("participants", 5, 5), false);
});

test("unread badge: NOT shown when artifactSeq is older than seenSeq (shouldn't happen but defensive)", () => {
  assert.equal(shouldShowUnreadBadge("participants", 3, 5), false);
});
