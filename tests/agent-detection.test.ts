import { test } from "node:test";
import assert from "node:assert/strict";
import { detectAgentInvocation } from "../src/agent/detection.ts";

test("detection: @claude at start triggers", () => {
  assert.equal(detectAgentInvocation("@claude what's up?"), true);
});

test("detection: @claude after whitespace triggers", () => {
  assert.equal(detectAgentInvocation("hey @claude can you check this?"), true);
});

test("detection: @Claude case-insensitive", () => {
  assert.equal(detectAgentInvocation("@Claude help"), true);
  assert.equal(detectAgentInvocation("@CLAUDE help"), true);
});

test("detection: /ask triggers", () => {
  assert.equal(detectAgentInvocation("/ask what's the auth design?"), true);
});

test("detection: /Ask case-insensitive", () => {
  assert.equal(detectAgentInvocation("/Ask whatever"), true);
});

test("detection: @clause does NOT trigger (word boundary)", () => {
  assert.equal(detectAgentInvocation("@clauseberry pie"), false);
});

test("detection: claude without @ does not trigger", () => {
  assert.equal(detectAgentInvocation("I think claude would say..."), false);
});

test("detection: /askew does not trigger", () => {
  assert.equal(detectAgentInvocation("/askew angle"), false);
});

test("detection: @claude in middle of sentence triggers", () => {
  assert.equal(detectAgentInvocation("Wait, @claude how would you handle this?"), true);
});

test("detection: empty string does not trigger", () => {
  assert.equal(detectAgentInvocation(""), false);
});
