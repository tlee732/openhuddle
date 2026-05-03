import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikePlaceholderApiKey } from "../src/shared/api-key.ts";

test("api-key: flags the .env.example placeholder verbatim", () => {
  assert.equal(
    looksLikePlaceholderApiKey("PASTE_YOUR_REAL_KEY_HERE_starting_with_sk_ant"),
    true,
  );
});

test("api-key: flags common stand-in phrases regardless of case", () => {
  for (const k of ["REPLACE_ME", "replace-me", "your-key", "YOUR_KEY", "Paste"]) {
    assert.equal(looksLikePlaceholderApiKey(k), true, k);
  }
});

test("api-key: flags bare sk-ant prefix (truncated paste)", () => {
  assert.equal(looksLikePlaceholderApiKey("sk-ant"), true);
  assert.equal(looksLikePlaceholderApiKey("sk-ant-"), true);
});

test("api-key: flags any value shorter than 40 chars", () => {
  assert.equal(looksLikePlaceholderApiKey("x".repeat(39)), true);
  assert.equal(looksLikePlaceholderApiKey("x".repeat(40)), false);
});

test("api-key: accepts a real-shaped key", () => {
  // Real Anthropic keys are well over 100 chars. Any 100+ char value without
  // the placeholder phrases passes — this check is advisory; real auth happens
  // at the SDK call.
  const real = "sk-ant-api03-" + "a".repeat(95);
  assert.equal(looksLikePlaceholderApiKey(real), false);
});
