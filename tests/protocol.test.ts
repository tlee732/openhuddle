import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidNickname, RESERVED_NICKNAMES } from "../src/protocol/commands.ts";

test("protocol: isValidNickname rejects empty / whitespace", () => {
  assert.equal(isValidNickname(""), false);
  assert.equal(isValidNickname("   "), false);
});

test("protocol #7: reserved nicknames rejected (case-insensitive)", () => {
  for (const name of RESERVED_NICKNAMES) {
    assert.equal(isValidNickname(name), false, `expected ${name} to be reserved`);
    assert.equal(isValidNickname(name.toUpperCase()), false, `expected ${name.toUpperCase()} to be reserved`);
  }
});

test("protocol: isValidNickname rejects too-long", () => {
  assert.equal(isValidNickname("a".repeat(33)), false);
});

test("protocol: isValidNickname accepts valid", () => {
  assert.equal(isValidNickname("Alice"), true);
  assert.equal(isValidNickname("Bob - product"), true);
  assert.equal(isValidNickname("a".repeat(32)), true);
});

test("protocol: isValidNickname rejects non-string", () => {
  assert.equal(isValidNickname(null), false);
  assert.equal(isValidNickname(undefined), false);
  assert.equal(isValidNickname(123 as unknown), false);
  assert.equal(isValidNickname({} as unknown), false);
});
